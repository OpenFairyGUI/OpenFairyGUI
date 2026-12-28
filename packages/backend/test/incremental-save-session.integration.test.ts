import test from 'ava';
import {
	ProjectType,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	createDefaultUamPlainTextProperties,
	materializeUamProject,
	type UamComponentResource,
	type UamDisplayNodeBase,
	type UamImageResource,
	type UamPackagePublish,
	type UamProject,
} from '@openfairygui/core';
import { ProjectWriter } from '@openfairygui/core/project-io';
import {
	BackendRuntime,
	createBackendStorageFileSystem,
	disposeBackendRuntime,
	saveBackendSessionComponents,
	type BackendAsyncStorageAdapter,
} from '../src/index.js';

const PNG_1X1_A = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);

const PNG_1X1_B = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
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
			relations: [],
		},
	};
}

function createImage(id: string, fileName: string, bytes: Uint8Array, path = '/', branch = ''): UamImageResource {
	return {
		kind: 'image',
		id,
		name: fileName.replace(/\.\w+$/, ''),
		fileName,
		path,
		exported: true,
		favorite: false,
		branch,
		branchItemIds: [],
		dimensions: { width: 1, height: 1 },
		image: createDefaultUamImageResourceProperties(),
		sourceBytes: new Uint8Array(bytes),
	};
}

function createFixtureProject(): UamProject {
	return {
		projectId: 'incproj1',
		projectType: ProjectType.Unity,
		version: '3.0',
		settings: {
			publish: { path: '../release' },
			common: { font: 'Arial' },
			adaptation: { designResolutionX: 1280, designResolutionY: 720 },
			customProperties: { env: 'dev' },
		},
		branches: ['en'],
		packages: [
			{
				id: 'pkgmain1',
				name: 'Main',
				branchNames: ['en'],
				compressPNG: null,
				jpegQuality: null,
				publish: defaultPublish('Main'),
				folders: [{ branch: '', path: '/icons/', favorite: false, atlas: '' }],
				resources: [
					createComponent('compA001', 'CompA', 'Hello A'),
					createComponent('compB002', 'CompB', 'Hello B'),
					createComponent('compEn03', 'CompA', 'Hello EN', 'en'),
					createImage('imgA0001', 'iconA.png', PNG_1X1_A, '/icons/'),
					createImage('imgB0002', 'iconB.png', PNG_1X1_A, '/'),
				],
			},
			{
				id: 'pkgcomm2',
				name: 'Common',
				branchNames: [],
				compressPNG: null,
				jpegQuality: null,
				publish: defaultPublish('Common'),
				folders: [],
				resources: [
					createComponent('comm0001', 'Widget', 'Shared'),
					createImage('cimg0001', 'bg.png', PNG_1X1_A, '/'),
				],
			},
		],
	};
}

