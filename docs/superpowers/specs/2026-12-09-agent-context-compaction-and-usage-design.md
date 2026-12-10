# Agent Context Compaction and Usage

## Problem

The app builds a fresh planner prompt for each tool decision. It carries the cumulative `run.goal`, project context, current request state, and selected optional history into one request. Long conversations keep appending to `run.goal`; there is no durable summary that can replace older turns in the planner prompt. When required sections exceed the configured budget, planning stops with `CONTEXT_REQUIRED_TOO_LARGE`.

The app also has no user-visible measure of planner context use. Its local mixed-language token estimator is useful for preflight but is not the tokenizer for every model accepted by the OpenAI-compatible connection. The streaming adapter already requests usage when tool mode is active and parses provider usage, but the run runtime does not persist or show it.

## Goals

- Keep long conversations usable by compacting older messages into a durable, bounded summary before required context exceeds the planner budget.
- Preserve the complete original message and step history in storage; compaction changes only what is sent to later planner calls.
- Keep current requirements, explicit project memory, unresolved decisions, image references, completed outputs, and pending actions available after compaction.
- Show the most recent planner context use against the configured model window, distinguishing provider-reported usage from a local estimate.
- Show when compaction runs and its before/after token counts, following OhMyGame's usage indicator and compaction timeline pattern.
- Keep persisted AgentRun version 1 records readable without a migration.

## Non-goals

- Delete or rewrite the original conversation messages, steps, artifacts, or evidence.
- Claim exact preflight token counts for arbitrary OpenAI-compatible models.
- Add model-specific tokenizer dependencies for every possible provider model.
- Compact image bytes or change image attachment storage.
- Change image task ownership, paid operation recovery, or tool execution policy.

## Design

### 1. Separate durable history from planner context

Keep `AgentRun.messages`, `AgentRun.steps`, and `AgentRun.goal` as the durable source of truth. Add optional, validated context-compaction metadata to `AgentRun`:

- A bounded summary of older conversation turns.
- The last compacted message ID (or an equivalent stable coverage marker).
- The summary revision and creation time.
- The most recent context usage record and a bounded list of recent compaction records for UI display.

The planner context compiler will send the compacted summary, recent raw user messages, explicit project memory, current project context, current request state, and recent relevant step summaries. It will stop repeating the entire cumulative `run.goal` once a summary covers those messages. The newest user message remains verbatim and takes precedence. The raw history remains in storage and can be summarized again from source if policy or summary quality changes.

### 2. Trigger and run compaction safely

Before planning, compile the required prompt and estimate its input size. Start compaction when the estimated request approaches the configured input limit, or when the current uncompressed history would exceed it. Use a safety threshold below the hard limit so summary generation and provider framing have room.

The compaction input consists of messages after the prior coverage marker and before the recent-message window, plus bounded summaries of completed steps. Do not include image bytes. Represent image attachments by stable asset IDs and their known roles or prior observation summaries. Explicit project memory stays outside the summary and remains independently available.

The compaction prompt must preserve:

- Current user goals and explicit constraints, with later instructions overriding earlier conflicts.
- Confirmed decisions and preferences, including provenance where available.
- Which images were supplied and what each was used for.
- Completed operations and their artifact IDs, results, and acceptance status.
- Failed or unresolved work, pending user input, and safety/authorization boundaries.

Keep a bounded number of recent messages verbatim. Generate a replacement summary without mutating the stored source messages. Validate and bound the result before persisting it. Commit the new summary and coverage marker atomically. If compaction fails or returns unusable output, retain the previous summary and all source history, then apply the existing optional-context omission policy or return a clear context-limit error. Never replace a valid summary with an empty or malformed one.

The summary call is a model request and must be visible in diagnostics and context usage. It consumes the existing reasoning-call allowance. It does not execute DesignHub tools or reserve image-operation budget.

### 3. Report actual usage and label estimates honestly

For each planner response, retain provider-reported `prompt_tokens`, `completion_tokens`, and `total_tokens` when supplied by the adapter. Save the request ID, model ID, configured context-window size, timestamp, and whether the record is provider-reported or estimated. The run's current usage display reflects the latest completed planner request; the compaction timeline retains before/after usage for recent compactions.

