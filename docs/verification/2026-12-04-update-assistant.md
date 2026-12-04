# Update assistant verification

Date: 2026-12-04. Scope: guided macOS/Windows update build, test/stable channels, local file serving, build metadata and installer retention.

## Delivered

- Guided `pnpm updates` menu and separate setup/doctor/build/serve/open/signing commands; Mac `.command` and Windows `.cmd` launchers.
- Local public-only configuration ignored by Git. Build versions do not modify source package metadata.
- Test app identity isolated as DesignHubTest/designhub_test/com.chrisifan.designhub.test. Test feed paths are separate; HTTP only permits loopback. Stable remains HTTPS with production signing checks.
- Windows test feeds allow unsigned packages. macOS test preparation verifies a real selected Keychain certificate, code signature and architecture while omitting production notarization/Gatekeeper publication checks.
- Versioned installers retained with generated instructions; existing versions rejected. Static server binds loopback and serves approved release paths only.

## Evidence

- Focused update regression: 13 files, 60 tests passed. Includes real local HTTP requests, metadata validation, channel separation, native updater state, artifact hashes, installer preservation, and config secret filtering.
- Hook-chain regression runs the actual Vite packageAfterCopy method before the final packageAfterPrune mutation; test runtime identity/version survive the rewrite.
- Browser update settings flow: 1 passed, including discover/download and active-work installation deferral, desktop/narrow layout and dark theme.
- Production build passed; existing Vite chunk-size warning remains.
- TypeScript checking passed.
- Full lint initially passed during development; the final run reports a concurrent unrelated unused `abortable` import in src/features/agent/task-service.ts. No fix to that unrelated agent change is included here.
- The setup stores local test configuration on this Mac at `.designhub-updates/config.json` with `http://127.0.0.1:18765/`. Doctor correctly reports missing Mac signing identity; `security find-identity` returned zero valid identities.

## Remaining native acceptance

No valid Mac signing identity or Windows native host was available. Therefore signed Mac package creation and Squirrel replacement/relaunch, Windows Setup creation/installation, and signed stable publication have not been established by these tests. Self-signed trusted local macOS identity instructions are provided; successful native update acceptance must be recorded on the target machine and is not implied by artifact unit tests. No certificates, trust-store changes, installations or server uploads were performed.

See [quickstart](../release/UPDATE-QUICKSTART.md) and [stable hosting](../release/ONLINE-UPDATES.md).
