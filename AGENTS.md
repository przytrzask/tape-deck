# Agent instructions

For a non-trivial task, start with `skills/rat-stack-mode`.

This file is the repo law for agents and contributors. It holds commands, validation rules, architecture constraints, and project stop rules. Read `VISION.md` for intent before planning substantial work. `VISION.md` does not override this file. Pi sessions also load `.pi/APPEND_SYSTEM.md` and the repo-local extension `.pi/extensions/project.ts`.

Tape Deck started from [joelhooks/rat-stack](https://github.com/joelhooks/rat-stack) at `5fc72b2` and was cut down with the README "Keep or cut" recipes. The fence (lint plugins, Effect diagnostics, hooks) is kept as is.

## Stack contract

Workspace `package.json` files declare the pinned stack. Keep dependencies exact. Repo-local config wins. Record drift instead of silently migrating the project.

- pnpm workspaces + Turborepo (`apps/*`, `packages/*`)
- Node `>=24.18.0` and pnpm `11.29.0`; do not replace pnpm with Bun or npm for installs
- Effect `4.2.0` and `@effect/platform-node` `4.2.0`. Every Effect package resolves to one runtime. Crypto lives in `effect/crypto/*`.
- Effect 4.2 ships `effect/ui`, `effect/ui/html`, and `effect/ui/kit` as unstable exports. `apps/web` uses them on Vite.
- No XState. Jobs (ffmpeg, exports) are Effect fibers over `effect/process` `ChildProcess`, with a small in-process queue.
- No Alchemy and no cloud stack. Tape Deck runs on a host the owner controls (today a Mac mini as a launchd service).
- TypeScript `7.0.2` in strict mode, patched by `@effect/tsgo` `0.74.1` in `prepare` so the Effect language service diagnostics in `tsconfig.base.json` fail `tsc`, not just the editor. Escape hatch for a real boundary: `// @effect-diagnostics-next-line <rule>:off` with a reason
- `@yielded/effect-tsrs` `0.2.3` runs `typecheck` and `check` with `diagnostics --project tsconfig.json --strict --type-check`. Keep `ignoreEffectWarningsInTscExitCode` false. Patched TypeScript runs through `typecheck:tsc` at checker bumps (`pnpm bump:checkers`), not on every run.
- Plain tsrs `7.1.0-beta.tsrs6` stays in `typecheck:fast`. It has no Effect diagnostics; use `typecheck` or `check` for those.
- `playwright-core` `1.65.1` (Chromium 159, already in the lockfile through `@e2e-dev/web`) and `vite` `8.4.0` drive the engine pixel tests: Vite bundles a test page, Playwright renders it on the GPU.
- `@effect/vitest` `4.2.0` for every Effect test: `it.effect` and `it.layer(layer)`; `Effect.run*` and `ManagedRuntime.make` in test files are a lint error
- `@oxlint/plugins` `1.96.0` for the typed lint rules in `scripts/oxlint-plugin-*.ts` and the vendored [anti-slop](https://github.com/dmmulroy/anti-slop) rules in `tools/oxlint/anti-slop/`. The MIT rules from Landmines live in `tools/oxlint/landmines/`; `pnpm check:landmines` enforces exact, reasoned budget entries.
- Oxlint `1.96.0` with Ultracite `8.3.2`, Oxfmt `0.81.0`, and Turborepo `2.11.13`
- varlock `1.25.0`: declare every env var in `.env.schema`, never read `.env.local` directly, run `pnpm env:check` after schema edits
- The [e2e](https://e2e.com) runner `e2e` `0.26.1` with `@e2e-dev/web` `0.17.2` drives the end-to-end harness: `e2e.config.ts` starts `tapedeck serve` on a free port with a fresh data folder, and `pnpm e2e` runs `e2e/*.e2e.ts`. Its MCP server can open a live session on the same config.

The base Effect plugin owns diagnostic severity. Child configs may add exact `allowedUnstableApis` only for modules warned about in that scope.

## Packages

- **`@tape-deck/capability`** (`packages/capability`): `defineContract`, `implement`, and the `toCommand`, `toHttpApi`, `toToolkit`, `toRpc`, `toRpcGroup` and browser-safe `toWebMcp` projections. Kept from rat-stack unchanged apart from the code-mode cut.
- **`@tape-deck/domain`** (`packages/domain`): pure and browser-safe. Ids, schemas and every contract (`defineContract`: names and schemas only), effect ids and param schemas (no GLSL), `Look`, the built-in `PRESETS`, `BLEND_MODES` (LIGHTEN is index 7) and `blendHint` (the mode an overlay's file name suggests: `_HardLight`, `_Multiply`, `_Overlay`, `_Lighten`, `_Alpha_Normal`, vignettes MULTIPLY; burns, flashes, leaks and dark videos SCREEN; bright ones MULTIPLY), the `Project` schema, the pure edits (`addClip`, `toggleEffect`, `setLook`, `trimClip`, `splitClip`, `moveClip`, `setClipLook`, `setTransition`, `setMusic`, `addTitle`, `updateTitle`, `moveTitle`, `removeTitle`, … each `project → Result<project, EditRejected>` or `project → project`) and `planFilm`/`planProject`/`segmentsAt`/`transitionAt`, and `filmTimeline` (each clip's span in film time; every `ProjectSnapshot` carries it as `timeline`, so agents can aim `getStill`). A tape transition sits on a cut (`Segment.transitionIn`: FADE 0.5 s each side, TRACKING_GLITCH 0.25 s each side, STATIC 2 frames each side, each side at most half its clip) and never changes the film's length; inside its window `segmentsAt` answers the playing segment first and the other one held at its own first or last frame. A **title** (`titles.ts`, `project.titles`, which decodes as `[]` from a file or server without it) sits in film time from `startUs` to `endUs`, independent of the clips: text (lines split by `\n`), `style` TYPEWRITER/LETTER/WORD/LINE/FLICKER, `font` CAMCORDER/SANS, `size` S/M/L, `position` TOP/CENTRE/BOTTOM, `layer` UNDER (drawn into the source before the look) or OVER (on top, clean), `inUs`/`outUs` (0.6 s by default; the outro is the intro reversed; `titleMomentAt` shares a short title between them). The title edits keep each title inside the film, at least 0.5 s long and with some text; a clip edit that shortens the film leaves a title past the end saved and not drawn. `planFilm` carries the titles in `FilmPlan.titles`. The browser applies the same edits locally before the server answers. Imports only `effect` and `@tape-deck/capability/contract`.
- **`@tape-deck/engine`** (`packages/engine`): browser only. The WebGL2 effects rack (`createEngine(canvas)` → `setPlan`, `renderAt(tUs, frames)`, `resize`, `dispose`), one file per effect under `src/effects/` (the overlay pass multiplies its opacity by the video's alpha, and with `key` 1 (KEY GREEN) by a chroma-key alpha: CbCr distance from pure green past `similarity`, eased over `softness`, with `spill` desaturating the edges), one final mix pass per tape transition under `src/transitions/` (a TRACKING_GLITCH renders both segments with their own looks and rolls one into the other; FADE and STATIC work on the playing segment), titles under `src/titles/` (`TitleArtist` lays each title out once per text, font, size and frame size, draws the glyphs a pure `revealTitle(style, moment, tUs)` shows into a mask canvas and that mask with a hard drop shadow and a soft halo onto a layer canvas; the `titles` pass mixes the layer over the picture right after SOURCE for UNDER titles, and after the chain or the transition for OVER ones; with no title on screen no pass runs), `FrameSource` and `TestFrames`; the title fonts (VT323 for CAMCORDER, Inter Extra Bold for SANS, OFL, latin and latin-ext woff2 with their licences) live in `assets/fonts/`, and the browser loads them with `loadTitleFonts(document.fonts)` before the first frame (the preview's `EngineStage`, the render page and the golden harness); `PRESETS` is re-exported from domain. Plain synchronous code: every input is a function of film time. Imports only `effect` and `@tape-deck/domain`.
- **`@tape-deck/media`** (`packages/media`): host only. ffprobe → `ClipInfo` (camera, rotation, displayed size, HDR, wall-clock date, `.LRF` pairing), thumbnails, preview copies (`.LRF` stream copy or 1280 px H.264 30 fps, `h264_videotoolbox` with a `libx264` fallback, rotation turned by a filter) `-progress` parsing, export copies (`makeExportCopy`: the used range of an original, `-ss` before `-i`, rotation fixed, scaled to the export's long edge, resampled to the film's frame rate so copy frame k is source time start + k/fps, H.264 High at 40/120 Mb/s, the sound as a 48 kHz WAV beside it) and the export mix (`mixAudio`: each segment's sound trimmed by sample, its gain, silence where a clip has none, concatenated and padded to exactly `frames/fps`, with the music under it when the film has one (trimmed to the film, its gain, a fade-out of at most 3 s ending where it stops, `amix` without normalising), muxed with the rendered video as AAC 192k with `+faststart`). `music.ts` probes audio files and makes a music track's browser copy (48 kHz stereo AAC `.m4a`). `overlay-copy.ts` probes an overlay video (alpha from its pixel format or a WebM `alpha_mode`) and makes its one copy for preview and export: at most 1920 px, 30 fps, picture only, VP9 `yuva420p` WebM for a transparent video and H.264 MP4 otherwise, plus a 320 px thumbnail (transparent ones over grey). Tools run through `effect/process`; paths come in from core. `@tape-deck/media/testing` holds `FixtureFootage` (runs `scripts/make-fixture-footage.sh` into a temp folder), `makeFakeSpawner`, and the ffprobe helpers the export tests use (`inspectMp4`, `frameLumas`, `loudestUs`, `makeFlashClip`). Imports only `effect` and `@tape-deck/domain`.
- **`@tape-deck/core`** (`packages/core`): host only. `TapeDeckConfig`, the contract handlers (`implement`), and the services `Footage` (trip list, cached trip index, clock fixes, thumbnails, preview preparation), `JobQueue` (one queue per job kind, Effect fibers, cancel interrupts the fiber and so kills ffmpeg), `Events` (PubSub behind `GET /events`), `ProjectStore` (`<data>/projects/<id>/project.json`, one lock per project, atomic write, revision + 1, `ProjectChanged` event, and the in-memory undo/redo history of the last 100 edits per project behind the `undo` and `redo` contracts) `Assets` (overlay videos and music tracks in `TAPEDECK_ASSETS_DIR`; `listOverlays` lists each byte-identical video once (same size and the same sampled bytes; the shallowest path is kept, the others still work as ids), leaves out template placeholders (`Source Footage`, `Placeholder`, `Tutorial/`), answers each one's blend hint (unhinted bright videos MULTIPLY, measured on the thumbnail), transparency and `greenScreen` (at least 10 % of the thumbnail screen green, G ≥ 160 and G − max(R, B) ≥ 110, stored as `greenShare` in `info.json`; a green-screen video suggests NORMAL and KEY GREEN on), rescans the folder behind the last answer every 5 minutes, and starts one `thumbnails` job (subject `overlays`) for missing thumbnails; an overlay's copy is an `overlay` job into `<data>/cache/media/overlays/<asset>/overlay.{mp4,webm}` with `info.json` and `thumb.jpg` beside it; music is any audio file outside `SFX` folders, its browser copy is a `music` job), `Versions` (`<data>/projects/<id>/versions/NNNN-<slug>.json` full snapshots; a restore saves the replaced state first and goes through `ProjectStore.replace`, so `undo` takes it back; `VersionsChanged` event) and `AgentEdits` (which MCP sessions have unsaved edits: `ProjectStore` records an edit when the `Caller` reference is an agent; `Versions` saves `agent: <client> session <id>` when the session ends with `DELETE /mcp`, after 30 minutes idle, or at shutdown). `CoreServices` provides all seven. `Renderer` is a port (no layer in core) for `getStill` (`still`) and exports (`film`); `@tape-deck/renderer` implements it. The export job (`src/jobs/export.ts`, job kind `export`, one at a time) waits and retries every 10 s while the footage or asset folder is missing (the reason is the running job's `message`), makes export copies into `<data>/cache/media/export-work/<project>/` (0–20 %), renders through `Renderer.film` (20–90 %), mixes the clip sound and the music from its original file in the asset folder (90–100 %), saves `<data>/projects/<id>/exports/<id>-vN.mp4` with a `.json` summary beside it and a version `exported vN`, and always removes its work folder (cancel included).
- **`@tape-deck/renderer`** (`packages/renderer`): host only. `PlaywrightRenderer.layer({ webRoot })` implements core's `Renderer` port with one lazy Playwright Chromium (`--use-angle=metal` on macOS, relaunched when it disconnects). Each still or film opens `http://localhost/render.html` in a fresh page whose requests are answered from `apps/web/dist` and `<data>/cache/media` (byte ranges, at most 8 MiB per answer, because a larger CDP message closes the DevTools pipe) by `page.route`, so it needs no running HTTP server and works for `tapedeck mcp` too. A film's encoded MP4 comes back as `POST /__film/chunk?at=<byte>` requests written at their offsets, and progress as `POST /__film/frames?done=<n>`; a film fails when no frame arrives for 3 minutes. Its `@gpu` tests run `getStill` and a frame-exact export end to end.
- **`@tape-deck/motion`** (`packages/motion`): easing, tweens and springs for the UI. Dependency-free.
- **`@tape-deck/cli`** (`apps/cli`): the `tapedeck` binary and composition root. `tapedeck serve` serves the web build, `/rpc`, `/api/*`, `/openapi.json`, `/docs` and MCP over Streamable HTTP at `/mcp`; `tapedeck mcp` serves MCP over stdio.
- **`@tape-deck/web`** (`apps/web`): Effect UI app on Vite. Talks to the host only through an `RpcClient` over `toRpcGroup(contracts)` at `/rpc` (Commands and Queries in `src/client/`; `SendEdit` turns a host defect, such as `Unknown request tag` from a server older than the page, into a `RequestFailed` the editor shows, so the editor stays up) and `EventSource` on `/events` (`src/client/events.ts`). Views (`src/views/`) send messages only. The engine runs in the `EngineStage` mount (`src/features/stage/`), which owns the canvas, the `<video>` elements (`PreviewFrames`; `ClipVideos` keeps one element per clip, not per source file, so the next clip is cued on its own element and clips cut from one file never seek each other) and the playback clock; it reports Started, Stats, Lost and Playhead (≤ 10 Hz) back to the Model. The timeline (`src/views/timeline.ts`) measures its track with the `TrackWidth` mount (`src/features/timeline/`); a drag applies the domain edit locally on every move and sends one RPC on release. `render.html` (`src/features/render/render-page.ts`) is the host renderer's page, with no UI: `ExportFrames` decodes frame-exact source, overlay and ghost-history frames with Mediabunny (`prepare(tUs)` before `engine.renderAt`), and the page answers `tapeDeckRender.still(json)` with a JPEG and `tapeDeckRender.film(json)` with a frame-exact H.264 MP4 (WebCodecs through Mediabunny's `CanvasSource`, keyframe every 2 s, sent to the host through `RenderHost` in `src/client/render-host.ts`). `ExportFrames` decodes each file sequentially and keeps only the frames the current frame needs. The overlay SOURCE (`src/views/rack.ts`) is a searchable list with thumbnails; picking a video also sets its suggested blend mode, and KEY GREEN on for a green-screen video (tagged `KEY`). PARAMETERS shows a two-option `OFF`/… select as an ON/OFF switch, and range params with `onlyWith` only while that param is on. The editor's EXPORT panel (`src/views/export-panel.ts`) starts an export, follows its `JobProgress` events and links the finished files. The timeline has a cut marker between clips that opens a transition picker, a TITLES lane (`src/views/titles-lane.ts`: blocks move and trim like clips, snapping to cuts, the playhead and other titles' edges within 8 px and to film frames otherwise, one `moveTitle` on release; `+ TITLE` and the T key add a 3 s FLICKER CAMCORDER title at the playhead, select it and focus its text) with the TITLE panel (`src/views/title-panel.ts`: text, style, font, size, position, layer, in/out, REMOVE TITLE; keys typed in the text field never fire shortcuts), and a MUSIC lane; the MUSIC panel (`src/views/music-panel.ts`) picks the track and its level, and the FILM panel's CUTS sets the film's default transition. The preview plays each clip's sound at its level and the music in an `<audio>` that follows the playhead with the export's fade-out (levels above 100 % play at 100 % in the browser).

`ffmpeg` and `ffprobe` must be on `PATH` for `tapedeck serve` and for the media, core and CLI tests.

## Nouns

- **Contract**: `packages/domain/src/contracts.ts`. Name, schemas, failure and annotations. Browser-safe.
- **Capability**: `packages/core/src/handlers/<area>.ts`. Binds one contract to its host handler with `implement`.
- **Projection**: `packages/capability/src/to-<surface>.ts`. Exposes capabilities on one surface.
- **Composition root**: `apps/cli/src/surfaces.ts`. The only place projections are instantiated.
- **Client**: `apps/web/src/client/`. Owns transport (`RpcClient`); views send Messages only.

## Commands

- **`pnpm install`**: Install workspace dependencies
- **`pnpm check`**: Typecheck, verify formatting, and run type-aware linting
- **`pnpm fix`**: Apply Oxfmt and safe Oxlint fixes
- **`pnpm test`**: Build and run the Vitest suite once
- **`pnpm build`**: Compile package outputs, including the `apps/web` Vite build
- **`pnpm cli <args>`**: Build and run the `tapedeck` CLI, for example `pnpm cli serve`
- **`pnpm --filter @tape-deck/engine test`**: Engine pixel goldens and repeatability in headless Chromium (`playwright-core`, `--use-angle=metal` on macOS). They need a GPU; `TAPEDECK_GPU_TESTS=off` skips them (CI sets it). A real-GPU check fails the suite when Chromium falls back to SwiftShader
- **`pnpm --filter @tape-deck/renderer test`**: The `@gpu` host renderer tests (`getStill` and a 3-clip export through Playwright Chromium and the built `render.html`, checked with ffprobe: frame count, constant step, avc1 High, AAC, A/V within one frame, a flash on its frame). **`pnpm --filter @tape-deck/web test`** also runs the `ExportFrames` pixel test (Mediabunny decode of an H.264 copy of `TestFrames` against the engine goldens, through `@tape-deck/engine/testing`). Both need a GPU and skip with `TAPEDECK_GPU_TESTS=off`; they run only on the Mac mini (and in its pre-commit hook), never in CI
- **`pnpm --filter @tape-deck/engine goldens -- --poc <vhs-memories/app>`**: Rewrite the engine goldens and `packages/engine/test/goldens/index.html`. `--poc` also rewrites the goldens that come from the POC engine and the POC column of the contact sheet; without it those goldens are kept
- **`pnpm e2e`**: Build, start `tapedeck serve` on a free port with a fresh data folder under `.e2e/data/`, and run `e2e/*.e2e.ts`; then run `e2e/offline/*.e2e.ts` (`e2e.offline.config.ts`) on a server of its own, because those tests take the fixture footage folder away; then `e2e/fresh/*.e2e.ts` (`e2e.fresh.config.ts`) on another, because they need a host no other test has added a project to
- **`scripts/install-service.sh`** / **`scripts/uninstall-service.sh`**: Install or remove `tapedeck serve` as a macOS LaunchAgent (see `docs/host.md`)
- **`pnpm typecheck`** / **`pnpm typecheck:fast`** / **`pnpm typecheck:tsc`**: strict effect-tsrs / fast tsrs / patched tsc
- **`pnpm bump:checkers`**: Bump both checker pins and run parity; never commits
- **`pnpm vendor:agent-sources`**: Shallow-clone Effect and effect-solutions source mirrors into `.agent_sources/`
- **`pnpm exec lefthook install`**: Install git hooks (also via `prepare`)
- **`pnpm turbo run check test build --summarize`**: Required validation before claiming a change is ready

Run `pnpm fix` only when you intend to rewrite files. Finish with `pnpm turbo run check test build --summarize`.

## Configuration

`.env.schema` declares `TAPEDECK_FOOTAGE_DIR`, `TAPEDECK_ASSETS_DIR`, `TAPEDECK_DATA_DIR`, `TAPEDECK_HOST` (default `127.0.0.1`) and `TAPEDECK_PORT` (default `5177`). `TapeDeckConfig` in `packages/core/src/config.ts` reads them through Effect `Config`; tests use `TapeDeckConfig.configLayer`. `TAPEDECK_DATA_DIR` is required by every command that touches projects. The footage and asset folders are optional for development: a missing, empty or unanswering (10 s) footage folder answers `FootageUnavailable`, and the server keeps running. `APP_ENV=production` (the host service) makes varlock require all three folders. `pnpm cli` runs through `varlock run`, so `.env.local` applies.

The host service (`docs/host.md`): `scripts/install-service.sh` renders `deploy/macos/com.tapedeck.serve.plist` into `~/Library/LaunchAgents` (`--label`, `--env-file`, `--skip-build`, `--dry-run`), and launchd runs `deploy/macos/tapedeck-service.sh`, which validates `~/.config/tapedeck/.env` with varlock and `exec`s `node apps/cli/dist/cli.js serve`. `scripts/uninstall-service.sh` removes it. Never leave a test service installed: use a test label and port, then uninstall it.

## Fence (cheating is uncomfortable)

- Lefthook pre-commit checks and tests a private checkout of the Git index. Turbo selects changed workspaces and their dependents against `HEAD`, always runs root lint, and runs the full graph when shared root inputs change.
- Agents must not use `git … --no-verify` (or equivalent hook bypass)
- Blocked by: Pi `.pi/extensions/git-interceptor`, Cursor `.cursor/hooks.json`, Claude Code `.claude/settings.json`
- Policy source: `scripts/vcs-command-policy.js`

If a hook fails, fix the failure. Do not disable the fence.

## Source-first Effect work

Before writing, reviewing, or refactoring Effect code, read the installed Effect package's `AGENTS.md` first, for example `packages/core/node_modules/effect/AGENTS.md`. Then inspect the vendored source (`pnpm vendor:agent-sources`, `.agent_sources/github.com/Effect-TS/effect/`). Mirrors are reference material; exclude them from typecheck, test, lint, and format.

## Source control

Preserve existing work. Inspect status before editing, stage only files changed for the current task, and do not commit generated output, secrets, footage, or populated `.agent_sources/github.com/` trees. Never pass `--no-verify` to git. The footage folder (the NAS) is read-only input: never write to it.

## Project law

- One contract, every surface. Define each action once in `packages/domain/src/contracts.ts` with `defineContract`; bind it in `packages/core` with `implement`; add it to `capabilities`. The browser (`/rpc`), scripts (`/api/*`) and agents (`/mcp`, `tapedeck mcp`) are projections. Do not add a route, RPC or tool that bypasses its contract. Byte-range media (`/media/*`, including `/media/exports/<project>/<file>`) and progress (`/events`, SSE) are the only plain routes, because the projections carry JSON only.
- Schemas are the contract. Input, output, and failure are Effect `Schema`; JSON Schema, OpenAPI, and MCP tool schemas are derived, never hand-written.
- The user and agents use the same actions. An agent never drives the browser UI.
- Every edit goes through the server, one queue per project. The browser may apply the same pure `domain` function locally for instant feedback, then adopts the server snapshot.
- Times are integer microseconds. Frame numbers are computed at render time.
- The engine is time-driven: every input is a function of film time. Per-frame data never enters a Model; UI → GPU goes through mount args, GPU → UI through throttled streams (2–10 Hz).
- Errors are part of the interface. Name the failure, keep its source context, say how to fix it, and fail at the boundary. Fence messages read `<what>. <why>. Fix: <step>`.
- Prefer property and model tests over example tests. Tautological and change-detector tests are considered harmful.
- No comments in code. `no-comments/no-comments` bans them. Tool directives keep their reason after `--`; a one-line `SAFETY:` invariant sits above a type assertion.
- Diagnostic and lint overrides are targeted and explained: `// @effect-diagnostics-next-line <rule>:off -- <reason>`, `// oxlint-disable-next-line <rule> -- <reason>`.
- Pins stay exact.

## Architecture

```text
domain ──► core ──► cli
domain ──► media ──► core
capability ──► domain, core
domain ──► web   (contracts only, via @tape-deck/capability/rpc-group)
domain ──► engine ──► web
core ──► renderer ──► cli   (renderer implements core's Renderer port)
```

- `packages/domain` imports only `effect` and `@tape-deck/capability/contract`: no Node built-ins, no `@tape-deck/core`. `rat-stack-boundaries/no-cross-layer-imports` enforces it.
- `packages/engine/src` imports only `effect`, `@tape-deck/domain` and its own modules. The same rule enforces it.
- `packages/media/src` imports only `effect`, `@tape-deck/domain` and its own modules. The same rule enforces it; `rat-stack-boundaries/no-core-adapters` lets core import it.
- `apps/web` never imports `@tape-deck/core`, `@tape-deck/media` or Node built-ins. The same rule enforces it for every file in `apps/web/src`.
- `rat-stack-boundaries/no-hand-rolled-surface` keeps `Rpc.make`, `RpcGroup.make`, `HttpApi*`, `Tool.make` and `Toolkit.make` inside `packages/capability`.
- `apps/cli/src/surfaces.ts` is the composition root: `toHttpApi` (`/api/*`, OpenAPI), `toRpc` (`/rpc`), `toToolkit` (`/mcp` over HTTP and `tapedeck mcp` over stdio), `/media/*` (`HttpStaticServer` over `<data>/cache/media`, byte ranges), `/media/exports/<project>/<id>-vN.mp4` (a project's finished exports from `<data>/projects/<id>/exports/`, nothing else from the project folder), `/events` (server-sent events from `Events`), and the static web build at `/`. It provides `CoreServices` and `PlaywrightRenderer` once (`HostServices`), so every surface shares one job queue, one event hub and one browser. MCP tool calls run through the `agentSessions` middleware, which provides the agent `Caller`; `closedSessions` saves a version when `DELETE /mcp` ends a session; `getStill` answers MCP with an image block plus its details as text.
- `packages/core/src` cannot import Playwright or any adapter (`rat-stack-boundaries/no-core-adapters`); host adapters such as `@tape-deck/renderer` implement a core port and are provided by the composition root.
- `packages/core/src/config.ts` is the reference service shape: a `Context.Service` with a production `layer` and a `configLayer` for tests.

## Boundaries and sign-off

- Safe by default: adding a contract in `packages/domain` with its handler in `packages/core`; new or tightened tests; README, AGENTS.md and VISION.md edits; tightening a lint rule; adding a dependency at an exact pin once a cold `pnpm install --frozen-lockfile` and the full gate pass.
- **Approved by the owner (2026-12-05, PRD/TDD):** `tapedeck serve` binds `TAPEDECK_HOST`, which may be the host's Tailscale address. This replaces rat-stack's "loopback only" rule. Binding `0.0.0.0` or any internet-facing address still needs owner sign-off. There is no login: the tailnet is the access boundary.
- Needs owner sign-off: any edit to `oxlint.config.ts`, the diagnostics map in `tsconfig.base.json`, `lefthook.yml`, or `scripts/vcs-command-policy.js` that loosens the fence; exposing the server beyond the tailnet; writing to the footage folder; vendoring a package as a `file:` tarball; deleting `.agent_sources/` or `vendor/`.

## Worker autonomy ladder

- **0 — Do it**: Fix your own red CI or failing hook. Read, edit, and test inside your write scope.
- **1 — Do it and report**: Commit on your branch. Tighten a test. Edit docs. Report what changed and which checks ran.
- **2 — Ask the owner**: A choice that changes scope, a guarantee, or the design, where the repo does not decide.
- **3 — Owner sign-off**: Everything in "Needs owner sign-off" above.
- **Never**: `--no-verify` or any hook bypass. Force-pushing. Secrets or footage in a commit.
