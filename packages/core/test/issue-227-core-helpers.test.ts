import test from 'ava';
import {
	BinaryFormatError,
	BinaryReader,
	collectInboundResourceReferences,
	collectProjectResourceReferences,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	createDefaultUamPlainTextProperties,
	decodeBinaryPackage,
	Document,
	formatFnt,
	normalizeUamProject,
	parseFnt,
	parseFntBinary,
	probeAudioBytes,
	probeBinaryPackageHeader,
	ProjectType,
	validateTransactionSupport,
	validateUamProject,
	type UamProject,
} from '../src/index.js';
import { BinaryWriter } from '../src/project-io.js';

function createWavFixture(sampleRate: number, channels: number, bitsPerSample: number, durationMs: number): Uint8Array {
	const blockAlign = (channels * bitsPerSample) / 8;
	const byteRate = sampleRate * blockAlign;
	const dataSize = Math.round((byteRate * durationMs) / 1000);
	const junkSize = 6; // test non-standard chunk before fmt
	const totalSize = 12 + (8 + junkSize) + (8 + 16) + (8 + dataSize);
	const bytes = new Uint8Array(totalSize);
	const view = new DataView(bytes.buffer);
	const writeStr = (off: number, s: string) => {
		for (let i = 0; i < s.length; i += 1) bytes[off + i] = s.charCodeAt(i);
	};
	writeStr(0, 'RIFF');
	view.setUint32(4, totalSize - 8, true);
	writeStr(8, 'WAVE');
	let pos = 12;
	writeStr(pos, 'JUNK');
	view.setUint32(pos + 4, junkSize, true);
	pos += 8 + junkSize;
	writeStr(pos, 'fmt ');
	view.setUint32(pos + 4, 16, true);
	view.setUint16(pos + 8, 1, true); // PCM
	view.setUint16(pos + 10, channels, true);
	view.setUint32(pos + 12, sampleRate, true);
	view.setUint32(pos + 16, byteRate, true);
	view.setUint16(pos + 20, blockAlign, true);
	view.setUint16(pos + 22, bitsPerSample, true);
	pos += 24;
	writeStr(pos, 'data');
	view.setUint32(pos + 4, dataSize, true);
	return bytes;
}

function createOggVorbisFixture(channels: number, sampleRate: number): Uint8Array {
	const bytes = new Uint8Array(27 + 1 + 30);
	const view = new DataView(bytes.buffer);
	bytes.set([0x4f, 0x67, 0x67, 0x53, 0x00], 0); // OggS v0
	bytes[26] = 1; // 1 segment
	bytes[27] = 30;
	const p = 28;
	bytes[p] = 0x01;
	bytes.set([0x76, 0x6f, 0x72, 0x62, 0x69, 0x73], p + 1); // vorbis
	bytes[p + 11] = channels;
	view.setUint32(p + 12, sampleRate, true);
	return bytes;
}

function createOggOpusFixture(channels: number): Uint8Array {
	const bytes = new Uint8Array(27 + 1 + 19);
	bytes.set([0x4f, 0x67, 0x67, 0x53, 0x00], 0);
	bytes[26] = 1;
	bytes[27] = 19;
	const p = 28;
	for (let i = 0; i < 8; i += 1) bytes[p + i] = 'OpusHead'.charCodeAt(i);
	bytes[p + 9] = channels;
	return bytes;
}

function createBaseProject(): UamProject {
	return normalizeUamProject({
		projectId: 'proj227',
		version: '3.0',
		projectType: ProjectType.LayaBox,
		settings: {
			publish: { binaryFormat: true, compressDesc: false, fileExtension: 'fui' },
			common: {},
			adaptation: {},
		},
		branches: ['cn'],
		packages: [
			{
				id: 'pkgA',
				name: 'Main',
				compressPNG: null,
				jpegQuality: null,
				branchNames: ['cn'],
				folders: [],
				publish: {
					name: 'Main',
					path: '',
					branchPath: '',
					packageCount: 1,
					genCode: false,
					codePath: '',
					useGlobalAtlasSettings: true,
					maxAtlasSize: 2048,
					sizeOption: 'pot',
					forceSquare: false,
					allowRotation: false,
					paging: true,
					extractAlpha: false,
					maxAtlasIndex: 0,
					atlases: [],
					excludedResourceIds: [],
				},
				resources: [
					{
						kind: 'image',
						id: 'img01',
						name: 'hero',
						fileName: 'hero.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: new Uint8Array([
							0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
							0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
							0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00,
							0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
							0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
						]),
					},
					{
						kind: 'misc',
						id: 'msc01',
						name: 'config',
						fileName: 'config.xml',
						path: '/',
						exported: false,
						favorite: false,
						branch: '',
						branchItemIds: [],
						sourceBytes: new Uint8Array([60, 120, 47, 62]),
					},
					{
						kind: 'component',
						id: 'cmp01',
						name: 'Hud',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: ['cmp01_cn'],
						component: {
							size: { width: 200, height: 100 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							displayList: [],
							controllers: [],
							transitions: [],
						},
					},
					{
						kind: 'component',
						id: 'cmp01_cn',
						name: 'Hud',
						path: '/',
						exported: true,
						favorite: false,
						branch: 'cn',
						branchItemIds: [],
						component: {
							size: { width: 200, height: 100 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							displayList: [],
							controllers: [],
							transitions: [],
						},
					},
				],
			},
		],
	});
}

