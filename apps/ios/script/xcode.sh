#!/bin/bash
# Settings shared by device, simulator and Mac Catalyst builds.
set -euo pipefail
cd "$(dirname "$0")/../../.."
export DEVELOPER_DIR="$(xcode-select -p)"
storage="${WATCHLATER_STORAGE:-/Volumes/Storage}"
if [[ ! -d "$storage" || ! -w "$storage" ]]; then
  echo "Mount writable development storage at $storage." >&2
  exit 1
fi
export TMPDIR="$storage/DevTmp/video-speed-chrome/xcode"
mkdir -p "$TMPDIR" "$storage/Xcode/DerivedData/video-speed-chrome" \
  "$storage/Xcode/SourcePackages/video-speed-chrome" "$storage/Xcode/PackageCache"
exec xcodebuild -project apps/ios/Watchlater.xcodeproj -scheme Watchlater \
  -derivedDataPath "$storage/Xcode/DerivedData/video-speed-chrome" \
  -clonedSourcePackagesDirPath "$storage/Xcode/SourcePackages/video-speed-chrome" \
  -packageCachePath "$storage/Xcode/PackageCache" "$@"
