# Drawing result summaries

Image turns now persist a final reply alongside the actual image outputs. The existing visual review also returns a short output description, so no additional model call or confirmation step is introduced. Descriptions cover the visible subject, composition and styling, or the observed change for an edit. They describe the final retained image after any automatic correction.

The final reply reports successful output counts, preserves image numbering when an earlier file failed, and points out failed, stopped, unverified or imperfect outputs. Detailed quality checks remain in the thumbnail Tooltip. Summaries appear above the linked thumbnails outside the collapsed process; the old duplicate count footer is removed. Auto-scroll also observes final reply updates.

Old reviews remain valid. When an output description is unavailable, the reply retains the output count and necessary status hints without repeating the request. Previously saved request paragraphs are hidden in the timeline. Retrying a failed output clears the stale final reply and recomputes it when the batch settles; completed summaries survive reload.

Validation:

- 76 unit tests passed across nine suites, covering final descriptions, correction, unverified review, partial failure and retry, edit wording, historical fallback, persistence, image numbering and timeline rendering.
- Browser regression passed for summary placement, streaming process, reduced motion, image selection and stable review Tooltips.
- Electron regression passed against a temporary library and local fixture provider: three generated outputs, editing the second output, a new independent generation, final summaries in the UI and persisted history after reload. No live model calls were used.
- TypeScript, ESLint, production build, contract scan, documentation links and whitespace checks passed. The existing renderer bundle-size advisory remains.
- Inspected screenshots: `/tmp/designhub-process-compact-reviews.png` and `/tmp/designhub-agent-native.png`.
