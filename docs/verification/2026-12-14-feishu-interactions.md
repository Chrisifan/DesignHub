# Feishu task interactions — 2026-12-14

Feishu owner task replies now invoke the same `AgentRunRuntime` methods used by `register-design-agent.ts`: `approve(runId, approvalId, true/false)`, `provideInput(runId, stepId, paramsPatch)`, `acceptStep(runId, stepId)`, `sendMessage`, `stop`, and `resume`. Transport commands are parsed deterministically before model-based project routing.

## Commands and delivery

Pending approvals, structured step input, clarification, and manual image acceptance receive project-labeled messages with durable `fi-…` tokens. Commands are `确认 [target]`, `拒绝 [target]`, `输入 [target] {"parameter":"value"}`, `验收 [target]`, and `补充 token 回答`. Approval/acceptance/input targets can be a prompt token, project name/ID, or run ID; multiple matching requests require a specific prompt. Replying to a current prompt selects that exact interaction. Plain or project/run-named confirmation requires a uniquely identifiable pending approval whose notification has completed delivery. Undelivered pending approvals still count when checking ambiguity; a valid explicit prompt token or reply identifies its exact request without relying on inferred delivery.

Ordinary clarification replies are sent directly to the selected run only for an explicit prompt reply/token or an unambiguous existing task/thread association with a delivered prompt. Unlinked free text passes through semantic project routing, so independent briefs can create new projects and natural follow-ups can continue existing ones. Structured step input never infers a parameter patch from natural language: the JSON object passes the runtime's normal parameter/tool validation. Definite invalid parameter errors provide an actionable correction message and fresh prompt; uncertain errors are never automatically retried.

Existing progress/stop/resume commands remain available, including replies to interaction prompts. Resume uses the normal runtime recovery path: an unknown-result step still requests explicit retry approval before execution. Its prompt warns that another charge may occur.

## Durable scope and authorization

Only the existing bound owner in a direct user chat can act. Forwarded/quoted/reference text never supplies command authority. Each saved interaction records the app and owner, current binding's chat/library/project/run, target approval/step, a SHA-256 snapshot fingerprint, optional outgoing message ID, and pending/consumed state. Approval requests additionally have to match the runtime's revision/tool/params fingerprint and waiting-approval state. Explicit stale tokens/replies cannot fall back to another current request. Conflicting project threads are rejected.

Prompt records are persisted before delivery. Interaction consumption and inbound receipts are persisted before the runtime action. Reopening the bridge preserves reply links and prevents repeated/uncertain actions even if a later event uses a different inbound ID. Receipt and interaction limits fail closed; historical interaction records are retained rather than recycled into another request.

## Verification

Tests were added before implementation, observed failing, then made green. Coverage includes owner rejection, forwarded/quoted confirmation, approve/reject, ambiguity including undelivered approvals, restart, stale/replayed tokens/messages, changed fingerprints, cross-chat/library/owner/project-thread scope, ordinary clarification, JSON input forwarding and backend validation recovery, manual acceptance, controls on prompt replies, and two production-runtime integrations using local simulated tools. Existing 12-image forwarded records, raw-reference guards, project routing, and metadata diagnostics remain covered unchanged.

Focused bridge/state result: **61 passed** before the final aggregate run. Focused ESLint passed for all five modified/new TypeScript implementation/test files. Final aggregate Feishu verification: **8 suites / 92 tests passed**. `git diff --check` also passed. In a separate broader run, adding the independently edited runtime suite exposed an unrelated 12,000-character sendMessage boundary assertion at `src/features/agent/run-runtime.test.ts:652`. A concurrent full typecheck exposed an unrelated readonly image array return mismatch at `src/desktop/services/design-agent-service.test.ts:60`; both were reported to the parent task owner rather than editing files outside this workstream.

No real Feishu messages, paid providers, real projects, or real app data were used. Native export-folder selection and creating local mask assets still require the desktop UI; their transport instructions say so. Unknown action outcomes require inspecting the desktop task rather than retrying automatically. A binding retains at most 512 interaction records, and the existing global receipt/storage limits still apply.

## Copy polish — 2026-12-15

Approval prompts now lead with replying directly to the message with “确认” or “拒绝”; long prompt tokens remain optional disambiguation. Common tool labels, approval reasons, and requested image/search/reasoning limits are described in Chinese. The unknown paid-result retry warning remains explicit. Parameter-patch prompts retain JSON input, while mask preparation and native folder selection instructions appear only on relevant steps. Known clarification reasons become short human questions, with a generic fallback. Backend selection, dispatch, fingerprints, scopes, and receipts are unchanged.

Four narrow copy regressions passed before the final aggregate run: reply-first approvals and localized budgets, rights/retry warnings, relevant native input instructions, and clarification questions/fallbacks. Final Feishu verification for this polish: **9 suites / 99 tests passed**.

## Final interaction edge cases — 2026-12-15

A durable prompt record alone no longer authorizes inferred responses. Unqualified/project/run-named confirmations require a saved outgoing message ID or completed interaction sent key. Valid explicit tokens and prompt replies still identify an exact current request, preserving crash recovery without approving unseen requests by inference. All actual pending approvals, including undelivered siblings, count for unqualified and named-target ambiguity.

Unlinked ordinary messages no longer bypass the semantic project classifier merely because another task awaits input or clarification. Only an explicit prompt response or an unambiguous existing task/thread association can consume an ordinary clarification directly; inferred thread answers also require completed notification delivery. Existing scope, fingerprint, and replay checks remain in force.

Ten focused regressions cover stalled normal/unknown-result approval notifications, failed delivery and exact-token recovery, sent-key-only completion after restart, undelivered sibling ambiguity within a named project, independent briefs while another project awaits clarification or structured input, semantic natural follow-ups, and associated/undelivered thread answers. The initial stalled-delivery and independent-brief cases were observed failing before the fixes. Final verification: **9 Feishu suites / 109 tests passed**, full typecheck passed, focused ESLint passed, and owned-file diff whitespace checks passed.
