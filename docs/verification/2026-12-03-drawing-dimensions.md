# Drawing size adaptation

The reported title-board edit used original-size mode and a 1611 × 603 input. The image endpoint succeeded, but local aspect validation rejected the returned raster. Old task logs did not capture its actual dimensions.

Drawing normalization now accepts aspect deviations up to 2%, alongside the existing pixel-rounding allowance, and fits the complete result into the exact target dimensions without clipping. Masked and pixel-preserving tools keep their stricter validation.

For drawing edits with an aspect ratio wider than 3:2 or taller than 2:3, when the target follows the source aspect, the source is fitted into a 1536 × 1024 or 1024 × 1536 transport canvas with known padding. The model is instructed to edit only the artwork at its fixed coordinates and return the complete transport canvas. Normalization removes only the known padding and restores the original target dimensions. The same preparation and restoration apply to the optional automatic correction. No additional generation call is introduced by adaptation. This cannot guarantee every provider preserves the artwork coordinates; the existing visual review still checks the result.

Clearly incompatible results still fail before output persistence. The task slot now stores numeric target, actual and transport-frame dimensions, validated on disk load and visible in the error message. The process also states the resolved final dimensions. No old failed task was automatically resubmitted and no user source image was changed.

Validation:

- 138 tests passed across 12 unit/integration suites.
- Exact 1611 × 603 and 603 × 1611 transport round trips restore dimensions and edge pixels; small ratio drift succeeds, square-versus-wide output fails with diagnostics, and existing masked-tool geometry checks remain passing.
- Temporary-library integration covers original wide editing, automatic correction, mismatched provider output, unchanged source bytes, final asset metadata, task association and diagnostics after reload.
- Two browser tests passed for detailed size errors, resolved dimensions in the process and existing streaming/Tooltip behavior.
- One Electron regression passed against a local fixture provider for generation, editing, review and history recovery.
- TypeScript, ESLint, production build, contract scan, documentation links and whitespace checks passed. The existing renderer bundle-size advisory remains.
- Inspected `/tmp/designhub-drawing-dimensions.png`. No live model calls were made.
