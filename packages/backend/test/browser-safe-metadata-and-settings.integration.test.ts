import { Document } from '@openfairygui/core';
import { ProjectReader, ProjectWriter } from '@openfairygui/core/project-io';
import {
	liftDocumentToUamProject,
	normalizeUamProject,
	type UamTransactionOperation,
	type UamTreeProperties,
} from '@openfairygui/core/uam';
import { createTestMovieClipJta } from '@openfairygui/test-utils';
import test from 'ava';
import { BackendRuntime, createBackendStorageFileSystem } from '../src/index.js';
import { backendFailure, createMovieClipResource, MemoryBrowserStorage } from './browser-session-test-helpers.js';
import { createBackendFixtureProject } from './helpers.js';

test('browser-safe tree clickToExpand supports double-click mode and rejects non-mutating writes', async (t) => {
	const document = new Document();
	const pkg = document.createPackage('TreePkg');
	pkg.setId('treepkg01');
	const component = document.createComponent('TreeHost');
	component.setId('treehost01');
	component.setSize(320, 180);
	const sourceTree = document.createGTree('tree');
	sourceTree.setId('tree01');
	sourceTree.setClickToExpand(0);
	component.addChild(sourceTree);
	pkg.addResource(component);
	const project = normalizeUamProject(liftDocumentToUamProject(document));
	const componentResource = project.packages[0]?.resources.find((resource) => resource.id === 'treehost01');
	const tree =
		componentResource?.kind === 'component'
			? componentResource.component.displayList.find((node) => node.id === 'tree01')
			: null;
	if (tree?.kind !== 'tree') {
		t.fail('expected tree fixture node');
		return;
	}
	const properties = structuredClone(tree) as unknown as Record<string, unknown>;
	for (const key of [
		'kind',
		'id',
		'name',
		'position',
		'size',
		'locked',
		'aspect',
		'minSize',
		'maxSize',
		'pivot',
		'pivotAsAnchor',
		'scale',
		'skew',
		'visible',
		'touchable',
		'grayed',
		'alpha',
		'rotation',
		'tooltips',
		'blendMode',
		'filter',
		'filterData',
		'customData',
		'relations',
		'gears',
		'group',
	])
		delete properties[key];
	const initialProperties = properties as unknown as UamTreeProperties;
	const selector = { packageId: 'treepkg01', componentResourceId: 'treehost01', displayNodeId: 'tree01' };
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'TreeClick/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const readTree = async () => {
		const reloaded = normalizeUamProject(
			liftDocumentToUamProject(await new ProjectReader(fileSystem).read('TreeClick/Project.fairy')),
		);
		const resource = reloaded.packages[0]?.resources.find((candidate) => candidate.id === 'treehost01');
		return resource?.kind === 'component'
			? resource.component.displayList.find((node) => node.id === 'tree01')
			: null;
	};
	let revision = 0;
	for (const clickToExpand of [1, 2, 0]) {
		const applied = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector,
					props: { listProperties: { ...initialProperties, clickToExpand } },
				},
			],
		});
		t.true(applied.ok);
		if (!applied.ok) return;
		revision = applied.data.revision;
		t.true((await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: revision })).ok);
		const reloadedTree = await readTree();
		t.is(reloadedTree?.kind, 'tree');
		if (reloadedTree?.kind === 'tree') {
			t.deepEqual(reloadedTree, { ...tree, clickToExpand });
		}
	}

	const storageBeforeRejected = storage.snapshot();
	for (const clickToExpand of [-1, 3, 1.5, true, '2', null] as const) {
		const rejected = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector,
					props: { listProperties: { ...initialProperties, clickToExpand: clickToExpand as number } },
				},
			],
		});
		t.false(rejected.ok);
		if (!rejected.ok) t.is(rejected.meta.diagnostics[0]?.code, 'invalid_display_node_payload');
	}
	const unchanged = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: revision,
		operations: [{ kind: 'setDisplayNodeProps', selector, props: { listProperties: initialProperties } }],
	});
	t.false(unchanged.ok);
	if (!unchanged.ok) t.is(unchanged.meta.diagnostics[0]?.code, 'display_node_props_unchanged');
	const session = runtime.getSession({ sessionId: opened.data.sessionId });
	t.true(session.ok);
	if (!session.ok) return;
	t.is(session.data.revision, revision);
	t.false(session.data.dirty);
	t.deepEqual(storage.snapshot(), storageBeforeRejected);
});

