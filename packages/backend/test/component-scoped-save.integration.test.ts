import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import {
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	createDefaultUamPlainTextProperties,
	liftDocumentToUamProject,
	ProjectType,
	writeProjectFromUam,
	type UamComponentResource,
	type UamDisplayNodeBase,
	type UamImageResource,
	type UamPackagePublish,
	type UamProject,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { ProjectReader } from '@openfairygui/core/project-io';
import {
	BackendRuntime,
	createBackendHostController,
	createBackendSessionCheckpoint,
	createBackendStorageFileSystem,
	disposeBackendRuntime,
	restoreBackendSessionCheckpoint,
	revertBackendSessionComponent,
	saveBackendSessionComponents,
	type BackendAsyncStorageAdapter,
	type BackendFileSystem,
	type BackendSessionEvent,
} from '../src/index.js';
import {
	createNodeBackendFileSystem,
	createNodeBackendHostController,
	createNodeBackendRuntime,
	saveBackendSessionComponents as nodeSaveBackendSessionComponents,
} from '../src/node.js';
import type { BackendContext } from '../src/services/context.js';
import { evaluateUamFidelity } from '../src/services/uam-fidelity.js';

const TINY_PNG = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);

function baseNode(id: string, name: string): Omit<UamDisplayNodeBase, 'kind'> {
	return {
		id,
		name,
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
		blendMode: 'normal',
		filter: '',
		filterData: '',
		customData: '',
		relations: [],
		gears: [],
	};
}

function defaultPublish(name: string): UamPackagePublish {
	return {
		name,
		path: '',
		branchPath: '',
		packageCount: 0,
		genCode: false,
		codePath: '',
		useGlobalAtlasSettings: true,
		maxAtlasSize: 2048,
		sizeOption: 'npot',
		forceSquare: false,
		allowRotation: false,
		paging: true,
		extractAlpha: false,
		maxAtlasIndex: 10,
		atlases: [],
		excludedResourceIds: [],
	};
}

function createComponent(id: string, name: string, textValue: string, branch = ''): UamComponentResource {
	return {
		kind: 'component',
		id,
		name,
		path: '/',
		exported: true,
		favorite: false,
		branch,
		branchItemIds: [],
		component: {
			size: { width: 320, height: 240 },
			properties: createDefaultUamComponentProperties(),
			customData: '',
			displayList: [
				{
					kind: 'text',
					...baseNode('n1', 'label'),
					...createDefaultUamPlainTextProperties(),
					group: '',
					text: textValue,
				},
			],
			controllers: [],
			transitions: [],
		},
	};
}

function createMultiDocProject(): UamProject {
	return {
		projectId: 'proj_scoped_save',
		projectType: ProjectType.Unity,
		version: '3.0',
		branches: ['en'],
		settings: {
			publish: { codeGeneration: { allowGenCode: false } },
			common: {},
			adaptation: {},
			customProperties: {},
			i18n: { langFiles: [] },
		},
		packages: [
			{
				id: 'pkg001',
				name: 'Main',
				compressPNG: false,
				jpegQuality: 80,
				publish: defaultPublish('Main'),
				branchNames: ['en'],
				folders: [],
				resources: [
					{
						kind: 'image',
						id: 'img001',
						name: 'icon.png',
						fileName: 'icon.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						sourceBytes: new Uint8Array(TINY_PNG),
						sourcePath: '/icon.png',
						image: createDefaultUamImageResourceProperties(),
					},
					createComponent('cmpA', 'ComponentA', 'Baseline A'),
					createComponent('cmpB', 'ComponentB', 'Baseline B'),
					createComponent('cmpEn', 'ComponentEn', 'Baseline EN', 'en'),
				],
			},
			{
				id: 'pkg002',
				name: 'Extra',
				compressPNG: false,
				jpegQuality: 80,
				publish: defaultPublish('Extra'),
				branchNames: [],
				folders: [],
				resources: [createComponent('cmpE', 'ExtraComp', 'Baseline E')],
			},
		],
	};
}

