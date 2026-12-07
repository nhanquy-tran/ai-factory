#!/usr/bin/env bash
# Free security scans for every app, run by checks.yml on PRs and pushes to main (portfolio review, item 2):
#   security-scan.sh secrets       gitleaks on the commits of this PR or push
#   security-scan.sh dependencies  OSV-Scanner on the lockfiles (package-lock.json, gradle.lockfile, ...)
# Mode per scan from .factory/config.yml (security.secrets, security.dependencies): block fails the check,
# report only warns, off skips. Env: FC_SECURITY_SECRETS, FC_SECURITY_DEPENDENCIES, RANGE (git log range).
set -uo pipefail

GITLEAKS_IMAGE="zricethezav/gitleaks:v8.18.4"
OSV_IMAGE="ghcr.io/google/osv-scanner:v1.9.2"

scan="${1:-}"
case "$scan" in
  secrets) mode="${FC_SECURITY_SECRETS:-block}" ;;
  dependencies) mode="${FC_SECURITY_DEPENDENCIES:-report}" ;;
  *) echo "usage: security-scan.sh secrets|dependencies"; exit 2 ;;
esac
if [ "$mode" = "off" ]; then echo "security.$scan is off"; exit 0; fi

summary() { if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "$1" >> "$GITHUB_STEP_SUMMARY"; fi; }

# Verdict: 0 clean, 1 findings, other = the scanner could not run.
finish() {
  local code="$1" what="$2"
  if [ "$code" -eq 0 ]; then summary "Security ($scan): no findings."; exit 0; fi
  if [ "$code" -ne 1 ]; then summary "Security ($scan): $what"; echo "::warning::security $scan: $what"; exit 0; fi
  summary "Security ($scan): findings, see the job log. Mode: $mode."
  if [ "$mode" = "block" ]; then echo "::error::security $scan found problems (security.$scan: block)"; exit 1; fi
  echo "::warning::security $scan found problems (security.$scan: report; set block once the app is clean)"
  exit 0
}

# A Docker failure exits 1 too, so it must not be read as findings.
if ! docker version > /dev/null 2>&1; then finish 2 "Docker is not available, so the scan did not run"; fi

if [ "$scan" = "secrets" ]; then
  # Only the new commits: an old secret already in history is fixed by rotating it, not by every PR failing.
  opts=()
  if [ -n "${RANGE:-}" ]; then opts=(--log-opts "$RANGE"); fi
  docker run --rm -v "$PWD:/repo" "$GITLEAKS_IMAGE" detect --source /repo --redact --no-banner --exit-code 42 "${opts[@]}"
  code=$?
  if [ "$code" -eq 42 ]; then finish 1 ""; fi
  if [ "$code" -ne 0 ]; then finish 2 "gitleaks could not run (exit $code)"; fi
  finish 0 ""
fi

# OSV-Scanner exits 1 on vulnerabilities and 128 when it finds no lockfile to read.
docker run --rm -v "$PWD:/src" "$OSV_IMAGE" --recursive --skip-git /src
code=$?
if [ "$code" -eq 128 ]; then finish 2 "no lockfile found (a Gradle app needs dependency locking: gradle.lockfile)"; fi
finish "$code" "OSV-Scanner could not run (exit $code)"
