import test from 'ava';
import {
	getCanvasBounds,
	getCanvasMarqueeSelection,
	getCanvasNudge,
	hasCanvasDragMoved,
	inferCanvasColumnCount,
	inferCanvasSpacing,
	insertCanvasPolygonPoint,
	removeCanvasPolygonPoint,
	resolveCanvasAlignment,
	resolveCanvasCustomArrange,
	resolveCanvasDirectionalResize,
	resolveCanvasDragPosition,
	resolveCanvasGraphPoint,
	resolveCanvasGroupBoundsResize,
	resolveCanvasGroupResize,
	resolveCanvasGroupRotation,
	resolveCanvasPivot,
	resolveCanvasRect,
	resolveCanvasRegularPolygonDistance,
	resolveCanvasResize,
	resolveCanvasRotation,
	resolveCanvasSharedValue,
	snapCanvasValue,
} from '../src/index.js';

test('canvas-interaction: drag, rect, snap, resize, and directional aspect resize', (t) => {
	t.false(hasCanvasDragMoved({ x: 0, y: 0 }, { x: 2, y: 2 }));
	t.true(hasCanvasDragMoved({ x: 0, y: 0 }, { x: 3, y: 0 }));
	t.deepEqual(resolveCanvasDragPosition({ x: 10, y: 20 }, { x: 0, y: 0 }, { x: 15, y: 4 }, true), { x: 25, y: 20 });
	t.deepEqual(resolveCanvasRect({ x: 50, y: 60 }, { x: 10, y: 20 }), { x: 10, y: 20, width: 40, height: 40 });
	t.deepEqual(resolveCanvasResize({ width: 100, height: 50 }, { x: 0, y: 0 }, { x: 20, y: -10 }), {
		width: 120,
		height: 40,
	});
	t.is(snapCanvasValue(13, 8), 16);
	t.is(snapCanvasValue(13, 0), 13);

	const resized = resolveCanvasDirectionalResize(
		{ x: 100, y: 100, width: 100, height: 50 },
		'nw',
		{ x: 100, y: 100 },
		{ x: 80, y: 95 },
		{ keepAspect: true },
	);
	t.deepEqual(resized, { x: 80, y: 90, width: 120, height: 60 });
});

test('canvas-interaction: alignment, distribution, group resize, and custom arrange', (t) => {
	const items = [
		{ id: 'a', x: 10, y: 10, width: 40, height: 20 },
		{ id: 'b', x: 80, y: 40, width: 60, height: 30 },
		{ id: 'c', x: 200, y: 10, width: 40, height: 20 },
	];
	t.deepEqual(getCanvasBounds(items), { x: 10, y: 10, width: 230, height: 60 });
	const leftAligned = resolveCanvasAlignment(items, 'left', 'a');
	t.deepEqual(
		leftAligned.map((item) => item.x),
		[10, 10, 10],
	);
	const distributed = resolveCanvasAlignment(items, 'distributeX', 'a');
	t.is(distributed[1].x, 95);

	const singleCenter = resolveCanvasAlignment(
		[{ id: 'p', x: 100, y: 100, width: 40, height: 20, pivotX: 0.5, pivotY: 0.5, pivotAsAnchor: true }],
		'centerX',
		'p',
		{ width: 200, height: 100 },
	);
	t.is(singleCenter[0].x, 100);

	const scaled = resolveCanvasGroupResize(items.slice(0, 2), { width: 260, height: 120 });
	t.is(scaled.length, 2);
	const boundsScaled = resolveCanvasGroupBoundsResize(
		items.slice(0, 2),
		{ x: 10, y: 10, width: 130, height: 60 },
		{ x: 20, y: 20, width: 260, height: 120 },
	);
	t.is(boundsScaled[0].x, 20);
	t.is(boundsScaled[0].width, 80);

	t.is(inferCanvasSpacing(items, 'x'), 30);
	t.is(
		inferCanvasColumnCount([
			{ id: '1', x: 0, y: 0, width: 40, height: 20 },
			{ id: '2', x: 50, y: 0, width: 40, height: 20 },
			{ id: '3', x: 0, y: 30, width: 40, height: 20 },
		]),
		2,
	);
	const table = resolveCanvasCustomArrange(items, 'table', { columnCount: 2, columnSpacing: 10, lineSpacing: 12 });
	t.is(table[1].x, 10);
	t.is(table[2].x, 60);
});

