import test from 'ava';
import {
	ProjectReader,
	ProjectWriter,
	deriveFontMetadataFromFnt,
	deriveMovieClipModelFromJta,
	encodeJta,
	formatFnt,
	isBinaryFnt,
	parseFnt,
	parseFntBinary,
	parseFntSource,
	parseJta,
	type FileSystem,
} from '../src/index.js';
import {
	UamTransactionError,
	applyUamTransaction,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	liftDocumentToUamProject,
	materializeUamProject,
	staleSourceFiles,
	validateTransactionSupport,
	validateUamProject,
	type UamProject,
	type UamTransactionOperation,
} from '../src/uam/index.js';

// Minimal valid 1x1 RGBA PNG
const TINY_PNG = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
	0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49,
	0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00,
	0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

// Minimal valid 1x1 baseline JPEG (SOI + SOF0 1x1 + EOI)
const TINY_JPEG = new Uint8Array([
	0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9,
]);

function createMemoryFs(initial: Record<string, string | Uint8Array>): {
	fs: FileSystem;
	files: Map<string, string | Uint8Array>;
} {
	const files = new Map<string, string | Uint8Array>();
	const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '') || '/';
	for (const [k, v] of Object.entries(initial)) {
		files.set(norm(k), v);
	}
	const fs: FileSystem = {
		join: (...parts) => norm(parts.filter(Boolean).join('/')),
		dirname: (p) => {
			const n = norm(p);
			const idx = n.lastIndexOf('/');
			return idx <= 0 ? '' : n.slice(0, idx);
		},
		async exists(p) {
			const target = norm(p);
			if (files.has(target)) return true;
			const prefix = `${target}/`;
			for (const key of files.keys()) {
				if (key.startsWith(prefix)) return true;
			}
			return false;
		},
		async readdir(dir) {
			const target = norm(dir);
			const prefix = target === '/' || target === '' ? '' : `${target}/`;
			const entries = new Set<string>();
			let matched = false;
			for (const key of files.keys()) {
				const cleanKey = key.startsWith('/') ? key.slice(1) : key;
				const cleanPrefix = prefix.startsWith('/') ? prefix.slice(1) : prefix;
				if (!cleanPrefix || cleanKey.startsWith(cleanPrefix)) {
					const rest = cleanKey.slice(cleanPrefix.length);
					if (!rest) continue;
					matched = true;
					entries.add(rest.split('/')[0]!);
				}
			}
			if (!matched && target !== '' && target !== '/') {
				const err = new Error(`ENOENT: ${dir}`) as Error & { code: string };
				err.code = 'ENOENT';
				throw err;
			}
			return [...entries];
		},
		async readFile(p) {
			const val = files.get(norm(p));
			if (val === undefined) {
				const err = new Error(`ENOENT: ${p}`) as Error & { code: string };
				err.code = 'ENOENT';
				throw err;
			}
			return typeof val === 'string' ? val : new TextDecoder().decode(val);
		},
		async readFileRaw(p) {
			const val = files.get(norm(p));
			if (val === undefined) {
				const err = new Error(`ENOENT: ${p}`) as Error & { code: string };
				err.code = 'ENOENT';
				throw err;
			}
			return typeof val === 'string' ? new TextEncoder().encode(val) : new Uint8Array(val);
		},
		async writeFile(p, content) {
			files.set(norm(p), content);
		},
		async writeFileRaw(p, data) {
			files.set(norm(p), new Uint8Array(data));
		},
		async mkdir() {},
		async stat(p) {
			const target = norm(p);
			if (files.has(target)) return { isDirectory: () => false };
			const prefix = `${target}/`;
			for (const key of files.keys()) {
				if (key.startsWith(prefix)) return { isDirectory: () => true };
			}
			const err = new Error(`ENOENT: ${p}`) as Error & { code: string };
			err.code = 'ENOENT';
			throw err;
		},
	};
	return { fs, files };
}

