# Agent Context Compaction and Usage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep long DesignHub Agent conversations within the planner context budget and show context use with a clear distinction between provider-reported usage and local estimates.

**Architecture:** Preserve the complete version 1 `AgentRun` history, and add optional bounded compaction and usage metadata. A planner context compiler will combine a durable summary, recent raw messages, current project state, explicit memory, and recent execution results. Provider token usage replaces the preflight estimate when available; the UI presents the latest usage and bounded compaction records.

**Tech Stack:** TypeScript, React, Electron, existing OpenAI-compatible adapter, persisted `AgentRun` JSON records, existing studio composer and conversation timeline.

**Spec:** [docs/superpowers/specs/2026-12-09-agent-context-compaction-and-usage-design.md](../specs/2026-12-09-agent-context-compaction-and-usage-design.md)

## Global Constraints

- Keep `AgentRun.version` at `1` and load records without the new optional fields.
- Keep original messages, steps, artifacts, evidence, and asset IDs unchanged during compaction.
- Keep explicit project memory outside the compacted summary.
- Keep the latest user message verbatim and authoritative over older summarized instructions.
- Never display a local estimate as provider-reported usage.
- Do not log prompt bodies, summaries, credentials, image bytes, or unrestricted provider responses.
- Preserve tool budgets, paid-operation recovery, cancellation, and run persistence behavior.

---

### Task 1: Define validated context metadata on AgentRun

**Files:**
- Modify: `src/features/agent/run-model.ts`

**Deliverable:** Add optional bounded types for compacted conversation context, latest context usage, and a capped list of compaction events. Validate message coverage IDs, timestamps, summary size, token counts, model identifier, usage source (`provider` or `estimated`), and context window. Existing records without these fields remain valid.

- [ ] Add `AgentContextSummary` with summary text, covered-through message ID, revision, and creation timestamp.
- [ ] Add `AgentContextUsage` with input/output/total tokens, configured context window, source, model, request ID, and timestamp.
- [ ] Add `AgentContextCompaction` with status, before/after estimated tokens, optional provider usage counts, summary reference, and timestamp.
- [ ] Extend `AgentRun` with optional summary, latest usage, and at most the most recent 20 compaction records.
- [ ] Extend `isAgentRun` to validate new fields independently, without rejecting old version 1 records.

### Task 2: Build a planner context compiler and safe compaction boundary

**Files:**
- Create: `src/features/agent/context-compaction.ts`
- Modify: `src/features/agent/context-budget.ts`

**Deliverable:** A pure context compiler chooses the summary, verbatim message window, current request, required project state, recent relevant steps, and optional context under a caller-supplied token counter. A compaction selector chooses a stable range of old messages while retaining a recent verbatim window.

- [ ] Define `compileAgentPlannerContext(input)` with required and optional sections and return text, included/omitted IDs, estimated tokens, and the estimate flag.
- [ ] Define `selectMessagesForCompaction(messages, coveredThroughMessageId, keepRecentCount)`; reject unknown coverage IDs and never include the latest message in the selected old range.
- [ ] Define `isCompactionUseful(estimatedTokens, inputLimit, threshold)` so compaction starts before the hard limit; default threshold is 0.8 of the effective planner input limit.
- [ ] Bound compaction inputs by message count and text length before calling a summarizer.
- [ ] Keep the existing general-purpose estimator unchanged; planner calls may pass a model-specific counter or the clearly labeled mixed-language fallback.

### Task 3: Persist compaction summaries with concurrency protection

**Files:**
- Modify: `src/desktop/services/design-agent-service.ts`
- Modify: `src/features/agent/run-runtime.ts` only if an existing persistence boundary cannot safely update summary metadata

**Deliverable:** Before planner dispatch, DesignAgentService compacts old conversation messages when the compiled context reaches the threshold. It saves the summary and coverage marker only if the message IDs and run revision covered by the summarization call are still current.

- [ ] Build the initial planner context using the last valid summary, current project state, explicit memory, latest message, recent request steps, and bounded optional assets/evidence.
- [ ] When estimated input reaches the compaction threshold, mark compaction as running and persist it before requesting the summary.
- [ ] Ask the configured conversation model for a structured summary containing goals/constraints, decisions, image references and roles, completed outcomes, unresolved work, and safety/authorization boundaries.
- [ ] Validate the summary object and enforce a 12,000-character maximum before persistence.
- [ ] Discard the new summary if a user message or run revision changed while compaction was in flight; retain the prior summary and retry context compilation against current state.
- [ ] Persist a completed compaction record atomically with the summary; on failure, persist a bounded error code and retain the prior summary.
- [ ] Charge each summary request to the existing `reasoningCalls` budget and diagnostics, without reserving image or tool-execution budget.
- [ ] Recompile after compaction and retain the existing clear failure if the required context still cannot fit.

