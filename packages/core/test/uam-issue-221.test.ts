import test from 'ava';
import {
	applyUamTransaction,
	collectInboundResourceReferences,
	ControllerActionType,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	liftDocumentToUamProject,
	materializeUamProject,
	normalizeUamProject,
	ProjectReader,
	ProjectType,
	ProjectWriter,
	TransitionActionType,
	validateTransactionSupport,
	validateUamProject,
	type FileSystem,
	type UamComponentResource,
	type UamImageProperties,
	type UamListNode,
	type UamPackagePublish,
	type UamProject,
} from '../src/index.js';
import {
	createControllerModel,
	createLookGear,
	createNonLookGears,
	createTransitionModel,
} from './uam-transaction-fixtures.js';

const PNG_1X1 = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);

class MemoryFs implements FileSystem {
	readonly files = new Map<string, string | Uint8Array>();
	readonly dirs = new Set<string>();

	async readFile(filePath: string): Promise<string> {
		const data = this.files.get(filePath);
		if (data === undefined) throw new Error(`ENOENT: ${filePath}`);
		return typeof data === 'string' ? data : new TextDecoder().decode(data);
	}

	async readFileRaw(filePath: string): Promise<Uint8Array> {
		const data = this.files.get(filePath);
		if (data === undefined) throw new Error(`ENOENT: ${filePath}`);
		return typeof data === 'string' ? new TextEncoder().encode(data) : data.slice();
	}

	async writeFile(filePath: string, content: string): Promise<void> {
		this.files.set(filePath, content);
	}

	async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
		this.files.set(filePath, data.slice());
	}

	async mkdir(dirPath: string): Promise<void> {
		this.dirs.add(dirPath);
	}

	async readdir(dirPath: string): Promise<string[]> {
		if (this.files.has(dirPath)) {
			throw Object.assign(new Error(`ENOTDIR: ${dirPath}`), { code: 'ENOTDIR' });
		}
		const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
		const entries = new Set<string>();
		for (const key of this.files.keys()) {
			if (!key.startsWith(prefix)) continue;
			const rest = key.slice(prefix.length);
			if (!rest) continue;
			entries.add(rest.split('/')[0]!);
		}
		for (const dir of this.dirs) {
			if (!dir.startsWith(prefix)) continue;
			const rest = dir.slice(prefix.length);
			if (!rest) continue;
			entries.add(rest.split('/')[0]!);
		}
		return [...entries].sort();
	}

	async exists(targetPath: string): Promise<boolean> {
		if (this.files.has(targetPath) || this.dirs.has(targetPath)) return true;
		const prefix = targetPath.endsWith('/') ? targetPath : `${targetPath}/`;
		for (const key of this.files.keys()) if (key.startsWith(prefix)) return true;
		return false;
	}

	async isDirectory(targetPath: string): Promise<boolean> {
		if (this.dirs.has(targetPath)) return true;
		const prefix = targetPath.endsWith('/') ? targetPath : `${targetPath}/`;
		for (const key of this.files.keys()) if (key.startsWith(prefix)) return true;
		return false;
	}

	async deleteFile(filePath: string): Promise<void> {
		this.files.delete(filePath);
	}

	join(...parts: string[]): string {
		return parts.filter(Boolean).join('/').replace(/\/+/g, '/');
	}

	dirname(filePath: string): string {
		const index = filePath.lastIndexOf('/');
		return index > 0 ? filePath.slice(0, index) : '';
	}
}

async function roundTripXml(project: UamProject): Promise<UamProject> {
	const fs = new MemoryFs();
	const doc = materializeUamProject(project);
	await new ProjectWriter(fs).write(doc, 'proj/Demo.fairy');
	const reloadedDoc = await new ProjectReader(fs).read('proj/Demo.fairy', { hydrateResourceBytes: true });
	return liftDocumentToUamProject(reloadedDoc);
}

function defaultImageProps(): UamImageProperties {
	return {
		color: '#ffffff',
		flip: 0,
		fillMethod: 0,
		fillOrigin: 0,
		fillClockwise: true,
		fillAmount: 1,
	};
}

function defaultPublish(name: string): UamPackagePublish {
	return {
		name,
		path: '',
		branchPath: '',
		packageCount: 2,
		genCode: false,
		codePath: '',
		excludedResourceIds: [],
		maxAtlasIndex: 10,
		useGlobalAtlasSettings: true,
		maxAtlasSize: 2048,
		sizeOption: 'pot',
		forceSquare: false,
		allowRotation: false,
		paging: true,
		extractAlpha: false,
		atlases: [],
	};
}