function buildBinaryBmfV3(fontName: string, size: number, lineHeight: number): Uint8Array {
	const nameBytes = new TextEncoder().encode(`${fontName}\0`);
	const infoSize = 14 + nameBytes.byteLength;
	const commonSize = 15;
	const pageBytes = new TextEncoder().encode('atlas.png\0');
	const charSize = 20;
	const total = 4 + (5 + infoSize) + (5 + commonSize) + (5 + pageBytes.byteLength) + (5 + charSize);
	const out = new Uint8Array(total);
	const view = new DataView(out.buffer);
	let o = 0;
	out.set([0x42, 0x4d, 0x46, 0x03], o);
	o += 4;
	// Block 1: info
	view.setUint8(o++, 1);
	view.setUint32(o, infoSize, true);
	o += 4;
	view.setInt16(o, -size, true);
	out.set(nameBytes, o + 14);
	o += infoSize;
	// Block 2: common
	view.setUint8(o++, 2);
	view.setUint32(o, commonSize, true);
	o += 4;
	view.setUint16(o, lineHeight, true);
	o += commonSize;
	// Block 3: pages
	view.setUint8(o++, 3);
	view.setUint32(o, pageBytes.byteLength, true);
	o += 4;
	out.set(pageBytes, o);
	o += pageBytes.byteLength;
	// Block 4: chars (1 glyph: 'A' = 65, chnl = 4)
	view.setUint8(o++, 4);
	view.setUint32(o, charSize, true);
	o += 4;
	view.setUint32(o, 65, true);
	view.setUint16(o + 4, 2, true);
	view.setUint16(o + 6, 4, true);
	view.setUint16(o + 8, 12, true);
	view.setUint16(o + 10, 16, true);
	view.setInt16(o + 12, 1, true);
	view.setInt16(o + 14, 2, true);
	view.setInt16(o + 16, 14, true);
	view.setUint8(o + 19, 4);
	return out;
}

