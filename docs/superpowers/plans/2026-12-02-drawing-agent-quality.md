# Drawing agent quality loop

The user authorized restoring internal understanding and output checking while retaining automatic execution. Reuse existing conversation/vision and image provider profiles; no new dependencies or external search capability.

- [x] Add a persisted drawing plan containing action, actionable brief, public summary and acceptance checks. Plan against actual reference images, ancestor briefs and requests; validate image IDs and edit target. Only essential ambiguity triggers a question. Discussion returns text without generating.
- [x] Run planning inside the existing durable task, under cancellation/attempt guards. Automatically generate/edit from the plan, respect the selected size reference, and check generated images against acceptance checks. Correct at most once; preserve the final output with an honest review status when checks fail or are unavailable.
- [x] Show real planning, generation, checking and correction events with public summaries in the conversation. Persist the plan/review and output association across reload. Retain explicit retry and stop behavior.
- [x] Preserve provider quota codes and display actionable failures, including existing HTTP 403 records whose detailed quota code was previously discarded.
- [x] Verify planning, clarification, discussion, reference roles/size, bounded correction, cancellation/retry races, quota handling, persistence and the native HTTP flow. Use local fixtures only; do not submit paid user requests.

- [x] Adapt OneLoop clarification questions into numbered options above the composer, with recommended choice, custom answers, skip, dismiss/reopen, retry preservation, history and reload recovery.
