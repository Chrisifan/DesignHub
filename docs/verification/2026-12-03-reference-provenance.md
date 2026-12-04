# Drawing image reference provenance

The reported six-unit poster task was inspected in the local task history. Its planner selected an earlier poster as a visual anchor and size reference, although the current message only requested another subject. The execution used that image. The timeline then rendered the mutable execution context as if it were a user attachment.

Drawing turns now preserve immutable `explicitAssetIds` separately from the execution references. The user bubble uses only those IDs; older agent turns fall back to known uploaded attachment IDs, since old records cannot reliably distinguish a manually referenced canvas image from an automatically selected one.

Planning instructions distinguish topic continuity from visual reuse. A historical reference requires an exact user quotation requesting visual reuse, an edit instruction, or images carried through a pending clarification. Before loading image bytes, unjustified references trigger one text-only replanning attempt that rebuilds the complete brief and outputs. A second invalid reference selection fails before generation. This guard is deliberately conservative; natural-language interpretation still depends on the model, and unsupported phrasing may require rephrasing. Existing direct-provider compatibility behavior is unchanged; the production drawing agent uses the guarded planner.

Validation:

- 72 unit/integration tests passed across eight suites, including the reported message, rejected repeated invented references, explicit historical style reuse, editing the second output, clarification continuity, immutable user attachments and storage reload.
- Three browser regressions passed for intent/count controls, process updates and compact output checks.
- One Electron regression passed using a temporary library and local fixture provider. Historical image editing remains functional without inserting the image into the user bubble, including after reload.
- TypeScript, ESLint, production build, contract scan and whitespace checks passed. The existing renderer bundle-size advisory remains.
- No live model calls were issued and the user's existing tasks or generated assets were not modified.
