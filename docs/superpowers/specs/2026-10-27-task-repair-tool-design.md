# Task Repair Tool Design

## Goal

Add a user-accessible task health check and repair tool to the top-right user menu so users can identify abnormal task states that block later submissions, correct those states, or delete the abnormal task records.

## User Flow

The user opens the top-right menu and selects **检查并修复** / **Check and repair**. A dialog scans task records for the active project library, presents actionable findings, and lets the user correct or delete selected abnormal tasks. The dialog reports a completed scan, an empty result, or a scan/repair error.

## Detection

- Treat `queued` or `running` tasks older than the stale threshold as suspected blockers. Use `updatedAt` when available and fall back to `createdAt`.
- Use a 15-minute threshold for the initial implementation and make the pure detection function accept `now` and threshold inputs for deterministic tests.
- Report an active task whose timestamps are invalid, a task with inconsistent generation-slot state, or an active task interrupted during startup recovery.
- Do not report ordinary failed tasks. This tool does not retry failed tasks.
- Do not infer or modify tasks from transient renderer notifications when no task record exists.
- Never include request text, provider messages, paths, or secrets in repair-tool findings.

## Repair Policy

- A stale or invalid active task can be marked `unknown` with an appropriate repair reason, persisted through the existing runtime, and thereby removed from active-task checks.
- Inconsistent generation-slot states can be settled based on their completed results, allowing a blocked generation batch to finish without resubmitting any model request.
- A recovered task can be confirmed `unknown` after startup recovery. Users can also delete a selected abnormal task record, which aborts local execution and leaves projects and generated assets intact.
- Repair never resubmits a model request. A remote request may still be processing when local execution is aborted or its record is removed.
- Ordinary failed tasks are not findings. Failed records are not retried or bulk modified by this tool.
- Re-scan after repair and show the resulting state.

## Architecture

- Keep stale-task detection as a pure feature-level function with focused unit tests.
- Expose a trusted desktop IPC action that receives the active library ID, validates the trusted renderer and library, and asks the main-process task service to inspect/repair eligible tasks.
- Keep task state changes inside `TaskRuntime`/`TaskRecovery`; the renderer must not write task records directly.
- Add the entry to `StudioUserMenu` and host the localized repair dialog at the Studio level, where the current writable library ID and task bridge are available.
- Preserve existing menu keyboard behavior and dialog accessibility conventions.

## Errors and Concurrency

- Missing library, invalid request, unavailable runtime, persistence failure, and task state changes during repair must fail closed and be visible in the dialog.
- Revalidate each finding against current task state when the repair action executes.
- A task that transitions to a terminal state between scan and repair is left unchanged.
- Ignore late execution results for removed task records.

## Validation

- Unit tests cover stale threshold boundaries, `updatedAt` fallback, active versus terminal state, invalid timestamps, inconsistent generation slots, startup recovery, and ordinary failed tasks being excluded.
- Runtime/recovery tests verify stale tasks become `unknown`, persistence is flushed, and no retry executor is invoked.
- IPC tests verify trust and active-library checks.
- Renderer tests cover menu entry, scan results, explicit repair action, localization, and empty/error states.
- Run the focused test suites, typecheck, and production build before completion.
