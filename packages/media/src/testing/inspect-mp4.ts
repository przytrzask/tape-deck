import { Effect, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const ProbeStream = Schema.Struct({
  codec_name: Schema.optionalKey(Schema.String),
  codec_tag_string: Schema.optionalKey(Schema.String),
  codec_type: Schema.optionalKey(Schema.String),
  duration: Schema.optionalKey(Schema.String),
  height: Schema.optionalKey(Schema.Number),
  nb_read_frames: Schema.optionalKey(Schema.String),
  profile: Schema.optionalKey(Schema.String),
  sample_rate: Schema.optionalKey(Schema.String),
  time_base: Schema.optionalKey(Schema.String),
  width: Schema.optionalKey(Schema.Number),
});

const ProbeAnswer = Schema.fromJsonString(
  Schema.Struct({ streams: Schema.Array(ProbeStream) })
);

const PacketAnswer = Schema.fromJsonString(
  Schema.Struct({
    packets: Schema.Array(
      Schema.Struct({ pts: Schema.optionalKey(Schema.Number) })
    ),
  })
);

export interface Mp4Facts {
  readonly audio: {
    readonly codec: string;
    readonly durationUs: number;
    readonly sampleRate: number;
  } | null;
  readonly video: {
    readonly codec: string;
    readonly durationUs: number;
    readonly frames: number;
    readonly height: number;
    readonly profile: string;
    readonly steps: readonly number[];
    readonly tag: string;
    readonly width: number;
  };
}

const microseconds = (text: string | undefined) =>
  Math.round(Number(text ?? "0") * 1_000_000);

const run = (command: string, args: readonly string[]) =>
  ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
    spawner.string(ChildProcess.make(command, args))
  );

const bytes = (command: string, args: readonly string[]) =>
  Effect.scoped(
    Effect.gen(function* readBytes() {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(ChildProcess.make(command, args));
      const chunks = yield* Stream.runCollect(handle.stdout);
      const size = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const all = new Uint8Array(size);
      let at = 0;

      for (const chunk of chunks) {
        all.set(chunk, at);
        at += chunk.length;
      }

      return all;
    })
  );

type ProbeStreamValue = typeof ProbeStream.Type;

const audioFacts = (audio: ProbeStreamValue | undefined): Mp4Facts["audio"] =>
  audio === undefined
    ? null
    : {
        codec: audio.codec_name ?? "",
        durationUs: microseconds(audio.duration),
        sampleRate: Number(audio.sample_rate ?? "0"),
      };

const videoFacts = (
  video: ProbeStreamValue | undefined,
  steps: readonly number[]
): Mp4Facts["video"] => ({
  codec: video?.codec_name ?? "",
  durationUs: microseconds(video?.duration),
  frames: Number(video?.nb_read_frames ?? "0"),
  height: video?.height ?? 0,
  profile: video?.profile ?? "",
  steps,
  tag: video?.codec_tag_string ?? "",
  width: video?.width ?? 0,
});

const timeBaseUs = (timeBase: string | undefined) => {
  const [top = "1", bottom = "1"] = (timeBase ?? "1/1").split("/");

  return (Number(top) / Number(bottom)) * 1_000_000;
};

export const inspectMp4 = (file: string) =>
  Effect.gen(function* inspect() {
    const probed = yield* Schema.decodeEffect(ProbeAnswer)(
      yield* run("ffprobe", [
        "-v",
        "error",
        "-count_frames",
        "-show_entries",
        "stream=codec_type,codec_name,codec_tag_string,profile,nb_read_frames,duration,width,height,sample_rate,time_base",
        "-of",
        "json",
        file,
      ])
    );

    const video = probed.streams.find((entry) => entry.codec_type === "video");
    const audio = probed.streams.find((entry) => entry.codec_type === "audio");

    const packets = yield* Schema.decodeEffect(PacketAnswer)(
      yield* run("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pts",
        "-of",
        "json",
        file,
      ])
    );

    const unit = timeBaseUs(video?.time_base);

    const pts = packets.packets
      .flatMap((packet) => (packet.pts === undefined ? [] : [packet.pts]))
      .toSorted((a, b) => a - b);

    const steps = new Set<number>();

    for (let index = 1; index < pts.length; index += 1) {
      steps.add(Math.round(((pts[index] ?? 0) - (pts[index - 1] ?? 0)) * unit));
    }

    const facts: Mp4Facts = {
      audio: audioFacts(audio),
      video: videoFacts(video, [...steps]),
    };

    return facts;
  });

export const frameLumas = (file: string) =>
  Effect.map(
    bytes("ffmpeg", [
      "-v",
      "error",
      "-i",
      file,
      "-vf",
      "scale=4:4:flags=area,format=gray",
      "-f",
      "rawvideo",
      "-",
    ]),
    (all) => {
      const lumas: number[] = [];

      for (let at = 0; at + 16 <= all.length; at += 16) {
        let sum = 0;

        for (let pixel = at; pixel < at + 16; pixel += 1) {
          sum += all[pixel] ?? 0;
        }

        lumas.push(sum / 16);
      }

      return lumas;
    }
  );

export const LOUDNESS_RATE = 48_000;

export const loudestUs = (file: string) =>
  Effect.map(
    bytes("ffmpeg", [
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:a:0",
      "-ac",
      "1",
      "-ar",
      String(LOUDNESS_RATE),
      "-f",
      "s16le",
      "-",
    ]),
    (all) => {
      const view = new DataView(all.buffer, all.byteOffset, all.byteLength);
      let best = 0;
      let bestAt = 0;

      for (let at = 0; at + 2 <= all.length; at += 2) {
        const level = Math.abs(view.getInt16(at, true));

        if (level > best) {
          best = level;
          bestAt = at / 2;
        }
      }

      return {
        level: best,
        us: Math.round((bestAt * 1_000_000) / LOUDNESS_RATE),
      };
    }
  );

