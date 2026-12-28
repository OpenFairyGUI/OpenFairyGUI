import test from 'ava';
import {
	computeStageRootLayout,
	type FguiObjectLike,
	getFguiVisualLocalRect,
	hitTestFguiObjectTree,
	isFguiObjectVisibleOnCanvas,
	readFguiObjectGlobalBounds,
} from '../src/index.js';

interface MockObjectOptions {
	id: string;
	name?: string;
	x: number;
	y: number;
	width: number;
	height: number;
	pivotX?: number;
	pivotY?: number;
	pivotAsAnchor?: boolean;
	scaleX?: number;
	scaleY?: number;
	rotation?: number;
	visible?: boolean;
	internalVisible?: boolean;
	internalVisible2?: boolean;
	alpha?: number;
	attached?: boolean;
	displayedInStage?: boolean;
	displayObjectNull?: boolean;
	scrollRect?: { x: number; y: number; width: number; height: number } | null;
	children?: Array<FguiObjectLike & { id: string }>;
	isText?: boolean;
	fontSize?: number;
}

function createMockFguiObject(opts: MockObjectOptions): FguiObjectLike & { id: string } {
	const pivotX = opts.pivotX ?? 0;
	const pivotY = opts.pivotY ?? 0;
	const pivotAsAnchor = opts.pivotAsAnchor ?? false;
	const scaleX = opts.scaleX ?? 1;
	const scaleY = opts.scaleY ?? 1;
	const rad = ((opts.rotation ?? 0) * Math.PI) / 180;
	const cos = Math.cos(rad);
	const sin = Math.sin(rad);
	const pivotWorldX = pivotAsAnchor ? opts.x : opts.x + pivotX * opts.width;
	const pivotWorldY = pivotAsAnchor ? opts.y : opts.y + pivotY * opts.height;
	const children = opts.children ?? [];
	const displayObject = opts.displayObjectNull
		? null
		: {
				parent: opts.attached === false ? null : {},
				displayedInStage: opts.displayedInStage ?? opts.attached !== false,
				scrollRect: opts.scrollRect ?? null,
			};

	return {
		id: opts.id,
		name: opts.name ?? opts.id,
		visible: opts.visible ?? true,
		internalVisible: opts.internalVisible ?? true,
		internalVisible2: opts.internalVisible2 ?? true,
		alpha: opts.alpha ?? 1,
		x: opts.x,
		y: opts.y,
		width: opts.width,
		height: opts.height,
		scaleX,
		scaleY,
		rotation: opts.rotation ?? 0,
		pivotX,
		pivotY,
		pivotAsAnchor,
		fontSize: opts.fontSize,
		text: opts.isText ? '' : undefined,
		constructor: { name: opts.isText ? 'GTextField' : 'GImage' },
		displayObject,
		numChildren: children.length,
		getChildAt: (index: number) => children[index],
		localToGlobal(ax: number, ay: number) {
			const vx = ax + (pivotAsAnchor ? pivotX * opts.width : 0);
			const vy = ay + (pivotAsAnchor ? pivotY * opts.height : 0);
			const ox = (vx - pivotX * opts.width) * scaleX;
			const oy = (vy - pivotY * opts.height) * scaleY;
			return {
				x: pivotWorldX + ox * cos - oy * sin,
				y: pivotWorldY + ox * sin + oy * cos,
			};
		},
		globalToLocal(gx: number, gy: number) {
			const dx = gx - pivotWorldX;
			const dy = gy - pivotWorldY;
			const rx = (dx * cos + dy * sin) / scaleX;
			const ry = (-dx * sin + dy * cos) / scaleY;
			const vx = rx + pivotX * opts.width;
			const vy = ry + pivotY * opts.height;
			return {
				x: vx - (pivotAsAnchor ? pivotX * opts.width : 0),
				y: vy - (pivotAsAnchor ? pivotY * opts.height : 0),
			};
		},
	};
}

