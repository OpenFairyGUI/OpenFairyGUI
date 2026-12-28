import test from 'ava';
import {
	applyUamTransaction,
	collectInboundResourceReferences,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	createDefaultUamPlainTextProperties,
	normalizeUamProject,
	planResourceReferenceRetarget,
	validateTransactionSupport,
	type UamImageResource,
	type UamProject,
	type UamTransactionOperation,
} from '../src/index.js';
import {
	createControllerModel,
	createDisplayNodeBase,
	createLifecycleComponent,
	createLifecyclePackage,
	createListNodeBase,
	createSupportedProject,
	createTransitionModel,
	roundTripCommittedProject,
} from './uam-transaction-fixtures.js';

const TINY_PNG = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);
const TINY_WAV = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);
const CLEAN_FNT = new TextEncoder().encode('info face="Score" size=16\ncommon lineHeight=16\n');
const GLYPH_FNT = new TextEncoder().encode(
	'info face="Score" size=16\nchar id=65 img=imgDup xoffset=0 yoffset=0 xadvance=10\n',
);

function createImage(id: string, name: string, path = '/images', branch = ''): UamImageResource {
	return {
		kind: 'image',
		id,
		name,
		path,
		exported: true,
		favorite: false,
		branch,
		branchItemIds: [],
		fileName: name,
		dimensions: { width: 1, height: 1 },
		image: {
			...createDefaultUamImageResourceProperties(),
			textureSetMode: 'atlas',
		},
		sourceBytes: new Uint8Array(TINY_PNG),
	};
}

