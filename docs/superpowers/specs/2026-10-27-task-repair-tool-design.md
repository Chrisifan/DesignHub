# Task Repair Tool Design

## Goal

Add a user-accessible task health check and repair tool to the top-right user menu so users can identify tasks that may be blocking later submissions and safely clear stale runtime state.

## User Flow

The user opens the top-right menu and selects **检查并修复** / **Check and repair**. A dialog scans task records for the active project library, presents actionable findings, and lets the user repair selected stale tasks. The dialog reports a completed scan, an empty result, or a scan/repair error.

## Detection

- Treat `queued` or `running` tasks older than the stale threshold as suspected blockers. Use `updatedAt` when available and fall back to `createdAt`.
- Use a 15-minute threshold for the initial implementation and make the pure detection function accept `now` and threshold inputs for deterministic tests.
- Include failed tasks with an error code as diagnostic findings so submission failures such as `TASK_SUBMISSION_FAILED` can be associated with task history when a record exists.
- Do not infer or modify tasks from transient renderer notifications when no task record exists.
- Never include request text, provider messages, paths, or secrets in repair-tool findings.

## Repair Policy

- A stale `queued` or `running` task can be marked `unknown` with `RESULT_UNKNOWN_AFTER_TIMEOUT`, persisted through the existing runtime, and thereby removed from active-task checks.
- This repair does not cancel a remote request or resubmit it. The remote operation may still have completed, so the result remains explicitly unknown.
- Retrying remains a separate, existing user-initiated action. The repair dialog must not automatically retry tasks.
- Failed task findings are informational and are not modified by bulk repair.
- Re-scan after repair and show the resulting state.

## Architecture

- Keep stale-task detection as a pure feature-level function with focused unit tests.
- Expose a trusted desktop IPC action that receives the active library ID, validates the trusted renderer and library, and asks the main-process task service to inspect/repair eligible tasks.
- Keep task state changes inside `TaskRuntime`/`TaskRecovery`; the renderer must not write task records directly.
- Add the entry to `StudioUserMenu` and host the localized repair dialog at the Studio level, where the current writable library ID and task bridge are available.
- Preserve existing menu keyboard behavior and dialog accessibility conventions.

## Errors and Concurrency

- Missing library, invalid request, unavailable runtime, persistence failure, and task state changes during repair must fail closed and be visible in the dialog.
- Repair only tasks that are still `queued` or `running` and still exceed the threshold at the time the repair action executes.
- A task that transitions to a terminal state between scan and repair is left unchanged.

## Validation

- Unit tests cover stale threshold boundaries, `updatedAt` fallback, active versus terminal state, and failed-task informational findings.
- Runtime/recovery tests verify stale tasks become `unknown`, persistence is flushed, and no retry executor is invoked.
- IPC tests verify trust and active-library checks.
- Renderer tests cover menu entry, scan results, explicit repair action, localization, and empty/error states.
- Run the focused test suites, typecheck, and production build before completion.