test('browser-safe addResource indexes survive multi-resource inverse save and reload', async (t) => {
	const createMisc = (id: string, byte: number) => ({
		kind: 'misc' as const,
		id,
		name: `${id}.bin`,
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		file: `${id}.bin`,
		metadata: null,
		sourceBytes: new Uint8Array([byte]),
	});
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const project = createBackendFixtureProject();
	const pkg = project.packages[0]!;
	const orderedA = createMisc('zz0001', 11);
	const orderedB = createMisc('aa0001', 22);
	pkg.resources = [orderedA, pkg.resources[0]!, pkg.resources[1]!, orderedB];
	const originalOrder = pkg.resources.map((resource) => resource.id);
	const snapshots = [orderedA, orderedB].map((resource) => structuredClone(resource));
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'ResourceOrder/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;

	try {
		const removed = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: 0,
			operations: snapshots.map((resource) => ({
				kind: 'removeResource' as const,
				selector: { packageId: pkg.id, resourceId: resource.id },
			})),
		});
		t.true(removed.ok);
		if (!removed.ok) return;

		const restored = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: removed.data.revision,
			operations: snapshots.map((resource, index) => ({
				kind: 'addResource' as const,
				selector: { packageId: pkg.id },
				resource,
				atIndex: index === 0 ? 0 : 3,
			})),
		});
		t.true(restored.ok);
		if (!restored.ok) return;

		const saved = await runtime.saveSession({
			sessionId: opened.data.sessionId,
			expectedRevision: restored.data.revision,
		});
		t.true(saved.ok);
		if (!saved.ok) return;
		const reader = new ProjectReader(fileSystem);
		const reloadedDocument = await reader.read('ResourceOrder/Project.fairy', { hydrateResourceBytes: true });
		t.is(
			reloadedDocument
				.getRoot()
				.listPackages()
				.find((candidate) => candidate.getId() === pkg.id)
				?.getPreserveResourceOrder(),
			true,
		);
		await new ProjectWriter(fileSystem).write(reloadedDocument, 'ResourceOrderCopy/Project.fairy');
		const reloaded = normalizeUamProject(
			liftDocumentToUamProject(
				await reader.read('ResourceOrderCopy/Project.fairy', { hydrateResourceBytes: true }),
			),
		);
		const reloadedPackage = reloaded.packages.find((candidate) => candidate.id === pkg.id)!;
		t.deepEqual(
			reloadedPackage.resources.map((resource) => resource.id),
			originalOrder,
		);
		for (const [index, snapshot] of snapshots.entries()) {
			const resource = reloadedPackage.resources.find((candidate) => candidate.id === snapshot.id);
			if (!resource || resource.kind === 'component') {
				t.fail(`expected restored binary resource ${snapshot.id}`);
				continue;
			}
			t.deepEqual([...(resource.sourceBytes ?? [])], [index === 0 ? 11 : 22]);
		}
	} finally {
		await runtime.closeSession({ sessionId: opened.data.sessionId });
	}
});

test('browser-safe resource favorite transactions survive save, reload, and inverse', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const project = createBackendFixtureProject();
	const pkg = project.packages.find((candidate) => candidate.id === 'pkg001');
	const image = pkg?.resources.find((resource) => resource.id === 'img001');
	const component = pkg?.resources.find((resource) => resource.id === 'cmp001');
	t.truthy(image);
	t.truthy(component);
	if (!image || !component) return;
	image.favorite = true;

	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'Favorites/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;

	const rejected = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'setResourceFavorite',
				selector: { packageId: 'pkg001', resourceId: 'cmp001' },
				favorite: 'true' as unknown as boolean,
			},
		],
	});
	t.false(rejected.ok);
	if (rejected.ok) return;
	t.is(backendFailure(rejected).error.code, 'transaction_unsupported');
	t.is(rejected.meta.diagnostics[0]?.path, 'operations[0].favorite');

	const applied = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'setResourceFavorite',
				selector: { packageId: 'pkg001', resourceId: 'cmp001' },
				favorite: true,
			},
		],
	});
	t.true(applied.ok);
	if (!applied.ok) return;

	const saved = await runtime.saveSession({ sessionId: opened.data.sessionId });
	t.true(saved.ok);
	if (!saved.ok) return;
	const packageXml = await storage.readFile('Favorites/assets/Main/package.xml');
	t.regex(packageXml, /<packageDescription[^>]*hasFavorites="true"/);

	const reloaded = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Favorites/Project.fairy')),
	);
	const reloadedResources = reloaded.packages.find((candidate) => candidate.id === 'pkg001')?.resources ?? [];
	t.true(reloadedResources.find((resource) => resource.id === 'img001')?.favorite);
	t.true(reloadedResources.find((resource) => resource.id === 'cmp001')?.favorite);

	const inverse = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 1,
		operations: [
			{
				kind: 'setResourceFavorite',
				selector: { packageId: 'pkg001', resourceId: 'cmp001' },
				favorite: false,
			},
		],
	});
	t.true(inverse.ok);
	if (!inverse.ok) return;
	const savedInverse = await runtime.saveSession({ sessionId: opened.data.sessionId });
	t.true(savedInverse.ok);
	if (!savedInverse.ok) return;

	const restored = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Favorites/Project.fairy')),
	);
	const restoredResources = restored.packages.find((candidate) => candidate.id === 'pkg001')?.resources ?? [];
	t.true(restoredResources.find((resource) => resource.id === 'img001')?.favorite);
	t.false(restoredResources.find((resource) => resource.id === 'cmp001')?.favorite);
});

