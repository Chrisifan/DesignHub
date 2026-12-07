# Conversation design workflow verification

Date: 2026-12-05.

## Current interaction

Use the existing conversation composer on the home screen or inside a project. Requests, attached images and selected canvas references go to the same project conversation. There is no separate Design Agent panel, enable switch, second task goal or remaining-requirements form.

Send a message while planning to change direction immediately. Send during a dispatched image/tool operation to persist guidance; the current operation finishes once, its output is kept, and the remaining plan is replaced before the next operation. The Stop control beside Send explicitly cancels local execution; remote cancellation and billing remain provider-dependent. Restart restores conversation history and pauses unfinished work for explicit continuation.

Progress, image results, inspection details, budget/rights/unknown-result decisions, masks and export folder requests appear within the assistant's replies. Earlier replies and images stay with their original user message. Remembered requirements are available in a compact reply disclosure with their source quotes. A new send never implicitly approves higher usage, unknown-result retries, watermark rights or unverified export.

Connections contains **Conversation and search** configuration for native/structured tools, input/output context limits and optional Tavily. The obsolete persisted enabled field is compatibility-only and does not gate chat.

## Acceptance and observed verification

- [x] Existing composer sends design requests without a standalone mode or second form.
- [x] Runtime tests cover planning interruption and safe-boundary guidance without repeated image dispatch, stop/write races, history recovery, message ownership and read-only scope.
- [x] IPC tests cover trusted frames, current library/project, attachment ownership, queued messages, composer defaults and update fences.
- [x] UI tests cover sends while running, Stop, old/new chronological history, separate reply ownership, mask drawing, explicit approvals, inline export selection, memory CRUD and Connections settings.
- [x] Electron test sends a request through the rendered composer, submits guidance while one image request waits, verifies the obsolete plan never runs, checks BLUE POSTER with local OCR, exports 800×400 PNG through inline folder selection, and restores both user messages after reload. Exactly one image request is observed.
- [x] Final verification totals and screenshot review recorded below.

Earlier complete repository checks had six unit/integration failures (radius/layout contracts and provider inpaint expectation) and 44 browser E2E failures. Their full baseline remains in the [previous record](2026-12-04-design-agent-upgrade.md). They are not silently treated as passing. Live provider quality, live Tavily, Windows, signing/notarization and the 60-observation quality evaluation remain unverified.

[Plan](../superpowers/plans/2026-12-05-conversation-design-workflow.md) · [Decision](../adr/0032-conversation-is-the-design-entry.md)

## Final verification results

| Check | Result |
| --- | --- |
| Full unit/integration, final tree | 255 files; 1613 passed, 6 failed, 3 skipped |
| Runtime/service/UI/IPC focused run | 234 passed across 12 files; subsequent final service/runtime/history/hook 93/93 and Connections/LibraryPages 64/64 passed |
| Affected browser regression | 8/8 passed: drawing process, existing drawing, default count, composer and Connections layout |
| Source Electron regression | 3/3 passed: unified conversation, existing drawing, cancellation |
| Final source conversation workflow | 1/1 passed, including Connections drawer |
| Final packaged conversation workflow | 1/1 passed, including local OCR, safe guidance, export and Connections drawer |
| TypeScript, full ESLint, contract scan, docs links and whitespace | Passed |
| Production build and macOS arm64 package | Passed; large renderer chunk warning remains |

The final unit/integration failures are exactly the earlier three radius cases, two layout cases and one provider inpaint capability expectation. Browser full-suite failures from the prior record were not reclassified as green; the eight affected browser cases passed separately. No real paid provider, live Tavily, Windows, signing/notarization or 60-run quality claims are made.

Temporary command evidence: `/tmp/designhub-conversation-final-regression.json`, `-final-focused.log`, `-final-tests.json`, `-drawer-green.log`, `-e2e.log`, `-final-native.log`, `-final-screen-native.log`, `-packaged-native.log`, `-final-build.log`, `-package.log`. The app is `out/DesignHub-darwin-arm64/DesignHub.app`.

## Visual review

Inspected real Electron screenshots at the existing desktop viewport and 1024×720, in light and dark themes. One conversation history and composer remain beside the project canvas. Prior-turn results stay with their message; current inspection/export/memory disclosures do not create a second workflow. Tool names on image cards use readable bilingual labels, and long export file names are shortened with the full path retained in a title. Inputs and scoped confirmation actions remain reachable at 1024px. The Connections drawer's conversation/search section is visible and editable. No new design direction or shell was introduced; this change follows the existing app.

Screenshots: `/tmp/designhub-conversation-native-light.png`, `-native-dark.png`, `-native-1024.png`, `-settings.png`. These are temporary review evidence, not durable release artifacts. Canvas panning may leave a larger output partly outside the viewport; this is the existing navigable canvas behavior.

## Direction-guidance completion follow-up

The rendered Electron test now changes direction twice in one conversation: it submits “Create red product poster”, sends “Change direction: use blue instead of red” while the first planner response is held, then sends the 800×400/text/export requirements while the single image request is held. It verifies that neither the late red plan nor the old 600×300 step executes, that the latest instructions reach the next planner request, that all three messages persist, and that one generated image is inspected, exported and restored after reload. This test passed with the local fixture provider; real-provider semantic quality is still separate.

Two additional regression cases first failed and then passed for leaving and reopening the same project during attachment import or message acknowledgment. Submission-generation checks now discard those old callbacks, preventing stale guidance from posting or changing the reopened conversation.

Follow-up verification: 147 tests passed across conversation hook, runtime, composer and ProjectCanvas; TypeScript, full ESLint, build and whitespace checks passed; Electron planning-and-generation guidance scenario 1/1 passed. Evidence: `/tmp/designhub-steering-scope-red.log`, `-focused.log`, `-build.log`, `-native.log`. Earlier full-suite failures listed above remain open.

The refreshed macOS arm64 package also passed this exact planning-and-generation guidance scenario (1/1). Packaging exited 0; packaged test evidence is `/tmp/designhub-steering-package.log` and `/tmp/designhub-steering-packaged-native.log`. No commit, push or live paid provider call was performed.
