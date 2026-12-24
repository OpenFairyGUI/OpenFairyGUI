import test from 'ava';
import {
	ProjectType,
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	createDefaultUamPlainTextProperties,
	encodeJta,
	formatFnt,
	type FileSystem,
	type UamProject,
} from '@openfairygui/core';
import { BinaryReader } from '@openfairygui/core/project-io';
import { compileComponentPreview } from '../src/index.js';

const PNG_1X1 = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);

function createMemoryReaderFs(files: Record<string, Uint8Array>): FileSystem {
	return {
		async readFile() {
			throw new Error('unused');
		},
		async readFileRaw(filePath: string) {
			const hit = files[filePath];
			if (!hit) throw new Error(`ENOENT: ${filePath}`);
			return hit;
		},
		async writeFile() {
			throw new Error('unused');
		},
		async writeFileRaw() {
			throw new Error('unused');
		},
		async mkdir() {},
		async readdir() {
			return [];
		},
		async exists(filePath: string) {
			return filePath in files;
		},
		join(...parts: string[]) {
			return parts.join('/');
		},
		dirname(p: string) {
			return p;
		},
	};
}

function createMultiPackagePreviewProject(): UamProject {
	const fntText = formatFnt({
		face: 'Score',
		fontSize: 24,
		lineHeight: 28,
		xadvance: 16,
		colored: true,
		resizable: true,
		glyphs: [{ charId: 65, x: 0, y: 0, width: 1, height: 1, xoffset: 0, yoffset: 0, xadvance: 16 }],
	});
	const jtaBytes = encodeJta({
		fps: 24,
		boundsWidth: 1,
		boundsHeight: 1,
		frames: [{ rectX: 0, rectY: 0, rectWidth: 1, rectHeight: 1, delay: 0, texture: PNG_1X1 }],
	});

	return {
		projectId: 'preview-proj',
		projectType: ProjectType.LayaBox,
		version: '3.0',
		branches: [],
		settings: {
			publish: { path: '' },
			common: { buttonClickSound: 'ui://pkgShared/sndClick' },
			adaptation: {},
		},
		packages: [
			{
				id: 'pkgMain0',
				name: 'Main',
				branchNames: [],
				folders: [],
				compressPNG: false,
				jpegQuality: null,
				publish: null,
				resources: [
					{
						kind: 'image',
						id: 'imgUsed0',
						name: 'used.png',
						path: '/',
						exported: false,
						favorite: false,
						branch: '',
						branchItemIds: [],
						fileName: 'used.png',
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: PNG_1X1,
					},
					{
						kind: 'image',
						id: 'imgSkip0',
						name: 'unused.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						fileName: 'unused.png',
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: PNG_1X1,
					},
					{
						kind: 'component',
						id: 'cmpHero0',
						name: 'HeroCard',
						path: '/',
						exported: false, // non-exported target!
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 300, height: 200 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							controllers: [],
							transitions: [],
							displayList: [
								{
									kind: 'image',
									id: 'n0',
									name: 'bg',
									resource: { packageId: '', resourceId: 'imgUsed0' },
									position: { x: 0, y: 0 },
									size: { width: 1, height: 1 },
									minSize: { width: 0, height: 0 },
									maxSize: { width: 0, height: 0 },
									scale: { x: 1, y: 1 },
									skew: { x: 0, y: 0 },
									locked: false,
									aspect: false,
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
								},
								{
									kind: 'richText',
									id: 'n1',
									name: 'title',
									position: { x: 10, y: 10 },
									size: { width: 180, height: 32 },
									minSize: { width: 0, height: 0 },
									maxSize: { width: 0, height: 0 },
									scale: { x: 1, y: 1 },
									skew: { x: 0, y: 0 },
									locked: false,
									aspect: false,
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
									font: 'ui://pkgShared/fntScore',
									ubbEnabled: true,
									text: 'Hello <img src="ui://pkgShared/imgIcon0"/>',
								},
								{
									kind: 'movieClip',
									id: 'n2',
									name: 'fx',
									resource: { packageId: 'pkgShared', resourceId: 'mcSpin00' },
									fileName: 'spin.jta',
									position: { x: 20, y: 50 },
									size: { width: 1, height: 1 },
									minSize: { width: 0, height: 0 },
									maxSize: { width: 0, height: 0 },
									scale: { x: 1, y: 1 },
									skew: { x: 0, y: 0 },
									locked: false,
									aspect: false,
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
									playing: true,
									frame: 0,
									color: '#ffffff',
								},
							],
						},
					},
					{
						kind: 'component',
						id: 'cmpSkip0',
						name: 'UnusedModal',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 100, height: 100 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							controllers: [],
							transitions: [],
							displayList: [],
						},
					},
				],
			},
			{
				id: 'pkgShared',
				name: 'Shared',
				branchNames: [],
				folders: [],
				compressPNG: false,
				jpegQuality: null,
				publish: null,
				resources: [
					{
						kind: 'image',
						id: 'imgIcon0',
						name: 'icon.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						fileName: 'icon.png',
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: PNG_1X1,
					},
					{
						kind: 'image',
						id: 'imgFont0',
						name: 'score.png',
						path: '/',
						exported: false,
						favorite: false,
						branch: '',
						branchItemIds: [],
						fileName: 'score.png',
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: PNG_1X1,
					},
					{
						kind: 'font',
						id: 'fntScore',
						name: 'ScoreFont',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						fileName: 'ScoreFont.fnt',
						font: {
							textureId: 'imgFont0',
							renderMode: '',
							samplePointSize: 0,
							ttf: true,
							tint: true,
							autoScale: true,
							hasChannel: false,
							fontSize: 24,
							xAdvance: 16,
							lineHeight: 28,
						},
						sourceBytes: new TextEncoder().encode(fntText),
					},
					{
						kind: 'movieClip',
						id: 'mcSpin00',
						name: 'spin',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						fileName: 'spin.jta',
						dimensions: { width: 1, height: 1 },
						movieClip: { interval: 41, repeatDelay: 0, swing: false, smoothing: true, frames: [] },
						sourceBytes: jtaBytes,
					},
					{
						kind: 'sound',
						id: 'sndClick',
						name: 'click.wav',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						file: 'click.wav',
						sourceBytes: new Uint8Array([0x52, 0x49, 0x46, 0x46]),
					},
				],
			},
			{
				id: 'pkgUnrel',
				name: 'Unrelated',
				branchNames: [],
				folders: [],
				compressPNG: false,
				jpegQuality: null,
				publish: null,
				resources: [
					{
						kind: 'image',
						id: 'imgDead0',
						name: 'dead.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						fileName: 'dead.png',
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: PNG_1X1,
					},
				],
			},
		],
	};
}

