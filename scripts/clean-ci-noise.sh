#!/usr/bin/env bash
# Deletes phantom runs (factory review of 28 Nov 2026, F7). A push by the workflow token (a factory PR opened or
# updated by the build, or sync-pr.sh merging main) starts no workflows, yet GitHub records a `pull_request` run
# for each workflow that listens to it, which never runs and ends failed ("workflow file issue") with no job. CI was the
# first (58 red overnight); AI review, architect review and security followed (mycrm, 10 Dec: 60 between 00:09 and 01:27 UTC).
# Only runs that are failed, triggered by the bot, from a pull_request event and have zero jobs are deleted.
# Usage: clean-ci-noise.sh   Env: GH_TOKEN, GITHUB_REPOSITORY, DRY_RUN
set -uo pipefail

REPO="$GITHUB_REPOSITORY"
IDS=$(gh api "repos/${REPO}/actions/runs?event=pull_request&status=failure&per_page=100" \
  --jq '.workflow_runs[] | select(.triggering_actor.login == "github-actions[bot]") | .id')

DELETED=0
for id in $IDS; do
  JOBS=$(gh api "repos/${REPO}/actions/runs/${id}/jobs" --jq '.total_count')
  [ "$JOBS" = "0" ] || continue
  if [ "${DRY_RUN:-0}" = "1" ]; then echo "would delete phantom run $id"
  else gh api -X DELETE "repos/${REPO}/actions/runs/${id}" > /dev/null && DELETED=$((DELETED + 1)); fi
done
echo "Phantom runs deleted: ${DELETED}"
