import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import {
	createComponentExtensionRegistry,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	createDefaultUamPlainTextProperties,
	ProjectType,
	readProjectAsUam,
	writeProjectFromUam,
	type UamComponentResource,
	type UamDisplayNodeBase,
	type UamListItemData,
	type UamListProperties,
	type UamLoaderProperties,
	type UamPackagePublish,
	type UamProject,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import type { BackendContext } from '../src/services/context.js';
import {
	BackendRuntime,
	createBackendHostController,
	disposeBackendRuntime,
	getBackendSessionDirtySummary,
	revertBackendSession,
	revertBackendSessionComponent,
	type BackendSessionEvent,
} from '../src/index.js';
import {
	createNodeBackendFileSystem,
	createNodeBackendHostController,
	createNodeBackendRuntime,
	revertBackendSessionComponent as nodeRevertBackendSessionComponent,
} from '../src/node.js';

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

function defaultLoaderProps(url: string): UamLoaderProperties {
	return {
		url,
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
	};
}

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

function createComponent(id: string, name: string, textValue: string): UamComponentResource {
	return {
		kind: 'component',
		id,
		name,
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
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

function defaultPublish(name: string, excludedResourceIds: string[] = []): UamPackagePublish {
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
		excludedResourceIds,
	};
}

function createMultiComponentProject(): UamProject {
	return {
		projectId: 'proj_comp_revert',
		projectType: ProjectType.Unity,
		version: '3.0',
		branches: [],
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
				branchNames: [],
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
					createComponent('cmpA', 'ComponentA', 'Original A'),
					createComponent('cmpB', 'ComponentB', 'Original B'),
				],
			},
			{
				id: 'pkg002',
				name: 'Secondary',
				compressPNG: false,
				jpegQuality: 80,
				publish: null,
				branchNames: [],
				folders: [],
				resources: [createComponent('cmpS', 'SecondaryComp', 'Original S')],
			},
		],
	};
}