function createSampleUamProject(): UamProject {
	const defaultProps = createDefaultUamComponentProperties();
	return {
		projectId: 'proj001',
		projectType: 0,
		version: '3.0',
		branches: ['mobile'],
		settings: { publish: {}, common: {}, adaptation: {}, customProperties: {}, i18n: { langFiles: [] } },
		packages: [
			{
				id: 'pkg001',
				name: 'Main',
				compressPNG: false,
				jpegQuality: 80,
				publish: {
					name: 'Main',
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
					excludedResourceIds: [],
				},
				branchNames: ['mobile'],
				folders: [{ branch: '', path: '/icons/', favorite: false, atlas: '' }],
				resources: [
					{
						kind: 'image',
						id: 'img001',
						name: 'bg',
						fileName: 'bg.jpg',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [''],
						dimensions: { width: 1, height: 1 },
						sourceBytes: new Uint8Array(TINY_JPEG),
						sourcePath: '/bg.jpg',
						image: createDefaultUamImageResourceProperties(),
					},
					{
						kind: 'image',
						id: 'img_mob',
						name: 'mob',
						fileName: 'mob.png',
						path: '/',
						exported: false,
						favorite: false,
						branch: 'mobile',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						sourceBytes: new Uint8Array(TINY_PNG),
						sourcePath: '/mob.png',
						image: createDefaultUamImageResourceProperties(),
					},
					{
						kind: 'font',
						id: 'fnt001',
						name: 'score',
						fileName: 'score.fnt',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [''],
						sourceBytes: new TextEncoder().encode(
							'info face="Score" size=24 colored=true resizable=true\ncommon lineHeight=28 xadvance=12\nchar id=48 x=0 y=0 width=10 height=20 xoffset=0 yoffset=0 xadvance=12\n',
						),
						sourcePath: '/score.fnt',
						font: {
							textureId: 'img001',
							renderMode: '',
							samplePointSize: 0,
							ttf: true,
							tint: true,
							autoScale: true,
							hasChannel: false,
							fontSize: 24,
							xAdvance: 12,
							lineHeight: 28,
						},
					},
					{
						kind: 'spine',
						id: 'spn001',
						name: 'hero',
						file: 'hero.skel',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [''],
						dimensions: { width: 64, height: 64 },
						sourceBytes: new Uint8Array([1, 2, 3]),
						sourcePath: '/hero.skel',
						skeleton: { requireIds: ['img001'], atlasNames: ['hero.atlas'], anchorX: 0.5, anchorY: 0.5 },
					},
					{
						kind: 'component',
						id: 'cmp002',
						name: 'Btn',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [''],
						component: {
							size: { width: 120, height: 48 },
							properties: { ...structuredClone(defaultProps), extensionType: 'Button' },
							customData: '',
							displayList: [],
							controllers: [],
							transitions: [],
						},
					},
					{
						kind: 'component',
						id: 'cmp001',
						name: 'Root',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [''],
						component: {
							size: { width: 400, height: 300 },
							properties: structuredClone(defaultProps),
							customData: '',
							displayList: [
								{
									kind: 'component',
									id: 'n1',
									name: 'confirmBtn',
									position: { x: 10, y: 20 },
									size: { width: 120, height: 48 },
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
									gears: [
										{
											kind: 'look',
											name: '',
											controllerName: 'state',
											condition: '',
											positionsInPercent: false,
											defaultValue: { alpha: 1, rotation: 0, grayed: false, touchable: true },
											states: [
												{
													pageId: '0',
													value: { alpha: 0.5, rotation: 0, grayed: false, touchable: true },
												},
											],
											tween: false,
											easeType: 5,
											tweenDuration: 0.3,
											tweenDelay: 0,
											customEasePath: '',
										},
									],
									resource: { packageId: 'pkg001', resourceId: 'cmp002' },
									instanceProperties: {
										extensionType: 'Button',
										title: 'Old',
										selectedTitle: 'Sel',
										icon: 'ui://pkg001img001',
										selectedIcon: '',
										titleColor: '#ffffff',
										titleFontSize: 18,
										controller: '',
										page: '',
										checked: true,
										sound: '',
										soundVolumeScale: 1,
									},
								},
							],
							controllers: [
								{
									name: 'state',
									selectedIndex: 0,
									autoRadioGroupDepth: false,
									alias: '',
									exported: false,
									homePageType: 'default',
									homePage: '',
									pages: [
										{ id: '0', name: 'up', remark: '' },
										{ id: '1', name: 'down', remark: '' },
									],
									actions: [],
								},
							],
							transitions: [],
						},
					},
				],
			},
			{
				id: 'pkg002',
				name: 'Consumer',
				compressPNG: false,
				jpegQuality: 80,
				publish: null,
				branchNames: [],
				folders: [],
				resources: [
					{
						kind: 'component',
						id: 'cmp_ext',
						name: 'ExtView',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 200, height: 200 },
							properties: structuredClone(defaultProps),
							customData: '',
							displayList: [
								{
									kind: 'component',
									id: 'n0',
									name: 'extBtn',
									position: { x: 0, y: 0 },
									size: { width: 120, height: 48 },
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
									resource: { packageId: 'pkg001', resourceId: 'cmp002' },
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

test('#212: ProjectReader supports AbortSignal and shouldAbortOnError fail-fast propagation', async (t) => {
	const { fs } = createMemoryFs({
		'/proj/demo.fairy': '<projectDescription id="p1" type="Unity" version="3.0"/>',
		'/proj/assets/Main/package.xml':
			'<packageDescription id="pkg1"><resources><image id="i1" name="a.png" path="/"/><component id="c1" name="Comp.xml" path="/"/></resources></packageDescription>',
		'/proj/assets/Main/a.png': TINY_PNG,
		'/proj/assets/Main/Comp.xml': '<component size="100,100"><displayList/></component>',
	});

	// 1. Pre-aborted signal immediately rejects both read() and readDetailed()
	const preAborted = new AbortController();
	preAborted.abort(new Error('cancelled before start'));
	await t.throwsAsync(() => new ProjectReader(fs).readDetailed('/proj/demo.fairy', { signal: preAborted.signal }), {
		message: /cancelled before start/,
	});

	// 2. Mid-flight abort during hydration propagates without being swallowed as unreadable_source
	const midAbort = new AbortController();
	let existsAfterAbort = false;
	const abortingFs: FileSystem = {
		...fs,
		async exists(p) {
			if (midAbort.signal.aborted) existsAfterAbort = true;
			return fs.exists(p);
		},
		async readFileRaw(_p) {
			midAbort.abort(new Error('budget exceeded'));
			throw new Error('budget exceeded');
		},
	};
	await t.throwsAsync(
		() =>
			new ProjectReader(abortingFs).readDetailed('/proj/demo.fairy', {
				hydrateResourceBytes: true,
				signal: midAbort.signal,
			}),
		{ message: /budget exceeded/ },
	);
	t.false(existsAfterAbort);

	// 3. shouldAbortOnError propagates fatal host policy errors from component/hydration reads
	class PolicyDeniedError extends Error {
		readonly code = 'POLICY_DENIED';
	}
	const policyFs: FileSystem = {
		...fs,
		async readFile(p) {
			if (p.endsWith('Comp.xml')) throw new PolicyDeniedError('path denied by host policy');
			return fs.readFile(p);
		},
	};
	await t.throwsAsync(
		() =>
			new ProjectReader(policyFs).readDetailed('/proj/demo.fairy', {
				shouldAbortOnError: (err) => err instanceof PolicyDeniedError,
			}),
		{ instanceOf: PolicyDeniedError },
	);

	// Without shouldAbortOnError, readDetailed keeps backward-compatible diagnostic downgrade
	const downgraded = await new ProjectReader(policyFs).readDetailed('/proj/demo.fairy');
	t.truthy(downgraded.document);
	t.false(downgraded.complete);
	t.true(downgraded.diagnostics.some((d) => d.code === 'invalid_component_xml'));
});

test('#210 Track 1: encodeJta round-trips with parseJta and deduplicates identical textures', (t) => {
	const encoded = encodeJta({
		boundsWidth: 64,
		boundsHeight: 48,
		intervalMs: 84, // ~2 ticks at 24fps
		repeatDelayMs: 125, // ~3 ticks at 24fps
		swing: true,
		deduplicateTextures: true,
		frames: [
			{ rectX: 2, rectY: 4, rectWidth: 32, rectHeight: 24, delay: 0, texture: TINY_PNG },
			{ rectX: 4, rectY: 6, rectWidth: 32, rectHeight: 24, delay: 2, texture: new Uint8Array(TINY_PNG) },
			{ rectX: 0, rectY: 0, rectWidth: 0, rectHeight: 0, delay: 1, texture: null },
		],
	});

	const parsed = parseJta(encoded);
	t.is(parsed.version, 102);
	t.is(parsed.fps, 24);
	t.is(parsed.boundsWidth, 64);
	t.is(parsed.boundsHeight, 48);
	t.true(parsed.swing);
	t.is(parsed.frames.length, 3);
	t.is(parsed.textures.length, 1); // deduplicated!
	t.is(parsed.frames[0]!.textureIndex, 0);
	t.is(parsed.frames[1]!.textureIndex, 0);
	t.is(parsed.frames[2]!.textureIndex, -1);

	const derived = deriveMovieClipModelFromJta(encoded);
	t.deepEqual(derived.dimensions, { width: 64, height: 48 });
	t.is(derived.frames.length, 3);
	t.true(derived.swing);
});

test('#210 Track 1: shared .fnt text/binary parsers and formatter round-trip cleanly', (t) => {
	const formatted = formatFnt({
		face: 'HudFont',
		fontSize: 32,
		lineHeight: 36,
		xadvance: 16,
		colored: true,
		resizable: true,
		pages: ['hud_0.png'],
		glyphs: [
			{ charId: 48, x: 0, y: 0, width: 14, height: 28, xoffset: 1, yoffset: 2, xadvance: 16, channel: 15 },
			{ charId: 49, x: 16, y: 0, width: 12, height: 28, xoffset: 0, yoffset: 2, xadvance: 14, channel: 4 },
		],
	});
	const parsedText = parseFnt(formatted);
	t.true(parsedText.hasFace);
	t.true(parsedText.colored);
	t.true(parsedText.resizable);
	t.true(parsedText.hasChannel);
	t.is(parsedText.fontSize, 32);
	t.is(parsedText.lineHeight, 36);
	t.is(parsedText.xadvance, 16);
	t.deepEqual(parsedText.pages, ['hud_0.png']);
	t.is(parsedText.glyphs.length, 2);

	const binaryBytes = buildBinaryBmfV3('BinFont', 40, 44);
	t.true(isBinaryFnt(binaryBytes));
	const parsedBin = parseFntBinary(binaryBytes);
	t.true(parsedBin.hasFace);
	t.true(parsedBin.hasChannel);
	t.is(parsedBin.fontSize, 40);
	t.is(parsedBin.lineHeight, 44);
	t.deepEqual(parsedBin.pages, ['atlas.png']);
	t.is(parsedBin.glyphs.length, 1);
	t.is(parsedBin.glyphs[0]!.charId, 65);

	const derivedBin = deriveFontMetadataFromFnt(binaryBytes);
	t.deepEqual(derivedBin, {
		ttf: true,
		tint: true,
		autoScale: false,
		hasChannel: true,
		fontSize: 40,
		xAdvance: 0,
		lineHeight: 44,
	});
	t.deepEqual(parseFntSource(binaryBytes), parsedBin);
});

test('#205 Phase A: .fnt auto-derivation, setSkeletonResourceProps, and image format migration', async (t) => {
	const baseline = createSampleUamProject();

	// 1. Replacing .fnt bytes auto-derives metrics while preserving textureId
	const updatedFnt = formatFnt({
		face: 'ScoreV2',
		fontSize: 42,
		lineHeight: 48,
		xadvance: 20,
		colored: false,
		resizable: true,
		glyphs: [{ charId: 48, x: 0, y: 0, width: 18, height: 40, xadvance: 20, channel: 2 }],
	});
	const afterFnt = applyUamTransaction(baseline, [
		{
			kind: 'replaceResourceBytes',
			selector: { packageId: 'pkg001', resourceId: 'fnt001' },
			sourceBytes: new TextEncoder().encode(updatedFnt),
		},
	]);
	const fntRes = afterFnt.packages[0]!.resources.find((r) => r.id === 'fnt001');
	t.is(fntRes?.kind, 'font');
	if (fntRes?.kind === 'font') {
		t.is(fntRes.font.textureId, 'img001');
		t.is(fntRes.font.fontSize, 42);
		t.is(fntRes.font.lineHeight, 48);
		t.is(fntRes.font.xAdvance, 20);
		t.is(fntRes.font.tint, false);
		t.is(fntRes.font.autoScale, true);
		t.is(fntRes.font.hasChannel, true);
	}

	// 2. setSkeletonResourceProps updates dimensions, anchor, requireIds, atlasNames & validates requireIds
	const badSkeletonIssues = validateTransactionSupport(baseline, [
		{
			kind: 'setSkeletonResourceProps',
			selector: { packageId: 'pkg001', resourceId: 'spn001' },
			props: { requireIds: ['missing_id'] },
		},
	]);
	t.true(badSkeletonIssues.some((issue) => issue.code === 'invalid_resource_reference'));

	const afterSkeleton = applyUamTransaction(baseline, [
		{
			kind: 'setSkeletonResourceProps',
			selector: { packageId: 'pkg001', resourceId: 'spn001' },
			props: {
				dimensions: { width: 256, height: 192 },
				anchorX: 0.25,
				anchorY: 0.75,
				requireIds: ['img001'],
				atlasNames: ['hero_v2.atlas'],
			},
		},
	]);
	const spnRes = afterSkeleton.packages[0]!.resources.find((r) => r.id === 'spn001');
	t.is(spnRes?.kind, 'spine');
	if (spnRes?.kind === 'spine') {
		t.deepEqual(spnRes.dimensions, { width: 256, height: 192 });
		t.is(spnRes.skeleton.anchorX, 0.25);
		t.is(spnRes.skeleton.anchorY, 0.75);
		t.deepEqual(spnRes.skeleton.atlasNames, ['hero_v2.atlas']);
	}

	// Round-trip through ProjectWriter + ProjectReader with hydration
	const { fs } = createMemoryFs({});
	const doc = materializeUamProject(afterSkeleton);
	await new ProjectWriter(fs).write(doc, '/rt/demo.fairy');
	const reloaded = await new ProjectReader(fs).read('/rt/demo.fairy', { hydrateResourceBytes: true });
	const lifted = liftDocumentToUamProject(reloaded);
	const reloadedSpn = lifted.packages[0]!.resources.find((r) => r.id === 'spn001');
	t.deepEqual(reloadedSpn?.kind === 'spine' ? reloadedSpn.dimensions : null, { width: 256, height: 192 });
	t.deepEqual(reloadedSpn?.kind === 'spine' ? reloadedSpn.skeleton.atlasNames : null, ['hero_v2.atlas']);
	t.false(reloadedSpn !== undefined && Object.hasOwn(reloadedSpn, 'metadata'));

	// Phase B: validateUamProject rejects malformed font/skeleton property snapshots without metadata fallback
	const badFontProject = structuredClone(baseline);
	const badFont = badFontProject.packages[0]!.resources.find((r) => r.id === 'fnt001');
	if (badFont?.kind === 'font') (badFont.font as unknown as { fontSize: number }).fontSize = Number.NaN;
	t.true(validateUamProject(badFontProject).some((issue) => issue.path.endsWith('.font')));

	const badSkeletonProject = structuredClone(baseline);
	const badSpn = badSkeletonProject.packages[0]!.resources.find((r) => r.id === 'spn001');
	if (badSpn?.kind === 'spine')
		(badSpn.skeleton as unknown as { anchorX: number }).anchorX = Number.POSITIVE_INFINITY;
	t.true(validateUamProject(badSkeletonProject).some((issue) => issue.path.endsWith('.skeleton')));

	// 3. replaceResourceBytes with fileName migrates JPEG -> PNG atomically & queues old bg.jpg as stale
	const afterPng = applyUamTransaction(baseline, [
		{
			kind: 'replaceResourceBytes',
			selector: { packageId: 'pkg001', resourceId: 'img001' },
			sourceBytes: TINY_PNG,
			fileName: 'bg.png',
		},
	]);
	const imgRes = afterPng.packages[0]!.resources.find((r) => r.id === 'img001');
	t.is(imgRes?.kind, 'image');
	if (imgRes?.kind === 'image') {
		t.is(imgRes.fileName, 'bg.png');
		t.is(imgRes.name, 'bg');
		t.is(imgRes.sourcePath, '/bg.jpg');
	}
	const stale = staleSourceFiles(baseline, afterPng);
	t.true(stale.some((entry) => entry.packageName === 'Main' && entry.fileName === 'bg.jpg'));
});

test('#206: partial setComponentProps, partial componentInstanceProperties, and noopPolicy', (t) => {
	const baseline = createSampleUamProject();

	// 1. Partial setComponentProps.props.properties preserves untouched sibling fields
	const patchedComp = applyUamTransaction(baseline, [
		{
			kind: 'setComponentProps',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp002' },
			props: {
				properties: {
					pivot: { x: 0.5, y: 0.5 },
					downEffect: 2,
					downEffectValue: 0.95,
				},
			},
		},
	]);
	const btnComp = patchedComp.packages[0]!.resources.find((r) => r.id === 'cmp002');
	t.is(btnComp?.kind, 'component');
	if (btnComp?.kind === 'component') {
		t.deepEqual(btnComp.component.properties.pivot, { x: 0.5, y: 0.5 });
		t.is(btnComp.component.properties.downEffect, 2);
		t.is(btnComp.component.properties.downEffectValue, 0.95);
		t.is(btnComp.component.properties.extensionType, 'Button');
	}

	// 2. Partial setDisplayNodeProps.props.componentInstanceProperties preserves untouched fields
	const patchedNode = applyUamTransaction(baseline, [
		{
			kind: 'setDisplayNodeProps',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
			props: {
				componentInstanceProperties: { extensionType: 'Button', title: 'Confirm' },
			},
		},
	]);
	const rootComp = patchedNode.packages[0]!.resources.find((r) => r.id === 'cmp001');
	const n1 = rootComp?.kind === 'component' ? rootComp.component.displayList[0] : undefined;
	t.is(n1?.kind, 'component');
	if (n1?.kind === 'component' && n1.instanceProperties?.extensionType === 'Button') {
		t.is(n1.instanceProperties.title, 'Confirm');
		t.is(n1.instanceProperties.icon, 'ui://pkg001img001');
		t.is(n1.instanceProperties.checked, true);
		t.is(n1.instanceProperties.titleFontSize, 18);
	}

	// Switching extensionType with an incomplete payload is still rejected
	const badSwitch = validateTransactionSupport(baseline, [
		{
			kind: 'setDisplayNodeProps',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
			props: {
				componentInstanceProperties: { extensionType: 'Label', title: 'Incomplete' },
			},
		},
	]);
	t.true(badSwitch.some((issue) => issue.code === 'invalid_display_node_payload'));

	// 3. noopPolicy: 'error' rejects unchanged patches, 'ignore' allows them
	const noopOps: UamTransactionOperation[] = [
		{
			kind: 'setDisplayNodeProps',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
			props: { visible: true },
		},
		{
			kind: 'setResourceFolderAtlas',
			selector: { packageId: 'pkg001', path: '/icons/' },
			atlas: '',
		},
	];
	t.true(validateTransactionSupport(baseline, noopOps).some((i) => i.code === 'display_node_props_unchanged'));
	t.deepEqual(validateTransactionSupport(baseline, noopOps, { noopPolicy: 'ignore' }), []);
	t.notThrows(() => applyUamTransaction(baseline, noopOps, { noopPolicy: 'ignore' }));
});

test('#211: commit-boundary referential checks allow atomic re-add, mixed lifecycle batches, and controller replacement', (t) => {
	const baseline = createSampleUamProject();
	const pkg1Clone = structuredClone(baseline.packages[0]!);

	// 1. Atomic removePackage + addPackage (same ID) + setComponentProps in one batch succeeds
	const pkgReplaceOps: UamTransactionOperation[] = [
		{ kind: 'removePackage', selector: { packageId: 'pkg001' } },
		{ kind: 'addPackage', package: pkg1Clone, atIndex: 0 },
		{
			kind: 'setComponentProps',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp002' },
			props: { properties: { downEffect: 2 } },
		},
	];
	t.deepEqual(validateTransactionSupport(baseline, pkgReplaceOps), []);
	const replaced = applyUamTransaction(baseline, pkgReplaceOps);
	const replacedBtn = replaced.packages[0]!.resources.find((r) => r.id === 'cmp002');
	t.is(replacedBtn?.kind === 'component' ? replacedBtn.component.properties.downEffect : -1, 2);

	// Dropping a referenced component from the re-added package still fails at commit boundary
	const brokenPkg = structuredClone(baseline.packages[0]!);
	brokenPkg.resources = brokenPkg.resources.filter((r) => r.id !== 'cmp002');
	const brokenIssues = validateTransactionSupport(baseline, [
		{ kind: 'removePackage', selector: { packageId: 'pkg001' } },
		{ kind: 'addPackage', package: brokenPkg, atIndex: 0 },
	]);
	t.true(brokenIssues.some((i) => i.code === 'invalid_resource_reference'));

	// 2. removeBranch before clearing branch resources in the same batch succeeds
	const branchOps: UamTransactionOperation[] = [
		{ kind: 'removeBranch', selector: { branch: 'mobile' } },
		{ kind: 'removeResource', selector: { packageId: 'pkg001', resourceId: 'img_mob' } },
	];
	t.deepEqual(validateTransactionSupport(baseline, branchOps), []);
	const branchRemoved = applyUamTransaction(baseline, branchOps);
	t.deepEqual(branchRemoved.branches, []);

	// 3. removeController followed by removeLookGear succeeds; dangling removeController still fails
	const ctrlRemoveAndClean: UamTransactionOperation[] = [
		{
			kind: 'removeController',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001', controllerName: 'state' },
		},
		{
			kind: 'removeLookGear',
			selector: {
				packageId: 'pkg001',
				componentResourceId: 'cmp001',
				displayNodeId: 'n1',
				kind: 'look',
				controllerName: 'state',
			},
		},
	];
	t.deepEqual(validateTransactionSupport(baseline, ctrlRemoveAndClean), []);
	const ctrlCleaned = applyUamTransaction(baseline, ctrlRemoveAndClean);
	const rootComp = ctrlCleaned.packages[0]!.resources.find((r) => r.id === 'cmp001');
	t.is(rootComp?.kind === 'component' ? rootComp.component.controllers.length : -1, 0);

	const danglingCtrlError = t.throws(
		() =>
			applyUamTransaction(baseline, [
				{
					kind: 'removeController',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', controllerName: 'state' },
				},
			]),
		{ instanceOf: UamTransactionError },
	);
	t.is(danglingCtrlError?.code, 'execution_failure');
});
