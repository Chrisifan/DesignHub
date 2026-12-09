# Incremental Agent Tool Execution

## Problem

DesignHub asks the planner to return one structured JSON envelope containing an entire executable workflow. The provider adapter must parse that envelope, and `design-agent-service` then validates every nested step before `run-runtime` can persist or execute any of them. A malformed outer response, one invalid nested step, or a provider that returns ordinary text instead of the envelope can reject the whole planning turn. The current retry path changes the prompt but still relies on the same provider behavior, so it can repeat the same failure.

The recent request logs show this failure directly: the provider returned ordinary progress text and `finish_reason: stop`; the structured adapter expected a `{text, toolCalls}` JSON envelope and rejected it. A later fallback request returned HTTP 200 but its body did not pass local plan validation. No image action ran for that request.

## Goals

- Let the model choose one concrete DesignHub operation at a time using native tool calls.
- Validate and persist the chosen operation before execution.
- Execute through the existing `AgentRunTool` runtime so budgets, approvals, paid-task recovery, cancellation, and artifact persistence retain one owner.
- Feed completed and failed operation results into the next planning request so the model can adapt.
- Keep the user-visible plan and progress while removing the requirement to construct a complete workflow JSON before the first action.
- Preserve an explicit structured compatibility mode for providers that cannot return native tool calls.

## Non-goals

- Replace the persisted `AgentRun` or `AgentStep` record formats.
- Change image-generation task ownership, request idempotency, or paid-result recovery.
- Retry network failures or unknown paid operations automatically.
- Treat a user-facing plan as authorization for paid work; existing budget and approval policy remains authoritative.

## Design

### 1. Native mode exposes actual operation tools

In native mode, the planner request will include the registered DesignHub tools as individual function definitions. Each definition will use the same allowed tool name and parameter contract that the local executor validates. `propose_steps` will no longer wrap `discuss`, `read-project`, and media operations as nested strings in an array.

Each planner response may dispatch at most one operation. The runtime accepts one tool call, converts it into one `AgentStepInput`, assigns the current message ID and a generated step ID when needed, validates it, persists it, then executes it through the existing step machinery. Multiple calls in one provider response are rejected before any are dispatched; the next model turn can request another action after seeing the prior result.

The planner can end the current request with an ordinary assistant response or an explicit completion signal. An empty or missing tool call is not treated as success until the response is parsed as a valid final reply. The service records that reply as a `discuss` step so existing completion display and recovery semantics remain consistent.

### 2. The runtime remains the execution authority

`run-runtime` continues to own durable step state transitions, dependency checks, budgets, approvals, paid/unknown recovery, tool execution, and artifact persistence. The planner interface changes from returning an arbitrary array of steps to returning one discriminated action: one validated tool invocation, a user-facing response, or completion. The runtime persists one invocation, executes it, and returns to planning after the operation finishes.

An operation that needs another decision after completion naturally causes a new planning call. The next call receives the current request's prior steps, their states and bounded summaries, saved artifacts, acceptance checks, and remaining budget. Existing requests that already contain multiple persisted steps continue through the current scheduler; only new model-produced plans become incremental.

### 3. Invalid calls become model feedback

Each registered tool definition includes a JSON schema alongside its local validator. Native tool calling receives these schemas, and local validation remains mandatory. When the returned tool name or arguments fail local validation, the runtime records the bounded validation reason in the failed step summary and asks the model for a correction in the next planning call. The next prompt includes that result as explicit planner feedback. It does not start the operation or reserve paid work before validation passes.

Provider transport failures, stream protocol failures, timeouts, cancellations, and ambiguous paid results remain distinct errors and do not trigger planner correction. Any correction loop is bounded per request and consumes the existing reasoning-call budget.

### 4. Structured compatibility mode stays incremental

Structured mode will use a one-action response envelope rather than the current whole-plan `toolCalls` array. The envelope represents exactly one tool name and its params, or one final response. The adapter validates the envelope, and the runtime then performs the same local validation and execution path as native mode. A malformed response gets one bounded correction request with the validation category; a repeated failure pauses with a precise error.

This preserves providers that lack native function-call support while ensuring structured mode cannot install a batch of unvalidated future operations.

### 5. Plan display and observability

The existing process timeline will derive its pending and completed entries from persisted `AgentStep` records. `discuss` progress remains streamed to the current run. Diagnostics will include planner call IDs, request IDs, selected protocol, tool name, validation outcome, and bounded safe error codes; prompts, credentials, image bytes, and raw provider bodies remain excluded.

## Components and expected files

- `src/features/agent/run-runtime.ts`: planner action type, one-action persistence/dispatch, bounded validation feedback, and continuation semantics.
- `src/features/agent/run-model.ts`: keep validation feedback in the existing bounded step summary and error code fields, avoiding a run-record schema migration.
- `src/desktop/services/design-agent-service.ts`: native tool definitions, one-call planner request, action normalization, final-response handling, and structured compatibility adapter.
- `src/features/providers/adapter.ts`: preserve native tool-call IDs and argument deltas; expose only the minimum protocol metadata needed by the planner.
- `src/features/agent/plan-text-stream.ts`: preview one tool's progress/reply data rather than extracting the first item from a batch plan.
- `src/features/agent/run-runtime.test.ts`, `src/desktop/services/design-agent-service.test.ts`, and `src/features/providers/adapter.test.ts`: incremental call sequencing, schema rejection and feedback, completion, and both protocol modes.
- `src/platform/agent-contracts.ts`, `src/desktop/storage/agent-settings.ts`, and settings UI/tests: default new installs to native mode while preserving an explicitly selected structured mode.

## Compatibility and migration

Persisted runs remain readable. Their existing steps execute as before, and new guidance still invalidates only pending work using current `applyGuidance` rules. No migration is needed for run records.

The existing `toolMode` setting remains valid. New installations use native mode, matching the operation-first workflow. A saved structured setting continues to use the incremental one-action envelope, so it no longer returns to batch-plan behavior.

## Risks and safeguards

- Some OpenAI-compatible gateways may ignore or partially implement native function calls. Keep structured mode available and verify the configured provider against both paths.
- Native calls can contain several tool calls even when the prompt asks for one. Reject the whole response before dispatch to avoid partial side effects.
- Planning after every operation increases reasoning-call usage. Charge each planning request against the existing reasoning budget and stop cleanly at the limit.
- A provider may claim a final response before useful work is done. Require a meaningful `discuss` completion response or a completed current request; do not infer completion from missing tool calls alone.
- Invalid paid-operation arguments must be rejected before reservation or dispatch so corrections cannot duplicate charges.
- Mid-run app shutdown must leave the persisted current step recoverable under existing `running`/`unknown` rules.

## Acceptance criteria

1. A plan requiring read, image generation, inspection, and reply is requested and executed as successive individual tool calls, with each result visible to the next planner turn.
2. Invalid tool arguments are surfaced to the model with a bounded validation error, corrected at most within the request budget, and are never executed before validation.
3. A valid final response ends the run without inventing an empty step or spinning.
4. A malformed provider response remains distinguishable from a local tool-argument validation failure.
5. Structured compatibility mode follows the same one-operation-at-a-time scheduler.
6. Existing persisted multi-step runs, budget approvals, cancellation, unknown paid-result protection, artifacts, and accepted user guidance retain their behavior.
7. Relevant tests, typecheck, lint, and build pass.
