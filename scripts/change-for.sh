#!/usr/bin/env bash
# Prints the OpenSpec change folder for an issue, or nothing (the build then stops for a human).
#   1. The proposal that claims the issue ("Implements #N" or "Issue #N"). Two claims: nothing (ambiguous).
#   2. Else the folder the spec commit "spec: ... (#N)" added, skipping folders whose proposal claims another
#      issue: a batch commit "spec: ... (#16) (#17) (#23)" adds several changes (mycrm #17, #25, #32).
# Usage: change-for.sh <issue>
set -uo pipefail
ISSUE="${1:?usage: change-for.sh <issue>}"
CLAIM="^(Implements|Issue)[^#]*(#[0-9]+[^#]*)*#${ISSUE}([^0-9]|$)"
[ -d openspec/changes ] || exit 0

CLAIMS=$(grep -rlE "$CLAIM" openspec/changes --include=proposal.md 2>/dev/null | grep -v /archive/ | xargs -r -n1 dirname | xargs -r -n1 basename | sort -u)
COUNT=$(printf '%s' "$CLAIMS" | grep -c . || true)
if [ "$COUNT" = 1 ]; then echo "$CLAIMS"; exit 0; fi
if [ "$COUNT" -gt 1 ]; then echo "change-for: #${ISSUE} is claimed by several proposals: $(echo $CLAIMS)" >&2; exit 0; fi

git log -E --grep "^spec: .*\(#${ISSUE}\)" --format= --name-only -- openspec/changes \
  | grep -oE '^openspec/changes/[^/]+' | grep -v '/archive$' | sed 's#.*/##' | sort | uniq -c | sort -rn | awk '{print $2}' \
  | while read -r C; do
      P="openspec/changes/$C/proposal.md"
      [ -f "$P" ] || continue
      # A proposal that implements another issue is not this issue's change.
      if grep -qE '^(Implements|Issue)[^#]*#[0-9]' "$P"; then continue; fi
      echo "$C"
      break
    done
exit 0
