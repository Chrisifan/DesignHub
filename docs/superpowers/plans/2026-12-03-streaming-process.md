# Streaming process and image review presentation

User authorized live analysis summaries, loading animation and compact review status at the image thumbnails.

- [x] Add failing tests for partial summary delivery before the full plan arrives, JSON/escape isolation, cancellation and stream errors; retain non-stream provider compatibility.
- [x] Stream planner and visual-planner responses, extract only a public summary field, update the current process event as chunks arrive and persist final validated summaries. Request summary first; do not expose JSON or private reasoning.
- [x] Refresh active task state frequently without repeatedly loading canvas/assets; preserve newer snapshots and stop polling after completion/unmount.
- [x] Animate active steps and show incremental summary within the process. Move per-image review details into accessible compact thumbnail controls; preserve image/canvas association and show details only on request.
- [x] Verify unit/integration, browser animation/review expansion/reduced motion, and Electron delayed SSE updates; inspect screenshots and record limits.
