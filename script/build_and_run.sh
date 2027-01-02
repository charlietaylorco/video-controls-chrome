#!/bin/bash
# Run the iOS product on a Mac. WebKit and the share inbox need a signed build.
set -euo pipefail
cd "$(dirname "$0")/.."
mode="${1:-run}"
case "$mode" in
  run|--debug|--logs|--telemetry|--verify) ;;
  *) echo "usage: $0 [run|--debug|--logs|--telemetry|--verify]" >&2; exit 2 ;;
esac
storage="${WATCHLATER_STORAGE:-/Volumes/Storage}"
bundle="$storage/Xcode/DerivedData/video-speed-chrome/Build/Products/Debug-maccatalyst/Watchlater.app"
executable="$bundle/Contents/MacOS/Watchlater"
# Only stop a previous instance from this project's debug build.
while IFS= read -r pid; do
  if [[ "$(ps -p "$pid" -o comm=)" == "$executable" ]]; then kill -TERM "$pid"; fi
done < <(pgrep -x Watchlater || true)
./apps/ios/script/xcode.sh -configuration Debug -destination 'platform=macOS,variant=Mac Catalyst' \
  -quiet build
if [[ "$mode" == --debug ]]; then exec xcrun lldb -- "$executable"; fi
/usr/bin/open -n "$bundle"
case "$mode" in
  --logs) exec /usr/bin/log stream --info --style compact --predicate 'process == "Watchlater"' ;;
  --telemetry) exec /usr/bin/log stream --info --style compact --predicate 'subsystem == "co.charlietaylor.watchlater"' ;;
  --verify)
    for attempt in {1..12}; do
      while IFS= read -r pid; do
        if [[ "$(ps -p "$pid" -o comm=)" == "$executable" ]]; then
          echo "Watchlater is running (pid $pid)."
          exit 0
        fi
      done < <(pgrep -x Watchlater || true)
      sleep 1
    done
    echo "Watchlater did not launch." >&2
    exit 1 ;;
esac
