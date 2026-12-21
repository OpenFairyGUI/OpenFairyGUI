import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import {
	applyUamTransaction,
	collectInboundResourceReferences,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	createDefaultUamPlainTextProperties,
	createDefaultUamTextProperties,
	liftDocumentToUamProject,
	materializeUamProject,
	normalizeUamProject,
	validateTransactionSupport,
	validateUamProject,
	validateUamReferences,
	type UamComponentResource,
	type UamDisplayNode,
	type UamDisplayNodePropsUpdate,
	type UamGenericAssetResource,
	type UamImageResource,
	type UamListProperties,
	type UamProject,
	type UamTextInputProperties,
	type UamTransactionOperation,
} from '../src/index.js';
import { PROJECT_XML_PROTOCOL } from '../src/io/project-xml-protocol.js';
import { NodeIO } from '../src/node.js';
import {
	createControllerModel,
	createDisplayNodeBase,
	createSupportedProject,
	roundTripCommittedProject,
} from './uam-transaction-fixtures.js';

const TINY_PNG = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);
const TINY_WAV = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);

function createInspectorProject(): UamProject {
	const project = createSupportedProject();
	const pkg = project.packages[0]!;
	const imgKeep = pkg.resources[0] as UamImageResource;
	imgKeep.sourceBytes = new Uint8Array(TINY_PNG);

	const imgAlt: UamImageResource = {
		kind: 'image',
		id: 'img002',
		name: 'icon_alt.png',
		path: '/images',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		fileName: 'icon_alt.png',
		dimensions: { width: 1, height: 1 },
		image: createDefaultUamImageResourceProperties(),
		sourceBytes: new Uint8Array(TINY_PNG),
		sourcePath: '/images/icon_alt.png',
	};
	const snd001: UamGenericAssetResource = {
		kind: 'sound',
		id: 'snd001',
		name: 'click.wav',
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		fileName: 'click.wav',
		sourceBytes: new Uint8Array(TINY_WAV),
		sourcePath: '/click.wav',
	};
	const childComponent: UamComponentResource = {
		kind: 'component',
		id: 'cmpChild',
		name: 'ChildCard',
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 120, height: 60 },
			properties: {
				...createDefaultUamComponentProperties(),
				customProperties: [
					{ target: 'title', propertyId: 0, label: 'Title' },
					{ target: 'icon', propertyId: 1, label: 'Icon' },
				],
			},
			customData: '',
			displayList: [
				{
					kind: 'text',
					...createDisplayNodeBase('c0', 'title'),
					...createDefaultUamPlainTextProperties(),
					group: '',
					text: 'Default Title',
				},
			],
			controllers: [
				{
					...createControllerModel('mode'),
					exported: true,
					pages: [
						{ id: '0', name: 'idle', remark: '' },
						{ id: '1', name: 'active', remark: '' },
					],
				},
				{
					...createControllerModel('theme'),
					exported: false,
					pages: [
						{ id: '0', name: 'light', remark: '' },
						{ id: '1', name: 'dark', remark: '' },
					],
				},
			],
			transitions: [],
		},
	};
	pkg.resources.push(imgAlt, snd001, childComponent);

	const main = pkg.resources.find((resource) => resource.id === 'cmp001') as UamComponentResource;
	main.component.controllers.push({
		...createControllerModel('pager'),
		pages: [
			{ id: '0', name: 'page0', remark: '' },
			{ id: '1', name: 'page1', remark: '' },
		],
	});
	main.component.displayList.push(
		{
			kind: 'textInput',
			...createDisplayNodeBase('nInput', 'userInput'),
			...createDefaultUamPlainTextProperties(),
			group: '',
			text: '',
			promptText: 'Enter name',
			maxLength: 16,
			restrict: '',
			password: false,
			keyboardType: 0,
		},
		{
			kind: 'richText',
			...createDisplayNodeBase('nRich', 'richLabel'),
			...createDefaultUamTextProperties(),
			group: '',
			text: '[b]HP: {hp=100}[/b]',
			ubbEnabled: true,
		},
		{
			kind: 'component',
			...createDisplayNodeBase('nCard', 'cardInstance'),
			group: '',
			resource: { packageId: 'pkg001', resourceId: 'cmpChild' },
		},
	);
	return normalizeUamProject(project);
}

