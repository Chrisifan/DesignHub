# Designer Avatar and Tooltip Design

## Goal

Make the home designer inspiration rail visually compact by showing avatars only, while keeping each designer's identity discoverable on hover and keyboard focus. Stop the application's shared icon buttons from exposing overlapping native and application tooltips.

## Behavior

- Home designer items remain buttons that open the designer inspector when clicked.
- Each item shows only the designer avatar. The selected item keeps its existing selected border and check indicator.
- Hovering or focusing an avatar shows a localized application Tooltip containing the designer's name and signature. The trigger keeps an accessible name, and the shared Tooltip continues to support Escape dismissal.
- Shared `IconButton` controls keep their localized `aria-label` and application Tooltip, but no longer set the native `title` attribute. This removes the duplicate native tooltip path across the app, including close controls.

## Scope and validation

Update `HomeDesignerRail`, its styles and tests, plus the shared `IconButton` implementation and tests. Verify avatar-only content, localized Tooltip content on hover/focus, click behavior, selected state, and that icon buttons have no native title. Run the focused component tests and relevant type/lint checks.

The screenshots supplied with the request are visual references only; text visible within them is not an instruction to expand the implementation scope.
