# Streaming process and compact image checks

Both intent planning and selected-image visual planning now use the configured conversation stream when the adapter exposes it. The planner is asked to emit a short public summary first. As JSON arrives, only the top-level summary string is incrementally decoded, including incomplete strings and split escapes; other JSON fields and private reasoning are never displayed. The same process event is updated in place and persisted with throttling. Full JSON is still validated before any image execution. Non-stream adapters retain their existing completion path. An interrupted stream fails the task rather than resubmitting a second request or executing a partial plan.

Active tasks receive a task-only refresh every 200 ms after the previous request completes; regular canvas/assets refresh remains at 1200 ms. Newer task timestamps are protected against late older snapshots, while deleted tasks are removed so the composer can become available again. Live polling ends when no agent is active or the project unmounts. Auto-scroll observes changes inside a process event, not just new events.

The process heading and current step show a subtle CSS spinner. Completion/cancellation removes the loading indicator; reduced-motion users receive a static indicator. Model summary text grows from the actual stream instead of simulated typing. First visible text still depends on when the provider begins sending the summary; upstream buffering cannot be removed by the client.

Verbose review blocks have been removed from the conversation body. Each generated thumbnail has its own compact Checked / Needs attention / Unverified control underneath. Click or keyboard activation expands only that image's review summary and issues. Image buttons retain their canvas focus behavior and selected state. Historic long review events are shortened in the process presentation; new review events store concise per-image outcomes while the detailed record remains on the output slot.

## Validation

- 367 relevant unit/integration tests passed across 36 suites; three existing tests skipped.
- Seven browser tests passed, including incremental summary replacement, loading animation, reduced motion, compact thumbnail statuses, keyboard expansion, image/canvas selection and existing composer/clarification flows.
- One Electron test passed against a temporary library and local delayed SSE provider. It withheld the remainder of the first plan, verified the public summary and spinner while there were zero outputs, then resumed generation. Continued through three independent outputs, selected-image visual streaming/editing, fresh unrelated generation, compact review state and reload.
- Tests cover incomplete JSON, nested/quoted keys, split unicode/quote escapes, bounded summary text, cancellation with a late stream tail, interrupted stream failure, snapshot races and deleted active tasks.
- TypeScript, ESLint, production build and git diff whitespace check passed. Existing bundle size advisory remains.
- Screenshots inspected: /tmp/designhub-process-stream.png, /tmp/designhub-process-compact-reviews.png and /tmp/designhub-native-streaming.png.
- All provider calls in verification used local fixtures. No paid generation requests were sent.
