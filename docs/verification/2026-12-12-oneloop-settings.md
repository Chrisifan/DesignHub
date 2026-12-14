# Unified settings verification

The original visual reference is OneLoop. The user's subsequent screenshot feedback is authoritative: make heading levels distinct, remove repeated copy, distinguish the two columns, and configure image and vision models on one page with a purpose choice.

## Final interface

- The viewport-constrained 720×560 modal retains a 160px navigation column. The navigation uses a separate surface color and a visible vertical border.
- Page headings are 18px, section headings 13px, and field labels 12px. Embedded conversation settings omit the duplicate page heading and description; unique groups are Tools & context and Web search.
- Models is the single model configuration page. Existing conversation, vision, image generation and image editing assignments are shown with their model IDs. The separate image navigation item and legacy back/provider/profile headings are removed.
- Add model configuration offers four purposes. Vision-only and image-editing-only configurations can be saved without inventing a conversation or generation assignment. Reopening shows the saved purpose.
- The searchable/fetchable model list stays visible. Primary and secondary assignments can share a model, including generation and editing with the same model ID.
- Existing credential account names, endpoints, image transport and independent conversation/image credentials are retained. Discovery explicitly forwards the selected credential profile without saving the draft key.
- Updating or removing an image profile preserves conversation and vision settings and credentials. A failed key deletion restores the previous configuration. New editors scroll into view while section navigation retains drafts.

## Validation

- Nine focused Vitest files: 115 tests passed. Includes profile updates, role selection, credential isolation, vision-only reopening, image catalog persistence, trusted discovery scope validation, legacy settings and shared controls.
- Fourteen distinct relevant browser regressions passed: thirteen settings regressions plus the new image-editing-only creation case. The three model/visual cases were rerun after the final saved-purpose correction and passed.
- Typecheck, ESLint, production build and git diff whitespace checks passed.
- Inspected browser screenshots in light and dark themes and checked a 600px viewport for horizontal overflow.
- Preview files: /tmp/designhub-unified-models-dark.png, /tmp/designhub-unified-models-light.png, /tmp/designhub-unified-settings-conversation-dark.png and /tmp/designhub-oneloop-settings-add-light.png.
- Tests use mock provider responses and credentials. No paid provider requests were sent.

The existing storage model still has one conversation/vision profile and one image profile per protocol. Image calls retain the existing compatible image transport. The full unrelated agent/runtime and trash/backup suites were not rerun for this revision.


## Three-purpose and adjacent-editor revision

The latest UI uses exactly three purpose cards: Planning, Vision analysis, and Image generation & editing. Generation and editing remain separate actions within the image class so historical model assignments are retained.

An existing model editor is rendered immediately after its own card, inside the same list item. The remaining model cards and Add action follow that editor. New configurations still use the Add area. Opening an existing editor scrolls its card into view, retaining the association.

Planning and vision model assignments are edited and removed independently. Their provider endpoint and credential remain shared, matching the existing provider data model; the editor states this. Removing one assignment retains the shared credential while the other assignment still needs it. No provider request routing was changed by this UI revision.

Latest validation: nine focused unit files passed (119 tests); six relevant browser regressions passed. Browser tests verify editor adjacency for both planning and vision, purpose-specific updates, and deletion of vision without deleting the planning credential. Typecheck, ESLint, production build and whitespace checks passed. Inspected /tmp/designhub-attached-editor-planning.png and /tmp/designhub-unified-models-dark.png.

## Compact model editor actions

Removed the Custom settings disclosure; native endpoints and image transport remain directly available as ordinary fields. Removed the model page description, repeated editor heading/purpose, static key/shared-provider paragraphs, duplicate model-list legend, and repeated radio descriptions.

Connection tests, native-search tests, their status/error text, Cancel and Save now share the editor's bottom action row. Generated-image results use a thumbnail in that row with an expandable preview. Narrow layouts wrap within the same action area.

Validation: 65 relevant unit tests and seven browser regressions passed, including a failed-then-successful connection test, native search, same-row geometry, and image preview open/close. Typecheck, ESLint and renderer build passed. Inspected light/dark screenshots at /tmp/designhub-model-actions-light.png and /tmp/designhub-model-actions-dark.png.
