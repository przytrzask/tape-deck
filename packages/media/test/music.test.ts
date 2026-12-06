import { NodeServices } from "@effect/platform-node";
import { describe, expect, it, layer } from "@effect/vitest";
import { AUDIO_RATE } from "@tape-deck/domain";
import { Effect, FileSystem, Path } from "effect";

import {
  audioInfoFrom,
  musicPreviewArgs,
  prepareMusicPreview,
  probeAudio,
} from "../src/music.js";
import { inspectMp4, makeToneFile, soundLevels } from "../src/testing.js";

describe("music files", () => {
  it("read the length of the first audio stream, or none without audio", () => {
    expect(
      audioInfoFrom({
        format: { duration: "201.5" },
        streams: [{ codec_type: "video" }, { codec_type: "audio" }],
      })
    ).toEqual({ durationUs: 201_500_000 });
    expect(
      audioInfoFrom({ format: { duration: "3" }, streams: [] })
    ).toBeUndefined();
  });

  it("make the browser copy as 48 kHz stereo AAC without picture", () => {
    const args = musicPreviewArgs({
      durationUs: 1,
      input: "/assets/song.wav",
      output: "/cache/preview.part.m4a",
    });

    expect(args).toContain("-vn");
    expect(args[args.indexOf("-c:a") + 1]).toBe("aac");
    expect(args[args.indexOf("-ar") + 1]).toBe(String(AUDIO_RATE));
    expect(args.at(-1)).toBe("/cache/preview.part.m4a");
  });
});

layer(NodeServices.layer, { excludeTestServices: true })(
  "real ffmpeg",
  (real) => {
    real.effect(
      "a WAV track probes to its length and its preview copy keeps its length and level",
      () =>
        Effect.gen(function* copiesMusic() {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped();
          const song = path.join(dir, "01_Artist_Song.wav");
          const preview = path.join(dir, "preview.m4a");

          yield* makeToneFile(song, { amplitude: 0.4, hz: 220, seconds: 3 });

          const info = yield* probeAudio(song);

          yield* prepareMusicPreview(
            { durationUs: info.durationUs, input: song, output: preview },
            () => Effect.void
          );

          const facts = yield* inspectMp4(preview);
          const levels = yield* soundLevels(preview, 500_000);

          expect(info.durationUs).toBe(3_000_000);
          expect(facts.audio?.codec).toBe("aac");
          expect(
            Math.abs((facts.audio?.durationUs ?? 0) - 3_000_000)
          ).toBeLessThan(50_000);
          expect(levels[2] ?? 0).toBeGreaterThan(0.25);
        })
    );
  }
);
