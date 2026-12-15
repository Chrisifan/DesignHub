# Automatic model context and budget policy

The previous default treated a 16,000-token application input budget and 20,096-token operating window as fixed for every model. Seventeen tool definitions alone consumed approximately 10,364 estimated tokens, before system instructions, project references and conversation data. The failed run therefore did not establish the service provider's actual model capacity.

## Identity and capacity

The public catalog in `src/features/providers/model-context.ts` records model identities, API windows, output limits, source URLs and a maintenance date. Matching handles Unicode normalization, case, separators, recognized vendor prefixes, registered aliases, word-order presentation differences and bounded spelling errors across model families. Version numbers and known variants remain significant. Ambiguous and unknown names do not inherit a nearby model's capacity. Only documented dated aliases are registered; arbitrary dates and unknown suffixes are not stripped.

The configured API model ID is never rewritten. `gpt-6.1-sol`, `ChatGPT 6.1 Sol` and presentation variants identify the same catalog model. The [official API page](https://developers.openai.com/api/docs/models/gpt-6.1-sol) reports 1,050,000 context tokens and 128,000 maximum output tokens; hosted ChatGPT/Codex defaults are a separate product setting. GPT-6.2 Sol/Astra additionally declare a separate 922,000-token maximum input, which the policy preserves. Claude 5.5 exact IDs and historical dated aliases were checked against the [official overview](https://platform.claude.com/docs/en/about-claude/models/overview), [versioning guide](https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions) and [deprecations](https://platform.claude.com/docs/en/about-claude/model-deprecations). The catalog includes historical models and makes no availability promise.

Deployment metadata from the existing model-list request takes precedence over catalog capacities. OpenAI-compatible/Anthropic context fields and Gemini input/output token fields are normalized into bounded metadata records; credentials and arbitrary response fields are not retained. Draft discovery is scoped to provider, endpoint and credential, then bound to the saved profile. Endpoint/key changes invalidate old records. Metadata refreshes and configuration edits use a serialized read-modify-write queue to avoid overwriting another profile change.

## Application budget and UI

Automatic mode targets 64,000 input tokens and a 4,096-token output reservation for recognized capable models, with additional safety headroom. Small deployments and separately declared input/output limits constrain both values. Unknown capacities use an explicitly unverified conservative fallback. Customized legacy settings remain manual; the unchanged old default triple is treated as automatic without a destructive migration. Advanced manual settings can override a catalog estimate, while provider-declared hard limits still constrain the effective request.

Conversation settings show the detected identity, match provenance, capacity source, effective limits and a read-only catalog. Provider changes refresh the preview without discarding unsaved settings. The usage meter displays consumption against the application input budget separately from a known model window; manual guesses and fallback windows remain unverified.

One planning session supplies both the adapter and capacity from the same configuration snapshot. Native tools remain the same complete allowlist, with only relevant delivery/research fields repeated in each schema; all tools retain recovery links. Structural compaction removes redundant machine metadata while retaining current instructions and reference identities even when there are fewer than five messages. Older-message summarization budgets the complete serialized payload, including prior summaries and every image ID. Only fully included messages become covered; oversized input/output is rejected rather than silently truncated, and summary output respects the resolved provider reservation.

## Validation

Local regressions reproduce name/variant ambiguity, provider/catalog precedence, unchanged API IDs, metadata normalization and invalidation, configuration write races, legacy/manual budgets, input/output caps, model/source UI, independent budget meters, short-conversation structural compaction, complete history/image coverage and bounded summary calls. They use local adapters and temporary libraries; no paid model requests or live Feishu messages are sent.

The pre-change baseline is `/private/tmp/designhub-context-baseline.json`. The broader Agent regression run retains the same 25 pre-existing failures (including obsolete batched planner protocol expectations), with no new failure names. Focused feature suites, typecheck, lint, production build and documentation/contract checks are recorded by the final integrated verification. Feishu interaction verification is documented separately in [Feishu task interactions](2026-12-14-feishu-interactions.md).

Final integration evidence:

- The component, IPC, provider, model and Feishu integration run passed 263 tests across 33 suites. After the final provider-selection and numeric-version boundary fixes, the affected UI/model suites passed 40 tests and the final focused feature run passed 146 tests. Overlap between these runs is intentional.
- Nine focused planner cases passed. A broader run passed 157 tests with exactly the original 25 failures and no new failure names. The independent provider-mask assertion also reproduces against the unchanged Git HEAD configuration module, outside this feature's changes.
- Typecheck, full lint, all production bundles, documentation links and the V1 contract scan passed. The existing renderer chunk-size advisory remains.
- A read-only evaluation of the currently saved legacy settings and selected `gpt-6.1-sol` produced the catalog identity `ChatGPT 6.1 Sol`, a 1,050,000-token API window and a 64,000/4,096 input/output budget. No provider request was made and no settings file was changed. Static measurement reduced tool definitions from 10,364 to 6,903 estimated tokens; the total fixed reservation is now 8,498 estimated tokens.

Temporary probes and the read-only baseline configuration were removed. Existing uncommitted work was preserved; no deployment, real Feishu message or paid generation was performed.
