# Accurate update progress and install design

## Goal

Replace the passive update toast with a persistent sidebar update icon that shows truthful byte progress while a release is downloaded, then stages and installs it through the existing native updater.

## Current behavior

The main process checks the embedded `latest.json` after the Squirrel first-run lock clears. It validates the release feed, then delegates the complete remote package download to Electron's `autoUpdater`. The current Squirrel path emits `update-downloaded`, but Electron's updater API has no download-progress event. The renderer's fixed notice polls update status and opens the settings drawer. `createInstallReadiness` asks the renderer to flush, gates IPC while installation starts, and defers restart if background work remains active.

The workspace currently has unrelated, uncommitted edits in `src/app/studio/project-workspace.css` and `src/app/studio/workspace-shell.css`; this feature will not change those edits.

## Approved architecture

The main process will own a streaming update download. It will first fetch and validate the native feed, resolve the one expected package name, then stream the package into a unique private temporary directory. The stream will report transferred bytes and a validated total. Windows validates the package length and SHA-1 against the Squirrel `RELEASES` row. macOS uses the validated ZIP name and content length; Electron's native updater remains responsible for its existing signing verification.

After the remote package passes its checks, the main process will expose only that package and a version-pinned feed through a random-path HTTP server bound to `127.0.0.1`. Electron `autoUpdater` will read from this local feed, perform its existing native verification and staging, and emit `update-downloaded`. The temporary server and files will be removed after staging or on error, cancellation, or app shutdown. The app must not restart the user directly from the streaming completion event; native staging must finish first.

The source URL must remain the one embedded in the application. Remote fetches reject redirects. The cache server accepts only GET and HEAD requests for the exact feed and package paths, returns no-store headers, and does not expose directory listings. Temporary files use a private directory and restrictive file mode. The download has a bounded maximum package size and honors cancellation.

## User interaction

- Existing automatic discovery remains. The update entry appears at the lower-left edge only while an update is available, downloading, staged, or in an actionable error state.
- Clicking an available update opens a confirmation dialog with the version and release notes. Downloading starts only after confirmation.
- During transfer, a progress ring and percentage use bytes actually written divided by the validated total size. A separate verification state appears after transfer reaches 100%, while Squirrel validates and stages the local package.
- When native staging completes, the app requests installation through the existing readiness gate. If saves flush and no background work is active, it restarts and installs. If work blocks installation, the update remains staged and the icon offers a later restart/install action.
- A failed or interrupted download clears partial files and progress, preserves the discovered version, and allows retry. The existing settings page continues to show update status and can initiate the same flow.
- The icon and dialog use the existing neutral workbench styling and remain keyboard-accessible. Reduced-motion preferences disable ring animation while retaining numeric progress.

## Progress and server errors

A truthful percentage needs a positive, trustworthy total size. Windows takes size from the validated Squirrel feed and requires an HTTP response whose body length agrees. macOS takes the response `Content-Length`; a missing or inconsistent length fails the download with a retryable message. The UI will not estimate or invent a percentage. Redirects, non-200 responses, compressed or truncated bodies, overlong bodies, mismatched Squirrel length/hash, malformed feeds, and aborts fail closed and delete partial cache files.

The server continues to host immutable static release files and `latest.json`; no server API change is required. The local Squirrel feed exists only for the lifetime of one update staging operation.

## Verification

Validation should cover stream progress increments; missing size, truncation, oversize, redirect, abort, hash and length mismatches; exact-path behavior of the local feed; status propagation to a trusted renderer; confirmation before the first network package request; progress presentation; automatic installation after staging; deferral while saves/background work are active; cleanup and retry; and a native Windows Squirrel update from a locally hosted fixture. Run typecheck and production builds after implementation. A Windows installation smoke remains the final platform-level acceptance check.

## Limits

HTTP test-channel updates remain vulnerable to network tampering; package hash checking is an integrity check against the downloaded `RELEASES` file, not publisher authentication. Stable releases continue to require HTTPS and their current signature verification. The user selected accurate percentage and approved this architecture and interaction. The design distinguishes transfer progress from native verification and installation so 100% is never presented as installed.
