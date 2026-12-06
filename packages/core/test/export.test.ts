import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import {
  AssetId,
  Micros,
  ProjectId,
  clipIdOf,
  filmFrames,
  planFilm,
} from "@tape-deck/domain";
import type { JobValue } from "@tape-deck/domain";
import {
  FIXTURE_TRIP,
  FixtureFootage,
  inspectMp4,
  makeToneFile,
  soundLevels,
} from "@tape-deck/media/testing";
import {
  Context,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  Schema,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";

import { TapeDeckConfig } from "../src/config.js";
import { cachePaths } from "../src/footage/cache-paths.js";
import {
  addClip,
  createProject,
  getProject,
  setMusic,
  setSound,
  setTransition,
  trimClip,
} from "../src/handlers/edits.js";
import { listExports, startExport } from "../src/handlers/render.js";
import { listVersions } from "../src/handlers/versions.js";
import { copyRanges, gainOf, mixSegments } from "../src/jobs/export.js";
import { JobQueue } from "../src/jobs/job-queue.js";
import { Renderer } from "../src/render/renderer.js";
import type { FilmRequest } from "../src/render/renderer.js";
import { CoreServices } from "../src/services.js";

interface Fake {
  readonly hang: boolean;
  readonly rendering: Deferred.Deferred<FilmRequest>;
  readonly seen: Ref.Ref<
    readonly { readonly exists: boolean; readonly url: string }[]
  >;
}

class FakeState extends Context.Service<FakeState, Fake>()("test/FakeState") {}

const fakeRenderer = Layer.effect(
  Renderer,
  Effect.gen(function* makeFakeRenderer() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { dataDir } = yield* TapeDeckConfig;
    const { mediaRoot } = cachePaths(path, dataDir);
    const fake = yield* FakeState;

    return Renderer.of({
      film: (request, onFrames) =>
        Effect.gen(function* fakeFilm() {
          const seen = yield* Effect.forEach(
            request.sources,
            (source) =>
              fs
                .exists(
                  path.join(
                    mediaRoot,
                    decodeURIComponent(source.url.replace(/^\/media\//u, ""))
                  )
                )
                .pipe(
                  Effect.orElseSucceed(() => false),
                  Effect.map((exists) => ({ exists, url: source.url }))
                ),
            { concurrency: 1 }
          );

          yield* Ref.set(fake.seen, seen);
          yield* Deferred.succeed(fake.rendering, request);

          if (fake.hang) {
            return yield* Effect.never;
          }

          yield* spawner
            .string(
              ChildProcess.make("ffmpeg", [
                "-v",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                `color=c=gray:s=${request.width}x${request.height}:r=${request.fps}`,
                "-frames:v",
                String(request.frames),
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-profile:v",
                "high",
                "-pix_fmt",
                "yuv420p",
                request.output,
              ])
            )
            .pipe(Effect.orDie);

          yield* onFrames(request.frames);

          return request.frames;
        }),
      gpu: Effect.succeed("fake"),
      still: () => Effect.succeed(new Uint8Array()),
    });
  })
);

const MUSIC = "Music/01_Band_Long_Song.wav";

const host = (hang: boolean, music = false) =>
  Layer.unwrap(
    Effect.gen(function* makeHost() {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root } = yield* FixtureFootage;
      const dataDir = yield* fs.makeTempDirectoryScoped();
      const assetsDir = yield* fs.makeTempDirectoryScoped();

      if (music) {
        yield* fs.makeDirectory(path.join(assetsDir, "Music"));
        yield* makeToneFile(path.join(assetsDir, MUSIC), {
          amplitude: 0.5,
          hz: 440,
          seconds: 20,
        });
      }

      const fake: Fake = {
        hang,
        rendering: yield* Deferred.make<FilmRequest>(),
        seen: yield* Ref.make<
          Fake["seen"] extends Ref.Ref<infer A> ? A : never
        >([]),
      };

      const config = TapeDeckConfig.configLayer({
        assetsDir: music ? Option.some(assetsDir) : Option.none(),
        dataDir,
        footageDir: Option.some(root),
        host: "127.0.0.1",
        port: 5177,
      });

      return Layer.merge(CoreServices, fakeRenderer).pipe(
        Layer.provideMerge(Layer.succeed(FakeState, fake)),
        Layer.provideMerge(config)
      );
    })
  ).pipe(
    Layer.provideMerge(FixtureFootage.layer),
    Layer.provideMerge(NodeServices.layer)
  );

const projectId = ProjectId.make("export-test");

const landscape = clipIdOf(FIXTURE_TRIP, "DJI_20260114203205_0002_D.MP4");

const turned = clipIdOf(FIXTURE_TRIP, "DJI_20260115170814_0004_D.MP4");

const film = Effect.gen(function* makeFilm() {
  yield* createProject.handler({ id: projectId, name: "Export test" });
  yield* addClip.handler({ clipId: landscape, projectId });

  const snapshot = yield* addClip.handler({ clipId: turned, projectId });
  const [, second] = snapshot.project.clips;

  if (second !== undefined) {
    yield* trimClip.handler({
      inUs: Micros.make(200_000),
      outUs: second.outUs,
      projectId,
      timelineClipId: second.id,
    });
    yield* setSound.handler({
      gain: 0.5,
      projectId,
      timelineClipId: second.id,
    });
  }

  return (yield* getProject.handler({ projectId })).project;
});

const waitFor = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  until: (value: A) => boolean
) =>
  effect.pipe(
    Effect.tap(() => TestClock.withLive(Effect.sleep("10 millis"))),
    Effect.repeat({ times: 3000, until })
  );

