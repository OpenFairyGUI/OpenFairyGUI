import test from 'ava';
import {
	createDefaultCustomEasePath,
	createDefaultTimelinePath,
	evaluateComponentGearsForPreview,
	evaluateCustomEaseProgress,
	evaluateEaseProgress,
	evaluateTransitionAtFrame,
	evaluateTransitionPathPoint,
	getTimelineActionLabel,
	groupTimelineTracks,
	isValidCustomEasePath,
	parseTimelinePathData,
	resolveComponentPreviewControllerPages,
	stringifyTimelinePathData,
} from '../src/index.js';

test('gear-preview: resolves controller pages and evaluates display/display2 + value gears', (t) => {
	const component = {
		controllers: [
			{
				name: 'tab',
				selectedIndex: 0,
				pages: [
					{ id: '0', name: 'a' },
					{ id: '1', name: 'b' },
				],
			},
			{
				name: 'locked',
				selectedIndex: 0,
				pages: [
					{ id: '0', name: 'no' },
					{ id: '1', name: 'yes' },
				],
			},
		],
		displayList: [
			{
				id: 'n1',
				gears: [
					{ kind: 'display', controllerName: 'tab', visibleOnPageIds: ['1'] },
					{ kind: 'display2', controllerName: 'locked', visibleOnPageIds: ['0'], condition: '0' },
					{ kind: 'xy', controllerName: 'tab', states: [{ pageId: '1', value: { x: 120, y: 40 } }] },
					{
						kind: 'size',
						controllerName: 'tab',
						states: [{ pageId: '1', value: { width: 240, height: 60, scaleX: 1.2 } }],
					},
					{
						kind: 'look',
						controllerName: 'tab',
						states: [{ pageId: '1', value: { alpha: 0.8, rotation: 15, grayed: true, touchable: false } }],
					},
					{
						kind: 'color',
						controllerName: 'tab',
						states: [{ pageId: '1', value: { color: '#ffaa00', outlineColor: null } }],
					},
					{ kind: 'text', controllerName: 'tab', states: [{ pageId: '1', value: { text: 'Active' } }] },
					{ kind: 'icon', controllerName: 'tab', states: [{ pageId: '1', value: { icon: 'ui://pkg/ico' } }] },
					{ kind: 'fontSize', controllerName: 'tab', states: [{ pageId: '1', value: { fontSize: 24 } }] },
					{
						kind: 'animation',
						controllerName: 'tab',
						states: [{ pageId: '1', value: { frame: 3, playing: false } }],
					},
				],
			},
		],
	};

	const active = resolveComponentPreviewControllerPages(
		component,
		new Map([
			['tab', 1],
			['locked', 0],
		]),
	);
	t.is(active.get('tab'), '1');
	t.is(active.get('locked'), '0');

	const overrides = evaluateComponentGearsForPreview(component, active);
	const n1 = overrides.get('n1')!;
	t.is(n1.visible, true);
	t.is(n1.x, 120);
	t.is(n1.y, 40);
	t.is(n1.width, 240);
	t.is(n1.scaleX, 1.2);
	t.is(n1.alpha, 0.8);
	t.is(n1.rotation, 15);
	t.is(n1.grayed, true);
	t.is(n1.touchable, false);
	t.is(n1.color, '#ffaa00');
	t.is(n1.outlineColor, null);
	t.is(n1.text, 'Active');
	t.is(n1.icon, 'ui://pkg/ico');
	t.is(n1.fontSize, 24);
	t.is(n1.frame, 3);
	t.is(n1.playing, false);

	// AND condition fails when locked=1:
	const lockedActive = resolveComponentPreviewControllerPages(
		component,
		new Map([
			['tab', 1],
			['locked', 1],
		]),
	);
	t.is(evaluateComponentGearsForPreview(component, lockedActive).get('n1')?.visible, false);
});

