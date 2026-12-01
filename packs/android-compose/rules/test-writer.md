
## Android with Kotlin and Compose (android-compose stack pack)

- Tests are JUnit tests in the module's `src/test/kotlin/` (JVM), named after the scenario with a backtick function: ``@Test fun `weekly load rises by at most ten percent`()``. Drop characters the JVM refuses in names (`.`, `:`, `/`, `<`, `>`, `[`, `]`, `\`). Never `src/androidTest/`: it needs a device.
- Run them with the app's test command on the files you wrote (`bash .factory/core/packs/android-compose/gradle-test.sh <files>`), not `npx vitest`.
- Health data comes from a fake `HealthSource` with fixed records (oldest first, heart rate in several pages, null `swimmingIntervals` and exercise `log` where the scenario allows it). Never the Samsung Health Data SDK or Health Connect client.
- A test file that does not compile breaks the whole module's tests: add minimal stubs (functions that `throw NotImplementedError()`) so the new tests compile and fail for the right reason.
- Hidden acceptance tests (full mode) go in the folder the prompt names (`app/src/test/kotlin/acceptance/<change>/`), as `*Test.kt` classes in a valid package (for example `package acceptance`; hyphens are not allowed in packages).
- Privacy (no network or logging outside allowed modules) and navigation reachability are enforced statically by the pack gate (`gate.sh`); write JVM tests for behaviour, not scans for imports or routes.