test('browser-safe project settings transactions survive save, reload, inverse, and optional sidecar removal', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const project = createBackendFixtureProject();
	project.settings = {
		publish: { binaryFormat: true, atlasSetting: { maxSize: 2048 }, codeGeneration: { codePath: 'generated' } },
		common: { font: 'Arial', scrollBars: { vertical: 'ui://scroll' } },
		adaptation: { designResolutionX: 1280, devices: [{ name: 'tablet' }] },
		customProperties: { groups: [{ name: 'Gameplay' }] },
		i18n: { langFiles: [{ name: 'English', path: 'locale/en.xml' }] },
	};
	const original = structuredClone(project.settings);
	const updated = {
		publish: { binaryFormat: false, atlasSetting: { maxSize: 1024 }, codeGeneration: { codePath: 'src/ui' } },
		common: { font: 'Noto Sans', scrollBars: { vertical: 'ui://new-scroll' } },
		adaptation: { designResolutionX: 1920, devices: [{ name: 'desktop' }] },
		customProperties: { groups: [{ name: 'UI' }] },
		i18n: { langFiles: [{ name: 'French', path: 'locale/fr.xml' }] },
	};
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'Settings/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;
	t.true((await runtime.saveSession({ sessionId, force: true })).ok);

	const pending = runtime.applyTransaction({
		sessionId,
		expectedRevision: 0,
		operations: [{ kind: 'updateProjectSettings', settings: updated }],
	});
	updated.publish.atlasSetting.maxSize = 1;
	updated.i18n.langFiles[0]!.name = 'Mutated caller';
	const applied = await pending;
	t.true(applied.ok);
	if (!applied.ok) return;
	t.is(applied.data.revision, 1);
	t.true(applied.data.dirty);
	t.true((await runtime.saveSession({ sessionId, expectedRevision: 1 })).ok);
	const reloaded = await new ProjectReader(fileSystem).read('Settings/Project.fairy');
	t.is(reloaded.getRoot().getSettings().publish?.atlasSetting?.maxSize, 1024);
	t.is(reloaded.getRoot().getSettings().i18n?.langFiles[0]?.name, 'French');

	const inverse = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 1,
		operations: [{ kind: 'updateProjectSettings', settings: original }],
	});
	t.true(inverse.ok);
	if (!inverse.ok) return;
	t.true((await runtime.saveSession({ sessionId, expectedRevision: 2 })).ok);
	t.deepEqual((await new ProjectReader(fileSystem).read('Settings/Project.fairy')).getRoot().getSettings(), original);

	const { customProperties: _customProperties, i18n: _i18n, ...withoutOptional } = original;
	const removed = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 2,
		operations: [{ kind: 'updateProjectSettings', settings: withoutOptional }],
	});
	t.true(removed.ok);
	if (!removed.ok) return;
	t.true((await runtime.saveSession({ sessionId, expectedRevision: 3 })).ok);
	t.false(storage.hasFile('Settings/settings/CustomProperties.json'));
	t.false(storage.hasFile('Settings/settings/i18n.json'));
	const unchanged = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 3,
		operations: [{ kind: 'updateProjectSettings', settings: structuredClone(withoutOptional) }],
	});
	t.false(unchanged.ok);
	if (unchanged.ok) return;
	t.is(unchanged.meta.diagnostics[0]?.code, 'project_settings_unchanged');

	const publishBeforeInvalid = await storage.readFile('Settings/settings/Publish.json');
	const rejected = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 3,
		operations: [{ kind: 'updateProjectSettings', settings: { publish: { packageCount: Number.NaN } } }],
	});
	t.false(rejected.ok);
	if (rejected.ok) return;
	t.is(backendFailure(rejected).error.code, 'transaction_unsupported');
	t.is(rejected.meta.diagnostics[0]?.code, 'invalid_project_settings');
	t.is(
		(runtime.getSession({ sessionId }) as { ok: true; data: { revision: number; dirty: boolean } }).data.revision,
		3,
	);
	t.false((runtime.getSession({ sessionId }) as { ok: true; data: { revision: number; dirty: boolean } }).data.dirty);
	t.is(await storage.readFile('Settings/settings/Publish.json'), publishBeforeInvalid);
});