function makeBaseNode(id: string, name: string) {
	return {
		id,
		name,
		position: { x: 0, y: 0 },
		size: { width: 100, height: 40 },
		locked: false,
		aspect: false,
		minSize: { width: 0, height: 0 },
		maxSize: { width: 0, height: 0 },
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
	};
}

function makeListNode(id: string, name: string, overrides: Partial<UamListNode> = {}): UamListNode {
	return {
		kind: 'list',
		...makeBaseNode(id, name),
		layout: 0,
		align: 0,
		vAlign: 0,
		lineGap: 4,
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
		scrollItemToViewOnClick: true,
		foldInvisibleItems: false,
		autoClearItems: false,
		listItems: [],
		pageController: '',
		controllerOverrides: '',
		selectionController: '',
		...overrides,
	};
}

function createCascadeProject(): UamProject {
	const btnComp: UamComponentResource = {
		kind: 'component',
		id: 'btn001',
		name: 'TabBtn',
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 80, height: 32 },
			properties: { ...createDefaultUamComponentProperties(), extensionType: 'Button' },
			customData: '',
			displayList: [],
			controllers: [createControllerModel('button')],
			transitions: [],
		},
	};
	const comboComp: UamComponentResource = {
		kind: 'component',
		id: 'cmb001',
		name: 'DropMenu',
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 120, height: 32 },
			properties: { ...createDefaultUamComponentProperties(), extensionType: 'ComboBox' },
			customData: '',
			displayList: [],
			controllers: [],
			transitions: [],
		},
	};
	const childComp: UamComponentResource = {
		kind: 'component',
		id: 'cmpChild',
		name: 'Card',
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 200, height: 120 },
			properties: {
				...createDefaultUamComponentProperties(),
				pageController: 'tab',
				selectionController: 'tab',
			},
			customData: '',
			displayList: [
				{
					kind: 'component',
					...makeBaseNode('n_btn', 'tabBtn'),
					resource: { packageId: 'pkgA', resourceId: 'btn001' },
					pageController: 'tab',
					gears: [createLookGear('tab')],
					instanceProperties: {
						extensionType: 'Button',
						title: 'Tab 1',
						selectedTitle: '',
						icon: '',
						selectedIcon: '',
						titleColor: '',
						titleFontSize: 0,
						controller: 'tab',
						page: '0',
						checked: false,
						sound: '',
						soundVolumeScale: 1,
					},
				},
				{
					kind: 'component',
					...makeBaseNode('n_cmb', 'modeCombo'),
					resource: { packageId: 'pkgA', resourceId: 'cmb001' },
					instanceProperties: {
						extensionType: 'ComboBox',
						title: '',
						icon: '',
						titleColor: '',
						popupDirection: 0,
						sound: '',
						soundVolumeScale: 1,
						visibleItemCount: 5,
						selectionController: 'tab',
						autoClearItems: false,
						items: [],
					},
				},
				makeListNode('n_list', 'tabList', {
					pageController: 'tab',
					selectionController: 'tab',
					gears: [createNonLookGears('tab').find((g) => g.kind === 'display')!],
				}),
			],
			controllers: [
				{
					...createControllerModel('tab'),
					actions: [
						{
							name: '',
							actionType: ControllerActionType.PlayTransition,
							fromPageIds: ['0'],
							toPageIds: ['1'],
							transitionName: 'bounce',
							playTimes: 1,
							delay: 0,
							stopOnExit: false,
							targetNodeId: '',
							controllerName: '',
							targetPage: '',
						},
						{
							name: '',
							actionType: ControllerActionType.ChangePage,
							fromPageIds: ['1'],
							toPageIds: ['0'],
							transitionName: '',
							playTimes: 1,
							delay: 0,
							stopOnExit: false,
							targetNodeId: '',
							controllerName: 'tab',
							targetPage: '0',
						},
					],
				},
				createControllerModel('other'),
			],
			transitions: [
				createTransitionModel('bounce'),
				{
					...createTransitionModel('sequence'),
					items: [
						{
							name: '',
							time: 0,
							actionType: TransitionActionType.Transition,
							targetNodeId: '',
							tween: false,
							duration: 0,
							startValue: ['bounce', '1'],
							endValue: [],
							easeType: 5,
							repeat: 0,
							yoyo: false,
							label: '',
							endLabel: '',
							path: '',
							customEasePath: '',
						},
					],
				},
			],
		},
	};
	const hostComp: UamComponentResource = {
		kind: 'component',
		id: 'cmpHost',
		name: 'Host',
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 400, height: 300 },
			properties: createDefaultUamComponentProperties(),
			customData: '',
			displayList: [
				{
					kind: 'component',
					...makeBaseNode('n_card', 'card'),
					resource: { packageId: 'pkgA', resourceId: 'cmpChild' },
					controllerOverrides: 'tab,1,other,0',
				},
				makeListNode('n_cards', 'cardsList', {
					defaultItem: 'ui://pkgAcmpChild',
					controllerOverrides: 'tab,0',
					listItems: [
						{
							title: 'One',
							icon: null,
							url: null,
							name: null,
							selectedTitle: null,
							selectedIcon: null,
							level: 0,
							isFolder: null,
							controllers: 'tab,1',
						},
						{
							title: 'Two',
							icon: null,
							url: 'ui://pkgAcmpChild',
							name: null,
							selectedTitle: null,
							selectedIcon: null,
							level: 0,
							isFolder: null,
							controllers: 'other,1,tab,0',
						},
					],
				}),
			],
			controllers: [
				{
					...createControllerModel('hostCtrl'),
					actions: [
						{
							name: '',
							actionType: ControllerActionType.ChangePage,
							fromPageIds: ['0'],
							toPageIds: ['1'],
							transitionName: '',
							playTimes: 1,
							delay: 0,
							stopOnExit: false,
							targetNodeId: 'n_card',
							controllerName: 'tab',
							targetPage: '1',
						},
					],
				},
			],
			transitions: [
				{
					...createTransitionModel('hostAnim'),
					items: [
						{
							name: '',
							time: 0,
							actionType: TransitionActionType.Transition,
							targetNodeId: 'n_card',
							tween: false,
							duration: 0,
							startValue: ['bounce', '2'],
							endValue: [],
							easeType: 5,
							repeat: 0,
							yoyo: false,
							label: '',
							endLabel: '',
							path: '',
							customEasePath: '',
						},
					],
				},
			],
		},
	};

	return normalizeUamProject({
		version: '3.0',
		projectId: 'proj221',
		projectType: ProjectType.LayaBox,
		settings: {},
		branches: [],
		packages: [
			{
				id: 'pkgA',
				name: 'Main',
				compressPNG: false,
				jpegQuality: null,
				publish: defaultPublish('Main'),
				branchNames: [],
				folders: [],
				resources: [btnComp, comboComp, childComp, hostComp],
			},
		],
	});
}

