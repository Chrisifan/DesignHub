# Client Online Update Implementation Plan

> Execute inline in the current checkout, preserving existing uncommitted feature work. Use test-driven-development and verification-before-completion. No deployment or Git operations are part of this task.

**Goal:** Self-hosted whole-client updates for macOS arm64/x64 and Windows x64.

**Architecture:** Electron Forge packages feed Electron's native autoUpdater. A typed main-process service separates discovery from download and installation. A guarded IPC boundary and renderer save preparation prevent update-triggered restarts during work.

**Tech Stack:** TypeScript, Electron Forge/Squirrel, React, Vitest, Playwright, static HTTPS hosting.

**Spec:** [Approved design](../specs/2026-12-03-client-online-update-design.md).

## Constraints

- Build-time HTTPS origin; missing configuration disables networking.
- Stable newer versions only; feeds and packages scoped by platform, architecture, and immutable version.
- Preserve current tasks, project files, credentials, and unrelated working-tree edits.
- No byte progress or cancel claims unsupported by native autoUpdater.
- Native signed installation acceptance remains a separately documented deployment prerequisite.

## Task 1: Discovery and native update service

- [ ] Add failing tests for invalid configuration, malformed manifests, version ordering, feed mismatch, duplicate downloads, events, and failed or blocked installation.
- [ ] Implement `src/features/updates/model.ts` and `src/desktop/updates/service.ts` with injected fetch/native/readiness dependencies.
- [ ] Run focused tests and correct observed failures.

## Task 2: Safe lifecycle and IPC

- [ ] Test a work gate that tracks IPC operations, fences new requests during installation, and retains failed-save evidence.
- [ ] Add trusted update IPC handlers; integrate one update service in `main.ts` and typed preload methods in `contracts.ts`/`preload.ts`.
- [ ] Add batch scheduler readiness and persistence flushing, model-task checks, and Squirrel setup-event handling.
- [ ] Verify trusted/untrusted frames, no-library operation, and restart races.

## Task 3: Settings controls and renderer saves

- [ ] Test available/downloaded/error/disabled UI and preparation failure.
- [ ] Add `AppUpdateSettings.tsx` using existing settings styles and bilingual copy. Poll only while Settings is mounted.
- [ ] Add renderer preparation registry and integrate queued canvas layout saves before installation.
- [ ] Inspect Settings in the browser at desktop and narrow widths.

## Task 4: Release artifacts and hosting

- [ ] Test the release-preparation script against temporary real artifact fixtures, including invalid feeds/packages.
- [ ] Generate versioned discovery/native feeds and SHA-256 deployment manifests. Configure signing/notarization and a three-target Forge make workflow without live publishing.
- [ ] Document build configuration, static hosting, atomic publication, signing secrets, and first manual installation.
- [ ] Record the changed product boundary in an ADR and CONTEXT.md.

## Task 5: Verification

- [ ] Run focused update and affected regression tests, typecheck, lint, build, contract scan, and docs link checks.
- [ ] Run browser update settings coverage and record exact results and outstanding native installation prerequisites.
- [ ] Review changed files for secret exposure, restart races, and preservation of existing work.