test('browser-safe package settings transactions survive save, reload, inverse, and invalid preflight', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const project = createBackendFixtureProject();
	const pkg = project.packages[0]!;
	pkg.compressPNG = false;
	pkg.jpegQuality = 80;
	pkg.publish = {
		name: 'Main',
		path: '',
		branchPath: '',
		packageCount: 0,
		genCode: false,
		codePath: '',
		useGlobalAtlasSettings: true,
		maxAtlasSize: 2048,
		sizeOption: 'pot',
		forceSquare: false,
		allowRotation: false,
		paging: true,
		extractAlpha: false,
		maxAtlasIndex: 10,
		atlases: [{ index: 0, name: 'Default', compression: false }],
		excludedResourceIds: [],
	};
	const original = {
		compressPNG: pkg.compressPNG,
		jpegQuality: pkg.jpegQuality,
		publish: structuredClone(pkg.publish),
	};
	const updated = {
		compressPNG: true,
		jpegQuality: 73,
		publish: {
			name: 'Release',
			path: 'dist/ui',
			branchPath: 'dist/branch',
			packageCount: 2,
			genCode: true,
			codePath: 'generated/ui',
			useGlobalAtlasSettings: false,
			maxAtlasSize: 1024,
			sizeOption: 'npot' as const,
			forceSquare: true,
			allowRotation: true,
			paging: false,
			extractAlpha: true,
			maxAtlasIndex: 4,
			atlases: [
				{ index: 0, name: 'Main', compression: false },
				{ index: 3, name: 'Effects', compression: true },
			],
			excludedResourceIds: ['img001', 'missing-resource'],
		},
	};
	const resourceIds = pkg.resources.map((resource) => resource.id);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'PackageSettings/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;
	t.true((await runtime.saveSession({ sessionId, force: true })).ok);

	const pending = runtime.applyTransaction({
		sessionId,
		expectedRevision: 0,
		operations: [{ kind: 'updatePackageSettings', selector: { packageId: pkg.id }, settings: updated }],
	});
	updated.publish.atlases[0]!.name = 'caller-mutated';
	const applied = await pending;
	t.true(applied.ok);
	if (!applied.ok) return;
	t.true((await runtime.saveSession({ sessionId, expectedRevision: 1 })).ok);

	const reloaded = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('PackageSettings/Project.fairy')),
	);
	const reloadedPackage = reloaded.packages.find((candidate) => candidate.id === pkg.id)!;
	t.is(reloadedPackage.jpegQuality, 73);
	t.is(reloadedPackage.publish?.atlases[0]?.name, 'Main');
	t.deepEqual(reloadedPackage.publish?.excludedResourceIds, ['img001', 'missing-resource']);
	t.deepEqual(
		reloadedPackage.resources.map((resource) => resource.id),
		resourceIds,
	);

	const inverse = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 1,
		operations: [{ kind: 'updatePackageSettings', selector: { packageId: pkg.id }, settings: original }],
	});
	t.true(inverse.ok);
	if (!inverse.ok) return;
	t.true((await runtime.saveSession({ sessionId, expectedRevision: 2 })).ok);
	const restored = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('PackageSettings/Project.fairy')),
	).packages.find((candidate) => candidate.id === pkg.id)!;
	t.deepEqual(
		{ compressPNG: restored.compressPNG, jpegQuality: restored.jpegQuality, publish: restored.publish },
		original,
	);

	const descriptorBeforeInvalid = await storage.readFile('PackageSettings/assets/Main/package.xml');
	const unchanged = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 2,
		operations: [
			{ kind: 'updatePackageSettings', selector: { packageId: pkg.id }, settings: structuredClone(original) },
		],
	});
	t.false(unchanged.ok);
	if (unchanged.ok) return;
	t.is(unchanged.meta.diagnostics[0]?.code, 'package_settings_unchanged');
	const rejected = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 2,
		operations: [
			{
				kind: 'updatePackageSettings',
				selector: { packageId: pkg.id },
				settings: { ...original, publish: { ...original.publish!, path: '../escape' } },
			},
		],
	});
	t.false(rejected.ok);
	if (rejected.ok) return;
	t.is(rejected.meta.diagnostics[0]?.code, 'invalid_package_settings');
	t.is(
		(runtime.getSession({ sessionId }) as { ok: true; data: { revision: number; dirty: boolean } }).data.revision,
		2,
	);
	t.false((runtime.getSession({ sessionId }) as { ok: true; data: { revision: number; dirty: boolean } }).data.dirty);
	t.is(await storage.readFile('PackageSettings/assets/Main/package.xml'), descriptorBeforeInvalid);
});

test('browser-safe resource folder favorite transactions survive atomic save, reload, and inverse', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const project = createBackendFixtureProject();
	project.branches = ['mobile'];
	project.packages[0]!.folders.push(
		{ branch: '', path: '/empty/', favorite: false, atlas: '' },
		{ branch: 'mobile', path: '/branch/', favorite: false, atlas: '' },
	);
	const original = structuredClone(project);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'FolderFavorites/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const rejected = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations: [
			{ kind: 'removeResourceFolder', selector: { packageId: 'pkg001', path: '/empty/' } },
			{ kind: 'setResourceFolderFavorite', selector: { packageId: 'pkg001', path: '/empty/' }, favorite: true },
		],
	});
	t.false(rejected.ok);
	if (rejected.ok) return;
	const failure = backendFailure(rejected);
	t.is(failure.error.code, 'transaction_unsupported');
	t.is(rejected.meta.diagnostics[0]?.path, 'operations[1].selector');
	t.is(failure.session?.revision, 0);
	t.false(failure.session?.dirty ?? true);
	t.deepEqual(project, original);

	const operations = [
		{
			kind: 'setResourceFolderFavorite' as const,
			selector: { packageId: 'pkg001', path: '/images/' },
			favorite: true,
		},
		{
			kind: 'setResourceFavorite' as const,
			selector: { packageId: 'pkg001', resourceId: 'img001' },
			favorite: true,
		},
		{
			kind: 'setResourceFolderFavorite' as const,
			selector: { packageId: 'pkg001', branch: 'mobile', path: '/branch/' },
			favorite: true,
		},
	];
	const applied = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations,
	});
	t.true(applied.ok);
	if (!applied.ok) return;
	t.true((await runtime.saveSession({ sessionId: opened.data.sessionId })).ok);

	const packageXml = await storage.readFile('FolderFavorites/assets/Main/package.xml');
	const branchXml = await storage.readFile('FolderFavorites/assets_mobile/Main/package_branch.xml');
	t.regex(packageXml, /<packageDescription[^>]*hasFavorites="true"/);
	t.regex(packageXml, /<folder[^>]*name="images"[^>]*favorite="true"/);
	t.regex(branchXml, /<folder[^>]*name="branch"[^>]*favorite="true"/);

	const reloaded = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('FolderFavorites/Project.fairy')),
	);
	t.true(reloaded.packages[0]!.folders.find((folder) => folder.path === '/images/')?.favorite);
	t.true(reloaded.packages[0]!.folders.find((folder) => folder.branch === 'mobile')?.favorite);
	t.true(reloaded.packages[0]!.resources.find((resource) => resource.id === 'img001')?.favorite);

	const inverse = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 1,
		operations: operations.map((operation) => ({ ...operation, favorite: false })),
	});
	t.true(inverse.ok);
	if (!inverse.ok) return;
	t.true((await runtime.saveSession({ sessionId: opened.data.sessionId })).ok);
	const clearedPackageXml = await storage.readFile('FolderFavorites/assets/Main/package.xml');
	t.notRegex(clearedPackageXml, /\bhasFavorites=/);

	const restored = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('FolderFavorites/Project.fairy')),
	);
	t.false(restored.packages[0]!.folders.find((folder) => folder.path === '/images/')?.favorite);
	t.false(restored.packages[0]!.folders.find((folder) => folder.branch === 'mobile')?.favorite);
	t.false(restored.packages[0]!.resources.find((resource) => resource.id === 'img001')?.favorite);
});

