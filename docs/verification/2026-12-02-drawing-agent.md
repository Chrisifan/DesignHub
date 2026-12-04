# Direct drawing agent

The project workflow now sends a request directly to the image provider. A drawing turn is one durable `design-generation` task marked with `agentTurn`, with stable task and asset provenance. The main process snapshots project context, attached/reference images, designer profile and output ratio. Follow-ups receive up to 20 ancestor requests from the same project and inherit the previous output when no new image is specified. Generation and editing use their configured provider capability models.

The reference architecture is OhMyGame's durable turns, ongoing activity timeline and output artifacts. The implementation uses DesignHub's existing Electron IPC, task runtime, generation slots, managed asset store and project design store, without a new runtime dependency.

The project UI no longer requires a separate text analysis, generation confirmation, or analysis-history dropdown. One chronological timeline shows user requests, reference images, genuine context/generation/persistence/terminal events, output thumbnails and failures. Clicking a result selects and focuses its image on the canvas. Selecting a canvas image highlights and locates the source turn. Earlier legacy conversation tasks remain visible.

Stop and retry are available in the timeline. Cancellation ignores late results, and generation attempts are fenced so a cancelled attempt cannot overwrite an immediate retry. Failed image slots can be retried without regenerating successful siblings. Restarted active tasks retain the existing explicit recovery policy; they are not automatically resubmitted. Submission failures preserve the input draft.

## Validation

- Focused agent/service/runtime/IPC/factory/UI and project-library suites pass. The final run count is recorded in the task's delivery message.
- Browser regression covers direct image execution, live progress, linked result selection, follow-up parent context and history restoration, plus sidebar/workspace and composer regressions.
- Real Electron production-bundle test uses a local HTTP provider stub and actual IPC/storage. The first turn calls `/v1/images/generations`, the follow-up calls `/v1/images/edits`; no chat request occurs within these drawing turns. App startup connection probing is excluded from the drawing request assertion.
- Actual generated PNGs are validated, persisted as managed assets, linked to project designs and restored after reload. Native workspace material, layout and composer smoke checks also pass.
- Native and browser screenshots were inspected. The local test provider returns a plain green PNG; screenshots do not demonstrate live-model image quality.
- Typecheck, ESLint, production build, documentation links and whitespace checks are part of final verification.

## Scope and limits

This is an image-focused execution controller. It directly delegates visual intent and composition to the image model, and supports generation, reference-based drawing and follow-up image modification. It does not add a general LLM tool-selection loop, automatic visual critique, web research or unrestricted multi-tool planning. The UI shows actual execution stages, not invented reasoning text or private model chain-of-thought. The current image adapter does not expose incremental internal model reasoning. Interactive requests generate one image by default; the backend retains one/three-slot generation support.

For original size with multiple references, the first supplied image defines the output dimensions; users can select an explicit output ratio. Remote providers may continue work after local cancellation. This implementation prevents late local result application but cannot promise remote cancellation or refunds. No paid live provider call was made during verification. Windows native rendering was not tested.
