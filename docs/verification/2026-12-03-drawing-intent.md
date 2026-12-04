# Drawing intent and default output count

The drawing agent first analyzes the current text, project context, bounded conversation history and an image catalog without attaching image bytes. Catalog entries identify source tasks, original output numbers and output briefs. The resulting structured plan specifies new/continued intent, related task, selected image roles, independent file count and per-file briefs. Only selected images are loaded for an optional visual planning pass; that pass cannot introduce other assets or change the count. New execution prompts use the resolved brief, current designer, selected references and the individual output brief, without raw prior requests. Canvas selection alone no longer attaches images; explicitly adding an image to the composer remains supported.

New plans must supply context mode, output count and matching output briefs. Old persisted plans remain readable. Generation slots are created after planning and support 1–8 files. A user-specified count is interpreted by the planner with explicit priority over the default; people, objects and panels do not determine file count. The planner is instructed to ask about feasible batches for requests above eight files. Semantic understanding remains dependent on the configured model; tests use deterministic model responses and do not prove arbitrary natural-language comprehension.

Home and project composers expose a default-count selector beside ratio/designer controls. The initial value is one. The local preference persists across navigation/reload and flows through home project creation, trusted IPC and immutable task input. The selected preference is a default for each new turn, not a replacement for explicit user quantity. It does not alter prior tasks.

Thinking/process history shows intent analysis, the public plan summary, selected-image reading, action and output count, then generation/review/persistence. Clarification and discussion do not create generation slots. Stopping during planning and explicit retry work before slots exist; restart marks unfinished intent unknown without automatically resending. Partial completion reports completed/requested count and permits retry of failed files alone.

Drawing result writes are serialized per project while model calls remain parallel. This fixes a reproduced asset-manifest race where all design records existed but some images could not be read. Integration verification reads every generated asset, including after reopening the library. Planned numbering is retained in history catalogs even with missing results, and displayed output ordering follows planned indices rather than completion order.

## Validation

- 349 relevant unit/integration tests passed across 32 suites; three existing tests skipped.
- Eight browser tests passed: count control and persistence, home/project request propagation, visible intent analysis, three placeholders after planning, clarification options, composer and workspace layout.
- One Electron test passed against a temporary library and local HTTP model fixture: create three independent images with default one, edit only the second output, create a fresh unrelated image with default three but explicit one, check images, read all initial assets and reload five linked outputs. Initial intent requests contained no image bytes; only the edit used visual planning. The final new-image prompt contained no prior coffee subject.
- Tests additionally cover selected-only image loading, output-specific prompts, invalid counts, per-file retries, pre-generation cancellation/restart, extended slot persistence and output ordering.
- TypeScript, ESLint, production build and git diff whitespace check passed. Build retains the existing bundle size advisory.
- Local screenshots inspected: /tmp/designhub-intent-thinking.png, /tmp/designhub-intent-plan.png, /tmp/designhub-intent-count.png.
- No paid model requests were submitted. Real-provider output quality and arbitrary intent accuracy remain unmeasured by these local fixtures.
