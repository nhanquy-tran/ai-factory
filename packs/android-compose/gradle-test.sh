#!/usr/bin/env bash
# Runs Kotlin JVM unit tests by file, the way the build's red and green gates run Vitest files.
#   bash .factory/core/packs/android-compose/gradle-test.sh <test file or folder>...
# Each file becomes a --tests filter (package + top-level classes) on its module's unit test task:
# testDebugUnitTest for an Android module, test for a plain Kotlin module (FC_GRADLE_TEST_TASK overrides).
# Only src/test/ (JVM) JUnit tests run (files with @Test); src/androidTest/ needs a device and is never run here.
set -euo pipefail

# On the desktop, wait for a build slot (local.max_builds) unless the caller holds one; CI runs one build per job.
if [ -z "${CI:-}" ] && [ -z "${FACTORY_SLOT:-}" ] && [ -f "$(dirname "$0")/../../bin/ai-factory.mjs" ]; then
  exec node "$(dirname "$0")/../../bin/ai-factory.mjs" slot -- bash "$0" "$@"
fi

files=()
for arg in "$@"; do
  arg="${arg#./}"
  if [ -d "$arg" ]; then
    while IFS= read -r f; do files+=("$f"); done < <(find "$arg" -name '*.kt' | sort)
  elif [ -f "$arg" ]; then
    files+=("$arg")
  fi
done

declare -A filters=()
order=()
for f in "${files[@]+"${files[@]}"}"; do
  case "$f" in *.kt) ;; *) continue ;; esac
  path="/$f"
  case "$path" in */src/test/*) ;; *) continue ;; esac
  module_dir="${path%%/src/test/*}"
  module_dir="${module_dir#/}"
  grep -q '@Test' "$f" || continue   # fakes and fixtures next to the tests
  if [ -n "${FC_GRADLE_TEST_TASK:-}" ]; then task="$FC_GRADLE_TEST_TASK"
  elif grep -qsE 'com\.android\.(application|library)|android\.(application|library)|^android[[:space:]]*\{' "${module_dir:-.}/build.gradle.kts" "${module_dir:-.}/build.gradle"; then task="testDebugUnitTest"
  else task="test"; fi
  target="${module_dir:+:${module_dir//\//:}}:$task"
  pkg=$(grep -m1 -E '^package[[:space:]]+' "$f" | awk '{print $2}' | tr -d ';' || true)
  classes=$(grep -oE '^((public|internal|open|abstract)[[:space:]]+)*class[[:space:]]+[A-Za-z_][A-Za-z0-9_]*' "$f" | awk '{print $NF}' || true)
  [ -z "$classes" ] && classes=$(basename "$f" .kt)
  for c in $classes; do
    [ -z "${filters[$target]+x}" ] && order+=("$target") && filters[$target]=""
    filters[$target]+=" --tests ${pkg:+$pkg.}$c"
  done
done

if [ "${#order[@]}" -eq 0 ]; then
  echo "No test files found under src/test/ in: $*"
  exit 1
fi

args=()
for t in "${order[@]}"; do
  args+=("$t")
  read -ra extra <<< "${filters[$t]}"
  args+=("${extra[@]}")
done
echo "./gradlew ${args[*]}"
exec ./gradlew --console=plain --continue "${args[@]}"