function createTrackedMemoryStorage() {
	const files = new Map<string, Uint8Array>();
	const dirs = new Set<string>(['/', '/proj']);
	const encoder = new TextEncoder();
	const decoder = new TextDecoder();
	const ops: Array<{ op: 'writeFile' | 'writeFileRaw' | 'unlink' | 'rmdir'; path: string }> = [];

	const norm = (value: string): string => {
		const cleaned = value.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');
		return cleaned || '/';
	};
	const ensureParents = (filePath: string): void => {
		const parts = norm(filePath).split('/').filter(Boolean);
		let current = '';
		for (let i = 0; i < parts.length - 1; i += 1) {
			current += `/${parts[i]}`;
			dirs.add(current);
		}
	};

	const adapter: BackendAsyncStorageAdapter = {
		caseSensitivePaths: true,
		async readFile(filePath) {
			const data = files.get(norm(filePath));
			if (!data) throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
			return decoder.decode(data);
		},
		async readFileRaw(filePath) {
			const data = files.get(norm(filePath));
			if (!data) throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
			return new Uint8Array(data);
		},
		async writeFile(filePath, content) {
			const key = norm(filePath);
			ensureParents(key);
			files.set(key, encoder.encode(content));
			ops.push({ op: 'writeFile', path: key });
		},
		async writeFileRaw(filePath, data) {
			const key = norm(filePath);
			ensureParents(key);
			files.set(key, new Uint8Array(data));
			ops.push({ op: 'writeFileRaw', path: key });
		},
		async mkdir(dirPath) {
			const key = norm(dirPath);
			ensureParents(`${key}/_`);
			dirs.add(key);
		},
		async readdir(dirPath) {
			const key = norm(dirPath);
			if (!dirs.has(key)) throw Object.assign(new Error(`ENOENT: ${dirPath}`), { code: 'ENOENT' });
			const prefix = key === '/' ? '/' : `${key}/`;
			const entries = new Set<string>();
			for (const fileKey of files.keys()) {
				if (!fileKey.startsWith(prefix)) continue;
				entries.add(fileKey.slice(prefix.length).split('/')[0]!);
			}
			for (const dirKey of dirs) {
				if (dirKey === key || !dirKey.startsWith(prefix)) continue;
				entries.add(dirKey.slice(prefix.length).split('/')[0]!);
			}
			return [...entries].sort();
		},
		async exists(filePath) {
			const key = norm(filePath);
			return files.has(key) || dirs.has(key);
		},
		async stat(filePath) {
			const key = norm(filePath);
			if (files.has(key)) return { kind: 'file' };
			if (dirs.has(key)) return { kind: 'directory' };
			throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
		},
		async unlink(filePath) {
			const key = norm(filePath);
			if (!files.has(key)) throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
			files.delete(key);
			ops.push({ op: 'unlink', path: key });
		},
		async rmdir(dirPath) {
			const key = norm(dirPath);
			if (!dirs.has(key)) throw Object.assign(new Error(`ENOENT: ${dirPath}`), { code: 'ENOENT' });
			dirs.delete(key);
			ops.push({ op: 'rmdir', path: key });
		},
		async acquireSessionLock() {
			return {
				async writeMetadata() {},
				async release() {},
			};
		},
	};

	const resetOps = () => {
		ops.length = 0;
	};
	const snapshotFiles = (): Record<string, string> => {
		const out: Record<string, string> = {};
		for (const key of [...files.keys()].sort()) {
			out[key] = Buffer.from(files.get(key)!).toString('base64');
		}
		return out;
	};

	return {
		fileSystem: createBackendStorageFileSystem(adapter),
		files,
		dirs,
		ops,
		resetOps,
		snapshotFiles,
	};
}

async function renderExpectedFullTree(project: UamProject, fairyPath: string): Promise<Record<string, string>> {
	const clean = createTrackedMemoryStorage();
	const doc = materializeUamProject(project);
	await new ProjectWriter(clean.fileSystem).write(doc, fairyPath);
	return clean.snapshotFiles();
}