async function createTempMultiDocProject(project: UamProject = createMultiDocProject()) {
	const tmpDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-scoped-save-')));
	const fairyPath = path.join(tmpDir, 'ScopedSave.fairy');
	await writeProjectFromUam(new NodeIO(), project, fairyPath);
	return {
		rootDir: tmpDir,
		fairyPath,
		async cleanup(): Promise<void> {
			const defaultLockPath = createNodeBackendFileSystem().getSessionLockPath!(tmpDir);
			await fs.rm(defaultLockPath, { force: true });
			await fs.rm(tmpDir, { recursive: true, force: true });
		},
	};
}

function createInMemoryAsyncStorage(): {
	adapter: BackendAsyncStorageAdapter;
	files: Map<string, string | Uint8Array>;
} {
	const files = new Map<string, string | Uint8Array>();
	const dirs = new Set<string>(['/']);
	const norm = (p: string) => {
		const replaced = p.replace(/\\/g, '/').replace(/\/+/g, '/');
		return replaced.length > 1 && replaced.endsWith('/') ? replaced.slice(0, -1) : replaced;
	};
	const adapter: BackendAsyncStorageAdapter = {
		caseSensitivePaths: true,
		async readFile(filePath: string): Promise<string> {
			const val = files.get(norm(filePath));
			if (typeof val !== 'string') throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
			return val;
		},
		async readFileRaw(filePath: string): Promise<Uint8Array> {
			const val = files.get(norm(filePath));
			if (val instanceof Uint8Array) return new Uint8Array(val);
			if (typeof val === 'string') return new TextEncoder().encode(val);
			throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
		},
		async writeFile(filePath: string, content: string): Promise<void> {
			files.set(norm(filePath), content);
		},
		async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
			files.set(norm(filePath), new Uint8Array(data));
		},
		async mkdir(dirPath: string): Promise<void> {
			dirs.add(norm(dirPath));
		},
		async readdir(dirPath: string): Promise<string[]> {
			const base = norm(dirPath);
			const prefix = base === '/' ? '/' : `${base}/`;
			const entries = new Set<string>();
			for (const key of [...files.keys(), ...dirs]) {
				if (!key.startsWith(prefix)) continue;
				const rest = key.slice(prefix.length);
				if (!rest) continue;
				entries.add(rest.split('/')[0]!);
			}
			return [...entries];
		},
		async stat(filePath: string) {
			const key = norm(filePath);
			if (files.has(key)) return { kind: 'file' as const };
			if (dirs.has(key)) return { kind: 'directory' as const };
			throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
		},
		async exists(filePath: string): Promise<boolean> {
			const key = norm(filePath);
			return files.has(key) || dirs.has(key);
		},
		async unlink(filePath: string): Promise<void> {
			files.delete(norm(filePath));
		},
		async rmdir(dirPath: string): Promise<void> {
			dirs.delete(norm(dirPath));
		},
		async acquireSessionLock() {
			return {
				async writeMetadata() {},
				async release() {},
			};
		},
	};
	return { adapter, files };
}