test('renameController cascades all same-component and cross-component references, round-trips XML, and inverts cleanly', async (t) => {
	const project = createCascadeProject();
	const selector = { packageId: 'pkgA', componentResourceId: 'cmpChild', controllerName: 'tab' };

	const renamed = applyUamTransaction(project, [{ kind: 'renameController', selector, newName: 'viewTab' }]);
	t.deepEqual(validateUamProject(renamed), []);

	const child = renamed.packages[0]!.resources.find((r) => r.id === 'cmpChild') as UamComponentResource;
	const host = renamed.packages[0]!.resources.find((r) => r.id === 'cmpHost') as UamComponentResource;

	t.is(child.component.controllers[0]!.name, 'viewTab');
	t.is(child.component.properties.pageController, 'viewTab');
	t.is(child.component.properties.selectionController, 'viewTab');
	t.is(child.component.controllers[0]!.actions[1]!.controllerName, 'viewTab');

	const btnInst = child.component.displayList.find((n) => n.id === 'n_btn')!;
	t.is(btnInst.gears[0]!.controllerName, 'viewTab');
	if (btnInst.kind !== 'component' || btnInst.instanceProperties?.extensionType !== 'Button') {
		return t.fail('Expected Button instance');
	}
	t.is(btnInst.pageController, 'viewTab');
	t.is(btnInst.instanceProperties.controller, 'viewTab');

	const cmbInst = child.component.displayList.find((n) => n.id === 'n_cmb')!;
	if (cmbInst.kind !== 'component' || cmbInst.instanceProperties?.extensionType !== 'ComboBox') {
		return t.fail('Expected ComboBox instance');
	}
	t.is(cmbInst.instanceProperties.selectionController, 'viewTab');

	const listNode = child.component.displayList.find((n) => n.id === 'n_list') as UamListNode;
	t.is(listNode.pageController, 'viewTab');
	t.is(listNode.selectionController, 'viewTab');
	t.is(listNode.gears[0]!.controllerName, 'viewTab');

	// Cross-component cascades on Host
	const cardInst = host.component.displayList.find((n) => n.id === 'n_card')!;
	if (cardInst.kind !== 'component') return t.fail('Expected component ref');
	t.is(cardInst.controllerOverrides, 'viewTab,1,other,0');

	const cardsList = host.component.displayList.find((n) => n.id === 'n_cards') as UamListNode;
	t.is(cardsList.controllerOverrides, 'viewTab,0');
	t.is(cardsList.listItems[0]!.controllers, 'viewTab,1');
	t.is(cardsList.listItems[1]!.controllers, 'other,1,viewTab,0');

	t.is(host.component.controllers[0]!.actions[0]!.controllerName, 'viewTab');

	// XML round-trip preserves all cascaded controller names
	const reloaded = await roundTripXml(renamed);
	t.deepEqual(validateUamProject(reloaded), []);
	const reloadedHost = reloaded.packages[0]!.resources.find((r) => r.id === 'cmpHost') as UamComponentResource;
	const reloadedCard = reloadedHost.component.displayList.find((n) => n.id === 'n_card')!;
	t.is(reloadedCard.kind === 'component' ? reloadedCard.controllerOverrides : '', 'viewTab,1,other,0');
	t.is(reloadedHost.component.controllers[0]!.actions[0]!.controllerName, 'viewTab');

	// Exact Undo via inverse rename
	const undone = applyUamTransaction(renamed, [
		{ kind: 'renameController', selector: { ...selector, controllerName: 'viewTab' }, newName: 'tab' },
	]);
	t.deepEqual(undone, project);
});

