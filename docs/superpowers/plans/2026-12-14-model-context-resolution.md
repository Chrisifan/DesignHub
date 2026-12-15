# Model context resolution and planner budget

Implement the accepted automatic-capacity plan in the current workspace, preserving earlier uncommitted fixes.

1. Add a public, source-dated model catalog and general name matching. Normalize presentation differences and known vendor prefixes; support aliases and conservative spelling similarity across models. Preserve version and variant identity, report ambiguity, and keep the original API model ID unchanged.
2. Preserve context/output limits supplied by model discovery, scoped to the selected provider endpoint. Resolve capacity from provider metadata, catalog matches or an explicitly unverified fallback. Support automatic budgets and advanced manual overrides; migrate the old default budget to automatic while retaining customized legacy values.
3. Apply the same resolver in the planner and conversation settings. Show the matched model, match method and capacity source, refresh after provider changes, and bound output reservation and input budget by deployment limits.
4. Reduce repeated planner metadata/tool definitions and make necessary project/context data budget-aware. Trigger compaction before exhaustion, including structural fallback when the conversation contains fewer than five messages; preserve current instructions and image identities.
5. Reproduce matching, metadata, migration, planner and UI failures before fixes. Run focused regressions, typecheck, lint, build and documentation/contract checks. Use no paid model calls or real Feishu messages during verification.

GPT-6.1-Sol and ChatGPT 6.1 Sol are the same identity per the user's explicit correction. Capacity requires its own source. Unrecognized suffixes or conflicting variants never inherit a nearby model's limits merely because their names look similar.

## Progress

Tasks 1–5 are complete. Name/metadata/policy/UI regressions were observed red before implementation and are now green. Review additionally corrected full-message summary coverage, provider output limits during summarization, manual capacity provenance, numeric version boundaries, default-provider preview refresh and recovery metadata availability. Feishu approval/input/acceptance parity was added as a separate authorized workstream; its final scope checks include undelivered prompts and independent project routing. Integrated feature tests, typecheck, lint, build, documentation and contract checks passed. The broader Agent suite retains its 25 pre-existing failure names with no new failures; detailed evidence is in the model-context and Feishu verification notes.
