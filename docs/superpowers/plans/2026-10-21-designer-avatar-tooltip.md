# Designer Avatar Tooltip Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show designer avatars without inline names in the home inspiration rail, reveal localized identity on hover/focus, and remove the native tooltip duplication from shared icon buttons.

**Architecture:** Keep each home designer item as the existing button and wrap it with the shared `Tooltip` using `asChild`, passing localized name and signature as the tooltip content. Keep accessible button names and selection behavior. Remove `title` from shared `IconButton`, leaving its existing portal Tooltip and `aria-label` intact.

**Tech Stack:** React 19, TypeScript, Vitest, Testing Library, existing shared Tooltip component.

---

### Task 1: Make home designer rail avatar-only with profile Tooltip

**Files:** `src/app/studio/HomeDesignerRail.tsx`, `src/app/studio/studio-home.css`, `src/app/studio/HomeDesignerRail.test.tsx`

- [ ] Add tests: avatar-only button content; hover and keyboard focus show localized name and signature; click opens profile; selected state and archived hiding stay intact.
- [ ] Run `pnpm exec vitest run --config vitest.config.ts src/app/studio/HomeDesignerRail.test.tsx` and confirm new assertions fail against current behavior.
- [ ] Wrap each existing button in shared `<Tooltip asChild>` with localized name and signature; preserve its aria-label, click handler and selection marker; remove inline name/signature markup and obsolete text styles; make the button a compact avatar target.
- [ ] Rerun the same focused test and confirm it passes.

### Task 2: Remove native title duplication from shared icon buttons

**Files:** `src/app/studio/ui.tsx`, `src/app/studio/ui.test.tsx`

- [ ] Extend IconButton coverage to retain its accessible name, omit the native `title`, and show the application Tooltip on hover.
- [ ] Run `pnpm exec vitest run --config vitest.config.ts src/app/studio/ui.test.tsx` and confirm the title assertion fails against current behavior.
- [ ] Remove only `title={label}` from `IconButton`; retain the shared Tooltip, aria-label and data attributes.
- [ ] Run `pnpm exec vitest run --config vitest.config.ts src/app/studio/HomeDesignerRail.test.tsx src/app/studio/ui.test.tsx src/app/studio/Tooltip.test.tsx`, `pnpm typecheck`, and ESLint on the four changed TypeScript files. Confirm all checks pass.