test('renameController enforces validation, noopPolicy, dynamic loader fail-closed, and same-batch gear projection', (t) => {
	const project = createCascadeProject();
	const selector = { packageId: 'pkgA', componentResourceId: 'cmpChild', controllerName: 'tab' };

	// Invalid names (empty, untrimmed, comma, duplicate, no-op)
	for (const badName of ['', '  ', ' tab', 'a,b', 'other', 'tab']) {
		const issues = validateTransactionSupport(project, [{ kind: 'renameController', selector, newName: badName }]);
		t.true(
			issues.some((i) => i.code === 'invalid_controller_payload'),
			`expected invalid_controller_payload for "${badName}"`,
		);
	}

	// noopPolicy: 'ignore' permits no-op rename cleanly
	const noopResult = applyUamTransaction(project, [{ kind: 'renameController', selector, newName: 'tab' }], {
		noopPolicy: 'ignore',
	});
	t.deepEqual(noopResult, project);

	// Dynamic GLoader ChangePage action fails closed
	const withLoader = structuredClone(project);
	const host = withLoader.packages[0]!.resources.find((r) => r.id === 'cmpHost') as UamComponentResource;
	host.component.displayList.push({
		kind: 'loader',
		...makeBaseNode('n_loader', 'dynLoader'),
		pivot: { x: 0, y: 0 },
		url: 'ui://pkgAcmpChild',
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
		fillAmount: 1,
		clearOnPublish: false,
	});
	host.component.controllers[0]!.actions.push({
		name: '',
		actionType: ControllerActionType.ChangePage,
		fromPageIds: ['0'],
		toPageIds: ['1'],
		transitionName: '',
		playTimes: 1,
		delay: 0,
		stopOnExit: false,
		targetNodeId: 'n_loader',
		controllerName: 'tab',
		targetPage: '1',
	});
	const loaderIssues = validateTransactionSupport(withLoader, [
		{ kind: 'renameController', selector, newName: 'viewTab' },
	]);
	t.true(loaderIssues.some((i) => i.code === 'invalid_controller_payload' && i.message.includes('dynamic loader')));

	// Same-batch addController -> renameController -> addGear works atomically
	const batched = applyUamTransaction(project, [
		{
			kind: 'addController',
			selector: { packageId: 'pkgA', componentResourceId: 'cmpHost', controllerName: 'tempCtrl' },
			controller: createControllerModel('tempCtrl'),
		},
		{
			kind: 'renameController',
			selector: { packageId: 'pkgA', componentResourceId: 'cmpHost', controllerName: 'tempCtrl' },
			newName: 'finalCtrl',
		},
		{
			kind: 'addGear',
			selector: {
				packageId: 'pkgA',
				componentResourceId: 'cmpHost',
				displayNodeId: 'n_card',
				kind: 'look',
				controllerName: 'finalCtrl',
			},
			gear: createLookGear('finalCtrl'),
		},
	]);
	const batchedHost = batched.packages[0]!.resources.find((r) => r.id === 'cmpHost') as UamComponentResource;
	t.true(batchedHost.component.controllers.some((c) => c.name === 'finalCtrl'));
	t.true(batchedHost.component.displayList[0]!.gears.some((g) => g.controllerName === 'finalCtrl'));
});

