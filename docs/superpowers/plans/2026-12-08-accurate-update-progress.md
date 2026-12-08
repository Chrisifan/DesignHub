# Accurate update progress implementation plan

Goal: show an update icon in the sidebar, confirm downloading, report received bytes, and safely install after native staging.
Spec: ../specs/2026-12-08-accurate-update-progress-design.md

- [x] Implement a streaming cache in src/desktop/updates/download-cache.ts. Parse the validated native feed; require the expected application/version and bounded size; verify Windows SHA-1 and length; clean partial files on abort or failure. Serve the completed package and pinned feed only on a random loopback path. Verify using real streams, file reads, local HTTP requests and invalid inputs in download-cache.test.ts.
- [x] Extend UpdateStatus with transferred, total, progress and downloadStage. Add injectable prepareDownload to service.ts, preserving native staging and install readiness. Return promptly from download IPC so status remains observable. Auto-install only after update-downloaded; defer exactly once if work prevents restarting. Verify these transitions in service.test.ts.
- [x] Connect the real cache and periodic automatic checks in lifecycle.ts. Expose the explicit install-after-download choice through the existing trusted IPC boundary. Clean cache on disposal.
- [x] Move AppUpdateNotice into StudioSidebar footer. Add one reusable status hook, confirmation modal, percentage ring, verification/error/ready states, and consistent settings state. Keep unrelated CSS edits. Verify user-visible behavior with component and browser checks at light/dark and collapsed sidebar sizes.
- [x] Run targeted tests, typecheck, lint, production build and documentation links. Inspect screenshots and record native Windows validation limits. Do not claim a real installed upgrade without native evidence.
