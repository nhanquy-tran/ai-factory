
## Android with Kotlin and Compose (android-compose stack pack)

- Reproduce with `bash .factory/core/packs/android-compose/gradle-test.sh <files>` and `./gradlew check`, not Vitest or npm.
- Kotlin compile errors (`e: ... Unresolved reference`, `Expecting ...`) fail every test in the module: fix the first one and re-run before reading later failures.
- Android lint failures in `./gradlew check` are failures too: fix the code, never add a lint baseline or suppression to pass.
- On the desktop (a local build), run `./gradlew` through a build slot so only a few heavy builds run at once: `node .factory/core/bin/ai-factory.mjs slot -- ./gradlew <tasks>`. `gradle-test.sh` takes a slot by itself. In GitHub Actions run Gradle directly.
- A Compose test that hangs or times out usually means Compose never went idle: check dialogs with text fields (`DialogProperties(usePlatformDefaultWidth = false)`) and WorkManager in the `Application` (`@Config(application = Application::class)`) before changing the code under test.