test('#227.1: BinaryReader.decode(), decodeBinaryPackage(), and probeBinaryPackageHeader() work purely in memory with limits and error checks', async (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('Lobby').setId('pkgLobby');
	const comp = doc.createComponent('Main').setId('cmp0001').setPath('/').setExported(true).setSize(320, 180);
	comp.addChild(doc.createGTextField('title').setId('n0').setXY(10, 20).setText('Welcome'));
	pkg.addResource(comp);

	const writer = new BinaryWriter();
	const uncompressed = writer.encode(doc, { version: 7, compressed: false });
	const compressed = writer.encode(doc, { version: 7, compressed: true });

	// Pure in-memory header probe (uncompressed & compressed)
	t.deepEqual(probeBinaryPackageHeader(uncompressed), {
		version: 7,
		compressed: false,
		packageId: 'pkgLobby',
		packageName: 'Lobby',
	});
	t.deepEqual(probeBinaryPackageHeader(compressed), {
		version: 7,
		compressed: true,
		packageId: 'pkgLobby',
		packageName: 'Lobby',
	});

	// Probe succeeds even when compressed payload after header is garbage (proves no decompression happens)
	const headerOnlyCorruptPayload = new Uint8Array(compressed);
	headerOnlyCorruptPayload.fill(0xff, headerOnlyCorruptPayload.byteLength - 4);
	t.is(probeBinaryPackageHeader(headerOnlyCorruptPayload).packageId, 'pkgLobby');

	// Bad magic and truncated header throw BinaryFormatError
	t.throws(() => probeBinaryPackageHeader(new Uint8Array([0, 1, 2, 3, 4, 5])), {
		instanceOf: BinaryFormatError,
		message: /bad magic/,
	});
	t.throws(() => probeBinaryPackageHeader(uncompressed.subarray(0, 16)), {
		instanceOf: BinaryFormatError,
		message: /truncated header/,
	});

	// Pure in-memory decode (static, helper, and instance) with zero FileSystem
	const decodedA = BinaryReader.decode(compressed);
	const decodedB = decodeBinaryPackage(uncompressed);
	t.is(decodedA.getRoot().listPackages()[0]?.getId(), 'pkgLobby');
	t.is(decodedA.getRoot().listPackages()[0]?.getName(), 'Lobby');
	t.is(decodedB.getRoot().listPackages()[0]?.listResources().length, 1);

	// Limits are enforced by BinaryReader.decode()
	t.throws(() => BinaryReader.decode(compressed, { limits: { maxDecompressedBytes: 16 } }), {
		instanceOf: BinaryFormatError,
		message: /exceeds/,
	});

	// FileSystem-less BinaryReader rejects read() cleanly
	await t.throwsAsync(new BinaryReader().read('/fake.fui'), {
		instanceOf: BinaryFormatError,
		message: /requires a FileSystem/,
	});
});