const awaitJob = (job: JobValue) => JobQueue.use((jobs) => jobs.await(job.id));

describe("copy ranges", () => {
  it.prop(
    "each clip is copied once, from at least a second before its first use (or its start) to its last use",
    {
      uses: Schema.Array(
        Schema.Struct({
          clip: Schema.Literals(["a", "b", "c"]),
          inUs: Schema.Int.check(
            Schema.isBetween({ maximum: 2e7, minimum: 0 })
          ),
          lengthUs: Schema.Int.check(
            Schema.isBetween({ maximum: 5e6, minimum: 1 })
          ),
        })
      ).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
    },
    ({ uses }) => {
      const plan = planFilm({
        aspect: "16:9",
        clips: uses.map((use, index) => ({
          id: `clip-${index + 1}`,
          inUs: use.inUs,
          look: Option.none(),
          outUs: use.inUs + use.lengthUs,
          source: use.clip,
        })),
        fps: 30,
        framing: "fill",
        look: { effects: [] },
      });

      const lengthUs = 3e7;
      const ranges = copyRanges(plan, () => lengthUs);

      expect(ranges.map((range) => range.clipId).toSorted()).toEqual(
        [...new Set(uses.map((use) => use.clip))].toSorted()
      );

      for (const segment of plan.segments) {
        const range = ranges.find((found) => found.clipId === segment.source);
        const outUs = segment.inUs + segment.endUs - segment.startUs;

        expect(range).toBeDefined();
        expect(
          range?.startUs === 0 || (range?.startUs ?? 0) <= segment.inUs - 1e6
        ).toBe(true);
        expect(
          (range?.startUs ?? 0) + (range?.durationUs ?? 0)
        ).toBeGreaterThanOrEqual(outUs);
      }
    }
  );
});

