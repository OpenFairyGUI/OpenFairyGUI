import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import {
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	createDefaultUamPlainTextProperties,
	ProjectType,
	writeProjectFromUam,
	type UamProject,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import {
	BackendRuntime,
	createBackendHostController,
	type BackendMethodCallEvent,
	type BackendSessionEvent,
} from '../src/index.js';
import { createNodeBackendHostController, createNodeBackendRuntime } from '../src/node.js';

const TINY_PNG = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
	0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49,
	0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00,
	0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function createSampleProject(): UamProject {
	return {
		projectId: 'proj_hc',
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
				name: 'Common',
				compressPNG: false,
				jpegQuality: 80,
				publish: null,
				branchNames: [],
				folders: [],
				resources: [
					{
						kind: 'image',
						id: 'img001',
						name: 'icon_a',
						fileName: 'icon_a.png',
						path: '/icons/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						sourceBytes: new Uint8Array(TINY_PNG),
						sourcePath: '/icons/icon_a.png',
						image: createDefaultUamImageResourceProperties(),
					},
					{
						kind: 'image',
						id: 'img002',
						name: 'icon_b',
						fileName: 'icon_b.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						sourceBytes: new Uint8Array(TINY_PNG),
						sourcePath: '/icon_b.png',
						image: createDefaultUamImageResourceProperties(),
					},
					{
						kind: 'component',
						id: 'cmp001',
						name: 'MainView',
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
									id: 'n0',
									name: 'title',
									position: { x: 0, y: 0 },
									size: { width: 100, height: 30 },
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
									group: '',
									relations: [],
									gears: [],
									...createDefaultUamPlainTextProperties(),
									text: 'Hello',
									font: '',
									fontSize: 20,
									color: '#000000',
								},
							],
							controllers: [],
							transitions: [],
						},
					},
				],
			},
		],
	};
}

test('#206 Backend: noopPolicy ignore keeps clean session clean and does not increment revision', async (t) => {
	const events: BackendSessionEvent[] = [];
	const runtime = new BackendRuntime({
		onSessionEvent: (event) => events.push(event),
	});
	const opened = runtime.openProjectSession({ project: createSampleProject() });
	t.true(opened.ok);
	if (!opened.ok) return;
	const { sessionId } = opened.data;

	const noopOps = [
		{
			kind: 'setDisplayNodeProps' as const,
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n0' },
			props: { text: 'Hello' },
		},
	];

	// Default noopPolicy ('error') rejects unchanged edit
	const strict = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 0,
		operations: noopOps,
	});
	t.false(strict.ok);

	// preflightTransaction with noopPolicy: 'ignore' predicts revision unchanged and requiredAfterApply: false
	const preflight = await runtime.preflightTransaction({
		sessionId,
		expectedRevision: 0,
		operations: noopOps,
		noopPolicy: 'ignore',
	});
	t.true(preflight.ok);
	if (preflight.ok) {
		t.is(preflight.data.baseRevision, 0);
		t.is(preflight.data.projectedRevision, 0);
		t.is(preflight.data.persistence.requiredAfterApply, false);
		t.deepEqual(preflight.data.impact.entities, []);
	}

	// applyTransaction with noopPolicy: 'ignore' leaves dirty: false and revision: 0 without emitting transactionApplied
	const appliedNoop = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 0,
		operations: noopOps,
		noopPolicy: 'ignore',
	});
	t.true(appliedNoop.ok);
	if (appliedNoop.ok) {
		t.is(appliedNoop.data.revision, 0);
		t.false(appliedNoop.data.dirty);
	}
	t.false(events.some((e) => e.kind === 'transactionApplied'));

	// Real edit advances revision and marks dirty; subsequent ignored noop keeps dirty: true and revision: 1
	const realEdit = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n0' },
				props: { text: 'Updated' },
			},
		],
		noopPolicy: 'ignore',
	});
	t.true(realEdit.ok);
	if (realEdit.ok) {
		t.is(realEdit.data.revision, 1);
		t.true(realEdit.data.dirty);
	}

	const dirtyNoop = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 1,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n0' },
				props: { text: 'Updated' },
			},
		],
		noopPolicy: 'ignore',
	});
	t.true(dirtyNoop.ok);
	if (dirtyNoop.ok) {
		t.is(dirtyNoop.data.revision, 1);
		t.true(dirtyNoop.data.dirty);
	}
});

