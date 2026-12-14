# Settings row layout

## Authorized scope and acceptance

The user requests labels on the left, settings on the right, consistent item/control heights, and shorter General settings without duplicate titles. Apply this to Conversation and search, Appearance, General and suitable Feishu/model-editor fields while preserving the existing sidebar, palette, credential boundaries, persistence and actions.

- Ordinary setting rows: 64px high, aligned label/control columns; text inputs, selects and action buttons: 36px high.
- Appearance: compact keyboard-accessible theme choices, language row.
- General: one title per row; concise version/update status, export directory, compression threshold, operator, connection and diagnostics. Release notes, prerequisites and errors retain enough space outside standard rows.
- Conversation: one field per row; clear search toggle; save/errors remain functional.
- Narrow layouts may stack labels when necessary; no horizontal overflow, hidden controls or cropped error text.

## Verification plan before implementation

Run existing conversation, update, export, image settings, Feishu and LibraryPages behavior tests. Exercise real browser navigation, field alignment and measured equal heights in dark/light themes and at 1280, 600 and 390px widths. Verify keyboard theme/language selection, conversation save, compression persistence and export selection. Inspect screenshots. Run TypeScript, scoped ESLint, renderer build and documentation checks. Record results below after execution.

## Results

- 93 component tests passed across 7 files: ConversationSettings, LibraryPages, AppUpdateSettings, ExportSettings, ProviderImageSettings, FeishuConnectionSettings and ProviderModelManager. Release notes remain readable on request and update downloads still require confirmation.
- 9 browser tests passed across settings rows, model editor/focus, unified settings, export preferences, compression, Feishu and modal behavior. The new layout test first reproduced the old stacked label/control geometry, then passed against the implementation.
- Measured ordinary rows are 64px at desktop and 600px widths, 84px with stacked labels at 390px. Input/select/action controls are 36px; the search switch is 36×22px inside its equal-height row.
- Conversation edits and search toggle persist, theme selection works, export directory changes and compression writes still succeed.
- Screenshots inspected in light/dark themes and at 1280×900, 600×800 and 390×800. Long paths truncate with a full-path tooltip; content scrolls within the dialog.
- TypeScript, scoped ESLint and renderer production build passed. The pre-existing renderer chunk-size warning remains. Whitespace checks passed.
- No desktop/backend/credential or project data behavior changed. No packaging or live-provider checks were needed for this presentation-only revision.

## Compact input width follow-up

Numeric context inputs are capped at 120px and the tool protocol dropdown at 200px, aligned to the right edge. URL/key fields are capped at 280px; ordinary short text, language and theme controls at 240px. The General compression control uses a compact 148px input/unit group. All widths shrink to available space and preserve existing control/row heights. The settings browser test passed with measured numeric/dropdown widths, shared right edges, persistence, equal heights and 600/390px overflow checks. Renderer build, scoped ESLint and whitespace checks passed.

## Uniform input width correction

The user subsequently requested equal widths for all settings inputs. This supersedes the content-dependent widths above: inputs and dropdowns now share a 200px width token, align right, and shrink only when the available column is narrower. The compression MB suffix sits inside the same 200px control; model-editor key controls use an overlay visibility button. Three browser checks passed covering all visible settings input widths, shared right edges, unchanged heights, narrow layouts, persistence and model-editor keyboard focus. Renderer build, scoped ESLint and whitespace checks passed.
