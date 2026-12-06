import {
  MEDIA_PREFIX,
  Renderer,
  TapeDeckConfig,
  cachePaths,
} from "@tape-deck/core";
import type { StillRequest } from "@tape-deck/core";
import { ProjectSnapshot, RenderFailed } from "@tape-deck/domain";
import {
  Effect,
  FiberSet,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
  Stream,
  SynchronizedRef,
} from "effect";
import { Base64 } from "effect/encoding";
import { chromium } from "playwright-core";
import type { Browser, Page, Route } from "playwright-core";

export const RENDER_ORIGIN = "http://localhost";

export const RENDER_PAGE = "render.html";

const STILL_TIMEOUT = "2 minutes";

const LAUNCH_ARGS =
  process.platform === "darwin"
    ? ["--use-angle=metal"]
    : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"];

const CONTENT_TYPES = new Map([
  ["css", "text/css"],
  ["html", "text/html; charset=utf-8"],
  ["jpg", "image/jpeg"],
  ["js", "text/javascript"],
  ["json", "application/json"],
  ["m4v", "video/mp4"],
  ["mov", "video/quicktime"],
  ["mp4", "video/mp4"],
  ["png", "image/png"],
  ["svg", "image/svg+xml"],
  ["wasm", "application/wasm"],
  ["webm", "video/webm"],
]);

const RANGE = /^bytes=(?<start>\d*)-(?<end>\d*)$/u;

export interface PlaywrightRendererOptions {
  readonly webRoot: string;
}

const StillAnswer = Schema.Struct({ jpeg: Schema.String });

const encodeSnapshot = Schema.encodeEffect(Schema.toCodecJson(ProjectSnapshot));

const failed = (step: string, fix: string) => (cause: unknown) =>
  new RenderFailed({
    message: `The host renderer failed to ${step}: ${cause instanceof Error ? cause.message : String(cause)}. Fix: ${fix}`,
    step,
  });

const BROWSER_FIX =
  "install Chromium with `pnpm --filter @tape-deck/renderer exec playwright-core install chromium`, then try again. The next call starts a new browser.";

const PAGE_FIX =
  "build the web app (`pnpm build`) so that apps/web/dist/render.html exists, then try again.";

const PAGE_ERROR_FIX =
  "check that the project's preview copies play, then read the browser error above.";

const contentType = (file: string) =>
  CONTENT_TYPES.get(file.split(".").at(-1)?.toLowerCase() ?? "") ??
  "application/octet-stream";

const fulfill = (route: Route, answer: Parameters<Route["fulfill"]>[0]) =>
  Effect.promise(() => route.fulfill(answer));

const notFound = (route: Route) =>
  fulfill(route, { body: "Not found", status: 404 });

const evaluate = (page: Page, step: string, expression: string) =>
  Effect.tryPromise({
    catch: failed(step, PAGE_ERROR_FIX),
    try: () => page.evaluate(expression),
  });

const unreadable = (step: string) => (cause: Schema.SchemaError) =>
  Effect.fail(failed(step, "report this bug.")(cause));

interface ByteRange {
  readonly end: number;
  readonly start: number;
}

const byteRange = (header: string, size: number): ByteRange | undefined => {
  const groups = RANGE.exec(header)?.groups;

  if (groups === undefined) {
    return undefined;
  }

  const startText = groups.start ?? "";
  const endText = groups.end ?? "";

  if (startText === "") {
    return { end: size - 1, start: Math.max(0, size - Number(endText)) };
  }

  return {
    end: endText === "" ? size - 1 : Math.min(size - 1, Number(endText)),
    start: Number(startText),
  };
};