async function roundTripBinary(project: UamProject): Promise<UamProject> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-issue187-bin-'));
	try {
		const binPath = path.join(dir, 'Main_fui.bytes');
		const io = new NodeIO();
		await io.writeBinary(materializeUamProject(project), binPath);
		const decoded = await io.readBinary(binPath);
		return liftDocumentToUamProject(decoded);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

test('setDisplayNodeProps updates textInputProperties with int32 bounds, round-trip, publish, and lossless undo', async (t) => {
	const baseline = createInspectorProject();
	const selector = { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'nInput' };
	const updatedInput: UamTextInputProperties = {
		promptText: '[color=#999999]PIN[/color]',
		maxLength: 64,
		restrict: '0-9',
		password: true,
		keyboardType: 11,
	};
	const originalInput: UamTextInputProperties = {
		promptText: 'Enter name',
		maxLength: 16,
		restrict: '',
		password: false,
		keyboardType: 0,
	};

	const forward: UamTransactionOperation[] = [
		{
			kind: 'setDisplayNodeProps',
			selector,
			props: {
				textProperties: {
					...createDefaultUamPlainTextProperties(),
					text: '1234',
					templateVarsEnabled: true,
				},
				textInputProperties: updatedInput,
			},
		},
	];
	t.deepEqual(validateTransactionSupport(baseline, forward), []);

	const committed = applyUamTransaction(baseline, forward);
	const reloaded = await roundTripCommittedProject(committed);
	const reloadedMain = reloaded.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const reloadedNode = reloadedMain.component.displayList.find((n) => n.id === 'nInput');
	t.is(reloadedNode?.kind, 'textInput');
	if (reloadedNode?.kind === 'textInput') {
		t.is(reloadedNode.text, '1234');
		t.true(reloadedNode.templateVarsEnabled);
		t.is(reloadedNode.promptText, updatedInput.promptText);
		t.is(reloadedNode.maxLength, 64);
		t.is(reloadedNode.restrict, '0-9');
		t.true(reloadedNode.password);
		t.is(reloadedNode.keyboardType, 11);
	}

	const binaryLifted = await roundTripBinary(reloaded);
	const binMain = binaryLifted.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const binNode = binMain.component.displayList.find((n) => n.id === 'nInput');
	t.is(binNode?.kind, 'textInput');
	if (binNode?.kind === 'textInput') {
		t.is(binNode.promptText, updatedInput.promptText);
		t.is(binNode.maxLength, 64);
		t.is(binNode.restrict, '0-9');
		t.true(binNode.password);
		t.is(binNode.keyboardType, 11);
	}

	const inverse: UamTransactionOperation[] = [
		{
			kind: 'setDisplayNodeProps',
			selector,
			props: {
				textProperties: createDefaultUamPlainTextProperties(),
				textInputProperties: originalInput,
			},
		},
	];
	const reverted = applyUamTransaction(committed, inverse);
	t.deepEqual(reverted, baseline);

	// Boundary int32 max accepted; unchanged rejected
	t.deepEqual(
		validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector,
				props: { textInputProperties: { ...originalInput, maxLength: 2147483647, keyboardType: 2147483647 } },
			},
		]),
		[],
	);
	t.true(
		validateTransactionSupport(baseline, [
			{ kind: 'setDisplayNodeProps', selector, props: { textInputProperties: originalInput } },
		]).some((issue) => issue.code === 'display_node_props_unchanged'),
	);

	// Reject non-textInput targets
	for (const displayNodeId of ['n0', 'n1', 'nRich', 'nCard']) {
		const issues = validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId },
				props: { textInputProperties: updatedInput },
			},
		]);
		t.true(
			issues.some((issue) => issue.code === 'unsupported_display_node_field'),
			`expected unsupported_display_node_field for ${displayNodeId}`,
		);
	}

	// Reject invalid payloads in preflight and validateUamProject
	for (const bad of [
		{ ...originalInput, maxLength: -1 },
		{ ...originalInput, maxLength: 1.5 },
		{ ...originalInput, maxLength: 2147483648 },
		{ ...originalInput, keyboardType: -1 },
		{ ...originalInput, keyboardType: 2.5 },
		{ ...originalInput, keyboardType: 2147483648 },
		{ ...originalInput, password: 'true' as unknown as boolean },
	]) {
		t.true(
			validateTransactionSupport(baseline, [
				{ kind: 'setDisplayNodeProps', selector, props: { textInputProperties: bad } },
			]).some((issue) => issue.code === 'invalid_display_node_payload'),
		);
	}

	const badAttachIssues = validateTransactionSupport(baseline, [
		{
			kind: 'attachDisplayNode',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
			atIndex: 0,
			node: {
				kind: 'textInput',
				...createDisplayNodeBase('nBadInput', 'badInput'),
				...createDefaultUamPlainTextProperties(),
				group: '',
				promptText: '',
				maxLength: -5,
				restrict: '',
				password: false,
				keyboardType: 0,
			},
		},
	]);
	t.true(badAttachIssues.length > 0);
});

