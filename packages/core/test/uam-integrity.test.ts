import test from 'ava';
import {
	createComponentExtensionRegistry,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	createDefaultUamPlainTextProperties,
	diffUamProjectIntegrityIssues,
	ProjectType,
	validateUamCrossComponentIntegrity,
	type UamComponentResource,
	type UamDisplayNodeBase,
	type UamListItemData,
	type UamListProperties,
	type UamProject,
} from '../src/index.js';

function defaultListProps(overrides: Partial<UamListProperties> = {}): UamListProperties {
	return {
		layout: 0,
		align: 0,
		vAlign: 0,
		lineGap: 0,
		columnGap: 0,
		lineCount: 0,
		columnCount: 0,
		selectionMode: 0,
		defaultItem: '',
		autoResizeItem: true,
		childrenRenderOrder: 0,
		apexIndex: 0,
		src: '',
		overflow: 2,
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
		scrollItemToViewOnClick: false,
		foldInvisibleItems: false,
		autoClearItems: false,
		listItems: [],
		pageController: '',
		controllerOverrides: '',
		selectionController: '',
		...overrides,
	};
}

function listItem(overrides: Partial<UamListItemData> = {}): UamListItemData {
	return {
		title: null,
		icon: null,
		url: null,
		name: null,
		selectedTitle: null,
		selectedIcon: null,
		level: 0,
		isFolder: null,
		...overrides,
	};
}

function baseNode(id: string, name: string): Omit<UamDisplayNodeBase, 'kind'> {
	return {
		id,
		name,
		position: { x: 0, y: 0 },
		size: { width: 100, height: 40 },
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
		blendMode: 'normal',
		filter: '',
		filterData: '',
		customData: '',
		relations: [],
		gears: [],
	};
}

function createIntegrityProject(): UamProject {
	const cardComponent: UamComponentResource = {
		kind: 'component',
		id: 'cmpCard',
		name: 'Card',
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 200, height: 80 },
			properties: {
				...createDefaultUamComponentProperties(),
				extensionType: 'Button',
				hitTest: 'img001,0,0',
				customProperties: [{ target: 'title', propertyId: 0, label: 'Title' }],
			},
			customData: '',
			displayList: [
				{
					kind: 'text',
					...baseNode('nTitle', 'title'),
					...createDefaultUamPlainTextProperties(),
					group: '',
					text: 'Card',
				},
			],
			controllers: [
				{
					name: 'state',
					selectedIndex: 0,
					autoRadioGroupDepth: false,
					alias: '',
					exported: true,
					homePageType: 'default',
					homePage: '',
					pages: [
						{ id: '0', name: 'idle', remark: '' },
						{ id: '1', name: 'selected', remark: '' },
					],
					actions: [],
				},
			],
			transitions: [],
		},
	};

	const mainComponent: UamComponentResource = {
		kind: 'component',
		id: 'cmpMain',
		name: 'Main',
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 640, height: 360 },
			properties: createDefaultUamComponentProperties(),
			customData: '',
			displayList: [
				{
					kind: 'component',
					...baseNode('nCard', 'card'),
					group: '',
					resource: { resourceId: 'cmpCard' },
					controllerOverrides: 'state,1',
					propertyOverrides: [{ target: 'title', propertyId: 0, value: 'Hero' }],
					instanceProperties: {
						extensionType: 'Button',
						title: 'Press',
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
				{
					kind: 'list',
					...baseNode('nList', 'list'),
					group: '',
					...defaultListProps({
						defaultItem: 'ui://pkg001cmpCard',
						controllerOverrides: 'state,0',
						listItems: [
							listItem({
								title: 'Row 1',
								controllers: 'state,1',
								propertyOverrides: [{ target: 'title', propertyId: 0, value: 'Item 1' }],
							}),
						],
					}),
				},
			],
			controllers: [],
			transitions: [],
		},
	};

	return {
		projectId: 'proj_integrity',
		projectType: ProjectType.Unity,
		version: '3.0',
		branches: [],
		settings: {
			publish: {},
			common: { tipsRes: 'ui://pkg001cmpCard' },
			adaptation: {},
			customProperties: {},
			i18n: { langFiles: [] },
		},
		packages: [
			{
				id: 'pkg001',
				name: 'MainPkg',
				compressPNG: false,
				jpegQuality: 80,
				publish: null,
				branchNames: [],
				folders: [],
				resources: [
					{
						kind: 'image',
						id: 'img001',
						name: 'hitmask',
						fileName: 'hitmask.png',
						path: '/',
						exported: false,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 4, height: 4 },
						image: createDefaultUamImageResourceProperties(),
					},
					cardComponent,
					mainComponent,
				],
			},
		],
	};
}

test('validateUamCrossComponentIntegrity accepts valid cross-component references, hitTest, overrides, and extensions', (t) => {
	const project = createIntegrityProject();
	t.deepEqual(validateUamCrossComponentIntegrity(project), []);
});

