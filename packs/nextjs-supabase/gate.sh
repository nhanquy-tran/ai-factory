#!/usr/bin/env bash
# Pack gate for Next.js + Supabase apps, run by the build after the app's check command.
set -euo pipefail
node "$(dirname "$0")/wiring-check.mjs" "${FC_WEB_ROOT:-apps/web/src}"