test('setDisplayNodeProps supports component propertyOverrides, controllerOverrides, pageController, retargeting, and undo', async (t) => {
	const baseline = createInspectorProject();
	const cardSelector = { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'nCard' };

	const forward: UamTransactionOperation[] = [
		{
			kind: 'setDisplayNodeProps',
			selector: cardSelector,
			props: {
				propertyOverrides: [
					{ target: 'title', propertyId: 0, value: 'Hero [img]ui://pkg001img001[/img]' },
					{ target: 'icon', propertyId: 1, value: 'ui://pkg001img001' },
					{ target: 'extra', propertyId: 2, value: '' },
				],
				controllerOverrides: 'mode,1,theme,1',
				pageController: 'pager',
			},
		},
	];
	t.deepEqual(validateTransactionSupport(baseline, forward), []);

	const committed = applyUamTransaction(baseline, forward);
	t.deepEqual(validateUamReferences(committed), []);

	// Inbound resource reference scan & retarget compatibility
	const inbound = collectInboundResourceReferences(committed, { packageId: 'pkg001', resourceId: 'img001' });
	const textOverrideRef = inbound.references.find(
		(ref) => ref.kind === 'displayNodePropertyOverride' && ref.path.includes('propertyOverrides[0].value'),
	);
	const iconOverrideRef = inbound.references.find(
		(ref) => ref.kind === 'displayNodePropertyOverride' && ref.path.includes('propertyOverrides[1].value'),
	);
	t.truthy(textOverrideRef);
	t.truthy(iconOverrideRef);
	t.true(textOverrideRef!.allowedKinds.includes('sound'));
	t.false(iconOverrideRef!.allowedKinds.includes('sound'));
	t.deepEqual([...iconOverrideRef!.allowedKinds], ['image', 'movieClip', 'component', 'spine', 'dragonBones']);
	// Exact-site propertyId=1 reference rejects non-visual retarget via allowedKinds guard
	const withLegacySoundIcon = structuredClone(committed);
	const legacyPkg = withLegacySoundIcon.packages[0]!;
	legacyPkg.resources.push({
		kind: 'sound',
		id: 'snd002',
		name: 'hover.wav',
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		fileName: 'hover.wav',
		sourceBytes: new Uint8Array(TINY_WAV),
		sourcePath: '/hover.wav',
	});
	const legacyMain = legacyPkg.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const legacyCard = legacyMain.component.displayList.find((n) => n.id === 'nCard');
	if (legacyCard?.kind === 'component' && legacyCard.propertyOverrides?.[1]) {
		legacyCard.propertyOverrides[1].value = 'ui://pkg001snd001';
	}
	t.true(
		validateTransactionSupport(withLegacySoundIcon, [
			{
				kind: 'retargetResourceReferences',
				from: { packageId: 'pkg001', resourceId: 'snd001' },
				to: { packageId: 'pkg001', resourceId: 'snd002' },
				paths: [iconOverrideRef!.path],
			},
		]).some((issue) => issue.code === 'invalid_resource_reference' && issue.message.includes('sound')),
	);

	// Sequential batch: setDisplayNodeProps({ propertyOverrides }) + retargetResourceReferences
	const retargeted = applyUamTransaction(baseline, [
		...forward,
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'img001' },
			to: { packageId: 'pkg001', resourceId: 'img002' },
		},
	]);
	const retargetedMain = retargeted.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const retargetedCard = retargetedMain.component.displayList.find((n) => n.id === 'nCard');
	t.is(retargetedCard?.kind, 'component');
	if (retargetedCard?.kind === 'component') {
		t.deepEqual(retargetedCard.propertyOverrides, [
			{ target: 'title', propertyId: 0, value: 'Hero [img]ui://pkg001img002[/img]' },
			{ target: 'icon', propertyId: 1, value: 'ui://pkg001img002' },
			{ target: 'extra', propertyId: 2, value: '' },
		]);
	}

	// XML round-trip & binary round-trip
	const reloaded = await roundTripCommittedProject(committed);
	const reloadedMain = reloaded.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const reloadedCard = reloadedMain.component.displayList.find((n) => n.id === 'nCard');
	t.is(reloadedCard?.kind, 'component');
	if (reloadedCard?.kind === 'component') {
		t.deepEqual(reloadedCard.propertyOverrides, [
			{ target: 'title', propertyId: 0, value: 'Hero [img]ui://pkg001img001[/img]' },
			{ target: 'icon', propertyId: 1, value: 'ui://pkg001img001' },
			{ target: 'extra', propertyId: 2, value: '' },
		]);
		t.is(reloadedCard.controllerOverrides, 'mode,1,theme,1');
		t.is(reloadedCard.pageController, 'pager');
	}

	const binaryLifted = await roundTripBinary(reloaded);
	const binMain = binaryLifted.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const binCard = binMain.component.displayList.find((n) => n.id === 'nCard');
	t.is(binCard?.kind, 'component');
	if (binCard?.kind === 'component') {
		t.deepEqual(binCard.propertyOverrides, [
			{ target: 'title', propertyId: 0, value: 'Hero [img]ui://pkg001img001[/img]' },
			{ target: 'icon', propertyId: 1, value: 'ui://pkg001img001' },
			{ target: 'extra', propertyId: 2, value: '' },
		]);
		t.is(binCard.controllerOverrides, 'mode,1,theme,1');
		t.is(binCard.pageController, 'pager');
	}

	// Lossless Undo clears all three optional keys
	const inverse: UamTransactionOperation[] = [
		{
			kind: 'setDisplayNodeProps',
			selector: cardSelector,
			props: {
				propertyOverrides: [],
				controllerOverrides: '',
				pageController: '',
			},
		},
	];
	const reverted = applyUamTransaction(committed, inverse);
	t.deepEqual(reverted, baseline);

	// Clearing already-empty optional fields is detected as display_node_props_unchanged
	const noopUpdates: UamDisplayNodePropsUpdate[] = [
		{ propertyOverrides: [] },
		{ controllerOverrides: '' },
		{ pageController: '' },
	];
	for (const props of noopUpdates) {
		t.true(
			validateTransactionSupport(baseline, [{ kind: 'setDisplayNodeProps', selector: cardSelector, props }]).some(
				(issue) => issue.code === 'display_node_props_unchanged',
			),
		);
	}

	// Validation rejections: unsupported targets, invalid syntax, unknown controllers/pages, broken ui:// refs
	t.true(
		validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n0' },
				props: { propertyOverrides: [{ target: 'title', propertyId: 0, value: 'x' }] },
			},
		]).some((issue) => issue.code === 'unsupported_display_node_field'),
	);
	t.true(
		validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n0' },
				props: { controllerOverrides: 'mode,1' },
			},
		]).some((issue) => issue.code === 'unsupported_display_node_field'),
	);
	t.true(
		validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n0' },
				props: { pageController: 'pager' },
			},
		]).some((issue) => issue.code === 'unsupported_display_node_field'),
	);

	// Broken ui:// in propertyOverrides (missing asset, wrong kind sound for icon, broken embedded ref in text)
	for (const propertyOverrides of [
		[{ target: 'icon', propertyId: 1, value: 'ui://pkg001missing' }],
		[{ target: 'icon', propertyId: 1, value: 'ui://pkg001snd001' }],
		[{ target: 'title', propertyId: 0, value: 'Bad [img]ui://pkg001missing[/img]' }],
	]) {
		t.true(
			validateTransactionSupport(baseline, [
				{ kind: 'setDisplayNodeProps', selector: cardSelector, props: { propertyOverrides } },
			]).some((issue) => issue.code === 'invalid_resource_reference'),
		);
	}
	// Non-ui:// values on propertyId 1 remain allowed
	t.deepEqual(
		validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector: cardSelector,
				props: { propertyOverrides: [{ target: 'icon', propertyId: 1, value: ' ' }] },
			},
		]),
		[],
	);

	// Invalid controllerOverrides syntax (including whitespace tokens) & target resolution
	for (const badOverrides of [
		'mode',
		'mode,1,',
		',1',
		'mode,',
		' , ',
		' mode,0',
		'mode ,0',
		'mode, 0',
		'mode,0 ',
		'mode,0,mode,1',
		'missingCtrl,0',
		'mode,99',
	]) {
		t.true(
			validateTransactionSupport(baseline, [
				{
					kind: 'setDisplayNodeProps',
					selector: cardSelector,
					props: { controllerOverrides: badOverrides },
				},
			]).some((issue) => issue.code === 'invalid_display_node_payload'),
			`expected rejection for controllerOverrides="${badOverrides}"`,
		);
	}

	// Duplicate (target, propertyId) pairs rejected in propertyOverrides
	t.true(
		validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector: cardSelector,
				props: {
					propertyOverrides: [
						{ target: 'title', propertyId: 0, value: 'First' },
						{ target: 'title', propertyId: 0, value: 'Second' },
					],
				},
			},
		]).some((issue) => issue.code === 'invalid_display_node_payload'),
	);
	t.deepEqual(
		validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector: cardSelector,
				props: {
					propertyOverrides: [
						{ target: 'title', propertyId: 0, value: 'Title' },
						{ target: 'title', propertyId: 1, value: 'ui://pkg001img001' },
					],
				},
			},
		]),
		[],
	);

	// Unknown parent pageController rejected
	t.true(
		validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector: cardSelector,
				props: { pageController: 'missingPager' },
			},
		]).some((issue) => issue.code === 'invalid_display_node_payload'),
	);

	// Mixed behavior batches: addController + pageController/controllerOverrides/propertyOverrides
	const mixedValidOps: UamTransactionOperation[] = [
		{
			kind: 'addController',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001', controllerName: 'pager2' },
			controller: {
				...createControllerModel('pager2'),
				pages: [{ id: 'p0', name: 'P0', remark: '' }],
			},
		},
		{
			kind: 'addController',
			selector: { packageId: 'pkg001', componentResourceId: 'cmpChild', controllerName: 'extra' },
			controller: {
				...createControllerModel('extra'),
				pages: [{ id: 'e0', name: 'E0', remark: '' }],
			},
		},
		{
			kind: 'setDisplayNodeProps',
			selector: cardSelector,
			props: {
				pageController: 'pager2',
				controllerOverrides: 'extra,e0',
				propertyOverrides: [{ target: 'icon', propertyId: 1, value: 'ui://pkg001img002' }],
			},
		},
	];
	t.deepEqual(validateTransactionSupport(baseline, mixedValidOps), []);
	const mixedApplied = applyUamTransaction(baseline, mixedValidOps);
	const mixedMain = mixedApplied.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const mixedCard = mixedMain.component.displayList.find((n) => n.id === 'nCard');
	t.is(mixedCard?.kind, 'component');
	if (mixedCard?.kind === 'component') {
		t.is(mixedCard.pageController, 'pager2');
		t.is(mixedCard.controllerOverrides, 'extra,e0');
	}

	// Mixed behavior batch catches bad pageController, bad controllerOverrides page, and bad propertyOverrides ref in preflight
	t.true(
		validateTransactionSupport(baseline, [
			mixedValidOps[0]!,
			{ kind: 'setDisplayNodeProps', selector: cardSelector, props: { pageController: 'nope' } },
		]).some((issue) => issue.code === 'invalid_display_node_payload'),
	);
	t.true(
		validateTransactionSupport(baseline, [
			mixedValidOps[1]!,
			{
				kind: 'setDisplayNodeProps',
				selector: cardSelector,
				props: { controllerOverrides: 'extra,missingPage' },
			},
		]).some((issue) => issue.code === 'invalid_display_node_payload'),
	);
	t.true(
		validateTransactionSupport(baseline, [
			mixedValidOps[0]!,
			{
				kind: 'setDisplayNodeProps',
				selector: cardSelector,
				props: { propertyOverrides: [{ target: 'icon', propertyId: 1, value: 'ui://pkg001missing' }] },
			},
		]).some((issue) => issue.code === 'invalid_resource_reference'),
	);

	// Stale baseline controllerOverrides (e.g. official TurnPage/Pages.xml) still passes validateUamProject and can be cleared
	const withStale = structuredClone(baseline);
	const staleMain = withStale.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const staleCard = staleMain.component.displayList.find((n) => n.id === 'nCard');
	if (staleCard?.kind === 'component') staleCard.controllerOverrides = 'mode,1,staleDeleted,0';
	t.deepEqual(validateUamProject(withStale), []);
	t.deepEqual(
		validateTransactionSupport(withStale, [
			{ kind: 'setDisplayNodeProps', selector: cardSelector, props: { controllerOverrides: '' } },
		]),
		[],
	);
});

