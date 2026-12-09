#!/usr/bin/env bash
# PR check for numbered Postgres migrations: applied files never change, NNNN_name.sql numbered above main,
# and destructive SQL only with the owner's label migration-approved.
set -euo pipefail
HERE="$(dirname "$0")"
MIG="${FC_MIGRATIONS:-packages/db/migrations}"
BASE="${GITHUB_BASE_REF:-main}"
git fetch -q origin "$BASE"
TOUCHED=$(git diff --name-status --diff-filter=DMR "origin/$BASE"...HEAD -- "$MIG/")
[ -n "$TOUCHED" ] && { echo "::error::Applied migrations must not change. Add a new migration instead:"; echo "$TOUCHED"; exit 1; }
ALL=$( (ls "$MIG" 2>/dev/null || true) | paste -sd, -)
MAIN=$(git ls-tree --name-only "origin/$BASE" "$MIG/" | paste -sd, -)
NEW_FILES=$(git diff --name-only --diff-filter=A "origin/$BASE"...HEAD -- "$MIG/")
node "$HERE/migration-numbers.mjs" "$ALL" "$MAIN" "$(echo "$NEW_FILES" | paste -sd, -)"
if [ -n "$NEW_FILES" ]; then
  FOUND=$(node "$HERE/../nextjs-supabase/destructive-sql.mjs" $NEW_FILES)
  if [ -n "$FOUND" ]; then
    APPROVED=$(gh pr view "${PR:-}" --json labels -q ".labels[].name" 2>/dev/null | grep -cx migration-approved || true)
    if [ "${APPROVED:-0}" -eq 0 ]; then
      echo "::error::This migration loses data or breaks the running app. The owner adds the label migration-approved, then re-runs this check:"
      echo "$FOUND"; exit 1
    fi
    echo "Destructive migration approved by the owner (label migration-approved):"; echo "$FOUND"
  fi
fi
echo "Migrations OK (new: ${NEW_FILES:-none})"
