import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import {
	createDefaultUamComponentProperties,
	createDefaultUamPlainTextProperties,
	createDefaultUamTextProperties,
	normalizeUamProject,
	writeProjectFromUam,
	type UamComponentResource,
	type UamProject,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { createUamDisplayNodeBase } from '@openfairygui/test-utils';
import { type BackendRuntime, disposeBackendRuntime } from '../src/index.js';
import { createNodeBackendFileSystem, createNodeBackendRuntime } from '../src/node.js';
import { createBackendFixtureProject } from './helpers.js';

function createBackendInspectorProject(): UamProject {
	const project = createBackendFixtureProject();
	const pkg = project.packages[0]!;
	const childComp: UamComponentResource = {
		kind: 'component',
		id: 'cmpChild',
		name: 'ChildItem',
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 100, height: 40 },
			properties: createDefaultUamComponentProperties(),
			customData: '',
			displayList: [],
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
						{ id: '0', name: 'off', remark: '' },
						{ id: '1', name: 'on', remark: '' },
					],
					actions: [],
				},
			],
			transitions: [],
		},
	};
	pkg.resources.push(childComp);

	const main = pkg.resources.find((resource) => resource.id === 'cmp001') as UamComponentResource;
	main.component.controllers.push({
		name: 'pager',
		selectedIndex: 0,
		autoRadioGroupDepth: false,
		alias: '',
		exported: false,
		homePageType: 'default',
		homePage: '',
		pages: [
			{ id: '0', name: 'p0', remark: '' },
			{ id: '1', name: 'p1', remark: '' },
		],
		actions: [],
	});
	main.component.displayList.push(
		{
			kind: 'textInput',
			...createUamDisplayNodeBase('nInput', 'inputField'),
			...createDefaultUamPlainTextProperties(),
			group: '',
			text: '',
			promptText: '',
			maxLength: 0,
			restrict: '',
			password: false,
			keyboardType: 0,
		},
		{
			kind: 'richText',
			...createUamDisplayNodeBase('nRich', 'richField'),
			...createDefaultUamTextProperties(),
			group: '',
			text: '[b]Hello[/b]',
			ubbEnabled: true,
		},
		{
			kind: 'component',
			...createUamDisplayNodeBase('nInst', 'childInst'),
			group: '',
			resource: { packageId: 'pkg001', resourceId: 'cmpChild' },
		},
	);
	return normalizeUamProject(project);
}

