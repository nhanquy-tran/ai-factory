
## Android with Kotlin and Compose (android-compose stack pack)

- Reproduce with `bash .factory/core/packs/android-compose/gradle-test.sh <files>` and `./gradlew check`, not Vitest or npm.
- Kotlin compile errors (`e: ... Unresolved reference`, `Expecting ...`) fail every test in the module: fix the first one and re-run before reading later failures.
- Android lint failures in `./gradlew check` are failures too: fix the code, never add a lint baseline or suppression to pass.
