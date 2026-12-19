import { ProjectReader } from '@openfairygui/core/project-io';
import {
	liftDocumentToUamProject,
	normalizeUamProject,
	type UamComponentRefNode,
	type UamGraphProperties,
	type UamGroupProperties,
	type UamListNode,
} from '@openfairygui/core/uam';
import test from 'ava';
import { type BackendAsyncStorageAdapter, BackendRuntime, createBackendStorageFileSystem } from '../src/index.js';
import { assertProjectPathContained } from '../src/path-policy.js';
import {
	backendFailure,
	FailingMemoryBrowserStorage,
	FakeWebLockManager,
	installWebLockManager,
	MemoryBrowserStorage,
	PausingMemoryBrowserStorage,
} from './browser-session-test-helpers.js';
import { createBackendFixtureProject } from './helpers.js';

test('browser storage preserves distinct case-sensitive paths and rejects a case-variant allowed root', async (t) => {
	const fileSystem = createBackendStorageFileSystem(new MemoryBrowserStorage());
	t.true(fileSystem.caseSensitivePaths);
	await t.throwsAsync(assertProjectPathContained(fileSystem, '/Workspace', '/workspace/Project.fairy'), {
		code: 'EACCES',
	});
	const runtime = new BackendRuntime({ fileSystem });
	t.is(runtime.getCapabilities().data.runtime.pathPolicy.canonicalization, 'realpath+normalized');
	for (const root of ['/Workspace', '/workspace']) {
		t.true(
			runtime.openProjectSession({
				project: createBackendFixtureProject(),
				storage: { fileSystem, fairyPath: `${root}/Project.fairy` },
			}).ok,
		);
	}
	const insensitive = createBackendStorageFileSystem(
		Object.assign(new MemoryBrowserStorage(), { caseSensitivePaths: false }),
	);
	await t.notThrowsAsync(assertProjectPathContained(insensitive, '/Workspace', '/workspace/Project.fairy'));
	const other = new BackendRuntime({ fileSystem: insensitive });
	const open = (root: string) =>
		other.openProjectSession({
			project: createBackendFixtureProject(),
			storage: { fileSystem: insensitive, fairyPath: `${root}/Project.fairy` },
		});
	t.true(open('/Workspace').ok);
	const duplicate = open('/workspace');
	t.false(duplicate.ok);
	if (!duplicate.ok) t.is(duplicate.error.code, 'lock_conflict');
});

test('root backend entry opens pure UAM project sessions without a filesystem adapter', async (t) => {
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project: createBackendFixtureProject(),
		canonicalProjectPath: 'memory://browser-project',
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	t.false(opened.data.lockHeld);
	t.is(opened.data.canonicalProjectPath, 'memory://browser-project');
	t.false('capabilities' in opened.data);
	t.true(runtime.getCapabilities().data.manifest.browserSafe);

	const applied = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
				props: { text: 'Browser session' },
			},
		],
	});
	t.true(applied.ok);
	if (!applied.ok) return;
	t.is(applied.data.revision, 1);
	t.true(applied.data.dirty);

	const saved = await runtime.saveSession({ sessionId: opened.data.sessionId });
	t.false(saved.ok);
	if (saved.ok) return;
	const saveFailure = saved as Extract<typeof saved, { ok: false }>;
	t.is(saveFailure.error.code, 'capability_unavailable');
	if (saveFailure.error.code === 'capability_unavailable') {
		t.is(saveFailure.error.capability, 'fileSystem');
	}
	t.deepEqual(
		saveFailure.meta.diagnostics.map(({ owner, docsUri, remediation, ...diagnostic }) => diagnostic),
		[
			{
				code: 'capability_unavailable',
				message: 'saveSession requires an injected BackendFileSystem adapter.',
				severity: 'error',
			},
		],
	);
});

test('pure UAM sessions do not inherit runtime storage and can bind explicit host storage later', async (t) => {
	const ambientCalls: string[] = [];
	const ambientFileSystem = new Proxy(createBackendStorageFileSystem(new MemoryBrowserStorage()), {
		get(target, key, receiver) {
			const value = Reflect.get(target, key, receiver);
			return typeof value === 'function'
				? () => {
						ambientCalls.push(String(key));
						throw new Error('A pure UAM session must not access the runtime filesystem.');
					}
				: value;
		},
	});
	const runtime = new BackendRuntime({ fileSystem: ambientFileSystem });
	const opened = runtime.openProjectSession({
		project: createBackendFixtureProject(),
		canonicalProjectPath: 'memory://browser-project',
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;
	const transaction = {
		sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'setDisplayNodeProps' as const,
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
				props: { text: 'Host-owned storage required' },
			},
		],
	};
	t.true(runtime.getProjectOutline({ sessionId }).ok);
	t.true(runtime.queryEntity({ sessionId, target: { kind: 'project' } }).ok);
	t.true(runtime.validateSession({ sessionId }).ok);
	const preview = await runtime.preflightTransaction(transaction);
	t.true(preview.ok);
	if (preview.ok) {
		t.false(preview.data.persistence.fileSystemAvailable);
		t.is(preview.data.persistence.nextAction, 'host-action');
	}
	t.true((await runtime.applyTransaction(transaction)).ok);
	for (const result of [
		await runtime.saveSession({ sessionId, expectedRevision: 1 }),
		await runtime.saveSession({ sessionId, expectedRevision: 1, force: true }),
		await runtime.materializeSession({ sessionId, expectedRevision: 1 }),
	]) {
		t.false(result.ok);
		if (!result.ok) t.is(result.error.code, 'capability_unavailable');
	}
	const unchanged = runtime.getSession({ sessionId });
	t.true(unchanged.ok);
	if (unchanged.ok) {
		t.is(unchanged.data.revision, 1);
		t.is(unchanged.data.lastSavedRevision, 0);
		t.true(unchanged.data.dirty);
	}
	t.deepEqual(ambientCalls, []);
	const storage = new MemoryBrowserStorage();
	const materialized = await runtime.materializeSession({
		sessionId,
		expectedRevision: 1,
		storage: { fileSystem: createBackendStorageFileSystem(storage), fairyPath: 'Project.fairy' },
	});
	t.true(materialized.ok);
	t.true(storage.hasFile('Project.fairy'));
	t.true(
		(
			await runtime.applyTransaction({
				...transaction,
				expectedRevision: 1,
				operations: [
					{
						...transaction.operations[0],
						props: { text: 'Saved through bound storage' },
					},
				],
			})
		).ok,
	);
	t.true((await runtime.saveSession({ sessionId, expectedRevision: 2 })).ok);
	t.deepEqual(ambientCalls, []);
	await runtime.closeSession({ sessionId });
});

