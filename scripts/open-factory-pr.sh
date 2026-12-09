#!/usr/bin/env bash
# Commits remaining work, pushes the factory branch and opens or updates the PR with the gate evidence.
# Env: ISSUE CHANGE STARTED TESTS_SHA GUARD GATE RED GREEN COVERAGE ARCHIVE DEBUGGED MODEL PROVIDER RUN_URL
# Full mode only (MODE=full): HIDDEN_RED HIDDEN HIDDEN_VERDICT VERIFY.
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
  if [ "${MODE:-light}" = "full" ]; then
    echo "| Hidden acceptance tests fail before, unseen by the developer | ${HIDDEN_RED:-not run} |"
    echo "| Hidden acceptance tests pass after implementation | ${HIDDEN:-not run} |"
    echo "| Hidden test verdict (debugger proposal, see NOTES) | ${HIDDEN_VERDICT:-not needed} |"
    echo "| OpenSpec verify (completeness, correctness, coherence) | ${VERIFY:-not run} |"
  fi
  echo "| Archive: delta specs merged into openspec/specs | ${ARCHIVE:-not run} |"
  if [ "${MODE:-light}" = "full" ]; then echo "| Factory mode | full |"; fi
  echo "| Provider / model / wall time | ${PROVIDER} / ${MODEL} / ${MINUTES} min |"
  echo "| Run | ${RUN_URL} |"
  echo
  cat /tmp/evals.md 2>/dev/null || true
  if [ -f /tmp/coverage.md ]; then echo; echo "### Coverage by area"; echo; cat /tmp/coverage.md; echo; fi
  echo
  if [ "${MODE:-light}" = "full" ] && [ -f /tmp/verify.md ]; then echo "<details><summary>Verify report</summary>"; echo; cat /tmp/verify.md; echo; echo "</details>"; echo; fi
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
RESULTS=("${GUARD:-}" "${GATE:-}" "${RED:-}" "${GREEN:-}" "${COVERAGE:-}" "${ARCHIVE:-}")
if [ "${MODE:-light}" = "full" ]; then RESULTS+=("${HIDDEN_RED:-}" "${HIDDEN:-}" "${VERIFY:-}"); fi
for RESULT in "${RESULTS[@]}"; do
  case "$RESULT" in pass*) ;; arbitrated*) LABELS="$LABELS,test-arbitrated" ;; *) HUMAN=1 ;; esac
done
if [ -n "$HUMAN" ] || [ -n "$CONFLICT" ]; then LABELS="$LABELS,needs-human"; fi

# Labels never stop the PR: create any that are missing, open the PR, then add them one by one (mycrm #7, #13).
for L in ${LABELS//,/ }; do gh label create "$L" --color EDEDED > /dev/null 2>&1 || true; done
OPEN_PR=$(gh pr list --head "factory/${ISSUE}" --state open --json number -q '.[0].number')
if [ -n "$OPEN_PR" ]; then
  gh pr edit "$OPEN_PR" --body-file /tmp/pr-body.md
else
  gh pr create --title "feat: ${TITLE} (#${ISSUE})" --body-file /tmp/pr-body.md --base main --head "factory/${ISSUE}"
  OPEN_PR=$(gh pr list --head "factory/${ISSUE}" --state open --json number -q '.[0].number')
fi
for L in ${LABELS//,/ }; do
  gh pr edit "$OPEN_PR" --add-label "$L" > /dev/null 2>&1 || echo "::warning::could not add label $L to PR #$OPEN_PR"
done

gh issue edit "$ISSUE" --remove-label in-progress --add-label in-review
echo "| #${ISSUE} | ${CHANGE} | guard: ${GUARD:-n/a} | gate: ${GATE:-n/a} | ${MINUTES} min |" >> "$GITHUB_STEP_SUMMARY"
