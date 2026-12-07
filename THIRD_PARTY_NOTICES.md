# Third-party notices

## ag-psd

Layered PSD export uses [ag-psd](https://github.com/Agamnentzar/ag-psd), Copyright (c) 2016 Agamnentzar, under the MIT license. The full upstream license and additional attribution are included in [licenses/ag-psd-MIT.txt](licenses/ag-psd-MIT.txt).

## OhMyGame interface reference

The workspace layout, neutral surface values and sidebar home icon are adapted from OhMyGame beta.5.11 (commit d6eac678), by WhiteTowerAI.

Source: https://github.com/WhiteTowerAI/ohmygame
License: Apache License 2.0; a copy is included at [licenses/ohmygame-Apache-2.0.txt](licenses/ohmygame-Apache-2.0.txt).

DesignHub adapts the reference for its own navigation, image canvas and generation workflow, with a translucent sidebar. Sidebar grouping, compact project rows, titlebar toggle placement and rail geometry also follow this reference. Modified/adapted files: src/app/studio/StudioSidebar.tsx, src/app/studio/workspace-shell.css, src/app/studio/project-workspace.css, public/icons/house.svg.

The drawing agent's durable turn, activity timeline and artifact-linking design also references OhMyGame's src/daemon/agent.ts, src/shared/turns.ts and src/renderer/agent-timeline.tsx. DesignHub implements its own image-focused runner using the existing task runtime and provider adapters; it does not bundle OhMyGame's coding runtime.

## OneLoop interface reference

At the user's request, the neutral theme and dialog treatment are adapted from the local OneLoop project (`packages/client-loop/src/styles/index.css` and `components/AppShell.tsx`). DesignHub keeps its existing functionality and dialog implementations. The adapted styles are in src/app/styles/oneloop-theme.css, src/app/styles/oneloop-components.css and the material section of src/app/studio/workspace-shell.css. The subsequent sidebar layout revision follows OhMyGame while retaining this palette and material.

The conversation composer surface, superellipse corners, focus shadow, circular send control and attachment cards are subsequently adapted from OneLoop's `packages/client-loop/src/components/deep-agent/deep-agent.css`. The adaptation uses DesignHub's React composer and existing image, ratio and designer controls in src/app/studio/ConversationDock.tsx, src/app/studio/conversation-dock.css and src/app/studio/project-workspace.css.

The clarification option card above the composer, its numbered choices, recommended badge, custom answer and dismiss/reopen interactions are adapted from OneLoop's `packages/client-loop/src/pages/workflow/DiscoveryQuestion.tsx` and question styles. Modified files: src/app/studio/DrawingQuestion.tsx, src/app/studio/ProjectCanvas.tsx and src/app/studio/project-workspace.css.

The conversation progress treatment also follows OneLoop's `components/ai-elements/reasoning.tsx`, `components/ui/trace.tsx` and `pages/workflow/ProjectWorkspace.tsx`: separate process and answer text, collapse the process when the answer starts, retain manual expansion, and deliver live updates through events. DesignHub retains its own public progress data, tool runtime and message renderer in src/app/studio/ConversationRunMessage.tsx and src/app/studio/use-design-conversation.ts.