test('browser-safe resource folder atlas transactions preserve revision, save, reload, clear, and branch scope', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const project = createBackendFixtureProject();
	project.branches = ['mobile'];
	project.packages[0]!.folders.push({ branch: 'mobile', path: '/branch/', favorite: false, atlas: '' });
	const original = structuredClone(project);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'FolderAtlases/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;

	for (const [atlas, code] of [
		['atlas0', 'invalid_resource_folder_atlas'],
		['', 'resource_folder_atlas_unchanged'],
	] as const) {
		const rejected = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{ kind: 'setResourceFolderAtlas', selector: { packageId: 'pkg001', path: '/images/' }, atlas },
			],
		});
		t.false(rejected.ok);
		if (rejected.ok) return;
		const failure = backendFailure(rejected);
		t.is(rejected.meta.diagnostics[0]?.code, code);
		t.is(failure.session?.revision, 0);
		t.false(failure.session?.dirty ?? true);
	}
	t.deepEqual(project, original);

	const operations = [
		{ kind: 'setResourceFolderAtlas' as const, selector: { packageId: 'pkg001', path: '/images/' }, atlas: '2' },
		{
			kind: 'setResourceFolderAtlas' as const,
			selector: { packageId: 'pkg001', branch: 'mobile', path: '/branch/' },
			atlas: '10',
		},
	];
	const applied = await runtime.applyTransaction({ sessionId, expectedRevision: 0, operations });
	t.true(applied.ok);
	if (!applied.ok) return;
	t.is(applied.data.revision, 1);
	t.true(applied.data.dirty);
	t.true((await runtime.saveSession({ sessionId })).ok);

	const packageXml = await storage.readFile('FolderAtlases/assets/Main/package.xml');
	const branchXml = await storage.readFile('FolderAtlases/assets_mobile/Main/package_branch.xml');
	t.regex(packageXml, /<folder[^>]*name="images"[^>]*atlas="2"/);
	t.regex(branchXml, /<folder[^>]*name="branch"[^>]*atlas="10"/);
	const reloaded = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('FolderAtlases/Project.fairy')),
	);
	t.is(reloaded.packages[0]!.folders.find((folder) => folder.path === '/images/')?.atlas, '2');
	t.is(reloaded.packages[0]!.folders.find((folder) => folder.branch === 'mobile')?.atlas, '10');

	const inverse = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 1,
		operations: operations.map((operation) => ({ ...operation, atlas: '' })),
	});
	t.true(inverse.ok);
	if (!inverse.ok) return;
	t.is(inverse.data.revision, 2);
	t.true((await runtime.saveSession({ sessionId })).ok);
	t.notRegex(await storage.readFile('FolderAtlases/assets/Main/package.xml'), /<folder[^>]*name="images"/);
	t.notRegex(
		await storage.readFile('FolderAtlases/assets_mobile/Main/package_branch.xml'),
		/<folder[^>]*name="branch"/,
	);
	const restored = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('FolderAtlases/Project.fairy')),
	);
	t.is(restored.packages[0]!.folders.find((folder) => folder.path === '/images/')?.atlas, '');
	t.is(restored.packages[0]!.folders.find((folder) => folder.branch === 'mobile')?.atlas, '');
});

test('browser-safe resource exported transactions survive save, reload, and inverse', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const project = createBackendFixtureProject();
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'Exported/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;

	const rejected = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'setResourceExported',
				selector: { packageId: 'pkg001', resourceId: 'cmp001' },
				exported: 'false' as unknown as boolean,
			},
		],
	});
	t.false(rejected.ok);
	if (rejected.ok) return;
	t.is(backendFailure(rejected).error.code, 'transaction_unsupported');
	t.is(rejected.meta.diagnostics[0]?.path, 'operations[0].exported');

	const operations = ['img001', 'cmp001'].map((resourceId) => ({
		kind: 'setResourceExported' as const,
		selector: { packageId: 'pkg001', resourceId },
		exported: false,
	}));
	const applied = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations,
	});
	t.true(applied.ok);
	if (!applied.ok) return;
	t.true((await runtime.saveSession({ sessionId: opened.data.sessionId })).ok);

	const reloaded = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Exported/Project.fairy')),
	);
	for (const resourceId of ['img001', 'cmp001']) {
		t.false(reloaded.packages[0]?.resources.find((resource) => resource.id === resourceId)?.exported);
	}

	const inverse = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 1,
		operations: operations.map((operation) => ({ ...operation, exported: true })),
	});
	t.true(inverse.ok);
	if (!inverse.ok) return;
	t.true((await runtime.saveSession({ sessionId: opened.data.sessionId })).ok);
	const restored = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Exported/Project.fairy')),
	);
	for (const resourceId of ['img001', 'cmp001']) {
		t.true(restored.packages[0]?.resources.find((resource) => resource.id === resourceId)?.exported);
	}
});