test('gear-preview: display2 OR without display, positionsInPercent, animationName/skinName, NaN index, and null fallback', (t) => {
	const component = {
		size: { width: 400, height: 200 },
		controllers: [
			{
				name: 'mode',
				selectedIndex: Number.NaN,
				pages: [
					{ id: '0', name: 'first' },
					{ id: '1', name: 'second' },
				],
			},
		],
		displayList: [
			{
				id: 'or_only',
				gears: [{ kind: 'display2', controllerName: 'mode', visibleOnPageIds: ['1'], condition: '1' }],
			},
			{
				id: 'and_only',
				gears: [{ kind: 'display2', controllerName: 'mode', visibleOnPageIds: ['1'], condition: '0' }],
			},
			{
				id: 'pct_and_anim',
				gears: [
					{
						kind: 'xy',
						controllerName: 'mode',
						positionsInPercent: true,
						states: [{ pageId: '0', value: null }],
						defaultValue: { x: 10, y: 20, px: 0.25, py: 0.5 },
					},
					{
						kind: 'animation',
						controllerName: 'mode',
						states: [
							{
								pageId: '0',
								value: { frame: 2, playing: true, animationName: 'idle', skinName: 'gold' },
							},
						],
					},
				],
			},
			{
				id: 'empty_value',
				gears: [{ kind: 'xy', controllerName: 'mode', states: [{ pageId: '0', value: {} }] }],
			},
		],
	};

	const active = resolveComponentPreviewControllerPages(component, new Map([['mode', Number.NaN]]));
	t.is(active.get('mode'), '0');

	const overrides = evaluateComponentGearsForPreview(component, active);
	// Matches FairyGUI GObject.checkGearDisplay(): without GearDisplay, base connected is true.
	t.is(overrides.get('or_only')?.visible, true);
	t.is(overrides.get('and_only')?.visible, false);
	t.is(overrides.get('pct_and_anim')?.x, 100);
	t.is(overrides.get('pct_and_anim')?.y, 100);
	t.is(overrides.get('pct_and_anim')?.animationName, 'idle');
	t.is(overrides.get('pct_and_anim')?.skinName, 'gold');
	t.is(overrides.has('empty_value'), false);
});

test('timeline-path: round-trips path data, rejects empty tokens, and validates custom ease paths', (t) => {
	const path = createDefaultTimelinePath(300, 120);
	const serialized = stringifyTimelinePathData(path);
	t.deepEqual(parseTimelinePathData(serialized), path);

	const customEase = createDefaultCustomEasePath();
	t.true(isValidCustomEasePath(customEase));
	t.is(parseTimelinePathData('bad,data'), null);
	t.is(parseTimelinePathData('0,,10'), null);
	t.is(parseTimelinePathData('0,10,20,'), null);
	t.deepEqual(parseTimelinePathData(''), []);
	// Non-monotonic x must be rejected as an invalid custom ease path:
	t.false(
		isValidCustomEasePath([
			{ curveType: 3, x: 0, y: 0, control1X: 0, control1Y: 0, control2X: 0, control2Y: 0, smooth: true },
			{ curveType: 3, x: 0.7, y: 0.5, control1X: 0, control1Y: 0, control2X: 0, control2Y: 0, smooth: true },
			{ curveType: 3, x: 0.4, y: 0.8, control1X: 0, control1Y: 0, control2X: 0, control2Y: 0, smooth: true },
			{ curveType: 3, x: 1, y: 1, control1X: 0, control1Y: 0, control2X: 0, control2Y: 0, smooth: true },
		]),
	);

	const easeStr = stringifyTimelinePathData(customEase);
	const midY = evaluateCustomEaseProgress(easeStr, 0.5);
	t.true(midY !== null && midY > 0.5 && midY < 1);
	t.is(evaluateEaseProgress(31, 0.5, easeStr), midY ?? -1);

	const point = evaluateTransitionPathPoint(serialized, 0.5);
	t.true(point !== null && Math.abs(point[0] - 150) < 1e-3 && Math.abs(point[1] - 60) < 1e-3);
});

test('timeline-path: CurveType 0 (CRSpline) vs 3 (Straight) and arc-length segment weighting match FairyGUI GPath', (t) => {
	// Straight (curveType = 3): L-shaped path with lengths 100 and 300 (total 400).
	const straightL = '3,0,0,3,100,0,3,100,300';
	const atQuarter = evaluateTransitionPathPoint(straightL, 0.25)!;
	t.true(Math.abs(atQuarter[0] - 100) < 1e-6);
	t.true(Math.abs(atQuarter[1] - 0) < 1e-6);
	const atHalf = evaluateTransitionPathPoint(straightL, 0.5)!;
	t.true(Math.abs(atHalf[0] - 100) < 1e-6);
	t.true(Math.abs(atHalf[1] - 100) < 1e-6);

	// Straight custom ease must be strictly linear (not Catmull-Rom overshoot):
	t.is(evaluateCustomEaseProgress('3,0,0,3,0.5,0.2,3,1,1', 0.25), 0.1);

	// CRSpline (curveType = 0): arch (0,0) -> (100,100) -> (200,0).
	// With GPath clamped endpoints [A, A, B, C, C, C], t=0.25 (u=0.5 on span 0) analytically evaluates to (43.75, 56.25).
	const crSpline = '0,0,0,0,100,100,0,200,0';
	const splineQuarter = evaluateTransitionPathPoint(crSpline, 0.25)!;
	t.true(Math.abs(splineQuarter[0] - 43.75) < 1e-6);
	t.true(Math.abs(splineQuarter[1] - 56.25) < 1e-6);
	const splineMid = evaluateTransitionPathPoint(crSpline, 0.5)!;
	t.true(Math.abs(splineMid[0] - 100) < 1e-6);
	t.true(Math.abs(splineMid[1] - 100) < 1e-6);
	const splineEnd = evaluateTransitionPathPoint(crSpline, 1)!;
	t.true(Math.abs(splineEnd[0] - 200) < 1e-6);
	t.true(Math.abs(splineEnd[1] - 0) < 1e-6);

	// Quadratic Bezier (curveType = 1):
	const quad = evaluateTransitionPathPoint('1,0,0,50,100,3,100,0', 0.5)!;
	t.true(Math.abs(quad[0] - 50) < 1e-6);
	t.true(Math.abs(quad[1] - 50) < 1e-6);
});