test('validateUamCrossComponentIntegrity detects broken hitTest, settings.common, overrides, and extension mismatches', (t) => {
	const project = createIntegrityProject();
	const pkg = project.packages[0]!;
	const card = pkg.resources[1] as UamComponentResource;

	// Break pixel hitTest image reference (remove img001)
	pkg.resources.splice(0, 1);
	// Break controller page & controller on Card
	card.component.controllers[0]!.pages = [{ id: '0', name: 'idle', remark: '' }];
	// Remove title child and customProperty on Card
	card.component.displayList = [];
	card.component.properties.customProperties = [];
	// Change Card extensionType from Button to plain component
	card.component.properties.extensionType = '';
	// Break settings.common.tipsRes
	project.settings.common = { tipsRes: 'ui://pkg001missing' };

	const issues = validateUamCrossComponentIntegrity(project);
	t.true(
		issues.some(
			(issue) => issue.path.endsWith('.properties.hitTest') && issue.code === 'dangling_resource_reference',
		),
	);
	t.true(
		issues.some(
			(issue) => issue.path === 'settings.common.tipsRes' && issue.code === 'dangling_resource_reference',
		),
	);
	t.true(
		issues.some(
			(issue) =>
				issue.path.includes('.displayList[0].controllerOverrides') &&
				issue.code === 'dangling_resource_reference',
		),
	);
	t.true(
		issues.some(
			(issue) =>
				issue.path.includes('.displayList[1].listItems[0].controllers') &&
				issue.code === 'dangling_resource_reference',
		),
	);
	t.true(
		issues.some(
			(issue) =>
				issue.path.includes('.displayList[0].propertyOverrides[0].target') &&
				issue.code === 'dangling_resource_reference',
		),
	);
	t.true(
		issues.some(
			(issue) =>
				issue.path.includes('.displayList[1].listItems[0].propertyOverrides[0].target') &&
				issue.code === 'dangling_resource_reference',
		),
	);
	t.true(
		issues.some(
			(issue) =>
				issue.path.includes('.displayList[0].instanceProperties') &&
				issue.code === 'component_extension_base_mismatch',
		),
	);
});

test('validateUamCrossComponentIntegrity validates custom componentExtensions when registry is supplied', (t) => {
	const project = createIntegrityProject();
	const card = project.packages[0]!.resources[1] as UamComponentResource;
	card.component.properties.customExtensionId = 'App.MissingButton';
	const registry = createComponentExtensionRegistry([
		{ id: 'App.KnownButton', displayName: 'Known Button', baseExtensionType: 'Button' },
	]);
	const issues = validateUamCrossComponentIntegrity(project, { componentExtensions: registry });
	t.true(issues.some((issue) => issue.code === 'unknown_component_extension'));
});

test('diffUamProjectIntegrityIssues ignores pre-existing unrelated issues even when resource indices shift', (t) => {
	const baseline = createIntegrityProject();
	const pkg = baseline.packages[0]!;
	// Add a newly created component BEFORE an unrelated component that already has a pre-existing broken ref
	const addedTemp: UamComponentResource = {
		kind: 'component',
		id: 'cmpAdded',
		name: 'AddedTemp',
		path: '/',
		exported: false,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 100, height: 100 },
			properties: createDefaultUamComponentProperties(),
			customData: '',
			displayList: [],
			controllers: [],
			transitions: [],
		},
	};
	const legacyBroken: UamComponentResource = {
		kind: 'component',
		id: 'cmpLegacy',
		name: 'LegacyBroken',
		path: '/',
		exported: false,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 100, height: 100 },
			properties: createDefaultUamComponentProperties(),
			customData: '',
			displayList: [
				{
					kind: 'image',
					...baseNode('nBroken', 'broken'),
					group: '',
					resource: { resourceId: 'missing_img' },
					color: '#ffffff',
					flip: 0,
					fillMethod: 0,
					fillOrigin: 0,
					fillClockwise: true,
					fillAmount: 1,
				},
			],
			controllers: [],
			transitions: [],
		},
	};
	pkg.resources.push(addedTemp, legacyBroken);

	// Removing cmpAdded shifts cmpLegacy's index from 4 -> 3, but introduces ZERO new issues.
	const projected = structuredClone(baseline);
	projected.packages[0]!.resources = projected.packages[0]!.resources.filter((res) => res.id !== 'cmpAdded');
	t.deepEqual(diffUamProjectIntegrityIssues(baseline, projected), []);

	// Removing img001 DOES introduce a new pixel hitTest regression on cmpCard.
	const brokenHitTest = structuredClone(baseline);
	brokenHitTest.packages[0]!.resources = brokenHitTest.packages[0]!.resources.filter((res) => res.id !== 'img001');
	const delta = diffUamProjectIntegrityIssues(baseline, brokenHitTest);
	t.is(delta.length, 1);
	t.true(delta[0]!.path.endsWith('.properties.hitTest'));
});