test('browser-safe empty resource folders survive lifecycle saves and reloads', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const project = createBackendFixtureProject();
	project.branches = ['mobile'];
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'Folders/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;

	const added = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'addResourceFolder',
				selector: { packageId: 'pkg001' },
				path: '/empty/',
				favorite: true,
				atlas: '0',
			},
			{ kind: 'addResourceFolder', selector: { packageId: 'pkg001' }, path: '/target/' },
			{ kind: 'addResourceFolder', selector: { packageId: 'pkg001' }, branch: 'mobile', path: '/branch-empty/' },
		],
	});
	t.true(added.ok);
	if (!added.ok) return;
	t.true((await runtime.saveSession({ sessionId: opened.data.sessionId })).ok);
	t.true(storage.hasDirectory('Folders/assets/Main/empty'));
	t.true(storage.hasDirectory('Folders/assets_mobile/Main/branch-empty'));
	const packageXml = await storage.readFile('Folders/assets/Main/package.xml');
	t.regex(packageXml, /<folder[^>]*name="empty"[^>]*favorite="true"[^>]*atlas="0"/);

	const reloaded = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Folders/Project.fairy')),
	);
	const empty = reloaded.packages[0]?.folders.find((folder) => folder.path === '/empty/');
	t.deepEqual(empty, { branch: '', path: '/empty/', favorite: true, atlas: '0' });
	t.true(reloaded.packages[0]?.folders.some((folder) => folder.branch === '' && folder.path === '/target/'));
	t.true(
		reloaded.packages[0]?.folders.some((folder) => folder.branch === 'mobile' && folder.path === '/branch-empty/'),
	);

	const rejected = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 1,
		operations: [
			{
				kind: 'removeResourceFolder',
				selector: { packageId: 'pkg001', path: '/images/' },
			},
		],
	});
	t.false(rejected.ok);
	if (rejected.ok) return;
	t.is(rejected.meta.diagnostics[0]?.code, 'resource_folder_not_empty');
	t.is(await storage.readFile('Folders/assets/Main/package.xml'), packageXml);
	t.true(storage.hasDirectory('Folders/assets/Main/images'));

	const renamed = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 1,
		operations: [
			{
				kind: 'renameResourceFolder',
				selector: { packageId: 'pkg001', path: '/empty/' },
				newName: 'renamed',
			},
		],
	});
	t.true(renamed.ok);
	if (!renamed.ok) return;
	t.true((await runtime.saveSession({ sessionId: opened.data.sessionId })).ok);
	t.false(storage.hasDirectory('Folders/assets/Main/empty'));
	t.true(storage.hasDirectory('Folders/assets/Main/renamed'));

	const moved = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 2,
		operations: [
			{
				kind: 'moveResourceFolder',
				selector: { packageId: 'pkg001', path: '/renamed/' },
				toPath: '/target/',
			},
		],
	});
	t.true(moved.ok);
	if (!moved.ok) return;
	t.true((await runtime.saveSession({ sessionId: opened.data.sessionId })).ok);
	t.false(storage.hasDirectory('Folders/assets/Main/renamed'));
	t.true(storage.hasDirectory('Folders/assets/Main/target/renamed'));

	const removed = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 3,
		operations: [
			{
				kind: 'removeResourceFolder',
				selector: { packageId: 'pkg001', path: '/target/renamed/' },
			},
		],
	});
	t.true(removed.ok);
	if (!removed.ok) return;
	t.true((await runtime.saveSession({ sessionId: opened.data.sessionId })).ok);
	t.false(storage.hasDirectory('Folders/assets/Main/target/renamed'));

	const removedBranch = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 4,
		operations: [
			{
				kind: 'removeResourceFolder',
				selector: { packageId: 'pkg001', branch: 'mobile', path: '/branch-empty/' },
			},
		],
	});
	t.true(removedBranch.ok);
	if (!removedBranch.ok) return;
	t.true((await runtime.saveSession({ sessionId: opened.data.sessionId })).ok);
	t.false(storage.hasDirectory('Folders/assets_mobile/Main/branch-empty'));
	t.false(storage.hasFile('Folders/assets_mobile/Main/package_branch.xml'));
	const finalReload = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Folders/Project.fairy')),
	);
	t.false(finalReload.packages[0]?.folders.some((folder) => folder.path === '/target/renamed/'));
	t.false(finalReload.packages[0]?.folders.some((folder) => folder.branch === 'mobile'));
});

