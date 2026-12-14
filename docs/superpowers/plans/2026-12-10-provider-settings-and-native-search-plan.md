# Provider settings and native search implementation plan

> **For agentic workers:** Execute inline in this session. Preserve all existing uncommitted workspace changes.

**Goal:** Provide modal settings and a OneLoop settings and inline model setup flow with lossless compatibility migration, native OpenAI/Anthropic/Gemini chat adapters, and explicit native-search capability testing.

**Architecture:** Keep the existing normalized provider/chat contracts and image profile. Add provider-specific chat adapters behind the resolver, provider/model catalog data and selection in provider settings, and normalize native search citations to existing evidence sources. Legacy `openai-compatible` configuration and keyring accounts remain authoritative for existing users.

**Tech Stack:** TypeScript, React, Electron IPC, Vitest, existing provider adapter and native `<dialog>` UI.

**Spec:** `docs/superpowers/specs/2026-12-10-provider-settings-and-native-search-design.md`

## Global Constraints

- Existing workspace modifications are user work and must remain intact.
- Legacy model IDs, endpoint URLs, image profile, and keyring account names must remain unchanged.
- Image generation/editing continue through the existing image profile.
- No automatic search request; search probing is explicit and separately reported.
- No logs may contain credentials or unredacted provider response bodies.

---

### Task 1: Provider configuration and legacy compatibility

**Files:**
- Modify: `src/features/providers/config.ts`
- Modify: `src/features/providers/config.test.ts`
- Modify: `src/desktop/security/provider-config.ts`
- Test: `src/desktop/security/provider-config.test.ts`

- [ ] Add supported provider IDs/types and validate a provider-specific model catalog configuration without changing the old serialized shape for `openai-compatible`.
- [ ] Add a test loading the existing legacy provider object and assert model IDs, URLs, and profile settings survive a load/save/load cycle.
- [ ] Run the focused config tests before proceeding.

### Task 2: Native chat protocol adapters

**Files:**
- Create: `src/features/providers/native-adapters.ts`
- Create: `src/features/providers/native-adapters.test.ts`
- Modify: `src/features/providers/adapter.ts`
- Modify: `src/desktop/provider-adapter-resolver.ts`
- Modify: `src/desktop/provider-adapter-resolver.test.ts`

- [ ] Write protocol fixtures for OpenAI, Anthropic, and Gemini plain text, tool calls, streaming, usage, and safe error mapping; verify each fails before implementation.
- [ ] Normalize each provider response to existing `ChatResponse` / `ChatStreamEvent` contracts.
- [ ] Keep image methods delegated to the existing OpenAI-compatible image adapter.
- [ ] Run focused adapter tests and typecheck.

### Task 3: Provider model discovery and explicit search test

**Files:**
- Create: `src/desktop/services/provider-capabilities.ts`
- Create: `src/desktop/services/provider-capabilities.test.ts`
- Modify: `src/features/providers/adapter.ts`
- Modify: `src/desktop/ipc/providers.ts`
- Modify: `src/desktop/main.ts`
- Modify: `src/platform/contracts.ts`

- [ ] Add tests for model catalog normalization, manual fallback, search support / unsupported / inconclusive states, and redaction.
- [ ] Add provider-specific model discovery and explicit fixed-query search probes with deadline and cancellation handling.
- [ ] Normalize only returned citation/source data to external-untrusted evidence; do not infer capability from ordinary chat success.
- [ ] Run focused provider and IPC tests.

### Task 4: OneLoop model setup and settings modal

Final reference: OneLoop SettingsDialog, ModelSettingsPage and combobox. Appearance remains first-level. Use a fixed 720×560 shell (viewport constrained), 160px text navigation, inline list+editor, draft-only discovery, manual/searchable model addition and retained section drafts.

**Files:**
- Modify: `src/app/studio/LibraryPages.tsx`
- Modify: `src/app/studio/Studio.tsx`
- Modify: `src/features/providers/ProviderSettings.tsx`
- Modify: `src/features/providers/ProviderSettings.test.tsx`
- Modify: `src/app/studio/workspace-shell.css`
- Test: relevant `LibraryPages` and Studio tests

- [ ] Add failing UI tests for settings dialog behavior, provider choice, discovered/manual model setup, and separate search status.
- [ ] Implement the provider-first flow using the existing accessible modal, with old configuration shown as OpenAI-compatible.
- [ ] Verify modal focus, close behavior, narrow viewport scrolling, and existing settings actions.
- [ ] Run focused UI tests, lint, typecheck, and build.

### Task 5: Select and execute configured providers in the agent

**Files:**
- Modify: `src/platform/agent-contracts.ts`
- Modify: `src/desktop/services/task-service-factory.ts`
- Modify: `src/desktop/services/design-agent-service.ts`
- Modify: `src/desktop/main.ts`
- Modify: relevant agent service tests

- [ ] Add tests proving the selected provider/model is used for planner and vision requests, while generated image child tasks still use the existing image profile.
- [ ] Wire provider/model selection and explicit native-search evidence into the agent planner without changing the image execution path.
- [ ] Run all touched tests, `pnpm typecheck`, `pnpm lint`, and `pnpm build`.