describe("export job", () => {
  it.effect(
    "exports an MP4 with every frame and the film's sound, saves `exported v1` and removes its work folder",
    () =>
      Effect.gen(function* exportsFilm() {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { dataDir } = yield* TapeDeckConfig;
        const fake = yield* FakeState;
        const project = yield* film;
        const job = yield* startExport.handler({ projectId });

        expect(job).toMatchObject({ kind: "export", subject: projectId });

        const again = yield* startExport.handler({ projectId });

        expect(again.id).toBe(job.id);

        const finished = yield* awaitJob(job);

        expect(finished.message).toBeUndefined();
        expect(finished).toMatchObject({ progress: 1, state: "done" });

        const request = yield* Deferred.await(fake.rendering);
        const seen = yield* Ref.get(fake.seen);

        expect(request).toMatchObject({ fps: 30, height: 1080, width: 1920 });
        expect(request.sources).toHaveLength(2);
        expect(seen.every((entry) => entry.exists)).toBe(true);

        const frames = filmFrames(
          project.clips.reduce((sum, clip) => sum + clip.outUs - clip.inUs, 0),
          30
        );

        expect(request.frames).toBe(frames);

        const [exported, ...older] = yield* listExports.handler({ projectId });

        expect(older).toEqual([]);
        expect(exported).toMatchObject({
          frames,
          name: "export-test-v1.mp4",
          number: 1,
          url: "/media/exports/export-test/export-test-v1.mp4",
        });

        const facts = yield* inspectMp4(exported?.file ?? "");

        expect(facts.video).toMatchObject({
          frames,
          height: 1080,
          width: 1920,
        });
        expect(facts.audio?.codec).toBe("aac");
        expect(
          Math.abs((facts.audio?.durationUs ?? 0) - facts.video.durationUs)
        ).toBeLessThanOrEqual(1e6 / 30);

        const [version] = yield* listVersions.handler({ projectId });

        expect(version).toMatchObject({
          id: exported?.versionId,
          label: "exported v1",
          revision: project.revision,
        });
        expect(
          yield* fs.exists(cachePaths(path, dataDir).exportWorkDir(projectId))
        ).toBe(false);
      }).pipe(Effect.scoped, Effect.provide(host(false)))
  );

  it.effect(
    "mixes the music under the clip sound for exactly the film's length, faded out at its end",
    () =>
      Effect.gen(function* exportsMusic() {
        const project = yield* film;

        yield* setTransition.handler({ projectId, transition: "FADE" });
        yield* setMusic.handler({
          assetId: AssetId.make(MUSIC),
          gain: 1,
          projectId,
        });

        const finished = yield* awaitJob(
          yield* startExport.handler({ projectId })
        );

        expect(finished).toMatchObject({ state: "done" });

        const [exported] = yield* listExports.handler({ projectId });
        const facts = yield* inspectMp4(exported?.file ?? "");
        const levels = yield* soundLevels(exported?.file ?? "", 50_000);

        const filmUs = project.clips.reduce(
          (sum, clip) => sum + clip.outUs - clip.inUs,
          0
        );

        expect(
          Math.abs((facts.audio?.durationUs ?? 0) - facts.video.durationUs)
        ).toBeLessThanOrEqual(1e6 / 30);
        expect(Math.abs(facts.video.durationUs - filmUs)).toBeLessThanOrEqual(
          1e6 / 30
        );
        expect(levels[4] ?? 0).toBeGreaterThan(0.2);
        expect(levels.at(-1) ?? 1).toBeLessThan(0.05);
      }).pipe(Effect.scoped, Effect.provide(host(false, true)))
  );

  it.effect(
    "waits with the reason while the footage folder is missing, and goes on when it is back",
    () =>
      Effect.gen(function* waitsForFootage() {
        const fs = yield* FileSystem.FileSystem;
        const { root } = yield* FixtureFootage;

        yield* film;
        yield* fs.rename(root, `${root}-away`);

        const job = yield* startExport.handler({ projectId });

        const waiting = yield* waitFor(
          JobQueue.use((jobs) => jobs.get(job.id)),
          (found) => found.message !== undefined
        );

        expect(waiting.state).toBe("running");
        expect(waiting.message).toMatch(
          /^Waiting, retrying every 10 seconds: Footage folder not available/u
        );

        yield* TestClock.adjust("10 seconds");

        const still = yield* JobQueue.use((jobs) => jobs.get(job.id));

        expect(still.state).toBe("running");

        yield* fs.rename(`${root}-away`, root);
        yield* TestClock.adjust("10 seconds");

        const finished = yield* awaitJob(job);

        expect(finished.state).toBe("done");
        expect(finished.message).toBeUndefined();
        expect(yield* listExports.handler({ projectId })).toHaveLength(1);
      }).pipe(Effect.scoped, Effect.provide(host(false)))
  );

  it.effect(
    "cancel stops the render and removes the export copies, leaving no export and no version",
    () =>
      Effect.gen(function* cancelsExport() {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { dataDir } = yield* TapeDeckConfig;
        const fake = yield* FakeState;
        const work = cachePaths(path, dataDir).exportWorkDir(projectId);

        yield* film;

        const job = yield* startExport.handler({ projectId });

        yield* Deferred.await(fake.rendering);

        expect((yield* fs.readDirectory(work)).length).toBeGreaterThan(0);

        const cancelled = yield* JobQueue.use((jobs) => jobs.cancel(job.id));

        expect(cancelled.state).toBe("cancelled");
        expect(yield* fs.exists(work)).toBe(false);
        expect(yield* listExports.handler({ projectId })).toEqual([]);
        expect(yield* listVersions.handler({ projectId })).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(host(true)))
  );

  it.effect("refuses an empty film with the way to fix it", () =>
    Effect.gen(function* refusesEmpty() {
      yield* createProject.handler({ id: projectId, name: "Export test" });

      const failure = yield* Effect.flip(startExport.handler({ projectId }));

      expect(failure._tag).toBe("RenderFailed");
      expect(failure.message).toMatch(/Fix: add clips/u);
    }).pipe(Effect.scoped, Effect.provide(host(false)))
  );
});

describe("film sound", () => {
  it.effect(
    "a clip's own level wins over the film's clip sound, and each segment reads its copy from its own in point",
    () =>
      Effect.gen(function* mixesLevels() {
        const project = yield* film;

        const plan = planFilm({
          aspect: "16:9",
          clips: project.clips.map((clip) => ({
            id: clip.id,
            inUs: clip.inUs,
            look: Option.none(),
            outUs: clip.outUs,
            source: clipIdOf(clip.source.trip, clip.source.file),
          })),
          fps: 30,
          framing: "fill",
          look: project.look,
        });

        const segments = mixSegments(
          project,
          plan,
          new Map([
            [landscape, { file: "/work/a.wav", startUs: 0 }],
            [turned, { file: "/work/b.wav", startUs: 100_000 }],
          ])
        );

        expect(segments.map((segment) => segment.gain)).toEqual([
          project.clipSound,
          0.5,
        ]);
        expect(segments.map((segment) => segment.sound?.fromUs)).toEqual([
          0, 100_000,
        ]);
        expect(gainOf(project, "clip-404")).toBe(project.clipSound);
      }).pipe(Effect.scoped, Effect.provide(host(false)))
  );
});