test('setDisplayNodeProps pageController supports all 6 component-derived display node kinds', async (t) => {
	const baseline = createInspectorProject();
	const main = baseline.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const derivedNodes: UamDisplayNode[] = [
		{
			kind: 'button',
			...createDisplayNodeBase('dBtn', 'btn'),
			group: '',
			src: 'cmpChild',
			packageId: 'pkg001',
			title: 'OK',
			icon: '',
			titleColor: '',
			titleFontSize: 0,
			sound: '',
			soundVolumeScale: 1,
			selectedTitle: '',
			selectedIcon: '',
			mode: 0,
			downEffect: 0,
			downEffectValue: 0.8,
		},
		{
			kind: 'label',
			...createDisplayNodeBase('dLbl', 'lbl'),
			group: '',
			src: 'cmpChild',
			packageId: 'pkg001',
			title: 'Lbl',
			icon: '',
			titleColor: '',
			titleFontSize: 0,
			sound: '',
			soundVolumeScale: 1,
			inputSettings: null,
		},
		{
			kind: 'comboBox',
			...createDisplayNodeBase('dCombo', 'combo'),
			group: '',
			src: 'cmpChild',
			packageId: 'pkg001',
			title: 'Combo',
			icon: '',
			titleColor: '',
			titleFontSize: 0,
			sound: '',
			soundVolumeScale: 1,
			items: [],
			icons: [],
			values: [],
			selectedIndex: -1,
			visibleItemCount: 0,
			popupDirection: 0,
		},
		{
			kind: 'progressBar',
			...createDisplayNodeBase('dProg', 'prog'),
			group: '',
			src: 'cmpChild',
			packageId: 'pkg001',
			titleType: 0,
			min: 0,
			max: 100,
			value: 50,
			reverse: false,
			sound: '',
			soundVolumeScale: 1,
		},
		{
			kind: 'slider',
			...createDisplayNodeBase('dSlider', 'slider'),
			group: '',
			src: 'cmpChild',
			packageId: 'pkg001',
			titleType: 0,
			min: 0,
			max: 100,
			value: 20,
			wholeNumbers: false,
		},
		{
			kind: 'scrollBar',
			...createDisplayNodeBase('dScroll', 'scroll'),
			group: '',
			src: 'cmpChild',
			packageId: 'pkg001',
			fixedGripSize: false,
		},
	];
	main.component.displayList.push(...derivedNodes);
	const normalized = normalizeUamProject(baseline);

	const forward: UamTransactionOperation[] = derivedNodes.map((node) => ({
		kind: 'setDisplayNodeProps',
		selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: node.id },
		props: { pageController: 'pager' },
	}));
	t.deepEqual(validateTransactionSupport(normalized, forward), []);
	const committed = applyUamTransaction(normalized, forward);
	const committedMain = committed.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	for (const node of derivedNodes) {
		const updated = committedMain.component.displayList.find((n) => n.id === node.id);
		t.true(updated !== undefined && 'pageController' in updated && updated.pageController === 'pager');
	}

	const inverse: UamTransactionOperation[] = derivedNodes.map((node) => ({
		kind: 'setDisplayNodeProps',
		selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: node.id },
		props: { pageController: '' },
	}));
	t.deepEqual(applyUamTransaction(committed, inverse), normalized);
});

