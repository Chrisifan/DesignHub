# Self-hosted client updates

Date: 2026-12-03. Status: accepted.

The user approved whole-client online upgrades from a self-hosted HTTPS server. Retain Electron Forge and its ZIP/Squirrel installers and use Electron's native autoUpdater, avoiding a Windows installer migration to NSIS. Discovery reads a small manifest; only a user Download action starts native downloading. Installation takes effect after restarting, and active work or failed saves prevent an update-triggered restart.

The base URL is embedded at build time. Releases have immutable platform/architecture/version-specific feeds and signed packages. macOS requires consistent identity and notarization; Windows requires Authenticode signing. Release preparation checks signing identity, architecture, and package hashes. A hash manifest on the same server is not an independent trust anchor, and no custom pinned-publisher runtime policy is claimed for Squirrel.Windows.

This supersedes the manual-update-only rule in ADR 0029 and the October V1 release baseline. The first updater-enabled version still requires manual installation. Native downloaded updates may apply on the next normal launch. Indeterminate download progress, no automatic downgrade, and signed native N-to-N+1 acceptance before publication are accepted consequences.

See [design](../superpowers/specs/2026-12-03-client-online-update-design.md) and [hosting instructions](../release/ONLINE-UPDATES.md).