test('canvas-interaction: rotation, pivot, polygon editing, marquee, shared value, and nudge', (t) => {
	t.is(resolveCanvasRotation(0, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, 15), 90);
	const groupRot = resolveCanvasGroupRotation(
		[
			{ id: 'a', x: 10, y: 0, rotation: 0 },
			{ id: 'b', x: -10, y: 0, rotation: 0 },
		],
		{ x: 0, y: 0 },
		90,
	);
	t.deepEqual(groupRot[0], { id: 'a', x: 0, y: 10, rotation: 90 });

	const anchoredPivot = resolveCanvasPivot(
		{ x: 100, y: 100 },
		{ x: 0.5, y: 0.5 },
		{ width: 100, height: 100 },
		{ x: 1, y: 1 },
		0,
		true,
		{ x: 150, y: 100 },
	);
	t.deepEqual(anchoredPivot, { x: 150, y: 100, pivotX: 1, pivotY: 0.5 });

	const pts = [0, 0, 100, 0, 100, 100];
	t.deepEqual(resolveCanvasGraphPoint(pts, 1, { x: 80, y: 10 }), [0, 0, 80, 10, 100, 100]);
	t.deepEqual(resolveCanvasGraphPoint(pts, 0, { x: 10, y: 20 }, 0, true), [10, 20, 110, 20, 110, 120]);
	const inserted = insertCanvasPolygonPoint(pts, 0);
	t.deepEqual(inserted, [0, 0, 50, 0, 100, 0, 100, 100]);
	t.deepEqual(removeCanvasPolygonPoint(inserted, 1), pts);
	t.is(removeCanvasPolygonPoint(pts, 0), null);
	t.is(resolveCanvasRegularPolygonDistance({ x: 50, y: 50 }, 100, 100), 0);
	t.is(resolveCanvasSharedValue([5, 5, 5]), 5);
	t.is(resolveCanvasSharedValue([5, 6]), undefined);

	t.deepEqual(
		getCanvasMarqueeSelection(
			[
				{ id: 'in', x: 10, y: 10, width: 20, height: 20 },
				{ id: 'out', x: 200, y: 200, width: 20, height: 20 },
			],
			{ x: 0, y: 0, width: 50, height: 50 },
		),
		['in'],
	);
	t.deepEqual(getCanvasNudge('ArrowRight', true), { x: 10, y: 0 });
	t.is(getCanvasNudge('Enter', false), null);
});

test('canvas-interaction: pivotAsAnchor consistency across bounds, group resize, spacing, columns, and custom arrange', (t) => {
	const anchoredItems = [
		{ id: 'a', x: 30, y: 20, width: 40, height: 20, pivotX: 0.5, pivotY: 0.5, pivotAsAnchor: true }, // visual [10..50, 10..30]
		{ id: 'b', x: 90, y: 20, width: 40, height: 20, pivotX: 0.5, pivotY: 0.5, pivotAsAnchor: true }, // visual [70..110, 10..30]
		{ id: 'c', x: 30, y: 60, width: 40, height: 20, pivotX: 0.5, pivotY: 0.5, pivotAsAnchor: true }, // visual [10..50, 50..70]
	];

	t.deepEqual(getCanvasBounds(anchoredItems), { x: 10, y: 10, width: 100, height: 60 });
	t.is(inferCanvasSpacing(anchoredItems, 'x'), 20);
	t.is(inferCanvasSpacing(anchoredItems, 'y'), 20);
	t.is(inferCanvasColumnCount(anchoredItems), 2);

	const resized = resolveCanvasGroupResize(anchoredItems.slice(0, 2), { width: 200, height: 40 });
	// Visual [10..50] -> [10..90] (center x=50), visual [70..110] -> [130..210] (center x=170)
	t.deepEqual(
		resized.map(({ id, x, y, width, height, pivotAsAnchor }) => ({ id, x, y, width, height, pivotAsAnchor })),
		[
			{ id: 'a', x: 50, y: 30, width: 80, height: 40, pivotAsAnchor: true },
			{ id: 'b', x: 170, y: 30, width: 80, height: 40, pivotAsAnchor: true },
		],
	);

	const arranged = resolveCanvasCustomArrange(anchoredItems, 'table', {
		columnCount: 2,
		columnSpacing: 10,
		lineSpacing: 10,
	});
	// Row 0: visual a [10..50, 10..30] -> x=30,y=20; visual b [60..100, 10..30] -> x=80,y=20
	// Row 1: visual c [10..50, 40..60] -> x=30,y=50
	t.deepEqual(
		arranged.map(({ id, x, y }) => ({ id, x, y })),
		[
			{ id: 'a', x: 30, y: 20 },
			{ id: 'b', x: 80, y: 20 },
			{ id: 'c', x: 30, y: 50 },
		],
	);
});