test('setComponentProps updates root relations and customData with batch projection, publish, and undo', async (t) => {
	const baseline = createInspectorProject();
	const selector = { packageId: 'pkg001', componentResourceId: 'cmp001' };

	const forward: UamTransactionOperation[] = [
		{
			kind: 'setComponentProps',
			selector,
			props: {
				relations: [
					{ targetNodeId: 'n1', type: 14, usePercent: false },
					{ targetNodeId: 'n1', type: 23, usePercent: false },
				],
				customData: 'panel=inspector-root',
			},
		},
	];
	t.deepEqual(validateTransactionSupport(baseline, forward), []);

	const committed = applyUamTransaction(baseline, forward);
	const reloaded = await roundTripCommittedProject(committed);
	const reloadedMain = reloaded.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	t.is(reloadedMain.component.customData, 'panel=inspector-root');
	t.deepEqual(reloadedMain.component.relations, [
		{ targetNodeId: 'n1', type: 14, usePercent: false },
		{ targetNodeId: 'n1', type: 23, usePercent: false },
	]);

	const binaryLifted = await roundTripBinary(reloaded);
	const binMain = binaryLifted.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	t.is(binMain.component.customData, 'panel=inspector-root');
	t.deepEqual(binMain.component.relations, [
		{ targetNodeId: 'n1', type: 14, usePercent: false },
		{ targetNodeId: 'n1', type: 23, usePercent: false },
	]);

	// Lossless Undo restores undefined relations and empty customData
	const reverted = applyUamTransaction(committed, [
		{
			kind: 'setComponentProps',
			selector,
			props: { relations: [], customData: '' },
		},
	]);
	t.deepEqual(reverted, baseline);

	// Same-batch attachDisplayNode + setComponentProps({ relations }) targeting newly attached node
	const batchAttachRel: UamTransactionOperation[] = [
		{
			kind: 'attachDisplayNode',
			selector,
			atIndex: 0,
			node: {
				kind: 'text',
				...createDisplayNodeBase('nNew', 'dynamicLabel'),
				...createDefaultUamPlainTextProperties(),
				group: '',
				text: 'Dynamic',
			},
		},
		{
			kind: 'setComponentProps',
			selector,
			props: {
				relations: [{ targetNodeId: 'nNew', type: 19, usePercent: false }],
			},
		},
	];
	t.deepEqual(validateTransactionSupport(baseline, batchAttachRel), []);
	const batchApplied = applyUamTransaction(baseline, batchAttachRel);
	const batchMain = batchApplied.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	t.deepEqual(batchMain.component.relations, [{ targetNodeId: 'nNew', type: 19, usePercent: false }]);

	// Detaching a node still targeted by root relation fails; clearing relation first succeeds
	t.true(
		validateTransactionSupport(committed, [
			{
				kind: 'detachDisplayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
			},
		]).some((issue) => issue.code === 'invalid_component_payload'),
	);
	t.deepEqual(
		validateTransactionSupport(committed, [
			{ kind: 'setComponentProps', selector, props: { relations: [] } },
			{
				kind: 'detachDisplayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
			},
		]),
		[],
	);

	// Invalid root relations rejected in preflight
	for (const relations of [
		[{ targetNodeId: '', type: 14, usePercent: false }],
		[{ targetNodeId: 'missing', type: 14, usePercent: false }],
		[{ targetNodeId: 'n1', type: -1, usePercent: false }],
		[{ targetNodeId: 'n1', type: 25, usePercent: false }],
		[{ targetNodeId: 'n1', type: 14, usePercent: 'false' as unknown as boolean }],
	]) {
		t.true(
			validateTransactionSupport(baseline, [{ kind: 'setComponentProps', selector, props: { relations } }]).some(
				(issue) => issue.code === 'invalid_component_payload',
			),
		);
	}
	t.true(
		validateTransactionSupport(baseline, [{ kind: 'setComponentProps', selector, props: {} }]).some(
			(issue) => issue.code === 'invalid_component_payload',
		),
	);

	// Mixed behavior batch rejects unknown root relation target in preflight
	t.true(
		validateTransactionSupport(baseline, [
			{
				kind: 'addController',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', controllerName: 'cExtra' },
				controller: createControllerModel('cExtra'),
			},
			{
				kind: 'setComponentProps',
				selector,
				props: { relations: [{ targetNodeId: 'missing', type: 14, usePercent: false }] },
			},
		]).some((issue) => issue.code === 'invalid_component_payload'),
	);
});

