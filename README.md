# Tape Deck

A live VHS effects rack for holiday films. Build a film from your own footage in the browser, or ask an agent to build one over MCP; both use the same actions on the same saved project.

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
| `GET /media/*` | prepared clips, overlay videos and thumbnails from `<data>/cache/media`, with byte ranges |
| `GET /events` | server-sent events: `JobProgress`, `ProjectChanged` |

`ffmpeg` and `ffprobe` must be on `PATH`. The footage folder is only read: trip indexes, thumbnails and preview copies go to `<data>/cache`, clock fixes to `<data>/trips/<trip>.json`, projects to `<data>/projects/<id>/project.json`.

`tapedeck mcp` serves the tools over stdio for agents on the host.

## Check it

```sh
pnpm turbo run check test build --summarize
pnpm e2e
```

## Layout

```text
packages/capability  defineContract, implement, projections (from rat-stack)
packages/domain      ids, schemas, contracts, looks, the film plan; pure, browser-safe
packages/engine      the WebGL2 effects rack, renderAt(film time); browser only
packages/media       ffprobe, thumbnails and preview copies; host only
packages/core        host handlers, config, footage index, job queue, events, project store, assets
packages/motion      easing and springs for the UI
apps/cli             tapedeck serve | mcp: the composition root
apps/web             Effect UI app on Vite: projects, the rack, the preview stage, footage
```

## License

MIT