### Task 4: Store provider usage and bounded request estimates

**Files:**
- Modify: `src/features/providers/adapter.ts`
- Modify: `src/desktop/services/design-agent-service.ts`
- Modify: `src/features/agent/diagnostics.ts` and `src/desktop/agent-diagnostics.ts` only for safe numeric metadata

**Deliverable:** The planner records provider-returned usage when available and otherwise retains a labeled local estimate. Usage metadata contains no prompt text.

- [ ] Ensure stream usage events reach the planner collector even when a provider emits usage in a final usage-only frame.
- [ ] Record preflight input estimate, configured context window, model ID, and usage source before dispatch as estimate-only state.
- [ ] On successful planner completion, replace the latest request usage with `prompt_tokens`, `completion_tokens`, and `total_tokens` when supplied.
- [ ] If the provider omits usage, keep the estimate and preserve `source: estimated`; never turn absent usage into zero.
- [ ] Associate usage with the provider request ID and planner call ID when present.
- [ ] Allowlist only bounded token counts, context window, source, and safe identifiers in diagnostics.

### Task 5: Handle context-length rejection with one bounded compaction retry

**Files:**
- Modify: `src/features/providers/adapter.ts`
- Modify: `src/desktop/services/design-agent-service.ts`

**Deliverable:** A provider response identified specifically as exceeding context length triggers one compaction of uncovered history and one planner retry if reasoning budget remains. Other transport, protocol, cancellation, and tool failures follow their existing paths.

- [ ] Normalize only explicit context-length provider codes/messages into a distinct safe error code; do not classify generic HTTP 400 as context length.
- [ ] On that error, compact the oldest eligible messages not already covered by the summary.
- [ ] Retry the planner call once with a fresh request ID and the recompiled context.
- [ ] Stop with a clear bounded error when no older messages can be compacted, compaction fails, or reasoning budget is exhausted.
- [ ] Emit diagnostics linking the failed request, compaction record, and retry request without recording prompt contents.

### Task 6: Show context usage in the composer and compaction in the timeline

**Files:**
- Modify: `src/app/studio/ConversationDock.tsx` or the existing composer status component used by it
- Modify: `src/app/studio/ConversationRunMessage.tsx`
- Modify: `src/app/studio/AgentTimeline.tsx`
- Modify: `src/app/studio/agent-run-copy.ts`
- Modify: `src/app/studio/conversation-run.css` or the narrowest existing stylesheet
- Modify: `src/app/locales/zh-CN.json` and `src/app/locales/en.json` only if shared locale keys are needed

**Deliverable:** The user can see latest context token use and compaction progress/result. Estimated usage is explicitly labeled; the denominator is described as the configured context window.

- [ ] Add a compact context meter showing used tokens, configured context window, and percent when values are known.
- [ ] Label provider-reported counts as actual and local counts as estimated in Chinese and English.
- [ ] Show current preflight estimate while a planner call is in flight, then update it from the provider usage event.
- [ ] Render compaction as an in-progress timeline item while summarizing.
- [ ] On completion, show before/after token counts and the bounded summary; on failure, show a concise error while retaining prior summary state.
- [ ] Keep the meter hidden or show an unavailable label when there is no usage/estimate; never show a fabricated zero.

### Task 7: Verify compatibility, privacy, and static checks

**Files:**
- Review: `src/features/agent/run-model.ts`
- Review: `src/features/agent/context-compaction.ts`
- Review: `src/features/agent/context-budget.ts`
- Review: `src/desktop/services/design-agent-service.ts`
- Review: `src/features/providers/adapter.ts`
- Review: changed studio UI and locale files

**Deliverable:** Existing persisted runs remain readable, compaction cannot erase history, and usage/diagnostics remain bounded and private.

- [ ] Run `pnpm typecheck`.
- [ ] Run ESLint on the changed TypeScript files with `--max-warnings=0`.
- [ ] Run `pnpm build`.
- [ ] Run `git diff --check` and review the final staged/unstaged file lists to ensure unrelated worktree changes are untouched.
- [ ] Do not add or run tests unless the user separately requests them.