test('UamRichTextNode lifts, materializes, publishes, and updates templateVarsEnabled and faceDilate losslessly', async (t) => {
	const baseline = createInspectorProject();
	const richSelector = { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'nRich' };

	const forward: UamTransactionOperation[] = [
		{
			kind: 'setDisplayNodeProps',
			selector: richSelector,
			props: {
				textProperties: {
					...createDefaultUamTextProperties(),
					text: '[b]HP: {hp=100}[/b]',
					ubbEnabled: true,
					templateVarsEnabled: true,
					faceDilate: 0.35,
				},
			},
		},
	];
	t.deepEqual(validateTransactionSupport(baseline, forward), []);

	const committed = applyUamTransaction(baseline, forward);
	const reloaded = await roundTripCommittedProject(committed);
	const reloadedMain = reloaded.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const reloadedRich = reloadedMain.component.displayList.find((n) => n.id === 'nRich');
	t.is(reloadedRich?.kind, 'richText');
	if (reloadedRich?.kind === 'richText') {
		t.true(reloadedRich.templateVarsEnabled);
		t.is(reloadedRich.faceDilate, 0.35);
	}

	const binaryLifted = await roundTripBinary(reloaded);
	const binMain = binaryLifted.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const binRich = binMain.component.displayList.find((n) => n.id === 'nRich');
	t.is(binRich?.kind, 'richText');
	if (binRich?.kind === 'richText') {
		t.true(binRich.templateVarsEnabled);
		t.true(Math.abs(binRich.faceDilate - 0.35) < 1e-5);
	}

	// Lossless Undo restores defaults (false / 0)
	const reverted = applyUamTransaction(committed, [
		{
			kind: 'setDisplayNodeProps',
			selector: richSelector,
			props: {
				textProperties: {
					...createDefaultUamTextProperties(),
					text: '[b]HP: {hp=100}[/b]',
					ubbEnabled: true,
					templateVarsEnabled: false,
					faceDilate: 0,
				},
			},
		},
	]);
	t.deepEqual(reverted, baseline);

	// Reject plain-text-only demoText and invalid faceDilate / templateVarsEnabled on richText
	t.true(
		validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector: richSelector,
				props: { textProperties: createDefaultUamPlainTextProperties() },
			},
		]).some((issue) => issue.code === 'invalid_display_node_payload'),
	);
	t.true(
		validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector: richSelector,
				props: { textProperties: { ...createDefaultUamTextProperties(), faceDilate: Number.NaN } },
			},
		]).some((issue) => issue.code === 'invalid_display_node_payload'),
	);

	// Protocol table declares vars and faceDilate on richText
	t.is(PROJECT_XML_PROTOCOL.richText.attrs.vars.canonical, 'vars');
	t.is(PROJECT_XML_PROTOCOL.richText.attrs.faceDilate.canonical, 'faceDilate');
});

