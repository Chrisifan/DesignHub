# Formelier packaging and update path verification

## Changes

- Both build modes package the application/executable as Formelier, with Squirrel package ID formelier. Packaged metadata is restored after Vite's copy hook and pruning, including stable builds without a version override.
- Local executable and Setup icons use the generated multi-size brand ICO. Squirrel iconUrl points to formelier.ico under the configured update origin. Windows staging publishes that ICO at the update root, and the local server serves it as image/x-icon.
- The Windows AppUserModelID matches the new Squirrel shortcut identity. Historical user profile directories remain unchanged to preserve data.
- Client discovery, native package feeds, release preparation, local serving, installer folders and CI artifacts use platform/architecture paths without test or stable segments.
- The internal channel still controls transport and signature policy. Isolated releases require distinct base URLs. Older DesignHubTest installations require one manual Formelier installation before subsequent upgrades.
- CI generates branding assets and verifies packaged Formelier identity. The next Windows workflow pair is 0.1.8/0.1.9.

## Checks run

- 76 update unit/integration checks passed across 11 files. These cover HTTP mode restrictions, packaged metadata hooks, Formelier package downloads, real byte streaming, release preparation and root ICO serving.
- 2 native Electron checks passed: development updater status and reading credentials encrypted under the previous application name.
- TypeScript and changed-file ESLint passed. Production Vite build passed with the existing large-chunk advisory.
- Brand ICO/ICNS generation passed. macOS iconutil required execution outside the filesystem sandbox; the sandboxed run reported Invalid Iconset.
- Documentation link check passed across 259 files. git diff --check passed.

## Limits

No Windows installer was rebuilt, installed or uploaded in this change. No server configuration or remote file was changed. Existing 0.1.6/0.1.7 output files still have their original identity and feed paths. Actual Windows Explorer/Start/taskbar/installed-app icon display and installed Squirrel upgrades require newly built packages and Windows acceptance. Follow docs/release/HTTP-UPGRADE-EXPERIMENT.md for the new layout and deployment steps.
