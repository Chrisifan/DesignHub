# Project-scoped design Agent

Date: 2026-12-04. Status: accepted; opt-in and separate-entry interaction superseded by [ADR 0032](0032-conversation-is-the-design-entry.md).

The approved upgrade introduces an opt-in Design Agent within the project image canvas. A durable run owns its goal, linked steps, immutable image outputs, usage reservations, approvals, evidence and acceptance. It reuses existing model tasks and image tools instead of adding an unrestricted shell, browser or plugin execution platform. Native tool calls and structured actions are explicit connection modes; neither silently falls back after a provider error.

Reserve usage and persist recovery information before dispatching billable work. Restart pauses unfinished work; unknown provider outcomes require an explicit retry decision unless a saved result can be recovered locally. Provider query, cancellation and idempotency are advertised only when the transport implements them. Automatic image correction is bounded per source image. Preserve imperfect output, and require a passed inspection or recorded manual acceptance before export.

Project memory distinguishes quoted user requirements from candidate inferred preferences. Optional Tavily search uses a separate OS credential and attributed, untrusted evidence. Local OCR supplies exact-text evidence independently of visual judgment. These choices make partial completion and unavailable provider facts visible while preserving the existing direct drawing workflow.

See the [implementation ledger](../superpowers/plans/2026-12-04-design-agent-upgrade.md), [dependency record](../research/2026-12-04-design-agent-dependencies.md) and [verification record](../verification/2026-12-04-design-agent-upgrade.md).