test('single-component scoped save writes only ComponentA XML, preserves ComponentB untouched on disk, reloads with uamFidelity full, and syncs clean baseline', async (t) => {
	const fixture = await createTempMultiDocProject();
	const events: BackendSessionEvent[] = [];
	const runtime = createNodeBackendRuntime({
		onSessionEvent(event) {
			events.push(event);
		},
	});
	const host = createBackendHostController(runtime);
	const nodeHost = createNodeBackendHostController(runtime);

	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		const diskCompBPath = path.join(fixture.rootDir, 'assets', 'Main', 'ComponentB.xml');
		const diskPkgXmlPath = path.join(fixture.rootDir, 'assets', 'Main', 'package.xml');
		const compBXmlBefore = await fs.readFile(diskCompBPath, 'utf8');
		const pkgXmlBefore = await fs.readFile(diskPkgXmlPath, 'utf8');

		// Edit ComponentA, ComponentB, and branched ComponentEn
		const edited = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
					props: { text: 'Saved A v2' },
				},
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpB', displayNodeId: 'n1' },
					props: { text: 'Unsaved B Draft' },
				},
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpEn', displayNodeId: 'n1' },
					props: { text: 'Saved EN v2' },
				},
			],
		});
		assert(edited.ok);

		// Scoped save ComponentA and branched ComponentEn (leaving ComponentB unsaved)
		const savedA = await host.saveComponents({
			sessionId,
			expectedRevision: edited.data.revision,
			selectors: [
				{ packageId: 'pkg001', componentResourceId: 'cmpA' },
				{ packageId: 'pkg001', componentResourceId: 'cmpEn' },
			],
		});
		assert(savedA.ok);
		t.is(savedA.data.revision, edited.data.revision);
		t.is(savedA.data.lastSavedRevision, 0);
		t.true(savedA.data.dirty);
		t.deepEqual(savedA.data.savedSelectors, [
			{ packageId: 'pkg001', componentResourceId: 'cmpA' },
			{ packageId: 'pkg001', componentResourceId: 'cmpEn' },
		]);
		t.is(savedA.data.writtenPaths.length, 2);
		t.true(savedA.data.writtenPaths[0]!.endsWith(path.join('assets', 'Main', 'ComponentA.xml')));
		t.true(savedA.data.writtenPaths[1]!.endsWith(path.join('assets_en', 'Main', 'ComponentEn.xml')));

		// ComponentB.xml and package.xml on disk were NOT modified
		t.is(await fs.readFile(diskCompBPath, 'utf8'), compBXmlBefore);
		t.is(await fs.readFile(diskPkgXmlPath, 'utf8'), pkgXmlBefore);

		// Dirty summary now reports ONLY ComponentB
		const dirtyAfterA = host.getSessionDirtySummary({ sessionId });
		assert(dirtyAfterA.ok);
		t.true(dirtyAfterA.data.dirty);
		t.deepEqual(
			dirtyAfterA.data.changedResources.map((r) => r.resourceId),
			['cmpB'],
		);

		// Event emitted with componentSelectors
		const saveEvents = events.filter((e) => e.kind === 'componentsSaved');
		t.is(saveEvents.length, 1);
		t.deepEqual(saveEvents[0]!.componentSelectors, [
			{ packageId: 'pkg001', componentResourceId: 'cmpA' },
			{ packageId: 'pkg001', componentResourceId: 'cmpEn' },
		]);

		// Independent ProjectReader -> liftDocumentToUamProject -> evaluateUamFidelity reload passes with 'full'
		const nodeFs = createNodeBackendFileSystem();
		const reader = new ProjectReader({
			readFile: (p) => nodeFs.readFile(p),
			readFileRaw: (p) => nodeFs.readFileRaw(p),
			writeFile: (p, c) => nodeFs.writeFile(p, c),
			writeFileRaw: (p, d) => nodeFs.writeFileRaw(p, d),
			mkdir: (p) => nodeFs.mkdir(p, { recursive: true }),
			readdir: (p) => nodeFs.readdir(p),
			exists: async (p) =>
				nodeFs.stat(p).then(
					() => true,
					() => false,
				),
			join: (...p) => nodeFs.join(...p),
			dirname: (p) => nodeFs.dirname(p),
		});
		const reloaded = await reader.readDetailed(fixture.fairyPath, { hydrateResourceBytes: true });
		assert(reloaded.document && reloaded.complete);
		const lifted = liftDocumentToUamProject(reloaded.document);
		const fidelity = await evaluateUamFidelity(reloaded.document, lifted, {
			readComplete: reloaded.complete,
			readDiagnostics: reloaded.diagnostics,
			fairyFileName: 'ScopedSave.fairy',
		});
		t.is(fidelity.uamFidelity, 'full');
		const reloadedPkg = lifted.packages.find((pkg) => pkg.id === 'pkg001')!;
		const reloadedA = reloadedPkg.resources.find((r) => r.id === 'cmpA') as UamComponentResource;
		const reloadedB = reloadedPkg.resources.find((r) => r.id === 'cmpB') as UamComponentResource;
		const reloadedEn = reloadedPkg.resources.find((r) => r.id === 'cmpEn') as UamComponentResource;
		t.is((reloadedA.component.displayList[0] as { text: string }).text, 'Saved A v2');
		t.is((reloadedB.component.displayList[0] as { text: string }).text, 'Baseline B');
		t.is((reloadedEn.component.displayList[0] as { text: string }).text, 'Saved EN v2');

		// Re-saving already-saved ComponentA is a clean no-op
		const noopSave = await saveBackendSessionComponents(runtime, {
			sessionId,
			expectedRevision: savedA.data.revision,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpA' }],
		});
		assert(noopSave.ok);
		t.deepEqual(noopSave.data.savedSelectors, []);
		t.deepEqual(noopSave.data.writtenPaths, []);
		t.is(events.filter((e) => e.kind === 'componentsSaved').length, 1);

		// Further edit ComponentA (v2 -> v3), then component-revert -> restores to v2 (scoped-saved baseline!)
		const editAv3 = await runtime.applyTransaction({
			sessionId,
			expectedRevision: savedA.data.revision,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
					props: { text: 'Draft A v3' },
				},
			],
		});
		assert(editAv3.ok);
		const revertedA = await revertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: editAv3.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		assert(revertedA.ok);
		const queriedA = runtime.queryEntity({
			sessionId,
			target: {
				kind: 'displayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
			},
		});
		assert(
			queriedA.ok &&
				queriedA.data.entity.kind === 'displayNode' &&
				queriedA.data.entity.properties.kind === 'text',
		);
		t.is(queriedA.data.entity.properties.text, 'Saved A v2');

		// Scoped save ComponentB via Node host controller -> dirty clears to false and lastSavedRevision syncs!
		const savedB = await nodeHost.saveComponents({
			sessionId,
			expectedRevision: revertedA.data.revision,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpB' }],
		});
		assert(savedB.ok);
		t.false(savedB.data.dirty);
		t.is(savedB.data.lastSavedRevision, revertedA.data.revision);

		const dirtyFinal = host.getSessionDirtySummary({ sessionId });
		assert(dirtyFinal.ok);
		t.false(dirtyFinal.data.dirty);
		t.deepEqual(dirtyFinal.data.changedResources, []);
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}
});