test('renameTransition cascades PlayTransition and same/cross-component Transition items, fails closed on dynamic loader, and inverts cleanly', async (t) => {
	const project = createCascadeProject();
	const selector = { packageId: 'pkgA', componentResourceId: 'cmpChild', transitionName: 'bounce' };

	const renamed = applyUamTransaction(project, [{ kind: 'renameTransition', selector, newName: 'popIn' }]);
	t.deepEqual(validateUamProject(renamed), []);

	const child = renamed.packages[0]!.resources.find((r) => r.id === 'cmpChild') as UamComponentResource;
	const host = renamed.packages[0]!.resources.find((r) => r.id === 'cmpHost') as UamComponentResource;
	t.is(child.component.transitions[0]!.name, 'popIn');
	t.is(child.component.controllers[0]!.actions[0]!.transitionName, 'popIn');
	t.is(child.component.transitions[1]!.items[0]!.startValue[0], 'popIn');
	t.is(host.component.transitions[0]!.items[0]!.startValue[0], 'popIn');

	const reloaded = await roundTripXml(renamed);
	const reloadedChild = reloaded.packages[0]!.resources.find((r) => r.id === 'cmpChild') as UamComponentResource;
	const reloadedHost = reloaded.packages[0]!.resources.find((r) => r.id === 'cmpHost') as UamComponentResource;
	t.is(reloadedChild.component.controllers[0]!.actions[0]!.transitionName, 'popIn');
	t.is(reloadedChild.component.transitions[1]!.items[0]!.startValue[0], 'popIn');
	t.is(reloadedHost.component.transitions[0]!.items[0]!.startValue[0], 'popIn');

	// Undo via inverse rename
	const undone = applyUamTransaction(renamed, [
		{ kind: 'renameTransition', selector: { ...selector, transitionName: 'popIn' }, newName: 'bounce' },
	]);
	t.deepEqual(undone, project);

	// Rejects empty/duplicate/no-op under error policy
	for (const bad of ['', ' sequence', 'sequence', 'bounce']) {
		t.true(
			validateTransactionSupport(project, [{ kind: 'renameTransition', selector, newName: bad }]).some(
				(i) => i.code === 'invalid_transition_payload',
			),
		);
	}
	t.deepEqual(
		applyUamTransaction(project, [{ kind: 'renameTransition', selector, newName: 'bounce' }], {
			noopPolicy: 'ignore',
		}),
		project,
	);
});

function createFolderProject(): UamProject {
	return normalizeUamProject({
		version: '3.0',
		projectId: 'projFolders',
		projectType: ProjectType.LayaBox,
		settings: {},
		branches: ['mobile'],
		packages: [
			{
				id: 'pkg1',
				name: 'Main',
				compressPNG: false,
				jpegQuality: null,
				publish: defaultPublish('Main'),
				branchNames: ['mobile'],
				folders: [
					{ branch: '', path: '/ui/', favorite: true, atlas: '0' },
					{ branch: '', path: '/ui/icons/', favorite: false, atlas: '' },
					{ branch: '', path: '/archive/', favorite: false, atlas: '' },
					{ branch: 'mobile', path: '/ui/', favorite: false, atlas: '' },
				],
				resources: [
					{
						kind: 'image',
						id: 'imgIcon',
						name: 'star.png',
						fileName: 'star.png',
						path: '/ui/icons/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: PNG_1X1,
					},
					{
						kind: 'component',
						id: 'cmpSub',
						name: 'Badge',
						path: '/ui/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 32, height: 32 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							displayList: [
								{
									kind: 'image',
									...makeBaseNode('n0', 'icon'),
									...defaultImageProps(),
									resource: { packageId: 'pkg1', resourceId: 'imgIcon' },
								},
							],
							controllers: [],
							transitions: [],
						},
					},
					{
						kind: 'image',
						id: 'imgMobile',
						name: 'star.png',
						fileName: 'star.png',
						path: '/ui/',
						exported: true,
						favorite: false,
						branch: 'mobile',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: PNG_1X1,
					},
				],
			},
		],
	});
}

