import { ASPECT_RATIO, FilmPlanSchema, segmentsAt } from "@tape-deck/domain";
import type { AspectValue, FilmPlan } from "@tape-deck/domain";
import { createEngine, loadTitleFonts } from "@tape-deck/engine";
import type { Engine } from "@tape-deck/engine";
import {
  Duration,
  Effect,
  Option,
  Queue,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { Mount } from "effect/ui";

import type { Playback } from "./clip-videos.js";
import { PreviewFrames } from "./preview-frames.js";

export const Quality = Schema.Literals(["LIGHT", "NORMAL"]);

export type QualityValue = typeof Quality.Type;

export const QUALITY_EDGE: Readonly<Record<QualityValue, number>> = {
  LIGHT: 640,
  NORMAL: 960,
};

export const MediaUrl = Schema.Struct({
  key: Schema.String,
  url: Schema.String,
});

export const Seek = Schema.Struct({ atUs: Schema.Finite, serial: Schema.Int });

export const ClipGain = Schema.Struct({
  clipId: Schema.String,
  gain: Schema.Finite,
});

export const StageMusic = Schema.Struct({
  durationUs: Schema.Finite,
  gain: Schema.Finite,
  url: Schema.String,
});

export const StageArgs = {
  gains: Schema.Array(ClipGain),
  music: Schema.NullOr(StageMusic),
  overlays: Schema.Array(MediaUrl),
  plan: FilmPlanSchema,
  playing: Schema.Boolean,
  quality: Quality,
  seek: Seek,
  sources: Schema.Array(MediaUrl),
};

export const StageEvents = {
  Ended: Schema.TaggedStruct("Ended", { atUs: Schema.Finite }),
  Lost: Schema.TaggedStruct("Lost", { message: Schema.String }),
  Playhead: Schema.TaggedStruct("Playhead", { atUs: Schema.Finite }),
  Started: Schema.TaggedStruct("Started", { renderer: Schema.String }),
  Stats: Schema.TaggedStruct("Stats", {
    fps: Schema.Finite,
    height: Schema.Int,
    ms: Schema.Finite,
    width: Schema.Int,
  }),
};

export const StageEvent = Schema.Union([
  StageEvents.Started,
  StageEvents.Stats,
  StageEvents.Lost,
  StageEvents.Playhead,
  StageEvents.Ended,
]);

export type StageEventValue = typeof StageEvent.Type;

const STATS_EVERY_MS = 250;

const PLAYHEAD_EVERY_MS = 100;

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

export const canvasSize = (quality: QualityValue, aspect: AspectValue) => {
  const edge = QUALITY_EDGE[quality];
  const ratio = ASPECT_RATIO[aspect];

  return ratio >= 1
    ? { height: even(edge / ratio), width: edge }
    : { height: edge, width: even(edge * ratio) };
};

const usesGhost = (plan: FilmPlan) =>
  plan.segments.some((segment) =>
    segment.look.effects.some(
      (effect) => effect.effectId === "ghost" && effect.enabled
    )
  );

export type Args = Schema.Struct.Type<typeof StageArgs>;

interface PlaybackState {
  args: Args;
  dirty: boolean;
  drawn: number;
  drawMs: number;
  lastPlayheadAt: number;
  pictured: boolean;
  playheadUs: number;
  playing: boolean;
}

export const startPlayback = (args: Args): PlaybackState => ({
  args,
  dirty: true,
  drawn: 0,
  drawMs: 0,
  lastPlayheadAt: 0,
  pictured: false,
  playheadUs: args.seek.atUs,
  playing: args.playing,
});

const clamp = (plan: FilmPlan, atUs: number) =>
  Math.max(0, Math.min(atUs, Math.max(0, plan.durationUs - 1)));

const gainOf = (args: Args, clipId: string) =>
  args.gains.find((entry) => entry.clipId === clipId)?.gain ?? 1;

export const tickPlaying = (
  state: PlaybackState,
  frames: Playback,
  emit: (event: StageEventValue) => void
) => {
  const { plan } = state.args;
  const [active] = segmentsAt(plan, state.playheadUs);

  if (active === undefined) {
    state.playing = false;
    frames.setPlaying(false);
    state.playheadUs = clamp(plan, state.playheadUs);
    emit(StageEvents.Ended.make({ atUs: state.playheadUs }));

    return;
  }

  const { segment, sourceUs } = active;

  const clock = frames.advance(
    segment,
    sourceUs,
    gainOf(state.args, segment.clipId)
  );

  if (clock !== undefined && clock > sourceUs) {
    state.playheadUs = segment.startUs + (clock - segment.inUs);
  }

  if (state.playheadUs >= segment.endUs - 1) {
    frames.stop(segment);
    state.playheadUs = segment.endUs;
  }

  const next = plan.segments[segment.index + 1];

  if (next !== undefined && segment.endUs - state.playheadUs < 1_500_000) {
    frames.cue(next, next.inUs);
  }
};

export const cueStill = (state: PlaybackState, frames: Playback) => {
  const [active] = segmentsAt(state.args.plan, state.playheadUs);

  if (state.playing || active === undefined) {
    return true;
  }

  frames.cue(active.segment, active.sourceUs);

  return !state.pictured || frames.ready(active.segment);
};

export const EngineStage = Mount.makeStream(
  "EngineStage",
  { args: StageArgs },
  (canvas: HTMLCanvasElement, initial, changes) =>
    Stream.callback<StageEventValue>((queue) => {
      const emit = (event: StageEventValue) => {
        Queue.offerUnsafe(queue, event);
      };

      return Effect.gen(function* engineStage() {
        yield* Effect.tryPromise(() => loadTitleFonts(document.fonts)).pipe(
          Effect.catch((error) =>
            Effect.logWarning(
              `The title fonts did not load, so titles use a fallback font: ${error.message}`
            )
          )
        );

        const state = startPlayback(initial);

        const frames = yield* Effect.acquireRelease(
          Effect.sync(
            () =>
              new PreviewFrames(() => {
                state.dirty = true;
              })
          ),
          (made) =>
            Effect.sync(() => {
              made.dispose();
            })
        );

        const engine = yield* Effect.acquireRelease(
          Effect.try({
            catch: (error) =>
              error instanceof Error ? error.message : "WebGL2 did not start",
            try: (): Engine => createEngine(canvas),
          }),
          (made) =>
            Effect.sync(() => {
              made.dispose();
            })
        ).pipe(
          Effect.tapError((message) =>
            Effect.sync(() => {
              emit(StageEvents.Lost.make({ message }));
            })
          ),
          Effect.option
        );

        if (Option.isNone(engine)) {
          return;
        }

        const gl = engine.value;

        let scene = "";

        const apply = (args: Args) => {
          const previous = state.args;
          const size = canvasSize(args.quality, args.plan.aspect);

          const next = JSON.stringify([
            args.plan,
            args.sources,
            args.overlays,
            size,
          ]);

          state.args = args;

          frames.setMusic(args.music, args.plan.durationUs);

          if (next !== scene) {
            scene = next;
            frames.setMedia(args.sources, args.overlays);
            frames.setWantsHistory(usesGhost(args.plan));
            gl.setPlan(args.plan);
            gl.resize(size.width, size.height);
            state.dirty = true;
          }

          if (args.seek.serial !== previous.seek.serial) {
            state.playheadUs = clamp(args.plan, args.seek.atUs);
            state.dirty = true;
          }

          if (args.playing !== previous.playing) {
            state.playing = args.playing;
            state.dirty = true;

            if (args.playing && state.playheadUs >= args.plan.durationUs - 1) {
              state.playheadUs = 0;
            }

            if (!args.playing) {
              emit(StageEvents.Playhead.make({ atUs: state.playheadUs }));
            }

            frames.setPlaying(state.playing);
          }
        };

        apply(initial);
        frames.setPlaying(state.playing);

        const draw = (now: number) => {
          const started = performance.now();
          const fresh = cueStill(state, frames);

          state.dirty = false;

          if (!fresh) {
            return;
          }

          gl.renderAt(Math.round(state.playheadUs), frames);
          state.pictured = true;
          state.drawn += 1;
          state.drawMs += performance.now() - started;

          if (
            state.playing &&
            now - state.lastPlayheadAt >= PLAYHEAD_EVERY_MS
          ) {
            state.lastPlayheadAt = now;
            emit(StageEvents.Playhead.make({ atUs: state.playheadUs }));
          }
        };

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            let handle = 0;

            const tick = (now: number) => {
              handle = requestAnimationFrame(tick);

              try {
                if (state.playing) {
                  tickPlaying(state, frames, emit);
                }

                frames.followMusic(state.playheadUs, state.playing);

                if (state.playing || state.dirty) {
                  draw(now);
                }
              } catch (error) {
                state.playing = false;
                emit(
                  StageEvents.Lost.make({
                    message:
                      error instanceof Error ? error.message : String(error),
                  })
                );
              }
            };

            handle = requestAnimationFrame(tick);

            return () => {
              cancelAnimationFrame(handle);
            };
          }),
          (cancel) => Effect.sync(cancel)
        );

        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => {
            apply(args);
          })
        ).pipe(Effect.forkScoped);

        let since = performance.now();

        yield* Effect.sync(() => {
          const now = performance.now();
          const elapsed = now - since;
          const { drawMs, drawn } = state;

          since = now;
          state.drawn = 0;
          state.drawMs = 0;

          if (drawn > 0 && elapsed > 0) {
            emit(
              StageEvents.Stats.make({
                fps: (drawn * 1000) / elapsed,
                height: canvas.height,
                ms: drawMs / drawn,
                width: canvas.width,
              })
            );
          }
        }).pipe(
          Effect.repeat(Schedule.spaced(Duration.millis(STATS_EVERY_MS))),
          Effect.forkScoped
        );

        emit(StageEvents.Started.make({ renderer: "webgl2" }));
      });
    })
);