function createRichReferenceProject(): UamProject {
	const project = createSupportedProject();
	const pkg1 = project.packages[0]!;
	pkg1.publish = {
		name: '',
		path: '',
		branchPath: '',
		packageCount: 0,
		genCode: false,
		codePath: '',
		useGlobalAtlasSettings: true,
		maxAtlasSize: 2048,
		sizeOption: 'pot',
		forceSquare: false,
		allowRotation: false,
		paging: true,
		extractAlpha: false,
		maxAtlasIndex: 10,
		atlases: [],
		excludedResourceIds: ['imgDup'],
	};

	const imgKeep = createImage('imgKeep', 'keeper.png');
	const imgDup = createImage('imgDup', 'dup.png');
	pkg1.resources[0] = imgKeep;
	pkg1.resources.push(imgDup);

	// Sound pair + component pair for multi-kind tests
	pkg1.resources.push(
		{
			kind: 'sound',
			id: 'sndKeep',
			name: 'click_keep.wav',
			path: '/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			fileName: 'click_keep.wav',
			sourceBytes: new Uint8Array(TINY_WAV),
		},
		{
			kind: 'sound',
			id: 'sndDup',
			name: 'click_dup.wav',
			path: '/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			fileName: 'click_dup.wav',
			sourceBytes: new Uint8Array(TINY_WAV),
		},
		{
			kind: 'font',
			id: 'fntTex',
			name: 'HudFont.fnt',
			path: '/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			fileName: 'HudFont.fnt',
			font: {
				textureId: 'imgDup',
				renderMode: '',
				samplePointSize: 0,
				ttf: false,
				tint: false,
				autoScale: false,
				hasChannel: false,
				fontSize: 0,
				xAdvance: 0,
				lineHeight: 0,
			},
			sourceBytes: new Uint8Array(CLEAN_FNT),
		},
		{
			kind: 'spine',
			id: 'spn001',
			name: 'hero.skel',
			path: '/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			file: 'hero.skel',
			dimensions: { width: 0, height: 0 },
			skeleton: { anchorX: 0, anchorY: 0, requireIds: ['imgDup'], atlasNames: [] },
			sourceBytes: new Uint8Array([1, 2, 3]),
		},
	);

	const cmpKeep = createLifecycleComponent('cmpKeep', 'ItemKeep');
	const cmpDup = createLifecycleComponent('cmpDup', 'ItemDup');
	pkg1.resources.push(cmpKeep, cmpDup);

	// Component with single-segment child-ID hitTest ("n0") — must NOT be matched as a resource reference!
	const childHitComp = createLifecycleComponent('cmpChildHit', 'ChildHitPanel');
	childHitComp.component.properties = {
		...createDefaultUamComponentProperties(),
		hitTest: 'n0',
	};
	pkg1.resources.push(childHitComp);

	const main = pkg1.resources.find((resource) => resource.id === 'cmp001');
	if (main?.kind !== 'component') throw new Error('Expected cmp001.');
	main.component.properties = {
		...createDefaultUamComponentProperties(),
		designImage: 'ui://pkg001imgDup',
		hitTest: 'imgDup,4,8',
		sound: 'ui://pkg001sndDup',
		dropdown: 'ui://pkg001cmpDup',
	};
	main.component.controllers.push(createControllerModel('state'));
	main.component.transitions.push({
		...createTransitionModel('fx'),
		items: [
			{
				...createTransitionModel('fx').items[0]!,
				name: 'swapIcon',
				targetNodeId: 'nLoader',
				startValue: ['ui://pkg001imgDup'],
				endValue: ['ui://Main/dup'],
			},
		],
	});
	main.component.displayList = [
		// Pre-existing reference to imgKeep (must remain untouched on Undo!)
		{
			kind: 'image',
			...createDisplayNodeBase('nKeep', 'keepBg'),
			group: '',
			color: '#ffffff',
			flip: 0,
			fillMethod: 0,
			fillOrigin: 0,
			fillClockwise: true,
			fillAmount: 1,
			resource: { resourceId: 'imgKeep' },
			fileName: 'images/keeper.png',
		},
		// Same-package reference to imgDup
		{
			kind: 'image',
			...createDisplayNodeBase('nDupImg', 'dupBg'),
			group: '',
			color: '#ffffff',
			flip: 0,
			fillMethod: 0,
			fillOrigin: 0,
			fillClockwise: true,
			fillAmount: 1,
			resource: { resourceId: 'imgDup' },
			fileName: 'images/dup.png',
		},
		// Loader with named ui:// URL + icon gear referencing imgDup
		{
			kind: 'loader',
			...createDisplayNodeBase('nLoader', 'iconLoader'),
			pivot: { x: 0, y: 0 },
			group: '',
			url: 'ui://Main/dup',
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
			gears: [
				{
					kind: 'icon',
					name: 'icon-gear',
					controllerName: 'state',
					states: [{ pageId: '0', value: { icon: 'ui://pkg001imgDup' } }],
					defaultValue: { icon: 'ui://Main/dup' },
					condition: '',
					positionsInPercent: false,
					tween: false,
					tweenDuration: 0.3,
					tweenDelay: 0,
					easeType: 5,
					customEasePath: '',
				},
			],
		},
		// RichText with TWO embedded ui:// URLs + text gear referencing imgDup
		{
			kind: 'richText',
			...createDisplayNodeBase('nRich', 'richLabel'),
			...createDefaultUamPlainTextProperties(),
			group: '',
			text: 'A [img]ui://pkg001imgDup[/img] and B [img]ui://Main/dup[/img]',
			font: '',
			fontSize: 16,
			color: '#ffffff',
			gears: [
				{
					kind: 'text',
					name: 'text-gear',
					controllerName: 'state',
					states: [{ pageId: '0', value: { text: '[img]ui://pkg001imgDup[/img]' } }],
					defaultValue: { text: '[img]ui://Main/dup[/img]' },
					condition: '',
					positionsInPercent: false,
					tween: false,
					tweenDuration: 0.3,
					tweenDelay: 0,
					easeType: 5,
					customEasePath: '',
				},
			],
		},
		// List with defaultItem + item icon/url + propertyOverrides
		{
			...createListNodeBase('nList', 'itemList'),
			kind: 'list',
			defaultItem: 'ui://pkg001cmpDup',
			listItems: [
				{
					title: 'Row',
					icon: 'ui://pkg001imgDup',
					url: 'ui://pkg001cmpDup',
					name: 'row0',
					selectedTitle: null,
					selectedIcon: 'ui://pkg001imgDup',
					level: 0,
					isFolder: null,
					controllers: null,
					propertyOverrides: [{ target: 'n0', propertyId: 1, value: 'ui://pkg001imgDup' }],
				},
			],
		},
		// Component instance with resource + propertyOverrides + instanceProperties
		{
			...createDisplayNodeBase('nCompInst', 'btnInst'),
			kind: 'component',
			group: '',
			resource: { resourceId: 'cmpDup' },
			fileName: 'ItemDup.xml',
			propertyOverrides: [{ target: 'n0', propertyId: 1, value: 'ui://pkg001imgDup' }],
			instanceProperties: {
				extensionType: 'Button',
				title: 'Click',
				selectedTitle: '',
				icon: 'ui://pkg001imgDup',
				selectedIcon: 'ui://pkg001imgDup',
				titleColor: '#ffffff',
				titleFontSize: 14,
				controller: '',
				page: '',
				checked: false,
				sound: 'ui://pkg001sndDup',
				soundVolumeScale: 1,
			},
		},
	];

	// Second package referencing imgDup across packages (and owning another keeper for cross-package tests)
	const pkg2 = createLifecyclePackage('pkg002', 'Overlay');
	const pkg2ImgKeep = createImage('imgPkg2', 'overlay_keep.png');
	const pkg2Comp = createLifecycleComponent('cmpOverlay', 'OverlayPanel');
	pkg2Comp.component.displayList.push({
		kind: 'image',
		...createDisplayNodeBase('nCrossImg', 'crossImg'),
		group: '',
		color: '#ffffff',
		flip: 0,
		fillMethod: 0,
		fillOrigin: 0,
		fillClockwise: true,
		fillAmount: 1,
		resource: { packageId: 'pkg001', resourceId: 'imgDup' },
		fileName: 'images/dup.png',
	});
	pkg2.resources.push(pkg2ImgKeep, pkg2Comp);
	project.packages.push(pkg2);

	project.settings.common = {
		buttonClickSound: 'ui://pkg001sndDup',
		tipsRes: 'ui://pkg001cmpDup',
	};

	return normalizeUamProject(project);
}