test('canvas-interaction: distribute avoids rounding drift, pivot guards zero scale & non-anchor rotation, rotation wraps 180', (t) => {
	// Span 100, 5 items of width 10 => totalSize=50, gap=12.5 -> visual x = 0, 22.5(23), 45(45), 67.5(68), 90
	const distributed = resolveCanvasAlignment(
		[
			{ id: '1', x: 0, y: 0, width: 10, height: 10 },
			{ id: '2', x: 10, y: 0, width: 10, height: 10 },
			{ id: '3', x: 20, y: 0, width: 10, height: 10 },
			{ id: '4', x: 30, y: 0, width: 10, height: 10 },
			{ id: '5', x: 90, y: 0, width: 10, height: 10 },
		],
		'distributeX',
		'1',
	);
	t.deepEqual(
		distributed.map((item) => item.x),
		[0, 23, 45, 68, 90],
	);

	// Zero scale must never produce NaN:
	const zeroScaled = resolveCanvasPivot(
		{ x: 100, y: 100 },
		{ x: 0.5, y: 0.5 },
		{ width: 100, height: 50 },
		{ x: 0, y: 0 },
		45,
		true,
		{ x: 150, y: 120 },
	);
	t.deepEqual(zeroScaled, { x: 100, y: 100, pivotX: 0.5, pivotY: 0.5 });

	// Non-anchor pivot drag on a 90-degree rotated, 2x scaled node inverse-transforms pointer while preserving (x, y):
	// startPos=(10,20), startPivot=(0,0), rot=90, scale=(2,1), size=(100,50):
	// local (50, 25) -> scaled (100, 25) -> rotated 90deg -> (-25, 100) -> world (-15, 120)
	const nonAnchorRotated = resolveCanvasPivot(
		{ x: 10, y: 20 },
		{ x: 0, y: 0 },
		{ width: 100, height: 50 },
		{ x: 2, y: 1 },
		90,
		false,
		{ x: -15, y: 120 },
	);
	t.deepEqual(nonAnchorRotated, { x: 10, y: 20, pivotX: 0.5, pivotY: 0.5 });

	// Rotation wrap across +-180 degrees:
	const startPtr = { x: Math.cos((170 * Math.PI) / 180) * 10, y: Math.sin((170 * Math.PI) / 180) * 10 };
	const endPtr = { x: Math.cos((-170 * Math.PI) / 180) * 10, y: Math.sin((-170 * Math.PI) / 180) * 10 };
	t.is(resolveCanvasRotation(10, { x: 0, y: 0 }, startPtr, endPtr, 1), 30);

	// Edge handle aspect-locked resize with grid snap:
	const snapEdge = resolveCanvasDirectionalResize(
		{ x: 100, y: 100, width: 100, height: 50 },
		'e',
		{ x: 200, y: 125 },
		{ x: 215, y: 125 },
		{ keepAspect: true, snapStep: 8 },
	);
	// right snaps 215 -> 216 => width=116, height=round(116 / 2)=58
	t.deepEqual(snapEdge, { x: 100, y: 100, width: 116, height: 58 });
});
