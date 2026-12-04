# DesignHub client online updates

Date: 2026-12-03. Status: proposed for review; implementation has not started.

## Goal and scope

Update the entire installed desktop client, including the agent, UI, Electron runtime, and native dependencies, from a self-hosted HTTPS origin. Support the existing release targets: macOS arm64, macOS x64, and Windows x64. Installation takes effect after an application restart.

The deployment domain is undecided. Configure `DESIGNHUB_UPDATE_BASE_URL` when building a release and embed its validated value in the main-process bundle. An absent URL disables update networking and displays that updates are not configured. Development builds and unsupported platforms do not invoke the native updater. The renderer cannot supply an update URL.

This explicitly changes the manual-update-only boundary in CONTEXT.md and ADR 0029. Implementation must record that decision and update current installation documentation.

## Approaches

1. **Recommended: retain Electron Forge and use Electron's native autoUpdater.** Existing ZIP and Squirrel makers provide compatible packages. Serve static release metadata and packages over HTTPS. This preserves the existing installer family and avoids a packaging migration.
2. **Migrate packaging to Electron Builder and use electron-updater.** Provides richer download controls and progress, but requires migrating the Windows installer to NSIS and verifying installation-path and upgrade compatibility.
3. **Download an installer and open it manually.** Retains a manual installation step and does not meet the intended integrated restart-and-install experience.

The recommended native updater does not expose reliable download percentages or cancellation. Display an indeterminate download state. Once a native update has been downloaded, it can also be applied on the next normal application launch; the UI must explain this.

## User flow

- Check release metadata once after startup, without downloading an installer. Provide a manual check in Settings.
- Show the installed version, available version, release notes, and a Download update action. Use the existing Chinese/English locale convention and Settings layout.
- After the user requests a download, initialize the native updater for the selected release and invoke its check/download operation. Prevent overlapping requests.
- When downloaded, show Restart and install and Later. Later means continuing this session; the downloaded version may be installed on the next launch.
- Refuse an update-triggered restart while model tasks, batch workers, exports, imports, or other tracked write operations are active. Do not cancel or repeat billable requests to install an update.
- Before restarting, flush pending renderer saves and task/batch persistence. Temporarily fence new work while checking readiness and flushing. If readiness or flushing fails, release the fence and keep the client open.
- Network errors leave the installed application usable. Show a bounded, sanitized error and allow an appropriate retry. Do not automatically downgrade or repeat installer operations after an uncertain outcome.

## Server contract

No custom application backend is required. Nginx or an equivalent static HTTPS server can serve the files.

Use platform-specific discovery paths:

```text
<base>/stable/darwin/arm64/latest.json
<base>/stable/darwin/x64/latest.json
<base>/stable/win32/x64/latest.json
```

Each discovery manifest contains a schema version, semantic application version, publication time, plain-text release notes, and a relative path to an immutable release directory. Validate the shape, length limits, version, and resolved path in the main process. Only stable versions strictly newer than the installed stable version are eligible.

An immutable release directory contains:

```text
<base>/stable/<platform>/<arch>/releases/<version>/
  darwin: RELEASES.json and the signed application ZIP
  win32:  RELEASES and its full .nupkg; Setup.exe for first installations
```

macOS uses `setFeedURL({ url: releasesJsonUrl, serverType: 'json' })` and the native static JSON release format supported by Forge's ZIP maker. Windows uses the immutable directory as its Squirrel feed URL. Native feeds must identify the same version selected from discovery metadata; release-generation validation enforces this. Immutable feeds avoid switching to a different release between checking and downloading.

Discovery responses require revalidation rather than long-lived caching. Versioned packages can be cached immutably. Upload and verify all packages and native feeds before atomically replacing `latest.json`. Keep previously published release directories available. Do not redirect to HTTP or an unrelated origin. Update metadata is plain text, never executable content or rendered HTML.

## Client boundaries

- An update service in the desktop main process owns configuration, discovery, semantic-version comparison, native updater events, request serialization, and state.
- IPC exposes status, check, download, and install actions through preload. Apply the existing trusted-window and trusted-frame checks. Updates are application-wide and work without an open project library.
- The renderer displays update state and coordinates save flushing; it cannot choose package paths, invoke shell commands, or bypass install readiness.
- Main-process lifecycle integration initializes the service once, handles Squirrel installation/first-run events, and disposes timers/listeners when appropriate. Do not perform ordinary application startup during Squirrel setup events.
- A shared readiness boundary covers task execution, batch execution, in-flight file operations, and pending persistence. Merely checking whether the task list contains `running` records is insufficient. Recovered unknown tasks are not themselves evidence that work is currently executing.

States: unconfigured, unsupported, idle, checking, up-to-date, available, downloading, downloaded, installing, error. Preserve a downloaded update when an install attempt is blocked. Distinguish discovery failures from native download failures so retry does not trigger duplicate downloads.

## Packaging and trust

Configure macOS signing and notarization and Windows Authenticode signing through CI secrets, with stable application identity across releases. Verify signing on produced artifacts before making a release eligible for upload. macOS native updates require the signed application identity to match. Do not claim that Squirrel.Windows supplies a custom pinned-publisher verification policy without implementation and platform evidence.

Generate discovery metadata and native feeds from actual versioned release artifacts. Validate platform, architecture, package names, existence, and consistency before publishing. Produce SHA-256 manifests for deployment verification; these hashes are not an independent trust anchor when distributed from the same server.

Extend CI to build actual installer/update packages for all three target combinations, instead of only running `package`. Prepare a deployable directory and document its server configuration. Do not upload to a server or publish a live update until its address and deployment authorization are provided.

## Verification and delivery

Use focused tests for configuration/path validation, version comparisons, discovery errors, duplicate requests, native events, trusted IPC callers, install readiness races, and persistence failures. Check the settings actions and bilingual states. Run typecheck, relevant tests, build, contract checks, and documentation-link checks.

Real installation acceptance requires signed version N and N+1 on native macOS arm64/x64 and Windows x64 hosts: discover N+1, download, defer, restart/install, verify the installed version, and confirm project data and credentials survive. Also verify offline operation, invalid feeds, wrong architecture, signing failures, active-task deferral, and failed-save deferral. Local mocks or unsigned builds cannot establish that native installation works.

The first client containing this updater must be installed through the existing manual installation path. Existing released clients cannot discover a mechanism they do not yet contain. Automatic recovery from a bad release and database-format downgrade are outside this first implementation; retain installer releases and use forward fixes.