test('collectInboundResourceReferences finds all modeled slots and ignores single-segment child hitTest', (t) => {
	const project = createRichReferenceProject();
	const imgRefs = collectInboundResourceReferences(project, { packageId: 'pkg001', resourceId: 'imgDup' });
	t.deepEqual(imgRefs.uninspectedBitmapFonts, []);
	const kinds = new Set(imgRefs.references.map((entry) => entry.kind));
	for (const expectedKind of [
		'packageExcludedResource',
		'fontTexture',
		'skeletonRequire',
		'componentProperty',
		'componentHitTest',
		'displayNodeResource',
		'displayNodeUrl',
		'displayNodeText',
		'displayNodeListItemField',
		'displayNodeListItemPropertyOverride',
		'displayNodePropertyOverride',
		'displayNodeInstanceProperty',
		'gear',
		'transitionItem',
	] as const) {
		t.true(kinds.has(expectedKind), `missing reference kind ${expectedKind}`);
	}
	t.true(imgRefs.references.every((entry) => entry.retargetable));
	// Single-segment child-ID hitTest ("n0") is NOT a resource reference.
	t.false(imgRefs.references.some((entry) => entry.ownerResourceId === 'cmpChildHit'));

	const sndRefs = collectInboundResourceReferences(project, { packageId: 'pkg001', resourceId: 'sndDup' });
	t.true(sndRefs.references.some((entry) => entry.kind === 'projectCommonSetting'));
	t.true(sndRefs.references.some((entry) => entry.kind === 'componentProperty'));
	t.true(sndRefs.references.some((entry) => entry.kind === 'displayNodeInstanceProperty'));
});