test('PR #189 review regressions: listItems propertyOverrides refs, icon allowedKinds, lifecycle controllerOverrides, duplicate overrides, and mixed projection errors', (t) => {
	const baseline = createInspectorProject();
	const main = baseline.packages[0]!.resources.find((r) => r.id === 'cmp001') as UamComponentResource;
	const baseListProps: UamListProperties = {
		layout: 0,
		align: 0,
		vAlign: 0,
		lineGap: 0,
		columnGap: 0,
		lineCount: 0,
		columnCount: 0,
		selectionMode: 0,
		autoResizeItem: true,
		autoClearItems: false,
		childrenRenderOrder: 0,
		apexIndex: 0,
		defaultItem: 'ui://pkg001cmpChild',
		src: '',
		overflow: 0,
		scrollType: 1,
		scrollBarDisplay: 0,
		scrollBarFlags: 0,
		scrollBarMargin: { top: 0, bottom: 0, left: 0, right: 0 },
		vtScrollBarRes: '',
		hzScrollBarRes: '',
		headerRes: '',
		footerRes: '',
		margin: { top: 0, bottom: 0, left: 0, right: 0 },
		clipSoftness: { x: 0, y: 0 },
		scrollItemToViewOnClick: true,
		foldInvisibleItems: false,
		listItems: [],
		pageController: '',
		controllerOverrides: '',
		selectionController: '',
	};
	main.component.displayList.push({
		kind: 'list',
		...createDisplayNodeBase('nList', 'items'),
		group: '',
		...baseListProps,
	});
	const listSelector = { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'nList' };
	const makeListPropsWithOverrides = (
		propertyOverrides: Array<{ target: string; propertyId: number; value: string }>,
	): UamListProperties => ({
		...baseListProps,
		listItems: [
			{
				title: 'Row',
				icon: null,
				url: null,
				name: null,
				selectedTitle: null,
				selectedIcon: null,
				level: 0,
				isFolder: null,
				propertyOverrides,
			},
		],
	});

	// 1. Standalone setDisplayNodeProps({ listProperties }) validates listItems[].propertyOverrides refs
	for (const badOverrides of [
		[{ target: 'icon', propertyId: 1, value: 'ui://pkg001missing' }],
		[{ target: 'icon', propertyId: 1, value: 'ui://pkg001snd001' }],
		[{ target: 'title', propertyId: 0, value: 'Broken [img]ui://pkg001missing[/img]' }],
	]) {
		t.true(
			validateTransactionSupport(baseline, [
				{
					kind: 'setDisplayNodeProps',
					selector: listSelector,
					props: { listProperties: makeListPropsWithOverrides(badOverrides) },
				},
			]).some((issue) => issue.code === 'invalid_resource_reference'),
			`expected listProperties preflight rejection for ${JSON.stringify(badOverrides)}`,
		);
	}

	// Duplicate (target, propertyId) inside listItems[].propertyOverrides rejected
	t.true(
		validateTransactionSupport(baseline, [
			{
				kind: 'setDisplayNodeProps',
				selector: listSelector,
				props: {
					listProperties: makeListPropsWithOverrides([
						{ target: 'icon', propertyId: 1, value: 'ui://pkg001img001' },
						{ target: 'icon', propertyId: 1, value: 'ui://pkg001img002' },
					]),
				},
			},
		]).some((issue) => issue.code === 'invalid_display_node_payload'),
	);

	// 2. Valid listItems[].propertyOverrides reports VISUAL_KINDS for propertyId=1 and ALL_RESOURCE_KINDS for propertyId=0
	const committedList = applyUamTransaction(baseline, [
		{
			kind: 'setDisplayNodeProps',
			selector: listSelector,
			props: {
				listProperties: makeListPropsWithOverrides([
					{ target: 'title', propertyId: 0, value: 'Row [img]ui://pkg001img001[/img]' },
					{ target: 'icon', propertyId: 1, value: 'ui://pkg001img001' },
				]),
			},
		},
	]);
	const listInbound = collectInboundResourceReferences(committedList, { packageId: 'pkg001', resourceId: 'img001' });
	const listTextRef = listInbound.references.find(
		(ref) => ref.kind === 'displayNodeListItemPropertyOverride' && ref.path.includes('propertyOverrides[0].value'),
	);
	const listIconRef = listInbound.references.find(
		(ref) => ref.kind === 'displayNodeListItemPropertyOverride' && ref.path.includes('propertyOverrides[1].value'),
	);
	t.truthy(listTextRef);
	t.truthy(listIconRef);
	t.true(listTextRef!.allowedKinds.includes('sound'));
	t.false(listIconRef!.allowedKinds.includes('sound'));
	t.deepEqual([...listIconRef!.allowedKinds], ['image', 'movieClip', 'component', 'spine', 'dragonBones']);
	t.true(
		validateTransactionSupport(committedList, [
			{
				kind: 'retargetResourceReferences',
				from: { packageId: 'pkg001', resourceId: 'img001' },
				to: { packageId: 'pkg001', resourceId: 'snd001' },
				paths: [listIconRef!.path],
			},
		]).some((issue) => issue.code === 'invalid_resource_payload'),
	);

	// 3. Mixed behavior transaction validates listItems[].propertyOverrides too
	const addCtrlOp: UamTransactionOperation = {
		kind: 'addController',
		selector: { packageId: 'pkg001', componentResourceId: 'cmp001', controllerName: 'extraListCtrl' },
		controller: {
			...createControllerModel('extraListCtrl'),
			pages: [{ id: '0', name: 'P0', remark: '' }],
		},
	};
	t.true(
		validateTransactionSupport(baseline, [
			addCtrlOp,
			{
				kind: 'setDisplayNodeProps',
				selector: listSelector,
				props: {
					listProperties: makeListPropsWithOverrides([
						{ target: 'icon', propertyId: 1, value: 'ui://pkg001missing' },
					]),
				},
			},
		]).some((issue) => issue.code === 'invalid_resource_reference'),
	);

	// 4. attachDisplayNode and addComponent validate controllerOverrides syntax/targets and duplicate propertyOverrides
	const makeAttachedCard = (
		id: string,
		overrides: {
			controllerOverrides?: string;
			propertyOverrides?: Array<{ target: string; propertyId: number; value: string }>;
		},
	): UamDisplayNode => ({
		kind: 'component',
		...createDisplayNodeBase(id, id),
		group: '',
		resource: { packageId: 'pkg001', resourceId: 'cmpChild' },
		...overrides,
	});

	for (const badControllerOverrides of ['broken', ' , ', ' mode , 0 ', 'missingCtrl,0', 'mode,99']) {
		t.true(
			validateTransactionSupport(baseline, [
				{
					kind: 'attachDisplayNode',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
					atIndex: main.component.displayList.length,
					node: makeAttachedCard('nAttachBad', { controllerOverrides: badControllerOverrides }),
				},
			]).some((issue) => issue.code === 'invalid_display_node_payload'),
			`attachDisplayNode should reject controllerOverrides="${badControllerOverrides}"`,
		);
		t.true(
			validateTransactionSupport(baseline, [
				{
					kind: 'addComponent',
					selector: { packageId: 'pkg001' },
					atIndex: baseline.packages[0]!.resources.length,
					component: {
						kind: 'component',
						id: 'cmpNewBad',
						name: 'NewBad',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 100, height: 100 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							displayList: [makeAttachedCard('cBad', { controllerOverrides: badControllerOverrides })],
							controllers: [],
							transitions: [],
						},
					},
				},
			]).some(
				(issue) => issue.code === 'invalid_display_node_payload' || issue.code === 'invalid_component_payload',
			),
			`addComponent should reject controllerOverrides="${badControllerOverrides}"`,
		);
	}

	// Duplicate propertyOverrides on attachDisplayNode rejected; valid attachDisplayNode accepted
	t.true(
		validateTransactionSupport(baseline, [
			{
				kind: 'attachDisplayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
				atIndex: main.component.displayList.length,
				node: makeAttachedCard('nAttachDup', {
					propertyOverrides: [
						{ target: 'title', propertyId: 0, value: 'A' },
						{ target: 'title', propertyId: 0, value: 'B' },
					],
				}),
			},
		]).some((issue) => issue.code === 'invalid_display_node_payload'),
	);
	t.deepEqual(
		validateTransactionSupport(baseline, [
			{
				kind: 'attachDisplayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
				atIndex: main.component.displayList.length,
				node: makeAttachedCard('nAttachOk', {
					controllerOverrides: 'mode,1',
					propertyOverrides: [{ target: 'icon', propertyId: 1, value: 'ui://pkg001img001' }],
				}),
			},
		]),
		[],
	);

	// Mixed behavior batch catches bad attachDisplayNode controllerOverrides too
	t.true(
		validateTransactionSupport(baseline, [
			addCtrlOp,
			{
				kind: 'attachDisplayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
				atIndex: main.component.displayList.length,
				node: makeAttachedCard('nAttachMixedBad', { controllerOverrides: 'mode,99' }),
			},
		]).some((issue) => issue.code === 'invalid_display_node_payload'),
	);

	// 5. Mixed behavior batch reports projection_failed instead of silently swallowing preceding operation failures
	t.true(
		validateTransactionSupport(baseline, [
			{
				kind: 'addController',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', controllerName: 'dupCtrl' },
				controller: createControllerModel('dupCtrl'),
			},
			{
				kind: 'addController',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', controllerName: 'dupCtrl' },
				controller: createControllerModel('dupCtrl'),
			},
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'nCard' },
				props: { pageController: 'dupCtrl' },
			},
		]).some((issue) => issue.code === 'projection_failed'),
	);
});