test('bounds: pivotAsAnchor visual rect and global AABB match fairygui-laya coordinates', (t) => {
	const anchored = createMockFguiObject({
		id: 'anchored',
		x: 200,
		y: 150,
		width: 100,
		height: 60,
		pivotX: 0.5,
		pivotY: 0.5,
		pivotAsAnchor: true,
	});
	t.deepEqual(getFguiVisualLocalRect(anchored), { x: -50, y: -30, width: 100, height: 60 });
	t.deepEqual(readFguiObjectGlobalBounds(anchored), { x: 150, y: 120, width: 100, height: 60 });
});

test('bounds: 4-corner rotation AABB and globalToLocal hit-testing reject empty AABB corners', (t) => {
	const rotated = createMockFguiObject({
		id: 'rot45',
		x: 200,
		y: 200,
		width: 200,
		height: 40,
		pivotX: 0.5,
		pivotY: 0.5,
		pivotAsAnchor: true,
		rotation: 45,
	});
	const bounds = readFguiObjectGlobalBounds(rotated)!;
	const expected = (200 + 40) * Math.SQRT1_2;
	t.true(Math.abs(bounds.width - expected) < 1e-6);
	t.true(Math.abs(bounds.height - expected) < 1e-6);
	t.is(hitTestFguiObjectTree(rotated, 200, 200, (o) => o.id)?.targetId, 'rot45');
	t.is(
		hitTestFguiObjectTree(rotated, bounds.x + 2, bounds.y + 2, (o) => o.id),
		null,
	);
});

test('bounds: visibility guards skip GearDisplay-hidden, group-hidden, detached, and GGroup nodes', (t) => {
	const gearHidden = createMockFguiObject({
		id: 'gear_hidden',
		x: 0,
		y: 0,
		width: 400,
		height: 400,
		internalVisible: false,
		attached: false,
	});
	const groupHidden = createMockFguiObject({
		id: 'group_hidden',
		x: 0,
		y: 0,
		width: 400,
		height: 400,
		internalVisible2: false,
	});
	const ggroup = createMockFguiObject({
		id: 'group_node',
		x: 0,
		y: 0,
		width: 400,
		height: 400,
		displayObjectNull: true,
	});
	const visible = createMockFguiObject({ id: 'btn', x: 20, y: 20, width: 100, height: 40 });
	const root = createMockFguiObject({
		id: 'root',
		x: 0,
		y: 0,
		width: 400,
		height: 400,
		children: [visible, groupHidden, ggroup, gearHidden],
	});

	t.false(isFguiObjectVisibleOnCanvas(gearHidden));
	t.false(isFguiObjectVisibleOnCanvas(groupHidden));
	t.false(isFguiObjectVisibleOnCanvas(ggroup));
	t.is(readFguiObjectGlobalBounds(gearHidden), null);
	t.is(hitTestFguiObjectTree(root, 50, 35, (o) => o.id)?.targetId, 'btn');
});

test('bounds: detached authoring fallback projects through detachedRoot', (t) => {
	const root = createMockFguiObject({ id: 'root', x: 50, y: 25, width: 800, height: 600, scaleX: 0.5, scaleY: 0.5 });
	const detached = createMockFguiObject({
		id: 'detached',
		x: 100,
		y: 80,
		width: 120,
		height: 60,
		pivotX: 0.5,
		pivotY: 0.5,
		pivotAsAnchor: true,
		attached: false,
	});
	const bounds = readFguiObjectGlobalBounds(detached, {
		detachedRoot: root,
		allowDetachedFallback: true,
		ignoreVisibility: true,
	});
	t.deepEqual(bounds, { x: 50 + 40 * 0.5, y: 25 + 50 * 0.5, width: 60, height: 30 });

	const detachedGroup = createMockFguiObject({
		id: 'group',
		x: 20,
		y: 40,
		width: 200,
		height: 100,
		displayObjectNull: true,
	});
	t.deepEqual(
		readFguiObjectGlobalBounds(detachedGroup, {
			detachedRoot: root,
			allowDetachedFallback: true,
			ignoreVisibility: true,
		}),
		{ x: 50 + 20 * 0.5, y: 25 + 40 * 0.5, width: 100, height: 50 },
	);
});