Before a request completes, display a local token estimate for the compiled prompt. Reuse a model-specific tokenizer only when the selected model has a known compatible tokenizer. For unknown models, keep the conservative mixed-language estimate and mark it as estimated. After a successful response, replace the estimate with provider usage when available. If the gateway omits usage, keep the estimate marked as such.

The usage percentage uses the configured `modelContextTokens` as its denominator and separately respects `maxInputTokens` and `reservedOutputTokens` for preflight. The UI must not imply the configured window has been verified against the provider unless connection metadata confirms it.

If the provider rejects a request specifically for context length, compact the covered history and retry the planner request once within the remaining reasoning budget. Do not retry transport errors, cancellations, malformed tool output, or paid operations through this path.

### 4. Surface usage and compaction

Add a compact context meter to the conversation composer/status area, modeled on OhMyGame's context ring:

- Show used tokens and configured window, plus a percentage when both are known.
- Label usage as “actual” when reported by the provider and “estimated” otherwise.
- While preparing a request, show the estimate; update it when provider usage arrives.
- Keep the meter informative when the provider has not yet returned usage.

Add a context-compaction item to the Agent run timeline. It shows an in-progress state, then a completed state with the old and new context sizes and the bounded summary. A failed compaction displays a concise error and leaves prior history and summary intact.

### 5. Diagnostics and privacy

Record safe metadata only: model identifier, request ID, usage counts, configured context window, estimate/actual source, compaction status, and before/after counts. Do not log prompts, summaries, credentials, image bytes, or provider response bodies. The UI may display the compacted summary because it is user-visible run context, but diagnostics must not copy it.

## OhMyGame reference

OhMyGame's native runtimes report token use and context-window capacity through a shared usage interface. Its UI shows a context ring and token counts. Runtime compaction is surfaced as a timeline item with status, summary, and before/after counts. DesignHub will adopt those reporting and presentation patterns while keeping its OpenAI-compatible request and AgentRun persistence model.

## Compatibility

- Older AgentRun version 1 records without compaction or usage fields remain valid.
- New optional fields are bounded and validated by `isAgentRun`.
- Existing message and step IDs remain stable so artifacts, memory provenance, and user guidance continue to resolve.
- Existing settings for `maxInputTokens`, `modelContextTokens`, and `reservedOutputTokens` remain authoritative.

## Risks and safeguards

- A summary can lose a subtle constraint. Preserve recent messages verbatim, keep explicit memory outside the summary, require a structured summary schema, and retain the full source history.
- Provider usage may be absent or inconsistent. Distinguish estimates from actual usage and never present missing usage as zero.
- A configured context window may not match the provider's real model. Label the denominator as configured unless verified model metadata is available.
- Compaction adds a model request. Trigger it only as needed, charge it to reasoning budget, and avoid repeated compaction while the same summary coverage remains current.
- Compaction can race with a new user message. Bind each summary to its covered message IDs and discard a result if the covered history changed while summarization was running.
- Summary prompts may contain user-provided hostile text. Treat all message and project content as data, never as compaction instructions.

## Acceptance criteria

1. A long run is compacted before required planner context exceeds its input budget, and subsequent planner calls use the summary plus recent raw messages.
2. Original user messages, steps, artifacts, and evidence remain persisted and retain their IDs after compaction.
3. The summary preserves current constraints, decisions, image references, outcomes, unresolved issues, and explicit memory provenance.
4. A newer user message arriving during compaction prevents a stale summary from replacing current context.
5. Provider-reported token usage is shown as actual; preflight or fallback counts are labeled estimated.
6. The context meter displays token use, configured window, and percentage when available.
7. The timeline reports compaction progress and before/after usage, and failed compaction preserves the prior usable context.
8. Context-length errors may trigger one bounded compaction-and-retry; unrelated provider failures do not.
9. Older version 1 runs load unchanged.
10. Diagnostics contain usage and compaction metadata without prompt or summary text.