test('atomic duplicate merge retargets all references + removes duplicate, and exact paths Undo preserves pre-existing target refs', async (t) => {
	const initial = createRichReferenceProject();
	const imgDupSelector = { packageId: 'pkg001', resourceId: 'imgDup' };
	const imgKeepSelector = { packageId: 'pkg001', resourceId: 'imgKeep' };

	const collectedBefore = collectInboundResourceReferences(initial, imgDupSelector);
	const dupPaths = collectedBefore.references.map((entry) => entry.path);
	t.true(dupPaths.length >= 16);

	const savedDupResource = structuredClone(
		initial.packages[0]!.resources.find((resource) => resource.id === 'imgDup')!,
	);
	if (savedDupResource.kind === 'component') throw new Error('Expected image resource.');

	// 1. Atomic merge: retargetResourceReferences + removeResource in ONE batch
	const mergeOps: UamTransactionOperation[] = [
		{
			kind: 'retargetResourceReferences',
			from: imgDupSelector,
			to: imgKeepSelector,
			expectedReferenceCount: dupPaths.length,
		},
		{
			kind: 'removeResource',
			selector: imgDupSelector,
		},
	];
	t.deepEqual(validateTransactionSupport(initial, mergeOps), []);
	const merged = applyUamTransaction(initial, mergeOps);
	const mergedReloaded = await roundTripCommittedProject(merged);

	t.false(mergedReloaded.packages[0]!.resources.some((resource) => resource.id === 'imgDup'));
	t.is(collectInboundResourceReferences(mergedReloaded, imgDupSelector).references.length, 0);
	const keepRefsAfterMerge = collectInboundResourceReferences(mergedReloaded, imgKeepSelector);
	// Pre-existing nKeep reference + all migrated dup references
	t.is(keepRefsAfterMerge.references.length, dupPaths.length + 1);

	// Verify fileName normalization on migrated image node + cross-package image node
	const mainMerged = mergedReloaded.packages[0]!.resources.find((resource) => resource.id === 'cmp001')!;
	t.true(mainMerged.kind === 'component');
	if (mainMerged.kind !== 'component') return;
	const dupBgNode = mainMerged.component.displayList.find((node) => node.id === 'nDupImg');
	t.true(dupBgNode?.kind === 'image' && dupBgNode.resource.resourceId === 'imgKeep');
	const richNode = mainMerged.component.displayList.find((node) => node.id === 'nRich');
	t.true(richNode?.kind === 'richText');
	if (richNode?.kind === 'richText') {
		t.is(richNode.text, 'A [img]ui://pkg001imgKeep[/img] and B [img]ui://pkg001imgKeep[/img]');
	}
	t.is(mainMerged.component.properties.hitTest, 'imgKeep,4,8');

	// Verify component merge atomically with removeComponent too
	const cmpMergeOps: UamTransactionOperation[] = [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'cmpDup' },
			to: { packageId: 'pkg001', resourceId: 'cmpKeep' },
		},
		{
			kind: 'removeComponent',
			selector: { packageId: 'pkg001', componentResourceId: 'cmpDup' },
		},
	];
	const mergedBoth = applyUamTransaction(mergedReloaded, cmpMergeOps);
	t.false(mergedBoth.packages[0]!.resources.some((resource) => resource.id === 'cmpDup'));

	// 2. Exact positional Undo using captured `dupPaths`:
	//    restores imgDup and moves ONLY the previously merged sites back to imgDup while nKeep stays on imgKeep!
	const undoOps: UamTransactionOperation[] = [
		{
			kind: 'addResource',
			selector: { packageId: 'pkg001' },
			resource: savedDupResource,
		},
		{
			kind: 'retargetResourceReferences',
			from: imgKeepSelector,
			to: imgDupSelector,
			paths: dupPaths,
			expectedReferenceCount: dupPaths.length,
		},
	];
	t.deepEqual(validateTransactionSupport(mergedReloaded, undoOps), []);
	const undone = applyUamTransaction(mergedReloaded, undoOps);
	const undoneReloaded = await roundTripCommittedProject(undone);

	const dupRefsAfterUndo = collectInboundResourceReferences(undoneReloaded, imgDupSelector);
	const keepRefsAfterUndo = collectInboundResourceReferences(undoneReloaded, imgKeepSelector);
	t.deepEqual(
		dupRefsAfterUndo.references.map((entry) => entry.path),
		dupPaths,
	);
	t.deepEqual(
		keepRefsAfterUndo.references.map((entry) => entry.path),
		['packages.pkg001.resources.cmp001.component.displayList.nKeep.resource'],
	);

	// 3. Partial single-URL Undo inside a multi-URL embedded UBB text string
	const partialTextPath = 'packages.pkg001.resources.cmp001.component.displayList.nRich.text[1]';
	const partialPlan = planResourceReferenceRetarget(mergedReloaded, {
		from: imgKeepSelector,
		to: imgDupSelector,
		paths: [partialTextPath],
	});
	t.deepEqual(partialPlan.missingPaths, []);
	t.is(partialPlan.references.length, 1);
	const partiallyUndone = applyUamTransaction(mergedReloaded, [
		{ kind: 'addResource', selector: { packageId: 'pkg001' }, resource: structuredClone(savedDupResource) },
		{
			kind: 'retargetResourceReferences',
			from: imgKeepSelector,
			to: imgDupSelector,
			paths: [partialTextPath],
			expectedReferenceCount: 1,
		},
	]);
	const partialMain = partiallyUndone.packages[0]!.resources.find((resource) => resource.id === 'cmp001')!;
	t.true(partialMain.kind === 'component');
	if (partialMain.kind !== 'component') return;
	const partialRich = partialMain.component.displayList.find((node) => node.id === 'nRich');
	t.true(partialRich?.kind === 'richText');
	if (partialRich?.kind === 'richText') {
		t.is(partialRich.text, 'A [img]ui://pkg001imgKeep[/img] and B [img]ui://pkg001imgDup[/img]');
	}
});

