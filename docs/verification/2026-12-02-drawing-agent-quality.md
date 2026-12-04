# Drawing agent planning, checking and clarification options

Implemented automatic internal planning using the configured conversation profile, followed by image generation/editing using the image profile. Plans persist action, public summary, acceptance checks and image roles. Discussion replies and essential clarification complete without image generation. Clarification includes 2–4 choices, shown above the composer using the OneLoop reference. Users select then send, write a custom reply, skip or dismiss/reopen. Failed submission preserves the choice; dismiss/reopen preserves the current answer. Saved question/answer turns restore from task storage. Unsubmitted selection is local UI state and resets on full reload.

The generated image and up to eight source references are checked with the configured vision capability. A concrete mismatch triggers at most one image edit and one further check. The final image remains available with passed, needs-review or unverified status. A correction failure retains the first image and issues; a review failure preserves the image as unverified. Checking is model judgment, not independent factual verification. No web research is integrated.

Planning and generation use task cancellation plus attempt guards. Tests cover late planning/review results, immediate retry, reference context after an answer, chosen original dimensions, invented asset rejection, discussion, bounded correction and fallback preservation. Image results retain the task/canvas provenance. Production factory always enables planning; the service's optional reasoner hook retains compatibility for existing direct-generation callers and tests. The conversation and image profiles must both be configured. Review failures remain visible without dropping generated outputs.

Quota code insufficient_user_quota is retained in safe task metadata. Quota failures show a specific action; unspecified HTTP 403 records advise checking quota and model access without asserting a proven cause.

## Validation

- 269 related unit/integration tests passed across 25 suites.
- Six browser regressions passed: drawing process and output linking, clarification placement and reload, custom answer and failed send, composer and workspace layout.
- One Electron test passed against a temporary library and local HTTP provider. Verified request order: chat plan, image generation, vision check, follow-up chat plan, image edit, vision check; verified reload and canvas associations.
- TypeScript, ESLint, production build and git diff whitespace check passed.
- Documentation link check passed before adding this report; checked again after recording it.
- Build retains the existing bundle size advisory.

Visual inspection: /tmp/designhub-question-options.png. Test image is a local green fixture; no paid generation requests were submitted. Real-provider image quality and factual identity accuracy were not measured by these deterministic tests.