test('browser-safe empty branches survive save, reload, cleanup, and inverse operations', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project: createBackendFixtureProject(),
		storage: { fileSystem, fairyPath: 'Branches/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;

	const rejected = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 0,
		operations: [{ kind: 'addBranch', branch: '../unsafe' }],
	});
	t.false(rejected.ok);
	const unchanged = runtime.getSession({ sessionId });
	t.true(unchanged.ok);
	if (!unchanged.ok) return;
	t.is(unchanged.data.revision, 0);
	t.false(unchanged.data.dirty);
	t.false(storage.hasDirectory('Branches/assets_../unsafe'));

	const transactAndSave = async (expectedRevision: number, operations: UamTransactionOperation[]) => {
		const applied = await runtime.applyTransaction({ sessionId, expectedRevision, operations });
		t.true(applied.ok);
		if (!applied.ok) return false;
		const saved = await runtime.saveSession({ sessionId });
		t.true(saved.ok);
		return saved.ok;
	};
	const readBranches = async () =>
		(await new ProjectReader(fileSystem).read('Branches/Project.fairy')).getRoot().listBranches();

	if (!(await transactAndSave(0, [{ kind: 'addBranch', branch: 'zeta' }]))) return;
	t.true(storage.hasDirectory('Branches/assets_zeta'));
	t.deepEqual(await readBranches(), ['zeta']);

	if (!(await transactAndSave(1, [{ kind: 'renameBranch', selector: { branch: 'zeta' }, newName: 'alpha' }]))) return;
	t.false(storage.hasDirectory('Branches/assets_zeta'));
	t.true(storage.hasDirectory('Branches/assets_alpha'));
	t.deepEqual(await readBranches(), ['alpha']);

	if (!(await transactAndSave(2, [{ kind: 'renameBranch', selector: { branch: 'alpha' }, newName: 'zeta' }]))) return;
	t.false(storage.hasDirectory('Branches/assets_alpha'));
	t.deepEqual(await readBranches(), ['zeta']);

	if (!(await transactAndSave(3, [{ kind: 'removeBranch', selector: { branch: 'zeta' } }]))) return;
	t.false(storage.hasDirectory('Branches/assets_zeta'));
	t.deepEqual(await readBranches(), []);

	if (!(await transactAndSave(4, [{ kind: 'addBranch', branch: 'zeta' }]))) return;
	t.true(storage.hasDirectory('Branches/assets_zeta'));
	t.deepEqual(await readBranches(), ['zeta']);
});

