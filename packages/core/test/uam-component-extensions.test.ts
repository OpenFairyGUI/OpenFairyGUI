import test from 'ava';
import {
	applyUamTransaction,
	applyUamTransactionAsync,
	createComponentExtensionRegistry,
	createDefaultUamComponentProperties,
	createDefaultUamPlainTextProperties,
	materializeUamProject,
	normalizeUamProject,
	UamTransactionError,
	validateComponentExtensionDefinitions,
	validateTransactionSupport,
	validateUamComponentExtensions,
	type UamComponentExtensionDefinition,
	type UamProject,
	type UamTransactionOperation,
} from '../src/index.js';
import {
	createDisplayNodeBase,
	createLifecycleComponent,
	createSupportedProject,
	roundTripCommittedProject,
} from './uam-transaction-fixtures.js';

const CUSTOM_EXTENSIONS: readonly UamComponentExtensionDefinition[] = [
	{
		id: 'CustomGauge',
		displayName: 'Custom Gauge',
		baseExtensionType: 'ProgressBar',
	},
	{
		id: 'Game.UI.CustomPanel',
		displayName: 'Custom Panel',
		baseExtensionType: '',
	},
];

function createProjectWithCustomInstance(): UamProject {
	const project = createSupportedProject();
	const pkg = project.packages[0]!;
	const gauge = createLifecycleComponent('cmpGauge', 'HealthGauge');
	gauge.component.properties = {
		...createDefaultUamComponentProperties(),
		extensionType: 'ProgressBar',
		customExtensionId: 'CustomGauge',
	};
	pkg.resources.push(gauge);

	const main = pkg.resources.find((resource) => resource.id === 'cmp001');
	if (main?.kind !== 'component') throw new Error('Expected cmp001.');
	main.component.displayList.push({
		...createDisplayNodeBase('nGauge', 'healthGauge'),
		kind: 'component',
		group: '',
		resource: { resourceId: 'cmpGauge' },
		fileName: 'HealthGauge.xml',
		instanceProperties: {
			extensionType: 'ProgressBar',
			value: 40,
			max: 100,
			min: 0,
			sound: '',
			soundVolumeScale: 1,
		},
	});
	return normalizeUamProject(project);
}

test('createComponentExtensionRegistry freezes valid definitions and rejects invalid registrations', (t) => {
	const registry = createComponentExtensionRegistry(CUSTOM_EXTENSIONS);
	t.true(registry.has('CustomGauge'));
	t.true(registry.has('Game.UI.CustomPanel'));
	t.false(registry.has('UnknownExt'));
	t.deepEqual(registry.get('CustomGauge'), {
		id: 'CustomGauge',
		displayName: 'Custom Gauge',
		baseExtensionType: 'ProgressBar',
	});
	t.is(registry.list().length, 2);
	t.true(Object.isFrozen(registry));
	t.true(Object.isFrozen(registry.extensions));
	t.true(Object.isFrozen(registry.extensions[0]));

	const invalidCases: Array<[unknown, string]> = [
		['not-an-array', 'componentExtensions'],
		[[null], 'componentExtensions[0]'],
		[[{ id: '123Bad', displayName: 'Bad', baseExtensionType: '' }], 'componentExtensions[0].id'],
		[[{ id: 'Bad/Slash', displayName: 'Bad', baseExtensionType: '' }], 'componentExtensions[0].id'],
		[
			[{ id: 'ProgressBar', displayName: 'Collision', baseExtensionType: 'ProgressBar' }],
			'componentExtensions[0].id',
		],
		[
			[
				{ id: 'DupExt', displayName: 'First', baseExtensionType: '' },
				{ id: 'DupExt', displayName: 'Second', baseExtensionType: 'Button' },
			],
			'componentExtensions[1].id',
		],
		[[{ id: 'BlankName', displayName: '   ', baseExtensionType: '' }], 'componentExtensions[0].displayName'],
		[
			[{ id: 'BadBase', displayName: 'Bad Base', baseExtensionType: 'UnknownBase' }],
			'componentExtensions[0].baseExtensionType',
		],
		[
			[{ id: 'ExtraField', displayName: 'Extra', baseExtensionType: '', extra: true }],
			'componentExtensions[0].extra',
		],
	];
	for (const [definitions, expectedPath] of invalidCases) {
		const issues = validateComponentExtensionDefinitions(definitions);
		t.true(
			issues.some(
				(issue) => issue.code === 'invalid_component_extension_registry' && issue.path === expectedPath,
			),
			`expected invalid_component_extension_registry at ${expectedPath}`,
		);
		t.throws(
			() => createComponentExtensionRegistry(definitions as UamComponentExtensionDefinition[]),
			{ instanceOf: RangeError },
			expectedPath,
		);
	}
});

