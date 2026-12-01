
## Android with Kotlin and Compose (android-compose stack pack)

- Read `.factory/core/packs/android-compose/platform-notes.md` before changing health data code.
- Commands: `./gradlew check` and `./gradlew assembleDebug` instead of `npm run check` and `npm run build`; run single test files with `bash .factory/core/packs/android-compose/gradle-test.sh <files>`.
- App code reads health data only through the `HealthSource` interface. The Samsung Health Data SDK and Health Connect adapters stay thin, have no logic worth testing, and are never called from tests.
- Samsung SDK accessors such as `getStartLocalDateTime()` are functions, and `getEndLocalDateTime()`, `swimmingIntervals` and the exercise `log` are nullable; page heart rate reads to the end.
- Compose screens stay thin: logic goes in ViewModels or plain state classes that JVM tests cover.
- New dependencies go in the version catalogue (`gradle/libs.versions.toml`) with an exact version, and only with the change that uses them. Health Connect 1.1.0 needs AGP 8.9.1+ and `compileSdk` 36.
- The pack gate (`bash .factory/core/packs/android-compose/gate.sh`, also run after `./gradlew check`) fails on an INTERNET permission, an HTTP client or (when enabled) logging outside `FC_ANDROID_NETWORK_MODULES`, and on a `composable(...)` destination no `navigate(...)` or start destination reaches; wire every new screen into navigation in the same change.
