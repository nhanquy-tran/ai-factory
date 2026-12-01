
## Android with Kotlin and Compose (android-compose stack pack)

- Name each scenario's test file as a Kotlin JVM test, for example ``File: `app/src/test/kotlin/com/example/roadmap/RoadmapTest.kt` ``. Scenarios are testable with a fake `HealthSource` and fixed records; never "on the watch" or "on the device".
- Keep scenario titles free of `.`, `:` and `/` so the test name can match them.
- The web's `## Wiring` and `## Access` lines (`Forms:`, `Read:` and the rest) do not apply. A change with Compose UI (`@Composable`, `feature/`, `core/ui`, a `...Screen`) has `## Wiring`: the modules and packages it adds or changes and how each new screen is reached. A change that reads or writes Room or DataStore has `## Access`: what it reads and writes, and where. `Touches:` lists every capability with a delta spec, plus the Gradle modules it changes.
- Size for this stack: the spec eval fails a change above 64 backticked names or 2 `...Screen` names (warns above 48), unless the app's `spec:` config says otherwise. The scenario limit is unchanged.
- Behaviour that only a real device can show (SDK permissions, developer mode, pairing) goes in a manual check in `tasks.md`, not in a scenario.
