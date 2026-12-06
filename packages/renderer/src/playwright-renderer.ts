import {
  MEDIA_PREFIX,
  Renderer,
  TapeDeckConfig,
  cachePaths,
} from "@tape-deck/core";
import type { FilmRequest, StillRequest } from "@tape-deck/core";
import {
  FILM_CHUNK_PATH,
  FILM_FRAMES_PATH,
  ProjectSnapshot,
  RenderFailed,
} from "@tape-deck/domain";
import {
  Clock,
  Effect,
  FiberSet,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  Schedule,
  Schema,
  Semaphore,
  Stream,
  SynchronizedRef,
} from "effect";
import { Base64 } from "effect/encoding";
import { chromium } from "playwright-core";
import type { Browser, Page, Route } from "playwright-core";

export const RENDER_ORIGIN = "http://localhost";

export const RENDER_PAGE = "render.html";

const STILL_TIMEOUT = "2 minutes";

const FILM_STALL_MS = 180_000;

const STALL_CHECK = "15 seconds";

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

export const MAX_ANSWER_BYTES = 8 * 1024 * 1024;

const RANGE = /^bytes=(?<start>\d*)-(?<end>\d*)$/u;

export interface PlaywrightRendererOptions {
  readonly webRoot: string;
}

const StillAnswer = Schema.Struct({ jpeg: Schema.String });

const FilmAnswer = Schema.Struct({ frames: Schema.Int });

type PostHandler = (
  url: URL,
  body: Buffer | null
) => Effect.Effect<boolean, RenderFailed>;

const noPosts: PostHandler = () => Effect.succeed(false);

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

const capped = (start: number, end: number) => ({
  end: Math.min(end, start + MAX_ANSWER_BYTES - 1),
  start,
});

export const byteRange = (
  header: string,
  size: number
): ByteRange | undefined => {
  const groups = RANGE.exec(header)?.groups;

  if (groups === undefined) {
    return undefined;
  }

  const startText = groups.start ?? "";
  const endText = groups.end ?? "";

  if (startText === "") {
    return capped(Math.max(0, size - Number(endText)), size - 1);
  }

  return capped(
    Number(startText),
    endText === "" ? size - 1 : Math.min(size - 1, Number(endText))
  );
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

        const serve = (onPost: PostHandler) => (route: Route) =>
          Effect.gen(function* serveRoute() {
            const request = route.request();
            const url = new URL(request.url());

            if (url.origin === RENDER_ORIGIN && request.method() === "POST") {
              const handled = yield* onPost(url, request.postDataBuffer());

              return yield* handled
                ? fulfill(route, { status: 204 })
                : notFound(route);
            }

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
            ),
            Effect.tap((page) =>
              Effect.sync(() => {
                page.on("pageerror", (error) => {
                  void run(
                    Effect.logWarning(`Render page error: ${error.message}`)
                  );
                });
                page.on("console", (message) => {
                  if (message.type() === "error") {
                    void run(
                      Effect.logWarning(`Render page: ${message.text()}`)
                    );
                  }
                });
                page.on("crash", () => {
                  void run(Effect.logError("The render page crashed"));
                });
              })
            )
          ),
          (page) => Effect.promise(() => page.close()).pipe(Effect.ignore)
        );

        const routeAll = (page: Page, onPost: PostHandler) =>
          Effect.tryPromise({
            catch: failed("route the render page", PAGE_FIX),
            try: () =>
              // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Playwright hands each intercepted request to this callback; it runs the Effect that answers it
              page.route("**/*", (route) => run(serve(onPost)(route))),
          });

        const loadRenderPage = (page: Page, onPost: PostHandler) =>
          Effect.gen(function* loadPage() {
            yield* routeAll(page, onPost);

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

        const onPage = <A>(
          onPost: PostHandler,
          use: (page: Page) => Effect.Effect<A, RenderFailed>
        ) =>
          Effect.scoped(
            Effect.gen(function* renderOnPage() {
              const page = yield* openPage;

              yield* loadRenderPage(page, onPost);

              return yield* use(page);
            })
          );

        const withPage = <A>(
          use: (page: Page) => Effect.Effect<A, RenderFailed>
        ) =>
          onPage(noPosts, use).pipe(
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

        const film = (
          request: FilmRequest,
          onFrames: (done: number) => Effect.Effect<void>
        ) =>
          Effect.gen(function* renderFilm() {
            const snapshot = yield* encodeSnapshot(request.snapshot).pipe(
              Effect.mapError(failed("encode the project", "report this bug."))
            );

            const payload = JSON.stringify(
              JSON.stringify({
                fps: request.fps,
                frames: request.frames,
                height: request.height,
                snapshot,
                sources: request.sources,
                width: request.width,
              })
            );

            const writeFailed = failed(
              "write the rendered video",
              "check that TAPEDECK_DATA_DIR is writable and has free space."
            );

            const file = yield* fs
              .open(request.output, { flag: "w" })
              .pipe(Effect.mapError(writeFailed));

            const lock = yield* Semaphore.make(1);
            const touched = yield* Ref.make(yield* Clock.currentTimeMillis);

            const touch = Clock.currentTimeMillis.pipe(
              Effect.flatMap((now) => Ref.set(touched, now))
            );

            const onPost: PostHandler = (url, body) => {
              if (url.pathname === FILM_CHUNK_PATH && body !== null) {
                const at = BigInt(url.searchParams.get("at") ?? "0");

                return lock
                  .withPermit(
                    file
                      .seek(at, "start")
                      .pipe(Effect.andThen(file.writeAll(new Uint8Array(body))))
                  )
                  .pipe(
                    Effect.mapError(writeFailed),
                    Effect.andThen(touch),
                    Effect.as(true)
                  );
              }

              if (url.pathname === FILM_FRAMES_PATH) {
                const done = Number(url.searchParams.get("done") ?? "0");

                return onFrames(done).pipe(
                  Effect.andThen(touch),
                  Effect.as(true)
                );
              }

              return Effect.succeed(false);
            };

            const stalled = Effect.gen(function* checkStall() {
              const now = yield* Clock.currentTimeMillis;
              const last = yield* Ref.get(touched);

              return yield* now - last > FILM_STALL_MS
                ? Effect.fail(
                    failed(
                      "keep rendering",
                      "check that the export copies and overlay previews play, then export again."
                    )(`no frame for ${FILM_STALL_MS / 1000} s`)
                  )
                : Effect.void;
            }).pipe(
              Effect.repeat(Schedule.spaced(STALL_CHECK)),
              Effect.andThen(Effect.never)
            );

            const answer = yield* Effect.raceFirst(
              onPage(onPost, (page) =>
                evaluate(
                  page,
                  "render the film",
                  `globalThis.tapeDeckRender.film(${payload})`
                )
              ),
              stalled
            ).pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(FilmAnswer)),
              Effect.catchTag("SchemaError", unreadable("read the film"))
            );

            yield* lock
              .withPermit(file.sync)
              .pipe(Effect.mapError(writeFailed));

            if (answer.frames !== request.frames) {
              return yield* failed(
                "render every frame",
                "report this bug."
              )(`${answer.frames} of ${request.frames} frames`);
            }

            return answer.frames;
          }).pipe(Effect.scoped);

        return Renderer.of({ film, gpu, still });
      })
    ),
};
