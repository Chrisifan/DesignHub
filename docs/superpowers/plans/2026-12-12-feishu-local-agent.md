# Feishu Local Agent Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development for the isolated connection UI task and reviews. Keep all pre-existing edits; do not commit or reset the user's in-progress provider settings changes.

**Goal:** Personal Feishu DMs create and continue local Formelier design projects through the official Channel SDK.

**Architecture:** Main-process SDK transport and QR onboarding, encrypted credentials and validated atomic connection state, a scoped project/conversation bridge, trusted IPC, and a small section inside existing Connections.

**Tech Stack:** Electron, TypeScript, React, Vitest, @larksuite/channel 0.7.1, qrcode.

**Spec:** ../specs/2026-12-12-feishu-local-agent-design.md

## Global constraints

- Arrow functions only; personal DMs, explicitly bound local owner, active writable library.
- No credentials, local paths or internal reasoning in renderer status or Feishu replies.
- Preserve all pre-existing changes and existing design-runtime semantics. Work in this checkout because the current provider changes are required integration context; no Git mutations.
- Public UI contracts are defined in `src/platform/feishu-contracts.ts`.

### Task 1: Scoped bridge and durable state

- [x] Write failing behavioral tests for owner/pairing, scope and read-only checks, message deduplication, create/continue/switch/list/stop/progress and image outputs.
- [x] Run focused Vitest tests and observe missing implementation failures.
- [x] Implement validated atomic `src/desktop/storage/feishu-state.ts` and dependency-injected `src/desktop/services/feishu-agent-bridge.ts`.
- [x] Run storage/bridge tests against real temporary state files and controlled external service adapters.

### Task 2: SDK onboarding and connection service

- [x] Pin and install the official SDK and local QR renderer; inspect actual SDK types, license and Node floor.
- [x] Write failing tests for cancellation races, credential failures, safe status, disconnect and reconnect.
- [x] Implement `src/desktop/services/feishu-connection.ts` and a small SDK adapter. Persist credentials only through the existing secure store.
- [x] Run connection tests and main-process build.

### Task 3: Connection UI

- [x] Create `src/features/feishu/FeishuConnectionSettings.tsx`, its tests and scoped CSS. Consume `FeishuDesktopApi` and `FeishuConnectionStatus` only.
- [x] Test initial disconnected state, QR/pairing, polling or event updates, error handling and disconnect/removal. Keep QR flow usable without a library; clearly require a library for design execution.
- [x] Integrate it once in existing Connections using its established type, color, form and button patterns.

### Task 4: Desktop integration and regression

- [x] Add trusted IPC, preload methods and the optional DesktopApi intersection.
- [x] Wire the active library, project/asset stores, Agent run events, maintenance/update gates and app quit/window-close lifecycle.
- [x] Run focused behavioral suites, typecheck, lint, build and docs checks. Record exact outcomes and any external gates in `docs/verification/2026-12-12-feishu-local-agent.md`.
- [x] Review the new integration for secret leakage, owner/scope isolation, duplicate generation, stale library use and disconnect races; fix findings and rerun affected checks.
