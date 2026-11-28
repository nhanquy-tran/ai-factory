#!/usr/bin/env bash
# Comments one agent step's cost, tokens, turns and duration on the issue or PR, with a hidden
# `<!-- factory-metrics {...} -->` line for later analysis (docs/experiment/RESULTS.md).
# Usage: post-metrics.sh <agent> <issue-or-pr-number> <execution_file> [model] [provider]
# Never fails the job: metrics are evidence, not a gate.
set -uo pipefail

AGENT="$1"
NUMBER="$2"
FILE="${3:-}"
MODEL="${4:-unknown}"
PROVIDER="${5:-anthropic}"
if [ -z "$FILE" ] || [ ! -f "$FILE" ]; then echo "No execution file for ${AGENT}, skipping metrics"; exit 0; fi

# The execution file is a JSON array of Claude Code messages (or JSON lines); the last `result` message has the totals.
RESULT=$(jq -cs '[.[] | (if type == "array" then .[] else . end) | select(type == "object" and .type == "result")] | last // empty' "$FILE")
if [ -z "$RESULT" ]; then echo "No result message in ${FILE}"; exit 0; fi
printf '%s' "$RESULT" > /tmp/result.json
COST=$(node "$(dirname "$0")/token-cost.mjs" /tmp/result.json "$MODEL" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" 2>/dev/null || echo '{"usd":0,"source":"error","tokens":{}}')

METRICS=$(jq -c \
  --arg agent "$AGENT" --arg number "$NUMBER" --arg workflow "$GITHUB_WORKFLOW" --arg model "$MODEL" --arg provider "$PROVIDER" \
  --arg run "$GITHUB_RUN_ID" --arg attempt "$GITHUB_RUN_ATTEMPT" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --argjson cost "$COST" \
  '{agent: $agent, number: ($number | tonumber), workflow: $workflow, provider: $provider, model: $model,
    run_id: ($run | tonumber), run_attempt: ($attempt | tonumber), at: $at,
    cost_usd: $cost.usd, cost_source: $cost.source, harness_cost_usd: (.total_cost_usd // 0), tokens: $cost.tokens,
    turns: (.num_turns // 0), duration_ms: (.duration_ms // 0), is_error: (.is_error // false),
    denied: [(.permission_denials // [])[] | .tool_name + (if .tool_input.command? then
      "(" + (.tool_input.command | gsub("[\n<>{}]"; " ") | .[0:80]) + ")" else "" end)]}' <<< "$RESULT")

SUMMARY=$(jq -r '"Factory metrics: **\(.agent)** · \(.provider)/\(.model) · $\(.cost_usd * 1000 | round / 1000) (\(.cost_source)) · \((.tokens.input // 0) + (.tokens.cache_read // 0)) in / \(.tokens.output // 0) out tokens · \(.turns) turns · \(.duration_ms / 60000 * 10 | round / 10) min"
  + (if (.denied | length) > 0 then " · \(.denied | length) denied tool calls" else "" end)' <<< "$METRICS")
RUN_URL="${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}"
printf '%s · [run](%s)\n\n<!-- factory-metrics %s -->\n' "$SUMMARY" "$RUN_URL" "$METRICS" > /tmp/metrics-comment.md

echo "$SUMMARY" >> "$GITHUB_STEP_SUMMARY"
gh issue comment "$NUMBER" --repo "$GITHUB_REPOSITORY" --body-file /tmp/metrics-comment.md || echo "Could not post metrics comment"
