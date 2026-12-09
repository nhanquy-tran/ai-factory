#!/usr/bin/env bash
# Prints the OpenSpec change folder name for an issue, or nothing: the folder added by the spec commit
# ("spec: ... (#N)"), else a proposal that says "Implements #N" or "Issue #N".
# Usage: change-for.sh <issue>
set -uo pipefail
ISSUE="${1:?usage: change-for.sh <issue>}"
CHANGE=$(git log -E --grep "^spec: .*\(#${ISSUE}\)( \(#[0-9]+\))?$" --format= --name-only -- openspec/changes \
  | grep -oE '^openspec/changes/[^/]+' | grep -v '/archive$' | sed 's#.*/##' | sort | uniq -c | sort -rn | head -1 | awk '{print $2}')
if [ -z "$CHANGE" ] && [ -d openspec/changes ]; then
  CHANGE=$(grep -rlE "^(Implements|Issue).*#${ISSUE}([^0-9]|$)" openspec/changes --include=proposal.md | grep -v /archive/ | head -1 | xargs -r dirname | xargs -r basename)
fi
echo "$CHANGE"
