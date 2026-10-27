# Task Repair Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a top-right task repair tool that detects abnormal task states that block later submissions and lets users correct those states or delete abnormal task records.

**Architecture:** Keep anomaly classification pure in the task feature. Route inspect/repair requests through trusted desktop IPC to the main-process TaskRuntime/TaskRecovery, and present the results in a localized Studio dialog opened from StudioUserMenu. Correct invalid or inconsistent local task states or delete selected abnormal task records. Never retry failed tasks or resubmit model requests.

**Tech Stack:** TypeScript, React, Electron IPC, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-10-27-task-repair-tool-design.md`

## Global Constraints

- Stale threshold is 15 minutes; detection accepts `now` and threshold inputs.
- Use `updatedAt`, falling back to `createdAt`.
- Only current abnormal findings can be repaired or deleted; re-check eligibility at repair time.
- Mark stale tasks `unknown` with `RESULT_UNKNOWN_AFTER_TIMEOUT` and persist through TaskRuntime.
- Exclude ordinary failed tasks. Permit recovered startup-interrupted records to be explicitly confirmed unknown or deleted.
- Permit confirmed deletion of selected abnormal task records; abort local execution and ignore late results.
- Never automatically cancel or retry a remote request.
- Do not expose request text, provider messages, paths, or secrets in findings.
- Validate trusted renderer and active library ID in desktop IPC.

---

### Task 1: Detect task health findings

**Files:**
- Create: `src/features/tasks/health.ts`
- Test: `src/features/tasks/health.test.ts`

**Interfaces:**
- Produces `inspectTaskHealth(tasks, { now, staleAfterMs })`, returning findings with task ID, state, finding kind, safe error code, and repair eligibility.

- [x] Write tests for queued/running records older than the threshold, exact threshold boundary, `updatedAt` fallback to `createdAt`, terminal records, and failed records with error codes.
- [x] Run `pnpm exec vitest run --config vitest.config.ts src/features/tasks/health.test.ts` and confirm failures are caused by the missing classifier.
- [x] Implement the pure classifier with a 15-minute default and safe fields only.
- [x] Re-run the focused test and confirm it passes.

### Task 2: Add conditional stale-task repair to runtime and recovery

**Files:**
- Modify: `src/features/tasks/runtime.ts`
- Modify: `src/features/agent/task-recovery.ts`
- Test: `src/features/tasks/runtime.test.ts`
- Test: `src/features/agent/task-recovery.test.ts`

**Interfaces:**
- Add a conditional `markStaleUnknown(taskId, { now, staleAfterMs })` runtime operation that re-checks current state and age before mutation.
- Add a recovery facade method that repairs a set of eligible task IDs, flushes persistence, and returns changed records.

- [x] Write runtime tests proving eligible queued/running tasks become unknown, recent or terminal tasks are unchanged, and generation slots are settled safely.
- [x] Run the focused runtime tests and confirm the new operation is absent.
- [x] Implement runtime re-check and safe state transition with `RESULT_UNKNOWN_AFTER_TIMEOUT`.
- [x] Write a recovery test proving changed records are flushed and `executeRetry` is never called.
- [x] Run the focused tests, then run the existing runtime and recovery suites.

### Task 3: Expose trusted inspect and repair IPC

**Files:**
- Modify: `src/desktop/ipc/tasks.ts`
- Modify: `src/desktop/ipc/register-task-handlers.ts`
- Modify: `src/desktop/preload.ts`
- Modify: `src/desktop/main.ts`
- Modify: `src/platform/contracts.ts`
- Test: `src/desktop/ipc/tasks.test.ts`
- Test: `src/desktop/ipc/register-task-handlers.test.ts`

**Interfaces:**
- Add a `repairTasks(libraryId, taskIds?)` desktop API operation. Without IDs it inspects only; with IDs it re-checks and repairs those still eligible.
- Return safe findings and updated states; return `null` for untrusted or invalid requests.

- [x] Write IPC tests for untrusted sender, mismatched library, inspect-only behavior, eligible repair, and stale scan results that have become terminal.
- [x] Run the focused IPC tests and confirm the new channels are not registered.
- [x] Implement channels, handler validation, service wiring, and preload API using existing trusted task IPC patterns.
- [x] Run the focused IPC tests and related preload/registration suites.

### Task 4: Add menu entry and repair dialog

**Files:**
- Modify: `src/app/studio/StudioUserMenu.tsx`
- Modify: `src/app/studio/Studio.tsx`
- Modify: `src/app/studio/studio-home.css`
- Create: `src/app/studio/TaskRepairDialog.tsx`
- Create: `src/app/studio/TaskRepairDialog.test.tsx`
- Modify: `src/app/studio/StudioUserMenu.test.tsx`
- Modify: `src/app/locales/zh-CN.json`
- Modify: `src/app/locales/en.json`

**Interfaces:**
- `StudioUserMenu` accepts `onOpenTaskRepair` and invokes it from the localized check-and-repair menu item.
- `TaskRepairDialog` accepts locale, current library ID, close callback, and repair API, then renders inspect, findings, repair, empty, loading, and error states.

- [x] Write dialog tests for safe finding display, empty state, repair action, post-repair refresh, API error, and both locales.
- [x] Run dialog and menu tests and confirm the new entry/component behavior is missing.
- [x] Implement the menu action and localized dialog using existing modal and icon patterns.
- [x] Wire the dialog to the active writable library and desktop API in Studio.
- [x] Run focused renderer tests, then relevant Studio and menu tests.

### Task 5: Verify integration

**Files:**
- Review changed files from Tasks 1-4.

- [x] Run all focused task-health, runtime, recovery, IPC, menu, and dialog tests.
- [x] Run project typecheck and production build using the scripts defined in `package.json`.
- [x] Run `git diff --check` and review the final diff against the design spec.
- [x] Fix implementation failures and repeat the affected verification commands. The full unit suite still has 13 failures in unrelated legacy/UI/provider tests.

### Clarification Validation (2026-10-27)

- [x] Limit findings to abnormal states; provide explicit state correction and confirmed record deletion without retrying model requests.
- [x] Clear renderer blockers after deletion and ignore late execution callbacks.
- [x] Surface recently interrupted records on the first persisted scan without recovery writes.
- [x] Settle known terminal generation slots before applying timeout handling.
- [x] Pass 128 focused tests, typecheck, lint, production build, and diff whitespace checks.
- [x] Reproduce the same 13 full-suite failures on the preceding HEAD (`66bbf8d`) in a separate temporary snapshot.
- [x] Complete independent review of the two identified correctness fixes with no remaining material findings.
