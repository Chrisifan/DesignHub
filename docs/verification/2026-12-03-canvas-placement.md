# New image placement around moved artwork

Automatic canvas placement now reserves the actual saved/current positions of existing images before adding work. A new task starts below occupied image bounds rather than the original row layout. Outputs in the same task append beside existing row members; anchored editing results search for free space beside their source. New items check every occupied rectangle and move past blockers, preserving existing/manual positions instead of shifting neighbors.

Spacing scales with the larger image dimension: same-task gaps are at least 24 canvas units or 6% of the larger image edge; different-task gaps are at least 48 units or 12%, rounded upward. Explicit gap options for standalone layout callers remain supported. Existing manually positioned items are authoritative; this change does not rearrange an intentional manual layout or retroactively repair overlaps between existing images.

A completed image's own position now takes priority over its obsolete placeholder alias. New replacements can reuse a reserved placeholder when clear and check their actual dimensions against neighboring images. The initial canvas no longer treats computed fallback coordinates as user-authoritative positions. Generation polling and reload keep resolved output positions stable.

Validation:

- 131 related tests passed across ProjectCanvasStage, ProjectCanvas, output ordering and project metadata.
- Tests cover moved/negative coordinates, same-task and different-task spacing, anchored collision avoidance, preserving manual results, oversized replacement dimensions, temporary-position immutability, partial completion, viewport stability and persistence.
- Browser regression scenario passed: drag a real canvas image 450 units right and 1000 down; create two new placeholders; finish the second output before the first; verify all old coordinates, batch spacing and cross-task clearance; reload and verify all five positions.
- Four related browser regressions for workspace layout and drawing intent also passed.
- TypeScript, ESLint, production build and whitespace check passed. Existing build bundle-size advisory remains.
- Screenshots inspected: /tmp/designhub-placement-pending.png and /tmp/designhub-placement-results.png. The green images are local fixtures; no paid generation was used.
