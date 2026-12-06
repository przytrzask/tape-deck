#!/bin/sh
set -eu

label=com.tapedeck.serve

while [ $# -gt 0 ]; do
  case "$1" in
    --label) label=${2:?--label needs a value}; shift 2 ;;
    -h | --help)
      echo "USAGE: scripts/uninstall-service.sh [--label <label>]"
      echo "Stops the Tape Deck LaunchAgent and removes its plist. Projects, exports, the media cache, logs and the env file stay."
      exit 0
      ;;
    *) echo "uninstall-service: Unknown option $1. Fix: use --label <label>." >&2; exit 1 ;;
  esac
done

plist="$HOME/Library/LaunchAgents/$label.plist"

launchctl bootout "gui/$(id -u)/$label" 2> /dev/null || true
rm -f "$plist"
echo "Removed $label. Data, logs ($HOME/Library/Logs/tapedeck) and the env file were left in place."
