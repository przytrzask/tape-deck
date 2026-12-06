#!/bin/sh
set -eu

repo=$(cd "$(dirname "$0")/../.." && pwd)
env_file=${TAPEDECK_ENV_FILE:-$HOME/.config/tapedeck/.env}

if [ ! -r "$env_file" ]; then
  echo "Tape Deck service env file not found: $env_file. The service reads its folders, host and port from it. Fix: copy deploy/macos/tapedeck.env.example there, edit it, and run scripts/install-service.sh again." >&2
  exit 78
fi

if ! vars=$(APP_ENV=production "$repo/node_modules/.bin/varlock" load --path "$repo/.env.schema" --path "$env_file" --format shell --compact); then
  echo "Tape Deck service env is invalid: $env_file (see the varlock report above). The service needs TAPEDECK_DATA_DIR, TAPEDECK_FOOTAGE_DIR and TAPEDECK_ASSETS_DIR. Fix: set the variables it names in $env_file; launchd retries every 10 seconds." >&2
  exit 78
fi

eval "$vars"
export APP_ENV=production

cd "$repo"
exec node "$repo/apps/cli/dist/cli.js" serve
