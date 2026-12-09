#!/usr/bin/env bash
# Decides whether the AI review runs for a PR's head; prints run=true|false (for GITHUB_OUTPUT).
#   - FORCE=true (the re-review label, or a re-run of the workflow) always runs.
#   - A head that already has a verdict is not reviewed twice: with FACTORY_TOKEN the build's push fires the push
#     event and the build also dispatches the review.
#   - A head that only merges main cleanly into a reviewed commit keeps that verdict (mycrm: "Update branch" left
#     factory/review on the old head and land refused).
# Needs the PR head and origin/main fetched. Usage: review-guard.sh <pr>
set -uo pipefail
PR="${1:?usage: review-guard.sh <pr>}"
REPO="${GITHUB_REPOSITORY:?}"
HEAD=$(gh pr view "$PR" --repo "$REPO" --json headRefOid -q .headRefOid)

verdict() {
  gh api "repos/$REPO/commits/$1/status" \
    --jq '[.statuses[] | select(.context == "factory/review")] | first | select(.state == "success" or .state == "failure") | "\(.state)\t\(.description)\t\(.target_url)"' 2>/dev/null
}

if [ "${FORCE:-false}" = true ]; then echo run=true; exit 0; fi
if [ -n "$(verdict "$HEAD")" ]; then echo "$HEAD already has a review verdict." >&2; echo run=false; exit 0; fi

P1=$(git rev-parse -q --verify "$HEAD^1" 2>/dev/null || true)
P2=$(git rev-parse -q --verify "$HEAD^2" 2>/dev/null || true)
if [ -n "$P2" ] && git merge-base --is-ancestor "$P2" origin/main \
  && [ "$(git merge-tree --write-tree "$P1" "$P2" 2>/dev/null | head -1)" = "$(git rev-parse "$HEAD^{tree}")" ]; then
  V=$(verdict "$P1")
  if [ -n "$V" ]; then
    IFS=$'\t' read -r S D U <<< "$V"
    D="${D% (kept after*}"
    gh api "repos/$REPO/statuses/$HEAD" -f state="$S" -f context=factory/review \
      -f description="${D:0:100} (kept after merging main)" -f target_url="$U" > /dev/null
    echo "$HEAD only merges main into reviewed $P1: verdict kept." >&2
    echo run=false; exit 0
  fi
fi
echo run=true