async function createTempMultiProject(project: UamProject = createMultiComponentProject()) {
	const tmpDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-comp-revert-')));
	const fairyPath = path.join(tmpDir, 'MultiDoc.fairy');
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

test('single-component revert restores only ComponentA, preserves ComponentB & lock, updates dirty summary, and clears dirty on last revert', async (t) => {
	const fixture = await createTempMultiProject();
	const events: BackendSessionEvent[] = [];
	const runtime = createNodeBackendRuntime({
		onSessionEvent(event) {
			events.push(event);
		},
	});
	const peer = createNodeBackendRuntime();
	const host = createBackendHostController(runtime);
	const nodeHost = createNodeBackendHostController(runtime);

	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		// Edit both ComponentA and ComponentB
		const editA = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
					props: { text: 'Dirty A' },
				},
			],
		});
		assert(editA.ok);

		const editB = await runtime.applyTransaction({
			sessionId,
			expectedRevision: editA.data.revision,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpB', displayNodeId: 'n1' },
					props: { text: 'Dirty B' },
				},
			],
		});
		assert(editB.ok);

		const dirtyBefore = host.getSessionDirtySummary({ sessionId });
		assert(dirtyBefore.ok);
		t.deepEqual(
			dirtyBefore.data.changedResources.map((r) => r.resourceId),
			['cmpA', 'cmpB'],
		);

		// Revert only ComponentA via host controller
		const revertedA = await host.revertComponent({
			sessionId,
			expectedRevision: editB.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		assert(revertedA.ok);
		t.is(revertedA.data.sessionId, sessionId);
		t.is(revertedA.data.revision, editB.data.revision + 1);
		t.is(revertedA.data.lastSavedRevision, 0);
		t.true(revertedA.data.dirty);
		t.true(revertedA.data.lockHeld);

		// ComponentA is back to baseline; ComponentB remains edited
		const queryA = runtime.queryEntity({
			sessionId,
			target: {
				kind: 'displayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
			},
		});
		const queryB = runtime.queryEntity({
			sessionId,
			target: {
				kind: 'displayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmpB', displayNodeId: 'n1' },
			},
		});
		assert(queryA.ok && queryA.data.entity.kind === 'displayNode' && queryA.data.entity.properties.kind === 'text');
		assert(queryB.ok && queryB.data.entity.kind === 'displayNode' && queryB.data.entity.properties.kind === 'text');
		t.is(queryA.data.entity.properties.text, 'Original A');
		t.is(queryB.data.entity.properties.text, 'Dirty B');

		const dirtyAfterA = getBackendSessionDirtySummary(runtime, { sessionId });
		assert(dirtyAfterA.ok);
		t.true(dirtyAfterA.data.dirty);
		t.deepEqual(
			dirtyAfterA.data.changedResources.map((r) => r.resourceId),
			['cmpB'],
		);

		// Event emitted with componentSelector
		const revertEvents = events.filter((e) => e.kind === 'componentReverted');
		t.is(revertEvents.length, 1);
		t.deepEqual(revertEvents[0]!.componentSelector, { packageId: 'pkg001', componentResourceId: 'cmpA' });

		// Advisory lock remains continuously held
		const peerOpen = await peer.openSession({ projectPath: fixture.fairyPath });
		t.false(peerOpen.ok);
		if (!peerOpen.ok) t.is(peerOpen.error.code, 'lock_conflict');

		// Reverting already-clean ComponentA is a no-op (no revision bump, no extra event)
		const noopRevert = await revertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: revertedA.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		assert(noopRevert.ok);
		t.is(noopRevert.data.revision, revertedA.data.revision);
		t.is(events.filter((e) => e.kind === 'componentReverted').length, 1);

		// Revert ComponentB via Node host controller -> dirty returns to false & lastSavedRevision syncs
		const revertedB = await nodeHost.revertComponent({
			sessionId,
			expectedRevision: revertedA.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpB' },
		});
		assert(revertedB.ok);
		t.is(revertedB.data.revision, revertedA.data.revision + 1);
		t.false(revertedB.data.dirty);
		t.is(revertedB.data.lastSavedRevision, revertedB.data.revision);

		const dirtyAfterB = host.getSessionDirtySummary({ sessionId });
		assert(dirtyAfterB.ok);
		t.false(dirtyAfterB.data.dirty);
		t.deepEqual(dirtyAfterB.data.changedPackages, []);
		t.deepEqual(dirtyAfterB.data.changedResources, []);
	} finally {
		await disposeBackendRuntime(peer);
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}
});

test('component revert works on pure in-memory sessions, enforces expectedRevision/selectors, and works on unsupported fidelity', async (t) => {
	const runtime = new BackendRuntime();
	try {
		const opened = runtime.openProjectSession({ project: createMultiComponentProject() });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		const edited = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
					props: { text: 'Memory Edit' },
				},
			],
		});
		assert(edited.ok);

		// Stale revision rejected
		const stale = await revertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: 0,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		t.false(stale.ok);
		if (!stale.ok) t.is(stale.error.code, 'stale_write');

		// Missing session rejected
		const missing = await revertBackendSessionComponent(runtime, {
			sessionId: 'missing-session',
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		t.false(missing.ok);
		if (!missing.ok) t.is(missing.error.code, 'session_not_found');

		// Invalid selector rejected
		const badSel = await revertBackendSessionComponent(runtime, {
			sessionId,
			selector: { packageId: '', componentResourceId: 'cmpA' },
		});
		t.false(badSel.ok);
		if (!badSel.ok && badSel.error.code === 'component_revert_failed') {
			t.is(badSel.error.reason, 'invalid_selector');
		}

		// Valid revert on pure in-memory session succeeds
		const reverted = await nodeRevertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: 1,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		assert(reverted.ok);
		t.false(reverted.data.dirty);
		t.is(reverted.data.revision, 2);
		t.is(reverted.data.lastSavedRevision, 2);
	} finally {
		await disposeBackendRuntime(runtime);
	}

	// Unsupported-fidelity file-backed session also allows component-scoped revert in memory
	const unsupportedFixture = await createTempMultiProject();
	const unsupportedRuntime = createNodeBackendRuntime();
	try {
		const opened = await unsupportedRuntime.openSession({ projectPath: unsupportedFixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;
		const sessionState = (unsupportedRuntime as unknown as { context: BackendContext }).context.sessions.get(
			sessionId,
		)!;
		sessionState.uamFidelity = 'unsupported';
		sessionState.uamFidelityReport = {
			reason: 'round_trip_mismatch',
			totalDiffCount: 1,
			diffs: [{ path: 'assets/Main/ComponentA.xml', kind: 'file', change: 'modified', line: 1 }],
			truncated: false,
		};

		const edited = await unsupportedRuntime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
					props: { text: 'Edited Unsupported' },
				},
			],
		});
		assert(edited.ok);

		const reverted = await revertBackendSessionComponent(unsupportedRuntime, {
			sessionId,
			expectedRevision: edited.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		assert(reverted.ok);
		t.false(reverted.data.dirty);
		t.is(reverted.data.uamFidelity, 'unsupported');
	} finally {
		await disposeBackendRuntime(unsupportedRuntime);
		await unsupportedFixture.cleanup();
	}
});