test('pure UAM sessions retain explicit per-call filesystem materialize and save', async (t) => {
	const runtime = new BackendRuntime();
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const opened = runtime.openProjectSession({
		project: createBackendFixtureProject(),
		canonicalProjectPath: 'Project.fairy',
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;
	t.true((await runtime.materializeSession({ sessionId, expectedRevision: 0, fileSystem })).ok);
	t.true(storage.hasFile('Project.fairy'));
	t.true(
		(
			await runtime.applyTransaction({
				sessionId,
				expectedRevision: 0,
				operations: [
					{
						kind: 'setDisplayNodeProps',
						selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
						props: { text: 'Explicit host save' },
					},
				],
			})
		).ok,
	);
	t.true((await runtime.saveSession({ sessionId, expectedRevision: 1, fileSystem })).ok);
	t.true((await runtime.saveSession({ sessionId, expectedRevision: 1 })).ok);
	await runtime.closeSession({ sessionId });
});

test('file-backed openSession declares the missing filesystem capability instead of loading Node', async (t) => {
	const runtime = new BackendRuntime();
	const opened = await runtime.openSession({ projectPath: './Project' });
	t.false(opened.ok);
	if (opened.ok) return;
	const openFailure = opened as Extract<typeof opened, { ok: false }>;
	t.is(openFailure.error.code, 'capability_unavailable');
	if (openFailure.error.code === 'capability_unavailable') {
		t.is(openFailure.error.requiredAdapter, 'BackendFileSystem');
	}
	t.is(openFailure.meta.stage, 'runtime');
	t.is(openFailure.meta.diagnostics[0]?.code, 'capability_unavailable');
});

test('browser storage adapters require file and folder cleanup primitives', (t) => {
	const storage = new MemoryBrowserStorage();
	Object.defineProperty(storage, 'unlink', { value: undefined });

	const error = t.throws(() => createBackendStorageFileSystem(storage as unknown as BackendAsyncStorageAdapter));
	t.is(error?.message, 'Storage adapter must provide unlink() for project resource lifecycle writes.');

	const noRmdir = new MemoryBrowserStorage();
	Object.defineProperty(noRmdir, 'rmdir', { value: undefined });
	const rmdirError = t.throws(() => createBackendStorageFileSystem(noRmdir as unknown as BackendAsyncStorageAdapter));
	t.is(rmdirError?.message, 'Storage adapter must provide rmdir() for project resource folder lifecycle writes.');
});

test.serial('browser Web Locks reject live peers and recover after abrupt owner termination', async (t) => {
	const lockManager = new FakeWebLockManager();
	const restoreNavigator = installWebLockManager(lockManager);
	const storage = new MemoryBrowserStorage();
	Object.defineProperty(storage, 'acquireSessionLock', { value: undefined });
	const fileSystem = createBackendStorageFileSystem(storage);
	const fairyPath = 'Project.fairy';
	const bootstrapRuntime = new BackendRuntime();
	const bootstrap = bootstrapRuntime.openProjectSession({
		project: createBackendFixtureProject(),
		storage: { fileSystem, fairyPath },
	});
	t.true(bootstrap.ok);
	if (!bootstrap.ok) {
		restoreNavigator();
		return;
	}
	const materialized = await bootstrapRuntime.materializeSession({
		sessionId: bootstrap.data.sessionId,
		expectedRevision: bootstrap.data.revision,
		mode: 'fullProject',
		reason: 'workspace_bootstrap',
	});
	await bootstrapRuntime.closeSession({ sessionId: bootstrap.data.sessionId });
	t.true(materialized.ok);
	if (!materialized.ok) {
		restoreNavigator();
		return;
	}

	const firstRuntime = new BackendRuntime({ fileSystem: createBackendStorageFileSystem(storage) });
	const first = await firstRuntime.openSession({ projectPath: '.' });
	t.true(first.ok);
	if (!first.ok) {
		restoreNavigator();
		return;
	}
	try {
		t.is(first.data.uamFidelity, 'full');
		t.true(first.data.lockHeld);
		t.false(storage.hasFile('.openfairygui.backend.lock'));

		const peerRuntime = new BackendRuntime({ fileSystem: createBackendStorageFileSystem(storage) });
		const peer = await peerRuntime.openSession({ projectPath: '.' });
		t.false(peer.ok);
		if (!peer.ok) {
			const failure = backendFailure(peer);
			t.is(failure.error.code, 'lock_conflict');
			if (failure.error.code === 'lock_conflict') t.is(failure.error.kind, 'advisory_lock_conflict');
		}

		lockManager.abandonAll();
		const recoveredRuntime = new BackendRuntime({ fileSystem: createBackendStorageFileSystem(storage) });
		const recovered = await recoveredRuntime.openSession({ projectPath: '.' });
		t.true(recovered.ok);
		if (recovered.ok) {
			t.is(recovered.data.uamFidelity, 'full');
			t.true(recovered.data.lockHeld);
			t.false(storage.hasFile('.openfairygui.backend.lock'));
			await recoveredRuntime.closeSession({ sessionId: recovered.data.sessionId });
		}
	} finally {
		await firstRuntime.closeSession({ sessionId: first.data.sessionId });
		restoreNavigator();
	}
});

test('browser-safe project session saves through injected async storage', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const project = createBackendFixtureProject();
	const sourceComponent = project.packages[0]?.resources.find((resource) => resource.id === 'cmp001');
	if (sourceComponent?.kind !== 'component') {
		t.fail('expected backend fixture component');
		return;
	}
	sourceComponent.component.displayList.push({
		kind: 'graph',
		id: 'graph1',
		name: 'graph',
		position: { x: 0, y: 0 },
		size: { width: 40, height: 30 },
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
		group: '',
		graphType: 1,
		lineSize: 1,
		lineColor: '#000000',
		fillColor: '#FFFFFF',
		cornerRadius: null,
		points: null,
		sides: 0,
		startAngle: 0,
		distances: null,
	});
	sourceComponent.component.displayList.push({
		kind: 'group',
		id: 'group1',
		name: 'group',
		position: { x: 0, y: 0 },
		size: { width: 40, height: 30 },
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
		group: '',
		layout: 0,
		lineGap: 0,
		columnGap: 0,
		advanced: false,
		excludeInvisibles: false,
		autoSizeDisabled: false,
		mainGridIndex: -1,
	});
	const graphProperties: UamGraphProperties = {
		graphType: 3,
		lineSize: 2,
		lineColor: '#112233',
		fillColor: '#445566',
		cornerRadius: null,
		points: [0, 0, 40, 0, 20, 30],
		sides: 0,
		startAngle: 0,
		distances: null,
	};
	const groupProperties: UamGroupProperties = {
		layout: 1,
		lineGap: 4,
		columnGap: 6,
		advanced: true,
		excludeInvisibles: true,
		autoSizeDisabled: false,
		mainGridIndex: 0,
	};
	const opened = runtime.openProjectSession({
		project,
		storage: {
			fileSystem,
			fairyPath: 'Project.fairy',
		},
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	t.false(opened.data.lockHeld);
	t.is(opened.data.canonicalProjectPath, '.');
	const storageBeforeUnchanged = storage.snapshot();
	const unchanged = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
				props: { text: 'Title' },
			},
		],
	});
	t.false(unchanged.ok);
	if (unchanged.ok) return;
	t.is(unchanged.meta.diagnostics[0]?.code, 'display_node_props_unchanged');
	const unchangedSession = runtime.getSession({ sessionId: opened.data.sessionId });
	t.true(unchangedSession.ok);
	if (!unchangedSession.ok) return;
	t.is(unchangedSession.data.revision, 0);
	t.false(unchangedSession.data.dirty);
	t.deepEqual(storage.snapshot(), storageBeforeUnchanged);

	const applied = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
				props: {
					text: 'Stored in browser storage',
					locked: true,
					aspect: true,
					minSize: { width: 10, height: 8 },
					maxSize: { width: 140, height: 32 },
					scale: { x: 1.25, y: 0.75 },
					skew: { x: 2, y: 3 },
					touchable: false,
					grayed: true,
					alpha: 0.65,
					rotation: 15,
					tooltips: 'browser tip',
					blendMode: 'add',
					filter: 'color',
					filterData: '1,0.5,0.25,1',
				},
			},
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'graph1' },
				props: { graphProperties },
			},
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'group1' },
				props: { groupProperties },
			},
		],
	});
	t.true(applied.ok);
	if (!applied.ok) return;

	const saved = await runtime.saveSession({ sessionId: opened.data.sessionId });
	t.true(saved.ok);
	if (!saved.ok) return;
	t.false(saved.data.dirty);
	t.is(saved.data.lastSavedRevision, 1);
	t.true(storage.hasFile('Project.fairy'));

	const reloaded = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Project.fairy')),
	);
	const pkg = reloaded.packages.find((candidate) => candidate.id === 'pkg001');
	const component = pkg?.resources.find((resource) => resource.id === 'cmp001');
	t.is(component?.kind, 'component');
	if (component?.kind !== 'component') return;
	const title = component.component.displayList.find((node) => node.id === 'n1');
	t.is(title?.kind, 'text');
	if (title?.kind === 'text') {
		t.is(title.text, 'Stored in browser storage');
		t.false(title.touchable);
		t.true(title.grayed);
		t.is(title.alpha, 0.65);
		t.is(title.rotation, 15);
		t.true(title.locked);
		t.true(title.aspect);
		t.deepEqual(title.minSize, { width: 10, height: 8 });
		t.deepEqual(title.maxSize, { width: 140, height: 32 });
		t.deepEqual(title.scale, { x: 1.25, y: 0.75 });
		t.deepEqual(title.skew, { x: 2, y: 3 });
		t.is(title.tooltips, 'browser tip');
		t.is(title.blendMode, 'add');
		t.is(title.filter, 'color');
		t.is(title.filterData, '1,0.5,0.25,1');
	}
	const graph = component.component.displayList.find((node) => node.id === 'graph1');
	t.is(graph?.kind, 'graph');
	if (graph?.kind === 'graph') {
		for (const [key, value] of Object.entries(graphProperties)) {
			t.deepEqual((graph as unknown as Record<string, unknown>)[key], value);
		}
	}
	const group = component.component.displayList.find((node) => node.id === 'group1');
	t.is(group?.kind, 'group');
	if (group?.kind === 'group') {
		for (const [key, value] of Object.entries(groupProperties)) {
			t.deepEqual((group as unknown as Record<string, unknown>)[key], value);
		}
	}
});