test('bounds: scrollRect clips off-screen children and text rect honors enforceTextMinimum', (t) => {
	const offscreen = createMockFguiObject({ id: 'off', x: 10, y: 260, width: 100, height: 40 });
	const list = createMockFguiObject({
		id: 'list',
		x: 0,
		y: 0,
		width: 200,
		height: 200,
		scrollRect: { x: 0, y: 0, width: 200, height: 200 },
		children: [offscreen],
	});
	t.is(
		hitTestFguiObjectTree(list, 50, 275, (o) => o.id),
		null,
	);

	const smallBadge = createMockFguiObject({
		id: 'badge',
		x: 0,
		y: 0,
		width: 14,
		height: 16,
		isText: true,
		fontSize: 12,
	});
	t.deepEqual(getFguiVisualLocalRect(smallBadge), { x: 0, y: 0, width: 14, height: 16 });
	t.deepEqual(getFguiVisualLocalRect(smallBadge, { enforceTextMinimum: true }), {
		x: 0,
		y: 0,
		width: 20,
		height: 18,
	});

	const emptyText = createMockFguiObject({
		id: 'empty',
		x: 0,
		y: 0,
		width: 0,
		height: 0,
		isText: true,
		fontSize: 20,
	});
	t.deepEqual(getFguiVisualLocalRect(emptyText), { x: 0, y: 0, width: 20, height: 26 });
});

test('bounds: computeStageRootLayout compensates non-zero pivot scale offset in contain and fullscreen modes', (t) => {
	const contain = computeStageRootLayout({
		stageWidth: 1008,
		stageHeight: 588,
		designWidth: 1920,
		designHeight: 1080,
		fitMode: 'contain',
		zoom: 1,
		pivotX: 0.5,
		pivotY: 0.5,
		pivotAsAnchor: false,
	});
	t.is(contain.scale, 0.5);
	t.is(contain.visualX, 24);
	t.is(contain.visualY, 24);
	// x + pivotOffsetX = visualX => x = 24 - 0.5 * 1920 * (1 - 0.5) = -456
	t.is(contain.x, -456);
	t.is(contain.y, -246);

	const full = computeStageRootLayout({
		stageWidth: 1280,
		stageHeight: 720,
		designWidth: 1920,
		designHeight: 1080,
		fitMode: 'fullscreen',
		zoom: 1,
		pivotX: 0.5,
		pivotY: 0.5,
		pivotAsAnchor: true,
	});
	t.is(full.targetWidth, 1280);
	t.is(full.targetHeight, 720);
	t.is(full.x, 640);
	t.is(full.y, 360);

	// downAppliedScale scales around the resting pivot without shifting the pivot's on-stage center:
	const pressed = computeStageRootLayout({
		stageWidth: 1008,
		stageHeight: 588,
		designWidth: 1920,
		designHeight: 1080,
		fitMode: 'contain',
		zoom: 1,
		pivotX: 0.5,
		pivotY: 0.5,
		pivotAsAnchor: false,
		downAppliedScale: 0.9,
		panX: Number.NaN,
		panY: Number.POSITIVE_INFINITY,
	});
	t.is(pressed.scale, 0.5);
	t.true(Math.abs(pressed.effectiveScale - 0.45) < 1e-9);
	t.is(pressed.x, contain.x);
	t.is(pressed.y, contain.y);
});

