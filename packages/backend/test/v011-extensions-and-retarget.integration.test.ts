import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import {
	createComponentExtensionRegistry,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	normalizeUamProject,
	writeProjectFromUam,
	type UamComponentExtensionDefinition,
	type UamImageResource,
	type UamProject,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { createUamDisplayNodeBase } from '@openfairygui/test-utils';
import { BackendRuntime, disposeBackendRuntime } from '../src/index.js';
import { createNodeBackendFileSystem, createNodeBackendRuntime } from '../src/node.js';
import { createBackendFixtureProject } from './helpers.js';

const TINY_PNG = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);

const CUSTOM_EXTENSIONS: readonly UamComponentExtensionDefinition[] = [
	{
		id: 'CustomGauge',
		displayName: 'Custom Gauge',
		baseExtensionType: 'ProgressBar',
	},
];

function createDuplicateImageProject(): UamProject {
	const project = createBackendFixtureProject();
	const pkg = project.packages[0]!;
	const imgKeep = pkg.resources.find((resource) => resource.id === 'img001') as UamImageResource;
	imgKeep.sourceBytes = new Uint8Array(TINY_PNG);
	const imgDup: UamImageResource = {
		kind: 'image',
		id: 'imgDup',
		name: 'dup_bg.png',
		path: '/images',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		fileName: 'dup_bg.png',
		dimensions: { width: 1, height: 1 },
		image: {
			...createDefaultUamImageResourceProperties(),
			textureSetMode: 'atlas',
		},
		sourceBytes: new Uint8Array(TINY_PNG),
	};
	pkg.resources.push(imgDup);

	const main = pkg.resources.find((resource) => resource.id === 'cmp001')!;
	if (main.kind !== 'component') throw new Error('Expected cmp001');
	main.component.displayList.push(
		{
			kind: 'image',
			...createUamDisplayNodeBase('nDupImg', 'dupImage'),
			group: '',
			color: '#ffffff',
			flip: 0,
			fillMethod: 0,
			fillOrigin: 0,
			fillClockwise: true,
			fillAmount: 1,
			resource: { resourceId: 'imgDup' },
			fileName: 'images/dup_bg.png',
		},
		{
			kind: 'loader',
			...createUamDisplayNodeBase('nDupLoader', 'dupLoader'),
			pivot: { x: 0, y: 0 },
			group: '',
			url: 'ui://pkg001imgDup',
			align: 0,
			vAlign: 0,
			fill: 0,
			shrinkOnly: false,
			autoSize: false,
			useResize: false,
			showErrorSign: false,
			color: '#ffffff',
			fillMethod: 0,
			fillOrigin: 0,
			fillClockwise: true,
			fillAmount: 1,
			playing: true,
			frame: 0,
			clearOnPublish: false,
		},
	);
	return normalizeUamProject(project);
}

async function createTempDirProject(project: UamProject) {
	const tmpDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-v011-')));
	const fairyPath = path.join(tmpDir, 'V011.fairy');
	await writeProjectFromUam(new NodeIO(), project, fairyPath);
	return {
		rootDir: tmpDir,
		fairyPath,
		async cleanup() {
			await fs.rm(createNodeBackendFileSystem().getSessionLockPath!(tmpDir), { force: true });
			await fs.rm(path.join(path.dirname(tmpDir), `.${path.basename(tmpDir)}.openfairygui.backend.lock`), {
				force: true,
			});
			await fs.rm(
				path.join(path.dirname(tmpDir), `.${path.basename(tmpDir)}.openfairygui.backend.lock.coordination`),
				{ recursive: true, force: true },
			);
			await fs.rm(tmpDir, { recursive: true, force: true });
		},
	};
}

