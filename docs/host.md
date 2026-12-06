# Running Tape Deck on a host

The host is the machine that runs `tapedeck serve`: today a Mac mini, used from a MacBook over Tailscale. One process serves the web app, `/rpc`, `/api/*`, `/mcp`, `/media/*` and `/events`, runs the preparation and export jobs, and keeps one headless Chromium for stills and exports.

## What the host needs

| Need | Why | Check |
| --- | --- | --- |
| macOS for the LaunchAgent below (any OS runs `node apps/cli/dist/cli.js serve`) | the service file is launchd | `sw_vers` |
| Node `>= 24.18.0` | the repo's engines | `node -v` |
| pnpm `11.29.0` | installs and builds | `pnpm -v` |
| `ffmpeg` and `ffprobe` with `libvpx-vp9` and `libx264` (Homebrew's build has both) | trip index, previews, overlay copies, export copies and the mix | `ffmpeg -hide_banner -encoders \| grep -E 'libvpx-vp9\|libx264'` |
| Playwright's Chromium `1255` for `playwright-core 1.65.1` | stills and exports render in it | `ls ~/Library/Caches/ms-playwright/chromium-1255` |
| A real GPU (Metal on macOS) | exports render on the GPU; a GPU-less host falls back to SwiftShader, which is slow | `pnpm --filter @tape-deck/renderer test` |
| Tailscale | the browser and agents reach the host over the tailnet | `tailscale ip -4` |

launchd does not use your shell's `PATH`. The install script writes one into the service: the Node bin folder it was run with, then `/opt/homebrew/bin` and `/usr/local/bin` (for ffmpeg), then the system folders.

## Storage is the host's job

Tape Deck only reads the folders it is given. It never mounts anything.

- **Footage folder** (`TAPEDECK_FOOTAGE_DIR`, today the NAS `video/` folder): read only. Each subfolder is a trip.
- **Asset folder** (`TAPEDECK_ASSETS_DIR`, today the EZCO folder): read only. Overlay videos and music.
- **Data folder** (`TAPEDECK_DATA_DIR`): writable, on a local disk.

Mount the NAS with something that runs at login, for example a second LaunchAgent that runs `osascript -e 'mount volume "smb://<nas>/documents"'`, or a Login Item that opens the share. When the footage folder is missing, empty (an unmounted mount point) or does not answer within 10 seconds, the footage panel says **Footage folder not available** and retries every 10 seconds. Prepared clips and saved projects keep working, and an export that needs the originals waits with that reason until the folder is back.

**macOS asks once for network volumes.** The first time the service reads a network share, macOS asks whether `node` may "access files on a network volume". Until someone answers on the host's screen, reads of the share hang (Tape Deck answers _Footage folder not available … did not answer within 10 seconds_). Answer **Allow**, or allow `node` beforehand under System Settings → Privacy & Security → Files & Folders (or Full Disk Access). The permission belongs to the Node binary's path: after a Node upgrade it asks again.

## The data folder

```text
<data>/projects/<id>/project.json          the film (autosaved on every edit)
<data>/projects/<id>/versions/NNNN-*.json  versions (agent sessions, exports, saved by hand)
<data>/projects/<id>/exports/<id>-vN.mp4   finished exports and their .json summaries
<data>/trips/<trip>.json                   clock fixes per trip
<data>/cache/                              trip index, thumbnails, preview, music and overlay copies
```

**Back up `<data>/projects` and `<data>/trips`.** The exports live inside `projects/`, so a backup of projects is also a backup of the films. `<data>/cache` can be deleted at any time; it is rebuilt on demand (the first LAAX index takes ~9 s, overlay thumbnails ~90 s).

## Install the service (macOS)

```sh
cd ~/projects/tape-deck
scripts/install-service.sh            # first run writes ~/.config/tapedeck/.env and stops
$EDITOR ~/.config/tapedeck/.env       # check the folders, host and port
scripts/install-service.sh            # install deps, build, install Chromium, bootstrap, wait for HTTP
```

The env file (see `deploy/macos/tapedeck.env.example`):

```sh
APP_ENV=production
TAPEDECK_FOOTAGE_DIR=/Users/<you>/nas/documents/video
TAPEDECK_ASSETS_DIR=/Users/<you>/nas/documents/EZCO
TAPEDECK_DATA_DIR=/Users/<you>/Library/Application Support/tapedeck
TAPEDECK_HOST=<tailscale ip>          # from `tailscale ip -4`; never 0.0.0.0 without owner sign-off
TAPEDECK_PORT=5177
```

What it installs:

- `~/Library/LaunchAgents/com.tapedeck.serve.plist`, made from `deploy/macos/com.tapedeck.serve.plist`: `RunAtLoad`, `KeepAlive` (launchd restarts it within ~10 s after any exit), `ExitTimeOut` 15 s.
- The service runs `deploy/macos/tapedeck-service.sh`, which validates the env file against `.env.schema` with varlock (`APP_ENV=production` requires the three folders; an invalid file stops with varlock's report and launchd retries every 10 s) and then `exec`s `node apps/cli/dist/cli.js serve`.
- Logs: `~/Library/Logs/tapedeck/serve.log` and `serve.err.log`.

Options: `--label <label>` and `--env-file <file>` install a second, separate service (for a test on another port), `--skip-build` skips install/build/Chromium, `--dry-run` checks the host and prints the plist without changing anything.

A LaunchAgent runs in the user's login session. For Tape Deck to come back after a reboot with nobody at the keyboard, turn on automatic login for that user (System Settings → Users & Groups → Automatically log in as; FileVault must be off for this), and keep the NAS mount in the same session.

Update after a `git pull`: run `scripts/install-service.sh` again (it rebuilds and restarts the service). Stop and remove it: `scripts/uninstall-service.sh` (data, logs and the env file stay).

Useful commands:

```sh
launchctl print gui/$(id -u)/com.tapedeck.serve | grep -E 'state|pid|runs|last exit'
launchctl kickstart -k gui/$(id -u)/com.tapedeck.serve     # restart
tail -f ~/Library/Logs/tapedeck/serve.err.log
```

## Agents

Agents on the tailnet use MCP over Streamable HTTP at `http://<tailscale ip>:5177/mcp`. For Claude Code:

```sh
claude mcp add --transport http tapedeck http://<tailscale ip>:5177/mcp
```

An agent on the host itself can also run MCP over stdio (`node apps/cli/dist/cli.js mcp` with the same env); it shares the data folder but has its own job queue, so prefer the HTTP endpoint while the service runs.

## Without launchd

Any service manager works: run `node apps/cli/dist/cli.js serve` with the five `TAPEDECK_*` variables set, ffmpeg on `PATH`, Playwright's Chromium installed for the service user (`node packages/renderer/node_modules/playwright-core/cli.js install chromium`), and restart on exit.
