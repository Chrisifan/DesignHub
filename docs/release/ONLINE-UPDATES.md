# Self-hosted online updates

The application supports whole-client updates from a static HTTPS origin. No server process or update API is required. The domain is selected by the operator; it is not hardcoded in this repository.

For guided Mac/Windows setup and local update testing, start with the [Update Assistant quickstart](UPDATE-QUICKSTART.md). The assistant offers a `test` build mode for internal HTTP testing; this document describes the default `stable` release channel. Stable keeps the signing and HTTPS requirements below.

## Build and signing configuration

Set `DESIGNHUB_UPDATE_BASE_URL` when building, for example `https://download.example.com/designhub/`. The main-process bundle embeds the value. Rebuilding is required when changing it. Missing/invalid configuration disables update networking; development builds display that online updates are unsupported.

Keep the application identity stable: `com.chrisifan.designhub`, application/executable name `Formelier`, Squirrel package name `formelier`. Validate that any previously distributed app has matching identity before enabling its upgrade path. Older DesignHubTest/designhub_test installations require a one-time manual Formelier installation. Existing test/stable user profile locations are retained to preserve data; manually open the previous project library if needed. Both build modes now share the same application identity and URL layout; use distinct base URLs for isolated feeds, and do not install them side by side.

The `release` GitHub environment uses these values:

| Value | Storage | Purpose |
| --- | --- | --- |
| `DESIGNHUB_UPDATE_BASE_URL` | Variable | Public HTTPS origin/path |
| `DESIGNHUB_RELEASE_NOTES` | Variable | Optional plain-text notes, maximum 16,000 characters |
| `DESIGNHUB_MAC_CERT_BASE64` | Secret | Developer ID Application certificate as base64 P12 |
| `DESIGNHUB_MAC_CERT_PASSWORD` | Secret | P12 password |
| `DESIGNHUB_KEYCHAIN_PASSWORD` | Secret | Temporary CI keychain password |
| `DESIGNHUB_MAC_SIGN_IDENTITY` | Secret | Matching Developer ID Application identity |
| `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` | Secrets | macOS notarization and expected signing team |
| `DESIGNHUB_WINDOWS_CERT_BASE64` | Secret | Authenticode PFX certificate |
| `DESIGNHUB_WINDOWS_CERT_PASSWORD` | Secret | PFX password |
| `DESIGNHUB_WINDOWS_CERT_THUMBPRINT` | Secret | Expected signing certificate thumbprint |

Local signing can use the same environment values; set `DESIGNHUB_WINDOWS_CERT_FILE` to the PFX path instead of base64. The workflow builds on native macOS arm64/x64 and Windows x64 runners. It signs, notarizes macOS, prepares immutable feeds, checks signatures, and assembles a downloadable `designhub-self-hosted-updates` artifact. It does not deploy to the server. Missing signing configuration fails update preparation; it never creates an unsigned update feed for publication.

Before building a new stable release, update `package.json` to the exact `major.minor.patch` release number. The Git tag must match `v<version>`. Prerelease versions/channels are not part of this implementation.

```bash
pnpm make --arch=arm64
pnpm updates:prepare
```

For local x64 builds set `DESIGNHUB_RELEASE_ARCH=x64`. `updates:prepare` uses the appropriate Forge maker output and writes `out/updates/`. Run signature verification on the native target host. Release notes come from `DESIGNHUB_RELEASE_NOTES`.

## Directory layout

```text
formelier.ico
darwin/arm64/latest.json
darwin/arm64/releases/0.2.0/RELEASES.json
darwin/arm64/releases/0.2.0/Formelier-darwin-arm64-0.2.0.zip
darwin/arm64/releases/0.2.0/SHA256SUMS
darwin/x64/...
win32/x64/latest.json
win32/x64/releases/0.2.0/RELEASES
win32/x64/releases/0.2.0/formelier-0.2.0-full.nupkg
win32/x64/releases/0.2.0/Formelier-0.2.0 Setup.exe
win32/x64/releases/0.2.0/SHA256SUMS
```