test('non-empty renameResourceFolder and moveResourceFolder cascade subtrees, pin sourcePath, isolate branches, and enforce case-insensitive collisions', (t) => {
	const project = createFolderProject();

	// 1. Rename non-empty nested folder /ui/ -> /widgets/
	const renamed = applyUamTransaction(project, [
		{ kind: 'renameResourceFolder', selector: { packageId: 'pkg1', path: '/ui/' }, newName: 'widgets' },
	]);
	t.deepEqual(validateUamProject(renamed), []);
	const pkg = renamed.packages[0]!;
	t.deepEqual(
		pkg.folders.filter((f) => f.branch === '').map((f) => f.path),
		['/widgets/', '/widgets/icons/', '/archive/'],
	);
	// Mobile branch folder and asset stay untouched
	t.true(pkg.folders.some((f) => f.branch === 'mobile' && f.path === '/ui/'));
	t.is(pkg.resources.find((r) => r.id === 'imgMobile')!.path, '/ui/');

	const movedImg = pkg.resources.find((r) => r.id === 'imgIcon')!;
	t.is(movedImg.path, '/widgets/icons/');
	if (movedImg.kind !== 'image') return t.fail('Expected image');
	t.is(movedImg.sourcePath, '/ui/icons/star.png'); // pinned for stale-file deletion!
	t.is(pkg.resources.find((r) => r.id === 'cmpSub')!.path, '/widgets/');

	// 2. Move non-empty nested folder /widgets/ into /archive/
	const moved = applyUamTransaction(renamed, [
		{ kind: 'moveResourceFolder', selector: { packageId: 'pkg1', path: '/widgets/' }, toPath: '/archive/' },
	]);
	t.deepEqual(validateUamProject(moved), []);
	t.true(moved.packages[0]!.folders.some((f) => f.branch === '' && f.path === '/archive/widgets/icons/'));
	t.is(moved.packages[0]!.resources.find((r) => r.id === 'imgIcon')!.path, '/archive/widgets/icons/');

	// 3. Case-only rename (/ui/ -> /UI/) succeeds when no outside conflict
	const caseRenamed = applyUamTransaction(project, [
		{ kind: 'renameResourceFolder', selector: { packageId: 'pkg1', path: '/ui/' }, newName: 'UI' },
	]);
	t.true(caseRenamed.packages[0]!.folders.some((f) => f.branch === '' && f.path === '/UI/icons/'));

	// 4. Case-insensitive collision rejects cleanly (Archive collides with /archive/)
	const collisionIssues = validateTransactionSupport(project, [
		{ kind: 'renameResourceFolder', selector: { packageId: 'pkg1', path: '/ui/' }, newName: 'Archive' },
	]);
	t.true(collisionIssues.some((i) => i.code === 'resource_folder_conflict'));

	// 5. Moving into own descendant fails closed
	const selfMoveIssues = validateTransactionSupport(project, [
		{ kind: 'moveResourceFolder', selector: { packageId: 'pkg1', path: '/ui/' }, toPath: '/ui/icons/' },
	]);
	t.true(selfMoveIssues.some((i) => i.code === 'invalid_resource_folder_path'));

	// 6. Unhydrated binary sourceBytes fails closed
	const unhydrated = structuredClone(project);
	const unhydratedImg = unhydrated.packages[0]!.resources.find((r) => r.id === 'imgIcon')!;
	if (unhydratedImg.kind === 'image') delete unhydratedImg.sourceBytes;
	const unhydratedIssues = validateTransactionSupport(unhydrated, [
		{ kind: 'renameResourceFolder', selector: { packageId: 'pkg1', path: '/ui/' }, newName: 'widgets' },
	]);
	t.true(unhydratedIssues.some((i) => i.code === 'unavailable_resource_source_bytes'));
});

test('removeResourceFolder defaults to empty-only, supports recursive subtree deletion ignoring intra-subtree refs, and fails closed on external refs', (t) => {
	const project = createFolderProject();

	// Default (recursive omitted/false) rejects non-empty folder
	t.true(
		validateTransactionSupport(project, [
			{ kind: 'removeResourceFolder', selector: { packageId: 'pkg1', path: '/ui/' } },
		]).some((i) => i.code === 'resource_folder_not_empty'),
	);

	// Recursive deletion succeeds even though cmpSub inside /ui/ references imgIcon inside /ui/icons/
	const removed = applyUamTransaction(project, [
		{ kind: 'removeResourceFolder', selector: { packageId: 'pkg1', path: '/ui/' }, recursive: true },
	]);
	t.deepEqual(validateUamProject(removed), []);
	t.false(removed.packages[0]!.folders.some((f) => f.branch === '' && f.path.startsWith('/ui/')));
	t.false(removed.packages[0]!.resources.some((r) => r.id === 'imgIcon' || r.id === 'cmpSub'));
	// Mobile branch untouched
	t.true(removed.packages[0]!.resources.some((r) => r.id === 'imgMobile'));

	// External component referencing imgIcon fails closed
	const withExternalRef = structuredClone(project);
	withExternalRef.packages[0]!.resources.push({
		kind: 'component',
		id: 'cmpOuter',
		name: 'Outer',
		path: '/',
		exported: true,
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
					...makeBaseNode('n_ext', 'extIcon'),
					...defaultImageProps(),
					resource: { packageId: 'pkg1', resourceId: 'imgIcon' },
				},
			],
			controllers: [],
			transitions: [],
		},
	});
	t.true(
		validateTransactionSupport(withExternalRef, [
			{ kind: 'removeResourceFolder', selector: { packageId: 'pkg1', path: '/ui/' }, recursive: true },
		]).some((i) => i.code === 'invalid_resource_reference'),
	);

	// Same-batch detachDisplayNode + recursive removeResourceFolder succeeds atomically!
	const detachedAndRemoved = applyUamTransaction(withExternalRef, [
		{
			kind: 'detachDisplayNode',
			selector: { packageId: 'pkg1', componentResourceId: 'cmpOuter', displayNodeId: 'n_ext' },
		},
		{ kind: 'removeResourceFolder', selector: { packageId: 'pkg1', path: '/ui/' }, recursive: true },
	]);
	t.false(detachedAndRemoved.packages[0]!.resources.some((r) => r.id === 'imgIcon' || r.id === 'cmpSub'));

	// Excluded resource reference in pkg.publish.excludedResourceIds fails closed
	const withExcluded = structuredClone(project);
	withExcluded.packages[0]!.publish!.excludedResourceIds = ['cmpSub'];
	t.true(
		validateTransactionSupport(withExcluded, [
			{ kind: 'removeResourceFolder', selector: { packageId: 'pkg1', path: '/ui/' }, recursive: true },
		]).some((i) => i.code === 'component_referenced'),
	);
});

