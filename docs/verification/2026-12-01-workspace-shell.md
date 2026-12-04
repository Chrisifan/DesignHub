# OhMyGame workspace appearance migration

Scope: reproduce OhMyGame beta.5.11's neutral application surfaces, expanded home navigation / compact project rail, compact panel headers, conversation on the left and canvas on the right. Retain DesignHub's project, generation, image-tool and storage contracts. Sidebar alone uses translucent frosted material, with reduced-transparency fallback.

Acceptance and regression plan (before implementation):
- Project entry automatically collapses navigation, manual toggle works, returning home restores the home preference.
- Existing destinations, recent projects, project actions and account menu remain reachable.
- Chat and canvas have independent scroll/interaction boundaries; layout toggles preserve input, tasks and canvas selection.
- Historical requests/results appear in chronological conversation order; live analysis and generation remain actionable.
- Chat Enter sends and Shift+Enter inserts a line; image attachments and designer/ratio controls remain available.
- Sidebar and chat dividers support pointer and keyboard resizing.
- Inspect home/project at 1440×900, 1280×800 and 1024×720, light/dark, reduced transparency/motion.
- Run focused Studio, ProjectCanvas, ConversationDock and image-tool regression tests, typecheck, lint and build.
- Native material and macOS/Windows titlebar behavior require actual native validation; browser evidence alone does not establish them.

Verification results:
- Focused unit regressions: 223 passed, 3 existing skips, across 12 files. Includes project draft/reference isolation and ignoring stale conversation responses after switching projects.
- Browser regressions: 14 passed covering workspace navigation/layout, analysis and generation, and image-tool workflows. After the final width constraint update, both workspace browser tests passed again, including pointer resizing to the maximum and keyboard resizing at 1024px.
- Screenshots inspected at 1440×900, 1280×900 and 1024×720, light and dark. Home, conversation history, docked panels and expanded/collapsed navigation checked.
- Typecheck, ESLint, production build and documentation link check passed.
- Real macOS Electron smoke test passed using an isolated temporary library/profile and the production bundle. Verified project entry collapse, panel visibility, default cover image loading via file://, transparent document background, reduced-motion visibility and computed sidebar material (`blur(36px) saturate(1.3)`, 64% background alpha).
- Reviewer findings fixed: project-scoped component lifecycle/async guards and responsive divider width. Both defects were reproduced by failing regression tests before the fixes.
- OhMyGame attribution and Apache-2.0 license included in THIRD_PARTY_NOTICES.md and licenses/.

Limits: Windows titlebar/Mica and actual desktop wallpaper blending have not been visually verified. The native screenshot confirms the app contents and computed CSS, not the compositor's wallpaper output. Reduced-transparency fallback is implemented in CSS; the native test ran with that preference disabled.

Reference decision: the user's request to follow OhMyGame takes precedence over the previous shell's floating-canvas appearance. DesignHub's existing generation, storage, designer, attachment and image-tool contracts remain in place.