test('#209 & #207: onMethodCall observer, createBackendHostController, dirty summary, digests, and batch byte reads', async (t) => {
	const callEvents: BackendMethodCallEvent[] = [];
	const runtime = new BackendRuntime({
		onMethodCall: (event) => {
			callEvents.push(event);
			if (event.method === 'getCapabilities' && event.phase === 'after') {
				throw new Error('observer error must be isolated');
			}
		},
	});
	const host = createBackendHostController(runtime);

	// Observer error does not disrupt BackendRuntime
	const caps = runtime.getCapabilities();
	t.true(caps.ok);
	t.true(callEvents.some((e) => e.method === 'getCapabilities' && e.phase === 'before'));
	t.true(callEvents.some((e) => e.method === 'getCapabilities' && e.phase === 'after' && e.ok === true));

	const opened = runtime.openProjectSession({ project: createSampleProject() });
	t.true(opened.ok);
	if (!opened.ok) return;
	const { sessionId } = opened.data;

	// Initial dirty summary is completely clean
	const cleanDiff = host.getSessionDirtySummary({ sessionId });
	t.true(cleanDiff.ok);
	if (cleanDiff.ok) {
		t.false(cleanDiff.data.dirty);
		t.deepEqual(cleanDiff.data.changedPackages, []);
		t.deepEqual(cleanDiff.data.changedResources, []);
	}

	// Capture checkpoint, edit component, check dirty summary
	const cp = await host.createCheckpoint({ sessionId, expectedRevision: 0, label: 'clean' });
	t.true(cp.ok);
	await runtime.applyTransaction({
		sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n0' },
				props: { text: 'Dirty Title' },
			},
		],
	});

	const dirtyDiff = host.getSessionDirtySummary({ sessionId });
	t.true(dirtyDiff.ok);
	if (dirtyDiff.ok) {
		t.true(dirtyDiff.data.dirty);
		t.deepEqual(dirtyDiff.data.changedPackages, [
			{ packageId: 'pkg001', packageName: 'Common', change: 'updated' },
		]);
		t.deepEqual(dirtyDiff.data.changedResources, [
			{
				packageId: 'pkg001',
				resourceId: 'cmp001',
				resourceName: 'MainView',
				kind: 'component',
				change: 'updated',
			},
		]);
	}

	// Restoring the clean checkpoint clears dirty diff back to empty
	if (cp.ok) {
		await host.restoreCheckpoint({ sessionId, expectedRevision: 1, checkpointId: cp.data.checkpointId });
		const restoredDiff = host.getSessionDirtySummary({ sessionId });
		t.true(restoredDiff.ok);
		if (restoredDiff.ok) {
			t.false(restoredDiff.data.dirty);
			t.deepEqual(restoredDiff.data.changedPackages, []);
			t.deepEqual(restoredDiff.data.changedResources, []);
		}
	}

	// listResourceDigests returns deterministic SHA-256 and byteLength for both images (identical PNG -> identical digest)
	const digests = await host.listResourceDigests({ sessionId, expectedRevision: 2 });
	t.true(digests.ok);
	if (digests.ok) {
		t.is(digests.data.resources.length, 2);
		const [a, b] = digests.data.resources;
		t.is(a!.byteLength, TINY_PNG.byteLength);
		t.is(b!.byteLength, TINY_PNG.byteLength);
		t.regex(a!.sha256 ?? '', /^[0-9a-f]{64}$/);
		t.is(a!.sha256, b!.sha256);
	}

	const staleDigests = await host.listResourceDigests({ sessionId, expectedRevision: 999 });
	t.false(staleDigests.ok);
	if (!staleDigests.ok) t.is(staleDigests.error.code, 'stale_read');

	// readResourceBytesBatch enforces expectedRevision and shared byte budget
	const batchOk = host.readResourceBytesBatch({
		sessionId,
		expectedRevision: 2,
		selectors: [
			{ packageId: 'pkg001', resourceId: 'img001' },
			{ packageId: 'pkg001', resourceId: 'img002' },
		],
	});
	t.true(batchOk.ok);
	if (batchOk.ok) {
		t.is(batchOk.data.items.length, 2);
		t.is(batchOk.data.totalBytes, TINY_PNG.byteLength * 2);
		t.deepEqual(batchOk.data.items[0]!.sourceBytes, TINY_PNG);
	}

	const batchBudget = host.readResourceBytesBatch({
		sessionId,
		expectedRevision: 2,
		selectors: [
			{ packageId: 'pkg001', resourceId: 'img001' },
			{ packageId: 'pkg001', resourceId: 'img002' },
		],
		maxTotalBytes: TINY_PNG.byteLength,
	});
	t.false(batchBudget.ok);
	if (!batchBudget.ok && batchBudget.error.code === 'session_read_failed') {
		t.is(batchBudget.error.reason, 'response_budget_exceeded');
	}
});

