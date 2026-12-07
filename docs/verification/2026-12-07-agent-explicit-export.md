# Explicit export requests

The affected run requested only a portrait poster. The planner added export-image and a dependent reply claiming PNG export success, then waited for a directory. Project images had already been saved to the canvas.

The planner now treats the canvas as the default result and receives the current request's export-intent flag. Unrequested export branches and dependent success replies are removed before execution. The export executor separately checks the latest user message before loading or exporting an image, including when an older waiting-input step resumes. Earlier requests and existing directory grants do not authorize a new export. Explicit local-file requests retain existing inspection and directory selection requirements. Questions about exporting, tested negations and quoted poster text do not authorize export.

Validation: regression tests failed before the fix; 8 related service, intent, UI, export, IPC and integration files / 122 tests pass. Typecheck, scoped ESLint, production build and diff whitespace checks pass. Build retains the existing renderer chunk-size warning. Temporary real libraries and deterministic adapters were used; no paid image request or installed-app replacement was performed, and the affected user's run files were not modified.
