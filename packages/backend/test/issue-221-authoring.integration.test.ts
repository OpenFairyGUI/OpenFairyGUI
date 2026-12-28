import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import {
	ControllerActionType,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	ProjectType,
	TransitionActionType,
	writeProjectFromUam,
	type UamComponentResource,
	type UamImageProperties,
	type UamListNode,
	type UamProject,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { createNodeBackendFileSystem, createNodeBackendRuntime } from '../src/node.js';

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

const PNG_1X1 = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);

async function exists(filePath: string): Promise<boolean> {
	try {
		await fs.access(filePath);
		return true;
	} catch {
		return false;
	}
}

function baseNode(id: string, name: string) {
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

function createIssue221Project(): UamProject {
	const listNode: UamListNode = {
		kind: 'list',
		...baseNode('n_list', 'items'),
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
		scrollItemToViewOnClick: true,
		foldInvisibleItems: false,
		autoClearItems: false,
		listItems: [
			{
				title: 'Alpha',
				icon: null,
				url: null,
				name: null,
				selectedTitle: null,
				selectedIcon: null,
				level: 0,
				isFolder: null,
			},
		],
		pageController: 'tab',
		controllerOverrides: '',
		selectionController: 'tab',
	};

	const mainComp: UamComponentResource = {
		kind: 'component',
		id: 'cmpMain',
		name: 'Main',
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
					kind: 'image',
					...baseNode('n_remote', 'remotePic'),
					...defaultImageProps(),
					resource: { packageId: 'pkgShared', resourceId: 'imgRemote' },
				},
				listNode,
			],
			controllers: [
				{
					name: 'tab',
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
					actions: [
						{
							name: '',
							actionType: ControllerActionType.PlayTransition,
							fromPageIds: ['0'],
							toPageIds: ['1'],
							transitionName: 'intro',
							playTimes: 1,
							delay: 0,
							stopOnExit: false,
							targetNodeId: '',
							controllerName: '',
							targetPage: '',
						},
					],
				},
			],
			transitions: [
				{
					name: 'intro',
					autoPlay: false,
					autoPlayTimes: 1,
					autoPlayDelay: 0,
					options: 0,
					fps: 24,
					items: [],
				},
				{
					name: 'chained',
					autoPlay: false,
					autoPlayTimes: 1,
					autoPlayDelay: 0,
					options: 0,
					fps: 24,
					items: [
						{
							name: '',
							time: 0,
							actionType: TransitionActionType.Transition,
							targetNodeId: '',
							tween: false,
							duration: 0,
							startValue: ['intro', '1'],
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

	return {
		version: '3.0',
		projectId: 'proj221be',
		projectType: ProjectType.LayaBox,
		settings: {},
		branches: [],
		packages: [
			{
				id: 'pkgMain',
				name: 'Main',
				compressPNG: false,
				jpegQuality: null,
				publish: null,
				branchNames: [],
				folders: [
					{ branch: '', path: '/bundle/', favorite: false, atlas: '' },
					{ branch: '', path: '/bundle/sub/', favorite: false, atlas: '' },
					{ branch: '', path: '/dest/', favorite: false, atlas: '' },
				],
				resources: [
					mainComp,
					{
						kind: 'image',
						id: 'imgNested',
						name: 'gem.png',
						fileName: 'gem.png',
						path: '/bundle/sub/',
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
						id: 'cmpNested',
						name: 'GemCard',
						path: '/bundle/',
						exported: false,
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 40, height: 40 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							displayList: [
								{
									kind: 'image',
									...baseNode('n0', 'gem'),
									...defaultImageProps(),
									resource: { packageId: 'pkgMain', resourceId: 'imgNested' },
								},
							],
							controllers: [],
							transitions: [],
						},
					},
				],
			},
			{
				id: 'pkgShared',
				name: 'Shared',
				compressPNG: false,
				jpegQuality: null,
				publish: null,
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
	};
}

test('Issue #221 end-to-end backend session: renameController, renameTransition, non-empty folder rename/move/remove, setListTreeView, setProjectType, and cross-package image ref', async (t) => {
	const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-issue-221-')));
	const fairyPath = path.join(dir, 'Demo.fairy');
	try {
		await writeProjectFromUam(new NodeIO(), createIssue221Project(), fairyPath);

		const runtime = createNodeBackendRuntime();
		const opened = await runtime.openSession({ projectPath: fairyPath });
		t.true(opened.ok);
		if (!opened.ok) return;
		t.is(opened.data.uamFidelity, 'full');
		const sessionId = opened.data.sessionId;
		const initialRev = opened.data.revision;

		// 1. Preflight + apply renameController, renameTransition, setListTreeView, setProjectType, and non-empty folder rename+move
		const ops = [
			{
				kind: 'renameController' as const,
				selector: { packageId: 'pkgMain', componentResourceId: 'cmpMain', controllerName: 'tab' },
				newName: 'section',
			},
			{
				kind: 'renameTransition' as const,
				selector: { packageId: 'pkgMain', componentResourceId: 'cmpMain', transitionName: 'intro' },
				newName: 'fadeIn',
			},
			{
				kind: 'setListTreeView' as const,
				selector: { packageId: 'pkgMain', componentResourceId: 'cmpMain', displayNodeId: 'n_list' },
				treeView: true,
				indent: 20,
				clickToExpand: 1,
			},
			{
				kind: 'setProjectType' as const,
				projectType: ProjectType.Unity,
			},
			{
				kind: 'renameResourceFolder' as const,
				selector: { packageId: 'pkgMain', path: '/bundle/' },
				newName: 'pack',
			},
			{
				kind: 'moveResourceFolder' as const,
				selector: { packageId: 'pkgMain', path: '/pack/' },
				toPath: '/dest/',
			},
		];

		const preview = await runtime.preflightTransaction({
			sessionId,
			expectedRevision: initialRev,
			operations: ops,
		});
		t.true(preview.ok);
		if (!preview.ok) return;
		t.true(
			preview.data.impact.entities.some((e) => e.target.kind === 'project' && e.fields.includes('projectType')),
		);

		const applied = await runtime.applyTransaction({ sessionId, expectedRevision: initialRev, operations: ops });
		t.true(applied.ok);
		if (!applied.ok) return;

		const saved = await runtime.saveSession({ sessionId });
		t.true(saved.ok);

		// Verify stale disk paths were removed and new nested files exist on disk
		t.false(await exists(path.join(dir, 'assets', 'Main', 'bundle', 'sub', 'gem.png')));
		t.true(await exists(path.join(dir, 'assets', 'Main', 'dest', 'pack', 'sub', 'gem.png')));
		t.true(await exists(path.join(dir, 'assets', 'Main', 'dest', 'pack', 'GemCard.xml')));

		// 2. Recursively delete /dest/pack/ (contains intra-subtree reference GemCard -> gem.png) and save
		const removed = await runtime.applyTransaction({
			sessionId,
			expectedRevision: applied.data.revision,
			operations: [
				{
					kind: 'removeResourceFolder',
					selector: { packageId: 'pkgMain', path: '/dest/pack/' },
					recursive: true,
				},
			],
		});
		t.true(removed.ok);
		t.true((await runtime.saveSession({ sessionId })).ok);
		t.false(await exists(path.join(dir, 'assets', 'Main', 'dest', 'pack', 'sub', 'gem.png')));

		await runtime.closeSession({ sessionId });

		// 3. Reopen from disk and verify uamFidelity: 'full' and all persisted changes
		const reopened = await runtime.openSession({ projectPath: fairyPath });
		t.true(reopened.ok);
		if (!reopened.ok) return;
		t.is(reopened.data.uamFidelity, 'full');
		const state = await runtime.readSessionState({ sessionId: reopened.data.sessionId });
		t.true(state.ok);
		if (!state.ok) return;
		t.is(state.data.project.projectType, ProjectType.Unity);
		const reloadedMain = state.data.project.packages[0]!.resources.find(
			(r) => r.id === 'cmpMain',
		) as UamComponentResource;
		t.is(reloadedMain.component.controllers[0]!.name, 'section');
		t.is(reloadedMain.component.controllers[0]!.actions[0]!.transitionName, 'fadeIn');
		t.is(reloadedMain.component.transitions[1]!.items[0]!.startValue[0], 'fadeIn');
		const reloadedList = reloadedMain.component.displayList.find((n) => n.id === 'n_list')!;
		t.is(reloadedList.kind, 'tree');
		if (reloadedList.kind === 'tree') {
			t.is(reloadedList.indent, 20);
			t.is(reloadedList.clickToExpand, 1);
			t.is(reloadedList.pageController, 'section');
			t.is(reloadedList.selectionController, 'section');
		}
		const remoteImg = reloadedMain.component.displayList.find((n) => n.id === 'n_remote')!;
		t.is(remoteImg.kind === 'image' ? remoteImg.resource.packageId : '', 'pkgShared');

		await runtime.closeSession({ sessionId: reopened.data.sessionId });
	} finally {
		const defaultLockPath = createNodeBackendFileSystem().getSessionLockPath!(dir);
		await fs.rm(defaultLockPath, { force: true });
		await fs.rm(dir, { recursive: true, force: true });
	}
});