test('allowRemoveAdded fails closed by default, blocks externally referenced components, and removes unreferenced/self-referenced added components', async (t) => {
	const runtime = new BackendRuntime();
	try {
		const opened = runtime.openProjectSession({ project: createMultiComponentProject() });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		// Add a brand-new component with a self-referencing loader (self-ref should NOT block allowRemoveAdded)
		const addedComp: UamComponentResource = {
			kind: 'component',
			id: 'cmpNew',
			name: 'NewDialog',
			path: '/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			component: {
				size: { width: 200, height: 120 },
				properties: createDefaultUamComponentProperties(),
				customData: '',
				displayList: [
					{
						kind: 'loader',
						...baseNode('nSelf', 'selfRef'),
						group: '',
						pivot: { x: 0, y: 0 },
						...defaultLoaderProps('ui://pkg001cmpNew'),
					},
				],
				controllers: [],
				transitions: [],
			},
		};
		const added = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [{ kind: 'addComponent', selector: { packageId: 'pkg001' }, component: addedComp, atIndex: 3 }],
		});
		assert(added.ok);

		// Default allowRemoveAdded=false fails closed
		const deniedDefault = await revertBackendSessionComponent(runtime, {
			sessionId,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpNew' },
		});
		t.false(deniedDefault.ok);
		if (!deniedDefault.ok && deniedDefault.error.code === 'component_revert_failed') {
			t.is(deniedDefault.error.reason, 'component_not_in_baseline');
		}

		// Reference cmpNew from ComponentB via ui:// loader AND settings.common.tipsRes
		const refFromB = await runtime.applyTransaction({
			sessionId,
			expectedRevision: added.data.revision,
			operations: [
				{
					kind: 'attachDisplayNode',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpB' },
					atIndex: 1,
					node: {
						kind: 'loader',
						...baseNode('nLoader', 'loader'),
						group: '',
						pivot: { x: 0, y: 0 },
						...defaultLoaderProps('ui://pkg001cmpNew'),
					},
				},
			],
		});
		assert(refFromB.ok);

		// allowRemoveAdded=true fails closed with component_referenced + diagnostics
		const deniedReferenced = await revertBackendSessionComponent(runtime, {
			sessionId,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpNew' },
			allowRemoveAdded: true,
		});
		t.false(deniedReferenced.ok);
		if (!deniedReferenced.ok && deniedReferenced.error.code === 'component_revert_failed') {
			t.is(deniedReferenced.error.reason, 'component_referenced');
			t.true((deniedReferenced.error.diagnostics?.length ?? 0) > 0);
		}

		// Also verify settings.common.tipsRes reference blocks removal
		const detachedB = await runtime.applyTransaction({
			sessionId,
			expectedRevision: refFromB.data.revision,
			operations: [
				{
					kind: 'detachDisplayNode',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpB', displayNodeId: 'nLoader' },
				},
				{
					kind: 'updateProjectSettings',
					settings: {
						publish: { codeGeneration: { allowGenCode: false } },
						common: { tipsRes: 'ui://pkg001cmpNew' },
						adaptation: {},
						customProperties: {},
						i18n: { langFiles: [] },
					},
				},
			],
		});
		assert(detachedB.ok);

		const deniedCommonRef = await revertBackendSessionComponent(runtime, {
			sessionId,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpNew' },
			allowRemoveAdded: true,
		});
		t.false(deniedCommonRef.ok);
		if (!deniedCommonRef.ok && deniedCommonRef.error.code === 'component_revert_failed') {
			t.is(deniedCommonRef.error.reason, 'component_referenced');
		}

		// Clear settings.common reference, then verify pkg.publish.excludedResourceIds also blocks removal
		const excludedRef = await runtime.applyTransaction({
			sessionId,
			expectedRevision: detachedB.data.revision,
			operations: [
				{
					kind: 'updateProjectSettings',
					settings: {
						publish: { codeGeneration: { allowGenCode: false } },
						common: {},
						adaptation: {},
						customProperties: {},
						i18n: { langFiles: [] },
					},
				},
				{
					kind: 'updatePackageSettings',
					selector: { packageId: 'pkg001' },
					settings: {
						compressPNG: false,
						jpegQuality: 80,
						publish: defaultPublish('Main', ['cmpNew']),
					},
				},
			],
		});
		assert(excludedRef.ok);

		const deniedExcluded = await revertBackendSessionComponent(runtime, {
			sessionId,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpNew' },
			allowRemoveAdded: true,
		});
		t.false(deniedExcluded.ok);
		if (!deniedExcluded.ok && deniedExcluded.error.code === 'component_revert_failed') {
			t.is(deniedExcluded.error.reason, 'component_referenced');
		}

		// Clear package publish excludedResourceIds -> now cmpNew only has self-reference, so allowRemoveAdded succeeds & clears dirty!
		const clearedCommon = await runtime.applyTransaction({
			sessionId,
			expectedRevision: excludedRef.data.revision,
			operations: [
				{
					kind: 'updatePackageSettings',
					selector: { packageId: 'pkg001' },
					settings: {
						compressPNG: false,
						jpegQuality: 80,
						publish: defaultPublish('Main'),
					},
				},
			],
		});
		assert(clearedCommon.ok);

		const removedAdded = await revertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: clearedCommon.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpNew' },
			allowRemoveAdded: true,
		});
		assert(removedAdded.ok);
		t.false(removedAdded.data.dirty);
		t.is(removedAdded.data.lastSavedRevision, removedAdded.data.revision);
	} finally {
		await disposeBackendRuntime(runtime);
	}
});