test('bounds: ScrollPane._maskContainer.scrollRect clips off-screen children with margin offset', (t) => {
	const inside = createMockFguiObject({ id: 'inside', x: 20, y: 20, width: 60, height: 30 });
	const clippedTop = createMockFguiObject({ id: 'clipped_top', x: 20, y: 2, width: 60, height: 8 });
	const clippedBottom = createMockFguiObject({ id: 'clipped_bottom', x: 20, y: 210, width: 60, height: 30 });
	const list = createMockFguiObject({
		id: 'scroll_list',
		x: 0,
		y: 0,
		width: 200,
		height: 200,
		children: [clippedTop, inside, clippedBottom],
	});
	list.scrollPane = {
		_maskContainer: {
			x: 10,
			y: 12,
			scrollRect: { x: 0, y: 0, width: 180, height: 176 },
		},
	};

	t.is(hitTestFguiObjectTree(list, 30, 30, (o) => o.id)?.targetId, 'inside');
	t.is(
		hitTestFguiObjectTree(list, 30, 5, (o) => o.id),
		null,
	);
	t.is(
		hitTestFguiObjectTree(list, 30, 220, (o) => o.id),
		null,
	);
});

test('bounds: detachedRoot with pivotAsAnchor compensates root anchor offset', (t) => {
	const anchoredRoot = createMockFguiObject({
		id: 'root',
		x: 500,
		y: 350,
		width: 800,
		height: 600,
		pivotX: 0.5,
		pivotY: 0.5,
		pivotAsAnchor: true,
		scaleX: 0.5,
		scaleY: 0.5,
	});
	// Visual top-left of anchoredRoot on stage is (500 - 400*0.5, 350 - 300*0.5) = (300, 200).
	const detached = createMockFguiObject({
		id: 'detached',
		x: 100,
		y: 80,
		width: 120,
		height: 60,
		pivotX: 0.5,
		pivotY: 0.5,
		pivotAsAnchor: true,
		attached: false,
	});
	// Child visual rect in root space is [40..160, 50..110], scaled by 0.5 from (300, 200) -> [320..380, 225..255].
	t.deepEqual(
		readFguiObjectGlobalBounds(detached, {
			detachedRoot: anchoredRoot,
			allowDetachedFallback: true,
			ignoreVisibility: true,
		}),
		{ x: 320, y: 225, width: 60, height: 30 },
	);
});

test('bounds: hitTestFguiObjectTree isolates root nodeHint, supports getNodeHint and ignoreZeroAlpha', (t) => {
	const emptyChild = createMockFguiObject({
		id: 'empty_text',
		x: 10,
		y: 10,
		width: 0,
		height: 0,
		isText: true,
		fontSize: 12,
	});
	const hitMask = createMockFguiObject({
		id: 'hit_mask',
		x: 120,
		y: 10,
		width: 50,
		height: 50,
		alpha: 0,
	});
	const root = createMockFguiObject({
		id: 'root',
		x: 0,
		y: 0,
		width: 300,
		height: 200,
		children: [emptyChild, hitMask],
	});

	// Passing a huge root nodeHint must not expand emptyChild's bounds to 300x200.
	t.is(
		hitTestFguiObjectTree(root, 90, 90, (o) => (o.id === 'root' ? undefined : o.id), {
			nodeHint: { width: 300, height: 200 },
		}),
		null,
	);
	// Per-node getNodeHint applies only to the matched child.
	t.is(
		hitTestFguiObjectTree(root, 60, 25, (o) => (o.id === 'root' ? undefined : o.id), {
			getNodeHint: (o) => (o.id === 'empty_text' ? { width: 80, height: 30 } : null),
		})?.targetId,
		'empty_text',
	);
	// Transparent hit mask skipped by default, hit when ignoreZeroAlpha is enabled.
	t.is(
		hitTestFguiObjectTree(root, 140, 30, (o) => (o.id === 'root' ? undefined : o.id)),
		null,
	);
	t.is(
		hitTestFguiObjectTree(root, 140, 30, (o) => (o.id === 'root' ? undefined : o.id), {
			ignoreZeroAlpha: true,
		})?.targetId,
		'hit_mask',
	);

	// Empty anchored text centers its fallback box around its anchor rather than shifting to one side.
	const anchoredEmptyText = createMockFguiObject({
		id: 'anchored_empty',
		x: 50,
		y: 50,
		width: 0,
		height: 0,
		pivotX: 0.5,
		pivotY: 0.5,
		pivotAsAnchor: true,
		isText: true,
		fontSize: 12,
	});
	t.deepEqual(getFguiVisualLocalRect(anchoredEmptyText), { x: -10, y: -9, width: 20, height: 18 });
});

