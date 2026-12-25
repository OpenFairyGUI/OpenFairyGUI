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