test('scoped save rejects unsaved cross-component/resource dependencies with zero writes, but accepts mutually dependent components saved together', async (t) => {
	const fixture = await createTempMultiDocProject();
	const runtime = createNodeBackendRuntime();

	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;
		const diskCompAPath = path.join(fixture.rootDir, 'assets', 'Main', 'ComponentA.xml');
		const diskCompBPath = path.join(fixture.rootDir, 'assets', 'Main', 'ComponentB.xml');
		const compABefore = await fs.readFile(diskCompAPath, 'utf8');
		const compBBefore = await fs.readFile(diskCompBPath, 'utf8');

		// 1. Add a controller + customProperty + Button extension on ComponentA, and reference them from ComponentB
		const mut1 = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'addController',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA', controllerName: 'mode' },
					controller: {
						name: 'mode',
						selectedIndex: 0,
						autoRadioGroupDepth: false,
						alias: '',
						exported: true,
						homePageType: 'default',
						homePage: '',
						pages: [
							{ id: '0', name: 'off', remark: '' },
							{ id: '1', name: 'on', remark: '' },
						],
						actions: [],
					},
				},
				{
					kind: 'setComponentProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
					props: {
						properties: {
							extensionType: 'Button',
							customProperties: [{ target: 'badge', propertyId: 0, label: 'Badge' }],
						},
					},
				},
				{
					kind: 'attachDisplayNode',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpB' },
					atIndex: 1,
					node: {
						kind: 'component',
						...baseNode('nRefA', 'refA'),
						group: '',
						resource: { resourceId: 'cmpA' },
						controllerOverrides: 'mode,1',
						propertyOverrides: [{ target: 'badge', propertyId: 0, value: 'HOT' }],
						instanceProperties: {
							extensionType: 'Button',
							title: 'Go',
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
			],
		});
		assert(mut1.ok);

		// Saving ComponentB ALONE fails closed with unsaved_dependency (ComponentA's new controller/extension aren't on disk)
		const failBAlone = await saveBackendSessionComponents(runtime, {
			sessionId,
			expectedRevision: mut1.data.revision,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpB' }],
		});
		t.false(failBAlone.ok);
		if (!failBAlone.ok && failBAlone.error.code === 'scoped_save_failed') {
			t.is(failBAlone.error.reason, 'unsaved_dependency');
			t.true((failBAlone.error.diagnostics?.length ?? 0) >= 3);
		}
		t.is(await fs.readFile(diskCompBPath, 'utf8'), compBBefore);

		// Saving [ComponentA, ComponentB] TOGETHER succeeds!
		const savePair = await saveBackendSessionComponents(runtime, {
			sessionId,
			expectedRevision: mut1.data.revision,
			selectors: [
				{ packageId: 'pkg001', componentResourceId: 'cmpA' },
				{ packageId: 'pkg001', componentResourceId: 'cmpB' },
			],
		});
		assert(savePair.ok);
		t.false(savePair.data.dirty);
		t.not(await fs.readFile(diskCompAPath, 'utf8'), compABefore);
		t.not(await fs.readFile(diskCompBPath, 'utf8'), compBBefore);

		// 2. Add a brand-new image asset and reference it from ComponentA via pixel hitTest -> fails closed with unsaved_dependency
		const newImg: UamImageResource = {
			kind: 'image',
			id: 'imgNew',
			name: 'new_mask.png',
			fileName: 'new_mask.png',
			path: '/',
			exported: false,
			favorite: false,
			branch: '',
			branchItemIds: [],
			dimensions: { width: 1, height: 1 },
			sourceBytes: new Uint8Array(TINY_PNG),
			image: createDefaultUamImageResourceProperties(),
		};
		const mut2 = await runtime.applyTransaction({
			sessionId,
			expectedRevision: savePair.data.revision,
			operations: [
				{ kind: 'addResource', selector: { packageId: 'pkg001' }, resource: newImg },
				{
					kind: 'setComponentProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
					props: { properties: { hitTest: 'imgNew,0,0' } },
				},
			],
		});
		assert(mut2.ok);
		const compABeforeHitTest = await fs.readFile(diskCompAPath, 'utf8');
		const failNewImgRef = await saveBackendSessionComponents(runtime, {
			sessionId,
			expectedRevision: mut2.data.revision,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpA' }],
		});
		t.false(failNewImgRef.ok);
		if (!failNewImgRef.ok && failNewImgRef.error.code === 'scoped_save_failed') {
			t.is(failNewImgRef.error.reason, 'unsaved_dependency');
		}
		t.is(await fs.readFile(diskCompAPath, 'utf8'), compABeforeHitTest);
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}
});

