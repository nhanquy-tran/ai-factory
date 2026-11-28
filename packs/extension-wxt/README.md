# Stack pack: browser extension with WXT (Chrome, Edge, Brave MV3; Firefox MV2)

From Family Guardian's extension. Add `extension-wxt` to `packs` in `.factory/config.yml` next to the web pack.

- `platform-notes.md`: MV3 service worker, permissions, redirect rules, Firefox and WXT facts that caused defects before. Every agent reads it.
- `rules/<role>.md`: rules appended to the test writer, developer, architect and reviewers for apps with an extension.
- No gate or CI script: the app's `check` and `build` commands build and test the extension.

Config the pack relies on:

- `commands.prepare`: WXT generates `.wxt/tsconfig.json` in its `postinstall` (`wxt prepare`). Runs that install with `--ignore-scripts` or restore `node_modules` from a cache skip it, and Vitest then cannot load extension tests. Set `commands.prepare` to the extension's prepare step, for example `npm run postinstall --workspace extension --if-present`; the evidence workflow runs it after setup. The app's `.github/actions/setup` should run it on a cache hit too.
- `paths.sources` should list the extension folder (for example `apps`, which holds it) so the architecture check counts it.
