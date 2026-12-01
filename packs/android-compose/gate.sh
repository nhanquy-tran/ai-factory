#!/usr/bin/env bash
# Pack gate for Android Compose apps, run from the app root by the build after the app's check command.
# Node only, no Gradle: privacy (no network or logging outside allowed modules) and navigation wiring.
set -euo pipefail
DIR="$(dirname "$0")"
status=0
node "$DIR/privacy-check.mjs" . || status=1
node "$DIR/nav-check.mjs" . || status=1
exit "$status"
