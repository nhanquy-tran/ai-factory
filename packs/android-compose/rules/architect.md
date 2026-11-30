
## Android with Kotlin and Compose (android-compose stack pack)

- Health data boundary: every read goes through the `HealthSource` interface so tests use a fake; code that calls the Samsung Health Data SDK or Health Connect directly from logic or UI is high.
- Data handling: health data stays on the device unless an app ADR says otherwise; a change that sends or logs it is high.
- Builds: the debug APK comes from `./gradlew assembleDebug` in CI; a release, signing or SDK setup step that only works by hand is a finding. AGP, Kotlin, `compileSdk` and library versions change only with a reason in the design (Health Connect 1.1.0 needs AGP 8.9.1+ and `compileSdk` 36).
