# @openfairygui/preview-kit

Framework-agnostic, zero-DOM, zero-dependency utilities shared across FairyGUI visual previewers and editors (such as FairyGUI Maker and FairyGUI Editor Online). Runs identically in browsers, Web Workers, sandboxed iframes, and Node.js.

## Installation

```bash
npm install @openfairygui/preview-kit
```

## Modules

- **Bounds & Hit-Testing** (`bounds.ts`): `pivotAsAnchor`-aware visual local rects, 4-corner global stage AABBs (with detached-node fallback compensating for `detachedRoot.pivotAsAnchor`), GearDisplay / GGroup / stage-attachment visibility checks, `scrollRect`-clipped `globalToLocal` hit-testing (including `ScrollPane._maskContainer`), and root stage layout transforms.
- **Canvas Manipulation Math** (`canvas-interaction.ts`): `pivotAsAnchor`-consistent bounds, drag/snap, directional & group resize, alignment & distribution, custom rows/columns/table arrange, rotation & group rotation, pivot adjustment, polygon & regular-polygon editing, marquee selection, and keyboard nudge.
- **Gear Preview Evaluation** (`gear-preview.ts`): pure UAM Controller page resolution and Gear visual override evaluation (`display`, `display2`, `xy` including `positionsInPercent`, `size`, `look`, `color`, `text`, `icon`, `fontSize`, `animation` including `animationName`/`skinName`).
- **Timeline Path & Transition Evaluation** (`timeline-path.ts`, `transition-preview.ts`): FairyGUI `GPath` / custom-ease parsing & serialization (`CurveType`: `0 = CRSpline`, `1 = Bezier`, `2 = CubicBezier`, `3 = Straight`), arc-length weighted path sampling, easing curves (`QuadOut` default), configurable track labels/grouping, and frame-accurate Transition override evaluation (including root-targeted actions, relative motion paths, percentage XY, and repeat/yoyo cycles).

## Usage

```ts
import {
	computeStageRootLayout,
	evaluateComponentGearsForPreview,
	evaluateTransitionAtFrame,
	hitTestFguiObjectTree,
	resolveComponentPreviewControllerPages,
} from '@openfairygui/preview-kit';

const layout = computeStageRootLayout({
	stageWidth: 1280,
	stageHeight: 720,
	designWidth: 1920,
	designHeight: 1080,
	fitMode: 'contain',
	zoom: 1,
	pivotX: 0.5,
	pivotY: 0.5,
});

const activePages = resolveComponentPreviewControllerPages(component, new Map([['state', 1]]));
const gearOverrides = evaluateComponentGearsForPreview(component, activePages);
const transitionOverrides = evaluateTransitionAtFrame(transition, 12, baseNodes, {
	componentSize: component.size,
});
const hit = hitTestFguiObjectTree(rootObject, pointerX, pointerY, (candidate) => candidate.name);
```

## Contracts & Portability

- Runtime display-object interfaces (`FguiObjectLike`, `FguiDisplayObjectLike`, `FguiScrollPaneLike`) are intentionally duck-typed so consumers never pull `fairygui` or `Laya` globals into shared math modules.
- `TransitionBaseNodeLike` accepts both flat runtime shapes (`x`, `width`, `scaleX`, `skewX`, `pivotX`) and nested UAM shapes (`position`, `size`, `scale`, `skew`, `pivot`).
- `TIMELINE_ACTION_TYPE_LABELS`, `getTimelineActionLabel()`, and `groupTimelineTracks()` default to canonical English FairyGUI action names and accept custom label tables / `rootLabel` for localized UIs.
