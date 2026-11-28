#!/usr/bin/env bash
# Fails if a PR adds a migration whose version is not newer than every migration on main,
# if two migrations share a version (Supabase rejects both on push), or if a migration that is
# already on main is changed, renamed or deleted (applied migrations are immutable).
set -euo pipefail
MIG="${FC_MIGRATIONS:-supabase/migrations}"
# The PR base (main for factory PRs); a push or dispatched run compares with main.
BASE="${GITHUB_BASE_REF:-main}"
git fetch -q origin "$BASE"
TOUCHED=$(git diff --name-status --diff-filter=DMR "origin/$BASE"...HEAD -- "$MIG/")
[ -n "$TOUCHED" ] && { echo "::error::Applied migrations must not change. Add a new migration instead:"; echo "$TOUCHED"; exit 1; }
DUP=$(ls "$MIG/" | cut -d_ -f1 | sort | uniq -d)
[ -n "$DUP" ] && { echo "::error::Duplicate migration version(s): $DUP"; exit 1; }
LATEST_MAIN=$(git ls-tree --name-only "origin/$BASE" "$MIG/" | xargs -n1 basename | cut -d_ -f1 | sort | tail -1)
NEW=$(git diff --name-only --diff-filter=A "origin/$BASE"...HEAD -- "$MIG/" | xargs -r -n1 basename | cut -d_ -f1)
for v in $NEW; do
  if [ "$v" \< "$LATEST_MAIN" ] || [ "$v" = "$LATEST_MAIN" ]; then
    echo "::error::Migration $v is not newer than the latest on main ($LATEST_MAIN). Rename it with: date -u +%Y%m%d%H%M%S"; exit 1
  fi
done
# Irreversible writes wait for the owner: a new migration that drops, truncates, deletes, retypes or renames
# needs the PR label migration-approved (labels are read now, so a re-run after labelling passes).
NEW_FILES=$(git diff --name-only --diff-filter=A "origin/$BASE"...HEAD -- "$MIG/")
if [ -n "$NEW_FILES" ]; then
  FOUND=$(node "$(dirname "$0")/destructive-sql.mjs" $NEW_FILES)
  if [ -n "$FOUND" ]; then
    APPROVED=$(gh pr view "${PR:-}" --json labels -q ".labels[].name" 2>/dev/null | grep -cx migration-approved || true)
    if [ "${APPROVED:-0}" -eq 0 ]; then
      echo "::error::This migration loses data or breaks the running app. The owner adds the label migration-approved, then re-runs this check:"
      echo "$FOUND"; exit 1
    fi
    echo "Destructive migration approved by the owner (label migration-approved):"; echo "$FOUND"
  fi
fi
echo "Migrations OK (latest on main: ${LATEST_MAIN:-none}; new: ${NEW:-none})"