test('browser-safe save failure keeps the prior resource source file intact', async (t) => {
	const project = createBackendFixtureProject();
	const image = project.packages[0]?.resources.find((resource) => resource.id === 'img001');
	if (image?.kind !== 'image') {
		t.fail('expected fixture image');
		return;
	}
	image.sourceBytes = new Uint8Array([9, 8, 7]);
	image.sourcePath = '/images/background.png';

	const storage = new FailingMemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime({ fileSystem });
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'FailureProject/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;
	try {
		const initialSave = await runtime.saveSession({ sessionId, force: true });
		t.true(initialSave.ok);
		if (!initialSave.ok) return;
		const oldSourcePath = 'FailureProject/assets/Main/images/background.png';
		t.true(storage.hasFile(oldSourcePath));

		const applied = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'renameResource',
					selector: { packageId: 'pkg001', resourceId: 'img001' },
					newName: 'will-fail.png',
				},
				{
					kind: 'moveResource',
					selector: { packageId: 'pkg001', resourceId: 'img001' },
					toPath: '/moved',
				},
			],
		});
		t.true(applied.ok);
		if (!applied.ok) return;
		storage.failRawWritesAt('FailureProject/assets/Main/moved/will-fail.png');
		const failedSave = await runtime.saveSession({ sessionId, expectedRevision: applied.data.revision });
		t.false(failedSave.ok);
		t.true(storage.hasFile(oldSourcePath));
		t.deepEqual([...(await storage.readFileRaw(oldSourcePath))], [9, 8, 7]);
	} finally {
		await runtime.closeSession({ sessionId });
	}
});

