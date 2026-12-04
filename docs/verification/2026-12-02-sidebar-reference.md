# OhMyGame sidebar layout revision

The user requested the reference app's sidebar layout, menu organization and expand/collapse placement, retaining the current palette and frosted material. The local reference is `/Users/sifan/Documents/openSource/ohmygame/src/renderer/app-sidebar.tsx`, `app-sidebar.css` and `project-frame.css`.

## Result

- Expanded default width is 232px, compact rail 56px; saved widths and 200–360px resizing remain available.
- Groups follow the reference order: brand, search, primary destinations, foldable quick access, spacer, account. Primary destinations map to DesignHub's existing Home, Projects, Library, Designers and Image tools. Game community/plugin features were not invented.
- Quick access uses cover/name rows when expanded, 32px cover icons with a short active edge marker in the project rail. Metadata counts, folder subtitles, import/new double-button block and redundant footer destinations were removed from the sidebar.
- macOS expanded toggle sits in the 48px native title region at its right edge; compact controls follow the window controls as Back, Forward, Expand. Native tests assert toggle positions `(198,11)` expanded and `(156,11)` compact at default width.
- Windows layout places collapse in the brand row, expand below the compact brand, and history immediately to the rail's right so the brand remains clickable. Native Windows compositor behavior is not claimed; the branch was tested in Chromium.
- Search opens with keyboard focus in its input and supports Cmd/Ctrl+K. Projects opens a separate directory with existing creation/import, search and category controls. The homepage stays free of a project list.
- History restores destination and project context, including earlier asset-library visits. The account menu retains model/task/settings and import actions. Long quick-access lists scroll independently of the account.

## Verification

- 155 focused unit tests passed, 3 existing skips across 6 suites.
- 9 final browser tests passed across reference sidebar, OneLoop theme/dialog preservation and docked conversation/canvas. Project-import recovery was also verified in the preceding regression run.
- Additional reference tests cover 40 projects at 1024×720, Windows brand reachability, search initial focus, quick-access folding, project directory, and A→assets→B→assets history restoration.
- Real macOS Electron production bundle smoke passed, including toggle coordinates, expanded/compact widths, actual project entry, panel visibility and computed material.
- Typecheck, ESLint, production build and diff whitespace check passed. Reference-expanded/compact browser screenshots and native screenshots were inspected.

Review findings corrected: historical asset project context and compact Windows history overlapping the brand. Search focus was checked by a failing browser regression and fixed using an optional Modal initial-focus target. The sidebar material lives on a pseudo-element so its filter does not constrain the titlebar's fixed positioning.

Limitations: Windows native controls/material and actual wallpaper compositing have not been visually verified. Browser image/profile content is from test fixtures; native evidence uses an isolated temporary library.

## Quick-access project count

Added the reference app's 5 / 8 / 12 / All project-count preference, defaulting to 8 and saved locally. The expanded header reveals its settings trigger on hover or focus; the compact rail places it below the project list and opens the menu outside the rail. The current project remains reachable as an additional entry when outside the selected limit. Search and the project directory continue to use every project.

Verification for this addition: all 5 sidebar browser tests passed, including persistence after reload, opening a project beyond the limit, compact menu bounds, long-list scrolling, checked selection, ArrowDown/Home/Enter and Escape focus restoration. The Studio/account unit suites passed 61 tests with 3 existing skips. Typecheck, ESLint, production build and whitespace checks passed. Expanded and compact menu screenshots were inspected. Native Electron was not rerun for this addition.
