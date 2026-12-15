# Agent loop hardening

The runtime now separates execution completion from visual or source acceptance. A saved image can finish execution with unverified quality. A failed action remains in history when a validated successful retry supersedes it; resume does not replay recovered work. Existing runs remain version 1, and all added fields are optional.

## Runtime rules

- Every planner protocol repair reserves and persists a reasoning call before sending another provider request. Failed sent calls stay counted. The allowance is checked independently for every repair and context retry.
- Three consecutive locally rejected plans pause execution, including unknown tools, invalid dependencies, malformed arguments, and invalid delivery declarations. Effective tool execution clears the counter, and new user messages reset it. Restart retains the current counter. Existing two-failure web guards remain active. Review-only requests report findings without starting paid corrections; automatic correction requires an explicit correction request or current image-producing work.
- Image edit deduplication compares normalized parameters and tool identity within a source lineage. Different operations can run sequentially. Repeating a successful operation on its original input reuses its saved output once without a new image call; applying it again to its own output pauses for guidance. Failed-inspection correction and unknown-result approval rules still apply.
- Corrupt evidence checkpoints are isolated per run. Writable libraries quarantine corrupt files; read-only libraries only report diagnostics. Missing or invalid evidence cannot justify a source acceptance check or verified export. Other runs still start normally.

## Delivery contract and recovery metadata

A current request can have an optional `delivery` contract with a message ID, expected file count, mode (`create`, `edit`, or `review`), and stable output slots containing IDs, briefs, and optional source asset IDs. The current user file quantity takes priority over composer defaults. Character numbers and subjects within a picture do not define file counts. Requests above eight files require batching guidance before image dispatch.

Native tool calls can include these optional `_meta` values:

- `delivery`: `{ expectedImageCount, slots: [{ id, brief, sourceAssetId? }] }`, declared before the first image operation to distinguish independent files or edit targets. All source assets must belong to the project. Once image work is dispatched, this contract cannot change.
- `deliverySlotId`: binds an image operation to its requested output. Corrections replace that output; an inspection does not add another file. A reviewed source that already meets the requested criteria can satisfy its existing review slot without regeneration.
- `logicalActionId`: identifies one research goal across different queries.
- `recoveryOf`: refers to a failed step in the same request. Recovery requires the same logical goal and operation target; changed search queries require a matching logical action ID.

Steps may also store `reusedFrom` for cached operation results. References to reused outputs continue to support inspection and export. New fields are validated on persistence and restoration; old records without them remain readable. Slot accounting is reconstructed only when an old request is explicitly resumed, and does not regenerate existing images.

Every final reply, plain-text conclusion, or empty-plan completion passes the same delivery gate. Missing slots are returned to planning. Two premature conclusions without new output pause with the missing quantity shown in the UI. Existing artifacts are retained. Budgets remain 10 searches, 20 source reads, 96 reasoning requests, eight image calls, and one correction per image by default; ordinary tool counts are not enforced by default.

## Verification

The focused suites cover the seven original audit scenarios, protocol repair charging, edit deduplication and alias export, invalid-plan bounds and reset, quarantine in writable and read-only libraries, independent target binding, output quantity, branching sizes, current-request recovery, old-run restoration, IPC authorization, and separate execution/quality UI messages. Provider interactions use local stubs; no paid live-model requests are needed.

Run the agent runtime, delivery, service, storage/recovery, IPC, and conversation component tests, followed by typecheck, lint, production build, and contract checks. Compare full-suite failures against the recorded pre-change baseline rather than treating old protocol/UI fixture failures as new regressions.