test('bound browser storage is not replaced by a saveSession filesystem override', async (t) => {
	const project = createBackendFixtureProject();
	const image = project.packages[0]?.resources.find((resource) => resource.id === 'img001');
	if (image?.kind !== 'image') {
		t.fail('expected fixture image');
		return;
	}
	image.sourceBytes = new Uint8Array([9, 8, 7]);
	const sourceStorage = new MemoryBrowserStorage();
	const overrideStorage = new MemoryBrowserStorage();
	const sourceFileSystem = createBackendStorageFileSystem(sourceStorage);
	const overrideFileSystem = createBackendStorageFileSystem(overrideStorage);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem: sourceFileSystem, fairyPath: 'Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;
	try {
		t.true((await runtime.saveSession({ sessionId, force: true })).ok);
		const oldPath = 'assets/Main/images/background.png';
		await overrideStorage.writeFileRaw(oldPath, new Uint8Array([1, 2, 3]));

		const applied = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'moveResource',
					selector: { packageId: 'pkg001', resourceId: 'img001' },
					toPath: '/moved',
				},
			],
		});
		t.true(applied.ok);
		if (!applied.ok) return;
		const saved = await runtime.saveSession({
			sessionId,
			expectedRevision: applied.data.revision,
			fileSystem: overrideFileSystem,
		});
		t.true(saved.ok);
		t.false(sourceStorage.hasFile(oldPath));
		t.true(sourceStorage.hasFile('assets/Main/moved/background.png'));
		t.deepEqual([...(await overrideStorage.readFileRaw(oldPath))], [1, 2, 3]);
	} finally {
		await runtime.closeSession({ sessionId });
	}
});

test('browser storage openSession preserves full UAM fidelity and saves verified projects', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const fairyPath = 'VerifiedProject/Project.fairy';
	const bootstrapRuntime = new BackendRuntime();
	const bootstrap = bootstrapRuntime.openProjectSession({
		project: createBackendFixtureProject(),
		storage: { fileSystem, fairyPath },
	});
	t.true(bootstrap.ok);
	if (!bootstrap.ok) return;
	const bootstrapped = await bootstrapRuntime.materializeSession({
		sessionId: bootstrap.data.sessionId,
		expectedRevision: bootstrap.data.revision,
		mode: 'fullProject',
		reason: 'workspace_bootstrap',
	});
	t.true(bootstrapped.ok);
	await bootstrapRuntime.closeSession({ sessionId: bootstrap.data.sessionId });
	if (!bootstrapped.ok) return;

	const runtime = new BackendRuntime({ fileSystem });
	const opened = await runtime.openSession({ projectPath: 'VerifiedProject' });
	t.true(opened.ok);
	if (!opened.ok) return;
	t.is(opened.data.uamFidelity, 'full');
	try {
		const applied = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: opened.data.revision,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'Verified browser save' },
				},
			],
		});
		t.true(applied.ok);
		if (!applied.ok) return;
		const saved = await runtime.saveSession({
			sessionId: opened.data.sessionId,
			expectedRevision: applied.data.revision,
		});
		t.true(saved.ok);
		if (!saved.ok) return;
		const reloaded = normalizeUamProject(
			liftDocumentToUamProject(await new ProjectReader(fileSystem).read(fairyPath)),
		);
		const component = reloaded.packages[0]?.resources.find((resource) => resource.id === 'cmp001');
		const node =
			component?.kind === 'component'
				? component.component.displayList.find((candidate) => candidate.id === 'n1')
				: null;
		t.is(node?.kind === 'text' ? node.text : null, 'Verified browser save');
	} finally {
		await runtime.closeSession({ sessionId: opened.data.sessionId });
	}
});

