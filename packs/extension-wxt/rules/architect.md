
## Browser extension (WXT stack pack)

- Contracts: a change to the request contract between extension and server must keep extensions already installed working (they update late). A break is high.
- Protections: a block, limit or pairing that can stay off after a failure, a revoked permission or a browser restart is high.
- Build and release: every extension target (Chromium MV3, Firefox MV2) and any signed or uploaded artifact is produced by the app's build command and checked in CI; a release step that only works by hand is a finding.