test('BackendRuntime advertises componentExtensions and enforces registry across validate, preflight, apply, save, and reopen', async (t) => {
	const registry = createComponentExtensionRegistry(CUSTOM_EXTENSIONS);
	const validProject = createBackendFixtureProject();
	const validImage = validProject.packages[0]!.resources.find(
		(resource) => resource.id === 'img001',
	) as UamImageResource;
	validImage.sourceBytes = new Uint8Array(TINY_PNG);
	validImage.dimensions = { width: 1, height: 1 };
	const fixture = await createTempDirProject(validProject);
	const runtime = createNodeBackendRuntime({
		allowedProjectRoots: [fixture.rootDir],
		componentExtensions: registry,
	});
	try {
		const caps = runtime.getCapabilities();
		t.true(caps.ok);
		if (!caps.ok) return;
		t.deepEqual(caps.data.authoring.componentExtensions, CUSTOM_EXTENSIONS);

		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		t.true(opened.ok);
		if (!opened.ok) return;
		const sessionId = opened.data.sessionId;
		t.is(opened.data.uamFidelity, 'full');

		// 1. Valid custom extension edit passes preflight, apply, validate, save, and reopen with full fidelity
		const validOps = [
			{
				kind: 'setComponentProps' as const,
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
				props: {
					properties: {
						...createDefaultUamComponentProperties(),
						extensionType: 'ProgressBar',
						customExtensionId: 'CustomGauge',
					},
				},
			},
		];
		const preflightOk = await runtime.preflightTransaction({
			sessionId,
			expectedRevision: 0,
			operations: validOps,
		});
		t.true(preflightOk.ok);
		const applied = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: validOps,
		});
		t.true(applied.ok);
		if (!applied.ok) return;
		t.is(applied.data.revision, 1);

		const validated = runtime.validateSession({ sessionId });
		t.true(validated.ok && validated.data.status === 'valid');

		// 2. Unregistered extension fails closed with enriched diagnostic remediation & leaves revision unchanged
		const unknownResult = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 1,
			operations: [
				{
					kind: 'setComponentProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
					props: {
						properties: {
							...createDefaultUamComponentProperties(),
							extensionType: 'Button',
							customExtensionId: 'NotRegistered',
						},
					},
				},
			],
		});
		t.false(unknownResult.ok);
		t.true(unknownResult.meta.diagnostics.some((entry) => entry.code === 'unknown_component_extension'));
		t.truthy(
			unknownResult.meta.diagnostics.find((entry) => entry.code === 'unknown_component_extension')?.remediation,
		);
		const afterFailSession = runtime.getSession({ sessionId });
		t.true(afterFailSession.ok && afterFailSession.data.revision === 1);

		// 3. Base mismatch fails closed
		const mismatchResult = await runtime.preflightTransaction({
			sessionId,
			expectedRevision: 1,
			operations: [
				{
					kind: 'setComponentProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
					props: {
						properties: {
							...createDefaultUamComponentProperties(),
							extensionType: 'Button',
							customExtensionId: 'CustomGauge',
						},
					},
				},
			],
		});
		t.false(mismatchResult.ok);
		t.true(mismatchResult.meta.diagnostics.some((entry) => entry.code === 'component_extension_base_mismatch'));

		// 4. Save, close, and reopen preserving customExtensionId with full UAM fidelity
		const saved = await runtime.saveSession({ sessionId, expectedRevision: 1 });
		t.true(saved.ok);
		await runtime.closeSession({ sessionId });

		const reopened = await runtime.openSession({ projectPath: fixture.fairyPath });
		t.true(reopened.ok);
		if (!reopened.ok) return;
		t.is(reopened.data.uamFidelity, 'full');
		const queried = runtime.queryEntity({
			sessionId: reopened.data.sessionId,
			target: { kind: 'component', selector: { packageId: 'pkg001', componentResourceId: 'cmp001' } },
		});
		t.true(queried.ok);
		if (queried.ok && queried.data.entity.kind === 'component') {
			t.is(queried.data.entity.properties.properties.extensionType, 'ProgressBar');
			t.is(queried.data.entity.properties.properties.customExtensionId, 'CustomGauge');
		}
		await runtime.closeSession({ sessionId: reopened.data.sessionId });
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}

	// Browser-safe runtime with invalid raw registry advertises [] and fails closed on validate/preflight/apply
	const badRuntime = new BackendRuntime({
		componentExtensions: [{ id: 'Button', displayName: 'Shadow', baseExtensionType: 'Button' }],
	});
	const badCaps = badRuntime.getCapabilities();
	t.true(badCaps.ok && badCaps.data.authoring.componentExtensions.length === 0);
	const memOpened = badRuntime.openProjectSession({ project: createBackendFixtureProject() });
	t.true(memOpened.ok);
	if (!memOpened.ok) return;
	const badValidation = badRuntime.validateSession({ sessionId: memOpened.data.sessionId });
	t.true(badValidation.ok);
	if (badValidation.ok) {
		t.is(badValidation.data.status, 'invalid');
		t.true(badValidation.data.diagnostics.some((entry) => entry.code === 'invalid_component_extension_registry'));
	}
	const badApply = await badRuntime.applyTransaction({
		sessionId: memOpened.data.sessionId,
		expectedRevision: 0,
		operations: [{ kind: 'renameResource', selector: { packageId: 'pkg001', resourceId: 'img001' }, newName: 'x' }],
	});
	t.false(badApply.ok);
	t.true(badApply.meta.diagnostics.some((entry) => entry.code === 'invalid_component_extension_registry'));
	await disposeBackendRuntime(badRuntime);
});

