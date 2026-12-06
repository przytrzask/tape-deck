#!/bin/sh
set -eu

usage() {
  cat <<'USAGE'
Install `tapedeck serve` as a macOS LaunchAgent for the logged-in user.

USAGE:
  scripts/install-service.sh [--label <label>] [--env-file <file>] [--skip-build] [--dry-run]

OPTIONS:
  --label <label>     LaunchAgent label (default com.tapedeck.serve)
  --env-file <file>   Service env file (default ~/.config/tapedeck/.env)
  --skip-build        Do not run pnpm install, the build or the Chromium install
  --dry-run           Check the host and print the plist; change nothing

The env file holds TAPEDECK_FOOTAGE_DIR, TAPEDECK_ASSETS_DIR, TAPEDECK_DATA_DIR,
TAPEDECK_HOST and TAPEDECK_PORT (see deploy/macos/tapedeck.env.example). When it
is missing, the script writes one from the example and stops so you can edit it.
USAGE
}

fail() {
  echo "install-service: $*" >&2
  exit 1
}

repo=$(cd "$(dirname "$0")/.." && pwd)
label=com.tapedeck.serve
env_file="$HOME/.config/tapedeck/.env"
skip_build=false
dry_run=false

while [ $# -gt 0 ]; do
  case "$1" in
    --label) label=${2:?--label needs a value}; shift 2 ;;
    --env-file) env_file=${2:?--env-file needs a value}; shift 2 ;;
    --skip-build) skip_build=true; shift ;;
    --dry-run) dry_run=true; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; fail "Unknown option $1. Fix: use one of the options above." ;;
  esac
done

case "$label" in
  *[!A-Za-z0-9.-]* | "") fail "Label '$label' has characters launchd labels should not use. Fix: use letters, digits, dots and dashes." ;;
esac

[ "$(uname -s)" = Darwin ] || fail "This installs a launchd LaunchAgent, which needs macOS. Fix: on another OS run 'node apps/cli/dist/cli.js serve' under that OS's service manager (see docs/host.md)."

node_bin=$(command -v node || true)
[ -n "$node_bin" ] || fail "node is not on PATH. Tape Deck needs Node >= 24.18. Fix: install Node 24.18 (for example with fnm) and put it first on PATH."
"$node_bin" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>24||(a===24&&b>=18)?0:1)' ||
  fail "$node_bin is Node $("$node_bin" -v); Tape Deck needs >= 24.18. Fix: put a Node 24.18+ bin folder first on PATH and run this again."
node_dir=$(dirname "$node_bin")

service_path="$node_dir:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

ffmpeg_bin=$(PATH="$service_path" command -v ffmpeg || true)
[ -n "$ffmpeg_bin" ] || fail "ffmpeg is not in /opt/homebrew/bin or /usr/local/bin. Clips, overlays and exports need it. Fix: brew install ffmpeg."
PATH="$service_path" command -v ffprobe > /dev/null || fail "ffprobe is missing beside ffmpeg. Fix: brew install ffmpeg."
"$ffmpeg_bin" -hide_banner -encoders 2> /dev/null | grep -q libvpx-vp9 ||
  echo "install-service: warning: $ffmpeg_bin has no libvpx-vp9 encoder, so transparent overlays cannot be prepared. Fix: brew install ffmpeg (Homebrew's build has it)." >&2

if [ ! -f "$env_file" ]; then
  if [ "$dry_run" = true ]; then
    fail "Env file $env_file does not exist. Fix: run without --dry-run to write one from the example, or pass --env-file."
  fi
  tailscale_ip=$( (tailscale ip -4 || /Applications/Tailscale.app/Contents/MacOS/Tailscale ip -4) 2> /dev/null | head -n 1 || true)
  mkdir -p "$(dirname "$env_file")"
  sed \
    -e "s|/Users/you|$HOME|g" \
    -e "s|^TAPEDECK_HOST=.*|TAPEDECK_HOST=${tailscale_ip:-127.0.0.1}|" \
    "$repo/deploy/macos/tapedeck.env.example" > "$env_file"
  echo "Wrote $env_file from deploy/macos/tapedeck.env.example:"
  sed 's/^/  /' "$env_file"
  echo "Check the folders, host and port in it, then run this script again."
  exit 1
fi

if ! vars=$(PATH="$service_path" APP_ENV=production "$repo/node_modules/.bin/varlock" load --path "$repo/.env.schema" --path "$env_file" --format shell --compact); then
  fail "$env_file is not a valid service env (see the varlock report above). Fix: set the variables it names."
fi
host=$(printf '%s\n' "$vars" | sed -n "s/^export TAPEDECK_HOST='\{0,1\}\([^']*\)'\{0,1\}$/\1/p")
port=$(printf '%s\n' "$vars" | sed -n "s/^export TAPEDECK_PORT='\{0,1\}\([^']*\)'\{0,1\}$/\1/p")
data_dir=$(printf '%s\n' "$vars" | sed -n "s/^export TAPEDECK_DATA_DIR='\{0,1\}\([^']*\)'\{0,1\}$/\1/p")

log_dir="$HOME/Library/Logs/tapedeck"
[ "$label" = com.tapedeck.serve ] || log_dir="$log_dir/$label"
plist_dir="$HOME/Library/LaunchAgents"
plist="$plist_dir/$label.plist"
rendered=$(sed \
  -e "s|__LABEL__|$label|g" \
  -e "s|__REPO__|$repo|g" \
  -e "s|__PATH__|$service_path|g" \
  -e "s|__ENV_FILE__|$env_file|g" \
  -e "s|__LOG_DIR__|$log_dir|g" \
  "$repo/deploy/macos/com.tapedeck.serve.plist")

if [ "$dry_run" = true ]; then
  echo "Would install $plist (http://$host:$port/, data $data_dir, logs $log_dir):"
  printf '%s\n' "$rendered"
  exit 0
fi

if [ "$skip_build" = false ]; then
  (cd "$repo" && PATH="$node_dir:$PATH" pnpm install --frozen-lockfile && PATH="$node_dir:$PATH" pnpm turbo run build --filter=@tape-deck/cli)
  PATH="$service_path" "$node_bin" "$repo/packages/renderer/node_modules/playwright-core/cli.js" install chromium
fi
[ -f "$repo/apps/cli/dist/cli.js" ] || fail "apps/cli/dist/cli.js is missing. Fix: run without --skip-build, or run pnpm turbo run build --filter=@tape-deck/cli."

mkdir -p "$log_dir" "$plist_dir" "$data_dir"
printf '%s\n' "$rendered" > "$plist"
plutil -lint "$plist" > /dev/null || fail "The rendered plist $plist is not valid. Fix: check the paths in it for characters plist strings cannot hold (&, <)."

domain="gui/$(id -u)"
launchctl bootout "$domain/$label" 2> /dev/null || true
launchctl bootstrap "$domain" "$plist"
launchctl enable "$domain/$label"

url="http://$host:$port/"
tries=0
until curl -fs -o /dev/null --max-time 2 "$url"; do
  tries=$((tries + 1))
  [ "$tries" -lt 60 ] || fail "The service did not answer on $url within 60 seconds. Fix: read $log_dir/serve.err.log."
  sleep 1
done

echo "Tape Deck runs as $label: $url (MCP ${url}mcp). Logs: $log_dir. Remove it with scripts/uninstall-service.sh --label $label."