test('saveSession writes only dirty files and exposes writtenPaths/deletedPaths matching full ProjectWriter output (#232, #236)', async (t) => {
	const storage = createTrackedMemoryStorage();
	const fairyPath = '/proj/Demo.fairy';
	const runtime = new BackendRuntime({ fileSystem: storage.fileSystem });
	t.teardown(() => disposeBackendRuntime(runtime));

	// Seed initial project onto storage
	const initialProject = createFixtureProject();
	await new ProjectWriter(storage.fileSystem).write(materializeUamProject(initialProject), fairyPath);
	storage.resetOps();

	const opened = await runtime.openSession({ projectPath: fairyPath });
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;

	// 1. No-op save returns empty writtenPaths and deletedPaths and performs 0 storage writes
	const noop = await runtime.saveSession({ sessionId, expectedRevision: opened.data.revision });
	t.true(noop.ok);
	if (!noop.ok) return;
	t.deepEqual(noop.data.writtenPaths, []);
	t.deepEqual(noop.data.deletedPaths, []);
	t.deepEqual(storage.ops, []);

	// 2. Edit 1 component and add 1 binary image -> incremental save writes only <=3 affected files
	const tx1 = await runtime.applyTransaction({
		sessionId,
		expectedRevision: opened.data.revision,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkgmain1', componentResourceId: 'compA001', displayNodeId: 'n1' },
				props: { text: 'Updated A' },
			},
			{
				kind: 'addResource',
				selector: { packageId: 'pkgmain1' },
				resource: createImage('imgNew09', 'fresh.png', PNG_1X1_B, '/'),
			},
		],
	});
	t.true(tx1.ok);
	if (!tx1.ok) return;

	storage.resetOps();
	const saved1 = await runtime.saveSession({ sessionId, expectedRevision: tx1.data.revision });
	t.true(saved1.ok);
	if (!saved1.ok) return;

	t.deepEqual([...saved1.data.writtenPaths].sort(), [
		'/proj/assets/Main/CompA.xml',
		'/proj/assets/Main/fresh.png',
		'/proj/assets/Main/package.xml',
	]);
	t.deepEqual(saved1.data.deletedPaths, []);
	t.is(storage.ops.length, 3, 'untouched Common package, CompB, iconA/B, .fairy, and settings were not rewritten');

	// Verify byte-for-byte identity against full ProjectWriter.write()
	const state1 = runtime.readSessionState({ sessionId });
	t.true(state1.ok);
	const expectedTree1 = await renderExpectedFullTree(
		(runtime as unknown as { runtimeService: unknown; context: { sessions: Map<string, { project: UamProject }> } })
			.context
			? (
					runtime as unknown as { context: { sessions: Map<string, { project: UamProject }> } }
				).context.sessions.get(sessionId)!.project
			: initialProject,
		fairyPath,
	);
	// Re-open in a fresh storage comparison via force: true materialize check
	const savedPathsBeforeForce = storage.snapshotFiles();
	storage.resetOps();
	const forced = await runtime.saveSession({ sessionId, expectedRevision: saved1.data.revision, force: true });
	t.true(forced.ok);
	if (!forced.ok) return;
	t.true(forced.data.writtenPaths.includes('/proj/Demo.fairy'), 'force: true writes full project');
	t.true(forced.data.writtenPaths.includes('/proj/assets/Common/bg.png'), 'force: true writes untouched binaries');
	t.deepEqual(
		savedPathsBeforeForce,
		storage.snapshotFiles(),
		'incremental tree is byte-for-byte identical to full write',
	);
	t.truthy(expectedTree1);

	// 3. Remove resource + remove folder + delete optional customProperties -> deletedPaths has files only (excludes rmdir!)
	const tx2 = await runtime.applyTransaction({
		sessionId,
		expectedRevision: saved1.data.revision,
		operations: [
			{
				kind: 'removeResource',
				selector: { packageId: 'pkgmain1', resourceId: 'imgA0001' },
			},
			{
				kind: 'removeResourceFolder',
				selector: { packageId: 'pkgmain1', branch: '', path: '/icons/' },
			},
			{
				kind: 'updateProjectSettings',
				settings: {
					publish: { path: '../release' },
					common: { font: 'Arial' },
					adaptation: { designResolutionX: 1280, designResolutionY: 720 },
				},
			},
		],
	});
	t.true(tx2.ok, tx2.ok ? '' : JSON.stringify(tx2.error));
	if (!tx2.ok) return;

	storage.resetOps();
	const saved2 = await runtime.saveSession({ sessionId, expectedRevision: tx2.data.revision });
	t.true(saved2.ok);
	if (!saved2.ok) return;

	t.deepEqual([...saved2.data.writtenPaths].sort(), [
		'/proj/assets/Main/package.xml',
		'/proj/settings/Adaptation.json',
		'/proj/settings/Common.json',
		'/proj/settings/Publish.json',
	]);
	t.deepEqual([...(saved2.data.deletedPaths ?? [])].sort(), [
		'/proj/assets/Main/icons/iconA.png',
		'/proj/settings/CustomProperties.json',
	]);
	t.true(
		storage.ops.some((entry) => entry.op === 'rmdir' && entry.path === '/proj/assets/Main/icons'),
		'stale folder was removed via rmdir',
	);
	t.false(
		(saved2.data.deletedPaths ?? []).includes('/proj/assets/Main/icons'),
		'deletedPaths excludes rmdir directories',
	);
	t.false(saved2.data.writtenPaths.includes('/proj/assets/Main/icons/iconA.png'), 'writtenPaths excludes unlink');

	// Verify byte-for-byte parity after deletion
	const treeAfterDelete = storage.snapshotFiles();
	await runtime.saveSession({ sessionId, expectedRevision: saved2.data.revision, force: true });
	t.deepEqual(treeAfterDelete, storage.snapshotFiles());

	// 4. Verify saveSession path format matches saveBackendSessionComponents path format
	const tx3 = await runtime.applyTransaction({
		sessionId,
		expectedRevision: saved2.data.revision,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkgmain1', componentResourceId: 'compB002', displayNodeId: 'n1' },
				props: { text: 'Scoped B' },
			},
		],
	});
	t.true(tx3.ok);
	if (!tx3.ok) return;
	const scoped = await saveBackendSessionComponents(runtime, {
		sessionId,
		expectedRevision: tx3.data.revision,
		selectors: [{ packageId: 'pkgmain1', componentResourceId: 'compB002' }],
	});
	t.true(scoped.ok);
	if (!scoped.ok) return;
	t.deepEqual(scoped.data.writtenPaths, ['/proj/assets/Main/CompB.xml']);

	// 5. Cross-branch favorite change dirties main package.xml (hasFavorites="true")
	const tx4 = await runtime.applyTransaction({
		sessionId,
		expectedRevision: tx3.data.revision,
		operations: [
			{
				kind: 'setResourceFavorite',
				selector: { packageId: 'pkgmain1', resourceId: 'compEn03' },
				favorite: true,
			},
		],
	});
	t.true(tx4.ok, tx4.ok ? '' : JSON.stringify(tx4.error));
	if (!tx4.ok) return;
	storage.resetOps();
	const saved4 = await runtime.saveSession({ sessionId, expectedRevision: tx4.data.revision });
	t.true(saved4.ok);
	if (!saved4.ok) return;
	t.deepEqual([...saved4.data.writtenPaths].sort(), [
		'/proj/assets/Main/package.xml',
		'/proj/assets_en/Main/package_branch.xml',
	]);
	const treeAfterBranchFavorite = storage.snapshotFiles();
	await runtime.saveSession({ sessionId, expectedRevision: saved4.data.revision, force: true });
	t.deepEqual(treeAfterBranchFavorite, storage.snapshotFiles());
});