test('compileComponentPreview emits closure-scoped, topologically sorted in-memory .fui packages without Sharp', async (t) => {
	const project = createMultiPackagePreviewProject();
	const result = await compileComponentPreview(project, {
		selector: { packageId: 'pkgMain0', componentResourceId: 'cmpHero0' },
	});

	t.deepEqual(result.warnings, []);
	t.is(result.target.uiUrl, 'ui://pkgMain0cmpHero0');
	// Topological order: Shared (dependency) BEFORE Main; Unrelated omitted!
	t.deepEqual(
		result.packages.map((p) => p.packageId),
		['pkgShared', 'pkgMain0'],
	);

	const sharedPkg = result.packages[0]!;
	const mainPkg = result.packages[1]!;

	// Main includes only cmpHero0 + imgUsed0 (NOT cmpSkip0 or imgSkip0)
	t.deepEqual(mainPkg.includedResourceIds, ['cmpHero0', 'imgUsed0']);
	t.deepEqual(mainPkg.dependencyPackageIds, ['pkgShared']);
	t.true(mainPkg.resources.has('Main_atlas_imgUsed0.png'));

	// Shared includes UBB icon, bitmap font + texture, MovieClip .jta frame texture, and global settings.common click sound
	t.deepEqual(sharedPkg.includedResourceIds, ['fntScore', 'imgFont0', 'imgIcon0', 'mcSpin00', 'sndClick']);
	t.true(sharedPkg.resources.has('Shared_atlas_imgIcon0.png'));
	t.true(sharedPkg.resources.has('Shared_atlas_imgFont0.png'));
	t.true(sharedPkg.resources.has('Shared_atlas_mcSpin00_0.png'));
	t.true(sharedPkg.resources.has('Shared_sndClick.wav'));

	// Node map covers all 3 display nodes in HeroCard
	t.deepEqual(
		result.nodeMap.map((n) => `${n.displayNodeId}:${n.displayNodeName}`),
		['n0:bg', 'n1:title', 'n2:fx'],
	);

	// Both compiled .fui binaries parse cleanly with BinaryReader and preserve exported target + sprites + font glyphs + frames
	const reader = new BinaryReader(
		createMemoryReaderFs({
			'Shared.fui': sharedPkg.fuiBytes,
			'Main.fui': mainPkg.fuiBytes,
		}),
	);
	const decodedMainDoc = await reader.read('Main.fui');
	const decodedMainPkg = decodedMainDoc.getRoot().listPackages()[0]!;
	const decodedHero = decodedMainPkg.getComponent('HeroCard');
	t.truthy(decodedHero);
	t.true(decodedHero!.getExported());
	t.is(decodedHero!.listChildren().length, 3);
	t.is(decodedMainPkg.getComponent('UnusedModal'), null);

	const decodedSharedDoc = await reader.read('Shared.fui');
	const decodedSharedPkg = decodedSharedDoc.getRoot().listPackages()[0]!;
	const spriteIds = decodedSharedPkg
		.listAtlases()
		.flatMap((atlas) => atlas.listSprites().map((sprite) => sprite.getItemId()));
	t.true(spriteIds.includes('imgIcon0'));
	t.true(spriteIds.includes('imgFont0'));
	t.true(spriteIds.includes('fntScore')); // BitmapFont mainSprite lookup by font item ID!
	t.true(spriteIds.includes('mcSpin00_0')); // MovieClip frame sprite!
});
