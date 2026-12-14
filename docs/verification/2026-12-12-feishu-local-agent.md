# Feishu local Agent verification

## Scope

Official Channel SDK 0.7.1, local QR onboarding, encrypted credential storage, personal-owner pairing, trusted IPC, project/conversation routing, reference-image import, public reply/image delivery, reconnect replay and local background lifecycle. No cloud runner or unrestricted shell execution was added.

Sources: [official capability overview](https://open.feishu.cn/document/mcp_open_tools/overview-of-lark-agent-integration-capabilities), [official Channel SDK](https://github.com/larksuite/channel-sdk-node), and [one-click application creation](https://open.larkoffice.com/document/mcp_open_tools/integrating-agents-with-feishu/overview). The Channel SDK owns transport and message normalization; the lower-level Node SDK would duplicate that work. CLI/MCP provides Feishu business tools rather than the Formelier project/session bridge. Existing Agent execution remains authoritative. qrcode 1.5.4 renders QR images locally. MIT notices are retained in the package.

## Automated evidence

- New Feishu storage, bridge, connection, trusted IPC and UI suites: **35 tests passed across 5 files**.
- Combined Feishu/settings/project/Agent IPC/lifecycle regression: **116 tests passed across 10 files**.
- TypeScript: passed.
- Full ESLint: passed; later backend fixes were also checked with scoped ESLint.
- Vite renderer, main, preload and PSD-worker builds: passed; existing renderer chunk-size warning remains.
- Playwright: **1 passed**, covering Settings navigation, QR state, pairing, disconnect/reconnect and connection removal. Light, dark and narrow screenshots were inspected at 1280×900 and 600×650; no horizontal overflow.
- Documentation links and V1 contract scan: passed.
- Packaged macOS arm64 build: passed. SDK and QR code modules are bundled into main; package filtering retains MIT license files.
- Standalone packaged boot: **passed**. The final macOS arm64 bundle was copied to a fresh temporary directory outside the checkout, launched with an isolated profile and without NODE_PATH, exited 0, and created a real project through the packaged storage smoke. Evidence: /tmp/designhub-feishu-standalone-result.json. This verifies startup does not resolve the SDK from the repository node_modules.

## Review fixes

- Explicitly public reply steps only; completed progress/thinking steps never leave the local application.
- Unix, macOS external-volume, Windows, UNC, file-URL, colon-prefixed and quoted paths are removed from replies while HTTP(S) links remain intact.
- Incoming and outgoing queues capture their original connection and project-library identities. Imports and binding/cursor mutations revalidate those identities after asynchronous work.
- Receipt history is never evicted to make room for new billable work. At the 2,000-message limit new requests fail closed; owner stop/status remain usable.
- A missing or oversized image does not suppress independent image or final-state deliveries. Failed image delivery remains retryable without regenerating.
- Registration cancellation, late connect completion and credential-write races have regression coverage. Oversized state updates are rejected before replacing the last readable state.

## Existing working-tree regression failures

A broader run also included the existing design Agent service and runtime suites: **26 failures** (25 service, 1 runtime). These source/test files were already modified before this task and were not edited for Feishu integration. One concrete mismatch is the runtime accepting a message exactly 12,000 characters long while the existing oversized-message test expects that boundary to be rejected. The service failures include planner protocol/context and waiting-approval expectations. This run does not establish a passing full Agent regression; these failures are kept separate from the new Feishu suites.

## Account-dependent gates

Real Feishu QR authorization, tenant approval, live message/image exchange, paid-provider generation and Windows lifecycle are not claimed as verified. The user must authorize the app and bind their own account. See the [usage guide](../product/FEISHU-LOCAL-AGENT.md), [design](../superpowers/specs/2026-12-12-feishu-local-agent-design.md) and [implementation plan](../superpowers/plans/2026-12-12-feishu-local-agent.md).

## Button and action layout follow-up

The Feishu settings actions now use explicit filled primary buttons and bordered secondary buttons. The embedded settings section anchors its action footer at the bottom right, separates prerequisites from controls, and groups connection removal separately from the primary action. Hover, pressed, keyboard-focus and disabled states are explicit; reduced-motion preferences are respected. The preparing-authorization state includes a real busy indicator.

Superseded presentation detail: the [December 13 repair](2026-12-13-feishu-registration-repair.md) removes the permanent prerequisite footer copy and centers connection/authorization states. It also fixes production QR rendering and adds bounded registration deadlines.

Verification: 61 tests passed across Feishu settings and LibraryPages; the existing browser flow passed with additional preparing-state screenshots in light/dark themes, QR setup at narrow width, and captured hover/focus styles. Renderer build, TypeScript and scoped ESLint passed. This is a presentation change; the connection service was not changed.
