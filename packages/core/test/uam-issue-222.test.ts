import test from 'ava';
import {
	applyUamTransaction,
	collectInboundResourceReferences,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	liftDocumentToUamProject,
	materializeUamProject,
	normalizeUamProject,
	ProjectReader,
	ProjectType,
	ProjectWriter,
	validateTransactionSupport,
	validateUamProject,
	type FileSystem,
	type UamComponentResource,
	type UamImageProperties,
	type UamPackagePublish,
	type UamProject,
} from '../src/index.js';

const PNG_1X1 = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);

const BINARY_BMF_V3 = new Uint8Array([0x42, 0x4d, 0x46, 0x03, 0x01, 0x00, 0x00, 0x00]);

class MemoryFs implements FileSystem {
	readonly files = new Map<string, string | Uint8Array>();
	readonly dirs = new Set<string>();

	async readFile(filePath: string): Promise<string> {
		const data = this.files.get(filePath);
		if (data === undefined) throw new Error(`ENOENT: ${filePath}`);
		return typeof data === 'string' ? data : new TextDecoder().decode(data);
	}

	async readFileRaw(filePath: string): Promise<Uint8Array> {
		const data = this.files.get(filePath);
		if (data === undefined) throw new Error(`ENOENT: ${filePath}`);
		return typeof data === 'string' ? new TextEncoder().encode(data) : data.slice();
	}

	async writeFile(filePath: string, content: string): Promise<void> {
		this.files.set(filePath, content);
	}

	async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
		this.files.set(filePath, data.slice());
	}

	async mkdir(dirPath: string): Promise<void> {
		this.dirs.add(dirPath);
	}

	async readdir(dirPath: string): Promise<string[]> {
		if (this.files.has(dirPath)) {
			throw Object.assign(new Error(`ENOTDIR: ${dirPath}`), { code: 'ENOTDIR' });
		}
		const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
		const entries = new Set<string>();
		for (const key of this.files.keys()) {
			if (!key.startsWith(prefix)) continue;
			const rest = key.slice(prefix.length);
			if (!rest) continue;
			entries.add(rest.split('/')[0]!);
		}
		for (const dir of this.dirs) {
			if (!dir.startsWith(prefix)) continue;
			const rest = dir.slice(prefix.length);
			if (!rest) continue;
			entries.add(rest.split('/')[0]!);
		}
		return [...entries].sort();
	}

	async exists(targetPath: string): Promise<boolean> {
		if (this.files.has(targetPath) || this.dirs.has(targetPath)) return true;
		const prefix = targetPath.endsWith('/') ? targetPath : `${targetPath}/`;
		for (const key of this.files.keys()) if (key.startsWith(prefix)) return true;
		return false;
	}

	async isDirectory(targetPath: string): Promise<boolean> {
		if (this.dirs.has(targetPath)) return true;
		const prefix = targetPath.endsWith('/') ? targetPath : `${targetPath}/`;
		for (const key of this.files.keys()) if (key.startsWith(prefix)) return true;
		return false;
	}

	async deleteFile(filePath: string): Promise<void> {
		this.files.delete(filePath);
	}

	join(...parts: string[]): string {
		return parts.filter(Boolean).join('/').replace(/\/+/g, '/');
	}

	dirname(filePath: string): string {
		const index = filePath.lastIndexOf('/');
		return index > 0 ? filePath.slice(0, index) : '';
	}
}