test('fail-closed lifecycle boundaries: moveComponent, removed component, renamed/removed package, branch_mismatch, and path_conflict', async (t) => {
	// 1. moveComponent + deleted component + renamed/removed package
	const runtime = new BackendRuntime();
	try {
		const opened = runtime.openProjectSession({ project: createMultiComponentProject() });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		// Move cmpA to pkg002
		const moved = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'moveComponent',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
					toPackageId: 'pkg002',
					toIndex: 1,
				},
			],
		});
		assert(moved.ok);

		const movedFromDest = await revertBackendSessionComponent(runtime, {
			sessionId,
			selector: { packageId: 'pkg002', componentResourceId: 'cmpA' },
		});
		t.false(movedFromDest.ok);
		if (!movedFromDest.ok && movedFromDest.error.code === 'component_revert_failed') {
			t.is(movedFromDest.error.reason, 'component_moved');
		}

		const movedFromSource = await revertBackendSessionComponent(runtime, {
			sessionId,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		t.false(movedFromSource.ok);
		if (!movedFromSource.ok && movedFromSource.error.code === 'component_revert_failed') {
			t.is(movedFromSource.error.reason, 'component_moved');
		}

		// Delete cmpB -> component_not_found
		const removedB = await runtime.applyTransaction({
			sessionId,
			expectedRevision: moved.data.revision,
			operations: [{ kind: 'removeComponent', selector: { packageId: 'pkg001', componentResourceId: 'cmpB' } }],
		});
		assert(removedB.ok);
		const revertDeleted = await revertBackendSessionComponent(runtime, {
			sessionId,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpB' },
		});
		t.false(revertDeleted.ok);
		if (!revertDeleted.ok && revertDeleted.error.code === 'component_revert_failed') {
			t.is(revertDeleted.error.reason, 'component_not_found');
		}

		// Rename pkg002 -> package_renamed
		const renamedPkg = await runtime.applyTransaction({
			sessionId,
			expectedRevision: removedB.data.revision,
			operations: [{ kind: 'renamePackage', selector: { packageId: 'pkg002' }, newName: 'SecondaryRenamed' }],
		});
		assert(renamedPkg.ok);
		const revertRenamedPkg = await revertBackendSessionComponent(runtime, {
			sessionId,
			selector: { packageId: 'pkg002', componentResourceId: 'cmpS' },
		});
		t.false(revertRenamedPkg.ok);
		if (!revertRenamedPkg.ok && revertRenamedPkg.error.code === 'component_revert_failed') {
			t.is(revertRenamedPkg.error.reason, 'package_renamed');
		}

		// Remove pkg002 -> package_not_found
		const removedPkg = await runtime.applyTransaction({
			sessionId,
			expectedRevision: renamedPkg.data.revision,
			operations: [{ kind: 'removePackage', selector: { packageId: 'pkg002' } }],
		});
		assert(removedPkg.ok);
		const revertMissingPkg = await revertBackendSessionComponent(runtime, {
			sessionId,
			selector: { packageId: 'pkg002', componentResourceId: 'cmpS' },
		});
		t.false(revertMissingPkg.ok);
		if (!revertMissingPkg.ok && revertMissingPkg.error.code === 'component_revert_failed') {
			t.is(revertMissingPkg.error.reason, 'package_not_found');
		}
	} finally {
		await disposeBackendRuntime(runtime);
	}

	// 2. path_conflict when another component takes ComponentA's baseline name
	const conflictRuntime = new BackendRuntime();
	try {
		const opened = conflictRuntime.openProjectSession({ project: createMultiComponentProject() });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;
		const renamedAndAdded = await conflictRuntime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'renameResource',
					selector: { packageId: 'pkg001', resourceId: 'cmpA' },
					newName: 'ComponentA_Moved',
				},
				{
					kind: 'addComponent',
					selector: { packageId: 'pkg001' },
					atIndex: 3,
					component: createComponent('cmpClash', 'ComponentA', 'Occupies old name'),
				},
			],
		});
		assert(renamedAndAdded.ok);

		const conflictResult = await revertBackendSessionComponent(conflictRuntime, {
			sessionId,
			expectedRevision: renamedAndAdded.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		t.false(conflictResult.ok);
		if (!conflictResult.ok && conflictResult.error.code === 'component_revert_failed') {
			t.is(conflictResult.error.reason, 'path_conflict');
			t.true((conflictResult.error.diagnostics?.length ?? 0) > 0);
		}
		// Zero mutation verified
		const checkAfter = conflictRuntime.getSession({ sessionId });
		assert(checkAfter.ok);
		t.is(checkAfter.data.revision, renamedAndAdded.data.revision);
	} finally {
		await disposeBackendRuntime(conflictRuntime);
	}

	// 3. branch_mismatch when branch renamed/removed incompatibly
	const branchProject = createMultiComponentProject();
	branchProject.branches = ['en'];
	branchProject.packages[0]!.branchNames = ['en'];
	const branchedComp = createComponent('cmpBr', 'Branched', 'Hello');
	branchedComp.branch = 'en';
	branchProject.packages[0]!.resources.push(branchedComp);

	const branchRuntime = new BackendRuntime();
	try {
		const opened = branchRuntime.openProjectSession({ project: branchProject });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;
		const renamedBranch = await branchRuntime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [{ kind: 'renameBranch', selector: { branch: 'en' }, newName: 'en_US' }],
		});
		assert(renamedBranch.ok);

		const branchResult = await revertBackendSessionComponent(branchRuntime, {
			sessionId,
			expectedRevision: renamedBranch.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpBr' },
		});
		t.false(branchResult.ok);
		if (!branchResult.ok && branchResult.error.code === 'component_revert_failed') {
			t.is(branchResult.error.reason, 'branch_mismatch');
		}
	} finally {
		await disposeBackendRuntime(branchRuntime);
	}
});

