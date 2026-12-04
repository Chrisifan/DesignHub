# PSD notification lifecycle

The PSD panel was mounted unconditionally at the App root. Loading the project library started desktop snapshot polling while the splash was still visible. Dismissal only updated a renderer-local set; after a renderer reload, desktop snapshots restored the same terminal job as an unread notification.

The panel now mounts only after entering the workspace. Done acknowledges a terminal notification through scoped, trusted IPC and removes it from the desktop recovery snapshot. Active jobs cannot be dismissed. Missing jobs are acknowledged too, covering requests rejected before job creation and repeated acknowledgements. The renderer keeps its local dismissal guard for snapshots already in flight and allows retry if desktop acknowledgement fails. Export files and export history are retained.

Verification:

- Regression tests reproduced the splash notification and dismissed-job recovery before the fix. Focused tests cover splash/onboarding visibility, completed/cancelled/failed notification dismissal, scope validation, active-job protection, stale polling responses and dismissal failure retry.
- A real Electron test with local simulated providers passes: reload during export, verify no panel on the splash, recover the active job in the workspace, finish export, dismiss and reload; cancel a subsequent save dialog, dismiss and reload again. Both dismissed notifications stay absent and the completed export history remains available.
- TypeScript checking, ESLint, production build and whitespace checks passed. The build retains the existing large-chunk advisory.