test('transition-preview: groups tracks with canonical and custom labels, evaluates easing and frame overrides', (t) => {
	t.is(getTimelineActionLabel(0), 'XY');
	t.is(getTimelineActionLabel(99), 'Action #99');
	t.is(getTimelineActionLabel(0, { actionLabels: ['位置'] }), '位置');
	const tracks = groupTimelineTracks(
		[
			{
				transitionName: 't0',
				itemIndex: 1,
				targetNodeId: 'n1',
				actionType: 0,
				time: 12,
				duration: 6,
				tween: true,
			},
			{
				transitionName: 't0',
				itemIndex: 0,
				targetNodeId: 'n1',
				actionType: 0,
				time: 0,
				duration: 6,
				tween: true,
			},
			{
				transitionName: 't0',
				itemIndex: 2,
				targetNodeId: '',
				actionType: 4,
				time: 0,
				duration: 6,
				tween: true,
			},
		],
		new Map([['n1', 'hero']]),
	);
	t.is(tracks.length, 2);
	t.is(tracks[0].targetName, 'hero');
	t.is(tracks[0].actionLabel, 'XY');
	t.is(tracks[0].items[0].time, 0);
	t.is(tracks[1].targetName, '(Root)');
	t.is(tracks[1].actionLabel, 'Alpha');

	for (let ease = 0; ease <= 30; ease += 1) {
		t.is(evaluateEaseProgress(ease, 0), 0);
		t.is(evaluateEaseProgress(ease, 1), 1);
		t.true(Number.isFinite(evaluateEaseProgress(ease, 0.5)));
	}
	// Unknown easeType falls back to QuadOut (matching FairyGUI evaluateEase default):
	t.is(evaluateEaseProgress(99, 0.5), 0.75);

	const overrides = evaluateTransitionAtFrame(
		{
			fps: 24,
			items: [
				{
					targetNodeId: 'n1',
					actionType: 0,
					time: 0,
					duration: 10,
					tween: true,
					easeType: 0,
					startValue: [0, 0],
					endValue: [100, 50],
				},
				{
					targetNodeId: 'n1',
					actionType: 4,
					time: 0,
					duration: 10,
					tween: true,
					easeType: 0,
					startValue: [0],
					endValue: [1],
				},
				{
					targetNodeId: 'n1',
					actionType: 6,
					time: 0,
					duration: 10,
					tween: true,
					easeType: 0,
					startValue: ['#000000'],
					endValue: ['#ffffff'],
				},
				{ targetNodeId: 'n1', actionType: 8, time: 5, duration: 0, tween: false, startValue: ['false'] },
			],
		},
		5,
		new Map([['n1', { x: 0, y: 0, width: 100, height: 40, alpha: 1 }]]),
	);
	const n1 = overrides.get('n1')!;
	t.is(n1.x, 50);
	t.is(n1.y, 25);
	t.is(n1.alpha, 0.5);
	t.is(n1.color, '#808080');
	t.is(n1.visible, false);
});

