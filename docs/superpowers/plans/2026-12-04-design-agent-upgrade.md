# Design Agent upgrade implementation ledger

Approved scope: project-scoped design Agent, budgeted autonomous execution, optional Tavily search, explicit requirements as project memory, real provider capabilities only. Existing unrelated onboarding/release changes must be preserved.

## Delivery checklist

- [x] P0: Durable correction attempts and outputs; no silent repeated image charges after recovery.
- [x] P1: Versioned AgentRun, step/artifact/acceptance records, persisted budgets and scoped approvals.
- [x] P1: Native tool-call and structured-action model protocols; validated production tool registry.
- [x] P1: Multi-step execution, pause/resume/replan, task linkage and lifecycle recovery.
- [x] P1: Deterministic/visual/OCR acceptance, bounded corrections, controlled export, bilingual run UI.
- [x] P2: Project memory management, source-linked summaries and bounded model context.
- [x] P2: Independent Tavily connection and attributed public-page evidence.
- [x] P2: Capability-gated remote query/cancel/retrieve/idempotency helpers; current transport reports unsupported.
- [x] Verification infrastructure: unit/contracts/integration/build/native checks, 30-case repeatable evaluation and documented limits.
- [ ] Release verification: resolve unrelated full-suite failures; capture real-provider/Tavily quality observations, Windows and signing/notarization evidence.

## Required acceptance scenarios

Correction checkpoint write failure, cancellation during correction and process interruption must not automatically repeat a paid correction. Budgets must reserve before dispatch and survive restart. Tool calls must reject cross-project assets, malformed parameters and arbitrary paths. A product-image workflow must pass results through background removal, two output sizes, upscale, acceptance and export. Failed dependencies pause while independent branches can finish. Restart pauses new paid work. Memory is editable and project isolated. Search sources cannot override tool policy. Unsupported remote recovery remains unknown. Old tasks remain readable.

## Defaults

12 tool executions, 8 image-model calls including corrections, 1 correction per image, 32 reasoning/vision calls; 3 searches and 5 extracts per run, each counted as tools. Input context budget 16k tokens subject to model capacity. Image concurrency remains 2. Failed quality preserves artifacts and reports partial completion; no unchecked final export. Search keys stay in OS credentials. No Shell/browser automation or plugin marketplace.

## Progress

- Initial inspection: existing changes are confined to onboarding and release tooling. Feature branch `codex/design-agent-upgrade` created; working changes preserved.
- Implementation uses existing Electron services and bounded modules; no automatic commits or live paid requests.
- Each subsystem must add behavior tests before production implementation and record actual verification below.

## Delivered implementation and review

- Durable correction and generated-output checkpoints; stable child-task identities prevent silently repeated paid requests during local recovery.
- Versioned scoped run/memory/evidence stores, budget reservations, one-shot unknown-result approvals, deterministic correction lineage, manual acceptance and inspected export receipts.
- Production registry has 17 tools, explicit native/structured model modes, bounded source-linked context, optional search, local English/Chinese OCR packs, and project canvas controls. Context input/window/output reservations are configurable; token counts use a conservative byte estimate when the model tokenizer is unavailable.
- Mask drawing reuses the image mask editor and imports a local PNG; export supports PNG/JPEG/WebP/PDF and a single raster layer in PSD. Export paths are returned from the directory-granted main-process operation.
- Review fixed stop-during-planning, crash during nested budget approval, acceptance while another approval is pending, and conflicting controls on an older run. Five regression cases were observed failing before these fixes and passing afterward.
- Runtime remote capability helpers require actual protocol callbacks. The current OpenAI-compatible transport does not implement remote query/cancel/idempotency, so no support is claimed.

## Verification outcome (2026-12-04)

- Latest complete unit/integration run: 252 files, 1570 passed, 6 failed, 3 skipped. Failures are the previously observed radius/layout contracts (5) and provider inpaint capability assertion (1); update tooling passes when loopback access is available.
- TypeScript, full ESLint, V1 contract scan, documentation links, build and whitespace checks passed. macOS arm64 packaging passed after network-enabled retry.
- Source Electron: 3/3 passed (Agent/OCR/export/reload, existing drawing, cancellation). Latest packaged Electron: 3/3 passed (Agent/OCR/export/reload and source/packaged storage probes).
- Full browser E2E: 55 passed / 44 failed across 99 cases. Obsolete selectors and layout assertions are present; the complete failure set remains unresolved and is recorded in the verification document.
- No paid model request, live Tavily evaluation, commit, push or release publication was performed. The 60-run quality report correctly remains pending at 0/60.

See [usage and detailed verification](../../verification/2026-12-04-design-agent-upgrade.md).
