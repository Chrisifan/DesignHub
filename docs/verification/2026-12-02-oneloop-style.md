# OneLoop theme, dialogs and project navigation

User request: adopt the palette, dialog style and left sidebar from the local OneLoop project. Reference files were read from `/Users/sifan/Documents/worklab/OneLoop/packages/client-loop/src/styles/index.css`, `components/AppShell.tsx`, `components/ui/dialog.tsx`, and `components/ui/button.tsx`. No OneLoop files were modified.

## Changes

- Map OneLoop's cool neutral light/dark palette into DesignHub's semantic tokens. System appearance and explicit light/dark appearance share the same mapping.
- Sidebar uses OneLoop's 256px default, 56px rail, folder project rows with secondary text/counts, import/new actions, neutral selection, 30px blur and light 65% / dark 70% material tint. Existing saved widths, manual resizing and automatic project-entry collapse remain supported.
- Existing native Modal and Drawer implementations receive OneLoop's 24% black overlay, 8px backdrop blur, 10px ordinary dialog / 14px large dialog radius, neutral surfaces and floating shadow. Connection settings use a viewport-constrained 960×640 maximum. Existing focus, Escape, scrolling, and form behavior remain in place.
- Buttons, inputs and menus use the same neutral theme and compact control geometry. Existing conversation/canvas layout and application functions are retained.
- Read-only libraries disable sidebar import/new actions. Collapsed user menus have a sidebar stacking level above the canvas and below modal overlays.

## Evidence

- 179 unit tests passed, 3 existing skipped tests, across Studio, shared UI, Drawer, user menu, canvas and conversation dock suites. The shared UI tests now simulate the browser Popover API missing from jsdom; no production Select behavior was changed.
- 8 browser tests passed across theme/sidebar/dialog, workspace layout, connection panel layout and project import recovery. The three OneLoop browser tests passed again after adding ordinary rename/new dialog coverage. Checks include system light/dark, explicit light/dark, 1024×720 dialogs, 1440px sidebar, keyboard dismissal, actual collapsed menu clicks and new/import action reachability.
- Image-tool/offline regressions: 7 passed; project import recovery was subsequently rerun successfully after scoping an ambiguous test locator to the project list.
- Real macOS Electron production-bundle test passed: 256px expanded navigation, 56px automatic collapse, docked panes, computed `blur(30px) saturate(1.5)` and `rgba(249,250,251,.65)` material, and reduced-motion visibility.
- Typecheck, ESLint, production build and `git diff --check` passed.

Regression tests first reproduced the old 232px sidebar and 8px settings radius, a system-theme token priority conflict, and a collapsed user menu blocked by the main canvas. All are passing after the fixes.

## Visual review

Seen in one second: project folders and project creation are grouped on the left; conversation and canvas remain the workspace's main content. The modal has one clear title, close action and independent form scroll surface.

Final screenshots inspected: light/dark home, light/dark connection dialog, ordinary dark rename dialog, and native expanded/collapsed sidebar. The source project's neutral selected row, compact folder rows and floating dialog treatment are present. No new sample content was added to production; green image tiles and placeholder profile pictures in browser screenshots are existing test fixtures. The native screenshot uses an isolated temporary local project.

Limitations: Windows native titlebar/material and compositor wallpaper blending have not been visually verified. The reduced-transparency CSS fallback remains implemented; native evidence was captured with that preference disabled. No standalone design-skill inspector score is claimed.
