# Conversation Design Workflow Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development to implement each bounded deliverable and review its behavior.

**Goal:** All project design work starts and continues through the existing conversation composer; there is no separate Design Agent task panel.

**Architecture:** Retain the durable run/tool/acceptance engine, expose a scoped conversation message operation, and render its messages, progress, images and requests inline with existing conversation history. A new message interrupts planning immediately; during an already-dispatched image/tool operation it is persisted and applied before the next operation. Explicit Stop cancels local work, retaining unknown-result semantics.

**Tech Stack:** Existing React/TypeScript/Electron/Vitest/Playwright; no new dependencies.

**Spec:** User direction on 2026-12-05: “所有的设计工作，都应该在对话框中通过对话完成。”

## Constraints

- One existing composer, no separate goal form, opt-in checkbox, remaining-requirements form, Start task button or Agent mode.
- Preserve old conversations and tasks, immutable project images, current scope/read-only/update fences, budget/approval/inspection/export boundaries.
- Message submission is durable, scoped and serialized. Never convert a steering message into an automatic repeated image dispatch.
- Native provider protocols are unchanged. Local Stop does not claim remote cancellation.
- New referenced assets must be project-scoped and passed to planning; model/protocol/search configuration belongs under Connections.
- Preserve unrelated user changes; no automatic commit, push or paid model requests.

## Deliverables

- [x] Runtime message history and guidance: safe-boundary replan, planning interruption, persisted recovery and meaningful tests.
- [x] Trusted conversation IPC: submit/continue/steer, validated image references, scoped serialization, preload and update fence tests.
- [x] Conversation presentation: chronological run/task history, inline approvals/masks/export/results, single composer can send guidance and Stop.
- [x] Settings: move model/search/context setup to Connections; remove the standalone Agent panel and stale docs/tests.
- [x] Verification: focused behavior tests, typecheck/lint/contracts/build, native conversation/OCR/export/reload and UI screenshot review. Record existing full-suite failures separately.

## Final results

Implemented and checked on 2026-12-05. The standalone panel, its task form and opt-in controls were removed. Project and home messages use the scoped conversation channel; task messages and tool steps retain their association. Guidance interrupts planning and waits for dispatched tools without repeating image calls. Connections exposes the same protocol/search/context settings in both its page and project drawer. Memory, masks, sources, usage decisions and export requests are inline.

Final full unit/integration: 255 files, 1613 passed / 6 failed / 3 skipped. The six pre-existing radius/layout and provider capability assertions remain open. Affected browser regression: 8/8. Source native regression: 3/3. Final source and packaged conversation/steering/OCR/export/reload/settings checks: 1/1 each. TypeScript, full lint, contracts, docs, build, whitespace and macOS arm64 package passed. Screenshots inspected in light/dark and 1024 width. No commits, pushes, published releases or paid provider calls.

[Detailed evidence and limits](../../verification/2026-12-05-conversation-design-workflow.md).

## Direction guidance follow-up

Confirmed direct conversation guidance during both thinking and image generation with a rendered Electron test. The late old plan is ignored, the next plan receives the new instructions, obsolete unstarted steps are discarded, three messages survive reload, and the single image request is not repeated. Added submission-generation guards for leaving/reopening the same project during attachment import or acknowledgment. Both new regression cases failed before the guard and passed afterward. Focused tests 147/147, native 1/1, TypeScript/lint/build/diff checks passed. Earlier release blockers remain recorded separately.
