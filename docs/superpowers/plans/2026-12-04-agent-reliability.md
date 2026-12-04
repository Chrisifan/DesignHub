# Agent reliability implementation plan

**Goal:** Close the execution, retry, persistence and application lifecycle gaps documented in the [audit](../../verification/2026-12-04-agent-chain-audit.md).

**Architecture:** Keep one task runtime per open library handle, separate configuration refresh from task ownership, persist replayable preparation and output checkpoints, and resume unfinished local stages without repeating paid generation. Apply bounded provider waits and a shared generation queue. Stop and drain tasks before releasing a library lease. Preserve explicit remote-result-unknown semantics where no cancellation/status protocol exists.

**Stack:** Existing Electron, TypeScript, React, JSON task storage, managed assets. No new dependencies. Preserve unrelated workspace changes; no paid requests or automatic commits.

- [x] Convert audit reproductions to required behavior and verify failures.
- [x] Keep unique library service/runtime across settings and credential changes; route list/recovery through it.
- [x] Persist preparation input and imported attachment IDs; replay incomplete preparation during explicit retry.
- [x] Persist generated outputs and stable design IDs as checkpoints; resume review/publication after failure or restart, using idempotent publication.
- [x] Add provider phase deadlines, review timeout fallback, global cancellable generation concurrency, and remove unsafe automatic 524 resubmission.
- [x] Drain task executions before library release on switch, close and quit; prevent new submissions during drain.
- [x] Unify model image preparation and attachment size policy; expose actionable retry/error states.
- [x] Run unit/integration failure cases, typecheck, targeted lint, build and native Electron flows; record actual limits.

Scope: strengthen the existing drawing agent. Remote provider cancellation/query and a general model tool dispatch loop require protocols beyond the current provider integration and remain explicit capability boundaries.
