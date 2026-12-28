import test from 'ava';
import sharpImplementation from 'sharp';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getFixtureProjectPath } from '@openfairygui/test-utils';
import { NodeIO } from '@openfairygui/core/node';
import {
	liftDocumentToUamProject,
	normalizeUamProject,
	type UamDisplayNode,
	type UamProject,
} from '@openfairygui/core/uam';
import { publish, type AtlasRasterBackend } from '@openfairygui/functions';
import {
	BackendRuntime,
	getBackendSessionDirtySummary,
	revertBackendSession,
	revertBackendSessionComponent,
	saveBackendSessionComponents,
} from '../src/index.js';
import { createBackendRuntime } from './helpers.js';

const sharp = sharpImplementation as typeof sharpImplementation & AtlasRasterBackend;

const LAYABOX_PROJECT_PATH = getFixtureProjectPath('FairyGUI-layabox', 'demo/UIProject/FairyGUI-layabox-demo.fairy');

type EditableTextNode = Extract<UamDisplayNode, { kind: 'text' | 'richText' | 'textInput' }>;

interface DisplayNodeTarget {
	packageId: string;
	componentResourceId: string;
	node: EditableTextNode;
}

function isEditableTextNode(node: UamDisplayNode): node is EditableTextNode {
	return node.kind === 'text' || node.kind === 'richText' || node.kind === 'textInput';
}

function findEditableTextNode(project: UamProject): DisplayNodeTarget {
	for (const packageModel of project.packages) {
		for (const resource of packageModel.resources) {
			if (resource.kind !== 'component') continue;
			for (const node of resource.component.displayList) {
				if (!isEditableTextNode(node)) continue;
				return {
					packageId: packageModel.id,
					componentResourceId: resource.id,
					node,
				};
			}
		}
	}
	throw new Error('Expected the LayaBox fixture to contain at least one editable text display node.');
}

function findDisplayNode(project: UamProject, target: DisplayNodeTarget): UamDisplayNode | null {
	const packageModel = project.packages.find((candidate) => candidate.id === target.packageId);
	const component = packageModel?.resources.find((resource) => resource.id === target.componentResourceId);
	if (component?.kind !== 'component') return null;
	return component.component.displayList.find((node) => node.id === target.node.id) ?? null;
}

function createPublishFs() {
	return {
		async readFileRaw(filePath: string): Promise<Uint8Array> {
			const data = await fs.readFile(filePath);
			return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		},
		async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
			await fs.mkdir(path.dirname(filePath), { recursive: true });
			await fs.writeFile(filePath, data);
		},
		async mkdir(dirPath: string): Promise<void> {
			await fs.mkdir(dirPath, { recursive: true });
		},
		async readdir(dirPath: string): Promise<string[]> {
			return fs.readdir(dirPath);
		},
		async deleteFile(filePath: string): Promise<void> {
			await fs.rm(filePath, { force: true });
		},
		join(...paths: string[]): string {
			return path.join(...paths);
		},
	};
}

test('real LayaBox UIProject supports browser-safe UAM session edit with undo and save boundaries', async (t) => {
	const io = new NodeIO();
	const doc = await io.readProject(LAYABOX_PROJECT_PATH);
	const project = normalizeUamProject(liftDocumentToUamProject(doc));
	const originalProject = structuredClone(project);
	const target = findEditableTextNode(originalProject);
	const originalNode = target.node;
	const updatedText = `${originalNode.text} [openfairygui-session-edit]`;
	const updatedPosition = {
		x: originalNode.position.x + 1,
		y: originalNode.position.y + 2,
	};

	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project,
		canonicalProjectPath: 'memory://layabox-ui-project',
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	t.false(opened.data.lockHeld);
	t.is(opened.data.revision, 0);
	t.false(opened.data.dirty);
	t.false('capabilities' in opened.data);
	t.true(runtime.getCapabilities().data.manifest.browserSafe);

	const applied = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: {
					packageId: target.packageId,
					componentResourceId: target.componentResourceId,
					displayNodeId: originalNode.id,
				},
				props: {
					text: updatedText,
					position: updatedPosition,
				},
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
		t.is(saveFailure.error.requiredAdapter, 'BackendFileSystem');
	}
	t.is(saveFailure.session?.revision, 1);
	t.true(saveFailure.session?.dirty);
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

	t.deepEqual(project, originalProject);
	const undoOpened = runtime.openProjectSession({
		project: originalProject,
		canonicalProjectPath: 'memory://layabox-ui-project-undo',
	});
	t.true(undoOpened.ok);
	if (!undoOpened.ok) return;
	t.is(undoOpened.data.revision, 0);
	t.false(undoOpened.data.dirty);
	const undoNode = findDisplayNode(originalProject, target);
	t.truthy(undoNode);
	if (!undoNode || !isEditableTextNode(undoNode)) return;
	t.is(undoNode.text, originalNode.text);
	t.deepEqual(undoNode.position, originalNode.position);
});