test('bounds: non-reversed mask clips hit-testing, skips mask stencil node, and clips bounds to mask', (t) => {
	// Mirrors ARPG Icon/Portrait pattern: 400x400 atlas cropped inside a 100x100 masked container,
	// positioned next to a sibling button that the unclipped 400x400 sheet would otherwise cover.
	const relics = createMockFguiObject({ id: 'relics', x: 50, y: 100, width: 400, height: 400 });
	const clip = createMockFguiObject({ id: 'clip', x: 100, y: 100, width: 100, height: 100 });
	clip.constructor = { name: 'GGraph' };
	clip._type = 1;
	const icon = createMockFguiObject({
		id: 'icon',
		x: 100,
		y: 100,
		width: 100,
		height: 100,
		children: [relics, clip],
	});
	icon.mask = clip.displayObject;
	icon.displayObject!.mask = clip.displayObject;
	relics.parent = icon;
	clip.parent = icon;

	const neighborBtn = createMockFguiObject({ id: 'mail_btn', x: 240, y: 120, width: 80, height: 40 });
	const root = createMockFguiObject({
		id: 'root',
		x: 0,
		y: 0,
		width: 600,
		height: 400,
		children: [neighborBtn, icon],
	});
	neighborBtn.parent = root;
	icon.parent = root;

	// Clicking neighborBtn (inside unclipped relics 50..450, but outside icon's 100..200 mask) hits neighborBtn!
	const hitNeighbor = hitTestFguiObjectTree(root, 260, 140, (o) => o.id);
	t.is(hitNeighbor?.targetId, 'mail_btn');
	t.deepEqual(hitNeighbor?.bounds, { x: 240, y: 120, width: 80, height: 40 });

	// Clicking inside icon's mask skips the mask stencil 'clip' and hits 'relics' with mask-clipped bounds!
	const hitInside = hitTestFguiObjectTree(root, 150, 150, (o) => o.id);
	t.is(hitInside?.targetId, 'relics');
	t.deepEqual(hitInside?.bounds, { x: 100, y: 100, width: 100, height: 100 });

	// Default readFguiObjectGlobalBounds keeps unclipped authoring bounds; clipToAncestors clips to mask.
	t.deepEqual(readFguiObjectGlobalBounds(relics), { x: 50, y: 100, width: 400, height: 400 });
	t.deepEqual(readFguiObjectGlobalBounds(relics, { clipToAncestors: true }), {
		x: 100,
		y: 100,
		width: 100,
		height: 100,
	});
	// Selecting the mask stencil node itself from a layer tree still reports its own bounds.
	t.deepEqual(readFguiObjectGlobalBounds(clip, { clipToAncestors: true }), {
		x: 100,
		y: 100,
		width: 100,
		height: 100,
	});
});

