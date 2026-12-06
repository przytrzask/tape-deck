import { Context, Effect, Layer, Schema } from "effect";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";
import { build } from "vite";

import { HarnessFailed } from "./harness-failed.ts";
import type { Rgba } from "./png.ts";

export interface LookStepSpec {
  readonly effectId: string;
  readonly overlay?: string | undefined;
  readonly params?: Readonly<Record<string, number>> | undefined;
}

export interface RenderSpec {
  readonly frames: readonly number[];
  readonly steps: readonly LookStepSpec[];
}

export const CaseList = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    label: Schema.String,
    origin: Schema.Literals(["engine", "poc"]),
    steps: Schema.Array(
      Schema.Struct({
        effectId: Schema.String,
        overlay: Schema.optional(Schema.String),
        params: Schema.optional(Schema.Record(Schema.String, Schema.Finite)),
      })
    ),
  })
);

export type CaseListValue = typeof CaseList.Type;

const Shots = Schema.Array(Schema.String);

const here = import.meta.dirname;

const DOMAIN_SOURCE = `${here}/../../../domain/src/index.ts`;

const WIDTH = 320;

const HEIGHT = 180;

const failed = (step: string) => (cause: unknown) =>
  new HarnessFailed({
    message: `The engine test harness failed while it tried to ${step}. ${String(cause)} Fix: run \`pnpm --filter @tape-deck/engine exec playwright-core install chromium\` if Chromium is missing, then read the browser error above.`,
    step,
  });

const bundle = (entry: string, alias: Readonly<Record<string, string>>) =>
  Effect.tryPromise({
    catch: failed(`bundle ${entry}`),
    try: () =>
      build({
        build: {
          emptyOutDir: false,
          lib: { entry, formats: ["iife"], name: "tapeDeckHarness" },
          minify: false,
          write: false,
        },
        configFile: false,
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        logLevel: "silent",
        resolve: {
          alias: { "@tape-deck/domain": DOMAIN_SOURCE, ...alias },
        },
        root: here,
      }),
  }).pipe(
    Effect.flatMap((result) => {
      const outputs = Array.isArray(result) ? result : [result];

      const code = outputs
        .flatMap((output) => ("output" in output ? output.output : []))
        .map((chunk) => ("code" in chunk ? chunk.code : ""))
        .join("\n");

      return code.length > 0
        ? Effect.succeed(code)
        : Effect.fail(failed(`bundle ${entry}`)("The bundle came out empty."));
    })
  );

const launchArgs =
  process.platform === "darwin"
    ? ["--use-angle=metal"]
    : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"];

const toRgba = (base64: string): Rgba => ({
  data: new Uint8Array(Buffer.from(base64, "base64")),
  height: HEIGHT,
  width: WIDTH,
});

const evaluate = (page: Page, expression: string) =>
  Effect.tryPromise({
    catch: failed(`evaluate ${expression.slice(0, 60)}`),
    try: () => page.evaluate(expression),
  });

export interface HarnessOptions {
  readonly pocDir?: string;
}

export class Harness extends Context.Service<
  Harness,
  {
    readonly cases: Effect.Effect<
      CaseListValue,
      HarnessFailed | Schema.SchemaError
    >;
    readonly render: (
      spec: RenderSpec
    ) => Effect.Effect<readonly Rgba[], HarnessFailed | Schema.SchemaError>;
    readonly renderPoc: (
      spec: RenderSpec
    ) => Effect.Effect<readonly Rgba[], HarnessFailed | Schema.SchemaError>;
    readonly renderer: string;
  }
>()("@tape-deck/engine/test/Harness") {
  static readonly layer = (options: HarnessOptions = {}) =>
    Layer.effect(
      Harness,
      Effect.gen(function* makeHarness() {
        const engineCode = yield* bundle(
          `${here}/../harness/engine-page.ts`,
          {}
        );

        const pocCode =
          options.pocDir === undefined
            ? undefined
            : yield* bundle(`${here}/../harness/poc-page.ts`, {
                "@poc": options.pocDir,
              });

        const browser: Browser = yield* Effect.acquireRelease(
          Effect.tryPromise({
            catch: failed("launch Chromium"),
            try: () =>
              chromium.launch({
                args: launchArgs,
                channel: "chromium",
                headless: true,
              }),
          }),
          (open) => Effect.promise(() => open.close())
        );

        const page = yield* Effect.tryPromise({
          catch: failed("open a page"),
          try: () => browser.newPage(),
        });

        yield* Effect.tryPromise({
          catch: failed("load the harness page"),
          try: () => page.setContent("<!doctype html><title>engine</title>"),
        });

        for (const code of [engineCode, pocCode]) {
          if (code !== undefined) {
            yield* Effect.tryPromise({
              catch: failed("inject the harness bundle"),
              try: () => page.addScriptTag({ content: code }),
            });
          }
        }

        const renderer = yield* evaluate(
          page,
          `(() => { const gl = new OffscreenCanvas(2, 2).getContext("webgl2"); const info = gl.getExtension("WEBGL_debug_renderer_info"); return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); })()`
        ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.String)));

        const shots = (global: string, spec: RenderSpec) =>
          evaluate(page, `${global}.render(${JSON.stringify(spec)})`).pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(Shots)),
            Effect.map((all) => all.map(toRgba))
          );

        return Harness.of({
          cases: evaluate(page, "tapeDeckEngine.cases()").pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(CaseList))
          ),
          render: (spec) => shots("tapeDeckEngine", spec),
          renderPoc: (spec) => shots("tapeDeckPoc", spec),
          renderer,
        });
      })
    );
}