async function roundTripXml(project: UamProject): Promise<UamProject> {
	const fs = new MemoryFs();
	const doc = materializeUamProject(project);
	await new ProjectWriter(fs).write(doc, 'proj/Demo.fairy');
	const reloadedDoc = await new ProjectReader(fs).read('proj/Demo.fairy', { hydrateResourceBytes: true });
	return liftDocumentToUamProject(reloadedDoc);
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

function defaultPublish(name: string): UamPackagePublish {
	return {
		name,
		path: '',
		branchPath: '',
		packageCount: 2,
		genCode: false,
		codePath: '',
		excludedResourceIds: [],
		maxAtlasIndex: 10,
		useGlobalAtlasSettings: true,
		maxAtlasSize: 2048,
		sizeOption: 'pot',
		forceSquare: false,
		allowRotation: false,
		paging: true,
		extractAlpha: false,
		atlases: [],
	};
}

function baseNode(id: string, name: string) {
	return {
		id,
		name,
		position: { x: 0, y: 0 },
		size: { width: 64, height: 64 },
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

function createGovernanceProject(): UamProject {
	return normalizeUamProject({
		version: '3.0',
		projectId: 'proj222',
		projectType: ProjectType.LayaBox,
		settings: {},
		branches: ['mobile'],
		packages: [
			{
				id: 'pkgA',
				name: 'Main',
				compressPNG: false,
				jpegQuality: null,
				publish: defaultPublish('Main'),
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
						id: 'imgAlt',
						name: 'alt.png',
						fileName: 'alt.png',
						path: '/ui/',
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
						id: 'cmpMain',
						name: 'MainView',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 200, height: 200 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							displayList: [
								{
									kind: 'image',
									...baseNode('n_img', 'heroImg'),
									...defaultImageProps(),
									resource: { packageId: 'pkgA', resourceId: 'imgHero' },
								},
								{
									kind: 'loader',
									...baseNode('n_ldr', 'heroLoader'),
									pivot: { x: 0, y: 0 },
									url: 'ui://pkgAimgHero',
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
								},
							],
							controllers: [],
							transitions: [],
						},
					},
				],
			},
			{
				id: 'pkgB',
				name: 'Shared',
				compressPNG: false,
				jpegQuality: null,
				publish: defaultPublish('Shared'),
				branchNames: [],
				folders: [],
				resources: [],
			},
		],
	});
}

