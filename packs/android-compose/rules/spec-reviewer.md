
## Android with Kotlin and Compose (android-compose stack pack)

- Every scenario names a JVM test under `src/test/` and can run against a fake `HealthSource`; a scenario that needs a device, the watch or the real SDK is a finding (it belongs in a manual check in `tasks.md`).
- A change that adds a dependency, raises AGP, Kotlin or `compileSdk`, or touches health data permissions says why in `design.md`.
