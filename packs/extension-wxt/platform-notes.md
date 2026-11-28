# Platform notes: browser extensions with WXT

Facts about extension platforms that caused real defects in Family Guardian (FG #n). Every agent reads this before writing a spec, test or code for the extension. Add a line whenever a platform behaviour surprises a gate.

## Chrome / Edge / Brave (Manifest V3)

- **The background service worker can be stopped at any time**: keep state in `chrome.storage`, register listeners synchronously at the top level, and run state changes through one promise chain so two events never interleave.
- **Guest windows do not load extensions**: a policy that must cover every window needs `BrowserGuestModeEnabled=0`, plus `IncognitoModeAvailability=1` (Chrome, Brave) or `InPrivateModeAvailability=1` (Edge). (FG #17)
- Force-install by policy (`ExtensionInstallForcelist`) on Windows machines that are not domain-joined works only for Chrome Web Store items.
- `navigator.brave` is not reliable in the service worker: detect the browser in a page context. (FG #11)
- Request only the permissions the current version uses; unused broad permissions (`<all_urls>`, `declarativeNetRequest`) slow or fail store review. Add a permission with the change that uses it.
- Redirect rules need the `<all_urls>` host permission, and the redirect target page must be listed in `web_accessible_resources`, or the redirect fails.
- `declarativeNetRequest` `requestDomains` matches subdomains too. Dynamic rules are capped (5000 redirect rules). Redirect rules do not affect tabs that are already open.
- Calls from the service worker to the app's API need a host permission for the API origin (API routes usually send no CORS headers).
- Installed extensions update late: a change to a request contract between extension and server stays backward compatible with versions already installed.

## Firefox

- **Use Manifest V2 for protections that must not be revoked.** Firefox MV3 treats host permissions as optional: a user can revoke "access to all sites" in `about:addons` and redirect rules stop. MV2 grants them at install. Pin the manifest version with a test.
- `browser.action` does not exist in MV2: use `action ?? browserAction`. The MV2 background is a non-persistent event page; register listeners synchronously.
- Troubleshoot Mode (Help menu, or Shift at launch) starts Firefox with add-ons disabled and a standard user can open it; the policy `DisableSafeMode=1` removes it. Policies are read from `HKLM\SOFTWARE\Policies\Mozilla\Firefox` and shown in `about:policies`.
- A signed add-on (AMO) and its source zip must be reproducible from the repository: the build and release path is part of the design, not a manual step.

## WXT and tests

- `wxt prepare` (the extension's `postinstall`) generates `.wxt/tsconfig.json`. An install with `--ignore-scripts`, or `node_modules` restored from a cache, skips it, and Vitest then reports extension test files as failing to load (0 tests). Run the prepare step (`commands.prepare`) first; a red result with "0 tests" is reproduced locally before it counts. (FG #114, #184)
- Keep entrypoints thin and logic in plain modules with fakes for the browser APIs, so tests run in Vitest without a browser.
- A time-based tracker that credits no time across a long gap needs tests whose alarms fire within that gap.
