# Incremental Agent Tool Execution Implementation Plan

> **For agentic workers:** This plan is being executed inline in the current authorized task. Keep changes limited to the confirmed design and preserve unrelated working-tree changes.

**Goal:** Replace batch workflow planning with one validated, durable tool operation per planner turn, with tool results fed back before choosing the next operation.

**Architecture:** `AgentRunRuntime` remains the durable execution and policy owner. Its planner contract returns one tool invocation, a final user response, or completion; it persists and executes one invocation, then calls the planner again. Native mode exposes individually schema-described tools to the provider. Structured compatibility mode uses a one-action envelope and the same validation/execution path.

**Tech Stack:** TypeScript, React/Electron application, OpenAI-compatible provider adapter, persisted `AgentRun` records, Vitest suite already present.

**Spec:** [docs/superpowers/specs/2026-12-09-incremental-agent-tool-execution-design.md](../specs/2026-12-09-incremental-agent-tool-execution-design.md)

## Global Constraints

- Preserve `AgentRun` version 1 records and load existing multi-step runs without migration.
- Keep budgets, approvals, paid-operation uncertainty, cancellation, artifacts, and run persistence in `run-runtime`.
- Validate every tool invocation before budget reservation or dispatch.
- Keep structured mode as a one-action compatibility protocol; do not restore batch-plan behavior.
- Do not modify unrelated existing worktree changes.

---

### Task 1: Define per-tool input schemas

**Files:**
- Modify: `src/features/agent/run-model.ts`
- Modify: `src/desktop/services/design-agent-service.ts`
- Modify: `src/features/image-tools/target.ts` only if an existing schema accessor is needed

**Deliverable:** Every `AgentRunTool` carries a provider `ChatToolDefinition` schema that matches its local `validate` contract. Reuse image-tool definitions where available; define exact schemas for `read-project`, `generate-image`, `edit-image`, `inspect-image`, `export-image`, search/read, memory, and `discuss` tools. Preserve the allowlist as the authority for callable tool names.

### Task 2: Change the persisted planner boundary to one action

**Files:**
- Modify: `src/features/agent/run-runtime.ts`
- Modify: `src/features/agent/run-model.ts` only if planner feedback cannot be represented in existing step summary/error fields

**Deliverable:** Replace the array-returning planner contract with a discriminated result for one tool invocation, a final response, or completion. Persist a single invocation against the current message before executing it. Existing persisted pending steps continue through the existing scheduler. On local validation failure, persist a bounded error code and summary, execute nothing, and ask the planner for a corrected action within the reasoning budget.

### Task 3: Implement native per-tool planning and structured single-action compatibility

**Files:**
- Modify: `src/desktop/services/design-agent-service.ts`
- Modify: `src/features/agent/plan-text-stream.ts`
- Modify: `src/features/providers/adapter.ts` only where native streamed tool-call handling lacks required final-call metadata

**Deliverable:** Native mode sends each registered tool as an individual function with its own schema and accepts no more than one call per planner response. Structured mode asks for exactly one `{tool, params}` action or a final response, then normalizes it to the same planner result. Each successful tool result is available in the persisted run context for the next planning turn. Provider errors and invalid tool calls retain distinct outcomes; invalid model output gets bounded feedback rather than a whole-run exception.

### Task 4: Update protocol defaults and settings copy

**Files:**
- Modify: `src/platform/agent-contracts.ts`
- Modify: `src/desktop/storage/agent-settings.ts`
- Modify: `src/app/studio/ConversationSettings.tsx` and associated locale/tests only if copy or option semantics change

**Deliverable:** New installations default to native tool calls. A saved structured selection remains valid and uses the single-action compatibility format. Do not silently rewrite a saved user preference.

### Task 5: Update planning diagnostics and user-facing failure categories

**Files:**
- Modify: `src/features/agent/diagnostics.ts`
- Modify: `src/desktop/agent-diagnostics.ts` only if allowlisting the new safe fields is required
- Modify: `src/app/studio/agent-run-copy.ts` if new persisted planner failure codes need clear recovery guidance

**Deliverable:** Diagnostics distinguish provider protocol failure, local tool argument rejection, and final-response completion. Include only bounded identifiers and safe error codes. Never log credentials, prompt bodies, image bytes, or unrestricted provider content.

### Task 6: Static verification and compatibility review

**Files:**
- Review: all changed implementation files against the spec and existing persisted record validator

**Deliverable:** Run typecheck, ESLint on changed TypeScript, and production build. Review `git diff --check` and verify changes did not stage or overwrite unrelated worktree edits. Existing repository tests are available for the relevant contracts but are not run as part of this plan.
