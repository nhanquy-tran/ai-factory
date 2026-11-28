
## Browser extension (WXT stack pack)

- Extension tests live next to the extension's logic modules and use fakes for the browser APIs (storage, alarms, tabs, rules); never a real browser.
- Timers and alarms: drive them with fake timers, and keep the steps between alarms inside any gap limit the tracker applies.
- If extension tests fail to load with 0 tests, the WXT types are missing (`wxt prepare`); say so in NOTES.md instead of changing the test.