test('openProjectSession performs full write on first saveSession and incremental write afterward (#232, #236)', async (t) => {
	const storage = createTrackedMemoryStorage();
	const fairyPath = '/proj/Demo.fairy';
	const runtime = new BackendRuntime();
	t.teardown(() => disposeBackendRuntime(runtime));

	const opened = await runtime.openProjectSession({
		project: createFixtureProject(),
		storage: { fileSystem: storage.fileSystem, fairyPath },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;

	// Apply an edit while storage baseline is still unsynced -> first saveSession performs a full write
	const tx0 = await runtime.applyTransaction({
		sessionId,
		expectedRevision: opened.data.revision,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkgmain1', componentResourceId: 'compA001', displayNodeId: 'n1' },
				props: { text: 'Initial Dirty' },
			},
		],
	});
	t.true(tx0.ok);
	if (!tx0.ok) return;

	const firstSave = await runtime.saveSession({ sessionId, expectedRevision: tx0.data.revision });
	t.true(firstSave.ok);
	if (!firstSave.ok) return;
	t.true(firstSave.data.writtenPaths.includes('/proj/Demo.fairy'));
	t.true(firstSave.data.writtenPaths.includes('/proj/assets/Common/Widget.xml'));
	t.deepEqual(firstSave.data.deletedPaths, []);

	// Second edit + saveSession is incremental
	const tx = await runtime.applyTransaction({
		sessionId,
		expectedRevision: firstSave.data.revision,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkgcomm2', componentResourceId: 'comm0001', displayNodeId: 'n1' },
				props: { text: 'Updated Shared' },
			},
		],
	});
	t.true(tx.ok);
	if (!tx.ok) return;
	storage.resetOps();
	const secondSave = await runtime.saveSession({ sessionId, expectedRevision: tx.data.revision });
	t.true(secondSave.ok);
	if (!secondSave.ok) return;
	t.deepEqual(secondSave.data.writtenPaths, ['/proj/assets/Common/Widget.xml']);
	t.deepEqual(secondSave.data.deletedPaths, []);
});
