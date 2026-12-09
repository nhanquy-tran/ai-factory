#!/usr/bin/env bash
# After a Claude agent step fails: if the cause is a subscription usage limit, put the issue back in the queue
# (label usage-limit, a marker with the reset time for the scheduler) and set LIMITED=true so the build stops
# without a PR or needs-human. Any other failure is left to the normal gates.
# Usage: usage-limit-requeue.sh <execution_file> <role>   Env: ISSUE, GH_TOKEN, GITHUB_ENV
set -euo pipefail
FILE="${1:-}"
ROLE="${2:-agent}"
CORE="$(cd "$(dirname "$0")/.." && pwd)"
OUT=$(node "$CORE/scripts/usage-limit.mjs" "$FILE")
[ "$(echo "$OUT" | jq -r .limited)" = "true" ] || { echo "$ROLE failed, not on a usage limit"; exit 0; }
UNTIL=$(echo "$OUT" | jq -r .until)
AT=$(date -u -d "@$UNTIL" '+%Y-%m-%d %H:%M UTC' 2>/dev/null || echo "$UNTIL")
echo "LIMITED=true" >> "$GITHUB_ENV"
gh label create usage-limit --color FBCA04 --description "Stopped by a Claude usage limit; the scheduler re-queues it after the reset" > /dev/null 2>&1 || true
gh issue comment "$ISSUE" --body "Factory: the $ROLE stopped on a Claude usage limit. The scheduler puts this issue back in the queue after $AT; builds on DeepSeek go on meanwhile. Without the scheduler, remove \`usage-limit\` and label \`ready\` and \`build-now\` after that time.

<!-- factory-usage-limit {\"until\":$UNTIL} -->"
gh issue edit "$ISSUE" --remove-label in-progress --remove-label build-now --add-label usage-limit || true
echo "Usage limit: $ROLE stopped, issue re-queued after $AT" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
