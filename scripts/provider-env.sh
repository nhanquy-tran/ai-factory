#!/usr/bin/env bash
# Picks the model provider for an agent step from the app config and prints KEY=value lines for $GITHUB_ENV:
# PROVIDER, MODEL and, for DeepSeek, the Anthropic-compatible base URL Claude Code reads.
# Usage: provider-env.sh build|review   (needs the FC_* values from config.mjs env)
# Env overrides: VAR_PROVIDER (build only), VAR_MODEL; HAS_CLAUDE=true when CLAUDE_API_KEY is set (review only).
# build: models.build.provider. review: Claude when the key is set and models.review.provider is not deepseek,
# as in review.yml and architect.yml; otherwise DeepSeek.
set -euo pipefail

ROLE="${1:?usage: provider-env.sh build|review}"
claude_model() { case "$1" in claude-*) echo "$1" ;; *) echo "claude-sonnet-5-5" ;; esac; }

if [ "$ROLE" = "build" ]; then
  PROVIDER="${VAR_PROVIDER:-$FC_BUILD_PROVIDER}"
  MODEL_DEEPSEEK="${VAR_MODEL:-$FC_BUILD_MODEL}"
  MODEL_CLAUDE="${VAR_MODEL:-$(claude_model "$FC_BUILD_MODEL")}"
else
  if [ "${HAS_CLAUDE:-false}" = "true" ] && [ "$FC_REVIEW_PROVIDER" != "deepseek" ]; then PROVIDER=anthropic; else PROVIDER=deepseek; fi
  MODEL_DEEPSEEK="$FC_BUILD_MODEL"
  MODEL_CLAUDE="${VAR_MODEL:-$(claude_model "$FC_REVIEW_MODEL")}"
fi

echo "PROVIDER=$PROVIDER"
if [ "$PROVIDER" = "deepseek" ]; then
  echo "MODEL=$MODEL_DEEPSEEK"
  echo "ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic"
  echo "ANTHROPIC_DEFAULT_HAIKU_MODEL=deepseek-flash"
  echo "ANTHROPIC_SMALL_FAST_MODEL=deepseek-flash"
  echo "CLAUDE_CODE_SUBAGENT_MODEL=$MODEL_DEEPSEEK"
else
  echo "MODEL=$MODEL_CLAUDE"
fi
