#!/usr/bin/env bash
# Commits remaining work, pushes the factory branch and opens or updates the PR with the gate evidence.
# Env: ISSUE CHANGE STARTED TESTS_SHA GUARD GATE RED GREEN COVERAGE ARCHIVE DEBUGGED MODEL PROVIDER RUN_URL
set -euo pipefail

git add -A
git diff --cached --quiet || git commit -m "feat: ${CHANGE} (#${ISSUE})"
# Rebase onto the latest main so the branch never carries an older copy of files changed on main meanwhile.
git fetch -q origin main
CONFLICT=""
if ! git rebase -q origin/main; then
  git rebase --abort
  CONFLICT=$(git diff --name-only HEAD...origin/main | tr '\n' ' ')
fi
git push -u origin "factory/${ISSUE}" --force-with-lease
TESTS_SHA=$(git log --format=%H -1 --grep "^test: scenarios for ${CHANGE} " || echo "${TESTS_SHA:-}")

MINUTES=$(( ( $(date +%s) - STARTED ) / 60 ))
TITLE=$(gh issue view "$ISSUE" --json title -q .title)
NOTES_FILE="openspec/changes/${CHANGE}/NOTES.md"
[ -f "$NOTES_FILE" ] || NOTES_FILE=$(ls -d openspec/changes/archive/*-"${CHANGE}"/NOTES.md 2>/dev/null | tail -1 || true)

{
  echo "Closes #${ISSUE}"
  echo
  echo "OpenSpec change: \`openspec/changes/${CHANGE}\`"
  echo
  if [ -n "$CONFLICT" ]; then
    echo "> **Conflicts with main**, not rebased. Main changed these files during the build: ${CONFLICT}."
    echo
  fi
  echo "## Evidence (at build time)"
  echo
  echo "| Gate | Result |"
  echo "|---|---|"
  echo "| Tests written first by a separate agent | commit ${TESTS_SHA:-none} |"
  echo "| Tests not weakened, protected files untouched | ${GUARD:-not run} |"
  echo "| Eval: tests fail before implementation | ${RED:-not run} |"
  echo "| Eval: every scenario has a test with its title | ${COVERAGE:-not run} |"
  echo "| Eval: same tests pass after implementation | ${GREEN:-not run} |"
  echo "| npm run check:ci (coverage minimums) + build | ${GATE:-not run} |"
  echo "| Debugger needed | ${DEBUGGED:-no} |"
  echo "| Archive: delta specs merged into openspec/specs | ${ARCHIVE:-not run} |"
  echo "| Provider / model / wall time | ${PROVIDER} / ${MODEL} / ${MINUTES} min |"
  echo "| Run | ${RUN_URL} |"
  echo
  cat /tmp/evals.md 2>/dev/null || true
  if [ -f /tmp/coverage.md ]; then echo; echo "### Coverage by area"; echo; cat /tmp/coverage.md; echo; fi
  echo
  echo "## Developer notes"
  if [ -f "$NOTES_FILE" ]; then cat "$NOTES_FILE"; else echo "_No notes written._"; fi
  echo
  echo "<details><summary>Gate output (last lines)</summary>"
  echo
  echo '```'
  cat /tmp/gate-tail.txt 2>/dev/null || echo "no output"
  echo '```'
  echo "</details>"
} > /tmp/pr-body.md

LABELS="factory"; HUMAN=""
for RESULT in "${GUARD:-}" "${GATE:-}" "${RED:-}" "${GREEN:-}" "${COVERAGE:-}" "${ARCHIVE:-}"; do
  case "$RESULT" in pass*) ;; arbitrated*) LABELS="$LABELS,test-arbitrated" ;; *) HUMAN=1 ;; esac
done
if [ -n "$HUMAN" ] || [ -n "$CONFLICT" ]; then LABELS="$LABELS,needs-human"; fi

OPEN_PR=$(gh pr list --head "factory/${ISSUE}" --state open --json number -q '.[0].number')
if [ -n "$OPEN_PR" ]; then
  gh pr edit "$OPEN_PR" --body-file /tmp/pr-body.md --add-label "$LABELS"
else
  gh pr create --title "feat: ${TITLE} (#${ISSUE})" --body-file /tmp/pr-body.md \
    --label "$LABELS" --base main --head "factory/${ISSUE}"
fi

gh issue edit "$ISSUE" --remove-label in-progress --add-label in-review
echo "| #${ISSUE} | ${CHANGE} | guard: ${GUARD:-n/a} | gate: ${GATE:-n/a} | ${MINUTES} min |" >> "$GITHUB_STEP_SUMMARY"
