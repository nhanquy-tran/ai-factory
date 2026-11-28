#!/usr/bin/env bash
# Deletes phantom CI runs (factory review of 28 Nov 2026, F7). A factory PR opened or updated with the
# workflow token creates a `pull_request` CI run that fails at startup ("workflow file issue") and runs
# no job; the real CI is dispatched by the build. 58 of them read as red overnight. Only runs that are
# failed, triggered by the bot, from a pull_request event and have zero jobs are deleted.
# Usage: clean-ci-noise.sh   Env: GH_TOKEN, GITHUB_REPOSITORY, DRY_RUN
set -uo pipefail

REPO="$GITHUB_REPOSITORY"
IDS=$(gh api "repos/${REPO}/actions/workflows/ci.yml/runs?event=pull_request&status=failure&per_page=50" \
  --jq '.workflow_runs[] | select(.triggering_actor.login == "github-actions[bot]") | .id')

DELETED=0
for id in $IDS; do
  JOBS=$(gh api "repos/${REPO}/actions/runs/${id}/jobs" --jq '.total_count')
  [ "$JOBS" = "0" ] || continue
  if [ "${DRY_RUN:-0}" = "1" ]; then echo "would delete phantom CI run $id"
  else gh api -X DELETE "repos/${REPO}/actions/runs/${id}" > /dev/null && DELETED=$((DELETED + 1)); fi
done
echo "Phantom CI runs deleted: ${DELETED}"
