# Feishu registration repair

## Reproduction and accepted scope

The user reports endless QR preparation and asks for the state to be centered and the persistent footer explanation removed.

The official SDK returned a launcher URL in 118ms in Node and 124ms in a bundled Electron probe. Adding real local QR rendering to the same Electron bundle failed even with an offline fixture URL: "You need to specify a canvas element". Vite selected qrcode's browser entry for Electron main. Source-only QR checks did not catch this. Separately the SDK's registration begin request uses an unbounded Axios instance and does not apply its AbortSignal until polling starts. Our service also lacked a preparation deadline.

## Test plan before implementation

- Run the same Electron bundle probe against server QR rendering and decode the resulting PNG.
- Add connection regressions for QR preparation timeout, expiration, late callbacks after timeout, retry and browser fallback if QR rendering fails.
- Preserve credential cancellation, ownership and secret-free state tests.
- Center preparation, authorization, error and connected states; remove the static prerequisite paragraph from the footer. Show a short project-library requirement only when connected and no library is open.
- Browser-check actual centered positions, a visible retry action on timeout, QR fallback and cancellation in light/dark and narrow layouts.
- Run focused tests, TypeScript, ESLint, production builds and an isolated live QR acquisition probe. Do not complete user authorization or create an app.

## Implemented repair

- Import `qrcode/lib/server.js` explicitly, with a typed module declaration, so the Electron main bundle renders PNGs without a browser canvas.
- Abort the registration wrapper even while the SDK's initial request is pending, and ignore late QR callbacks after cancellation.
- Bound QR preparation to 15 seconds. Once a validated official launcher URL arrives, use the SDK's authorization expiry, capped/defaulted to 600 seconds. Timeout invalidates the registration, clears transient state and permits retry without accepting late credentials.
- Publish the official browser link before rendering the local PNG, retaining browser authorization if PNG rendering fails.
- Center loading, authorization, pairing and error states in the full-width content area. Keep the action footer at the bottom right and remove its persistent prerequisite paragraph. Only connected, paired users without a library see a short contextual library requirement.
- Poll connection status during registration/connection to recover missed IPC events, with revision guards against stale responses.

## Final verification

- Focused Feishu SDK/connection/storage/bridge/IPC/settings and LibraryPages regression: **96 tests passed across 7 files**. New SDK tests cover cancellation before the initial request settles, already-cancelled requests and genuine server PNG rendering.
- Browser regression: **2 tests passed**, covering Feishu setup and settings row layout. Measured the stage width against its section and centered spinner/status coordinates. Exercised timeout, visible retry, QR display, browser fallback controls, pairing, reconnect and removal. Inspected light/dark and narrow screenshots; footer buttons remain right-aligned and the long explanation is absent.
- Production main-bundle Electron regression: reproduced the canvas error before the import correction, then **1 test passed**, decoding a real 320×320 PNG outside the checkout with an isolated profile and no NODE_PATH.
- Isolated live SDK/Electron probe: obtained a real official Feishu launcher URL and rendered its PNG in **187ms**, then immediately cancelled. This did not create an app, complete authorization, bind an account or run a design task.
- TypeScript, scoped ESLint including new tests, and the complete production build passed. Browser startup required the normal local-server/browser sandbox exception; the subsequent run passed.

Evidence: `/tmp/formelier-feishu-repair-final-tests.log`, `/tmp/formelier-feishu-repair-final-build.log`, `/tmp/formelier-feishu-repair-final-browser.log`, `/tmp/formelier-feishu-native-qr-red.log`, `/tmp/formelier-feishu-native-qr-green.log`, `/tmp/designhub-feishu-preparing-dark.png`, `/tmp/designhub-feishu-dark.png`, `/tmp/designhub-feishu-narrow.png`, `/tmp/formelier-feishu-timeout.png`.

Restart the development app to load the repaired Electron main process. Real account authorization, tenant approval, message exchange and paid design generation remain outside this verification.
