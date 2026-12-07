# Stack pack: Android app with Kotlin, Jetpack Compose and Gradle

For apps built with Gradle instead of npm (first user: PulsePath, a Galaxy Watch fitness app on the Samsung Health Data SDK). Add `android-compose` to `packs` in `.factory/config.yml`; `init` does it when it finds `settings.gradle.kts` or `gradlew`.

- `platform-notes.md`: Android, Gradle, Samsung Health Data SDK and Health Connect facts that caused defects before. Every agent reads it.
- `rules/<role>.md`: rules appended to the spec writer, test writer, developer, debugger, architect and reviewers.
- `gradle-test.sh`: runs Kotlin test files (or a folder of them) through Gradle, one `--tests` filter per class on the module's unit test task. It is the app's `tests.run`, so the red and green gates run exactly the test writer's files.
- `setup-action.yml`: the app's `.github/actions/setup/action.yml` (JDK 17 Temurin, Android SDK, Gradle cache, and Node only for the factory's tools). `init` writes it for a Gradle app.
- `gate.sh`: fast static gate (Node only, no Gradle, under a second), run by the build after `./gradlew check`, by `pack-ci` in CI and locally from the app root (`bash .factory/core/packs/android-compose/gate.sh`). `./gradlew check` and `./gradlew assembleDebug` stay the main gates.
  - `privacy-check.mjs`: health data stays on the phone. No `android.permission.INTERNET` in a `src/main/AndroidManifest.xml` unless the entry has `tools:node="remove"`, and no HTTP client (OkHttp, Ktor client, Retrofit, `HttpURLConnection`, `URL.openConnection`, `HttpClient`) in `src/main` Kotlin or Java, except in the modules listed in `FC_ANDROID_NETWORK_MODULES` (comma list such as `data/ai-summary`; default none). With `FC_ANDROID_NO_LOGGING=on` (default off) it also refuses `android.util.Log`, `Log.x(`, `print(`, `println(`, `printStackTrace(` and `Timber.` everywhere.
  - `nav-check.mjs`: every Compose `composable(<route>)` destination is the `startDestination` or the target of some `navigate(...)` (same constant or enum member, same route string, the static prefix before the first `{` for routes with arguments, or a `tab.route` over the route enum). A real entry point (deep link, notification) opts out with `// nav-check: <reason>` on the `composable` line or the line above; `deepLinks = ...` counts as one. The heuristic is described at the top of the file.
  - `kotlin-source.mjs`: shared file walk and comment stripping (comments never count).
- `spec-rules.json`: the spec gate's rules for Kotlin and Compose (see "Spec gate" below).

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

## Faster local gates

`scope.json` holds the defaults for `scope:`, on by default: a change in at most 3 modules that touches no build file, `gradle/`, schema or migration runs `./gradlew <module>:testDebugUnitTest <module>:lintDebug` and `<module>:assembleDebug` for those modules only, risk-high or not (`full_on_risk: false`); CI runs the full suite on every PR. Set `scope: { enabled: false }` for full local runs, or `full_on_risk: true` and a lower `max_modules` to be stricter. New apps get `commands.check: ./gradlew testDebugUnitTest lintDebug`: `./gradlew check` runs the unit tests twice (debug and release).

## Coverage in CI (Kover)

Apply the Kover Gradle plugin (`org.jetbrains.kotlinx.kover`) to the root project and to each module with logic, aggregate the modules in the root project (`dependencies { kover(project(":core:engine")) ... }`), and set the minimums in the root `build.gradle.kts`:

```kotlin
kover { reports { verify { rule {
  minBound(85)                                                   // lines
  minBound(60, kotlinx.kover.gradle.plugin.dsl.CoverageUnit.BRANCH)
} } } }
```

Add `koverXmlReport koverVerify` to `commands.check` (and to CI), so a drop below the minimum fails the build. The build's evidence then shows a coverage table from `build/reports/kover/report*.xml`: the root report checked against the `minBound` rules, plus one row per module that writes its own report. Start the minimums at the current values and only raise them; Compose-generated branches keep the branch figure lower than the line figure.
