# AI Watermark Detection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add AI watermark detection to the canvas tool, preview and confirm a candidate region, then reuse the existing watermark-removal mask and image-edit flow.

**Architecture:** Add a validated vision-analysis operation in the existing agent service and trusted desktop IPC. The canvas calls it for the current project source image and selected provider; normalized candidate regions remain UI state until one is confirmed and sent through the existing removal workflow.

**Tech Stack:** React, TypeScript, Vitest, existing OpenAI-compatible vision adapter, Electron IPC.

**Spec:** `docs/superpowers/specs/2026-10-23-ai-watermark-detection-design.md`

## Global Constraints

- Never edit or clean up unrelated pre-existing workspace changes.
- Keep provider credentials in the main process and load image bytes from the trusted project library.
- AI recognition must not itself submit an image-edit task; explicit region confirmation remains required.
- Preserve the existing `rightsConfirmed` guard for watermark removal.

---

### Task 1: Watermark detection response parsing

**Files:** `src/features/image-tools/watermark-detection.ts`, `src/features/image-tools/watermark-detection.test.ts`

- [ ] Add a parser for bounded JSON watermark candidate regions expressed as normalized coordinates.
- [ ] Test valid candidates, empty results, malformed payloads, non-finite/out-of-range values, invalid sizes, and candidate-count limits.
- [ ] Run the focused parser test and confirm it fails before implementation, then implement the parser and rerun it.

### Task 2: Trusted vision-analysis service and IPC

**Files:** `src/features/agent/task-service.ts`, its focused tests, `src/desktop/ipc/agent.ts`, `src/desktop/ipc/register-agent.ts`, `src/platform/contracts.ts`, bridge/preload files, and corresponding tests.

- [ ] Add a project-bound detection input using `libraryId`, `projectId`, `sourceAssetId`, `connectionId`, and optional model.
- [ ] Validate the IPC payload and trusted workspace/project binding; load the source image through existing project asset access.
- [ ] Call the selected provider adapter's `analyzeVision` with a constrained JSON prompt and parse via Task 1.
- [ ] Add focused failing tests for malformed input, missing image/configuration, valid result, empty result, and invalid model output; implement until green.

### Task 3: Inspector detection preview and candidate selection

**Files:** `src/features/image-tools/ToolInspector.tsx`, `src/features/image-tools/ToolInspector.test.tsx`, `src/app/studio/ProjectCanvas.tsx`, `src/app/studio/ProjectCanvasStage.tsx`, related CSS and tests.

- [x] Open detection automatically for `remove-watermark`, with busy, no-result, and error states.
- [x] Load and show the source image, overlay a busy recognition mask, and render selectable numbered candidate regions directly over the image.
- [x] Convert normalized candidates to source-image pixel regions and preview selectable candidates on the image.
- [x] Automatically submit all detected regions in one combined mask; keep manual adjustment collapsed behind an explicit button.
- [ ] On selection, populate the existing region editor so the user can adjust it; do not apply or run automatically.
- [x] Cover pending, no-result, candidate selection, and manual fallback with focused tests.

### Task 4: Wire source/provider and verify end-to-end contracts

**Files:** `src/app/studio/Studio.tsx`, `src/app/Studio.test.tsx`, IPC and agent tests as required.

- [ ] Wire the currently selected project source asset and image provider connection into the detection request.
- [ ] Keep confirmed candidate use on the existing mask import and `submitImageEdit` path.
- [ ] Verify rights confirmation is still required and that detection alone never submits edits.
- [ ] Run focused tests, then `pnpm typecheck`, `pnpm lint`, and `git diff --check`.
