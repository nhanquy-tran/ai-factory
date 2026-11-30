
## Android with Kotlin and Compose (android-compose stack pack)

- Name each scenario's test file as a Kotlin JVM test, for example ``File: `app/src/test/kotlin/com/example/roadmap/RoadmapTest.kt` ``. Scenarios are testable with a fake `HealthSource` and fixed records; never "on the watch" or "on the device".
- Keep scenario titles free of `.`, `:` and `/` so the test name can match them.
- Behaviour that only a real device can show (SDK permissions, developer mode, pairing) goes in a manual check in `tasks.md`, not in a scenario.
