# Stack pack: Android app with Kotlin, Jetpack Compose and Gradle

For apps built with Gradle instead of npm (first user: PulsePath, a Galaxy Watch fitness app on the Samsung Health Data SDK). Add `android-compose` to `packs` in `.factory/config.yml`; `init` does it when it finds `settings.gradle.kts` or `gradlew`.

- `platform-notes.md`: Android, Gradle, Samsung Health Data SDK and Health Connect facts that caused defects before. Every agent reads it.
- `rules/<role>.md`: rules appended to the spec writer, test writer, developer, debugger, architect and reviewers.
- `gradle-test.sh`: runs Kotlin test files (or a folder of them) through Gradle, one `--tests` filter per class on the module's unit test task. It is the app's `tests.run`, so the red and green gates run exactly the test writer's files.
- `setup-action.yml`: the app's `.github/actions/setup/action.yml` (JDK 17 Temurin, Android SDK, Gradle cache, and Node only for the factory's tools). `init` writes it for a Gradle app.
- No gate or CI script: `./gradlew check` and `./gradlew assembleDebug` are the gates.

Config the pack relies on (what `init` writes):

```yaml
packs: [android-compose]
commands:
  check: ./gradlew check            # unit tests, Android lint, and any static analysis the app adds
  build: ./gradlew assembleDebug
  typecheck: ./gradlew compileDebugKotlin
tests:
  run: bash .factory/core/packs/android-compose/gradle-test.sh
  glob: ["**/src/test/**/*.kt"]
  acceptance_dir: app/src/test/kotlin/acceptance   # hidden tests must sit in a source set Gradle compiles
  acceptance_glob: "*Test.kt"
  no_run: "No test files found|No tests found for given includes|e: .*Expecting"
tools:
  allow: ["Bash(./gradlew:*)"]
timeouts: { test_writer: 35, developer: 50, debugger: 30, verdict: 15, verifier: 15 }   # Gradle compiles on every test run
scheduler: { enabled: true, max_parallel: 3, web_lanes: 3, shared_lanes: 2, web_paths: "feature/|core/ui" }   # UI modules build side by side; set Touches: per change
paths:
  web_root: app/src/main
  sources: [app]
```

Node is still needed on the runner and the desktop for the factory itself (config loader, evals, OpenSpec CLI). The app keeps a tools-only `package.json` with `@fission-ai/openspec` and the `factory:core` script; `init` creates it. Nothing in the Android build depends on it.