test('#227.2: component logical names ending in .xml are rejected across UAM mutations and validateUamProject, while asset extensions stay allowed', (t) => {
	const project = createBaseProject();

	// 1. addComponent rejects trailing .xml (case-insensitive)
	const addCompIssues = validateTransactionSupport(project, [
		{
			kind: 'addComponent',
			selector: { packageId: 'pkgA' },
			atIndex: 0,
			component: {
				kind: 'component',
				id: 'cmpBad',
				name: 'BtnPrimary.XML',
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
					controllers: [],
					transitions: [],
				},
			},
		},
	]);
	t.true(
		addCompIssues.some(
			(issue) => issue.code === 'invalid_component_payload' && issue.message.includes('must not end with ".xml"'),
		),
	);

	// 2. renameResource rejects .xml on components, but ALLOWS .xml on misc assets and .png on images
	const renameCompIssues = validateTransactionSupport(project, [
		{
			kind: 'renameResource',
			selector: { packageId: 'pkgA', resourceId: 'cmp01' },
			newName: 'HudPanel.xml',
		},
	]);
	t.true(renameCompIssues.some((issue) => issue.code === 'invalid_resource_name'));

	const renameMiscIssues = validateTransactionSupport(project, [
		{
			kind: 'renameResource',
			selector: { packageId: 'pkgA', resourceId: 'msc01' },
			newName: 'settings.xml',
		},
	]);
	t.deepEqual(renameMiscIssues, []);

	// 3. setResourceBranchOverride detachTo.newName rejects .xml on component overrides
	const detachIssues = validateTransactionSupport(project, [
		{
			kind: 'setResourceBranchOverride',
			selector: { packageId: 'pkgA', resourceId: 'cmp01' },
			branch: 'cn',
			overrideResourceId: null,
			detachTo: { newName: 'HudCn.xml' },
		},
	]);
	t.true(detachIssues.some((issue) => issue.code === 'invalid_resource_name'));

	// 4. validateUamProject catches a component whose logical name ends with .xml
	const badProject = structuredClone(project);
	badProject.packages[0]!.resources.find((r) => r.id === 'cmp01')!.name = 'Broken.xml';
	const validationIssues = validateUamProject(badProject);
	t.true(validationIssues.some((issue) => issue.path.endsWith('.name') && issue.message.includes('.xml')));
});

test('#227.3: formatFnt() preserves byte-for-byte legacy output when new fields are omitted and round-trips BMFont atlas header metrics through parseFnt()', (t) => {
	// Legacy output without new optional fields must remain unchanged
	const legacy = formatFnt({
		face: 'HudFont',
		fontSize: 32,
		lineHeight: 36,
		colored: true,
		resizable: false,
		pages: ['hud_0.png'],
		glyphs: [{ charId: 48, x: 0, y: 0, width: 12, height: 24, xoffset: 0, yoffset: 0, xadvance: 14 }],
	});
	t.is(
		legacy,
		'info face="HudFont" size=32 colored=true resizable=false\n' +
			'common lineHeight=36\n' +
			'page id=0 file="hud_0.png"\n' +
			'char id=48 x=0 y=0 width=12 height=24 xoffset=0 yoffset=0 xadvance=14\n',
	);
	const parsedLegacy = parseFnt(legacy);
	t.is(parsedLegacy.spacing, undefined);
	t.is(parsedLegacy.base, undefined);
	t.is(parsedLegacy.scaleW, undefined);
	t.is(parsedLegacy.scaleH, undefined);
	t.is(parsedLegacy.pagesCount, undefined);

	// Extended atlas header metrics emit cleanly and round-trip via parseFnt()
	const atlasFnt = formatFnt({
		face: 'ScoreAtlas',
		fontSize: 32,
		lineHeight: 38,
		colored: true,
		resizable: true,
		spacing: [3, 3],
		base: 28,
		scaleW: 512,
		scaleH: 256,
		pages: ['score_0.png', 'score_1.png'],
		glyphs: [{ charId: 49, x: 3, y: 3, width: 14, height: 28, xoffset: 1, yoffset: 2, xadvance: 16 }],
	});
	t.true(atlasFnt.includes('info face="ScoreAtlas" size=32 colored=true resizable=true spacing=3,3\n'));
	t.true(atlasFnt.includes('common lineHeight=38 base=28 scaleW=512 scaleH=256 pages=2\n'));

	const parsedAtlas = parseFnt(atlasFnt);
	t.deepEqual(parsedAtlas.spacing, [3, 3]);
	t.is(parsedAtlas.base, 28);
	t.is(parsedAtlas.scaleW, 512);
	t.is(parsedAtlas.scaleH, 256);
	t.is(parsedAtlas.pagesCount, 2);
	t.deepEqual(parsedAtlas.pages, ['score_0.png', 'score_1.png']);

	// parseFntBinary() also populates spacing, base, scaleW, scaleH, and pagesCount from BMFont binary v3
	const faceBytes = new TextEncoder().encode('BinAtlas\0');
	const infoSize = 14 + faceBytes.byteLength;
	const commonSize = 15;
	const pageBytes = new TextEncoder().encode('bin_0.png\0bin_1.png\0');
	const bin = new Uint8Array(4 + (5 + infoSize) + (5 + commonSize) + (5 + pageBytes.byteLength));
	const view = new DataView(bin.buffer);
	let o = 0;
	bin.set([0x42, 0x4d, 0x46, 0x03], o);
	o += 4;
	view.setUint8(o++, 1);
	view.setUint32(o, infoSize, true);
	o += 4;
	view.setInt16(o, -32, true);
	view.setInt8(o + 11, 2);
	view.setInt8(o + 12, -1);
	bin.set(faceBytes, o + 14);
	o += infoSize;
	view.setUint8(o++, 2);
	view.setUint32(o, commonSize, true);
	o += 4;
	view.setUint16(o, 38, true); // lineHeight
	view.setUint16(o + 2, 30, true); // base
	view.setUint16(o + 4, 512, true); // scaleW
	view.setUint16(o + 6, 256, true); // scaleH
	view.setUint16(o + 8, 2, true); // pages
	o += commonSize;
	view.setUint8(o++, 3);
	view.setUint32(o, pageBytes.byteLength, true);
	o += 4;
	bin.set(pageBytes, o);

	const parsedBinary = parseFntBinary(bin);
	t.deepEqual(parsedBinary.spacing, [2, -1]);
	t.is(parsedBinary.base, 30);
	t.is(parsedBinary.scaleW, 512);
	t.is(parsedBinary.scaleH, 256);
	t.is(parsedBinary.pagesCount, 2);
	t.deepEqual(parsedBinary.pages, ['bin_0.png', 'bin_1.png']);
});