test('#207 & #208 & #209 Node: createNodeBackendHostController supports resolveResourceDiskPath and single-snapshot staged codegen publish', async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-node-hc-'));
	try {
		const projectDir = path.join(root, 'proj');
		const outDir = path.join(root, 'published');
		const codeDir = path.join(root, 'staged-code');
		const runtime = createNodeBackendRuntime({ allowedProjectRoots: [root] });
		const host = createNodeBackendHostController(runtime);

		// Write initial project to disk, then open as a disk-backed session
		await fs.mkdir(projectDir, { recursive: true });
		const fairyPath = path.join(projectDir, 'demo.fairy');
		await writeProjectFromUam(new NodeIO(), createSampleProject(), fairyPath);

		const opened = await runtime.openSession({ projectPath: fairyPath });
		t.true(opened.ok);
		if (!opened.ok) return;
		const { sessionId } = opened.data;

		// resolveResourceDiskPath resolves exact on-disk path for nested icon_a.png
		const resolved = await host.resolveResourceDiskPath({
			sessionId,
			packageId: 'pkg001',
			resourceId: 'img001',
		});
		t.true(resolved.ok);
		if (resolved.ok) {
			t.true(resolved.data.isFileBacked);
			t.true(resolved.data.existsOnDisk);
			t.is(resolved.data.filePath, path.join(resolved.data.packageDir, 'icons', 'icon_a.png'));
		}

		// Make an unsaved edit, then publish both .fui and staged codegen in ONE publishBackendSession call
		await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n0' },
					props: { text: 'Unsaved Publish' },
				},
			],
		});

		const published = await host.publishBackendSession({
			sessionId,
			expectedRevision: 1,
			allowDirty: true,
			output: outDir,
			codeGeneration: {
				allowGenCode: true,
				codePath: codeDir,
				packageName: 'Host.UI',
				forcePackageGenCode: true,
				ignorePackageCodePath: true,
			},
		});
		t.true(published.ok);
		if (published.ok) {
			t.is(published.data.codeEmitterId, 'unity-csharp');
			t.true((published.data.codeFiles?.length ?? 0) >= 2);
			t.true(published.data.files.some((f) => f.path.endsWith('_fui.bytes')));
		}

		// Dirty summary resets after saveSession
		const saved = await runtime.saveSession({ sessionId, expectedRevision: 1 });
		t.true(saved.ok);
		const afterSaveDiff = host.getSessionDirtySummary({ sessionId });
		t.true(afterSaveDiff.ok);
		if (afterSaveDiff.ok) {
			t.false(afterSaveDiff.data.dirty);
			t.deepEqual(afterSaveDiff.data.changedPackages, []);
			t.deepEqual(afterSaveDiff.data.changedResources, []);
		}

		await host.dispose();
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});
