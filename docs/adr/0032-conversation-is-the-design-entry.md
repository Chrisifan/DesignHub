# Conversation is the design entry

Date: 2026-12-05. Status: accepted.

The user requires every design request and subsequent change of direction to happen through the existing conversation composer. Remove the separate Design Agent panel, opt-in checkbox, task-goal form and remaining-requirements form introduced during ADR 0031 implementation. Durable runs remain an internal execution and recovery mechanism. Ordinary messages start or continue them; progress, output images, inspection, consent, masks, export selection and remembered requirements appear as conversation replies. Model/tool/search configuration belongs in Connections.

A guidance message immediately invalidates in-flight planning. An already dispatched tool keeps its output and reaches a safe boundary before replanning, so guidance does not automatically repeat paid image calls. Explicit Stop retains local cancellation and unknown-result semantics. Persist user messages and step-to-message ownership to preserve conversation history across guidance and restart. This supersedes ADR 0031's opt-in and separate-entry interaction, while retaining its scoped tools, budgets, immutable images, acceptance and recovery boundaries.

See the [implementation plan](../superpowers/plans/2026-12-05-conversation-design-workflow.md) and [verification](../verification/2026-12-05-conversation-design-workflow.md).
