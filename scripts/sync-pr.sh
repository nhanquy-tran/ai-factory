#!/usr/bin/env bash
# Brings one factory PR up to date with main; sync.yml calls it for PRs that conflict, have a failed check, or have
# migrations that main overtook. Conflicts are resolved only where keeping both sides is safe: in append-only files
# (paths.append_only), and wherever both sides only inserted lines at the same place (barrel exports, routes, links:
# mycrm). Then the PR's new migrations are renamed above main's latest. A resolved conflict must pass the typecheck.
# Anything else is left for a person, with one comment.
# Usage: sync-pr.sh <pr> <branch>   (in a full clone with origin/main and origin/<branch>; env from config.mjs)
set -uo pipefail
PR="$1"; BRANCH="$2"
CORE="$(cd "$(dirname "$0")" && pwd)"
APPEND_ONLY=" ${FC_APPEND_ONLY:-} "; APPEND_ONLY="${APPEND_ONLY//,/ }"
OLD=$(git rev-parse "origin/$BRANCH")
git checkout -q -B "$BRANCH" "origin/$BRANCH"
NOTE=""

fail() {
  git merge --abort 2>/dev/null; git reset -q --hard "$OLD"
  LAST=$(gh api "repos/${GITHUB_REPOSITORY}/issues/${PR}/comments?per_page=100" --jq '[.[] | select(.user.login == "github-actions[bot]")] | last | .body // ""' 2>/dev/null)
  if [[ "$LAST" != "Factory sync: could not merge"* ]]; then
    gh pr comment "$PR" --repo "$GITHUB_REPOSITORY" --body "Factory sync: could not merge main automatically ($1). A person or the gate resolves it." > /dev/null || true
  fi
  echo "#$PR: left for a person ($1)" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  exit 0
}

if ! git -c merge.conflictStyle=diff3 merge -q --no-edit origin/main > /dev/null 2>&1; then
  CONFLICTS=$(git diff --name-only --diff-filter=U)
  [ -n "$CONFLICTS" ] || fail "the merge failed"
  for f in $CONFLICTS; do
    case "$APPEND_ONLY" in
      *" $f "*) node "$CORE/resolve-append-conflicts.mjs" "$f" > /dev/null 2>&1 || fail "conflict in $f" ;;
      *) node "$CORE/resolve-append-conflicts.mjs" --additions-only "$f" > /dev/null 2>&1 || fail "conflict in $f" ;;
    esac
  done
  (eval "${FC_TYPECHECK:-true}") > /tmp/sync-typecheck.log 2>&1 || fail "typecheck failed after keeping both sides in $(echo $CONFLICTS)"
  git add $CONFLICTS && git commit -q --no-edit || fail "could not commit the merge"
  NOTE="kept both sides in $(echo $CONFLICTS) (typecheck passes)"
fi

if [ -n "${FC_MIGRATIONS:-}" ]; then
  RENAMES=$(node "$CORE/renumber-migrations.mjs" "$FC_MIGRATIONS" origin/main HEAD)
  if [ -n "$RENAMES" ]; then
    while read -r F T; do git mv "$F" "$T"; done <<< "$RENAMES"
    git commit -qm "chore: renumber migrations above main" || fail "could not rename the migrations"
    NOTE="${NOTE:+$NOTE; }renamed migrations: $(echo "$RENAMES" | awk '{ n = split($1, a, "/"); m = split($2, b, "/"); printf "%s%s -> %s", (NR > 1 ? ", " : ""), a[n], b[m] }')"
  fi
fi

[ "$(git rev-parse HEAD)" = "$OLD" ] && exit 0
# The workflow token cannot push a merge that brings workflow file changes from main.
git push -q origin "HEAD:$BRANCH" || fail "the push was refused, e.g. the merge brings workflow changes"

# Only main and renames came in, so the AI review verdict of the previous head still applies.
gh api "repos/${GITHUB_REPOSITORY}/commits/${OLD}/status" --jq '[.statuses[] | select(.context == "factory/review")] | first | select(. != null) | "\(.state)\t\(.description)\t\(.target_url)"' 2>/dev/null \
  | while IFS=$'\t' read -r S D U; do
      gh api "repos/${GITHUB_REPOSITORY}/statuses/$(git rev-parse HEAD)" -f state="$S" -f context=factory/review -f description="${D:0:100} (kept after sync with main)" -f target_url="$U" > /dev/null || true
    done
gh workflow run ci.yml --repo "$GITHUB_REPOSITORY" --ref "$BRANCH" > /dev/null 2>&1 || echo "Could not dispatch CI"
# The workflow-token push leaves security waiting for approval; land reads the dispatched run instead. CodeQL and
# gitleaks only, no AI cost. The AI review keeps its verdict above and is not dispatched.
if [ -f .github/workflows/factory-security.yml ]; then gh workflow run factory-security.yml --repo "$GITHUB_REPOSITORY" --ref "$BRANCH" > /dev/null 2>&1 || echo "Could not dispatch security"; fi
if [ "${FC_EVALS:-off}" = on ]; then gh workflow run factory-evals.yml --repo "$GITHUB_REPOSITORY" --ref main -f pr="$PR" -f mode=replay > /dev/null 2>&1 || true; fi
if [ "${FC_PRODUCT_CHECK:-off}" = on ]; then gh workflow run factory-product.yml --repo "$GITHUB_REPOSITORY" --ref main -f pr="$PR" > /dev/null 2>&1 || true; fi
if [ -n "$NOTE" ]; then gh pr comment "$PR" --repo "$GITHUB_REPOSITORY" --body "Factory sync: merged main; $NOTE. Checks dispatched." > /dev/null || true; fi
# The conflict was the only reason for needs-human (watchdog or PR open): it is gone now (mycrm #251).
if gh pr view "$PR" --repo "$GITHUB_REPOSITORY" --json labels -q '.labels[].name' 2>/dev/null | grep -qx needs-human \
  && gh pr view "$PR" --repo "$GITHUB_REPOSITORY" --json comments -q '[.comments[].body]' 2>/dev/null | node "$(dirname "$0")/conflict-only.mjs"; then
  gh pr edit "$PR" --repo "$GITHUB_REPOSITORY" --remove-label needs-human > /dev/null 2>&1 || true
  gh pr comment "$PR" --repo "$GITHUB_REPOSITORY" --body "Factory sync: removed needs-human; the conflict with main was its only reason." > /dev/null || true
fi
echo "#$PR: merged main${NOTE:+; $NOTE}" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