test('retargetResourceReferences enforces fail-closed guards for .fnt glyphs, unhydrated .fnt, same-package slots, kinds, branches, and counts', (t) => {
	const base = createRichReferenceProject();
	const before = structuredClone(base);

	// 1. Cross-package retarget rejected on same-package-only slots (font texture, hitTest, requireIds, excludedResourceIds)
	const crossIssues = validateTransactionSupport(base, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'imgDup' },
			to: { packageId: 'pkg002', resourceId: 'imgPkg2' },
		},
	]);
	t.true(crossIssues.some((issue) => issue.code === 'invalid_resource_reference'));

	// 2. Kind mismatch rejected
	const kindIssues = validateTransactionSupport(base, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'imgDup' },
			to: { packageId: 'pkg001', resourceId: 'sndKeep' },
		},
	]);
	t.true(kindIssues.some((issue) => issue.code === 'invalid_resource_payload'));

	// 3. Branch mismatch rejected
	const branched = structuredClone(base);
	branched.branches = ['en'];
	branched.packages[0]!.branchNames = ['en'];
	branched.packages[0]!.resources.push(createImage('imgEn', 'en.png', '/images', 'en'));
	const branchIssues = validateTransactionSupport(branched, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'imgDup' },
			to: { packageId: 'pkg001', resourceId: 'imgEn' },
		},
	]);
	t.true(branchIssues.some((issue) => issue.code === 'unsupported_resource_mutation'));

	// 4. Stale expectedReferenceCount & invalid paths rejected
	const countIssues = validateTransactionSupport(base, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'imgDup' },
			to: { packageId: 'pkg001', resourceId: 'imgKeep' },
			expectedReferenceCount: 1,
		},
	]);
	t.true(countIssues.some((issue) => issue.code === 'invalid_resource_payload'));
	const missingPathIssues = validateTransactionSupport(base, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'imgDup' },
			to: { packageId: 'pkg001', resourceId: 'imgKeep' },
			paths: ['packages.pkg001.resources.cmp001.component.displayList.missing.resource'],
		},
	]);
	t.true(missingPathIssues.some((issue) => issue.code === 'invalid_resource_reference'));

	// 5. Same-package text bitmap font .fnt glyph img= reference IS retargetable (immutably),
	//    while cross-package retargeting fails closed due to samePackageOnly.
	const withGlyphFont = structuredClone(base);
	const fntResource = withGlyphFont.packages[0]!.resources.find((resource) => resource.id === 'fntTex')!;
	if (fntResource.kind !== 'font') throw new Error('Expected font');
	const originalGlyphBytes = new Uint8Array(GLYPH_FNT);
	fntResource.sourceBytes = originalGlyphBytes;
	const glyphRefs = collectInboundResourceReferences(withGlyphFont, { packageId: 'pkg001', resourceId: 'imgDup' });
	const glyphSite = glyphRefs.references.find((entry) => entry.kind === 'bitmapFontGlyph');
	t.truthy(glyphSite);
	t.true(glyphSite?.retargetable);
	t.true(glyphSite?.samePackageOnly);
	const retargetedGlyph = applyUamTransaction(withGlyphFont, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'imgDup' },
			to: { packageId: 'pkg001', resourceId: 'imgKeep' },
			paths: [glyphSite!.path],
		},
	]);
	const updatedFnt = retargetedGlyph.packages[0]!.resources.find((resource) => resource.id === 'fntTex')!;
	if (updatedFnt.kind !== 'font' || !(updatedFnt.sourceBytes instanceof Uint8Array)) {
		throw new Error('Expected hydrated font');
	}
	t.not(updatedFnt.sourceBytes, originalGlyphBytes);
	t.true(new TextDecoder().decode(originalGlyphBytes).includes('img=imgDup'));
	t.true(new TextDecoder().decode(updatedFnt.sourceBytes).includes('img=imgKeep'));
	t.false(new TextDecoder().decode(updatedFnt.sourceBytes).includes('img=imgDup'));
	// Cross-package glyph retarget still fails closed
	const crossPkgGlyphIssues = validateTransactionSupport(withGlyphFont, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'imgDup' },
			to: { packageId: 'pkg002', resourceId: 'imgPkg2' },
			paths: [glyphSite!.path],
		},
	]);
	t.true(crossPkgGlyphIssues.some((issue) => issue.code === 'invalid_resource_reference'));

	// 6. Unhydrated .fnt fails closed with unavailable_resource_source_bytes on full image retarget
	const withUnhydratedFont = structuredClone(base);
	const unhydratedFnt = withUnhydratedFont.packages[0]!.resources.find((resource) => resource.id === 'fntTex')!;
	if (unhydratedFnt.kind !== 'font') throw new Error('Expected font');
	unhydratedFnt.sourceBytes = undefined;
	const uninspected = collectInboundResourceReferences(withUnhydratedFont, {
		packageId: 'pkg001',
		resourceId: 'imgDup',
	});
	t.deepEqual(uninspected.uninspectedBitmapFonts, [{ packageId: 'pkg001', resourceId: 'fntTex' }]);
	const unhydratedIssues = validateTransactionSupport(withUnhydratedFont, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'imgDup' },
			to: { packageId: 'pkg001', resourceId: 'imgKeep' },
		},
	]);
	t.true(unhydratedIssues.some((issue) => issue.code === 'unavailable_resource_source_bytes'));
	t.deepEqual(base, before);
});