test('materializeSession writes a clean browser-safe session without advancing edit revision', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project: createBackendFixtureProject(),
		storage: {
			fileSystem,
			fairyPath: 'Workspace/Project.fairy',
		},
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	t.false(opened.data.dirty);
	t.is(opened.data.revision, 0);
	t.is(opened.data.lastSavedRevision, 0);

	const materialized = await runtime.materializeSession({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		mode: 'fullProject',
		reason: 'workspace_bootstrap',
	});
	t.true(materialized.ok);
	if (!materialized.ok) return;
	t.is(materialized.data.revision, 0);
	t.is(materialized.data.materializeRevision, 0);
	t.is(materialized.data.saveRevision, 0);
	t.is(materialized.data.lastSavedRevision, 0);
	t.false(materialized.data.dirty);
	t.is(materialized.data.reason, 'workspace_bootstrap');
	t.deepEqual(materialized.data.skippedPaths, []);
	t.true(materialized.data.writtenPaths.some((filePath) => filePath.endsWith('Project.fairy')));
	t.true(storage.hasFile('Workspace/Project.fairy'));
	t.deepEqual(materialized.meta.diagnostics, []);

	const reloaded = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Workspace/Project.fairy')),
	);
	t.deepEqual(
		reloaded.packages.map((pkg) => pkg.id),
		['pkg001'],
	);
});

test('materializeSession can bind storage to an existing memory session for workspace bootstrap', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project: createBackendFixtureProject(),
		canonicalProjectPath: 'memory://bootstrap',
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	t.is(opened.data.canonicalProjectPath, 'memory://bootstrap');

	const materialized = await runtime.materializeSession({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		storage: {
			fileSystem,
			fairyPath: 'Bootstrap/Project.fairy',
		},
		mode: 'fullProject',
		reason: 'workspace_bootstrap',
	});
	t.true(materialized.ok);
	if (!materialized.ok) return;
	t.is(materialized.data.canonicalProjectPath, 'Bootstrap');
	t.false(materialized.data.dirty);
	t.true(storage.hasFile('Bootstrap/Project.fairy'));

	const session = runtime.getSession({ sessionId: opened.data.sessionId });
	t.true(session.ok);
	if (session.ok) t.is(session.data.canonicalProjectPath, 'Bootstrap');
});

test('materializeSession rejects rebinding storage already owned by another session', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const first = runtime.openProjectSession({
		project: createBackendFixtureProject(),
		storage: {
			fileSystem,
			fairyPath: 'Project.fairy',
		},
	});
	const second = runtime.openProjectSession({
		project: createBackendFixtureProject(),
		canonicalProjectPath: 'memory://second',
	});
	t.true(first.ok);
	t.true(second.ok);
	if (!first.ok || !second.ok) return;

	const materialized = await runtime.materializeSession({
		sessionId: second.data.sessionId,
		expectedRevision: 0,
		storage: {
			fileSystem,
			fairyPath: 'Project.fairy',
		},
		mode: 'fullProject',
		reason: 'workspace_bootstrap',
	});
	t.false(materialized.ok);
	if (materialized.ok) return;
	const materializeFailure = materialized as Extract<typeof materialized, { ok: false }>;
	t.is(materializeFailure.error.code, 'lock_conflict');
	if (materializeFailure.error.code === 'lock_conflict') {
		t.is(materializeFailure.error.holderSessionId, first.data.sessionId);
	}
});

test('saveSession force materializes a clean browser-safe session', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project: createBackendFixtureProject(),
		storage: {
			fileSystem,
			fairyPath: 'Project.fairy',
		},
	});
	t.true(opened.ok);
	if (!opened.ok) return;

	const saved = await runtime.saveSession({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		force: true,
		mode: 'materializeCleanSession',
	});
	t.true(saved.ok);
	if (!saved.ok) return;
	t.false(saved.data.dirty);
	t.is(saved.data.revision, 0);
	t.true('writtenPaths' in saved.data);
	if ('writtenPaths' in saved.data) {
		t.true(saved.data.writtenPaths.some((filePath) => filePath.endsWith('Project.fairy')));
	}
	t.true(storage.hasFile('Project.fairy'));
});