test('fail-closed cross-component integrity: dangling ref, hitTest, controllerOverrides, propertyOverrides, extensionType, and pre-existing unrelated errors', async (t) => {
	// 1. Baseline ComponentA references an image & pixel hitTest deleted in current session
	const projWithImgRef = createMultiComponentProject();
	const cmpA = projWithImgRef.packages[0]!.resources[1] as UamComponentResource;
	cmpA.component.properties.hitTest = 'img001,0,0';
	// Also include an unrelated legacy component with a pre-existing dangling reference (must NOT block valid revert!)
	const legacyBroken = createComponent('cmpLegacy', 'LegacyBroken', 'Old');
	legacyBroken.component.displayList.push({
		kind: 'image',
		...baseNode('nBad', 'bad'),
		group: '',
		resource: { resourceId: 'nonexistent_img' },
		color: '#ffffff',
		flip: 0,
		fillMethod: 0,
		fillOrigin: 0,
		fillClockwise: true,
		fillAmount: 1,
	});
	projWithImgRef.packages[0]!.resources.push(legacyBroken);

	const rt1 = new BackendRuntime();
	try {
		const opened = rt1.openProjectSession({ project: projWithImgRef });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		// Edit ComponentB and revert it -> MUST SUCCEED despite pre-existing broken ref in cmpLegacy
		const editB = await rt1.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpB', displayNodeId: 'n1' },
					props: { text: 'Temp B' },
				},
			],
		});
		assert(editB.ok);
		const revertB = await revertBackendSessionComponent(rt1, {
			sessionId,
			expectedRevision: editB.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpB' },
		});
		t.true(revertB.ok);
		if (!revertB.ok) return;

		// Clear hitTest on cmpA and delete img001 -> now reverting cmpA would bring back dangling hitTest img001!
		const removeImg = await rt1.applyTransaction({
			sessionId,
			expectedRevision: revertB.data.revision,
			operations: [
				{
					kind: 'setComponentProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
					props: { properties: { hitTest: '' } },
				},
				{ kind: 'removeResource', selector: { packageId: 'pkg001', resourceId: 'img001' } },
			],
		});
		assert(removeImg.ok);

		const failHitTest = await revertBackendSessionComponent(rt1, {
			sessionId,
			expectedRevision: removeImg.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		t.false(failHitTest.ok);
		if (!failHitTest.ok && failHitTest.error.code === 'component_revert_failed') {
			t.is(failHitTest.error.reason, 'integrity_failed');
			t.true(failHitTest.error.diagnostics?.some((d) => d.path?.endsWith('.properties.hitTest')));
		}
	} finally {
		await disposeBackendRuntime(rt1);
	}

	// 2. ComponentB depends on controller, customProperties, and extensionType newly added to ComponentA
	const registry = createComponentExtensionRegistry([
		{ id: 'App.FancyButton', displayName: 'Fancy Button', baseExtensionType: 'Button' },
	]);
	const rt2 = new BackendRuntime({ componentExtensions: registry });
	try {
		const opened = rt2.openProjectSession({ project: createMultiComponentProject() });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		// Add controller + customProperty + Button extension to cmpA, then reference them from cmpB
		const setup = await rt2.applyTransaction({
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
							customExtensionId: 'App.FancyButton',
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
						propertyOverrides: [{ target: 'badge', propertyId: 0, value: 'NEW' }],
						instanceProperties: {
							extensionType: 'Button',
							title: 'Click',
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
				{
					kind: 'attachDisplayNode',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpB' },
					atIndex: 2,
					node: {
						kind: 'list',
						...baseNode('nListA', 'listA'),
						group: '',
						...defaultListProps({
							defaultItem: 'ui://pkg001cmpA',
							listItems: [listItem({ title: 'Row', controllers: 'mode,1' })],
						}),
					},
				},
			],
		});
		assert(setup.ok);

		const failDependent = await revertBackendSessionComponent(rt2, {
			sessionId,
			expectedRevision: setup.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		t.false(failDependent.ok);
		if (!failDependent.ok && failDependent.error.code === 'component_revert_failed') {
			t.is(failDependent.error.reason, 'integrity_failed');
			const diags = failDependent.error.diagnostics ?? [];
			t.true(diags.some((d) => d.path?.includes('controllerOverrides')));
			t.true(diags.some((d) => d.path?.includes('propertyOverrides[0].target')));
			t.true(diags.some((d) => d.code === 'component_extension_base_mismatch'));
			t.true(diags.some((d) => d.path?.includes('listItems[0].controllers')));
		}
		// Zero mutation verified
		const stillIntact = rt2.queryEntity({
			sessionId,
			target: { kind: 'component', selector: { packageId: 'pkg001', componentResourceId: 'cmpA' } },
		});
		assert(stillIntact.ok && stillIntact.data.entity.kind === 'component');
		t.is(stillIntact.data.revision, setup.data.revision);
		t.is(stillIntact.data.entity.properties.properties.extensionType, 'Button');
	} finally {
		await disposeBackendRuntime(rt2);
	}
});

test('pendingStaleSourceFiles stays accurate when renamed component is reverted before saving another dirty component', async (t) => {
	const fixture = await createTempMultiProject();
	const runtime = createNodeBackendRuntime();
	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		// Rename ComponentA (queues ComponentA.xml as pending stale) and edit ComponentB
		const edited = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'renameResource',
					selector: { packageId: 'pkg001', resourceId: 'cmpA' },
					newName: 'ComponentA_Temp',
				},
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpB', displayNodeId: 'n1' },
					props: { text: 'Saved B Edit' },
				},
			],
		});
		assert(edited.ok);

		// Revert only ComponentA back to its baseline name and content
		const reverted = await revertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: edited.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		assert(reverted.ok);
		t.true(reverted.data.dirty);

		// Save session -> ComponentA.xml must stay intact, ComponentA_Temp.xml must not exist, ComponentB must be updated
		const saved = await runtime.saveSession({ sessionId, expectedRevision: reverted.data.revision });
		assert(saved.ok);
		t.false(saved.data.dirty);

		t.truthy(await fs.stat(path.join(fixture.rootDir, 'assets', 'Main', 'ComponentA.xml')));
		await t.throwsAsync(() => fs.stat(path.join(fixture.rootDir, 'assets', 'Main', 'ComponentA_Temp.xml')), {
			code: 'ENOENT',
		});

		const reloaded = await readProjectAsUam(new NodeIO(), fixture.fairyPath);
		const reloadedA = reloaded.packages[0]!.resources.find((r) => r.id === 'cmpA') as UamComponentResource;
		const reloadedB = reloaded.packages[0]!.resources.find((r) => r.id === 'cmpB') as UamComponentResource;
		t.is(reloadedA.name, 'ComponentA');
		t.is((reloadedB.component.displayList[0] as { text: string }).text, 'Saved B Edit');
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}
});

