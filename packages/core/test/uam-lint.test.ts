import test from 'ava';
import {
	RelationType,
	TransitionActionType,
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
