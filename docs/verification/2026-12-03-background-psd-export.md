# Background PSD export

The prior export used a modal dialog tied to ProjectCanvas, preventing other interactions until completion. Its final ag-psd encoding and round-trip validation also ran synchronously on the Electron main thread.

PSD export now runs independently of project views. The application owns a non-modal task panel in the lower-right corner. It shows real stage/layer progress, can be collapsed, has an explicit cancellation action, and keeps completion/failure details available until dismissed. Starting from the image menu does not focus or lock the panel. The renderer store retains the export promise across navigation; scoped desktop job snapshots retain final results, errors and titles so a renderer reload can recover progress and completion without submitting another export. The existing background operation remains asynchronous through IPC, and its pending operation continues to participate in the update work gate.

Production PSD encoding and structural readback run in a dedicated Node worker. Pixel buffers transfer to the worker rather than being copied synchronously on the main thread. Cancellation terminates an active encoding worker and preserves the existing rule that no incomplete PSD is published. Both pnpm build and Electron Forge build the worker beside the main/preload bundles, with ag-psd bundled into the worker artifact.

Verification:

- 173 tests passed, with three existing skips, across 17 relevant suites. Tests cover view unsubscription/remounts, desktop result recovery, cancellation, explicit dismissal, trusted scoped status access, real PSD generation and existing canvas/export behaviors. A worker test encodes a real multi-layer 1024px document while confirming the host event loop continues ticking, and another verifies worker cancellation.
- Four browser regressions passed for the image context menu, workspace and canvas placement. During PSD export the test enters text, collapses/reopens the panel and opens another image's context menu, then verifies completion details. No modal is present. Inspected screenshots: /tmp/designhub-layered-psd-progress.png and /tmp/designhub-layered-psd-dialog.png (the latter now shows the non-modal completion panel).
- One real Electron test passed with local simulated provider responses: hold image analysis pending, continue typing, return home, reload the renderer, recover the active job, release analysis, then verify the completed PSD's layers/native text and export history. The production worker entry is used.
- Full TypeScript, ESLint, production build, V1 contract scan and whitespace checks passed. Build retains the existing large-chunk advisory. Documentation links checked after this report was added.

The initial native file picker still requires choosing a save path. After that, processing stays in the background. Jobs survive navigation and renderer reload while the application is running; they do not resume after quitting the app. The existing limit of one active PSD export remains. No paid/live model requests or Photoshop imports were needed.
