import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import {
	collectInboundResourceReferences,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	ProjectType,
	writeProjectFromUam,
	type UamComponentResource,
	type UamImageNode,
	type UamImageProperties,
	type UamProject,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { createNodeBackendFileSystem, createNodeBackendRuntime } from '../src/node.js';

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

function makeImageNode(id: string, name: string, packageId: string, resourceId: string): UamImageNode {
	return {
		kind: 'image',
		id,
		name,
		position: { x: 0, y: 0 },
		size: { width: 16, height: 16 },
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
		blendMode: 'normal',
		filter: '',
		filterData: '',
		customData: '',
		group: '',
		relations: [],
		gears: [],
		...defaultImageProps(),
		resource: { packageId, resourceId },
	};
}

function createBackend222Project(): UamProject {
	return {
		version: '3.0',
		projectId: 'proj222be',
		projectType: ProjectType.LayaBox,
		settings: {},
		branches: ['mobile'],
		packages: [
			{
				id: 'pkgMain',
				name: 'Main',
				compressPNG: false,
				jpegQuality: null,
				publish: null,
				branchNames: [],
				folders: [{ branch: '', path: '/ui/', favorite: false, atlas: '' }],
				resources: [
					{
						kind: 'image',
						id: 'imgHero',
						name: 'hero.png',
						fileName: 'hero.png',
						path: '/ui/',
						exported: false,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: new Uint8Array(PNG_1X1),
					},
					{
						kind: 'image',
						id: 'imgGlyphA',
						name: 'a.png',
						fileName: 'a.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: new Uint8Array(PNG_1X1),
					},
					{
						kind: 'image',
						id: 'imgGlyphB',
						name: 'b.png',
						fileName: 'b.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: new Uint8Array(PNG_1X1),
					},
					{
						kind: 'font',
						id: 'fntScore',
						name: 'Score.fnt',
						fileName: 'Score.fnt',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						font: {
							textureId: '',
							renderMode: '',
							samplePointSize: 0,
							ttf: false,
							tint: false,
							autoScale: false,
							hasChannel: false,
							fontSize: 20,
							xAdvance: 0,
							lineHeight: 20,
						},
						sourceBytes: new TextEncoder().encode(
							'info creator=UIBuilder size=20\ncommon lineHeight=20\nchar id=65 img=imgGlyphA xoffset=0 yoffset=0 xadvance=10\n',
						),
					},
					{
						kind: 'component',
						id: 'cmpMain',
						name: 'MainView',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 200, height: 120 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							displayList: [makeImageNode('n0', 'hero', 'pkgMain', 'imgHero')],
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
				resources: [],
			},
		],
	};
}

test('Issue #222 end-to-end backend session: branch override link/detach, cross-package resource move with stale cleanup, and .fnt glyph retargeting survive save/reload with full fidelity', async (t) => {
	const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-issue-222-')));
	const fairyPath = path.join(dir, 'Demo.fairy');
	try {
		await writeProjectFromUam(new NodeIO(), createBackend222Project(), fairyPath);

		const runtime = createNodeBackendRuntime();
		const opened = await runtime.openSession({ projectPath: fairyPath });
		t.true(opened.ok);
		if (!opened.ok) return;
		t.is(opened.data.uamFidelity, 'full');
		const sessionId = opened.data.sessionId;
		let rev = opened.data.revision;

		// 1. Add unaligned branch override + link via setResourceBranchOverride + save
		const linked = await runtime.applyTransaction({
			sessionId,
			expectedRevision: rev,
			operations: [
				{
					kind: 'addResource',
					selector: { packageId: 'pkgMain' },
					resource: {
						kind: 'image',
						id: 'imgHeroMobile',
						name: 'draft.png',
						fileName: 'draft.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: 'mobile',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: new Uint8Array(PNG_1X1),
					},
				},
				{
					kind: 'setResourceBranchOverride',
					selector: { packageId: 'pkgMain', resourceId: 'imgHero' },
					branch: 'mobile',
					overrideResourceId: 'imgHeroMobile',
				},
			],
		});
		t.true(linked.ok);
		if (!linked.ok) return;
		rev = linked.data.revision;
		t.true((await runtime.saveSession({ sessionId })).ok);
		t.true(await exists(path.join(dir, 'assets_mobile', 'Main', 'ui', 'hero.png')));

		// 2. Unlink branch override via removeOverride: true, then move imgHero across packages to pkgShared, AND retarget .fnt glyph imgGlyphA -> imgGlyphB
		const refs = runtime.queryResourceReferences({
			sessionId,
			selector: { packageId: 'pkgMain', resourceId: 'imgGlyphA' },
		});
		t.true(refs.ok);
		if (!refs.ok) return;
		t.is(refs.data.references.length, 1);
		t.true(refs.data.references[0]!.retargetable);

		const governed = await runtime.applyTransaction({
			sessionId,
			expectedRevision: rev,
			operations: [
				{
					kind: 'setResourceBranchOverride',
					selector: { packageId: 'pkgMain', resourceId: 'imgHero' },
					branch: 'mobile',
					overrideResourceId: null,
					removeOverride: true,
				},
				{
					kind: 'moveResourceToPackage',
					selector: { packageId: 'pkgMain', resourceId: 'imgHero' },
					toPackageId: 'pkgShared',
					toPath: '/common/',
				},
				{
					kind: 'retargetResourceReferences',
					from: { packageId: 'pkgMain', resourceId: 'imgGlyphA' },
					to: { packageId: 'pkgMain', resourceId: 'imgGlyphB' },
					paths: [refs.data.references[0]!.path],
				},
			],
		});
		t.true(governed.ok);
		if (!governed.ok) return;
		t.true((await runtime.saveSession({ sessionId })).ok);

		// Verify disk stale-file cleanup across packages and branches!
		t.false(await exists(path.join(dir, 'assets', 'Main', 'ui', 'hero.png')));
		t.false(await exists(path.join(dir, 'assets_mobile', 'Main', 'ui', 'hero.png')));
		t.true(await exists(path.join(dir, 'assets', 'Shared', 'common', 'hero.png')));
		const savedFnt = await fs.readFile(path.join(dir, 'assets', 'Main', 'Score.fnt'), 'utf8');
		t.true(savedFnt.includes('img=imgGlyphB'));
		t.false(savedFnt.includes('img=imgGlyphA'));

		await runtime.closeSession({ sessionId });

		// 3. Reopen and verify full fidelity and persisted cross-package image reference
		const reopened = await runtime.openSession({ projectPath: fairyPath });
		t.true(reopened.ok);
		if (!reopened.ok) return;
		t.is(reopened.data.uamFidelity, 'full');
		const state = await runtime.readSessionState({ sessionId: reopened.data.sessionId });
		t.true(state.ok);
		if (!state.ok) return;
		const mainComp = state.data.project.packages[0]!.resources.find(
			(r) => r.id === 'cmpMain',
		) as UamComponentResource;
		const imgNode = mainComp.component.displayList.find((n) => n.id === 'n0')!;
		t.is(imgNode.kind === 'image' ? imgNode.resource.packageId : '', 'pkgShared');
		t.true(state.data.project.packages[1]!.resources.some((r) => r.id === 'imgHero' && r.exported));

		await runtime.closeSession({ sessionId: reopened.data.sessionId });
	} finally {
		const defaultLockPath = createNodeBackendFileSystem().getSessionLockPath!(dir);
		await fs.rm(defaultLockPath, { force: true });
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('queryResourceReferences paginates >2000 references deterministically with revision pinning and rejects malformed, out-of-range, mismatched, or stale cursors', async (t) => {
	const totalRefs = 2050;
	const displayList: UamImageNode[] = [];
	for (let index = 0; index < totalRefs; index += 1) {
		displayList.push(makeImageNode(`n${index}`, `img_${index}`, 'pkgMain', 'imgShared'));
	}
	const project: UamProject = {
		version: '3.0',
		projectId: 'proj222page',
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
				folders: [],
				resources: [
					{
						kind: 'image',
						id: 'imgShared',
						name: 'shared.png',
						fileName: 'shared.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: new Uint8Array(PNG_1X1),
					},
					{
						kind: 'image',
						id: 'imgOther',
						name: 'other.png',
						fileName: 'other.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: new Uint8Array(PNG_1X1),
					},
					{
						kind: 'component',
						id: 'cmpBig',
						name: 'BigGrid',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 800, height: 600 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							displayList,
							controllers: [],
							transitions: [],
						},
					},
				],
			},
		],
	};

	const runtime = createNodeBackendRuntime();
	const opened = await runtime.openProjectSession({ project });
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;
	const rev = opened.data.revision;
	const selector = { packageId: 'pkgMain', resourceId: 'imgShared' };

	// Enumerate all 2,050 references across 5 pages (500 * 4 + 50) within response byte budget
	const collectedPaths: string[] = [];
	let cursor: string | undefined;
	let pages = 0;
	let firstCursor = '';
	while (true) {
		const page = runtime.queryResourceReferences({
			sessionId,
			selector,
			limit: 500,
			...(cursor !== undefined ? { expectedRevision: rev, cursor } : {}),
		});
		t.true(page.ok);
		if (!page.ok) return;
		pages += 1;
		t.is(page.data.totalMatched, totalRefs);
		for (const ref of page.data.references) collectedPaths.push(ref.path);
		if (pages === 1) {
			t.true(page.data.truncated);
			t.truthy(page.data.nextCursor);
			firstCursor = page.data.nextCursor!;
		}
		if (!page.data.truncated) {
			t.is(page.data.nextCursor, undefined);
			break;
		}
		cursor = page.data.nextCursor;
	}
	t.is(pages, 5);
	t.is(collectedPaths.length, totalRefs);
	t.deepEqual(
		collectedPaths,
		collectInboundResourceReferences(project, selector).references.map((ref) => ref.path),
	);

	// Reject cursor without expectedRevision
	const missingRev = runtime.queryResourceReferences({ sessionId, selector, cursor: firstCursor });
	t.false(missingRev.ok);
	if (!missingRev.ok) t.is(missingRev.error.code, 'entity_query_failed');

	// Reject malformed / out-of-range / mismatched-target cursors
	for (const badCursor of [
		'not-a-cursor',
		'v2:10:pkgMain:imgShared',
		'v1:0:pkgMain:imgShared',
		'v1:99999:pkgMain:imgShared',
		`v1:10:pkgMain:imgOther`,
	]) {
		const rejected = runtime.queryResourceReferences({
			sessionId,
			selector,
			expectedRevision: rev,
			cursor: badCursor,
		});
		t.false(rejected.ok, `expected rejection for cursor ${badCursor}`);
		if (!rejected.ok) {
			t.is(rejected.error.code, 'entity_query_failed');
			if (rejected.error.code === 'entity_query_failed') t.is(rejected.error.reason, 'invalid_query');
		}
	}

	// Mutating the session causes stale_read when resuming pagination with previous expectedRevision
	const mutated = await runtime.applyTransaction({
		sessionId,
		expectedRevision: rev,
		operations: [{ kind: 'setResourceFavorite', selector, favorite: true }],
	});
	t.true(mutated.ok);
	const stale = runtime.queryResourceReferences({
		sessionId,
		selector,
		expectedRevision: rev,
		cursor: firstCursor,
	});
	t.false(stale.ok);
	if (!stale.ok) {
		t.is(stale.error.code, 'stale_read');
		if (stale.error.code === 'stale_read') {
			t.is(stale.error.expectedRevision, rev);
			t.is(stale.error.actualRevision, rev + 1);
		}
	}

	await runtime.closeSession({ sessionId });
});