test('#227.4a: collectProjectResourceReferences() builds full edge list, invalidUrls, and uninspectedBitmapFonts in one pass', (t) => {
	const project = createBaseProject();
	project.branches = ['en', 'jp'];
	const pkg = project.packages[0]!;
	pkg.branchNames = ['en', 'jp'];
	const mainImg = pkg.resources.find((r) => r.id === 'img01')!;
	mainImg.branchItemIds = ['img01_en', 'missingBranchImg'];
	pkg.resources.push(
		{
			kind: 'image',
			id: 'img01_en',
			name: 'bg.png',
			fileName: 'bg.png',
			path: '/',
			exported: true,
			favorite: false,
			branch: 'en',
			branchItemIds: [],
			dimensions: { width: 1, height: 1 },
			image: createDefaultUamImageResourceProperties(),
		},
		{
			kind: 'font',
			id: 'fntLive',
			name: 'Digits.fnt',
			fileName: 'Digits.fnt',
			path: '/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			font: {
				textureId: 'img01',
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
			sourceBytes: new TextEncoder().encode(
				'info size=24\ncommon lineHeight=24\nchar id=48 img=img01 x=0 y=0 width=10 height=10 xoffset=0 yoffset=0 xadvance=10\nchar id=49 img=missingImg x=0 y=0 width=10 height=10 xoffset=0 yoffset=0 xadvance=10\n',
			),
		},
		{
			kind: 'font',
			id: 'fntUnhydrated',
			name: 'Lazy.fnt',
			fileName: 'Lazy.fnt',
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
		},
	);
	const hud = pkg.resources.find((r) => r.id === 'cmp01')!;
	if (hud.kind !== 'component') return t.fail('Expected component');
	hud.component.displayList.push(
		{
			kind: 'image',
			id: 'n0',
			name: 'bg',
			position: { x: 0, y: 0 },
			size: { width: 10, height: 10 },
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
			color: '#ffffff',
			flip: 0,
			fillMethod: 0,
			fillOrigin: 0,
			fillClockwise: true,
			fillAmount: 1,
			resource: { resourceId: 'img01' },
		},
		{
			kind: 'text',
			id: 'n1',
			name: 'msg',
			position: { x: 0, y: 0 },
			size: { width: 100, height: 30 },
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
			...createDefaultUamPlainTextProperties(),
			text: 'Plain text plus ui://pkgAimg01 and broken ui://NoPkg/missing and ui://pkgAghost99',
		},
	);

	const graph = collectProjectResourceReferences(project);
	// Matches single-target inbound references for img01
	const inboundImg01 = collectInboundResourceReferences(project, { packageId: 'pkgA', resourceId: 'img01' });
	t.deepEqual(
		graph.references.filter((ref) => ref.target.packageId === 'pkgA' && ref.target.resourceId === 'img01'),
		inboundImg01.references,
	);
	t.deepEqual(graph.uninspectedBitmapFonts, [{ packageId: 'pkgA', resourceId: 'fntUnhydrated' }]);
	t.true(
		graph.invalidUrls.some(
			(entry) => entry.rawValue === 'ui://NoPkg/missing' && entry.reason === 'unresolvable_url',
		),
	);
	t.true(
		graph.invalidUrls.some(
			(entry) =>
				entry.rawValue === 'ui://pkgAghost99' &&
				entry.reason === 'missing_resource' &&
				entry.target?.resourceId === 'ghost99',
		),
	);
	t.true(
		graph.invalidUrls.some(
			(entry) =>
				entry.kind === 'bitmapFontGlyph' &&
				entry.rawValue === 'missingImg' &&
				entry.reason === 'missing_resource',
		),
	);
	// Branch override edge emitted in project graph (non-retargetable) while inbound query stays untouched
	const branchEdge = graph.references.find(
		(entry) =>
			entry.kind === 'branchOverride' &&
			entry.ownerPackageId === 'pkgA' &&
			entry.ownerResourceId === 'img01' &&
			entry.target.resourceId === 'img01_en',
	);
	t.truthy(branchEdge);
	t.false(branchEdge?.retargetable);
	t.is(branchEdge?.path, 'packages.pkgA.resources.img01.branchItemIds[0]');
	t.true(
		graph.invalidUrls.some(
			(entry) =>
				entry.kind === 'branchOverride' &&
				entry.rawValue === 'missingBranchImg' &&
				entry.reason === 'missing_resource',
		),
	);
	t.deepEqual(
		collectInboundResourceReferences(project, { packageId: 'pkgA', resourceId: 'img01_en' }).references,
		[],
	);
});