test('BackendRuntime queryResourceReferences + atomic duplicate merge + exact paths Undo round-trips with full fidelity', async (t) => {
	const initialProject = createDuplicateImageProject();
	const savedDup = structuredClone(
		initialProject.packages[0]!.resources.find((resource) => resource.id === 'imgDup')!,
	);
	if (savedDup.kind === 'component') throw new Error('Expected image');
	const fixture = await createTempDirProject(initialProject);
	const runtime = createNodeBackendRuntime({ allowedProjectRoots: [fixture.rootDir] });

	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		t.true(opened.ok);
		if (!opened.ok) return;
		const sessionId = opened.data.sessionId;
		t.is(opened.data.uamFidelity, 'full');

		// 1. queryResourceReferences with limit truncation + full query
		const limited = runtime.queryResourceReferences({
			sessionId,
			selector: { packageId: 'pkg001', resourceId: 'imgDup' },
			limit: 1,
		});
		t.true(limited.ok);
		if (!limited.ok) return;
		t.is(limited.data.totalMatched, 2);
		t.true(limited.data.truncated);
		t.is(limited.data.references.length, 1);

		const fullRefs = runtime.queryResourceReferences({
			sessionId,
			selector: { packageId: 'pkg001', resourceId: 'imgDup' },
		});
		t.true(fullRefs.ok);
		if (!fullRefs.ok) return;
		t.false(fullRefs.data.truncated);
		t.is(fullRefs.data.totalMatched, 2);
		t.deepEqual(fullRefs.data.uninspectedBitmapFonts, []);
		const dupPaths = fullRefs.data.references.map((entry) => entry.path);

		// Invalid/missing selector returns entity_query_failed
		const missingRef = runtime.queryResourceReferences({
			sessionId,
			selector: { packageId: 'pkg001', resourceId: 'doesNotExist' },
		});
		t.false(missingRef.ok);
		if (!missingRef.ok && missingRef.error.code === 'entity_query_failed') {
			t.is(missingRef.error.reason, 'not_found');
		}

		// 2. Stale expectedReferenceCount fails preflight & apply without mutating revision
		const staleCount = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'retargetResourceReferences',
					from: { packageId: 'pkg001', resourceId: 'imgDup' },
					to: { packageId: 'pkg001', resourceId: 'img001' },
					expectedReferenceCount: 99,
				},
			],
		});
		t.false(staleCount.ok);
		t.true(runtime.getSession({ sessionId }).ok);
		const sessionAfterFail = runtime.getSession({ sessionId });
		t.true(sessionAfterFail.ok && sessionAfterFail.data.revision === 0 && !sessionAfterFail.data.dirty);

		// 3. Atomic merge: retargetResourceReferences + removeResource
		const mergeOps = [
			{
				kind: 'retargetResourceReferences' as const,
				from: { packageId: 'pkg001', resourceId: 'imgDup' },
				to: { packageId: 'pkg001', resourceId: 'img001' },
				expectedReferenceCount: dupPaths.length,
			},
			{
				kind: 'removeResource' as const,
				selector: { packageId: 'pkg001', resourceId: 'imgDup' },
			},
		];
		const preview = await runtime.preflightTransaction({ sessionId, expectedRevision: 0, operations: mergeOps });
		t.true(preview.ok);
		const appliedMerge = await runtime.applyTransaction({ sessionId, expectedRevision: 0, operations: mergeOps });
		t.true(appliedMerge.ok);
		const postMergeValidation = runtime.validateSession({ sessionId });
		t.true(postMergeValidation.ok && postMergeValidation.data.status === 'valid');

		const keepRefsAfterMerge = runtime.queryResourceReferences({
			sessionId,
			selector: { packageId: 'pkg001', resourceId: 'img001' },
		});
		t.true(keepRefsAfterMerge.ok && keepRefsAfterMerge.data.totalMatched === 3);

		// Save + close + reopen -> verify full UAM fidelity
		t.true((await runtime.saveSession({ sessionId, expectedRevision: 1 })).ok);
		await runtime.closeSession({ sessionId });

		const reopened = await runtime.openSession({ projectPath: fixture.fairyPath });
		t.true(reopened.ok);
		if (!reopened.ok) return;
		t.is(reopened.data.uamFidelity, 'full');
		const reopenedId = reopened.data.sessionId;

		// 4. Exact positional Undo using captured dupPaths -> preserves img001's pre-existing reference!
		const undoOps = [
			{
				kind: 'addResource' as const,
				selector: { packageId: 'pkg001' },
				resource: savedDup,
			},
			{
				kind: 'retargetResourceReferences' as const,
				from: { packageId: 'pkg001', resourceId: 'img001' },
				to: { packageId: 'pkg001', resourceId: 'imgDup' },
				paths: dupPaths,
				expectedReferenceCount: dupPaths.length,
			},
		];
		const appliedUndo = await runtime.applyTransaction({
			sessionId: reopenedId,
			expectedRevision: 0,
			operations: undoOps,
		});
		t.true(appliedUndo.ok);
		const keepRefsAfterUndo = runtime.queryResourceReferences({
			sessionId: reopenedId,
			selector: { packageId: 'pkg001', resourceId: 'img001' },
		});
		const dupRefsAfterUndo = runtime.queryResourceReferences({
			sessionId: reopenedId,
			selector: { packageId: 'pkg001', resourceId: 'imgDup' },
		});
		t.true(keepRefsAfterUndo.ok && keepRefsAfterUndo.data.totalMatched === 1);
		t.true(dupRefsAfterUndo.ok && dupRefsAfterUndo.data.totalMatched === 2);
		t.deepEqual(dupRefsAfterUndo.ok ? dupRefsAfterUndo.data.references.map((entry) => entry.path) : [], dupPaths);
		await runtime.closeSession({ sessionId: reopenedId });
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}
});