test('bounds: ellipse mask rejects exterior corners, reversed mask preserves outside hits, and scrollRect clips ancestor bounds', (t) => {
	const avatarImg = createMockFguiObject({ id: 'avatar_img', x: 0, y: 0, width: 200, height: 200 });
	const circleMask = createMockFguiObject({ id: 'circle_mask', x: 50, y: 50, width: 100, height: 100 });
	circleMask.constructor = { name: 'GGraph' };
	circleMask._type = 2;
	const portrait = createMockFguiObject({
		id: 'portrait',
		x: 50,
		y: 50,
		width: 100,
		height: 100,
		children: [avatarImg, circleMask],
	});
	portrait.mask = circleMask.displayObject;
	portrait.displayObject!.mask = circleMask.displayObject;
	avatarImg.parent = portrait;
	circleMask.parent = portrait;

	// Center of 100x100 circle (100, 100) hits; corner (52, 52) is outside inscribed circle!
	t.is(hitTestFguiObjectTree(portrait, 100, 100, (o) => o.id)?.targetId, 'avatar_img');
	t.is(
		hitTestFguiObjectTree(portrait, 52, 52, (o) => o.id),
		null,
	);

	// Reversed mask (destination-out hole): stencil is skipped, visible pixels outside the hole still hit.
	const bg = createMockFguiObject({ id: 'bg', x: 0, y: 0, width: 200, height: 200 });
	const hole = createMockFguiObject({ id: 'hole', x: 50, y: 50, width: 40, height: 40 });
	hole.displayObject!.blendMode = 'destination-out';
	const spotlight = createMockFguiObject({
		id: 'spotlight',
		x: 0,
		y: 0,
		width: 200,
		height: 200,
		children: [bg, hole],
	});
	spotlight.mask = hole.displayObject;
	spotlight.displayObject!.mask = null;
	bg.parent = spotlight;
	hole.parent = spotlight;

	t.is(hitTestFguiObjectTree(spotlight, 10, 10, (o) => o.id)?.targetId, 'bg');
	t.is(hitTestFguiObjectTree(spotlight, 70, 70, (o) => o.id)?.targetId, 'bg');

	// Ancestor scrollRect clips partially visible child bounds and hides fully off-screen items.
	const partialItem = createMockFguiObject({ id: 'partial', x: 0, y: 180, width: 100, height: 60 });
	const hiddenItem = createMockFguiObject({ id: 'hidden', x: 0, y: 260, width: 100, height: 60 });
	const list = createMockFguiObject({
		id: 'list',
		x: 0,
		y: 0,
		width: 100,
		height: 200,
		scrollRect: { x: 0, y: 0, width: 100, height: 200 },
		children: [partialItem, hiddenItem],
	});
	partialItem.parent = list;
	hiddenItem.parent = list;

	t.deepEqual(readFguiObjectGlobalBounds(partialItem, { clipToAncestors: true }), {
		x: 0,
		y: 180,
		width: 100,
		height: 20,
	});
	t.is(readFguiObjectGlobalBounds(hiddenItem, { clipToAncestors: true }), null);
	t.deepEqual(hitTestFguiObjectTree(list, 50, 190, (o) => o.id)?.bounds, {
		x: 0,
		y: 180,
		width: 100,
		height: 20,
	});
});

test('bounds: component-level obj.mask fallback clips hits/bounds and reversedMask skips positive clipping', (t) => {
	const content = createMockFguiObject({ id: 'content', x: 0, y: 0, width: 200, height: 200 });
	const stencil = createMockFguiObject({ id: 'stencil', x: 40, y: 40, width: 60, height: 60 });
	const box = createMockFguiObject({
		id: 'box',
		x: 0,
		y: 0,
		width: 200,
		height: 200,
		children: [content, stencil],
	});
	// Runtime sets component.mask directly without mirroring onto displayObject.mask.
	box.mask = stencil.displayObject;
	box.displayObject!.mask = null;
	content.parent = box;
	stencil.parent = box;

	t.is(
		hitTestFguiObjectTree(box, 10, 10, (o) => o.id),
		null,
	);
	t.is(hitTestFguiObjectTree(box, 60, 60, (o) => o.id)?.targetId, 'content');
	t.deepEqual(readFguiObjectGlobalBounds(content, { clipToAncestors: true }), {
		x: 40,
		y: 40,
		width: 60,
		height: 60,
	});

	// Reversed mask via component.reversedMask (non-Laya runtimes without destination-out blendMode)
	box.reversedMask = true;
	t.is(hitTestFguiObjectTree(box, 10, 10, (o) => o.id)?.targetId, 'content');
	t.deepEqual(readFguiObjectGlobalBounds(content, { clipToAncestors: true }), {
		x: 0,
		y: 0,
		width: 200,
		height: 200,
	});
});
