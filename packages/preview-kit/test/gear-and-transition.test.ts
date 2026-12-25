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

test('timeline-path: round-trips path data and validates custom ease paths', (t) => {
	const path = createDefaultTimelinePath(300, 120);
	const serialized = stringifyTimelinePathData(path);
	t.deepEqual(parseTimelinePathData(serialized), path);

	const customEase = createDefaultCustomEasePath();
	t.true(isValidCustomEasePath(customEase));
	t.is(parseTimelinePathData('bad,data'), null);
	t.deepEqual(parseTimelinePathData(''), []);

	const easeStr = stringifyTimelinePathData(customEase);
	const midY = evaluateCustomEaseProgress(easeStr, 0.5);
	t.true(midY !== null && midY > 0.5 && midY < 1);
	t.is(evaluateEaseProgress(31, 0.5, easeStr), midY ?? -1);

	const point = evaluateTransitionPathPoint(serialized, 0.5);
	t.true(point !== null && Math.abs(point[0] - 150) < 1e-3 && Math.abs(point[1] - 60) < 1e-3);
});

test('transition-preview: groups tracks, evaluates easing curves and frame overrides', (t) => {
	t.is(getTimelineActionLabel(0), '位置');
	t.is(getTimelineActionLabel(99), '动作 #99');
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
		],
		new Map([['n1', 'hero']]),
	);
	t.is(tracks.length, 1);
	t.is(tracks[0].targetName, 'hero');
	t.is(tracks[0].items[0].time, 0);

	for (let ease = 0; ease <= 30; ease += 1) {
		t.is(evaluateEaseProgress(ease, 0), 0);
		t.is(evaluateEaseProgress(ease, 1), 1);
		t.true(Number.isFinite(evaluateEaseProgress(ease, 0.5)));
	}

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
