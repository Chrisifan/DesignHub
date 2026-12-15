# Feishu conversation context and project routing

Incoming Feishu private messages now retain their normalized content type, parent message ID, root ID and thread ID. The channel SDK already expands merged-forward messages; the app preserves that text and its image resources. After local owner authorization, a quoted message is fetched using the SDK's `fetchRawMessage` surface and public `normalize` function. Version 0.7.1's `fetchMessage` fabricates an empty chat ID, so using it directly discarded valid quotations. The app requires the requested parent message and its API-returned chat ID, then normalizes the raw records without dropping that identity. The returned chat and message IDs must match the original reference. Missing identity never falls back to the incoming chat ID.

Quoted and forwarded bodies are passed as untrusted reference data, separate from the current request. Commands appearing inside records never create or stop projects. Empty or fetch-failed forwarded placeholders trigger one bounded refetch. If a forward or an unknown quoted record still cannot be read, the bridge asks the user to resend or paste the requirements before routing or dispatching a task. It never uses the active project's old requirements as a substitute. Replies already associated with a known task can continue its history with an explicit unavailable-reference warning. Oversized direct records prompt the user to split them instead of silently dropping the message.

Metadata diagnostics now cover receipt, reference loading/unavailability, semantic routing and runtime dispatch, joined by a hashed trace ID. Unavailable-reference reason codes distinguish fetch failures, missing records, mismatched chat/message IDs, invalid records and empty content. Dispatch records identify the target project and existing run where available. Logs contain no forwarded body, image keys, credentials or raw API errors. Earlier logs only recorded provider/agent activity, so a successful conversation-model call alone cannot prove the forwarded body was present or explain its routing result.

## Follow-up: twelve-image records

The 21:20 and 21:21 Beijing-time attempts logged `REFERENCE_INVALID`. A read-only inspection of the referenced record through the official Feishu API found 16 message items, 1,878 characters of normalized text and 12 valid image resources, with matching message/chat identity. The bridge still rejected records with more than eight attachments. Direct forwards were silently dropped by the initial guard; replies were reported as unreadable. Both paths now accept up to 50 attachments and explicitly ask for smaller segments above that limit. Invalid shape, text length and resource-count failures have distinct diagnostic reasons.

Reading every actual reference also exposed a second blocker: one JPEG was 24,757,903 bytes at 3759 by 5675 pixels, above the former 20 MiB inbound limit. The shared reference-image preparation function now accepts up to 50 MiB, retains the existing 64-million-pixel guard, validates the image format, applies orientation and preserves resolution. Invalid/oversized images produce a specific reply before design submission; dispatch failures record a sanitized diagnostic error code.

The same real record was then checked using the production bridge and image preparation code with isolated in-memory project/runtime substitutes. All 12 images returned HTTP 200, decoded and normalized successfully. The complete reference body and all 12 asset IDs reached the stub submission for a separate project. This check made no model requests, sent no Feishu messages and changed no real project. Semantic model routing and actual image generation were not part of this isolated check.

## Routing

Explicit project commands and known reply/thread links take precedence over semantic routing. Unqualified requests with existing project bindings use the configured conversation model to choose a new project, continue an existing one, or ask for clarification. The router receives only the current message, bounded reference text, and names/statuses/recent user messages for projects associated with that Feishu chat and current library. Its output is JSON; it cannot run design tools, invent project IDs, or append to an unrelated project. A timeout or invalid decision asks for an explicit target rather than defaulting to the last project.

New projects receive distinct descriptive names. Acknowledgements and results include the project name. Input message IDs, outbound response IDs, and thread links are retained in optional bounded fields on existing version-1 bindings. These associations survive restart; old bindings remain valid. They do not store raw SDK events or credentials.

Supported commands:

- `新建项目 项目名` (or `/new Project name`), optionally followed by a newline and a design brief.
- Reply directly to a task acknowledgement/result to continue its project.
- `项目 项目名` (or `/task Project name`), followed by a newline and the new instruction.
- `切换项目 项目名`, `项目列表`, and `任务列表`.
- `进度 项目名`, `停止 项目名`, `继续 项目名`; project IDs also work. When several tasks exist, an unqualified control requires a target or a reply association.

## Concurrency and persistence

The SDK's whole-chat queue is disabled. The app serializes message routing and durable receipt reservation, then dispatches imports and runtime submissions through queues keyed by library/project. Different projects are independent. Messages for the same project remain ordered. The existing agent runtime still allows one active run per project and the provider image queue retains its concurrency limit of two. Project creation and imported references retain desktop refresh notifications.

Outgoing deliveries have independent project queues, so a stalled result upload for one project cannot block another project's results or incoming work. Duplicate events retain durable receipt fencing; reconnect/library changes revalidate ownership before dispatch and state updates. Unknown results are not automatically regenerated.

## Validation

Local regression tests cover independent routing, ambiguous targets, reply routing after restart, SDK metadata preservation, quoted/forwarded records, raw API normalization with the real SDK normalizer, missing conversation identity, empty/fetch-failed forwards, refetch recovery, unavailable quotes with an existing active project, metadata diagnostics, command isolation, cross-chat rejection, owner validation, concurrent imports/results, ordered same-project follow-ups, named controls, deduplication, old-state compatibility, and routing failures. Tests use SDK/provider stubs and do not send real Feishu messages or paid model requests. Run typecheck, lint and the production build after the focused suites.

Additional regressions reproduce a 16-item forward with 12 images through the real SDK normalizer for both direct and quoted delivery, explicit rejection above 50 attachments, a valid 24 MiB PNG imported without resizing, the 50 MiB image-byte guard, invalid/empty image data and a sanitized import-failure response before model submission. The attachment and large-image tests were observed failing before their respective fixes.
