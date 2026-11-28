#!/usr/bin/env bash
# Runs the gate of every stack pack the app lists in .factory/config.yml (FC_PACKS). Fast, static checks only.
set -euo pipefail
CORE="$(cd "$(dirname "$0")/.." && pwd)"
IFS=',' read -ra PACKS <<< "${FC_PACKS:-}"
for p in "${PACKS[@]}"; do
  [ -z "$p" ] && continue
  if [ -f "$CORE/packs/$p/gate.sh" ]; then echo "pack gate: $p"; bash "$CORE/packs/$p/gate.sh"; fi
done
