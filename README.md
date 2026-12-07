# Tape Deck

A live VHS effects rack for holiday films. Build a film from your own footage in the browser, or ask an agent to build one over MCP; both use the same actions on the same saved project.

![The Tape Deck editor: effects rack on the left, the preview with a FLICKER title in the centre, the title panel on the right, and the VIDEO, TITLES and MUSIC lanes below](docs/screenshots/editor.jpg)

Frames from a demo film built entirely over MCP (10 trimmed clips in 4:3, the CAMCORDER '94 look, tape transitions, two titles and an ElleAzar track):

![Eight frames from the demo film: the LAAX 2026 title over a chairlift through pine trees, a lift pylon, snowy peaks, a ridge under a cable, a chairlift tower among trees, a cable car, a chairlift on a blue sky, and the SEE YOU NEXT WINTER title over a summit, each with a camcorder date stamp](docs/screenshots/demo-frames.jpg)

- **Rack:** 11 tape effects and 7 looks, per-film or per-clip, rendered by one time-driven WebGL2 engine, so preview, stills and export match frame for frame.
- **Timeline:** trim, split, reorder, tape transitions (fade, tracking glitch, static), titles in five tape-style reveals, one music track and clip sound.
- **Overlays:** every EZCO video overlay, with alpha, blend hints and KEY GREEN for green-screen elements.
- **Agents:** every action is an MCP tool; `getStill` lets an agent look at its work, versions let it (and you) go back.

Tape Deck started from [joelhooks/rat-stack](https://github.com/joelhooks/rat-stack) and keeps its fence: strict TypeScript with Effect diagnostics, Oxlint/Oxfmt, `@effect/vitest`, lefthook and the agent hook guard. Read [AGENTS.md](./AGENTS.md) before changing code and [VISION.md](./VISION.md) for intent.

## Run it

```sh
pnpm install
cp .env.schema .env.local   # then fill in the folders
pnpm cli serve              # http://127.0.0.1:5177/
```

| Variable | Meaning | Default |
| --- | --- | --- |
| `TAPEDECK_FOOTAGE_DIR` | read-only footage root, one folder per trip | none |
| `TAPEDECK_ASSETS_DIR` | overlays and music (EZCO) | none |
| `TAPEDECK_DATA_DIR` | projects, versions, exports, media cache | none |
| `TAPEDECK_HOST` | interface to bind; the Tailscale address on the host | `127.0.0.1` |
| `TAPEDECK_PORT` | port | `5177` |

`tapedeck serve` serves:

| Path | What |
| --- | --- |
| `/` | the web app (static `apps/web` build) |
| `POST /rpc` | contracts for the browser (`toRpc`) |
| `POST /api/<contract>` | the same contracts as JSON over HTTP (`toHttpApi`); `/openapi.json`, `/docs` |
| `/mcp` | the same contracts as MCP tools over Streamable HTTP (`toToolkit`) |
| `GET /media/*` | prepared clips, overlay videos, thumbnails and stills from `<data>/cache/media`, and finished exports under `/media/exports/`, with byte ranges |
| `GET /events` | server-sent events: `JobProgress`, `ProjectChanged`, `VersionsChanged` |

`ffmpeg` and `ffprobe` must be on `PATH`. The footage folder is only read: trip indexes, thumbnails and preview copies go to `<data>/cache`, clock fixes to `<data>/trips/<trip>.json`, projects to `<data>/projects/<id>/project.json`, their versions to `<data>/projects/<id>/versions/` and their exports to `<data>/projects/<id>/exports/`.

Stills (`getStill`) and exports (`startExport`, then `listExports`) render in a headless Chromium on the host (Playwright's Chromium: `pnpm --filter @tape-deck/renderer exec playwright-core install chromium`), which needs a real GPU. An agent's unsaved edits are saved as a version when its MCP session ends (`DELETE /mcp`), after 30 minutes without a call, or when the server stops.

`tapedeck mcp` serves the tools over stdio for agents on the host.

To run it as a service that starts with the host and restarts after a crash, see [docs/host.md](docs/host.md) (`scripts/install-service.sh`).

## Check it

```sh
pnpm turbo run check test build --summarize
pnpm e2e
```

The GPU tests (engine goldens, `ExportFrames`, host stills and exports) run on the Mac mini; `TAPEDECK_GPU_TESTS=off` skips them, as CI does:

```sh
pnpm --filter @tape-deck/engine test
pnpm --filter @tape-deck/renderer test
pnpm --filter @tape-deck/web test
```

## Layout

```text
packages/capability  defineContract, implement, projections (from rat-stack)
packages/domain      ids, schemas, contracts, looks, the film plan; pure, browser-safe
packages/engine      the WebGL2 effects rack, renderAt(film time); browser only
packages/media       ffprobe, thumbnails, preview and export copies, the export sound mix; host only
packages/core        host handlers, config, footage index, job queue, events, project store, versions, assets
packages/renderer    the host renderer: Playwright Chromium behind core's Renderer port
packages/motion      easing and springs for the UI
apps/cli             tapedeck serve | mcp: the composition root
apps/web             Effect UI app on Vite: projects, the rack, the preview stage, footage, versions; render.html for stills and exports
```

## License

MIT