test('browser-safe MovieClip and Font property transactions support queryEntity font projection, save/reload, inverse, and preflight rejection', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const project = createBackendFixtureProject();
	const jtaBytes = createTestMovieClipJta(102, { width: 24, height: 18 });
	const img001 = project.packages[0]!.resources.find((resource) => resource.id === 'img001');
	if (img001?.kind !== 'image') {
		t.fail('expected fixture image');
		return;
	}
	project.packages[0]!.resources.push(
		{
			...structuredClone(img001),
			id: 'img002',
			name: 'font-sheet',
			fileName: 'font-sheet.png',
		},
		createMovieClipResource('mc001', 'spinner.jta', jtaBytes, true),
		{
			kind: 'font',
			id: 'bmf001',
			name: 'ScoreFont',
			path: '/font/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			fileName: 'ScoreFont.fnt',
			font: {
				textureId: '',
				renderMode: '',
				samplePointSize: 0,
				ttf: false,
				tint: false,
				autoScale: false,
				hasChannel: false,
				fontSize: 0,
				xAdvance: 0,
				lineHeight: 0,
			},
			sourceBytes: new TextEncoder().encode('info face="Score" size=24\ncommon lineHeight=24\nchars count=0\n'),
		},
		{
			kind: 'font',
			id: 'ttf001',
			name: 'LiberationSans',
			path: '/font/',
			exported: false,
			favorite: false,
			branch: '',
			branchItemIds: [],
			fileName: 'LiberationSans.ttf',
			font: {
				textureId: '',
				renderMode: '',
				samplePointSize: 0,
				ttf: false,
				tint: false,
				autoScale: false,
				hasChannel: false,
				fontSize: 0,
				xAdvance: 0,
				lineHeight: 0,
			},
			sourceBytes: new Uint8Array([0, 1, 0, 0]),
		},
	);

	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'ResourceProps/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;

	// queryEntity & queryEntities expose typed font properties without leaking raw metadata.
	const queriedBm = runtime.queryEntity({
		sessionId,
		target: { kind: 'resource', selector: { packageId: 'pkg001', resourceId: 'bmf001' } },
	});
	t.true(queriedBm.ok);
	if (!queriedBm.ok || queriedBm.data.entity.kind !== 'resource') return;
	t.is(queriedBm.data.entity.properties.kind, 'font');
	if (queriedBm.data.entity.properties.kind !== 'font') return;
	t.deepEqual(queriedBm.data.entity.properties.font, {
		textureId: '',
		renderMode: '',
		samplePointSize: 0,
		ttf: false,
		tint: false,
		autoScale: false,
		hasChannel: false,
		fontSize: 0,
		xAdvance: 0,
		lineHeight: 0,
	});
	t.false(Object.hasOwn(queriedBm.data.entity.properties, 'metadata'));

	// Invalid preflight/apply leaves revision, dirty state, and storage unchanged.
	for (const [operation, expectedCode] of [
		[
			{
				kind: 'setMovieClipResourceProps' as const,
				selector: { packageId: 'pkg001', resourceId: 'mc001' },
				props: { textureSetMode: 'default' },
			},
			'invalid_resource_payload',
		],
		[
			{
				kind: 'setFontResourceProps' as const,
				selector: { packageId: 'pkg001', resourceId: 'bmf001' },
				props: { textureId: 'missingImg' },
			},
			'invalid_resource_reference',
		],
		[
			{
				kind: 'setFontResourceProps' as const,
				selector: { packageId: 'pkg001', resourceId: 'ttf001' },
				props: { textureId: 'img002' },
			},
			'invalid_resource_payload',
		],
	] as const) {
		const rejected = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [operation],
		});
		t.false(rejected.ok);
		if (rejected.ok) return;
		t.is(rejected.meta.diagnostics[0]?.code, expectedCode);
		const failure = backendFailure(rejected);
		t.is(failure.session?.revision, 0);
		t.false(failure.session?.dirty ?? true);
	}

	const forwardOps = [
		{
			kind: 'setMovieClipResourceProps' as const,
			selector: { packageId: 'pkg001', resourceId: 'mc001' },
			props: { textureSetMode: 'alone_npot', smoothing: false },
		},
		{
			kind: 'setFontResourceProps' as const,
			selector: { packageId: 'pkg001', resourceId: 'bmf001' },
			props: { textureId: 'img002' },
		},
		{
			kind: 'setFontResourceProps' as const,
			selector: { packageId: 'pkg001', resourceId: 'ttf001' },
			props: { renderMode: 'sdfaa' as const, samplePointSize: 60 },
		},
	];
	const preview = await runtime.preflightTransaction({ sessionId, expectedRevision: 0, operations: forwardOps });
	t.true(preview.ok);
	const applied = await runtime.applyTransaction({ sessionId, expectedRevision: 0, operations: forwardOps });
	t.true(applied.ok);
	if (!applied.ok) return;
	t.is(applied.data.revision, 1);
	t.true((await runtime.saveSession({ sessionId, expectedRevision: 1 })).ok);

	// Batch query reflects updated MovieClip and Font properties.
	const batch = runtime.queryEntities({
		sessionId,
		targets: [
			{ kind: 'resource', selector: { packageId: 'pkg001', resourceId: 'mc001' } },
			{ kind: 'resource', selector: { packageId: 'pkg001', resourceId: 'bmf001' } },
			{ kind: 'resource', selector: { packageId: 'pkg001', resourceId: 'ttf001' } },
		],
	});
	t.true(batch.ok);
	if (!batch.ok) return;
	const [mcEntry, bmEntry, ttfEntry] = batch.data.results;
	t.true(mcEntry?.ok && mcEntry.entity.kind === 'resource' && mcEntry.entity.properties.kind === 'movieClip');
	if (mcEntry?.ok && mcEntry.entity.kind === 'resource' && mcEntry.entity.properties.kind === 'movieClip') {
		t.is(mcEntry.entity.properties.movieClip.textureSetMode, 'alone_npot');
		t.false(mcEntry.entity.properties.movieClip.smoothing);
	}
	t.true(bmEntry?.ok && bmEntry.entity.kind === 'resource' && bmEntry.entity.properties.kind === 'font');
	if (bmEntry?.ok && bmEntry.entity.kind === 'resource' && bmEntry.entity.properties.kind === 'font') {
		t.deepEqual(bmEntry.entity.properties.font, {
			textureId: 'img002',
			renderMode: '',
			samplePointSize: 0,
			ttf: false,
			tint: false,
			autoScale: false,
			hasChannel: false,
			fontSize: 0,
			xAdvance: 0,
			lineHeight: 0,
		});
	}
	t.true(ttfEntry?.ok && ttfEntry.entity.kind === 'resource' && ttfEntry.entity.properties.kind === 'font');
	if (ttfEntry?.ok && ttfEntry.entity.kind === 'resource' && ttfEntry.entity.properties.kind === 'font') {
		t.deepEqual(ttfEntry.entity.properties.font, {
			textureId: '',
			renderMode: 'sdfaa',
			samplePointSize: 60,
			ttf: false,
			tint: false,
			autoScale: false,
			hasChannel: false,
			fontSize: 0,
			xAdvance: 0,
			lineHeight: 0,
		});
	}

	// Reopening from storage preserves full UAM fidelity.
	const pkgXml = await storage.readFile('ResourceProps/assets/Main/package.xml');
	t.regex(pkgXml, /<movieclip[^>]*id="mc001"[^>]*atlas="alone_npot"[^>]*smoothing="false"/);
	t.regex(pkgXml, /<font[^>]*id="bmf001"[^>]*texture="img002"/);
	t.regex(pkgXml, /<font[^>]*id="ttf001"[^>]*renderMode="sdfaa"[^>]*samplePointSize="60"/);

	// Inverse restores original state across save/reload.
	const inverse = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 1,
		operations: [
			{
				kind: 'setMovieClipResourceProps',
				selector: { packageId: 'pkg001', resourceId: 'mc001' },
				props: { textureSetMode: '', smoothing: true },
			},
			{
				kind: 'setFontResourceProps',
				selector: { packageId: 'pkg001', resourceId: 'bmf001' },
				props: { textureId: '' },
			},
			{
				kind: 'setFontResourceProps',
				selector: { packageId: 'pkg001', resourceId: 'ttf001' },
				props: { renderMode: '', samplePointSize: 0 },
			},
		],
	});
	t.true(inverse.ok);
	t.true((await runtime.saveSession({ sessionId, expectedRevision: 2 })).ok);
	const restoredXml = await storage.readFile('ResourceProps/assets/Main/package.xml');
	t.notRegex(restoredXml, /<movieclip[^>]*id="mc001"[^>]*atlas=/);
	t.notRegex(restoredXml, /<movieclip[^>]*id="mc001"[^>]*smoothing=/);
	t.notRegex(restoredXml, /<font[^>]*id="bmf001"[^>]*texture=/);
	t.notRegex(restoredXml, /<font[^>]*id="ttf001"[^>]*renderMode=/);
	t.notRegex(restoredXml, /<font[^>]*id="ttf001"[^>]*samplePointSize=/);

	const reopenedRuntime = new BackendRuntime({ fileSystem });
	const reopened = await reopenedRuntime.openSession({ projectPath: 'ResourceProps/Project.fairy' });
	t.true(reopened.ok);
	if (reopened.ok) {
		t.is(reopened.data.uamFidelity, 'full');
		await reopenedRuntime.closeSession({ sessionId: reopened.data.sessionId });
	}
});