test('cross-package UamImageNode passes baseline support, attach, retarget, and XML round-trip', async (t) => {
	const project = normalizeUamProject({
		version: '3.0',
		projectId: 'projCrossImg',
		projectType: ProjectType.LayaBox,
		settings: {},
		branches: [],
		packages: [
			{
				id: 'pkgA',
				name: 'Main',
				compressPNG: false,
				jpegQuality: null,
				publish: defaultPublish('Main'),
				branchNames: [],
				folders: [],
				resources: [
					{
						kind: 'image',
						id: 'imgLocal',
						name: 'local.png',
						fileName: 'local.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: PNG_1X1,
					},
					{
						kind: 'component',
						id: 'cmpA',
						name: 'Panel',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 200, height: 200 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							displayList: [
								{
									kind: 'image',
									...makeBaseNode('n0', 'sharedPic'),
									...defaultImageProps(),
									resource: { packageId: 'pkgB', resourceId: 'imgRemote' },
								},
							],
							controllers: [],
							transitions: [],
						},
					},
				],
			},
			{
				id: 'pkgB',
				name: 'Shared',
				compressPNG: false,
				jpegQuality: null,
				publish: defaultPublish('Shared'),
				branchNames: [],
				folders: [],
				resources: [
					{
						kind: 'image',
						id: 'imgRemote',
						name: 'remote.png',
						fileName: 'remote.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: PNG_1X1,
					},
				],
			},
		],
	});

	// Baseline support no longer rejects cross-package UamImageNode
	t.deepEqual(validateTransactionSupport(project), []);
	const inbound = collectInboundResourceReferences(project, { packageId: 'pkgB', resourceId: 'imgRemote' });
	t.is(inbound.references.length, 1);

	// Attach another cross-package image and retarget the first back to local image
	const updated = applyUamTransaction(project, [
		{
			kind: 'attachDisplayNode',
			selector: { packageId: 'pkgA', componentResourceId: 'cmpA' },
			atIndex: 1,
			node: {
				kind: 'image',
				...makeBaseNode('n1', 'secondRemote'),
				...defaultImageProps(),
				resource: { packageId: 'pkgB', resourceId: 'imgRemote' },
			},
		},
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkgB', resourceId: 'imgRemote' },
			to: { packageId: 'pkgA', resourceId: 'imgLocal' },
			paths: [inbound.references[0]!.path],
		},
	]);
	t.deepEqual(validateUamProject(updated), []);

	const reloaded = await roundTripXml(updated);
	const cmpA = reloaded.packages[0]!.resources.find((r) => r.id === 'cmpA') as UamComponentResource;
	const n0 = cmpA.component.displayList.find((n) => n.id === 'n0')!;
	const n1 = cmpA.component.displayList.find((n) => n.id === 'n1')!;
	t.is(n0.kind === 'image' ? n0.resource.resourceId : '', 'imgLocal');
	t.is(n1.kind === 'image' ? n1.resource.packageId : '', 'pkgB');
	t.is(n1.kind === 'image' ? n1.resource.resourceId : '', 'imgRemote');
});

