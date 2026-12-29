import test from 'ava';
import {
	RelationType,
	TransitionActionType,
	createDefaultUamPlainTextProperties,
	lintUamProject,
	validateUamProject,
	type UamComponentResource,
} from '../src/index.js';
import { createSupportedProject } from './uam-transaction-fixtures.js';

test('lintUamProject detects CSS stretch traps on the same target without flagging cross-target bindings', (t) => {
	const project = createSupportedProject();
	const comp = project.packages[0]!.resources.find((r): r is UamComponentResource => r.kind === 'component')!;
	comp.component.displayList[0]!.relations = [
		{ targetNodeId: '', type: RelationType.Left_Left, usePercent: false },
		{ targetNodeId: '', type: RelationType.Right_Right, usePercent: false },
		{ targetNodeId: '', type: RelationType.Top_Top, usePercent: false },
		{ targetNodeId: '', type: RelationType.Bottom_Bottom, usePercent: false },
	];
	// Different targets for Left_Left and Right_Right should NOT trigger a CSS stretch trap
	comp.component.displayList[1]!.relations = [
		{ targetNodeId: '', type: RelationType.Left_Left, usePercent: false },
		{ targetNodeId: comp.component.displayList[0]!.id, type: RelationType.Right_Right, usePercent: false },
	];

	const warnings = lintUamProject(project, { rules: ['css-stretch-trap'] });
	t.is(warnings.length, 2);
	t.true(warnings.every((w) => w.severity === 'warning' && w.code === 'craft_css_stretch_trap'));
	t.true(warnings.every((w) => w.nodeId === comp.component.displayList[0]!.id));
});

test('lintUamProject detects sibling, self-loop, and component-root relation cycles', (t) => {
	const project = createSupportedProject();
	const comp = project.packages[0]!.resources.find((r): r is UamComponentResource => r.kind === 'component')!;
	const n0 = comp.component.displayList[0]!;
	const n1 = comp.component.displayList[1]!;

	// Root <-> n0 cycle + n1 self-loop
	comp.component.relations = [{ targetNodeId: n0.id, type: RelationType.Width, usePercent: false }];
	n0.relations = [{ targetNodeId: '', type: RelationType.Width, usePercent: false }];
	n1.relations = [{ targetNodeId: n1.id, type: RelationType.Left_Left, usePercent: false }];

	const warnings = lintUamProject(project, { rules: ['relation-cycle'] });
	t.is(warnings.length, 2);
	t.true(warnings.every((w) => w.code === 'craft_relation_cycle'));
	t.true(warnings.some((w) => w.message.includes('__self__') && w.message.includes(n0.id)));
	t.true(warnings.some((w) => w.message.includes(`${n1.id} -> ${n1.id}`)));
});

test('lintUamProject detects Button downEffect=2 zero pivot and scaled/rotated node zero pivot heuristics', (t) => {
	const project = createSupportedProject();
	const comp = project.packages[0]!.resources.find((r): r is UamComponentResource => r.kind === 'component')!;
	comp.component.properties.extensionType = 'Button';
	comp.component.properties.downEffect = 2;
	comp.component.properties.pivot = { x: 0, y: 0 };

	const n0 = comp.component.displayList[0]!;
	const n1 = comp.component.displayList[1]!;
	n0.pivot = { x: 0, y: 0 };
	n1.pivot = { x: 0.5, y: 0.5 };
	comp.component.transitions.push({
		name: 'pop',
		autoPlay: false,
		autoPlayTimes: 1,
		autoPlayDelay: 0,
		options: 0,
		fps: 24,
		items: [
			{
				name: 'scale0',
				time: 0,
				actionType: TransitionActionType.Scale,
				targetNodeId: n0.id,
				tween: true,
				duration: 0.2,
				startValue: [1, 1],
				endValue: [1.2, 1.2],
				easeType: 0,
				repeat: 0,
				yoyo: false,
				label: '',
				endLabel: '',
				path: '',
				customEasePath: '',
			},
			{
				name: 'scale1',
				time: 0,
				actionType: TransitionActionType.Scale,
				targetNodeId: n1.id,
				tween: true,
				duration: 0.2,
				startValue: [1, 1],
				endValue: [1.2, 1.2],
				easeType: 0,
				repeat: 0,
				yoyo: false,
				label: '',
				endLabel: '',
				path: '',
				customEasePath: '',
			},
		],
	});

	const allWarnings = lintUamProject(project);
	t.true(allWarnings.some((w) => w.code === 'craft_button_scale_pivot_zero'));
	t.true(allWarnings.some((w) => w.code === 'craft_scaled_node_pivot_zero' && w.nodeId === n0.id));
	t.false(allWarnings.some((w) => w.code === 'craft_scaled_node_pivot_zero' && w.nodeId === n1.id));

	// includeHeuristics: false omits scaled-node-pivot-zero while keeping button-scale-pivot-zero
	const nonHeuristic = lintUamProject(project, { includeHeuristics: false });
	t.true(nonHeuristic.some((w) => w.code === 'craft_button_scale_pivot_zero'));
	t.false(nonHeuristic.some((w) => w.code === 'craft_scaled_node_pivot_zero'));

	// validateUamProject remains unaffected (does not emit craft warnings as blocking errors)
	t.deepEqual(validateUamProject(project), []);
});