test('custom component extensions round-trip through transactions, XML persistence, and Undo', async (t) => {
	const registry = createComponentExtensionRegistry(CUSTOM_EXTENSIONS);
	const initial = createProjectWithCustomInstance();
	t.deepEqual(validateUamComponentExtensions(initial, registry), []);

	const before = structuredClone(initial);
	const forwardOps: UamTransactionOperation[] = [
		{
			kind: 'setComponentProps',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
			props: {
				properties: {
					...createDefaultUamComponentProperties(),
					extensionType: '',
					customExtensionId: 'Game.UI.CustomPanel',
				},
			},
		},
	];
	t.deepEqual(validateTransactionSupport(initial, forwardOps, { componentExtensions: registry }), []);
	const updated = applyUamTransaction(initial, forwardOps, { componentExtensions: registry });
	t.deepEqual(initial, before);

	const doc = materializeUamProject(updated);
	const pkg = doc.getRoot().listPackages()[0]!;
	const gaugeComponent = pkg.listComponents().find((entry) => entry.getId() === 'cmpGauge')!;
	const mainComponent = pkg.listComponents().find((entry) => entry.getId() === 'cmp001')!;
	t.is(gaugeComponent.getExtensionType(), 'ProgressBar');
	t.is(gaugeComponent.getCustomExtensionId(), 'CustomGauge');
	t.is(mainComponent.getExtensionType(), '');
	t.is(mainComponent.getCustomExtensionId(), 'Game.UI.CustomPanel');

	const reloaded = await roundTripCommittedProject(updated);
	t.deepEqual(validateUamComponentExtensions(reloaded, registry), []);
	const reloadedMain = reloaded.packages[0]!.resources.find((entry) => entry.id === 'cmp001')!;
	const reloadedGauge = reloaded.packages[0]!.resources.find((entry) => entry.id === 'cmpGauge')!;
	t.true(reloadedMain.kind === 'component' && reloadedGauge.kind === 'component');
	if (reloadedMain.kind !== 'component' || reloadedGauge.kind !== 'component') return;
	t.is(reloadedMain.component.properties.customExtensionId, 'Game.UI.CustomPanel');
	t.is(reloadedMain.component.properties.extensionType, '');
	t.is(reloadedGauge.component.properties.customExtensionId, 'CustomGauge');
	t.is(reloadedGauge.component.properties.extensionType, 'ProgressBar');
	const gaugeNode = reloadedMain.component.displayList.find((node) => node.id === 'nGauge');
	t.true(gaugeNode?.kind === 'component' && gaugeNode.instanceProperties?.extensionType === 'ProgressBar');

	const inverseOps: UamTransactionOperation[] = [
		{
			kind: 'setComponentProps',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
			props: {
				properties: createDefaultUamComponentProperties(),
			},
		},
	];
	const reverted = await applyUamTransactionAsync(reloaded, inverseOps, { componentExtensions: registry });
	const revertedReloaded = await roundTripCommittedProject(reverted);
	const revertedMain = revertedReloaded.packages[0]!.resources.find((entry) => entry.id === 'cmp001')!;
	t.true(revertedMain.kind === 'component');
	if (revertedMain.kind !== 'component') return;
	t.is(revertedMain.component.properties.customExtensionId, '');
});