test('browser-safe clean save preserves property overrides and autoClearItems', async (t) => {
	const project = createBackendFixtureProject();
	const resource = project.packages[0]?.resources.find((candidate) => candidate.id === 'cmp001');
	if (resource?.kind !== 'component') {
		t.fail('expected component fixture');
		return;
	}
	resource.component.properties.extensionType = 'ComboBox';
	resource.component.properties.autoClearItems = true;
	const image = resource.component.displayList[0];
	if (image?.kind !== 'image') {
		t.fail('expected image fixture');
		return;
	}
	const { resource: _imageResource, ...base } = structuredClone(image);
	const list: UamListNode = {
		...base,
		kind: 'list',
		id: 'list-overrides',
		name: 'list-overrides',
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
		autoClearItems: true,
		listItems: [
			{
				title: 'First',
				icon: null,
				url: null,
				name: null,
				selectedTitle: null,
				selectedIcon: null,
				level: 0,
				isFolder: null,
				controllers: null,
				propertyOverrides: [
					{ target: 'title', propertyId: 0, value: '  First override  ' },
					{ target: 'space', propertyId: 1, value: ' ' },
					{ target: 'empty', propertyId: 2, value: '' },
				],
			},
		],
		pageController: '',
		controllerOverrides: '',
		selectionController: '',
	};
	const instance: UamComponentRefNode = {
		...base,
		kind: 'component',
		id: 'component-overrides',
		name: 'component-overrides',
		resource: { resourceId: 'cmp001' },
		propertyOverrides: [
			{ target: 'title', propertyId: 0, value: ' Instance override ' },
			{ target: 'space', propertyId: 1, value: ' ' },
			{ target: 'empty', propertyId: 2, value: '' },
		],
		instanceProperties: {
			extensionType: 'ComboBox',
			title: '',
			icon: '',
			titleColor: '',
			popupDirection: 0,
			sound: '',
			soundVolumeScale: 1,
			visibleItemCount: 0,
			selectionController: '',
			autoClearItems: true,
			items: [],
		},
	};
	resource.component.displayList.push(list, instance);

	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: { fileSystem, fairyPath: 'Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const saved = await runtime.saveSession({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		force: true,
		mode: 'materializeCleanSession',
	});
	t.true(saved.ok);
	if (!saved.ok) return;
	const savedXml = await storage.readFile('assets/Main/MainView.xml');
	t.regex(savedXml, /<component\b[^>]*id="component-overrides"[^>]*>[\s\S]*?<property\b[^>]*target="title"/);

	const reloaded = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Project.fairy')),
	);
	const reloadedResource = reloaded.packages[0]?.resources.find((candidate) => candidate.id === 'cmp001');
	if (reloadedResource?.kind !== 'component') {
		t.fail('expected reloaded component');
		return;
	}
	const reloadedList = reloadedResource.component.displayList.find((node) => node.id === list.id);
	const reloadedInstance = reloadedResource.component.displayList.find((node) => node.id === instance.id);
	t.true(reloadedResource.component.properties.autoClearItems);
	t.deepEqual(
		reloadedList?.kind === 'list' ? reloadedList.listItems[0]?.propertyOverrides : null,
		list.listItems[0]?.propertyOverrides,
	);
	t.true(reloadedList?.kind === 'list' && reloadedList.autoClearItems);
	t.deepEqual(
		reloadedInstance?.kind === 'component' ? reloadedInstance.propertyOverrides : null,
		instance.propertyOverrides,
	);
	t.true(
		reloadedInstance?.kind === 'component' &&
			reloadedInstance.instanceProperties?.extensionType === 'ComboBox' &&
			reloadedInstance.instanceProperties.autoClearItems,
	);
});

test('case-sensitive storage removes the old source after a case-only rename', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	t.true(
		runtime.openProjectSession({
			sessionId: 'case',
			project: createBackendFixtureProject(),
			storage: { fileSystem, fairyPath: 'Case/Project.fairy' },
		}).ok,
	);
	t.true((await runtime.materializeSession({ sessionId: 'case' })).ok);
	t.true(
		(
			await runtime.applyTransaction({
				sessionId: 'case',
				expectedRevision: 0,
				operations: [
					{
						kind: 'renameResource',
						selector: { packageId: 'pkg001', resourceId: 'cmp001' },
						newName: 'mainview',
					},
				],
			})
		).ok,
	);
	t.true((await runtime.saveSession({ sessionId: 'case', expectedRevision: 1 })).ok);
	t.true(storage.hasFile('Case/assets/Main/mainview.xml'));
	t.false(storage.hasFile('Case/assets/Main/MainView.xml'));
});

test('queued materialization captures its caller-owned target and revision', async (t) => {
	const storage = new PausingMemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	t.true(runtime.openProjectSession({ sessionId: 'capture', project: createBackendFixtureProject() }).ok);
	const first = runtime.materializeSession({
		sessionId: 'capture',
		storage: { fileSystem, fairyPath: 'first/Project.fairy' },
	});
	await storage.writeStarted;
	const input = {
		sessionId: 'capture',
		expectedRevision: 0,
		storage: { fileSystem, fairyPath: 'intended/Project.fairy' },
	};
	const queued = runtime.materializeSession(input);
	input.sessionId = 'changed';
	input.expectedRevision = 99;
	input.storage.fairyPath = 'changed/Project.fairy';
	storage.continueWrite();
	t.true((await first).ok);
	t.true((await queued).ok);
	t.true(storage.hasFile('intended/Project.fairy'));
	t.false(storage.hasFile('changed/Project.fairy'));
});

test('materializeSession reserves its target before another session can write', async (t) => {
	const storage = new PausingMemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	for (const sessionId of ['first', 'second']) {
		t.true(runtime.openProjectSession({ sessionId, project: createBackendFixtureProject() }).ok);
	}
	const target = { fileSystem, fairyPath: 'Project.fairy' };
	const first = runtime.materializeSession({ sessionId: 'first', storage: target });
	await storage.writeStarted;
	try {
		const attempts = storage.writeAttempts;
		const second = await runtime.materializeSession({ sessionId: 'second', storage: target });
		t.false(second.ok);
		if (!second.ok) t.is(backendFailure(second).error.code, 'lock_conflict');
		t.is(storage.writeAttempts, attempts, 'the losing session must not enter the writer');
	} finally {
		storage.continueWrite();
	}
	t.true((await first).ok);
	t.true((await runtime.closeSession({ sessionId: 'first' })).ok);
	t.true((await runtime.materializeSession({ sessionId: 'second', storage: target })).ok);
});