test('scoped save fails closed on package/component manifest mutations, added/deleted/moved components, fidelity, and storage baseline gates', async (t) => {
	// 1. Package & component manifest boundaries on file-backed session
	const fixture = await createTempMultiDocProject();
	const runtime = createNodeBackendRuntime();
	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;
		const diskPkgXmlPath = path.join(fixture.rootDir, 'assets', 'Main', 'package.xml');
		const pkgXmlBefore = await fs.readFile(diskPkgXmlPath, 'utf8');

		// Change favorite on ComponentA -> component_manifest_changed (would require package.xml hasFavorites!)
		const favEdit = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{ kind: 'setResourceFavorite', selector: { packageId: 'pkg001', resourceId: 'cmpA' }, favorite: true },
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
					props: { text: 'Fav Edit' },
				},
			],
		});
		assert(favEdit.ok);

		const failManifest = await saveBackendSessionComponents(runtime, {
			sessionId,
			expectedRevision: favEdit.data.revision,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpA' }],
		});
		t.false(failManifest.ok);
		if (!failManifest.ok && failManifest.error.code === 'scoped_save_failed') {
			t.is(failManifest.error.reason, 'component_manifest_changed');
		}

		// Add a new component, remove cmpB, and rename pkg002
		const structural = await runtime.applyTransaction({
			sessionId,
			expectedRevision: favEdit.data.revision,
			operations: [
				{
					kind: 'addComponent',
					selector: { packageId: 'pkg001' },
					atIndex: 4,
					component: createComponent('cmpAdded', 'AddedComp', 'New'),
				},
				{ kind: 'removeComponent', selector: { packageId: 'pkg001', componentResourceId: 'cmpB' } },
				{ kind: 'renamePackage', selector: { packageId: 'pkg002' }, newName: 'ExtraRenamed' },
			],
		});
		assert(structural.ok);

		const failAdded = await saveBackendSessionComponents(runtime, {
			sessionId,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpAdded' }],
		});
		t.false(failAdded.ok);
		if (!failAdded.ok && failAdded.error.code === 'scoped_save_failed') {
			t.is(failAdded.error.reason, 'component_not_in_baseline');
		}

		const failDeleted = await saveBackendSessionComponents(runtime, {
			sessionId,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpB' }],
		});
		t.false(failDeleted.ok);
		if (!failDeleted.ok && failDeleted.error.code === 'scoped_save_failed') {
			t.is(failDeleted.error.reason, 'component_not_found');
		}

		const failRenamedPkg = await saveBackendSessionComponents(runtime, {
			sessionId,
			selectors: [{ packageId: 'pkg002', componentResourceId: 'cmpE' }],
		});
		t.false(failRenamedPkg.ok);
		if (!failRenamedPkg.ok && failRenamedPkg.error.code === 'scoped_save_failed') {
			t.is(failRenamedPkg.error.reason, 'package_manifest_changed');
		}

		// Invalid selectors, stale revision, wrong targetPath, wrong fileSystem
		const failEmpty = await saveBackendSessionComponents(runtime, { sessionId, selectors: [] });
		t.false(failEmpty.ok);
		if (!failEmpty.ok && failEmpty.error.code === 'scoped_save_failed') {
			t.is(failEmpty.error.reason, 'invalid_selectors');
		}

		const failDup = await saveBackendSessionComponents(runtime, {
			sessionId,
			selectors: [
				{ packageId: 'pkg001', componentResourceId: 'cmpA' },
				{ packageId: 'pkg001', componentResourceId: 'cmpA' },
			],
		});
		t.false(failDup.ok);
		if (!failDup.ok && failDup.error.code === 'scoped_save_failed') {
			t.is(failDup.error.reason, 'invalid_selectors');
		}

		const failStale = await saveBackendSessionComponents(runtime, {
			sessionId,
			expectedRevision: 0,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpA' }],
		});
		t.false(failStale.ok);
		if (!failStale.ok) t.is(failStale.error.code, 'stale_write');

		const failTarget = await saveBackendSessionComponents(runtime, {
			sessionId,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpA' }],
			targetPath: path.join(fixture.rootDir, 'Other.fairy'),
		});
		t.false(failTarget.ok);
		if (!failTarget.ok) t.is(failTarget.error.code, 'path_policy_violation');

		const failOtherFs = await saveBackendSessionComponents(runtime, {
			sessionId,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpA' }],
			fileSystem: createNodeBackendFileSystem(),
		});
		t.false(failOtherFs.ok);
		if (!failOtherFs.ok) t.is(failOtherFs.error.code, 'path_policy_violation');

		// Unsupported fidelity blocks scoped save with uam_fidelity_unsupported
		const sessionState = (runtime as unknown as { context: BackendContext }).context.sessions.get(sessionId)!;
		sessionState.uamFidelity = 'unsupported';
		const failUnsupported = await saveBackendSessionComponents(runtime, {
			sessionId,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpA' }],
		});
		t.false(failUnsupported.ok);
		if (!failUnsupported.ok) t.is(failUnsupported.error.code, 'uam_fidelity_unsupported');

		// Disk package.xml was never touched
		t.is(await fs.readFile(diskPkgXmlPath, 'utf8'), pkgXmlBefore);
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}

	// 2. Pure memory session & browser OPFS-style storage baseline gating
	const { adapter, files } = createInMemoryAsyncStorage();
	const storageFs = createBackendStorageFileSystem(adapter);
	const browserRuntime = new BackendRuntime();
	try {
		// Pure memory session (no storage) -> capability_unavailable
		const memOnly = browserRuntime.openProjectSession({ project: createMultiDocProject(), sessionId: 'mem-only' });
		assert(memOnly.ok);
		const failNoFs = await saveBackendSessionComponents(browserRuntime, {
			sessionId: 'mem-only',
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpA' }],
		});
		t.false(failNoFs.ok);
		if (!failNoFs.ok) t.is(failNoFs.error.code, 'capability_unavailable');

		// openProjectSession with storage BEFORE first materialize/save -> no_baseline_on_storage (zero writes!)
		const memBacked = browserRuntime.openProjectSession({
			project: createMultiDocProject(),
			sessionId: 'opfs-session',
			storage: {
				fileSystem: storageFs,
				fairyPath: '/workspace/Demo.fairy',
				canonicalProjectPath: '/workspace',
			},
		});
		assert(memBacked.ok);
		const failUnsynced = await saveBackendSessionComponents(browserRuntime, {
			sessionId: 'opfs-session',
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpA' }],
		});
		t.false(failUnsynced.ok);
		if (!failUnsynced.ok && failUnsynced.error.code === 'scoped_save_failed') {
			t.is(failUnsynced.error.reason, 'no_baseline_on_storage');
		}
		t.is(files.size, 0);

		// Materialize once -> establishes storage baseline; subsequent scoped save on browser storage succeeds!
		const materialized = await browserRuntime.materializeSession({ sessionId: 'opfs-session' });
		assert(materialized.ok);
		const editOpfs = await browserRuntime.applyTransaction({
			sessionId: 'opfs-session',
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
					props: { text: 'OPFS Saved A' },
				},
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpB', displayNodeId: 'n1' },
					props: { text: 'OPFS Draft B' },
				},
			],
		});
		assert(editOpfs.ok);

		const savedOpfs = await nodeSaveBackendSessionComponents(browserRuntime, {
			sessionId: 'opfs-session',
			expectedRevision: editOpfs.data.revision,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpA' }],
		});
		assert(savedOpfs.ok);
		t.true(savedOpfs.data.dirty);
		t.regex(String(files.get('/workspace/assets/Main/ComponentA.xml')), /OPFS Saved A/);
		t.regex(String(files.get('/workspace/assets/Main/ComponentB.xml')), /Baseline B/);
	} finally {
		await disposeBackendRuntime(browserRuntime);
	}
});

