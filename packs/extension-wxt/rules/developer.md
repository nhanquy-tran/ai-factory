
## Browser extension (WXT stack pack)

- Read `.factory/core/packs/extension-wxt/platform-notes.md` before changing the extension.
- Entrypoints stay thin; logic goes in plain modules that tests import with fakes for the browser APIs.
- The service worker can stop at any time: state lives in extension storage, listeners are registered synchronously, state changes run through one promise chain.
- Add a manifest permission only with the change that uses it, and keep requests to the server backward compatible with extension versions already installed.
- Build every browser target the change affects (for example the Firefox build) before finishing.