test('opening reserves the path and session id before awaiting the storage lock', async (t) => {
	const storage = new MemoryBrowserStorage();
	const base = createBackendStorageFileSystem(storage);
	let continueOpen = (): void => undefined;
	let markOpening = (): void => undefined;
	const gate = new Promise<void>((resolve) => {
		continueOpen = resolve;
	});
	const openingStarted = new Promise<void>((resolve) => {
		markOpening = resolve;
	});
	let lockAttempts = 0;
	const fileSystem = {
		...base,
		async acquireSessionLock(lockPath: string) {
			lockAttempts += 1;
			markOpening();
			await gate;
			return base.acquireSessionLock(lockPath);
		},
	};
	const runtime = new BackendRuntime({ fileSystem });
	const target = { fileSystem, fairyPath: 'Project.fairy' };
	t.true(
		runtime.openProjectSession({ sessionId: 'seed', project: createBackendFixtureProject(), storage: target }).ok,
	);
	t.true((await runtime.materializeSession({ sessionId: 'seed' })).ok);
	await runtime.closeSession({ sessionId: 'seed' });
	t.true(runtime.openProjectSession({ sessionId: 'other', project: createBackendFixtureProject() }).ok);
	const opening = runtime.openSession({ projectPath: 'Project.fairy' });
	await openingStarted;
	try {
		const duplicate = await runtime.openSession({ projectPath: 'Project.fairy' });
		t.false(duplicate.ok);
		if (!duplicate.ok) {
			const error = backendFailure(duplicate).error;
			t.is(error.code, 'lock_conflict');
			if (error.code === 'lock_conflict' && error.kind === 'in_process_session_exists') {
				const idConflict = runtime.openProjectSession({
					sessionId: error.holderSessionId,
					project: createBackendFixtureProject(),
				});
				t.false(idConflict.ok);
				if (!idConflict.ok) t.is(backendFailure(idConflict).error.code, 'session_id_conflict');
			}
		}
		t.is(lockAttempts, 1);
		const before = storage.snapshot();
		const materialized = await runtime.materializeSession({ sessionId: 'other', storage: target });
		t.false(materialized.ok);
		if (!materialized.ok) t.is(backendFailure(materialized).error.code, 'lock_conflict');
		t.deepEqual(storage.snapshot(), before);
		const bound = runtime.openProjectSession({ project: createBackendFixtureProject(), storage: target });
		t.false(bound.ok);
	} finally {
		continueOpen();
	}
	const opened = await opening;
	t.true(opened.ok);
	if (opened.ok) await runtime.closeSession({ sessionId: opened.data.sessionId });
	t.true((await runtime.materializeSession({ sessionId: 'other', storage: target })).ok);
});

test('failed storage rebinding releases the target and preserves the original binding', async (t) => {
	const storage = new FailingMemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const oldTarget = { fileSystem, fairyPath: 'old/Project.fairy' };
	const newTarget = { fileSystem, fairyPath: 'new/Project.fairy' };
	t.true(
		runtime.openProjectSession({ sessionId: 'first', project: createBackendFixtureProject(), storage: oldTarget })
			.ok,
	);
	t.true((await runtime.materializeSession({ sessionId: 'first' })).ok);
	const before = runtime.getSession({ sessionId: 'first' });
	storage.failRawWritesAt('new/Project.fairy');
	const failed = await runtime.materializeSession({ sessionId: 'first', storage: newTarget });
	t.false(failed.ok);
	if (!failed.ok) t.is(backendFailure(failed).error.code, 'write_failed');
	const after = runtime.getSession({ sessionId: 'first' });
	if (before.ok && after.ok) t.deepEqual(after.data, before.data);
	t.false(runtime.openProjectSession({ project: createBackendFixtureProject(), storage: oldTarget }).ok);
	storage.failRawWritesAt('unused');
	t.true(runtime.openProjectSession({ sessionId: 'second', project: createBackendFixtureProject() }).ok);
	t.true((await runtime.materializeSession({ sessionId: 'second', storage: newTarget })).ok);
	await runtime.closeSession({ sessionId: 'first' });
	t.false(runtime.openProjectSession({ project: createBackendFixtureProject(), storage: newTarget }).ok);
	t.true(runtime.openProjectSession({ project: createBackendFixtureProject(), storage: oldTarget }).ok);
});

test('a failed open releases its reservation and unrelated targets can write while another target is paused', async (t) => {
	const storage = new PausingMemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime({ fileSystem });
	for (const sessionId of ['first', 'second']) {
		t.true(runtime.openProjectSession({ sessionId, project: createBackendFixtureProject() }).ok);
	}
	const first = runtime.materializeSession({
		sessionId: 'first',
		storage: { fileSystem, fairyPath: 'first/Project.fairy' },
	});
	await storage.writeStarted;
	try {
		t.true(
			(
				await runtime.materializeSession({
					sessionId: 'second',
					storage: { fileSystem, fairyPath: 'second/Project.fairy' },
				})
			).ok,
		);
	} finally {
		storage.continueWrite();
	}
	t.true((await first).ok);
	await runtime.closeSession({ sessionId: 'second' });
	const acquire = fileSystem.acquireSessionLock;
	fileSystem.acquireSessionLock = async (lockPath) => ({
		...(await acquire(lockPath)),
		async writeMetadata() {
			throw new Error('Injected lock metadata failure');
		},
	});
	t.false((await runtime.openSession({ projectPath: 'second/Project.fairy' })).ok);
	fileSystem.acquireSessionLock = acquire;
	const reopened = await runtime.openSession({ projectPath: 'second/Project.fairy' });
	t.true(reopened.ok);
	if (reopened.ok) await runtime.closeSession({ sessionId: reopened.data.sessionId });
});