test('retargetResourceReferences projects preceding property/settings updates sequentially in the same batch', (t) => {
	const project = createRichReferenceProject();
	// Add a third sound sndThird and a second bitmap font fntKeep so we can test A -> B -> C in one batch.
	project.packages[0]!.resources.push(
		{
			kind: 'sound',
			id: 'sndThird',
			name: 'click_third.wav',
			path: '/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			fileName: 'click_third.wav',
			sourceBytes: new Uint8Array(TINY_WAV),
		},
		{
			kind: 'font',
			id: 'fntKeep',
			name: 'KeepFont.fnt',
			path: '/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			fileName: 'KeepFont.fnt',
			font: {
				textureId: 'imgKeep',
				renderMode: '',
				samplePointSize: 0,
				ttf: false,
				tint: false,
				autoScale: false,
				hasChannel: false,
				fontSize: 0,
				xAdvance: 0,
				lineHeight: 0,
			},
			sourceBytes: new Uint8Array(CLEAN_FNT),
		},
		{
			kind: 'font',
			id: 'fntThird',
			name: 'ThirdFont.fnt',
			path: '/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			fileName: 'ThirdFont.fnt',
			font: {
				textureId: '',
				renderMode: '',
				samplePointSize: 0,
				ttf: false,
				tint: false,
				autoScale: false,
				hasChannel: false,
				fontSize: 0,
				xAdvance: 0,
				lineHeight: 0,
			},
			sourceBytes: new Uint8Array(CLEAN_FNT),
		},
	);
	const normalized = normalizeUamProject(project);

	// 1. setComponentProps updates cmpKeep.sound -> sndKeep, then retargetResourceReferences(sndKeep -> sndThird) sees 1 ref
	const compBatch: UamTransactionOperation[] = [
		{
			kind: 'setComponentProps',
			selector: { packageId: 'pkg001', componentResourceId: 'cmpKeep' },
			props: {
				properties: {
					...createDefaultUamComponentProperties(),
					sound: 'ui://pkg001sndKeep',
				},
			},
		},
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'sndKeep' },
			to: { packageId: 'pkg001', resourceId: 'sndThird' },
			expectedReferenceCount: 1,
		},
	];
	t.deepEqual(validateTransactionSupport(normalized, compBatch), []);
	const compApplied = applyUamTransaction(normalized, compBatch);
	const cmpKeepAfter = compApplied.packages[0]!.resources.find((r) => r.id === 'cmpKeep')!;
	t.true(cmpKeepAfter.kind === 'component' && cmpKeepAfter.component.properties.sound === 'ui://pkg001sndThird');

	// Stale expectedReferenceCount: 0 MUST fail preflight because the preceding setComponentProps added a reference to sndKeep
	const staleZeroIssues = validateTransactionSupport(normalized, [
		compBatch[0]!,
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'sndKeep' },
			to: { packageId: 'pkg001', resourceId: 'sndThird' },
			expectedReferenceCount: 0,
		},
	]);
	t.true(staleZeroIssues.some((issue) => issue.code === 'invalid_resource_payload'));

	// 2. setFontResourceProps updates fntThird.textureId -> imgKeep, then retargetResourceReferences sees the new ref
	const fontBeforeCount = collectInboundResourceReferences(normalized, {
		packageId: 'pkg001',
		resourceId: 'imgKeep',
	}).references.length;
	const fontBatch: UamTransactionOperation[] = [
		{
			kind: 'setFontResourceProps',
			selector: { packageId: 'pkg001', resourceId: 'fntThird' },
			props: { textureId: 'imgKeep' },
		},
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'imgKeep' },
			to: { packageId: 'pkg001', resourceId: 'imgDup' },
			expectedReferenceCount: fontBeforeCount + 1,
		},
	];
	t.deepEqual(validateTransactionSupport(normalized, fontBatch), []);
	const fontApplied = applyUamTransaction(normalized, fontBatch);
	const fntThirdAfter = fontApplied.packages[0]!.resources.find((r) => r.id === 'fntThird')!;
	t.true(fntThirdAfter.kind === 'font' && fntThirdAfter.font.textureId === 'imgDup');

	// 3. updateProjectSettings updates settings.common.font -> fntKeep, then retargetResourceReferences(fntKeep -> fntThird) sees it
	const settingsBatch: UamTransactionOperation[] = [
		{
			kind: 'updateProjectSettings',
			settings: {
				...structuredClone(normalized.settings),
				common: {
					...structuredClone(normalized.settings.common),
					font: 'ui://pkg001fntKeep',
					fontScheme: ['Default ui://pkg001fntKeep'],
				},
			},
		},
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'fntKeep' },
			to: { packageId: 'pkg001', resourceId: 'fntThird' },
			expectedReferenceCount: 2,
		},
	];
	t.deepEqual(validateTransactionSupport(normalized, settingsBatch), []);
	const settingsApplied = applyUamTransaction(normalized, settingsBatch);
	t.is(settingsApplied.settings.common?.font, 'ui://pkg001fntThird');
	t.deepEqual(settingsApplied.settings.common?.fontScheme, ['Default ui://pkg001fntThird']);

	// 4. updatePackageSettings adds imgKeep to excludedResourceIds, then retargetResourceReferences sees the extra ref
	const pkgPublish = structuredClone(normalized.packages[0]!.publish!);
	const pkgBatch: UamTransactionOperation[] = [
		{
			kind: 'updatePackageSettings',
			selector: { packageId: 'pkg001' },
			settings: {
				compressPNG: normalized.packages[0]!.compressPNG,
				jpegQuality: normalized.packages[0]!.jpegQuality,
				publish: { ...pkgPublish, excludedResourceIds: ['imgKeep'] },
			},
		},
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'imgKeep' },
			to: { packageId: 'pkg001', resourceId: 'imgDup' },
			expectedReferenceCount: fontBeforeCount + 1,
		},
	];
	t.deepEqual(validateTransactionSupport(normalized, pkgBatch), []);
	const pkgApplied = applyUamTransaction(normalized, pkgBatch);
	t.deepEqual(pkgApplied.packages[0]!.publish?.excludedResourceIds, ['imgDup']);
});

