# Agent request tracing

The desktop main process appends metadata-only diagnostics under the Electron user data `logs` directory. On the default macOS development profile this is `~/Library/Application Support/designhub/logs`.

- `agent-events.jsonl`: client send attempts and local rejection reasons; IPC receipt, queue, rejection, dispatch and acceptance; durable message acceptance; planner attempts; tool attempts and child-task links; persisted run state changes and persistence failures; explicit control operations.
- `provider-requests.jsonl`: JSON, form and streamed requests, including request start, response headers received and terminal outcome. Stream success is recorded only after consuming the stream. Network errors, HTTP errors, malformed stream data, deadlines and consumer cancellation receive terminal records.

Restart the desktop main process and preload after applying the change. Historical failures cannot be reconstructed from the old incomplete logs. The trace does not change whether cached model connection status permits submission. Connection tests are tagged `purpose: connection-test`; business Agent calls are tagged `purpose: agent`.

## Correlation

The project composer creates a `traceId` for each send attempt and uses it as the accepted task message ID. The same value appears as `messageId` on planning and tool events. `runId`, `libraryId` and `projectId` locate the conversation. `callId` separates planner/tool attempts; `stepId` and `taskIds` link image child tasks. Every network attempt gets a fresh `requestId`, also sent in `x-client-request-id`. Provider response identifiers and selected correlation headers (`x-request-id`, `cf-ray`, etc.) connect the local attempt to gateway records.

Older callers without a supplied trace still work: IPC acceptance records map their IPC trace to the runtime-generated message ID. Async context is captured when a provider request starts, so cancelling an old stream from a new message cannot relabel its events.

For example, after locating the message or run ID:

```sh
rg -F 'message-<id>' "$HOME/Library/Application Support/designhub/logs/agent-events.jsonl" "$HOME/Library/Application Support/designhub/logs/provider-requests.jsonl"
```

Interpretation:

1. `client.send.rejected`: the renderer did not submit; `reason` distinguishes read-only scope, unavailable API, unloaded history, duplicate sending, empty message or changed project scope.
2. `ipc.message.rejected` / `ipc.message.failed`: the main process declined or failed admission. These records contain the rejection reason or a sanitized error category.
3. `planner.started` without a Provider `started`: planning is preparing context, resolving credentials/configuration, or failed before the HTTP boundary. Follow `planner.failed` / `run.failed` / `persistence.failed`.
4. Provider `started` without `response_received`: waiting for the transport or response headers. `response_received` without a terminal outcome means body consumption is pending or the process ended before recording a result.
5. A terminal Provider error includes its request ID, status, retry-after and safe provider code when available. The task's `planner.failed`/`tool.failed` retains that request ID. Free-form error messages are intentionally excluded.
6. `tool.waiting-input`, `tool.blocked` or `run.state` with `waiting-approval`: the model call may have succeeded but local execution needs input, accepted dependencies or approval. Tool execution records expose no tool parameters or text.
7. `run.state` records the durable outcome. `ipc.message.accepted` / `client.send.accepted` mean acceptance of the message, not completion of the model work.

Lifecycle log writes are serialized. Diagnostic sink failures are isolated from task execution. The writer explicitly allows only identifiers, enums, counts, durations, child-task IDs and structured error metadata; it drops unexpected payload fields. No user messages, system prompts, model response bodies, tool arguments, image bytes or credentials are added to these diagnostics.

## Verification

Final checks on 2026-12-08:

- 12 focused test files, 286 tests passed (provider adapter/protocol/connection, Agent runtime, conversation hook, project canvas, IPC, design service, resolver, diagnostic writer and full tracing integration).
- TypeScript `tsc --noEmit` passed.
- ESLint passed for all files changed by the tracing work.
- Main process, preload and renderer production builds passed in `/tmp/designhub-tracing-build`, leaving the active development build untouched. The renderer reports its existing large-chunk advisory.
- `git diff --check` passed.


Regression coverage exercises HTTP 524 followed by successful guidance, one identity through IPC/runtime/provider/file output, concurrent provider calls, cancellation initiated from another message, malformed streams, consumer return, request-body read cancellation, JSON/form request boundaries, diagnostic sink failures and field filtering. Existing task, provider and project-canvas regressions are run alongside the new tests.

An expanded provider-suite run also reproduced an unrelated existing failure at `src/features/providers/config.test.ts:130`: its `inpaint` capability assertion expects `TOOL_UNSUPPORTED` while the current implementation accepts it. Both that source and test were unchanged by this work.