test('branch override sync and setResourceBranchOverride link, align, detach, remove, survive XML round-trip, and clear branchItemIds for removeBranch', async (t) => {
	const project = createGovernanceProject();

	// 1. Adding a branch resource at an unaligned path + linking via setResourceBranchOverride aligns (path, name) and updates branchItemIds
	const linked = applyUamTransaction(project, [
		{
			kind: 'addResource',
			selector: { packageId: 'pkgA' },
			resource: {
				kind: 'image',
				id: 'imgHeroMobile',
				name: 'staging_hero.png',
				fileName: 'staging_hero.png',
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
			selector: { packageId: 'pkgA', resourceId: 'imgHero' },
			branch: 'mobile',
			overrideResourceId: 'imgHeroMobile',
		},
	]);
	t.deepEqual(validateUamProject(linked), []);
	const linkedPkg = linked.packages[0]!;
	t.deepEqual(linkedPkg.branchNames, ['mobile']);
	t.deepEqual(linkedPkg.resources.find((r) => r.id === 'imgHero')!.branchItemIds, ['imgHeroMobile']);
	const alignedOverride = linkedPkg.resources.find((r) => r.id === 'imgHeroMobile')!;
	t.is(alignedOverride.path, '/ui/');
	t.is(alignedOverride.kind === 'image' ? alignedOverride.fileName : '', 'hero.png');

	// XML round-trip preserves exact branchItemIds link!
	const reloadedLinked = await roundTripXml(linked);
	t.deepEqual(reloadedLinked.packages[0]!.resources.find((r) => r.id === 'imgHero')!.branchItemIds, [
		'imgHeroMobile',
	]);

	// 2. Unlinking without detachTo or removeOverride fails closed (would silently re-link on XML reload!)
	t.true(
		validateTransactionSupport(linked, [
			{
				kind: 'setResourceBranchOverride',
				selector: { packageId: 'pkgA', resourceId: 'imgHero' },
				branch: 'mobile',
				overrideResourceId: null,
			},
		]).some((i) => i.code === 'invalid_resource_payload'),
	);

	// 3. Unlinking via detachTo moves/renames override away, clears branchItemIds, and survives XML round-trip
	const detached = applyUamTransaction(linked, [
		{
			kind: 'setResourceBranchOverride',
			selector: { packageId: 'pkgA', resourceId: 'imgHero' },
			branch: 'mobile',
			overrideResourceId: null,
			detachTo: { path: '/detached/', newName: 'hero_old.png' },
		},
	]);
	t.deepEqual(validateUamProject(detached), []);
	t.deepEqual(detached.packages[0]!.resources.find((r) => r.id === 'imgHero')!.branchItemIds, ['']);
	const reloadedDetached = await roundTripXml(detached);
	t.deepEqual(reloadedDetached.packages[0]!.resources.find((r) => r.id === 'imgHero')!.branchItemIds, ['']);

	// Inverse re-link restores exact link!
	const relinked = applyUamTransaction(detached, [
		{
			kind: 'setResourceBranchOverride',
			selector: { packageId: 'pkgA', resourceId: 'imgHero' },
			branch: 'mobile',
			overrideResourceId: 'imgHeroMobile',
		},
	]);
	t.deepEqual(relinked.packages[0]!.resources.find((r) => r.id === 'imgHero')!.branchItemIds, ['imgHeroMobile']);

	// 4. Unlinking via removeOverride: true deletes override and clears branchItemIds so removeBranch succeeds in the same batch!
	const cleanedBranch = applyUamTransaction(linked, [
		{
			kind: 'setResourceBranchOverride',
			selector: { packageId: 'pkgA', resourceId: 'imgHero' },
			branch: 'mobile',
			overrideResourceId: null,
			removeOverride: true,
		},
		{
			kind: 'removeResourceFolder',
			selector: { packageId: 'pkgA', branch: 'mobile', path: '/ui/' },
		},
		{
			kind: 'removeBranch',
			selector: { branch: 'mobile' },
		},
	]);
	t.deepEqual(validateUamProject(cleanedBranch), []);
	t.deepEqual(cleanedBranch.branches, []);
	t.false(cleanedBranch.packages[0]!.resources.some((r) => r.id === 'imgHeroMobile'));
});

test('setResourceBranchOverride enforces primary file extension compatibility (P1) and honors noopPolicy (P2) (issue #222)', (t) => {
	const project = createGovernanceProject();
	const pkgA = project.packages[0]!;
	pkgA.resources.push(
		// Image extension mismatch (.jpg vs .png) and case-insensitive match (.PNG vs .png)
		{
			kind: 'image',
			id: 'imgHeroJpg',
			name: 'hero_mobile.jpg',
			fileName: 'hero_mobile.jpg',
			path: '/staging/',
			exported: true,
			favorite: false,
			branch: 'mobile',
			branchItemIds: [],
			dimensions: { width: 1, height: 1 },
			image: createDefaultUamImageResourceProperties(),
			sourceBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
		},
		{
			kind: 'image',
			id: 'imgHeroUpperPng',
			name: 'HERO_ALT.PNG',
			fileName: 'HERO_ALT.PNG',
			path: '/staging/',
			exported: true,
			favorite: false,
			branch: 'mobile',
			branchItemIds: [],
			dimensions: { width: 1, height: 1 },
			image: createDefaultUamImageResourceProperties(),
			sourceBytes: new Uint8Array(PNG_1X1),
		},
		// Font extension mismatch (.ttf vs .fnt)
		{
			kind: 'font',
			id: 'fntMain',
			name: 'HudFont.fnt',
			fileName: 'HudFont.fnt',
			path: '/fonts/',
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
				fontSize: 16,
				xAdvance: 0,
				lineHeight: 16,
			},
			sourceBytes: new TextEncoder().encode('info face=Hud size=16\n'),
		},
		{
			kind: 'font',
			id: 'fntMobileTtf',
			name: 'HudFont.ttf',
			fileName: 'HudFont.ttf',
			path: '/fonts/',
			exported: true,
			favorite: false,
			branch: 'mobile',
			branchItemIds: [],
			font: {
				textureId: '',
				renderMode: '',
				samplePointSize: 0,
				ttf: true,
				tint: false,
				autoScale: false,
				hasChannel: false,
				fontSize: 16,
				xAdvance: 0,
				lineHeight: 16,
			},
			sourceBytes: new Uint8Array([0x00, 0x01, 0x00, 0x00]),
		},
		// Sound extension mismatch (.wav vs .mp3)
		{
			kind: 'sound',
			id: 'sndClick',
			name: 'click',
			file: 'click.mp3',
			path: '/audio/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			sourceBytes: new Uint8Array([0x49, 0x44, 0x33, 0x03]),
		},
		{
			kind: 'sound',
			id: 'sndClickWav',
			name: 'click_mobile',
			file: 'click_mobile.wav',
			path: '/audio/',
			exported: true,
			favorite: false,
			branch: 'mobile',
			branchItemIds: [],
			sourceBytes: new Uint8Array([0x52, 0x49, 0x46, 0x46]),
		},
		// Spine extension mismatch (.json vs .skel)
		{
			kind: 'spine',
			id: 'spnHero',
			name: 'hero',
			file: 'hero.skel',
			path: '/spine/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			dimensions: { width: 64, height: 64 },
			skeleton: { anchorX: 0, anchorY: 0, requireIds: [], atlasNames: [] },
			sourceBytes: new Uint8Array([1, 2, 3]),
		},
		{
			kind: 'spine',
			id: 'spnHeroJson',
			name: 'hero_mobile',
			file: 'hero_mobile.json',
			path: '/spine/',
			exported: true,
			favorite: false,
			branch: 'mobile',
			branchItemIds: [],
			dimensions: { width: 64, height: 64 },
			skeleton: { anchorX: 0, anchorY: 0, requireIds: [], atlasNames: [] },
			sourceBytes: new TextEncoder().encode('{}'),
		},
		// Misc extension mismatch (extensionless vs .txt)
		{
			kind: 'misc',
			id: 'miscNotes',
			name: 'notes',
			file: 'notes.txt',
			path: '/data/',
			exported: false,
			favorite: false,
			branch: '',
			branchItemIds: [],
			sourceBytes: new TextEncoder().encode('hello'),
		},
		{
			kind: 'misc',
			id: 'miscNoExt',
			name: 'README',
			file: 'README',
			path: '/data/',
			exported: false,
			favorite: false,
			branch: 'mobile',
			branchItemIds: [],
			sourceBytes: new TextEncoder().encode('readme'),
		},
	);
	const normalized = normalizeUamProject(project);

	// P1: Mismatched primary file extensions fail closed with invalid_resource_payload
	const mismatches: Array<[string, string]> = [
		['imgHero', 'imgHeroJpg'],
		['fntMain', 'fntMobileTtf'],
		['sndClick', 'sndClickWav'],
		['spnHero', 'spnHeroJson'],
		['miscNotes', 'miscNoExt'],
	];
	for (const [mainId, overrideId] of mismatches) {
		const issues = validateTransactionSupport(normalized, [
			{
				kind: 'setResourceBranchOverride',
				selector: { packageId: 'pkgA', resourceId: mainId },
				branch: 'mobile',
				overrideResourceId: overrideId,
			},
		]);
		t.true(
			issues.some((i) => i.code === 'invalid_resource_payload' && i.path === 'operations[0].overrideResourceId'),
			`Expected extension mismatch rejection for ${mainId} <- ${overrideId}, got: ${JSON.stringify(issues)}`,
		);
	}

	// Case-insensitive matching extension (.PNG vs .png) succeeds
	const linked = applyUamTransaction(normalized, [
		{
			kind: 'setResourceBranchOverride',
			selector: { packageId: 'pkgA', resourceId: 'imgHero' },
			branch: 'mobile',
			overrideResourceId: 'imgHeroUpperPng',
		},
	]);
	t.deepEqual(linked.packages[0]!.resources.find((r) => r.id === 'imgHero')!.branchItemIds, ['imgHeroUpperPng']);

	// P2: Re-linking an already-aligned & mapped override fails under noopPolicy: 'error' and succeeds under 'ignore'
	const relinkErrorIssues = validateTransactionSupport(linked, [
		{
			kind: 'setResourceBranchOverride',
			selector: { packageId: 'pkgA', resourceId: 'imgHero' },
			branch: 'mobile',
			overrideResourceId: 'imgHeroUpperPng',
		},
	]);
	t.true(relinkErrorIssues.some((i) => i.code === 'invalid_resource_payload' && i.path === 'operations[0]'));

	const relinkIgnoredIssues = validateTransactionSupport(
		linked,
		[
			{
				kind: 'setResourceBranchOverride',
				selector: { packageId: 'pkgA', resourceId: 'imgHero' },
				branch: 'mobile',
				overrideResourceId: 'imgHeroUpperPng',
			},
		],
		{ noopPolicy: 'ignore' },
	);
	t.deepEqual(relinkIgnoredIssues, []);
	const relinkedNoop = applyUamTransaction(
		linked,
		[
			{
				kind: 'setResourceBranchOverride',
				selector: { packageId: 'pkgA', resourceId: 'imgHero' },
				branch: 'mobile',
				overrideResourceId: 'imgHeroUpperPng',
			},
		],
		{ noopPolicy: 'ignore' },
	);
	t.deepEqual(relinkedNoop.packages[0]!.resources.find((r) => r.id === 'imgHero')!.branchItemIds, [
		'imgHeroUpperPng',
	]);

	// P2: Unlinking when no override exists fails under noopPolicy: 'error' and succeeds under 'ignore'
	const unlinkNoopErrorIssues = validateTransactionSupport(normalized, [
		{
			kind: 'setResourceBranchOverride',
			selector: { packageId: 'pkgA', resourceId: 'imgHero' },
			branch: 'mobile',
			overrideResourceId: null,
		},
	]);
	t.true(unlinkNoopErrorIssues.some((i) => i.code === 'invalid_resource_payload' && i.path === 'operations[0]'));

	const unlinkNoopIgnoredIssues = validateTransactionSupport(
		normalized,
		[
			{
				kind: 'setResourceBranchOverride',
				selector: { packageId: 'pkgA', resourceId: 'imgHero' },
				branch: 'mobile',
				overrideResourceId: null,
			},
		],
		{ noopPolicy: 'ignore' },
	);
	t.deepEqual(unlinkNoopIgnoredIssues, []);

	// Even with noopPolicy: 'ignore', detachTo when no override exists still fails closed with invalid_resource_selector
	const detachMissingIssues = validateTransactionSupport(
		normalized,
		[
			{
				kind: 'setResourceBranchOverride',
				selector: { packageId: 'pkgA', resourceId: 'imgHero' },
				branch: 'mobile',
				overrideResourceId: null,
				detachTo: { newName: 'orphan.png' },
			},
		],
		{ noopPolicy: 'ignore' },
	);
	t.true(detachMissingIssues.some((i) => i.code === 'invalid_resource_selector'));
});