test('resource-references covers settings.common.font/fontScheme and embedded UBB in tooltips, titles, and list items', async (t) => {
	const project = createRichReferenceProject();
	project.packages[0]!.resources.push({
		kind: 'font',
		id: 'fntKeep',
		name: 'HudFontKeep.fnt',
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		fileName: 'HudFontKeep.fnt',
		font: {
			textureId: 'imgKeep',
			renderMode: '',
			samplePointSize: 0,
			ttf: false,
			tint: false,
			autoScale: false,
			hasChannel: false,
			fontSize: 0,
			xAdvance: 0,
			lineHeight: 0,
		},
		sourceBytes: new Uint8Array(CLEAN_FNT),
	});
	project.settings.common = {
		...project.settings.common,
		font: 'ui://pkg001fntTex',
		fontScheme: ['MainFont ui://pkg001fntTex', 'SystemArial Arial'],
	};

	const main = project.packages[0]!.resources.find((r) => r.id === 'cmp001')!;
	if (main.kind !== 'component') throw new Error('Expected cmp001');
	// Embedded UBB in tooltips, listItem.title/selectedTitle, and instanceProperties.title/selectedTitle
	const listNode = main.component.displayList.find((n) => n.id === 'nList')!;
	if (listNode.kind !== 'list') throw new Error('Expected nList');
	listNode.tooltips = 'Tip [img]ui://pkg001imgDup[/img]';
	listNode.listItems[0]!.title = 'Item [img]ui://pkg001imgDup[/img]';
	listNode.listItems[0]!.selectedTitle = 'Sel [img]ui://pkg001imgDup[/img]';

	const compInst = main.component.displayList.find((n) => n.id === 'nCompInst')!;
	if (compInst.kind !== 'component' || compInst.instanceProperties?.extensionType !== 'Button') {
		throw new Error('Expected Button nCompInst');
	}
	compInst.instanceProperties.title = 'Click [img]ui://pkg001imgDup[/img]';
	compInst.instanceProperties.selectedTitle = 'Active [img]ui://pkg001imgDup[/img]';

	const normalized = normalizeUamProject(project);

	// 1. Atomic bitmap-font merge including settings.common.font & fontScheme
	const fntRefs = collectInboundResourceReferences(normalized, { packageId: 'pkg001', resourceId: 'fntTex' });
	t.deepEqual(
		fntRefs.references.map((entry) => entry.path),
		['settings.common.font', 'settings.common.fontScheme[0][0]'],
	);
	const mergedFonts = applyUamTransaction(normalized, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'fntTex' },
			to: { packageId: 'pkg001', resourceId: 'fntKeep' },
			expectedReferenceCount: 2,
		},
		{
			kind: 'removeResource',
			selector: { packageId: 'pkg001', resourceId: 'fntTex' },
		},
	]);
	t.is(mergedFonts.settings.common?.font, 'ui://pkg001fntKeep');
	t.deepEqual(mergedFonts.settings.common?.fontScheme, ['MainFont ui://pkg001fntKeep', 'SystemArial Arial']);

	// 2. Embedded UBB in tooltips, list item titles, and component instance titles are retargeted cleanly
	const imgRefs = collectInboundResourceReferences(mergedFonts, { packageId: 'pkg001', resourceId: 'imgDup' });
	const paths = new Set(imgRefs.references.map((entry) => entry.path));
	t.true(paths.has('packages.pkg001.resources.cmp001.component.displayList.nList.tooltips[0]'));
	t.true(paths.has('packages.pkg001.resources.cmp001.component.displayList.nList.listItems[0].title[0]'));
	t.true(paths.has('packages.pkg001.resources.cmp001.component.displayList.nList.listItems[0].selectedTitle[0]'));
	t.true(paths.has('packages.pkg001.resources.cmp001.component.displayList.nCompInst.instanceProperties.title[0]'));
	t.true(
		paths.has(
			'packages.pkg001.resources.cmp001.component.displayList.nCompInst.instanceProperties.selectedTitle[0]',
		),
	);

	const mergedAll = applyUamTransaction(mergedFonts, [
		{
			kind: 'retargetResourceReferences',
			from: { packageId: 'pkg001', resourceId: 'imgDup' },
			to: { packageId: 'pkg001', resourceId: 'imgKeep' },
			expectedReferenceCount: imgRefs.references.length,
		},
		{
			kind: 'removeResource',
			selector: { packageId: 'pkg001', resourceId: 'imgDup' },
		},
	]);
	const reloaded = await roundTripCommittedProject(mergedAll);
	const reloadedMain = reloaded.packages[0]!.resources.find((r) => r.id === 'cmp001')!;
	t.true(reloadedMain.kind === 'component');
	if (reloadedMain.kind !== 'component') return;
	const reloadedList = reloadedMain.component.displayList.find((n) => n.id === 'nList')!;
	const reloadedInst = reloadedMain.component.displayList.find((n) => n.id === 'nCompInst')!;
	t.is(reloadedList.tooltips, 'Tip [img]ui://pkg001imgKeep[/img]');
	t.true(reloadedList.kind === 'list');
	if (reloadedList.kind === 'list') {
		t.is(reloadedList.listItems[0]?.title, 'Item [img]ui://pkg001imgKeep[/img]');
		t.is(reloadedList.listItems[0]?.selectedTitle, 'Sel [img]ui://pkg001imgKeep[/img]');
	}
	t.true(reloadedInst.kind === 'component' && reloadedInst.instanceProperties?.extensionType === 'Button');
	if (reloadedInst.kind === 'component' && reloadedInst.instanceProperties?.extensionType === 'Button') {
		t.is(reloadedInst.instanceProperties.title, 'Click [img]ui://pkg001imgKeep[/img]');
		t.is(reloadedInst.instanceProperties.selectedTitle, 'Active [img]ui://pkg001imgKeep[/img]');
	}
});
