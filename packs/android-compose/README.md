# Stack pack: Android app with Kotlin, Jetpack Compose and Gradle

For apps built with Gradle instead of npm (first user: PulsePath, a Galaxy Watch fitness app on the Samsung Health Data SDK). Add `android-compose` to `packs` in `.factory/config.yml`; `init` does it when it finds `settings.gradle.kts` or `gradlew`.

- `platform-notes.md`: Android, Gradle, Samsung Health Data SDK and Health Connect facts that caused defects before. Every agent reads it.
- `rules/<role>.md`: rules appended to the spec writer, test writer, developer, debugger, architect and reviewers.
- `gradle-test.sh`: runs Kotlin test files (or a folder of them) through Gradle, one `--tests` filter per class on the module's unit test task. It is the app's `tests.run`, so the red and green gates run exactly the test writer's files.
- `setup-action.yml`: the app's `.github/actions/setup/action.yml` (JDK 17 Temurin, Android SDK, Gradle cache, and Node only for the factory's tools). `init` writes it for a Gradle app.
- `spec-rules.json`: the spec gate's rules for Kotlin and Compose (see "Spec gate" below).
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

## Spec gate

`spec-rules.json` replaces the npm rules of the spec eval (keys in `docs/adopting.md`, "Spec gate rules"); the app's `spec:` key overrides any of them.

- **Size:** `max_names` 64, `warn_names` 48. Compose designs name composables, state classes and test names in backticks, so the npm limit of 12 does not fit. PulsePath's 19 archived changes named 10 to 63 (median 46), except `core-ui` with 82, the one that needed a follow-up fix PR. 64 passes the other 18 and fails `core-ui`; 48 warns on the five largest.
- **Pages:** distinct `...Screen` names, at most 2 per change (no PulsePath change named more than 2).
- **Wiring:** a plan that mentions `@Composable`, `feature/`, `core/ui`, a `...Screen` or a `.kt` file under `ui/` needs `## Wiring`. **Access:** a plan that mentions Room, `@Entity`, `@Dao`, DataStore or `data/local` needs `## Access`. Both require the heading only (no `Forms:` or `Read:` lines): the web labels do not fit, and PulsePath's designs already carry a module table under `## Wiring` and bullets under `## Access`.
- **Modules:** `Touches:` entries such as `app`, `core/ui`, `:feature:today` or `data/local` are modules, not capabilities. Every capability with a delta spec must still be listed.

A greenfield app adds a capability in nearly every change; set `risk.new_capability_is_risky: false` in the app's config if those changes should not need the risky design sections. The pack does not set it: it is the app's choice.