test('moveResourceToPackage moves asset across packages, updates cross-package refs, promotes exported, survives XML round-trip, and enforces all fail-closed boundaries', async (t) => {
	const project = createGovernanceProject();

	// 1. Move imgHero from pkgA to pkgB (/shared/icons/), rewriting displayList image & loader url and promoting exported=true
	const moved = applyUamTransaction(project, [
		{
			kind: 'moveResourceToPackage',
			selector: { packageId: 'pkgA', resourceId: 'imgHero' },
			toPackageId: 'pkgB',
			toPath: '/shared/icons/',
		},
	]);
	t.deepEqual(validateUamProject(moved), []);
	t.false(moved.packages[0]!.resources.some((r) => r.id === 'imgHero'));
	const movedImg = moved.packages[1]!.resources.find((r) => r.id === 'imgHero')!;
	t.truthy(movedImg);
	t.is(movedImg.path, '/shared/icons/');
	t.true(movedImg.exported);
	t.true(moved.packages[1]!.folders.some((f) => f.path === '/shared/icons/'));

	const mainComp = moved.packages[0]!.resources.find((r) => r.id === 'cmpMain') as UamComponentResource;
	const nImg = mainComp.component.displayList.find((n) => n.id === 'n_img')!;
	const nLdr = mainComp.component.displayList.find((n) => n.id === 'n_ldr')!;
	t.is(nImg.kind === 'image' ? nImg.resource.packageId : '', 'pkgB');
	t.is(nLdr.kind === 'loader' ? nLdr.url : '', 'ui://pkgBimgHero');

	// Survives XML round-trip cleanly
	const reloaded = await roundTripXml(moved);
	t.deepEqual(validateUamProject(reloaded), []);
	const reloadedMain = reloaded.packages[0]!.resources.find((r) => r.id === 'cmpMain') as UamComponentResource;
	const reloadedImgNode = reloadedMain.component.displayList.find((n) => n.id === 'n_img')!;
	t.is(reloadedImgNode.kind === 'image' ? reloadedImgNode.resource.packageId : '', 'pkgB');

	// 2. Fail-closed: component target rejected (use moveComponent)
	t.true(
		validateTransactionSupport(project, [
			{
				kind: 'moveResourceToPackage',
				selector: { packageId: 'pkgA', resourceId: 'cmpMain' },
				toPackageId: 'pkgB',
			},
		]).some((i) => i.code === 'unsupported_resource_mutation'),
	);

	// 3. Fail-closed: componentHitTest same-package-only inbound ref blocks move
	const withHitTest = structuredClone(project);
	(
		withHitTest.packages[0]!.resources.find((r) => r.id === 'cmpMain') as UamComponentResource
	).component.properties.hitTest = 'imgHero,0,0';
	t.true(
		validateTransactionSupport(withHitTest, [
			{
				kind: 'moveResourceToPackage',
				selector: { packageId: 'pkgA', resourceId: 'imgHero' },
				toPackageId: 'pkgB',
			},
		]).some((i) => i.code === 'invalid_resource_reference'),
	);

	// 4. Fail-closed: packageExcludedResource blocks move
	const withExcluded = structuredClone(project);
	withExcluded.packages[0]!.publish!.excludedResourceIds = ['imgHero'];
	t.true(
		validateTransactionSupport(withExcluded, [
			{
				kind: 'moveResourceToPackage',
				selector: { packageId: 'pkgA', resourceId: 'imgHero' },
				toPackageId: 'pkgB',
			},
		]).some((i) => i.code === 'invalid_resource_reference'),
	);

	// 5. Fail-closed: outbound same-package-only dependencies (bitmap font textureId & skeleton requireIds)
	const withOutbound = structuredClone(project);
	withOutbound.packages[0]!.resources.push(
		{
			kind: 'font',
			id: 'fntBmp',
			name: 'Score.fnt',
			fileName: 'Score.fnt',
			path: '/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			font: {
				textureId: 'imgAlt',
				renderMode: '',
				samplePointSize: 0,
				ttf: false,
				tint: false,
				autoScale: false,
				hasChannel: false,
				fontSize: 20,
				xAdvance: 10,
				lineHeight: 20,
			},
			sourceBytes: new TextEncoder().encode(
				'info creator=UIBuilder\nchar id=65 img=imgAlt xoffset=0 yoffset=0 xadvance=10\n',
			),
		},
		{
			kind: 'spine',
			id: 'spn01',
			name: 'boss.skel',
			file: 'boss.skel',
			path: '/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			dimensions: { width: 64, height: 64 },
			skeleton: { anchorX: 0, anchorY: 0, requireIds: ['imgAlt'], atlasNames: [] },
			sourceBytes: new Uint8Array([1, 2, 3]),
		},
	);
	t.true(
		validateTransactionSupport(withOutbound, [
			{
				kind: 'moveResourceToPackage',
				selector: { packageId: 'pkgA', resourceId: 'fntBmp' },
				toPackageId: 'pkgB',
			},
		]).some((i) => i.code === 'invalid_resource_reference'),
	);
	t.true(
		validateTransactionSupport(withOutbound, [
			{
				kind: 'moveResourceToPackage',
				selector: { packageId: 'pkgA', resourceId: 'spn01' },
				toPackageId: 'pkgB',
			},
		]).some((i) => i.code === 'invalid_resource_reference'),
	);
	// Also blocks moving imgAlt while referenced by fntBmp / spn01
	t.true(
		validateTransactionSupport(withOutbound, [
			{
				kind: 'moveResourceToPackage',
				selector: { packageId: 'pkgA', resourceId: 'imgAlt' },
				toPackageId: 'pkgB',
			},
		]).some((i) => i.code === 'invalid_resource_reference'),
	);

	// 6. Fail-closed: active branch override blocks cross-package move
	const withBranch = applyUamTransaction(project, [
		{
			kind: 'addResource',
			selector: { packageId: 'pkgA' },
			resource: {
				kind: 'image',
				id: 'imgHeroMobile',
				name: 'hero.png',
				fileName: 'hero.png',
				path: '/ui/',
				exported: true,
				favorite: false,
				branch: 'mobile',
				branchItemIds: [],
				dimensions: { width: 1, height: 1 },
				image: createDefaultUamImageResourceProperties(),
				sourceBytes: new Uint8Array(PNG_1X1),
			},
		},
	]);
	t.true(
		validateTransactionSupport(withBranch, [
			{
				kind: 'moveResourceToPackage',
				selector: { packageId: 'pkgA', resourceId: 'imgHero' },
				toPackageId: 'pkgB',
			},
		]).some((i) => i.code === 'branch_referenced'),
	);
});