test('transition-preview: relative path offset, root target, default QuadOut, percent XY, omitted axis, animation -1, yoyo, UAM base', (t) => {
	const baseNodes = new Map([
		[
			'n_path',
			{
				position: { x: 100, y: 50 },
				size: { width: 80, height: 40 },
				scale: { x: 1, y: 1 },
				skew: { x: 0, y: 0 },
				pivot: { x: 0.5, y: 0.5 },
				alpha: 1,
				color: '#112233',
			},
		],
	]);
	const transition = {
		fps: 24,
		items: [
			// Root-targeted fade with omitted easeType (defaults to QuadOut => 0.75 at t=0.5):
			{ targetNodeId: '', actionType: 4, time: 0, duration: 10, tween: true, startValue: ['0'], endValue: ['1'] },
			// Relative path from startValue (100, 50) by delta (200, 100) along straight segment:
			{
				targetNodeId: 'n_path',
				actionType: 0,
				time: 0,
				duration: 10,
				tween: true,
				easeType: 0,
				startValue: ['100', '50'],
				endValue: ['300', '150'],
				path: '3,0,0,3,200,100',
			},
			// Percentage XY on n_pct:
			{
				targetNodeId: 'n_pct',
				actionType: 0,
				time: 0,
				duration: 10,
				tween: true,
				easeType: 0,
				startValue: ['0', '0', '0.25', '0.5'],
				endValue: ['0', '0', '0.75', '1'],
			},
			// Single-axis X only (Y omitted with '-'):
			{
				targetNodeId: 'n_axis',
				actionType: 0,
				time: 0,
				duration: 0,
				tween: false,
				startValue: ['42', '-'],
			},
			// Zero-duration tween jumps directly to endValue:
			{
				targetNodeId: 'n_zero',
				actionType: 5,
				time: 0,
				duration: 0,
				tween: true,
				startValue: ['0'],
				endValue: ['90'],
			},
			// Animation with frame = -1 preserves frame unset while updating playing/animationName/skinName:
			{
				targetNodeId: 'n_anim',
				actionType: 7,
				time: 0,
				duration: 0,
				tween: false,
				startValue: ['-1', 'p', 'run', 'hero'],
			},
			// Repeat=1 + yoyo=true: forward 0..10, reverse 10..20, settled at start for >=20:
			{
				targetNodeId: 'n_yoyo',
				actionType: 5,
				time: 0,
				duration: 10,
				tween: true,
				easeType: 0,
				repeat: 1,
				yoyo: true,
				startValue: ['0'],
				endValue: ['100'],
			},
			// 8-digit RGBA color tween + '-' fallback:
			{
				targetNodeId: 'n_rgba',
				actionType: 6,
				time: 0,
				duration: 10,
				tween: true,
				easeType: 0,
				startValue: ['#00000000'],
				endValue: ['#ffffff80'],
			},
			// Size/Scale/Pivot/Skew/Text/Icon:
			{ targetNodeId: 'n_misc', actionType: 1, time: 0, tween: false, startValue: ['120', '-'] },
			{ targetNodeId: 'n_misc', actionType: 2, time: 0, tween: false, startValue: ['2', '0.5'] },
			{ targetNodeId: 'n_misc', actionType: 3, time: 0, tween: false, startValue: ['0.25', '0.75'] },
			{ targetNodeId: 'n_misc', actionType: 13, time: 0, tween: false, startValue: ['15', '-10'] },
			{ targetNodeId: 'n_misc', actionType: 14, time: 0, tween: false, startValue: ['Hello'] },
			{ targetNodeId: 'n_misc', actionType: 15, time: 0, tween: false, startValue: ['ui://pkg/ico'] },
		],
	};

	const at5 = evaluateTransitionAtFrame(transition, 5, baseNodes, {
		componentSize: { width: 400, height: 200 },
	});
	t.is(at5.get('')?.alpha, 0.75);
	t.is(at5.get('n_path')?.x, 200);
	t.is(at5.get('n_path')?.y, 100);
	t.is(at5.get('n_pct')?.x, 200);
	t.is(at5.get('n_pct')?.y, 150);
	t.is(at5.get('n_axis')?.x, 42);
	t.is(at5.get('n_axis')?.y, undefined);
	t.is(at5.get('n_zero')?.rotation, 90);
	t.is(at5.get('n_anim')?.frame, undefined);
	t.is(at5.get('n_anim')?.playing, true);
	t.is(at5.get('n_anim')?.animationName, 'run');
	t.is(at5.get('n_anim')?.skinName, 'hero');
	t.is(at5.get('n_yoyo')?.rotation, 50);
	t.is(at5.get('n_rgba')?.color, '#80808040');
	t.is(at5.get('n_misc')?.width, 120);
	t.is(at5.get('n_misc')?.height, undefined);
	t.is(at5.get('n_misc')?.scaleX, 2);
	t.is(at5.get('n_misc')?.pivotX, 0.25);
	t.is(at5.get('n_misc')?.skewX, 15);
	t.is(at5.get('n_misc')?.text, 'Hello');
	t.is(at5.get('n_misc')?.icon, 'ui://pkg/ico');

	const at15 = evaluateTransitionAtFrame(transition, 15, baseNodes);
	t.is(at15.get('n_yoyo')?.rotation, 50);
	const at25 = evaluateTransitionAtFrame(transition, 25, baseNodes);
	t.is(at25.get('n_yoyo')?.rotation, 0);

	// NaN frame returns empty map safely:
	t.is(evaluateTransitionAtFrame(transition, Number.NaN, baseNodes).size, 0);
});
