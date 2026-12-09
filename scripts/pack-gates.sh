#!/usr/bin/env bash
# Runs the gate of every stack pack the app lists in .factory/config.yml (FC_PACKS), then the core's
# requirement-to-test trace when traceability.id is set (FC_TRACE_ID), then the module boundaries when
# modules.roots is set (FC_MODULE_ROOTS). Fast, static checks only.
set -euo pipefail
CORE="$(cd "$(dirname "$0")/.." && pwd)"
# Run by hand on the desktop, nothing exported the config: load it (else no pack gate would run at all).
if [ -z "${FC_PACKS+x}" ] && [ -f .factory/config.yml ]; then eval "$(node "$CORE/scripts/app-config.mjs" sh)"; fi
IFS=',' read -ra PACKS <<< "${FC_PACKS:-}"
for p in "${PACKS[@]}"; do
  [ -z "$p" ] && continue
  if [ -f "$CORE/packs/$p/gate.sh" ]; then echo "pack gate: $p"; bash "$CORE/packs/$p/gate.sh"; fi
done
if [ -n "${FC_TRACE_ID:-}" ]; then echo "trace check"; node "$CORE/scripts/trace-check.mjs" .; fi
if [ -n "${FC_MODULE_ROOTS:-}" ]; then echo "module check"; node "$CORE/scripts/module-check.mjs" .; fi