test('BackendRuntime browser-safe session supports Issue #187 transactions, queryEntity root relations, save, and full uamFidelity', async (t) => {
	const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-backend-issue187-')));
	const fairyPath = path.join(dir, 'Inspector.fairy');
	await writeProjectFromUam(new NodeIO(), createBackendInspectorProject(), fairyPath);

	const runtime: BackendRuntime = createNodeBackendRuntime({ allowedProjectRoots: [dir] });
	t.teardown(async () => {
		await disposeBackendRuntime(runtime);
		await fs.rm(createNodeBackendFileSystem().getSessionLockPath!(dir), { force: true });
		await fs.rm(path.join(path.dirname(dir), `.${path.basename(dir)}.openfairygui.backend.lock`), { force: true });
		await fs.rm(path.join(path.dirname(dir), `.${path.basename(dir)}.openfairygui.backend.lock.coordination`), {
			recursive: true,
			force: true,
		});
		await fs.rm(dir, { recursive: true, force: true });
	});

	const opened = await runtime.openSession({ projectPath: fairyPath });
	t.true(opened.ok);
	if (!opened.ok) return;
	// Existing <richtext> without vars/faceDilate preserves uamFidelity: 'full'
	t.is(opened.data.uamFidelity, 'full');
	const sessionId = opened.data.sessionId;

	const initialComp = runtime.queryEntity({
		sessionId,
		target: { kind: 'component', selector: { packageId: 'pkg001', componentResourceId: 'cmp001' } },
	});
	t.true(initialComp.ok);
	if (initialComp.ok && initialComp.data.entity.kind === 'component') {
		t.is(initialComp.data.entity.properties.relations, undefined);
		t.is(initialComp.data.entity.properties.customData, '');
	}

	const operations = [
		{
			kind: 'setDisplayNodeProps' as const,
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'nInput' },
			props: {
				textInputProperties: {
					promptText: 'Code',
					maxLength: 8,
					restrict: '0-9',
					password: true,
					keyboardType: 4,
				},
			},
		},
		{
			kind: 'setDisplayNodeProps' as const,
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'nInst' },
			props: {
				propertyOverrides: [{ target: 'icon', propertyId: 1, value: 'ui://pkg001img001' }],
				controllerOverrides: 'state,1',
				pageController: 'pager',
			},
		},
		{
			kind: 'setDisplayNodeProps' as const,
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'nRich' },
			props: {
				textProperties: {
					...createDefaultUamTextProperties(),
					text: '[b]{label=Hi}[/b]',
					ubbEnabled: true,
					templateVarsEnabled: true,
					faceDilate: 0.25,
				},
			},
		},
		{
			kind: 'setComponentProps' as const,
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
			props: {
				relations: [{ targetNodeId: 'n1', type: 23, usePercent: false }],
				customData: 'meta=ok',
			},
		},
	];

	const preview = await runtime.preflightTransaction({
		sessionId,
		expectedRevision: opened.data.revision,
		operations,
	});
	t.true(preview.ok);

	const applied = await runtime.applyTransaction({
		sessionId,
		expectedRevision: opened.data.revision,
		operations,
	});
	t.true(applied.ok);
	if (!applied.ok) return;

	const updatedComp = runtime.queryEntity({
		sessionId,
		target: { kind: 'component', selector: { packageId: 'pkg001', componentResourceId: 'cmp001' } },
	});
	t.true(updatedComp.ok);
	if (updatedComp.ok && updatedComp.data.entity.kind === 'component') {
		t.deepEqual(updatedComp.data.entity.properties.relations, [
			{ targetNodeId: 'n1', type: 23, usePercent: false },
		]);
		t.is(updatedComp.data.entity.properties.customData, 'meta=ok');
	}

	const saved = await runtime.saveSession({ sessionId, expectedRevision: applied.data.revision });
	t.true(saved.ok);

	const closed = await runtime.closeSession({ sessionId });
	t.true(closed.ok);

	// Reopen and confirm full UAM fidelity + persisted values
	const reopened = await runtime.openSession({ projectPath: fairyPath });
	t.true(reopened.ok);
	if (!reopened.ok) return;
	t.is(reopened.data.uamFidelity, 'full');

	const reopenedComp = runtime.queryEntity({
		sessionId: reopened.data.sessionId,
		target: { kind: 'component', selector: { packageId: 'pkg001', componentResourceId: 'cmp001' } },
	});
	t.true(reopenedComp.ok);
	if (reopenedComp.ok && reopenedComp.data.entity.kind === 'component') {
		t.deepEqual(reopenedComp.data.entity.properties.relations, [
			{ targetNodeId: 'n1', type: 23, usePercent: false },
		]);
		t.is(reopenedComp.data.entity.properties.customData, 'meta=ok');
	}

	const reopenedRich = runtime.queryEntity({
		sessionId: reopened.data.sessionId,
		target: {
			kind: 'displayNode',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'nRich' },
		},
	});
	t.true(reopenedRich.ok);
	if (
		reopenedRich.ok &&
		reopenedRich.data.entity.kind === 'displayNode' &&
		reopenedRich.data.entity.properties.kind === 'richText'
	) {
		t.true(reopenedRich.data.entity.properties.templateVarsEnabled);
		t.is(reopenedRich.data.entity.properties.faceDilate, 0.25);
	}
});