test('same-package text .fnt glyph img= retargeting preserves CRLF/BOM, stays immutable, supports stable-path Undo with mixed img=A and img=B, and ignores binary BMFont', (t) => {
	const project = createGovernanceProject();
	const mixedFntText =
		'\ufeffinfo creator=UIBuilder size=24\r\n' +
		'common lineHeight=24\r\n' +
		'char id=48 img=imgHero xoffset=0 yoffset=0 xadvance=12\r\n' +
		'char id=49 img=imgAlt xoffset=0 yoffset=0 xadvance=12\r\n' +
		'char id=50 img=imgHero xoffset=1 yoffset=2 xadvance=14\r\n';
	const originalBytes = new TextEncoder().encode(mixedFntText);

	project.packages[0]!.resources.push(
		{
			kind: 'font',
			id: 'fntMixed',
			name: 'Digits.fnt',
			fileName: 'Digits.fnt',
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
				fontSize: 24,
				xAdvance: 0,
				lineHeight: 24,
			},
			sourceBytes: originalBytes,
		},
		{
			kind: 'font',
			id: 'fntBin',
			name: 'BinFont.fnt',
			fileName: 'BinFont.fnt',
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
				fontSize: 16,
				xAdvance: 0,
				lineHeight: 16,
			},
			sourceBytes: BINARY_BMF_V3,
		},
	);

	const beforeRefs = collectInboundResourceReferences(project, { packageId: 'pkgA', resourceId: 'imgHero' });
	const glyphPaths = beforeRefs.references.filter((ref) => ref.kind === 'bitmapFontGlyph').map((ref) => ref.path);
	t.deepEqual(glyphPaths, [
		'packages.pkgA.resources.fntMixed.sourceBytes.line[2].img',
		'packages.pkgA.resources.fntMixed.sourceBytes.line[4].img',
	]);

	// Forward retarget: imgHero -> imgAlt on ONLY those 2 glyph lines
	const forwarded = applyUamTransaction(project, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkgA', resourceId: 'imgHero' },
			to: { packageId: 'pkgA', resourceId: 'imgAlt' },
			paths: glyphPaths,
		},
	]);
	const fntAfter = forwarded.packages[0]!.resources.find((r) => r.id === 'fntMixed')!;
	if (fntAfter.kind !== 'font' || !(fntAfter.sourceBytes instanceof Uint8Array)) return t.fail('Expected font');
	const utf8KeepBom = new TextDecoder('utf-8', { ignoreBOM: true });
	// Original Uint8Array buffer was NOT mutated in place!
	t.not(fntAfter.sourceBytes, originalBytes);
	t.is(utf8KeepBom.decode(originalBytes), mixedFntText);
	t.is(fntAfter.sourcePath, '/Digits.fnt');
	// Raw UTF-8 BOM bytes preserved intact
	t.deepEqual(Array.from(fntAfter.sourceBytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);

	const forwardedText = utf8KeepBom.decode(fntAfter.sourceBytes);
	t.is(
		forwardedText,
		'\ufeffinfo creator=UIBuilder size=24\r\n' +
			'common lineHeight=24\r\n' +
			'char id=48 img=imgAlt xoffset=0 yoffset=0 xadvance=12\r\n' +
			'char id=49 img=imgAlt xoffset=0 yoffset=0 xadvance=12\r\n' +
			'char id=50 img=imgAlt xoffset=1 yoffset=2 xadvance=14\r\n',
	);

	// Exact Undo: invert ONLY the captured line-indexed paths back from imgAlt -> imgHero,
	// leaving line[3] (originally imgAlt) untouched!
	const undone = applyUamTransaction(forwarded, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkgA', resourceId: 'imgAlt' },
			to: { packageId: 'pkgA', resourceId: 'imgHero' },
			paths: glyphPaths,
		},
	]);
	const fntUndone = undone.packages[0]!.resources.find((r) => r.id === 'fntMixed')!;
	if (fntUndone.kind !== 'font' || !(fntUndone.sourceBytes instanceof Uint8Array)) return t.fail('Expected font');
	t.is(utf8KeepBom.decode(fntUndone.sourceBytes), mixedFntText);
});
