# Agent health and repair implementation plan

**Goal:** Diagnose Agent dependencies and provide verified, reversible repairs from Check and repair.
**Architecture:** A read-only storage scanner and a desktop health service produce typed results independently of Agent initialization. A trusted IPC boundary exposes scanning and selected repairs. The dialog hosts environment checks and the existing task-repair view.
**Spec:** ../specs/2026-12-06-agent-health-repair-design.md

- [x] Add typed health reports, fixed issue descriptions and meaningful fixture tests for storage/configuration failures.
- [x] Implement read-only storage inspection and backed-up repairs; exercise malformed trash, stale/corrupt index, unsafe paths, corrupt run/memory/checkpoints and missing resources.
- [x] Implement independent provider/settings/credentials/dependency checks; missing secrets remain manual and remote connectivity remains unverified. Test backup/reset, active-work blocking, changed findings and safe report content.
- [x] Add trusted IPC validation and wire production dependencies without resolving Agent services; test trust, scope, read-only and malformed requests.
- [x] Extend repair UI with grouped results, repair preview, selected repair and report download; retain task controls and test scan/error/repair flows.
- [x] Run focused unit/integration/UI tests, typecheck, lint, production build and browser checks. Review diffs for preservation of existing edits and document limits.
