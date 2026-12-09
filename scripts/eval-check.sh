#!/usr/bin/env bash
# AI eval check (decision 0014). On a PR: the golden set may only grow (unless labelled evals-approved), then the
# app's eval command runs in replay mode (recorded provider answers, no keys, deterministic). Nightly on main: live
# mode with the real provider, each case run FC_EVAL_NIGHTLY_RUNS times (pass^k). Reports like the product check:
# one PR comment, or an issue on main while it fails. Exit 1 on a failure.
# Env: PR, MODE (replay|live), REPORT=off (print only), GH_TOKEN, RUN_URL, FC_EVAL_* (scripts/config.mjs).
set -uo pipefail
CORE="$(cd "$(dirname "$0")/.." && pwd)"
PR="${PR:-}"
MODE="${MODE:-replay}"
RUNS=1
[ "$MODE" = "live" ] && RUNS="${FC_EVAL_NIGHTLY_RUNS:-3}"
RESULTS="${FC_EVAL_RESULTS:-evals/results.json}"
OK=1
GOLDEN=""

if [ -n "$PR" ]; then
  LABELS=$(gh pr view "$PR" --json labels -q '[.labels[].name] | join(",")' 2>/dev/null || echo "")
  if [[ ",$LABELS," == *",evals-approved,"* ]]; then
    GOLDEN="Golden set: changes approved (label evals-approved)."
  else
    git fetch -q origin main 2>/dev/null || true
    if ! GOLDEN=$(node "$CORE/scripts/eval-gate.mjs" golden origin/main); then OK=0; fi
  fi
  echo "$GOLDEN"
fi

rm -f "$RESULTS"
echo "Eval command ($MODE, $RUNS run(s) per case): $FC_EVAL_COMMAND"
EVAL_MODE="$MODE" EVAL_RUNS="$RUNS" bash -c "$FC_EVAL_COMMAND" || echo "The eval command exited non-zero; judging what it wrote."
if [ -f "$RESULTS" ]; then
  BODY=$(EVAL_MODE="$MODE" EVAL_RUNS="$RUNS" node "$CORE/scripts/eval-gate.mjs" gate "$RESULTS") || OK=0
else
  OK=0
  BODY="<!-- factory-eval-gate -->
**AI evals: FAIL** ($MODE): the eval command wrote no \`$RESULTS\`."
fi
[ -n "$GOLDEN" ] && BODY="$BODY

$GOLDEN"
echo "$BODY" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"

if [ "${REPORT:-on}" = "off" ]; then
  echo "$BODY"
elif [ -n "$PR" ]; then
  ID=$(gh api "repos/$GITHUB_REPOSITORY/issues/$PR/comments" --paginate --jq '.[] | select(.body | startswith("<!-- factory-eval-gate -->")) | .id' | tail -1)
  if [ -n "$ID" ]; then gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$ID" -f body="$BODY" > /dev/null
  else gh pr comment "$PR" --body "$BODY"; fi
else
  TITLE="AI evals fail on main"
  OPEN=$(gh issue list --state open --search "\"$TITLE\" in:title" --json number,title --jq ".[] | select(.title == \"$TITLE\") | .number" | head -1)
  if [ "$OK" = 0 ]; then
    if [ -n "$OPEN" ]; then gh issue comment "$OPEN" --body "$BODY"
    else
      gh label create needs-human --color D93F0B > /dev/null 2>&1 || true
      gh issue create --title "$TITLE" --label needs-human --body "$BODY"
    fi
  elif [ -n "$OPEN" ]; then
    gh issue close "$OPEN" --comment "Passes again ($MODE): ${RUN_URL:-}"
  fi
fi
[ "$OK" = 1 ]
