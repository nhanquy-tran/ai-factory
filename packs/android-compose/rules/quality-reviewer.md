
## Android with Kotlin and Compose (android-compose stack pack)

- Tests run in JVM `src/test/` against a fake `HealthSource`; a test that needs a device, the real SDK or `src/androidTest/` cannot be a gate (finding).
- Check null handling of the SDK's nullable values (`getEndLocalDateTime()`, `swimmingIntervals`, exercise `log`) and that heart rate reads page to the end; a read that keeps only the first page is high.
- Compose screens hold no logic that tests cannot reach; a suppressed lint rule or new lint baseline entry is a finding.