test('setListTreeView converts list <-> tree in place preserving id, relations, gears, and transitions, and survives XML round-trip', async (t) => {
	const project = createCascadeProject();
	const child = project.packages[0]!.resources.find((r) => r.id === 'cmpChild') as UamComponentResource;
	const listNode = child.component.displayList.find((n) => n.id === 'n_list') as UamListNode;
	listNode.relations = [{ targetNodeId: 'n_btn', type: 0, usePercent: false }];
	listNode.listItems = [
		{
			title: 'Root Item',
			icon: null,
			url: null,
			name: 'item0',
			selectedTitle: null,
			selectedIcon: null,
			level: 0,
			isFolder: null,
			controllers: null,
		},
	];
	const selector = { packageId: 'pkgA', componentResourceId: 'cmpChild', displayNodeId: 'n_list' };

	// Convert list -> tree with explicit indent & clickToExpand
	const asTree = applyUamTransaction(project, [
		{ kind: 'setListTreeView', selector, treeView: true, indent: 24, clickToExpand: 2 },
	]);
	t.deepEqual(validateUamProject(asTree), []);
	const treeChild = asTree.packages[0]!.resources.find((r) => r.id === 'cmpChild') as UamComponentResource;
	const convertedTree = treeChild.component.displayList.find((n) => n.id === 'n_list')!;
	t.is(convertedTree.kind, 'tree');
	if (convertedTree.kind !== 'tree') return t.fail('Expected tree');
	t.true(convertedTree.treeView);
	t.is(convertedTree.indent, 24);
	t.is(convertedTree.clickToExpand, 2);
	t.is(convertedTree.listItems[0]!.isFolder, false);
	t.deepEqual(convertedTree.relations, [{ targetNodeId: 'n_btn', type: 0, usePercent: false }]);
	t.is(convertedTree.gears.length, 1);

	const reloadedTree = await roundTripXml(asTree);
	const reloadedNode = (
		reloadedTree.packages[0]!.resources.find((r) => r.id === 'cmpChild') as UamComponentResource
	).component.displayList.find((n) => n.id === 'n_list')!;
	t.is(reloadedNode.kind, 'tree');
	if (reloadedNode.kind === 'tree') {
		t.is(reloadedNode.indent, 24);
		t.is(reloadedNode.clickToExpand, 2);
	}

	// Convert tree -> list and verify XML round-trip
	const backToList = applyUamTransaction(asTree, [{ kind: 'setListTreeView', selector, treeView: false }]);
	t.deepEqual(validateUamProject(backToList), []);
	const reloadedList = await roundTripXml(backToList);
	const finalNode = (
		reloadedList.packages[0]!.resources.find((r) => r.id === 'cmpChild') as UamComponentResource
	).component.displayList.find((n) => n.id === 'n_list')!;
	t.is(finalNode.kind, 'list');
	if (finalNode.kind === 'list') {
		t.is(finalNode.listItems[0]!.level, 0);
		t.is(finalNode.listItems[0]!.isFolder, null);
	}

	// Rejects non-list/tree nodes and invalid parameters
	t.true(
		validateTransactionSupport(project, [
			{
				kind: 'setListTreeView',
				selector: { packageId: 'pkgA', componentResourceId: 'cmpChild', displayNodeId: 'n_btn' },
				treeView: true,
			},
		]).some((i) => i.code === 'unsupported_display_node_mutation'),
	);
	t.true(
		validateTransactionSupport(asTree, [{ kind: 'setListTreeView', selector, treeView: false, indent: 10 }]).some(
			(i) => i.code === 'invalid_display_node_payload',
		),
	);
	t.true(
		validateTransactionSupport(project, [{ kind: 'setListTreeView', selector, treeView: false }]).some(
			(i) => i.code === 'display_node_props_unchanged',
		),
	);
	t.deepEqual(
		applyUamTransaction(project, [{ kind: 'setListTreeView', selector, treeView: false }], {
			noopPolicy: 'ignore',
		}),
		project,
	);
});

test('setProjectType updates .fairy projectType metadata without touching settings, validates enum, and honors noopPolicy', async (t) => {
	const project = normalizeUamProject({
		...createCascadeProject(),
		settings: { publish: { path: './out' } },
	});

	const updated = applyUamTransaction(project, [{ kind: 'setProjectType', projectType: ProjectType.Unity }]);
	t.is(updated.projectType, ProjectType.Unity);
	t.deepEqual(updated.settings, project.settings);

	const reloaded = await roundTripXml(updated);
	t.is(reloaded.projectType, ProjectType.Unity);

	// Invalid projectType fails closed
	t.true(
		validateTransactionSupport(project, [{ kind: 'setProjectType', projectType: 999 as ProjectType }]).some(
			(i) => i.code === 'invalid_project_settings',
		),
	);
	// No-op respects noopPolicy
	t.true(
		validateTransactionSupport(project, [{ kind: 'setProjectType', projectType: ProjectType.LayaBox }]).some(
			(i) => i.code === 'project_settings_unchanged',
		),
	);
	t.deepEqual(
		applyUamTransaction(project, [{ kind: 'setProjectType', projectType: ProjectType.LayaBox }], {
			noopPolicy: 'ignore',
		}),
		project,
	);
});