test('validateUamProject appends a node-id hint when relation targetNodeId uses a sibling node name', (t) => {
	const project = createSupportedProject();
	const comp = project.packages[0]!.resources.find((r): r is UamComponentResource => r.kind === 'component')!;
	const n0 = comp.component.displayList[0]!;
	const n1 = comp.component.displayList[1]!;
	n0.name = 'bgImage';
	n1.relations = [{ targetNodeId: 'bgImage', type: RelationType.Left_Left, usePercent: false }];

	const issues = validateUamProject(project);
	t.is(issues.length, 1);
	t.regex(issues[0]!.message, /did you mean node id "n0"/);
});

test('lintUamProject detects GearText/GearIcon missing defaultValue on uncovered pages for Block-6 nodes', (t) => {
	const project = createSupportedProject();
	const comp = project.packages[0]!.resources.find((r): r is UamComponentResource => r.kind === 'component')!;
	comp.component.controllers.push({
		name: 'state',
		selectedIndex: 0,
		autoRadioGroupDepth: false,
		alias: '',
		exported: false,
		homePageType: 'default',
		homePage: '',
		pages: [
			{ id: '0', name: 'First', remark: '' },
			{ id: '1', name: 'Second', remark: '' },
			{ id: '2', name: 'Third', remark: '' },
		],
		actions: [],
	});

	const makeBase = (id: string) => ({
		id,
		name: id,
		position: { x: 0, y: 0 },
		size: { width: 100, height: 32 },
		locked: false,
		aspect: false,
		minSize: { width: 0, height: 0 },
		maxSize: { width: 0, height: 0 },
		pivot: { x: 0, y: 0 },
		pivotAsAnchor: false,
		scale: { x: 1, y: 1 },
		skew: { x: 0, y: 0 },
		visible: true,
		touchable: true,
		grayed: false,
		alpha: 1,
		rotation: 0,
		tooltips: '',
		blendMode: 'normal' as const,
		filter: '',
		filterData: '',
		customData: '',
		group: '',
		relations: [],
		gears: [],
	});

	const textNode = {
		...makeBase('t_missing'),
		kind: 'text' as const,
		...createDefaultUamPlainTextProperties(),
		text: 'Initial',
		gears: [
			{
				kind: 'text' as const,
				name: 'gearText',
				controllerName: 'state',
				states: [{ pageId: '1', value: { text: 'Second' } }],
				defaultValue: null,
				condition: '',
				positionsInPercent: false,
				tween: false,
				tweenDuration: 0.3,
				tweenDelay: 0,
				easeType: 5,
				customEasePath: '',
			},
		],
	};

	const autoClearTextNode = {
		...structuredClone(textNode),
		id: 't_autoclear',
		name: 't_autoclear',
		autoClearText: true,
	};

	const explicitEmptyDefaultTextNode = {
		...structuredClone(textNode),
		id: 't_explicit_empty',
		name: 't_explicit_empty',
		gears: [{ ...structuredClone(textNode.gears[0]!), defaultValue: { text: '' } }],
	};

	const allPagesCoveredTextNode = {
		...structuredClone(textNode),
		id: 't_all_pages',
		name: 't_all_pages',
		gears: [
			{
				...structuredClone(textNode.gears[0]!),
				states: [
					{ pageId: '0', value: { text: 'A' } },
					{ pageId: '1', value: { text: 'B' } },
					{ pageId: '2', value: { text: 'C' } },
				],
			},
		],
	};

	const buttonInstNode = {
		...makeBase('c_btn'),
		kind: 'component' as const,
		resource: { packageId: project.packages[0]!.id, resourceId: comp.id },
		instanceProperties: {
			extensionType: 'Button' as const,
			title: 'Click',
			selectedTitle: '',
			icon: 'ui://pkg/icon0',
			selectedIcon: '',
			titleColor: '',
			titleFontSize: 0,
			controller: '',
			page: '',
			checked: false,
			sound: '',
			soundVolumeScale: 1,
		},
		gears: [
			{
				kind: 'text' as const,
				name: 'gearText',
				controllerName: 'state',
				states: [{ pageId: '1', value: { text: 'Pressed' } }],
				defaultValue: null,
				condition: '',
				positionsInPercent: false,
				tween: false,
				tweenDuration: 0.3,
				tweenDelay: 0,
				easeType: 5,
				customEasePath: '',
			},
			{
				kind: 'icon' as const,
				name: 'gearIcon',
				controllerName: 'state',
				states: [{ pageId: '1', value: { icon: 'ui://pkg/icon1' } }],
				defaultValue: null,
				condition: '',
				positionsInPercent: false,
				tween: false,
				tweenDuration: 0.3,
				tweenDelay: 0,
				easeType: 5,
				customEasePath: '',
			},
		],
	};

	const loaderNode = {
		...makeBase('l_icon'),
		kind: 'loader' as const,
		pivot: { x: 0, y: 0 },
		url: 'ui://pkg/icon0',
		fill: 0,
		shrinkOnly: false,
		autoSize: false,
		useResize: false,
		showErrorSign: false,
		align: 0,
		vAlign: 0,
		frame: 0,
		playing: true,
		color: '#ffffff',
		fillMethod: 0,
		fillOrigin: 0,
		fillClockwise: true,
		fillAmount: 0,
		clearOnPublish: false,
		gears: [
			{
				kind: 'icon' as const,
				name: 'gearIcon',
				controllerName: 'state',
				states: [{ pageId: '1', value: { icon: 'ui://pkg/icon1' } }],
				defaultValue: null,
				condition: '',
				positionsInPercent: false,
				tween: false,
				tweenDuration: 0.3,
				tweenDelay: 0,
				easeType: 5,
				customEasePath: '',
			},
		],
	};

	const comboItemsFallbackNode = {
		...makeBase('cb_items'),
		kind: 'comboBox' as const,
		src: comp.id,
		packageId: project.packages[0]!.id,
		title: '',
		icon: '',
		titleColor: '',
		titleFontSize: 0,
		sound: '',
		soundVolumeScale: 1,
		items: ['First Option', 'Second Option'],
		icons: [],
		values: ['1', '2'],
		selectedIndex: 0,
		visibleItemCount: 10,
		popupDirection: 0,
		gears: [structuredClone(textNode.gears[0]!)],
	};

	const comboEmptyItemsNode = {
		...structuredClone(comboItemsFallbackNode),
		id: 'cb_empty_items',
		name: 'cb_empty_items',
		items: [''],
	};

	const comboComponentItemsNode = {
		...makeBase('c_cb_items'),
		kind: 'component' as const,
		resource: { packageId: project.packages[0]!.id, resourceId: comp.id },
		instanceProperties: {
			extensionType: 'ComboBox' as const,
			title: '',
			icon: '',
			titleColor: '',
			popupDirection: 0,
			sound: '',
			soundVolumeScale: 1,
			visibleItemCount: 10,
			selectionController: '',
			autoClearItems: false,
			items: [{ title: 'Alpha', value: 'a', icon: 'ui://pkg/icon0' }],
		},
		gears: [
			structuredClone(textNode.gears[0]!),
			{
				kind: 'icon' as const,
				name: 'gearIcon',
				controllerName: 'state',
				states: [{ pageId: '1', value: { icon: 'ui://pkg/icon1' } }],
				defaultValue: null,
				condition: '',
				positionsInPercent: false,
				tween: false,
				tweenDuration: 0.3,
				tweenDelay: 0,
				easeType: 5,
				customEasePath: '',
			},
		],
	};

	const comboComponentAutoClearNode = {
		...structuredClone(comboComponentItemsNode),
		id: 'c_cb_autoclear',
		name: 'c_cb_autoclear',
		instanceProperties: {
			...structuredClone(comboComponentItemsNode.instanceProperties),
			autoClearItems: true,
		},
	};

	comp.component.displayList.push(
		textNode,
		autoClearTextNode,
		explicitEmptyDefaultTextNode,
		allPagesCoveredTextNode,
		buttonInstNode,
		loaderNode,
		comboItemsFallbackNode,
		comboEmptyItemsNode,
		comboComponentItemsNode,
		comboComponentAutoClearNode,
	);

	const warnings = lintUamProject(project, { rules: ['gear-text-icon-missing-default'] });
	t.is(warnings.length, 5);
	t.true(warnings.every((w) => w.severity === 'warning' && w.code === 'craft_gear_text_icon_missing_default'));
	t.deepEqual(
		warnings.map((w) => w.nodeId),
		['c_cb_items', 't_missing', 'c_btn', 'c_btn', 'cb_items'],
	);
	t.true(warnings.find((w) => w.nodeId === 'cb_items')!.message.includes('Block-6 items[0]'));
	t.true(warnings.find((w) => w.nodeId === 'c_cb_items')!.message.includes('Block-6 items[0].title'));
	// High-confidence rule still runs when includeHeuristics is false
	const nonHeuristic = lintUamProject(project, { includeHeuristics: false });
	t.is(nonHeuristic.filter((w) => w.code === 'craft_gear_text_icon_missing_default').length, 5);
	// validateUamProject remains non-blocking for craft rules
	t.deepEqual(validateUamProject(project), []);
});
