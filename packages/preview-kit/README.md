# @openfairygui/preview-kit

Framework-agnostic, zero-DOM utilities shared across FairyGUI visual previewers and editors (such as FairyGUI Maker and FairyGUI Editor Online):

- **Bounds & Hit-Testing** (`bounds.ts`): `pivotAsAnchor`-aware visual local rects, 4-corner global stage AABBs (with detached-node fallback), GearDisplay / GGroup / stage-attachment visibility checks, `scrollRect`-clipped `globalToLocal` hit-testing, and root stage layout transforms.
- **Canvas Manipulation Math** (`canvas-interaction.ts`): drag/snap, directional & group resize, alignment & distribution, custom rows/columns/table arrange, rotation & group rotation, pivot adjustment, polygon editing, marquee selection, and keyboard nudge.
- **Gear Preview Evaluation** (`gear-preview.ts`): pure UAM Controller page resolution and Gear visual override evaluation (`display`, `display2`, `xy`, `size`, `look`, `color`, `text`, `icon`, `fontSize`, `animation`).
- **Timeline Path & Transition Evaluation** (`timeline-path.ts`, `transition-preview.ts`): FairyGUI path/custom-ease parsing & serialization, easing curves, track grouping, and frame-accurate Transition override evaluation.
