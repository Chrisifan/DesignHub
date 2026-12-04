# Drawing agent implementation plan

**Goal:** A project request directly executes image generation, with durable per-turn process events and bidirectional conversation/canvas output links.

**Architecture:** Reuse the main-process task service, generation slots, managed assets and project design records. A drawing turn is one design-generation task marked as an agent turn. The image provider receives the user request, bounded project conversation context and relevant image inputs directly. The UI renders all historical turns in one timeline, retaining legacy conversation results without a separate analysis history or mandatory generate buttons.

**Stack:** Existing Electron IPC, TypeScript, React, task runtime and OpenAI-compatible image provider. No new dependencies. Reference: OhMyGame durable turns, activity timeline and tool artifacts.

- [x] Add direct drawing-turn input, persisted activity events and validation. Verify direct provider invocation without chat, follow-up context, project isolation, cancellation and retry.
- [x] Route project/home requests to drawing execution using the configured image model. Keep legacy conversation APIs for other clients.
- [x] Render process, errors, retry/stop controls and managed output previews per turn. Remove separate analysis history and confirmation controls from the project workflow.
- [x] Link output clicks to canvas selection/focus and canvas selection back to the turn. Retain history on reload.
- [x] Run focused service/runtime/storage/IPC/UI tests, browser flow regression, production build and native smoke. Record limits and verification.
