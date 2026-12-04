# Agent task cancellation

The cancellation chain now covers task registration during preparation, the renderer Stop action, scoped IPC, task cancellation requests, execution abort, generated-image downloads, persistence boundaries and terminal-state recovery.

Tasks are registered before loading source images, conversation references or drawing context. Watermark detection has its own persisted task and caller-supplied request ID. Clicking Stop during detection invalidates the automatic-removal continuation immediately, including the window before cancellation IPC returns.

The task remains queued/running with `cancelRequested: true` while execution is stopping. The task list and conversation timeline show “正在停止” and disable another Stop action. Execution acknowledges cancellation after cleanup. Network/read waits can be released even if a dependency ignores its signal; late responses cannot start persistence or publish designs. Streaming iterators are closed when the wait is aborted. Signals reach generated-image fetches and response-body reads, including image-tool provider downloads and PSD layer downloads.

Asset and attachment writes already in progress are allowed to finish before acknowledging cancellation. Cancellation checks prevent subsequent context loading or project publication. Completed drawing slots are retained when the remaining slots are cancelled; those remaining slots can be retried. PSD analysis can stop without waiting for a non-cooperative provider, and its encoder worker retains explicit termination support.

## Verification

- 304 tests passed across 20 files, covering cancellation, drawing, conversations, image editing, task recovery/runtime, downloads, factory normalization, PSD service/worker, image-tool scheduler/worker, IPC, task UI and drawing integration.
- A real Electron test with a local HTTP provider passed. It holds a planning stream open, stops it through the UI and verifies the server connection closes before any image request. It then holds an image response body open, stops it through the UI and verifies the download connection closes, both tasks are cancelled, no design is published, Stop buttons and progress spinners disappear, and cancellation persists across renderer reload.
- TypeScript, focused ESLint, production build and `git diff --check` passed. The build retains the existing large-chunk advisory.
- Native test: `tests/native/task-cancellation.spec.ts`. Screenshot: `/tmp/designhub-native-task-cancellation.png`.

## Scope and limits

Cancellation stops local waiting and subsequent task steps. The current provider integration has no remote cancellation endpoint; aborting a request does not guarantee that already-started provider computation or billing stops. This distinction is also stated in the task page.

An already committed result is retained. An in-flight atomic file operation cannot be rolled back by this chain. A native PSD save dialog remains owned by the operating system until it returns; cancellation is checked before any later provider request or file publication.