test('scoped save detects external storage deletion, rolls back prior files on multi-file write failure, and advances saveEpoch for checkpoints', async (t) => {
	// 1. Multi-file write failure rollback & zero session mutation
	const fixture = await createTempMultiDocProject();
	const baseFs = createNodeBackendFileSystem();
	let failSecondWrite = false;
	const wrappedFs: BackendFileSystem = {
		...baseFs,
		async writeFile(filePath: string, content: string): Promise<void> {
			if (failSecondWrite && filePath.endsWith('ComponentB.xml')) {
				throw new Error('Injected disk error on ComponentB.xml');
			}
			await baseFs.writeFile(filePath, content);
		},
	};
	const runtime = new BackendRuntime({ fileSystem: wrappedFs });

	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;
		const cp0 = await createBackendSessionCheckpoint(runtime, { sessionId, label: 'initial-clean' });
		assert(cp0.ok);

		const diskCompAPath = path.join(fixture.rootDir, 'assets', 'Main', 'ComponentA.xml');
		const diskCompBPath = path.join(fixture.rootDir, 'assets', 'Main', 'ComponentB.xml');
		const origA = await fs.readFile(diskCompAPath, 'utf8');
		const origB = await fs.readFile(diskCompBPath, 'utf8');

		const edited = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
					props: { text: 'New A' },
				},
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpB', displayNodeId: 'n1' },
					props: { text: 'New B' },
				},
			],
		});
		assert(edited.ok);

		// Inject failure on 2nd write -> ComponentA.xml must be rolled back to origA, session stays dirty!
		failSecondWrite = true;
		const failedWrite = await saveBackendSessionComponents(runtime, {
			sessionId,
			expectedRevision: edited.data.revision,
			selectors: [
				{ packageId: 'pkg001', componentResourceId: 'cmpA' },
				{ packageId: 'pkg001', componentResourceId: 'cmpB' },
			],
		});
		t.false(failedWrite.ok);
		if (!failedWrite.ok && failedWrite.error.code === 'scoped_save_failed') {
			t.is(failedWrite.error.reason, 'write_error');
			t.deepEqual(failedWrite.error.committedPaths, []);
			t.is(failedWrite.error.failedPaths?.length, 1);
			t.true(failedWrite.error.diskMayBePartiallyUpdated);
		}
		t.is(await fs.readFile(diskCompAPath, 'utf8'), origA);
		t.is(await fs.readFile(diskCompBPath, 'utf8'), origB);

		// Succeed once write error clears, then restore pre-save checkpoint -> MUST mark session dirty because saveEpoch advanced!
		failSecondWrite = false;
		const savedA = await saveBackendSessionComponents(runtime, {
			sessionId,
			expectedRevision: edited.data.revision,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpA' }],
		});
		assert(savedA.ok);

		const restored = await restoreBackendSessionCheckpoint(runtime, {
			sessionId,
			checkpointId: cp0.data.checkpointId,
			expectedRevision: savedA.data.revision,
		});
		assert(restored.ok);
		t.true(restored.data.dirty);

		// External deletion of target XML -> storage_out_of_sync with zero writes
		await fs.unlink(diskCompBPath);
		const editB = await runtime.applyTransaction({
			sessionId,
			expectedRevision: restored.data.revision,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpB', displayNodeId: 'n1' },
					props: { text: 'After External Delete' },
				},
			],
		});
		assert(editB.ok);

		const outOfSync = await saveBackendSessionComponents(runtime, {
			sessionId,
			expectedRevision: editB.data.revision,
			selectors: [{ packageId: 'pkg001', componentResourceId: 'cmpB' }],
		});
		t.false(outOfSync.ok);
		if (!outOfSync.ok && outOfSync.error.code === 'scoped_save_failed') {
			t.is(outOfSync.error.reason, 'storage_out_of_sync');
			t.false(outOfSync.error.diskMayBePartiallyUpdated);
		}
		await t.throwsAsync(() => fs.stat(diskCompBPath), { code: 'ENOENT' });

		// Verify ComponentA still holds 'New A' on disk while ComponentB remains absent
		t.regex(await fs.readFile(diskCompAPath, 'utf8'), /New A/);
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}
});