export const PlaywrightRenderer = {
  layer: (options: PlaywrightRendererOptions) =>
    Layer.effect(
      Renderer,
      Effect.gen(function* makeRenderer() {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { dataDir } = yield* TapeDeckConfig;
        const { mediaRoot } = cachePaths(path, dataDir);
        const run = yield* FiberSet.makeRuntimePromise();
        const browsers = yield* SynchronizedRef.make(Option.none<Browser>());

        yield* Effect.addFinalizer(() =>
          SynchronizedRef.get(browsers).pipe(
            Effect.flatMap((open) =>
              Option.match(open, {
                onNone: () => Effect.void,
                onSome: (browser) =>
                  Effect.promise(() => browser.close()).pipe(Effect.ignore),
              })
            )
          )
        );

        const browser = SynchronizedRef.modifyEffect(browsers, (open) =>
          Option.isSome(open) && open.value.isConnected()
            ? Effect.succeed([open.value, open] as const)
            : Effect.tryPromise({
                catch: failed("start Chromium", BROWSER_FIX),
                try: () =>
                  chromium.launch({
                    args: LAUNCH_ARGS,
                    channel: "chromium",
                    headless: true,
                  }),
              }).pipe(
                Effect.map(
                  (launched) => [launched, Option.some(launched)] as const
                )
              )
        );

        const resolveIn = (root: string, relative: string) => {
          const base = path.resolve(root);
          const file = path.resolve(base, relative);

          return file.startsWith(`${base}${path.sep}`) ? file : undefined;
        };

        const fileFor = (pathname: string) => {
          const decoded = decodeURIComponent(pathname);

          return decoded.startsWith(`${MEDIA_PREFIX}/`)
            ? resolveIn(mediaRoot, decoded.slice(`${MEDIA_PREFIX}/`.length))
            : resolveIn(options.webRoot, decoded.replace(/^\/+/u, ""));
        };

        const serve = (route: Route) =>
          Effect.gen(function* serveRoute() {
            const request = route.request();
            const url = new URL(request.url());

            const file =
              url.origin === RENDER_ORIGIN ? fileFor(url.pathname) : undefined;

            if (file === undefined || !(yield* fs.exists(file))) {
              return yield* notFound(route);
            }

            const size = Number((yield* fs.stat(file)).size);
            const type = contentType(file);
            const range = byteRange(request.headers().range ?? "", size);

            if (range === undefined) {
              const body = yield* fs.readFile(file);

              return yield* fulfill(route, {
                body: Buffer.from(body),
                headers: { "accept-ranges": "bytes", "content-type": type },
                status: 200,
              });
            }

            if (range.start > range.end || range.start >= size) {
              return yield* fulfill(route, {
                headers: { "content-range": `bytes */${size}` },
                status: 416,
              });
            }

            const chunks = yield* fs
              .stream(file, {
                bytesToRead: range.end - range.start + 1,
                offset: range.start,
              })
              .pipe(Stream.runCollect);

            return yield* fulfill(route, {
              body: Buffer.concat([...chunks]),
              headers: {
                "accept-ranges": "bytes",
                "content-range": `bytes ${range.start}-${range.end}/${size}`,
                "content-type": type,
              },
              status: 206,
            });
          }).pipe(
            Effect.catchCause(() =>
              fulfill(route, { body: "Read failed", status: 500 })
            ),
            Effect.ignore
          );

        const openPage = Effect.acquireRelease(
          browser.pipe(
            Effect.flatMap((open) =>
              Effect.tryPromise({
                catch: failed("open a page", BROWSER_FIX),
                try: () => open.newPage(),
              })
            )
          ),
          (page) => Effect.promise(() => page.close()).pipe(Effect.ignore)
        );

        const routeAll = (page: Page) =>
          Effect.tryPromise({
            catch: failed("route the render page", PAGE_FIX),
            try: () =>
              // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Playwright hands each intercepted request to this callback; it runs the Effect that answers it
              page.route("**/*", (route) => run(serve(route))),
          });

        const loadRenderPage = (page: Page) =>
          Effect.gen(function* loadPage() {
            yield* routeAll(page);

            const response = yield* Effect.tryPromise({
              catch: failed("load the render page", PAGE_FIX),
              try: () => page.goto(`${RENDER_ORIGIN}/${RENDER_PAGE}`),
            });

            yield* response?.ok() === true
              ? Effect.void
              : Effect.fail(
                  failed(
                    "load the render page",
                    PAGE_FIX
                  )(
                    `${RENDER_PAGE} answered ${response?.status() ?? "nothing"}`
                  )
                );

            yield* Effect.tryPromise({
              catch: failed("start the render page", PAGE_FIX),
              try: () =>
                page.waitForFunction("globalThis.tapeDeckRender !== undefined"),
            });
          });

        const withPage = <A>(
          use: (page: Page) => Effect.Effect<A, RenderFailed>
        ) =>
          Effect.scoped(
            Effect.gen(function* renderOnPage() {
              const page = yield* openPage;

              yield* loadRenderPage(page);

              return yield* use(page);
            })
          ).pipe(
            Effect.timeoutOrElse({
              duration: STILL_TIMEOUT,
              orElse: () =>
                Effect.fail(
                  failed(
                    "finish in time",
                    "check that the preview copies play, then try again."
                  )(`no answer within ${STILL_TIMEOUT}`)
                ),
            })
          );

        const still = (request: StillRequest) =>
          Effect.gen(function* renderStill() {
            const snapshot = yield* encodeSnapshot(request.snapshot).pipe(
              Effect.mapError(failed("encode the project", "report this bug."))
            );

            const payload = JSON.stringify(
              JSON.stringify({
                height: request.height,
                snapshot,
                tUs: request.tUs,
                width: request.width,
              })
            );

            const answer = yield* withPage((page) =>
              evaluate(
                page,
                "render the still",
                `globalThis.tapeDeckRender.still(${payload})`
              )
            ).pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(StillAnswer)),
              Effect.catchTag("SchemaError", unreadable("read the still"))
            );

            return yield* Effect.fromResult(Base64.decode(answer.jpeg)).pipe(
              Effect.mapError(failed("decode the still", "report this bug."))
            );
          });

        const gpu = withPage((page) =>
          evaluate(page, "read the GPU", "globalThis.tapeDeckRender.gpu()")
        ).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.String)),
          Effect.catchTag("SchemaError", unreadable("read the GPU"))
        );

        return Renderer.of({ gpu, still });
      })
    ),
};
