# Drawing intent execution plan

Goal: make intent control new versus continued work, image dependencies and actual output count; expose public decisions in the process timeline and a default count selector inside both composers.

Architecture: first plan from current message, bounded project history and an image catalog without image bytes. Only selected images enter an optional visual planning pass and image execution. Persist the validated plan before expanding independent output slots. Generated prompts contain the resolved brief, selected style and per-output direction, without raw unrelated conversation history. Existing tasks remain readable.

- [x] Add red tests for new-task isolation, selective image reads, prior-output targeting, count overrides/defaults, per-output prompts, invalid counts, cancellation during planning and partial retry.
- [x] Add bounded counts (1–8) and backward-compatible plan/input/slot persistence. Create slots after planning; cancellation, restart and retry must work before slots exist.
- [x] Build text-only image catalog and history planning; optionally refine with selected images; validate plan action, context relation and count before executing isolated prompts. Show actual intent summaries and output progress.
- [x] Add default count control beside ratio/designer in home and project composers, persisted locally with default 1; pass through home creation, IPC and task inputs. Stop implicitly attaching selected canvas images.
- [x] Run affected tests, types/lint/build, browser screenshots and Electron local-provider integration. Document limitations and verification; no paid provider calls.

Additional verified fix: serialize per-project drawing result persistence to avoid concurrent asset manifest writes dropping images. Preserve planned output numbering in history catalogs, chat thumbnails and canvas layout when completions arrive out of order.
