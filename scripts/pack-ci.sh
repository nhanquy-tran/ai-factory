#!/usr/bin/env bash
# Runs the PR-time CI checks of every stack pack the app lists (FC_PACKS), then their fast gates.
set -euo pipefail
CORE="$(cd "$(dirname "$0")/.." && pwd)"
IFS=',' read -ra PACKS <<< "${FC_PACKS:-}"
for p in "${PACKS[@]}"; do
  [ -z "$p" ] && continue
  if [ -f "$CORE/packs/$p/ci.sh" ]; then echo "pack ci: $p"; bash "$CORE/packs/$p/ci.sh"; fi
done
bash "$CORE/scripts/pack-gates.sh"
