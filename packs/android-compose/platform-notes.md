# Platform notes: Android with Kotlin, Compose and Gradle

Facts about the Android platform and the health SDKs that an agent would otherwise get wrong, first collected for PulsePath (PP #n once issues exist). Every agent reads this before writing a spec, test or code. Add a line whenever a platform behaviour surprises a gate.

## Samsung Health Data SDK 1.1.0

- **Reads need a real Galaxy phone paired with the watch, never an emulator.** The SDK talks to the Samsung Health app, which does not run on emulators. Reading data also needs Samsung Health **developer mode** turned on in the Samsung Health app on the phone, until Samsung approves the app as a partner.
- **Agents never test against a device or the SDK.** All app code reads health data through a `HealthSource` interface; tests use a fake `HealthSource` with fixed data. The SDK adapter stays thin and is checked by hand on the device.
- **Several accessors are Kotlin functions, not properties**: call `getStartLocalDateTime()`, and `getEndLocalDateTime()` returns a nullable value. Code written as `.startLocalDateTime` does not compile.
- **Nullable fields**: exercise `swimmingIntervals` and the exercise `log` can be null; handle null as "no data", not as an error.
- **Order and paging**: reads return the oldest records first. Heart rate series are large and come in pages; read until the last page and never assume one call returns everything.

## Health Connect

- The Health Connect client 1.1.0 needs **AGP 8.9.1 or later and `compileSdk` 36**. An older AGP or SDK fails at build time with a misleading dependency error.
- Health Connect permissions are declared in the manifest and granted by the user at run time; tests use the same fake `HealthSource`, never the real client.

## Gradle and tests

- **JVM unit tests only in the factory**: tests live in `src/test/` and run with `./gradlew test` (or `testDebugUnitTest`). Instrumented tests in `src/androidTest/` need a device or emulator and do not run in Actions.
- Compose UI logic is tested through plain state holders (ViewModels or state classes) with JVM tests; screens stay thin.
- A test that does not compile fails the whole module's test task, so in the red phase every new test file still compiles against minimal stubs (functions that throw `NotImplementedError`).
- Kotlin backtick test names cannot contain `.`, `:`, `/`, `<`, `>`, `[`, `]` or `\` on the JVM: drop those characters from the scenario title in the function name.
- The first Gradle run in Actions downloads the wrapper, plugins and SDK parts; the setup action caches them. A run that times out on the first build is not a code failure.