test('materializeSession reports stable validation diagnostics before write', async (t) => {
	const project = createBackendFixtureProject();
	const component = project.packages[0]?.resources.find((resource) => resource.id === 'cmp001');
	if (component?.kind !== 'component') {
		t.fail('expected component resource');
		return;
	}
	component.component.displayList[1]!.id = 'n0';

	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		storage: {
			fileSystem,
			fairyPath: 'Project.fairy',
		},
	});
	t.true(opened.ok);
	if (!opened.ok) return;

	const materialized = await runtime.materializeSession({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		reason: 'workspace_bootstrap',
	});
	t.false(materialized.ok);
	if (materialized.ok) return;
	const materializeFailure = materialized as Extract<typeof materialized, { ok: false }>;
	t.is(materializeFailure.error.code, 'materialize_validation_failed');
	if (materializeFailure.error.code === 'materialize_validation_failed') {
		t.is(materializeFailure.error.issueCount, 1);
		t.is(materializeFailure.error.diagnostics[0]?.code, 'materialize_validation_failed');
		t.is(materializeFailure.error.diagnostics[0]?.operationKind, 'materializeSession');
		t.regex(materializeFailure.error.diagnostics[0]?.path ?? '', /displayList\[1\]\.id/u);
	}
	t.is(materializeFailure.meta.diagnostics[0]?.code, 'materialize_validation_failed');
	t.false(storage.hasFile('Project.fairy'));
});

test('applyTransaction snapshots queued operations and shared source bytes before waiting', async (t) => {
	const storage = new PausingMemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project: createBackendFixtureProject(),
		storage: { fileSystem, fairyPath: 'Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;

	const blockingSave = runtime.saveSession({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		force: true,
		mode: 'materializeCleanSession',
	});
	await storage.writeStarted;

	const sourceBuffer = typeof SharedArrayBuffer === 'undefined' ? new ArrayBuffer(3) : new SharedArrayBuffer(3);
	const sourceBytes = new Uint8Array(sourceBuffer);
	sourceBytes.set([1, 2, 3]);
	const operations: Parameters<typeof runtime.applyTransaction>[0]['operations'] = [
		{
			kind: 'addResource',
			selector: { packageId: 'pkg001' },
			resource: {
				kind: 'misc',
				id: 'queued-bytes',
				name: 'queued-bytes',
				path: '/queued',
				exported: true,
				favorite: false,
				branch: '',
				branchItemIds: [],
				file: 'queued-bytes.bin',
				metadata: null,
				sourceBytes,
			},
		},
	];
	const applying = runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations,
	});
	sourceBytes.fill(9);
	operations.length = 0;
	storage.continueWrite();

	t.true((await blockingSave).ok);
	const applied = await applying;
	t.true(applied.ok);
	if (!applied.ok) return;
	t.is(applied.data.revision, 1);
	t.true((await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: 1 })).ok);

	const reloaded = normalizeUamProject(
		liftDocumentToUamProject(
			await new ProjectReader(fileSystem).read('Project.fairy', { hydrateResourceBytes: true }),
		),
	);
	const resource = reloaded.packages[0]?.resources.find((candidate) => candidate.id === 'queued-bytes');
	t.is(resource?.kind, 'misc');
	if (resource?.kind === 'misc') t.deepEqual([...(resource.sourceBytes ?? [])], [1, 2, 3]);
});

for (const method of ['applyTransaction', 'preflightTransaction'] as const) {
	test.serial(`${method}: closeSession waits for browser image validation completion`, async (t) => {
		const workerDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
		let releaseValidation = (): void => undefined;
		let markValidationStarted = (): void => undefined;
		const validationStarted = new Promise<void>((resolve) => {
			markValidationStarted = resolve;
		});
		class PausingImageWorker {
			public onmessage: ((event: MessageEvent<{ format: 'png'; width: number; height: number }>) => void) | null =
				null;
			public onerror: (() => void) | null = null;

			public postMessage(): void {
				markValidationStarted();
				releaseValidation = () => {
					this.onmessage?.({ data: { format: 'png', width: 1, height: 1 } } as MessageEvent<{
						format: 'png';
						width: number;
						height: number;
					}>);
				};
			}

			public terminate(): void {}
		}

		try {
			Object.defineProperty(globalThis, 'Worker', {
				configurable: true,
				value: PausingImageWorker,
			});
			const project = createBackendFixtureProject();
			const image = project.packages[0]?.resources.find((resource) => resource.id === 'img001');
			if (image?.kind !== 'image') {
				t.fail('expected fixture image resource');
				return;
			}
			image.sourceBytes = new Uint8Array([1]);
			const runtime = new BackendRuntime();
			const opened = runtime.openProjectSession({
				project,
				canonicalProjectPath: 'memory://close-during-image-validation',
			});
			t.true(opened.ok);
			if (!opened.ok) return;

			const applying = runtime[method]({
				sessionId: opened.data.sessionId,
				expectedRevision: 0,
				operations: [
					{
						kind: 'replaceResourceBytes',
						selector: { packageId: 'pkg001', resourceId: 'img001' },
						sourceBytes: new Uint8Array([1, 2, 3, 4, 5]),
					},
				],
			});
			await validationStarted;
			let closeSettled = false;
			const closing = runtime.closeSession({ sessionId: opened.data.sessionId }).finally(() => {
				closeSettled = true;
			});
			await Promise.resolve();
			t.false(closeSettled);
			releaseValidation();

			const applied = await applying;
			t.true(applied.ok);
			if (applied.ok) {
				if ('baseRevision' in applied.data) t.is(applied.data.baseRevision, 0);
				else t.is(applied.data.revision, 1);
			}
			t.true((await closing).ok);
			t.false(runtime.getSession({ sessionId: opened.data.sessionId }).ok);
		} finally {
			if (workerDescriptor) Object.defineProperty(globalThis, 'Worker', workerDescriptor);
			else Reflect.deleteProperty(globalThis, 'Worker');
		}
	});
}