Version `0.2.0` is an example. The script derives actual paths from the package version. Keep release directories immutable and retain old versions. macOS metadata uses Electron's static `serverType: json` native feed. Windows uses the Squirrel directory feed. The client validates the version-pinned native feed, streams the selected package into a private cache, and reports received-byte progress. On Windows the package length and SHA-1 must match RELEASES; on macOS the ZIP response must supply Content-Length. The package is then served from a random loopback path to the native updater for its normal verification and staging. The cache is removed after staging or failure, and stale files are cleared on the next download after a crash. Serve feeds and packages directly from the configured origin without redirects; application discovery requests reject redirects. Do not configure native package redirects to another origin or HTTP.

## Nginx example

Place the contents of `out/updates/` under `/srv/designhub-updates/`. In an existing TLS-enabled server block:

```nginx
location ~ ^/designhub/(darwin/(arm64|x64)|win32/x64)/latest\.json$ {
    root /srv;
    rewrite ^/designhub/(.*)$ /designhub-updates/$1 break;
    add_header Cache-Control "no-cache, must-revalidate" always;
    default_type application/json;
    try_files $uri =404;
}
location = /designhub/formelier.ico {
    alias /srv/designhub-updates/formelier.ico;
    default_type image/x-icon;
    add_header Cache-Control "no-store" always;
    limit_except GET HEAD { deny all; }
}
location /designhub/ {
    alias /srv/designhub-updates/;
    autoindex off;
    add_header Cache-Control "public, max-age=31536000, immutable" always;
    limit_except GET HEAD { deny all; }
}
```

Use a trusted TLS certificate. CORS is unnecessary because the Electron main process/native updater fetches updates. The public download directory must contain only approved release assets, never certificates or application credentials.

## Publish a release

1. Complete release checks and native upgrade acceptance below. Download the combined CI artifact.
2. Upload `formelier.ico` at the origin root (Squirrel uses it for the installed-apps icon), then each versioned `releases/<version>/` directory first; verify `SHA256SUMS` against the uploaded files and native feed names/URLs.
3. Fetch every native feed and its package through the production HTTPS URL and confirm architecture/version/signing. Keep directory listing disabled.
4. Stage `latest.json` for all three targets, then replace each pointer atomically on the server. Ensure the pointers are not cached by a CDN. Do not publish discovery metadata before every target is ready.
5. Confirm a currently installed older client discovers the new version and can download it.

To stop offering an uninstalled bad version, withdraw its latest pointer or publish a higher fixed version. This does not cancel downloads already staged in clients. Automatic downgrade and project-schema rollback are unsupported. Never overwrite an already published version.

## Native acceptance before publication

The first updater-enabled client must be installed manually. Test signed version N to signed N+1 on macOS arm64, macOS x64, and Windows x64. On macOS install in a writable `/Applications` location and preserve signing identity; on Windows use the Squirrel Setup executable and test after first-run installation locks clear.

- Discover N+1 automatically without downloading. A bottom sidebar icon opens the download confirmation. Confirm Download and update; verify the percentage tracks received bytes, then shows verification at 100%. Native staging must complete before automatic installation is attempted. If background work blocks restart, the ready icon remains and offers Restart and install.
- Defer and continue working; verify the next normal launch behavior matches the UI explanation.
- Restart and install; confirm the installed version, library data, and credentials.
- Attempt an update-triggered restart during model work, batch work, export/import, and a pending canvas save. It must defer or complete saves without restarting active work.
- Verify failed persistence, unavailable server, malformed feed, wrong architecture, corrupted package, and invalid signing leave the old app usable.
- Verify uninstallation retains the user library and backups.

Mocked native events and local fixtures validate application logic, not actual installation. This repository's current verification report identifies the checks run locally and the native acceptance still outstanding.