test('#227.4b: probeAudioBytes() detects WAV, OGG Vorbis/Opus, and MP3 headers safely in memory', (t) => {
	// WAV with preceding JUNK chunk
	const wav = createWavFixture(44100, 2, 16, 1000);
	t.deepEqual(probeAudioBytes(wav), {
		format: 'wav',
		sampleRate: 44100,
		channels: 2,
		bitsPerSample: 16,
		durationMs: 1000,
	});

	// OGG Vorbis & Opus
	t.deepEqual(probeAudioBytes(createOggVorbisFixture(2, 48000)), {
		format: 'ogg',
		sampleRate: 48000,
		channels: 2,
	});
	t.deepEqual(probeAudioBytes(createOggOpusFixture(1)), {
		format: 'ogg',
		sampleRate: 48000,
		channels: 1,
	});

	// Raw MPEG-1 Layer III (44100 Hz, stereo: 0xFF 0xFB 0x90 0x00)
	t.deepEqual(probeAudioBytes(new Uint8Array([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00])), {
		format: 'mp3',
		sampleRate: 44100,
		channels: 2,
	});

	// Raw MPEG-1 Layer III with leading 0x00 zero padding (up to 4096 bytes)
	const paddedMp3 = new Uint8Array(128 + 4);
	paddedMp3.set([0xff, 0xfb, 0x90, 0x00], 128);
	t.deepEqual(probeAudioBytes(paddedMp3), {
		format: 'mp3',
		sampleRate: 44100,
		channels: 2,
	});

	// Non-zero non-sync byte after leading zeros stops immediately (no false positive)
	t.is(probeAudioBytes(new Uint8Array([0x00, 0x00, 0x42, 0xff, 0xfb, 0x90, 0x00])), null);
	// All-zero buffer or padding exceeding 4096 bytes returns null
	t.is(probeAudioBytes(new Uint8Array(64)), null);
	const overPaddedMp3 = new Uint8Array(4105);
	overPaddedMp3.set([0xff, 0xfb, 0x90, 0x00], 4100);
	t.is(probeAudioBytes(overPaddedMp3), null);

	// ID3v2 header followed by MPEG-1 Layer III mono frame (48000 Hz, mono: 0xFF 0xFB 0x94 0xC0)
	const id3Mp3 = new Uint8Array(10 + 4 + 4);
	id3Mp3.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 4], 0); // ID3v2.3 size=4
	id3Mp3.set([0xff, 0xfb, 0x94, 0xc0], 14);
	t.deepEqual(probeAudioBytes(id3Mp3), {
		format: 'mp3',
		sampleRate: 48000,
		channels: 1,
	});

	// Corrupt / non-audio bytes safely return null
	t.is(probeAudioBytes(new Uint8Array([])), null);
	t.is(probeAudioBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), null);
	t.is(probeAudioBytes(new Uint8Array([0xff, 0xff, 0xff, 0xff])), null);
});