test('real LayaBox UIProject preserves file-backed UAM edits through save and publish', async (t) => {
	const sourceRoot = path.dirname(LAYABOX_PROJECT_PATH);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-layabox-uam-save-'));
	const projectRoot = path.join(tmpDir, 'UIProject');
	const fairyPath = path.join(projectRoot, path.basename(LAYABOX_PROJECT_PATH));
	let runtime: ReturnType<typeof createBackendRuntime> | null = null;
	let sessionId: string | null = null;

	try {
		await fs.cp(sourceRoot, projectRoot, { recursive: true });

		const io = new NodeIO();
		const doc = await io.readProject(fairyPath);
		const project = normalizeUamProject(liftDocumentToUamProject(doc));
		const target = findEditableTextNode(project);
		const originalNode = target.node;
		const updatedText = `${originalNode.text} [openfairygui-file-save]`;
		const updatedPosition = {
			x: originalNode.position.x + 3,
			y: originalNode.position.y + 4,
		};
		const updatedSize = {
			width: originalNode.size.width + 5,
			height: originalNode.size.height + 6,
		};
		const updatedVisible = !originalNode.visible;
		const updatedTouchable = !originalNode.touchable;
		const updatedGrayed = !originalNode.grayed;
		const updatedAlpha = originalNode.alpha === 0.65 ? 0.55 : 0.65;
		const updatedRotation = originalNode.rotation === 15 ? 30 : 15;

		runtime = createBackendRuntime();
		const opened = await runtime.openSession({ projectPath: projectRoot });
		t.true(opened.ok);
		if (!opened.ok) return;
		t.is(opened.data.uamFidelity, 'full');
		sessionId = opened.data.sessionId;

		const applied = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: {
						packageId: target.packageId,
						componentResourceId: target.componentResourceId,
						displayNodeId: originalNode.id,
					},
					props: {
						text: updatedText,
						position: updatedPosition,
						size: updatedSize,
						visible: updatedVisible,
						touchable: updatedTouchable,
						grayed: updatedGrayed,
						alpha: updatedAlpha,
						rotation: updatedRotation,
					},
				},
			],
		});
		t.true(applied.ok);
		if (!applied.ok) return;

		const saved = await runtime.saveSession({ sessionId });
		t.true(saved.ok);
		if (!saved.ok) return;
		t.false(saved.data.dirty);
		t.is(saved.data.lastSavedRevision, 1);

		const reloaded = normalizeUamProject(liftDocumentToUamProject(await io.readProject(fairyPath)));
		const reloadedNode = findDisplayNode(reloaded, target);
		t.truthy(reloadedNode);
		if (!reloadedNode || !isEditableTextNode(reloadedNode)) return;
		t.is(reloadedNode.text, updatedText);
		t.deepEqual(reloadedNode.position, updatedPosition);
		t.deepEqual(reloadedNode.size, updatedSize);
		t.is(reloadedNode.visible, updatedVisible);
		t.is(reloadedNode.touchable, updatedTouchable);
		t.is(reloadedNode.grayed, updatedGrayed);
		t.is(reloadedNode.alpha, updatedAlpha);
		t.is(reloadedNode.rotation, updatedRotation);

		const publishOut = path.join(tmpDir, 'Release');
		const publishDoc = await io.readProject(fairyPath);
		await publishDoc.transform(
			publish({
				output: publishOut,
				encoder: sharp,
				fs: createPublishFs(),
				basePath: path.join(projectRoot, 'assets'),
			}),
		);
		const publishedNames = await fs.readdir(publishOut);
		t.true(publishedNames.some((name) => name.endsWith('.fui')));
	} finally {
		if (runtime && sessionId) {
			await runtime.closeSession({ sessionId }).catch(() => undefined);
		}
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('real LayaBox UIProject openSession/revertSession normalizes clean baseline so dirty summary, revertComponent, and saveComponents have zero false positives (issues #224, #220)', async (t) => {
	const sourceRoot = path.dirname(LAYABOX_PROJECT_PATH);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-layabox-issue-224-'));
	const projectRoot = path.join(tmpDir, 'UIProject');
	let runtime: ReturnType<typeof createBackendRuntime> | null = null;
	let sessionId: string | null = null;

	try {
		await fs.cp(sourceRoot, projectRoot, { recursive: true });
		runtime = createBackendRuntime();
		const opened = await runtime.openSession({ projectPath: projectRoot });
		t.true(opened.ok);
		if (!opened.ok) return;
		t.is(opened.data.uamFidelity, 'full');
		t.false(opened.data.dirty);
		sessionId = opened.data.sessionId;

		const initialDirty = getBackendSessionDirtySummary(runtime, { sessionId });
		t.true(initialDirty.ok);
		if (!initialDirty.ok) return;
		t.false(initialDirty.data.dirty);
		t.is(initialDirty.data.changedPackages.length, 0);
		t.is(initialDirty.data.changedResources.length, 0);
		t.false(initialDirty.data.projectSettingsChanged);
		t.false(initialDirty.data.branchesChanged);

		const state = await runtime.readSessionState({ sessionId });
		t.true(state.ok);
		if (!state.ok) return;
		const target = findEditableTextNode(state.data.project);
		const targetSelector = {
			packageId: target.packageId,
			componentResourceId: target.componentResourceId,
		};

		// Pick an untouched component (preferably one with images/list items that previously drifted on lift vs normalize)
		let untouchedSelector: { packageId: string; componentResourceId: string } | null = null;
		for (const pkg of state.data.project.packages) {
			for (const res of pkg.resources) {
				if (res.kind !== 'component') continue;
				if (pkg.id === target.packageId && res.id === target.componentResourceId) continue;
				if (res.component.displayList.some((node) => node.kind === 'image' || node.kind === 'list')) {
					untouchedSelector = { packageId: pkg.id, componentResourceId: res.id };
					break;
				}
			}
			if (untouchedSelector) break;
		}
		t.truthy(untouchedSelector);
		if (!untouchedSelector) return;

		// 1. Edit a single display node's position.x in one component -> dirty summary must report ONLY 1 resource in 1 package
		const edit1 = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: {
						packageId: target.packageId,
						componentResourceId: target.componentResourceId,
						displayNodeId: target.node.id,
					},
					props: {
						position: {
							x: target.node.position.x + 5,
							y: target.node.position.y,
						},
					},
				},
			],
		});
		t.true(edit1.ok);
		if (!edit1.ok) return;
		t.is(edit1.data.revision, 1);
		t.true(edit1.data.dirty);

		const dirtyAfterEdit = getBackendSessionDirtySummary(runtime, { sessionId });
		t.true(dirtyAfterEdit.ok);
		if (!dirtyAfterEdit.ok) return;
		t.true(dirtyAfterEdit.data.dirty);
		t.false(dirtyAfterEdit.data.projectSettingsChanged);
		t.false(dirtyAfterEdit.data.branchesChanged);
		t.is(dirtyAfterEdit.data.changedPackages.length, 1);
		t.is(dirtyAfterEdit.data.changedPackages[0]!.packageId, target.packageId);
		t.is(dirtyAfterEdit.data.changedPackages[0]!.change, 'updated');
		t.is(dirtyAfterEdit.data.changedResources.length, 1);
		t.is(dirtyAfterEdit.data.changedResources[0]!.packageId, target.packageId);
		t.is(dirtyAfterEdit.data.changedResources[0]!.resourceId, target.componentResourceId);
		t.is(dirtyAfterEdit.data.changedResources[0]!.change, 'updated');

		// 2. Scoped save and component revert on an UNTOUCHED component must be true no-ops
		const saveUntouched = await saveBackendSessionComponents(runtime, {
			sessionId,
			expectedRevision: 1,
			selectors: [untouchedSelector],
		});
		t.true(saveUntouched.ok);
		if (!saveUntouched.ok) return;
		t.deepEqual(saveUntouched.data.savedSelectors, []);
		t.deepEqual(saveUntouched.data.writtenPaths, []);
		t.is(saveUntouched.data.lastSavedRevision, 0);
		t.is(saveUntouched.data.revision, 1);
		t.true(saveUntouched.data.dirty);

		const revertUntouched = await revertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: 1,
			selector: untouchedSelector,
		});
		t.true(revertUntouched.ok);
		if (!revertUntouched.ok) return;
		t.is(revertUntouched.data.revision, 1);
		t.true(revertUntouched.data.dirty);

		// 3. Reverting the sole edited component must clear dirty === false and update lastSavedRevision
		const revertedTarget = await revertBackendSessionComponent(runtime, {
			sessionId,
			expectedRevision: 1,
			selector: targetSelector,
		});
		t.true(revertedTarget.ok);
		if (!revertedTarget.ok) return;
		t.is(revertedTarget.data.revision, 2);
		t.false(revertedTarget.data.dirty);
		t.is(revertedTarget.data.lastSavedRevision, 2);

		const dirtyAfterRevert = getBackendSessionDirtySummary(runtime, { sessionId });
		t.true(dirtyAfterRevert.ok);
		if (!dirtyAfterRevert.ok) return;
		t.false(dirtyAfterRevert.data.dirty);
		t.is(dirtyAfterRevert.data.changedPackages.length, 0);
		t.is(dirtyAfterRevert.data.changedResources.length, 0);

		// 4. Re-edit and scoped-save the sole edited component -> must clear dirty === false and update lastSavedRevision
		const edit2 = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 2,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: {
						packageId: target.packageId,
						componentResourceId: target.componentResourceId,
						displayNodeId: target.node.id,
					},
					props: {
						position: {
							x: target.node.position.x + 7,
							y: target.node.position.y,
						},
					},
				},
			],
		});
		t.true(edit2.ok);
		if (!edit2.ok) return;
		t.is(edit2.data.revision, 3);

		const savedTarget = await saveBackendSessionComponents(runtime, {
			sessionId,
			expectedRevision: 3,
			selectors: [targetSelector],
		});
		t.true(savedTarget.ok);
		if (!savedTarget.ok) return;
		t.deepEqual(savedTarget.data.savedSelectors, [targetSelector]);
		t.is(savedTarget.data.writtenPaths.length, 1);
		t.false(savedTarget.data.dirty);
		t.is(savedTarget.data.lastSavedRevision, 3);

		const dirtyAfterScopedSave = getBackendSessionDirtySummary(runtime, { sessionId });
		t.true(dirtyAfterScopedSave.ok);
		if (!dirtyAfterScopedSave.ok) return;
		t.false(dirtyAfterScopedSave.data.dirty);
		t.is(dirtyAfterScopedSave.data.changedPackages.length, 0);
		t.is(dirtyAfterScopedSave.data.changedResources.length, 0);

		// 5. revertSession also preserves a normalized baseline with zero false-positive drift
		const revertedSession = await revertBackendSession(runtime, { sessionId, expectedRevision: 3 });
		t.true(revertedSession.ok);
		if (!revertedSession.ok) return;
		t.false(revertedSession.data.dirty);

		const edit3 = await runtime.applyTransaction({
			sessionId,
			expectedRevision: revertedSession.data.revision,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: {
						packageId: target.packageId,
						componentResourceId: target.componentResourceId,
						displayNodeId: target.node.id,
					},
					props: {
						position: {
							x: target.node.position.x + 9,
							y: target.node.position.y,
						},
					},
				},
			],
		});
		t.true(edit3.ok);
		if (!edit3.ok) return;
		const dirtyAfterSessionRevertEdit = getBackendSessionDirtySummary(runtime, { sessionId });
		t.true(dirtyAfterSessionRevertEdit.ok);
		if (!dirtyAfterSessionRevertEdit.ok) return;
		t.is(dirtyAfterSessionRevertEdit.data.changedPackages.length, 1);
		t.is(dirtyAfterSessionRevertEdit.data.changedResources.length, 1);
		t.is(dirtyAfterSessionRevertEdit.data.changedResources[0]!.resourceId, target.componentResourceId);
	} finally {
		if (runtime && sessionId) {
			await runtime.closeSession({ sessionId }).catch(() => undefined);
		}
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});