test('revertComponent re-syncs branchItemIds across main revert, branch detach revert, and added branch removal (issue #220)', async (t) => {
	const project = createMultiComponentProject();
	project.branches = ['en', 'jp'];
	const pkg = project.packages[0]!;
	pkg.branchNames = ['en', 'jp'];
	const mainCompA = pkg.resources.find((r) => r.id === 'cmpA') as UamComponentResource;
	mainCompA.branchItemIds = ['cmpA_en', ''];
	pkg.resources.push({
		...createComponent('cmpA_en', 'ComponentA', 'English A'),
		branch: 'en',
		branchItemIds: [],
	});

	const fixture = await createTempMultiProject(project);
	const runtime = createNodeBackendRuntime();
	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;
		t.is(opened.data.uamFidelity, 'full');

		const readMainBranchIds = async (): Promise<string[]> => {
			const state = await runtime.readSessionState({ sessionId });
			assert(state.ok);
			const comp = state.data.project.packages[0]!.resources.find((r) => r.id === 'cmpA') as UamComponentResource;
			return comp.branchItemIds;
		};
		t.deepEqual(await readMainBranchIds(), ['cmpA_en', '']);

		// Scenario A: remove branch override cmpA_en and edit main cmpA -> reverting cmpA must NOT restore dangling 'cmpA_en'
		const editedMainAndRemovedOverride = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setResourceBranchOverride',
					selector: { packageId: 'pkg001', resourceId: 'cmpA' },
					branch: 'en',
					overrideResourceId: null,
					removeOverride: true,
				},
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
					props: { text: 'Edited Main A' },
				},
			],
		});
		assert(editedMainAndRemovedOverride.ok);
		t.deepEqual(await readMainBranchIds(), ['', '']);

		const revertedMain = await revertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: editedMainAndRemovedOverride.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		assert(revertedMain.ok);
		t.true(revertedMain.data.dirty);
		t.is(revertedMain.data.revision, editedMainAndRemovedOverride.data.revision + 1);
		t.deepEqual(await readMainBranchIds(), ['', '']);

		const mainAfterRevert = runtime.queryEntity({
			sessionId,
			target: {
				kind: 'displayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmpA', displayNodeId: 'n1' },
			},
		});
		assert(
			mainAfterRevert.ok &&
				mainAfterRevert.data.entity.kind === 'displayNode' &&
				mainAfterRevert.data.entity.properties.kind === 'text',
		);
		t.is(mainAfterRevert.data.entity.properties.text, 'Original A');

		// Second revert on cmpA (when only derived branchItemIds differs because cmpA_en is deleted) must be a clean no-op
		const noopRevertMain = await revertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: revertedMain.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA' },
		});
		assert(noopRevertMain.ok);
		t.is(noopRevertMain.data.revision, revertedMain.data.revision);
		t.deepEqual(await readMainBranchIds(), ['', '']);

		// Scenario B: detach branch override cmpA_en -> reverting cmpA_en must re-sync cmpA.branchItemIds and clear dirty
		const reset1 = await revertBackendSession(runtime, { sessionId, expectedRevision: revertedMain.data.revision });
		assert(reset1.ok);
		t.deepEqual(await readMainBranchIds(), ['cmpA_en', '']);

		const detachedOverride = await runtime.applyTransaction({
			sessionId,
			expectedRevision: reset1.data.revision,
			operations: [
				{
					kind: 'setResourceBranchOverride',
					selector: { packageId: 'pkg001', resourceId: 'cmpA' },
					branch: 'en',
					overrideResourceId: null,
					detachTo: { newName: 'ComponentA_Detached' },
				},
			],
		});
		assert(detachedOverride.ok);
		t.deepEqual(await readMainBranchIds(), ['', '']);

		const revertedBranch = await revertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: detachedOverride.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA_en' },
		});
		assert(revertedBranch.ok);
		t.deepEqual(await readMainBranchIds(), ['cmpA_en', '']);
		t.false(revertedBranch.data.dirty);
		t.is(revertedBranch.data.lastSavedRevision, revertedBranch.data.revision);

		// Scenario C: add new branch override cmpA_jp -> reverting with allowRemoveAdded clears cmpA.branchItemIds[1] and clears dirty
		const addedJp = await runtime.applyTransaction({
			sessionId,
			expectedRevision: revertedBranch.data.revision,
			operations: [
				{
					kind: 'addComponent',
					selector: { packageId: 'pkg001' },
					atIndex: 4,
					component: {
						...createComponent('cmpA_jp', 'ComponentA', 'Japanese A'),
						branch: 'jp',
						branchItemIds: [],
					},
				},
			],
		});
		assert(addedJp.ok);
		t.deepEqual(await readMainBranchIds(), ['cmpA_en', 'cmpA_jp']);

		const removedJp = await revertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: addedJp.data.revision,
			selector: { packageId: 'pkg001', componentResourceId: 'cmpA_jp' },
			allowRemoveAdded: true,
		});
		assert(removedJp.ok);
		t.deepEqual(await readMainBranchIds(), ['cmpA_en', '']);
		t.false(removedJp.data.dirty);
		t.is(removedJp.data.lastSavedRevision, removedJp.data.revision);
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}
});
