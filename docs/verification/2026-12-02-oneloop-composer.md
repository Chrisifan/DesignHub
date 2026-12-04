# OneLoop conversation composer adaptation

At the user's request, the home and project conversation composers follow the local OneLoop `packages/client-loop/src/components/deep-agent/deep-agent.css` surface and control treatment.

The shared React composer uses the reference's 24px rounded surface (38px superellipse where supported), raised neutral background, subtle border, floating shadow, stronger focus shadow, 14px/24px input type, 32px circular send button and 180×54px attachment cards. The input grows from 60px to 240px, then scrolls. Attachment, ratio and designer controls sit at the left; send stays at the right. The project composer is centered with a maximum 680px input width and fits a 300px conversation pane. Existing image paste/drop, preview/removal, ratio/designer selection and Enter/Shift+Enter/IME behavior remain connected to DesignHub's implementation.

Removed the previous animated border code and its obsolete source-string/focus-state tests. Removed shell overrides that flattened the composer and made the send control rectangular. No dependencies were added. Model runtime, permission modes, context accounting and other OneLoop agent capabilities are outside this interface adaptation.

Validation:

- Two composer browser regressions passed: home growth/shrink, attachment preview/removal, ratio selection, light/dark themes, 300px pane menu visibility and conversation-only layout.
- Four workspace/handoff browser regressions passed: message submission, chronological conversation display, layout switching, canvas tools, project shell and import recovery.
- 103 tests passed across ConversationDock, HomeConversationComposer and ProjectCanvas unit suites.
- Real macOS Electron production-bundle smoke passed, including home/project circular send controls, actual input growth, sidebar material and native titlebar coordinates.
- Typecheck, ESLint, production build, documentation links and whitespace checks passed.
- Home light/dark, compact project and wide conversation screenshots were inspected. Browser content uses isolated fixtures; native checks use a temporary profile and project library.

Windows native rendering was not inspected. No live model requests were required for this visual adaptation.