test('custom component extension preflight fails closed without mutating input on unknown, mismatched, or invalid registry', (t) => {
	const registry = createComponentExtensionRegistry(CUSTOM_EXTENSIONS);
	const project = createProjectWithCustomInstance();
	const before = structuredClone(project);

	// 1. Unknown customExtensionId
	const unknownOp: UamTransactionOperation[] = [
		{
			kind: 'setComponentProps',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
			props: {
				properties: {
					...createDefaultUamComponentProperties(),
					extensionType: 'Button',
					customExtensionId: 'UnregisteredButton',
				},
			},
		},
	];
	const unknownIssues = validateTransactionSupport(project, unknownOp, { componentExtensions: registry });
	t.true(unknownIssues.some((issue) => issue.code === 'unknown_component_extension'));
	const unknownError = t.throws(() => applyUamTransaction(project, unknownOp, { componentExtensions: registry }), {
		instanceOf: UamTransactionError,
	});
	t.true(unknownError?.issues?.some((issue) => issue.code === 'unknown_component_extension') ?? false);
	t.deepEqual(project, before);

	// 2. Omitting componentExtensions keeps backwards-compatible built-in behavior
	t.deepEqual(validateTransactionSupport(project, unknownOp), []);

	// 3. Base extension mismatch on component root
	const mismatchOp: UamTransactionOperation[] = [
		{
			kind: 'setComponentProps',
			selector: { packageId: 'pkg001', componentResourceId: 'cmpGauge' },
			props: {
				properties: {
					...createDefaultUamComponentProperties(),
					extensionType: 'Button',
					customExtensionId: 'CustomGauge',
				},
			},
		},
	];
	const mismatchIssues = validateTransactionSupport(project, mismatchOp, { componentExtensions: registry });
	t.true(mismatchIssues.some((issue) => issue.code === 'component_extension_base_mismatch'));
	t.throws(() => applyUamTransaction(project, mismatchOp, { componentExtensions: registry }), {
		instanceOf: UamTransactionError,
	});
	t.deepEqual(project, before);

	// 4. Base extension mismatch on component instanceProperties
	const badInstanceOp: UamTransactionOperation[] = [
		{
			kind: 'attachDisplayNode',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
			atIndex: 0,
			node: {
				...createDisplayNodeBase('nBadInst', 'badInst'),
				kind: 'component',
				group: '',
				resource: { resourceId: 'cmpGauge' },
				instanceProperties: {
					extensionType: 'Button',
					title: 'Wrong',
					selectedTitle: '',
					icon: '',
					selectedIcon: '',
					titleColor: '',
					titleFontSize: 0,
					controller: '',
					page: '',
					checked: false,
					sound: '',
					soundVolumeScale: 1,
				},
			},
		},
	];
	const instanceIssues = validateTransactionSupport(project, badInstanceOp, { componentExtensions: registry });
	t.true(instanceIssues.some((issue) => issue.code === 'component_extension_base_mismatch'));
	t.deepEqual(project, before);

	// 5. Invalid raw registry input fails closed with invalid_component_extension_registry
	const rawBadRegistry = [
		{ id: 'Button', displayName: 'Shadow', baseExtensionType: 'Button' },
	] as unknown as UamComponentExtensionDefinition[];
	const invalidRegistryIssues = validateTransactionSupport(
		project,
		[
			{
				kind: 'attachDisplayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
				atIndex: 0,
				node: {
					...createDisplayNodeBase('nText', 'label'),
					...createDefaultUamPlainTextProperties(),
					kind: 'text',
					group: '',
					text: 'Hi',
					font: '',
					fontSize: 12,
					color: '#ffffff',
				},
			},
		],
		{ componentExtensions: rawBadRegistry },
	);
	t.true(invalidRegistryIssues.some((issue) => issue.code === 'invalid_component_extension_registry'));
	t.deepEqual(project, before);
});
