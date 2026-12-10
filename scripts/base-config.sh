#!/usr/bin/env bash
# Writes the app's .factory/config.yml as it is on the base branch, for workflows that check a PR. Reading it
# from the PR would let the PR pick its own reviewer, raise its own spec limits or allow itself network code.
# With --overlays it also puts the base branch's .factory/overlay/ (the agents' app rules) in the working tree,
# and every CLAUDE.md, .claude/ file, .mcp.json and .gitattributes (what Claude Code and git read to decide how
# to work on the repo), so a PR cannot rewrite the rules it is reviewed by. Only the working tree changes: the
# PR's commits, and so its own changes to these files, stay visible in `git diff base...HEAD` and `gh pr diff`.
# Usage: base-config.sh <out.yml> [--overlays]   (BASE_REF: the PR's base branch, default main)
set -euo pipefail
# Git Bash on Windows rewrites `origin/main:.factory/...` as a path list; Linux ignores these.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL="*"
OUT="${1:?usage: base-config.sh <out.yml> [--overlays]}"
BASE="${BASE_REF:-main}"
git fetch -q --depth 50 origin "$BASE" 2>/dev/null || true
if ! git show "origin/$BASE:.factory/config.yml" > "$OUT" 2>/dev/null; then
  # The adoption PR is the one that adds the config: with no config on an existing base branch there is nothing a
  # PR could loosen, so its own config is used (mycrm#1, 9 Dec 2026). A missing base branch still fails.
  if git rev-parse -q --verify "origin/$BASE^{commit}" > /dev/null && [ -f .factory/config.yml ]; then
    cp .factory/config.yml "$OUT"
    echo "::notice::.factory/config.yml is not on $BASE yet (first adoption): using this PR's config"
    exit 0
  fi
  echo "::error::.factory/config.yml is missing on $BASE"
  exit 1
fi
if [ "${2:-}" = "--overlays" ]; then
  rm -rf .factory/overlay
  if git cat-file -e "origin/$BASE:.factory/overlay" 2>/dev/null; then
    git archive "origin/$BASE" .factory/overlay | tar -x
  fi
  # Tracked files only, so files the workflow wrote (untracked) and the cloned .factory/core stay.
  RULES='(^|/)(CLAUDE\.md|\.gitattributes)$|(^|/)\.claude/|^\.mcp\.json$'
  PATHS=$({ git -c core.quotePath=false ls-files; git -c core.quotePath=false ls-tree -r --name-only "origin/$BASE"; } \
    | grep -E "$RULES" | grep -v '^\.factory/core/' | sort -u || true)
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    if git cat-file -e "origin/$BASE:$f" 2>/dev/null; then
      git restore --source="origin/$BASE" --worktree -- "$f"
      echo "restored from $BASE: $f"
    else
      rm -f -- "$f"
      echo "removed (not on $BASE): $f"
    fi
  done <<< "$PATHS"
fi
echo "Factory config and$([ "${2:-}" = "--overlays" ] || echo " no") overlays from $BASE"
