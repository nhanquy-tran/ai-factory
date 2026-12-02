
## Android with Kotlin and Compose (android-compose stack pack)

- Read `.factory/core/packs/android-compose/platform-notes.md` before changing health data code.
- Commands: `./gradlew check` and `./gradlew assembleDebug` instead of `npm run check` and `npm run build`; run single test files with `bash .factory/core/packs/android-compose/gradle-test.sh <files>`.
- App code reads health data only through the `HealthSource` interface. The Samsung Health Data SDK and Health Connect adapters stay thin, have no logic worth testing, and are never called from tests.
- Samsung SDK accessors such as `getStartLocalDateTime()` are functions, and `getEndLocalDateTime()`, `swimmingIntervals` and the exercise `log` are nullable; page heart rate reads to the end.
- Compose screens stay thin: logic goes in ViewModels or plain state classes that JVM tests cover.
- New dependencies go in the version catalogue (`gradle/libs.versions.toml`) with an exact version, and only with the change that uses them. Health Connect 1.1.0 needs AGP 8.9.1+ and `compileSdk` 36.
- The pack gate (`bash .factory/core/packs/android-compose/gate.sh`, also run after `./gradlew check`) fails on an INTERNET permission, an HTTP client or (when enabled) logging outside `FC_ANDROID_NETWORK_MODULES`, and on a `composable(...)` destination no `navigate(...)` or start destination reaches; wire every new screen into navigation in the same change.
- On the desktop (a local build), run `./gradlew` through a build slot so only a few heavy builds run at once: `node .factory/core/bin/ai-factory.mjs slot -- ./gradlew <tasks>`. `gradle-test.sh` takes a slot by itself. In GitHub Actions run Gradle directly.

### Testing lessons (PulsePath M4/M5)

- Robolectric tests in the app module need `@Config(application = Application::class)` when the app's `Application` schedules WorkManager work: the real one starts WorkManager, which is not initialised in tests.
- A Compose dialog with a text field needs `DialogProperties(usePlatformDefaultWidth = false)`, or Compose never goes idle and the test hangs.
- Material 3 `DatePicker`: day cells expose their full date as text (for example "Monday, 1 December 2026"), and year buttons read "Navigate to year 2026"; match those, not the bare day number.
- Never assume ids are unique across Room tables: two tables can each have a row 1. Compare by table and id.
- Substring text matchers (`hasText(..., substring = true)`, `onNodeWithText` with a partial string) also hit titles and captions; match the exact text or narrow to the node first.