export interface FlashClip {
  readonly fps: number;
  readonly frames: number;
  readonly flashFrame: number;
  readonly height: number;
  readonly width: number;
}

export const makeFlashClip = (target: string, clip: FlashClip) => {
  const start = clip.flashFrame / clip.fps;
  const end = (clip.flashFrame + 1) / clip.fps;
  const seconds = clip.frames / clip.fps;

  return run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=black:s=${clip.width}x${clip.height}:r=${clip.fps}:d=${seconds},drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='eq(n,${clip.flashFrame})'`,
    "-f",
    "lavfi",
    "-i",
    `aevalsrc='if(between(t,${start},${end}),0.9*sin(2*PI*1000*t),0)':s=48000:d=${seconds}`,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-g",
    String(clip.fps),
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-shortest",
    "-f",
    "mp4",
    target,
  ]);
};

const pcm = (file: string) =>
  bytes("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-map",
    "0:a:0",
    "-ac",
    "1",
    "-ar",
    String(LOUDNESS_RATE),
    "-f",
    "s16le",
    "-",
  ]);

export const soundLevels = (file: string, windowUs: number) =>
  Effect.map(pcm(file), (all) => {
    const view = new DataView(all.buffer, all.byteOffset, all.byteLength);
    const samples = Math.floor(all.length / 2);
    const size = Math.max(1, Math.round((windowUs * LOUDNESS_RATE) / 1e6));
    const levels: number[] = [];

    for (let start = 0; start < samples; start += size) {
      const end = Math.min(samples, start + size);
      let sum = 0;

      for (let at = start; at < end; at += 1) {
        const value = view.getInt16(at * 2, true) / 32_768;
        sum += value * value;
      }

      levels.push(Math.sqrt(sum / Math.max(1, end - start)));
    }

    return levels;
  });

export interface ToneFile {
  readonly amplitude: number;
  readonly hz: number;
  readonly seconds: number;
}

export const makeToneFile = (target: string, tone: ToneFile) =>
  run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `aevalsrc='${tone.amplitude}*sin(2*PI*${tone.hz}*t)|${tone.amplitude}*sin(2*PI*${tone.hz}*t)':s=48000:d=${tone.seconds}`,
    "-c:a",
    "pcm_s16le",
    "-f",
    "wav",
    target,
  ]);

export interface ColorClip {
  readonly color: string;
  readonly fps: number;
  readonly height: number;
  readonly seconds: number;
  readonly width: number;
}

export const makeColorClip = (target: string, clip: ColorClip) =>
  run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=${clip.color}:s=${clip.width}x${clip.height}:r=${clip.fps}:d=${clip.seconds}`,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-f",
    "mp4",
    target,
  ]);

export interface AlphaClip {
  readonly color: string;
  readonly fps: number;
  readonly height: number;
  readonly opaqueShare: number;
  readonly seconds: number;
  readonly width: number;
}

export const makeAlphaClip = (target: string, clip: AlphaClip) =>
  run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=${clip.color}:s=${clip.width}x${clip.height}:r=${clip.fps}:d=${clip.seconds}`,
    "-vf",
    `format=yuva444p10le,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='if(lt(X,W*${clip.opaqueShare}),1023,0)'`,
    "-c:v",
    "prores_ks",
    "-profile:v",
    "4444",
    "-pix_fmt",
    "yuva444p10le",
    "-f",
    "mov",
    target,
  ]);

export interface GreenScreenClip {
  readonly background?: string;
  readonly cardColor: string;
  readonly cardShare: number;
  readonly fps: number;
  readonly height: number;
  readonly seconds: number;
  readonly width: number;
}

export const SCREEN_GREEN_HEX = "0x50E640";

export const makeGreenScreenClip = (target: string, clip: GreenScreenClip) =>
  run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=${clip.background ?? SCREEN_GREEN_HEX}:s=${clip.width}x${clip.height}:r=${clip.fps}:d=${clip.seconds}`,
    ...(clip.cardShare > 0
      ? [
          "-vf",
          `drawbox=x=0:y=0:w=iw*${clip.cardShare}:h=ih:color=${clip.cardColor}:t=fill`,
        ]
      : []),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-f",
    "mp4",
    target,
  ]);

export interface Region {
  readonly frame: number;
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export const regionColor = (file: string, region: Region) =>
  bytes("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-vf",
    `select=eq(n\\,${region.frame}),crop=${region.width}:${region.height}:${region.x}:${region.y},scale=1:1:flags=area,format=rgb24`,
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    "-",
  ]).pipe(
    Effect.map((rgb) => [rgb[0] ?? 0, rgb[1] ?? 0, rgb[2] ?? 0] as const)
  );

export const regionWhiteShare = (file: string, region: Region, level: number) =>
  bytes("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-vf",
    `select=eq(n\\,${region.frame}),crop=${region.width}:${region.height}:${region.x}:${region.y},format=gray`,
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    "-",
  ]).pipe(
    Effect.map(
      (gray) =>
        gray.reduce((count, value) => count + (value >= level ? 1 : 0), 0) /
        Math.max(1, gray.length)
    )
  );

export const regionAlpha = (file: string, region: Region) =>
  bytes("ffmpeg", [
    "-v",
    "error",
    "-c:v",
    "libvpx-vp9",
    "-i",
    file,
    "-vf",
    `select=eq(n\\,${region.frame}),alphaextract,crop=${region.width}:${region.height}:${region.x}:${region.y},scale=1:1:flags=area,format=gray`,
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    "-",
  ]).pipe(Effect.map((gray) => gray[0] ?? 0));
