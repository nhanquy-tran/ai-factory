#!/usr/bin/env bash
# Product check (decision 0013): starts the app's stack with docker compose, runs its setup, opens every page in
# Chromium, then reports. On a PR: one comment that each run updates. On main: an issue while it fails, closed
# once it passes again. Exit 1 when the stack or a page fails.
# Env: PR (empty for nightly/manual on main), REPORT=off (print only, the factory's own CI), GH_TOKEN, RUN_URL, RUNNER_TEMP, FC_PRODUCT_* (scripts/config.mjs).
set -uo pipefail
CORE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${OUT:-product-check}"
PW_VERSION="1.65.1"
mkdir -p "$OUT"
PR="${PR:-}"

if [ -n "$PR" ]; then
  INFO=$(gh pr view "$PR" --json labels,files,headRefOid)
  SHA=$(echo "$INFO" | jq -r .headRefOid)
  DECISION=$(INFO="$INFO" node --input-type=module -e '
    const { shouldRun } = await import(process.argv[1]);
    const i = JSON.parse(process.env.INFO);
    const d = shouldRun({ event: "pull_request", labels: i.labels.map((l) => l.name), files: i.files.map((f) => f.path), uiPaths: (process.env.FC_PRODUCT_UI_PATHS || "").split(",").filter(Boolean) });
    console.log(JSON.stringify(d));
  ' "$CORE/scripts/product-rules.mjs")
else
  SHA=$(git rev-parse HEAD)
  DECISION='{"run":true,"why":"main"}'
fi
WHY=$(echo "$DECISION" | jq -r .why)
if [ "$(echo "$DECISION" | jq -r .run)" != "true" ]; then
  echo "Product check skipped: $WHY" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
  exit 0
fi
echo "Product check: $WHY"

STACK_OK=1
# shellcheck disable=SC2086 # the service list is a word list on purpose
if ! docker compose up -d --build --wait $FC_PRODUCT_SERVICES; then STACK_OK=0; fi
if [ "$STACK_OK" = 1 ]; then
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "$FC_PRODUCT_URL" && break; sleep 2; done
  curl -fsS -o /dev/null "$FC_PRODUCT_URL" || STACK_OK=0
fi
if [ "$STACK_OK" = 1 ] && [ -n "${FC_PRODUCT_SETUP:-}" ]; then
  echo "App setup: $FC_PRODUCT_SETUP"
  eval "$FC_PRODUCT_SETUP" || STACK_OK=0
fi

PAGES_OK=0
if [ "$STACK_OK" = 1 ]; then
  PW_DIR="${RUNNER_TEMP:-/tmp}/factory-playwright"
  mkdir -p "$PW_DIR"
  npm install -s --no-save --no-audit --no-fund --prefix "$PW_DIR" "playwright@$PW_VERSION" > /dev/null
  "$PW_DIR/node_modules/.bin/playwright" install --with-deps chromium > /dev/null
  PW_DIR="$PW_DIR" node "$CORE/scripts/product-smoke.mjs" "$OUT" && PAGES_OK=1
else
  echo '[{"path":"(stack)","ok":false,"problems":["the stack did not start: docker compose up, the URL or the setup failed; see compose.log"]}]' > "$OUT/results.json"
fi
docker compose logs --no-color > "$OUT/compose.log" 2>&1 || true

BODY=$(RESULTS="$OUT/results.json" WHY="$WHY" SHA="$SHA" node --input-type=module -e '
  const { report } = await import(process.argv[1]);
  const results = JSON.parse((await import("node:fs")).readFileSync(process.env.RESULTS, "utf8"));
  console.log(report({ results, why: process.env.WHY, runUrl: process.env.RUN_URL, sha: process.env.SHA }));
' "$CORE/scripts/product-rules.mjs")
echo "$BODY" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
OK=$(( STACK_OK && PAGES_OK ))

if [ "${REPORT:-on}" = "off" ]; then
  echo "$BODY"
elif [ -n "$PR" ]; then
  ID=$(gh api "repos/$GITHUB_REPOSITORY/issues/$PR/comments" --paginate --jq '.[] | select(.body | startswith("<!-- factory-product-check -->")) | .id' | tail -1)
  if [ -n "$ID" ]; then gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$ID" -f body="$BODY" > /dev/null
  else gh pr comment "$PR" --body "$BODY"; fi
else
  TITLE="Product check fails on main"
  OPEN=$(gh issue list --state open --search "\"$TITLE\" in:title" --json number,title --jq ".[] | select(.title == \"$TITLE\") | .number" | head -1)
  if [ "$OK" = 0 ]; then
    if [ -n "$OPEN" ]; then gh issue comment "$OPEN" --body "$BODY"
    else
      gh label create needs-human --color D93F0B > /dev/null 2>&1 || true
      gh issue create --title "$TITLE" --label needs-human --body "$BODY"
    fi
  elif [ -n "$OPEN" ]; then
    gh issue close "$OPEN" --comment "Passes again at ${SHA:0:7}: $RUN_URL"
  fi
fi
[ "$OK" = 1 ]
