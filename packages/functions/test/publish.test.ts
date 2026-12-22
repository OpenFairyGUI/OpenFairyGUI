import test from 'ava';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { Document, PROJECT_TYPE_DESCRIPTORS, ProjectType } from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { getFixturePath, getFixtureProjectPath } from '@openfairygui/test-utils';
import sharpImplementation from 'sharp';
import {
	PUBLISH_TARGET_PROFILES,
	assertPublishableTargetProfile,
	getPublishTargetProfile,
	publish,
	resolvePublishOptions,
	type AtlasRasterBackend,
	type RootProjectSettings,
} from '../src/index.js';
import { publishNode, restoreNode } from '../src/node.js';
import { resolvePublishAtlasRuntimeOptions } from '../src/publish.js';
import { preparePackagePublishContext } from '../src/publish/package-context.js';
import { createTestJta } from './test-jta.js';

const sharp = sharpImplementation as typeof sharpImplementation & AtlasRasterBackend;

test('unknown package filters fail before publish hooks or output mutation', async (t) => {
	const document = new Document();
	document.createPackage('Main').setId('mainpkg1');
	let hookCalls = 0;
	const plugins = [
		{
			name: 'probe',
			plugin: {
				onPublishStart() {
					hookCalls++;
				},
			},
		},
	];
	for (const packages of [['Typo'], ['Main', 'Typo'], ['']]) {
		await t.throwsAsync(document.transform(publish({ packages, plugins })), { message: /Unknown package names/ });
	}
	t.is(hookCalls, 0);
});

test('publish plans include packages created by onPublishStart', async (t) => {
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-hook-plan-'));
	t.teardown(() => fs.rm(directory, { recursive: true, force: true }));
	const document = new Document();
	await document.transform(
		publish({
			output: directory,
			fs: createFs(),
			plugins: [
				{
					name: 'create-package',
					plugin: {
						onPublishStart(doc) {
							doc.createPackage('Added')
								.setId('added001')
								.addResource(doc.createComponent('Panel').setId('panel').setExported(true));
						},
					},
				},
			],
		}),
	);
	const files = await fs.readdir(directory);
	t.is(files.length, 1);
	const published = await new NodeIO().readBinary(path.join(directory, files[0]));
	t.is(published.getRoot().listPackages()[0]?.getName(), 'Added');
});

const UNITY_EXAMPLES_FAIRY = getFixtureProjectPath('FairyGUI-unity', 'UIProject/FairyGUI-Unity-Examples.fairy');
const UNITY_BRANCH_LOADER_FAIRY = getFixtureProjectPath('FairyGUI-Experiments');
const LAYABOX_EXAMPLES_FAIRY = getFixtureProjectPath('FairyGUI-layabox', 'demo/UIProject/FairyGUI-layabox-demo.fairy');
const LAYABOX_RELEASE_DIR = getFixturePath('FairyGUI-layabox', 'demo', 'assets', 'resources', 'ui');
const COCOS_CREATOR_EXAMPLES_FAIRY = getFixtureProjectPath(
	'FairyGUI-cocoscreator',
	'demo/UIProject/FairyGUI-cocoscreator-demo.fairy',
);
const COCOS_CREATOR_RELEASE_DIR = getFixturePath('FairyGUI-cocoscreator', 'demo', 'assets', 'resources', 'UI');
const THREEJS_EXAMPLES_FAIRY = getFixtureProjectPath('FairyGUI-threejs', 'test/UIProject/FairyGUI-threejs-test.fairy');
const THREEJS_RELEASE_DIR = getFixturePath('FairyGUI-threejs', 'test', 'assets', 'UI');
const EGRET_EXAMPLES_FAIRY = getFixtureProjectPath('FairyGUI-egret', 'demo/UIProject/FairyGUI-egret-demo.fairy');
const EGRET_RELEASE_DIR = getFixturePath('FairyGUI-egret', 'demo', 'resource', 'assets', 'UI');
const COCOS2DX_EXAMPLES_FAIRY = getFixtureProjectPath(
	'FairyGUI-cocos2dx',
	'Examples/UIProject/FairyGUI-cocos2dx-Examples.fairy',
);
const COCOS2DX_RELEASE_DIR = getFixturePath('FairyGUI-cocos2dx', 'Examples', 'Resources', 'UI');
const UNREAL_EXAMPLES_FAIRY = getFixtureProjectPath(
	'FairyGUI-unreal-example',
	'UIProject/FairyGUI-Unreal-Examples.fairy',
);
const UNREAL_RELEASE_DIR = getFixturePath('FairyGUI-unreal-example', 'Content', 'UI');

test('publish context computes target filenames without replacing source metadata', async (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('Files').setId('files001');
	const main = doc.createMiscResource('layout.atlas').setId('main').setFile('layout.atlas').setExported(true);
	const variant = doc
		.createMiscResource('layout.atlas')
		.setId('mobile')
		.setFile('layout.atlas')
		.setExported(true)
		.setBranch('mobile');
	variant.setPublishedFile('source-metadata.atlas').setExtras({ note: 'preserved' });
	pkg.addResource(main).addResource(variant);
	const options = { projectType: 0, activeBranch: 'mobile', includeBranches: false, includeHighResolution: 0 };
	const unity = await preparePackagePublishContext(pkg, undefined, undefined, options);
	t.deepEqual([...unity.publishedResourceIds], ['mobile']);
	t.deepEqual([...unity.effectiveResourceIds], [['mobile', 'main']]);
	t.is(unity.publishedFiles.get('mobile'), 'main.atlas.txt');
	const laya = await preparePackagePublishContext(pkg, undefined, undefined, { ...options, projectType: 4 });
	t.is(laya.publishedFiles.get('mobile'), 'main.atlas');
	const branches = await preparePackagePublishContext(pkg, undefined, undefined, {
		...options,
		includeBranches: true,
	});
	t.deepEqual([...branches.publishedResourceIds], ['main', 'mobile']);
	t.is(branches.publishedFiles.get('mobile'), 'mobile.atlas.txt');
	t.is(unity.publishedFiles.get('mobile'), 'main.atlas.txt', 'later preparation leaves the earlier context intact');
	t.deepEqual(pkg.getExtras(), {});
	t.deepEqual(variant.getExtras(), { note: 'preserved' });
	t.is(variant.getPublishedFile(), 'source-metadata.atlas');
});

test('publish contexts isolate repeated branch and target switches from fresh Documents', async (t) => {
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-publish-context-'));
	t.teardown(() => fs.rm(directory, { recursive: true, force: true }));
	const io = new NodeIO();
	const reused = await io.readProject(UNITY_BRANCH_LOADER_FAIRY);
	const pkg = reused.getRoot().getPackage('Branch')!;
	const extrasBefore = structuredClone([
		pkg.getExtras(),
		...pkg.listResources().map((resource) => resource.getExtras()),
	]);
	const scenarios = [
		{ projectType: 0, branch: 'dev', branchProcessing: 1 },
		{ projectType: 0, branch: 'dev', branchProcessing: 1 },
		{ projectType: 4, branch: '', branchProcessing: 0 },
		{ projectType: 3, branch: 'dev', branchProcessing: 1 },
		{ projectType: 0, branch: '', branchProcessing: 1 },
	];
	for (const [index, scenario] of scenarios.entries()) {
		const render = async (doc: Document, label: string) => {
			doc.getRoot().setProjectType(scenario.projectType);
			const settings = doc.getRoot().getSettings();
			doc.getRoot().setSettings({
				...settings,
				publish: { ...settings.publish, branchProcessing: scenario.branchProcessing },
			});
			const output = path.join(directory, `${index}-${label}`);
			await doc.transform(
				publish({
					output,
					packages: ['Branch'],
					branch: scenario.branch,
					fs: createFs(),
					encoder: sharp,
					codeGeneration: false,
					basePath: path.join(path.dirname(UNITY_BRANCH_LOADER_FAIRY), 'assets'),
				}),
			);
			const files = new Map<string, Uint8Array>();
			for (const name of (await fs.readdir(output)).sort())
				files.set(name, await fs.readFile(path.join(output, name)));
			return files;
		};
		t.deepEqual(
			await render(reused, 'reused'),
			await render(await io.readProject(UNITY_BRANCH_LOADER_FAIRY), 'fresh'),
		);
		t.deepEqual([pkg.getExtras(), ...pkg.listResources().map((resource) => resource.getExtras())], extrasBefore);
	}
	const standalonePath = path.join(directory, 'standalone.bytes');
	await io.writeBinary(reused, standalonePath, { packageIndex: reused.getRoot().listPackages().indexOf(pkg) });
	const standalone = parsePackageBinary(await fs.readFile(standalonePath));
	t.deepEqual(standalone.branches, ['dev']);
	for (const id of ['kn7w0', 'kn7w1', 'kn7w2', 'kn7w3']) t.true(standalone.items.some((item) => item.id === id));
});

test('republishing replaces derived atlases, recovers failed attempts, and drops deselected images', async (t) => {
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-republish-'));
	t.teardown(() => fs.rm(directory, { recursive: true, force: true }));
	const doc = new Document();
	const pkg = doc.createPackage('Repeat').setId('repeat');
	const image = doc
		.createImageResource('icon.png')
		.setId('icon')
		.setPath('/')
		.setWidth(8)
		.setHeight(8)
		.setExported(true);
	pkg.addResource(image);
	await fs.mkdir(path.join(directory, 'Repeat'));
	await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } })
		.png()
		.toFile(path.join(directory, 'Repeat', 'icon.png'));
	const output = path.join(directory, 'out');
	const options = { output, fs: createFs(), encoder: sharp, basePath: directory };
	await doc.transform(publish(options));
	const first = await fs.readFile(path.join(output, 'Repeat_fui.bytes'));
	const png = await fs.readFile(path.join(output, 'Repeat_atlas0.png'));
	await doc.transform(publish(options));
	t.is(pkg.listAtlases().length, 1);
	t.is(pkg.listAtlases()[0]!.listSprites().length, 1);
	t.deepEqual(await fs.readFile(path.join(output, 'Repeat_fui.bytes')), first);
	t.deepEqual(await fs.readFile(path.join(output, 'Repeat_atlas0.png')), png);
	const previous = pkg.listAtlases();
	await t.throwsAsync(
		doc.transform(
			publish({
				...options,
				atlas: {
					onFileWritten: () => {
						throw new Error('injected atlas output failure');
					},
				},
			}),
		),
	);
	t.deepEqual(pkg.listAtlases(), previous, 'failed atlas generation preserves the last complete model');
	await doc.transform(publish(options));
	t.deepEqual(await fs.readFile(path.join(output, 'Repeat_fui.bytes')), first);
	image.setExported(false);
	await doc.transform(publish(options));
	t.is(pkg.listAtlases().length, 0);
	t.false(
		parsePackageBinary(await fs.readFile(path.join(output, 'Repeat_fui.bytes'))).items.some(
			(item) => item.id === 'icon',
		),
	);
});

async function readReferenceReleaseNames(dirPath: string): Promise<string[]> {
	return (await fs.readdir(dirPath)).filter((name) => !name.endsWith('.meta')).sort();
}

// Helper: create a simple NodeIO filesystem for publish output
function createFs() {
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

function readUtfString(bytes: Uint8Array, state: { pos: number }): string {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const len = view.getUint16(state.pos, false);
	state.pos += 2;
	const value = Buffer.from(bytes.subarray(state.pos, state.pos + len)).toString('utf8');
	state.pos += len;
	return value;
}

function readStringRef(dataView: DataView, strings: string[], pos: number): { value: string | null; nextPos: number } {
	const index = dataView.getUint16(pos, false);
	if (index === 65534) return { value: null, nextPos: pos + 2 };
	if (index === 65533) return { value: '', nextPos: pos + 2 };
	return { value: strings[index] ?? null, nextPos: pos + 2 };
}

function parsePackageBinary(bytes: Uint8Array): {
	branches: string[];
	items: Array<{
		type: number;
		id: string | null;
		file: string | null;
		width: number;
		height: number;
		ext: number | null;
		branch: string | null;
		branchItems: Array<string | null>;
		highResolutionItems: Array<string | null>;
	}>;
	spriteIds: string[];
	hitTestIds: string[];
} {
	const state = { pos: 0 };
	state.pos += 4; // magic
	state.pos += 4; // version
	state.pos += 1; // compressed
	readUtfString(bytes, state); // packageId
	readUtfString(bytes, state); // packageName
	state.pos += 20; // reserved

	const data = bytes.subarray(state.pos);
	const dataView = new DataView(data.buffer, data.byteOffset, data.byteLength);
	const offsets = [];
	let pos = 2;
	for (let i = 0; i < 6; i++) {
		offsets.push(dataView.getInt32(pos, false));
		pos += 4;
	}

	const stringTableOffset = offsets[4];
	const stringCount = dataView.getInt32(stringTableOffset, false);
	let stringPos = stringTableOffset + 4;
	const strings: string[] = [];
	for (let i = 0; i < stringCount; i++) {
		const len = dataView.getUint16(stringPos, false);
		stringPos += 2;
		strings.push(Buffer.from(data.subarray(stringPos, stringPos + len)).toString('utf8'));
		stringPos += len;
	}

	pos = offsets[0];
	const dependencyCount = dataView.getInt16(pos, false);
	pos += 2;
	for (let i = 0; i < dependencyCount; i++) {
		pos += 2; // dep id
		pos += 2; // dep name
	}
	const branchCount = dataView.getInt16(pos, false);
	pos += 2;
	const branches: string[] = [];
	for (let i = 0; i < branchCount; i++) {
		const branchRef = readStringRef(dataView, strings, pos);
		pos = branchRef.nextPos;
		branches.push(branchRef.value ?? '');
	}

	const items: Array<{
		type: number;
		id: string | null;
		file: string | null;
		width: number;
		height: number;
		ext: number | null;
		branch: string | null;
		branchItems: Array<string | null>;
		highResolutionItems: Array<string | null>;
	}> = [];
	pos = offsets[1];
	const itemCount = dataView.getInt16(pos, false);
	pos += 2;
	for (let i = 0; i < itemCount; i++) {
		const nextOffset = dataView.getInt32(pos, false);
		pos += 4;
		const nextPos = nextOffset + pos;
		const type = dataView.getUint8(pos++);
		const id = strings[dataView.getUint16(pos, false)] ?? null;
		pos += 2; // id
		pos += 2; // name
		pos += 2; // path
		const file = strings[dataView.getUint16(pos, false)] ?? null;
		pos += 2; // file
		pos += 1; // exported
		const width = dataView.getInt32(pos, false);
		pos += 4; // width
		const height = dataView.getInt32(pos, false);
		pos += 4; // height
		const ext = type === 3 ? dataView.getUint8(pos) : null;

		switch (type) {
			case 0: {
				const scaleOption = dataView.getUint8(pos);
				pos += 1;
				if (scaleOption === 1) pos += 20;
				pos += 1; // smoothing
				break;
			}
			case 1: {
				pos += 1; // smoothing
				const rawLen = dataView.getInt32(pos, false);
				pos += 4 + rawLen;
				break;
			}
			case 3: {
				pos += 1; // ext
				const rawLen = dataView.getInt32(pos, false);
				pos += 4 + rawLen;
				break;
			}
			case 5: {
				const rawLen = dataView.getInt32(pos, false);
				pos += 4 + rawLen;
				break;
			}
			case 8:
			case 9:
				pos += 8; // anchor x/y
				break;
			default:
				if (type === 3 && ext === null) {
					break;
				}
				break;
		}

		const branchRef = readStringRef(dataView, strings, pos);
		pos = branchRef.nextPos;
		const itemBranchCount = dataView.getUint8(pos++);
		const branchItems: Array<string | null> = [];
		for (let branchIndex = 0; branchIndex < itemBranchCount; branchIndex++) {
			const branchItemRef = readStringRef(dataView, strings, pos);
			pos = branchItemRef.nextPos;
			branchItems.push(branchItemRef.value);
		}
		const highResCount = dataView.getUint8(pos++);
		const highResolutionItems: Array<string | null> = [];
		for (let highResIndex = 0; highResIndex < highResCount; highResIndex++) {
			const highResRef = readStringRef(dataView, strings, pos);
			pos = highResRef.nextPos;
			highResolutionItems.push(highResRef.value);
		}

		items.push({ type, id, file, width, height, ext, branch: branchRef.value, branchItems, highResolutionItems });
		pos = nextPos;
	}

	const spriteIds: string[] = [];
	if (offsets[2] > 0) {
		pos = offsets[2];
		const spriteCount = dataView.getInt16(pos, false);
		pos += 2;
		for (let i = 0; i < spriteCount; i++) {
			const nextOffset = dataView.getUint16(pos, false);
			pos += 2;
			const nextPos = nextOffset + pos;
			spriteIds.push(strings[dataView.getUint16(pos, false)] ?? '');
			pos = nextPos;
		}
	}

	const hitTestIds: string[] = [];
	if (offsets[3] > 0) {
		pos = offsets[3];
		const hitTestCount = dataView.getInt16(pos, false);
		pos += 2;
		for (let i = 0; i < hitTestCount; i++) {
			const nextOffset = dataView.getInt32(pos, false);
			pos += 4;
			const nextPos = nextOffset + pos;
			hitTestIds.push(strings[dataView.getUint16(pos, false)] ?? '');
			pos = nextPos;
		}
	}

	return { branches, items, spriteIds, hitTestIds };
}

// ─── publish() output contracts ──────────────────────────────────────

test('publish: generates .fui files for a synthetic document', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(7);
	const pkg = doc.createPackage('TestPkg');
	pkg.setId('test0001');
	pkg.setPublishName('TestPkg');

	const img = doc.createImageResource('icon.png');
	img.setId('i001').setWidth(64).setHeight(64);
	pkg.addResource(img);

	const comp = doc.createComponent('Main');
	comp.setId('c001');
	pkg.addResource(comp);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-'));

	try {
		await doc.transform(
			publish({
				output: tmpDir,
				compressed: false,
				fs: createFs(),
			}),
		);

		// Verify .fui was written
		const fuiPath = path.join(tmpDir, 'TestPkg.fui');
		const stat = await fs.stat(fuiPath).catch(() => null);
		t.truthy(stat, '.fui file was created');
		t.true(stat!.size > 0, '.fui file is non-empty');

		// Read it back and verify
		const io = new NodeIO();
		const doc2 = await io.readBinary(fuiPath);
		const pkg2 = doc2.getRoot().listPackages()[0];
		t.is(pkg2.getId(), 'test0001', 'package ID preserved');
		t.is(pkg2.getName(), 'TestPkg', 'package name preserved');
		t.is(pkg2.listResources().length, 0, 'publish prunes unexported and unreferenced resources from binary output');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: includes linked high-resolution image resources without upscaling', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(4);
	doc.getRoot().setSettings({
		publish: {
			includeHighResolution: 5,
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('HiResPkg');
	pkg.setId('hires001');

	const icon = doc.createImageResource('icon.png');
	icon.setId('base01').setPath('/').setWidth(16).setHeight(16);
	pkg.addResource(icon);

	const icon2x = doc.createImageResource('icon@2x.png');
	icon2x.setId('hi2x01').setPath('/').setWidth(32).setHeight(32);
	pkg.addResource(icon2x);

	const icon4x = doc.createImageResource('icon@4x.png');
	icon4x.setId('hi4x01').setPath('/').setWidth(64).setHeight(64);
	pkg.addResource(icon4x);

	const component = doc.createComponent('Main');
	component.setId('main01').setExported(true);
	const child = doc.createGImage('icon');
	child.setId('n0').setSrc('base01');
	component.addChild(child);
	pkg.addResource(component);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-hires-'));
	const basePath = path.join(tmpDir, 'assets');
	const sourceDir = path.join(basePath, 'HiResPkg');

	try {
		await fs.mkdir(sourceDir, { recursive: true });
		await sharp({ create: { width: 16, height: 16, channels: 4, background: '#00000000' } })
			.png()
			.toFile(path.join(sourceDir, 'icon.png'));
		await sharp({ create: { width: 32, height: 32, channels: 4, background: '#00000000' } })
			.png()
			.toFile(path.join(sourceDir, 'icon@2x.png'));
		await sharp({ create: { width: 64, height: 64, channels: 4, background: '#00000000' } })
			.png()
			.toFile(path.join(sourceDir, 'icon@4x.png'));
		await doc.transform(
			publish({
				output: tmpDir,
				compressed: false,
				fs: createFs(),
				encoder: sharp,
				basePath,
			}),
		);

		const bytes = await fs.readFile(path.join(tmpDir, 'HiResPkg.fui'));
		const parsed = parsePackageBinary(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
		const byId = new Map(parsed.items.map((item) => [item.id, item]));

		t.true(byId.has('hi2x01'), '@2x resource is published as its own item');
		t.true(byId.has('hi4x01'), '@4x resource is published as its own item');
		t.is(byId.get('base01')?.width, 16, 'base image size is not upscaled');
		t.is(byId.get('hi2x01')?.width, 32, '@2x resource keeps its own width');
		t.is(byId.get('hi4x01')?.width, 64, '@4x resource keeps its own width');
		t.deepEqual(byId.get('base01')?.highResolutionItems, ['hi2x01', null, 'hi4x01']);

		const io = new NodeIO();
		const roundTripped = await io.readBinary(path.join(tmpDir, 'HiResPkg.fui'));
		const roundTripIcon = roundTripped.getRoot().getPackage('HiResPkg')?.getResourceById('base01') as any;
		t.deepEqual(roundTripIcon?.getHighResolutionItemIds?.(), ['hi2x01', null, 'hi4x01']);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: compressed output is readable', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(7);
	const pkg = doc.createPackage('CompPkg');
	pkg.setId('comp0001');

	const img = doc.createImageResource('bg.png');
	img.setId('i001').setWidth(128).setHeight(128);
	pkg.addResource(img);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-'));

	try {
		await doc.transform(
			publish({
				output: tmpDir,
				compressed: true,
				fs: createFs(),
			}),
		);

		const fuiPath = path.join(tmpDir, 'CompPkg.fui');
		const io = new NodeIO();
		const doc2 = await io.readBinary(fuiPath);
		t.is(doc2.getRoot().listPackages()[0].getId(), 'comp0001', 'compressed .fui is readable');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: custom fileExtension works', async (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('UnityPkg');
	pkg.setId('unity001');

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-'));

	try {
		await doc.transform(
			publish({
				output: tmpDir,
				fileExtension: 'bytes',
				fs: createFs(),
			}),
		);

		const bytesPath = path.join(tmpDir, 'UnityPkg_fui.bytes');
		const stat = await fs.stat(bytesPath).catch(() => null);
		t.truthy(stat, '_fui.bytes file was created');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: exports published sound resources with Unity naming', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	const pkg = doc.createPackage('Basics');
	pkg.setId('basic001');
	pkg.setPublishName('Basics');

	const sound = doc.createSoundResource('click');
	sound.setId('o4lt7w');
	sound.setPath('/sound/');
	sound.setFile('click.wav');
	sound.setExported(true);
	pkg.addResource(sound);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-'));
	const basePath = path.join(tmpDir, 'assets');
	const sourceDir = path.join(basePath, 'Basics', 'sound');
	const sourcePath = path.join(sourceDir, 'click.wav');
	const sourceData = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x02, 0x03, 0x04]);

	try {
		await fs.mkdir(sourceDir, { recursive: true });
		await fs.writeFile(sourcePath, sourceData);

		await doc.transform(
			publish({
				output: tmpDir,
				basePath,
				fs: createFs(),
			}),
		);

		const targetPath = path.join(tmpDir, 'Basics_o4lt7w.wav');
		const targetData = await fs.readFile(targetPath);
		t.deepEqual(new Uint8Array(targetData.buffer, targetData.byteOffset, targetData.byteLength), sourceData);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: exports loader skeleton resources and dependency closure with editor-aligned naming', async (t) => {
	const io = new NodeIO();
	const doc = await io.readProject(UNITY_BRANCH_LOADER_FAIRY);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-'));

	try {
		await doc.transform(
			publish({
				output: tmpDir,
				packages: ['Loader'],
				fs: createFs(),
				encoder: sharp,
				basePath: path.join(path.dirname(UNITY_BRANCH_LOADER_FAIRY), 'assets'),
			}),
		);

		const expectedFiles = [
			'Loader_fui.bytes',
			'dragon_ske.json',
			'dragon_tex.json',
			'dragon.png',
			'alien-pro.skel.bytes',
			'alien-pma.atlas.txt',
			'alien-pma.png',
			'mix-and-match-pro.skel.bytes',
			'mix-and-match-pma.atlas.txt',
			'mix-and-match-pma.png',
		];
		for (const file of expectedFiles) {
			const stat = await fs.stat(path.join(tmpDir, file)).catch(() => null);
			t.truthy(stat, `${file} was exported`);
		}

		for (const absentFile of [
			'Loader_biss7.json',
			'Loader_nbcg7.atlas.txt',
			'Loader_czqy1i.atlas.txt',
			'spineboy-ess.skel.bytes',
			'spineboy-pma.atlas.txt',
			'spineboy-pma.png',
		]) {
			const stat = await fs.stat(path.join(tmpDir, absentFile)).catch(() => null);
			t.falsy(stat, `${absentFile} was not exported`);
		}

		const bytes = await fs.readFile(path.join(tmpDir, 'Loader_fui.bytes'));
		const parsed = parsePackageBinary(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
		const byId = new Map(parsed.items.map((item) => [item.id, item]));
		t.false(byId.has('nbcg7'), 'skeleton-only misc atlas dependency is excluded from Block 1');
		t.false(byId.has('biss7'), 'skeleton-only dragonbones json dependency is excluded from Block 1');
		t.false(byId.has('nbcg8'), 'skeleton-only image dependency is excluded from Block 1');
		t.is(byId.get('nbcge')?.file, 'alien-pro.skel.bytes', 'spine item writes published skeleton file name');
		t.is(byId.get('biss6')?.file, 'dragon_ske.json', 'dragonbones item keeps published json file name');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Branch package keeps branch resources and emits separate branch atlases when configured', async (t) => {
	const io = new NodeIO();
	const doc = await io.readProject(UNITY_BRANCH_LOADER_FAIRY);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-'));

	try {
		await doc.transform(
			publish({
				output: tmpDir,
				packages: ['Branch'],
				fs: createFs(),
				encoder: sharp,
				basePath: path.join(path.dirname(UNITY_BRANCH_LOADER_FAIRY), 'assets'),
			}),
		);

		const bytes = await fs.readFile(path.join(tmpDir, 'Branch_fui.bytes'));
		const parsed = parsePackageBinary(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
		t.deepEqual(parsed.branches, ['dev'], 'separated branch atlas mode keeps package branch list');

		const byId = new Map(parsed.items.map((item) => [item.id, item]));
		t.is(byId.get('kn7w0')?.width, 800, 'main branch publish keeps main component width');
		t.is(byId.get('kn7w0')?.height, 600, 'main branch publish keeps main component height');
		t.true(byId.has('kn7w1'), 'main resource id is preserved');
		t.true(byId.has('kn7w2'), 'branch variant item id is preserved');
		t.true(byId.has('kn7w3'), 'branch component id is preserved');
		t.is(byId.get('kn7w1')?.width, 60, 'main branch publish keeps main image width');
		t.is(byId.get('kn7w1')?.height, 58, 'main branch publish keeps main image height');
		t.is(byId.get('kn7w2')?.width, 62, 'branch image width is preserved');
		t.is(byId.get('kn7w2')?.height, 60, 'branch image height is preserved');
		t.deepEqual(byId.get('kn7w1')?.branchItems ?? [], ['kn7w2'], 'main image maps to branch image id');
		const mainRoundTrip = await io.readBinary(path.join(tmpDir, 'Branch_fui.bytes'));
		const mainPkg = mainRoundTrip.getRoot().getPackage('Branch')!;
		const mainComponent = mainPkg.getResourceById('kn7w0') as any;
		const mainLoader = mainComponent.listChildren().find((child: any) => child.getId?.() === 'n0_kn7w');
		t.is(
			mainLoader?.getUrl?.(),
			'ui://a9lkf94skn7w1',
			'main branch publish keeps main component resource reference',
		);
		const devComponent = mainPkg.getResourceById('kn7w3') as any;
		const devLoader = devComponent.listChildren().find((child: any) => child.getId?.() === 'n0_kn7w');
		t.is(devLoader?.getUrl?.(), 'ui://a9lkf94skn7w2', 'branch component keeps branch-local resource reference');
		t.deepEqual(
			mainPkg
				.listAtlases()
				.map((atlas) => ({
					index: atlas.getIndex(),
					file: atlas.getFile(),
					sprites: atlas.listSprites().map((sprite) => sprite.getItemId()),
				}))
				.sort((left, right) => left.index - right.index),
			[
				{ index: 0, file: 'atlas0.png', sprites: ['kn7w1'] },
				{ index: 100, file: 'atlas0_dev.png', sprites: ['kn7w2'] },
			],
			'main publish separates main and branch atlases',
		);
		t.truthy(await fs.stat(path.join(tmpDir, 'Branch_atlas0.png')).catch(() => null), 'main atlas png was written');
		t.truthy(
			await fs.stat(path.join(tmpDir, 'Branch_atlas0_dev.png')).catch(() => null),
			'branch atlas png was written',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Branch package merges active branch resources onto main ids', async (t) => {
	const io = new NodeIO();
	const doc = await io.readProject(UNITY_BRANCH_LOADER_FAIRY);
	const settings = structuredClone(doc.getRoot().getSettings?.() ?? {});
	settings.publish ??= {};
	settings.publish.branchProcessing = 1;
	doc.getRoot().setSettings(settings);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-'));

	try {
		await doc.transform(
			publish({
				output: tmpDir,
				packages: ['Branch'],
				branch: 'dev',
				fs: createFs(),
				encoder: sharp,
				basePath: path.join(path.dirname(UNITY_BRANCH_LOADER_FAIRY), 'assets'),
			}),
		);

		const bytes = await fs.readFile(path.join(tmpDir, 'Branch_fui.bytes'));
		const parsed = parsePackageBinary(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
		t.deepEqual(parsed.branches, [], 'merged active-branch publish still omits branch table');

		const byId = new Map(parsed.items.map((item) => [item.id, item]));
		t.is(byId.get('kn7w0')?.width, 820, 'branch component reuses main component id');
		t.is(byId.get('kn7w0')?.height, 620, 'branch component overrides component size');
		t.true(byId.has('kn7w1'), 'branch resource reuses main id');
		t.false(byId.has('kn7w2'), 'branch resource is not emitted under its original id');
		t.false(byId.has('kn7w3'), 'branch component is not emitted under its original id');
		t.is(byId.get('kn7w1')?.width, 62, 'active branch overrides image width');
		t.is(byId.get('kn7w1')?.height, 60, 'active branch overrides image height');
		t.deepEqual(
			byId.get('kn7w0')?.branchItems,
			['kn7w3'],
			'merged active-branch component writes single original branch ID alias',
		);
		t.deepEqual(
			byId.get('kn7w1')?.branchItems,
			['kn7w2'],
			'merged active-branch image writes single original branch ID alias',
		);
		const mergedRoundTrip = await io.readBinary(path.join(tmpDir, 'Branch_fui.bytes'));
		const mergedPkg = mergedRoundTrip.getRoot().getPackage('Branch')!;
		const mergedComponent = mergedPkg.getResourceById('kn7w0') as any;
		const mergedLoader = mergedComponent.listChildren().find((child: any) => child.getId?.() === 'n0_kn7w');
		t.is(
			mergedLoader?.getUrl?.(),
			'ui://a9lkf94skn7w1',
			'merged branch component remaps local branch resource ref to main id',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: package filter works', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(7);
	const pkg1 = doc.createPackage('Include');
	pkg1.setId('inc00001');
	const pkg2 = doc.createPackage('Exclude');
	pkg2.setId('exc00001');

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-'));

	try {
		await doc.transform(
			publish({
				output: tmpDir,
				packages: ['Include'],
				fs: createFs(),
			}),
		);

		const includePath = path.join(tmpDir, 'Include.fui');
		const excludePath = path.join(tmpDir, 'Exclude.fui');
		const incStat = await fs.stat(includePath).catch(() => null);
		const excStat = await fs.stat(excludePath).catch(() => null);
		t.truthy(incStat, 'Include.fui was created');
		t.falsy(excStat, 'Exclude.fui was NOT created');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: without fs, only computes layout', async (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('LayoutOnly');
	pkg.setId('lay00001');

	const img = doc.createImageResource('icon.png');
	img.setId('i001').setWidth(32).setHeight(32);
	pkg.addResource(img);

	// No output request and no fs → explicit layout-only transform.
	await doc.transform(publish({}));

	const atlases = pkg.listAtlases();
	t.is(atlases.length, 1, 'atlas node created even without fs');
	t.is(atlases[0].listSprites().length, 1, 'sprite placed in atlas');
});

test('publish: an output directory requires a filesystem capability', async (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('NoFsPkg');
	pkg.setId('nofs0001');

	await t.throwsAsync(() => doc.transform(publish({ output: 'release' })), { message: /requires a filesystem/ });
});

test('publish: rejects runtime output without raster capabilities', async (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('StrictPkg');
	pkg.setId('strict01');
	const image = doc.createImageResource('hero.png');
	image.setId('img001').setWidth(16).setHeight(16).setExported(true);
	pkg.addResource(image);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-strict-'));

	try {
		await t.throwsAsync(() => doc.transform(publish({ output: tmpDir, fs: createFs() })), {
			message: /requires encoder, basePath, and outputPath/,
		});
		t.deepEqual(await fs.readdir(tmpDir), [], 'strict capability validation runs before writing package artifacts');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: rejects missing atlas source images instead of writing transparent holes', async (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('MissingImagePkg');
	pkg.setId('missing01');
	const image = doc.createImageResource('hero.png');
	image.setId('img001').setWidth(16).setHeight(16).setExported(true);
	pkg.addResource(image);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-image-'));

	try {
		await t.throwsAsync(
			() =>
				doc.transform(
					publish({
						output: tmpDir,
						fs: createFs(),
						encoder: sharp,
						basePath: path.join(tmpDir, 'assets'),
					}),
				),
			{ message: /Could not read image/ },
		);
		t.deepEqual(await fs.readdir(tmpDir), [], 'failed atlas input does not write a binary or PNG');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: missing sound input rejects before the package binary is written', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	const pkg = doc.createPackage('MissingSoundPkg');
	pkg.setId('sound0001');
	const sound = doc.createSoundResource('click');
	sound.setId('snd001').setPath('/sound/').setFile('click.wav').setExported(true);
	pkg.addResource(sound);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-sound-'));

	try {
		await t.throwsAsync(
			() =>
				doc.transform(
					publish({
						output: tmpDir,
						fs: createFs(),
						basePath: path.join(tmpDir, 'assets'),
					}),
				),
			{ message: /Could not export sound/ },
		);
		await t.throwsAsync(() => fs.stat(path.join(tmpDir, 'MissingSoundPkg_fui.bytes')), { code: 'ENOENT' });
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: missing external input rejects before the package binary is written', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	const pkg = doc.createPackage('MissingExternalPkg');
	pkg.setId('external1');
	const misc = doc.createMiscResource('config');
	misc.setId('misc001').setPath('/data/').setFile('config.json').setExported(true);
	pkg.addResource(misc);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-external-'));

	try {
		await t.throwsAsync(
			() =>
				doc.transform(
					publish({
						output: tmpDir,
						fs: createFs(),
						basePath: path.join(tmpDir, 'assets'),
					}),
				),
			{ message: /Could not export external resource/ },
		);
		await t.throwsAsync(() => fs.stat(path.join(tmpDir, 'MissingExternalPkg_fui.bytes')), { code: 'ENOENT' });
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: misc resources use runtime-prefixed item-id file names', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	const pkg = doc.createPackage('Demo');
	pkg.setId('demo0001').setPublishName('Demo');
	const misc = doc.createMiscResource('config');
	misc.setId('misc001').setPath('/data/').setFile('config.json').setExported(true);
	pkg.addResource(misc);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-misc-'));
	const assetsDir = path.join(tmpDir, 'assets');
	const outputDir = path.join(tmpDir, 'release');
	try {
		await fs.mkdir(path.join(assetsDir, 'Demo', 'data'), { recursive: true });
		await fs.writeFile(path.join(assetsDir, 'Demo', 'data', 'config.json'), '{"ok":true}');
		await doc.transform(publish({ output: outputDir, fs: createFs(), basePath: assetsDir }));

		const outputNames = (await fs.readdir(outputDir)).sort();
		t.deepEqual(outputNames, ['Demo_fui.bytes', 'Demo_misc001.json']);
		const bytes = await fs.readFile(path.join(outputDir, 'Demo_fui.bytes'));
		const parsed = parsePackageBinary(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
		t.is(parsed.items.find((item) => item.id === 'misc001')?.file, 'misc001.json');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: SWF resources keep their binary type and runtime-prefixed file', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(ProjectType.LayaBox);
	const pkg = doc.createPackage('DemoSwf').setId('demoswf1').setPublishName('DemoSwf');
	pkg.addResource(
		doc.createSwfResource('movie').setId('swf001').setPath('/movies/').setFile('movie.swf').setExported(true),
	);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-swf-'));
	const assetsDir = path.join(tmpDir, 'assets');
	const outputDir = path.join(tmpDir, 'release');
	try {
		await fs.mkdir(path.join(assetsDir, 'DemoSwf', 'movies'), { recursive: true });
		await fs.writeFile(path.join(assetsDir, 'DemoSwf', 'movies', 'movie.swf'), new Uint8Array([0x46, 0x57, 0x53]));
		await doc.transform(publish({ output: outputDir, fs: createFs(), basePath: assetsDir }));

		t.deepEqual((await fs.readdir(outputDir)).sort(), ['DemoSwf.fui', 'DemoSwf_swf001.swf']);
		const parsed = parsePackageBinary(await fs.readFile(path.join(outputDir, 'DemoSwf.fui')));
		const item = parsed.items.find((candidate) => candidate.id === 'swf001');
		t.is(item?.type, 6);
		t.is(item?.file, 'swf001.swf');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: binary output excludes unpublished image resources and preserves component extension type', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	const pkg = doc.createPackage('GhostPkg');
	pkg.setId('ghost001');
	pkg.setPublishName('GhostPkg');

	const usedImage = doc.createImageResource('used.png');
	usedImage.setId('img_used').setPath('/').setWidth(32).setHeight(32);
	pkg.addResource(usedImage);

	const unusedImage = doc.createImageResource('unused.png');
	unusedImage.setId('img_unused').setPath('/').setWidth(64).setHeight(64);
	pkg.addResource(unusedImage);

	const button = doc.createComponent('ButtonComp');
	button.setId('cmp_button');
	button.setExported(true);
	button.setSize(32, 32);
	button.setExtensionType('Button');
	const imageChild = doc.createGImage('n1');
	imageChild.setId('n1');
	imageChild.setSrc('img_used');
	imageChild.setSize(32, 32);
	button.addChild(imageChild);
	pkg.addResource(button);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-'));
	const basePath = path.join(tmpDir, 'assets');
	const sourceDir = path.join(basePath, 'GhostPkg');

	try {
		await fs.mkdir(sourceDir, { recursive: true });
		await sharp({ create: { width: 32, height: 32, channels: 4, background: '#00000000' } })
			.png()
			.toFile(path.join(sourceDir, 'used.png'));
		await doc.transform(
			publish({
				output: tmpDir,
				fs: createFs(),
				encoder: sharp,
				basePath,
			}),
		);

		const bytes = await fs.readFile(path.join(tmpDir, 'GhostPkg_fui.bytes'));
		const parsed = parsePackageBinary(bytes);
		const itemIds = new Set(parsed.items.map((item) => item.id));
		t.true(itemIds.has('img_used'), 'referenced image resource is published');
		t.false(itemIds.has('img_unused'), 'unreferenced image resource is pruned from item block');
		t.is(
			parsed.items.find((item) => item.id === 'cmp_button')?.ext,
			12,
			'component extension type is serialized from the formal property',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: package exclusions remove exported resources from runtime output', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	const pkg = doc.createPackage('ExcludedPkg');
	pkg.setId('excluded01');
	pkg.setSourceAtlasSettings({
		...pkg.getSourceAtlasSettings(),
		excludedResourceIds: ['img_excluded'],
	});

	const image = doc.createImageResource('excluded.png');
	image.setId('img_excluded').setExported(true).setWidth(16).setHeight(16);
	pkg.addResource(image);
	const component = doc.createComponent('Main');
	component.setId('main01').setExported(true).setSize(16, 16);
	pkg.addResource(component);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-excluded-'));
	try {
		await doc.transform(publish({ output: tmpDir, fs: createFs() }));
		const bytes = await fs.readFile(path.join(tmpDir, 'ExcludedPkg_fui.bytes'));
		const itemIds = new Set(parsePackageBinary(bytes).items.map((item) => item.id));
		t.true(itemIds.has('main01'));
		t.false(itemIds.has('img_excluded'));
		t.false(
			await fs
				.stat(path.join(tmpDir, 'ExcludedPkg_atlas0.png'))
				.then(() => true)
				.catch(() => false),
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: package atlas settings split RGB and alpha outputs', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	const pkg = doc.createPackage('AlphaPkg');
	pkg.setId('alpha001');
	pkg.setSourceAtlasSettings({
		...pkg.getSourceAtlasSettings(),
		useGlobal: false,
		maxSize: 64,
		sizeOption: 'npot',
		forceSquare: true,
		extractAlpha: true,
	});
	const image = doc.createImageResource('alpha.png');
	image.setId('alpha_img').setPath('/').setExported(true).setWidth(17).setHeight(9);
	pkg.addResource(image);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-alpha-'));
	const basePath = path.join(tmpDir, 'assets');
	const sourceDir = path.join(basePath, 'AlphaPkg');
	try {
		await fs.mkdir(sourceDir, { recursive: true });
		await sharp({
			create: { width: 17, height: 9, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 0.5 } },
		})
			.png()
			.toFile(path.join(sourceDir, 'alpha.png'));
		await doc.transform(publish({ output: tmpDir, fs: createFs(), encoder: sharp, basePath }));

		const colorPath = path.join(tmpDir, 'AlphaPkg_atlas0.png');
		const alphaPath = path.join(tmpDir, 'AlphaPkg_atlas0!a.png');
		const colorMetadata = await sharp(colorPath).metadata();
		const alphaMetadata = await sharp(alphaPath).metadata();
		t.is(colorMetadata.width, 19, 'package npot keeps the padded atlas width unrounded');
		t.is(colorMetadata.height, 19, 'package square setting drives atlas size');
		t.false(colorMetadata.hasAlpha, 'RGB atlas drops its alpha channel');
		t.is(alphaMetadata.channels, 3, 'alpha atlas stores the channel as RGB');
		const colorPixel = await sharp(colorPath).raw().toBuffer();
		const alphaPixel = await sharp(alphaPath).raw().toBuffer();
		t.deepEqual([...colorPixel.subarray(0, 3)], [10, 20, 30]);
		t.true(alphaPixel[0]! >= 127 && alphaPixel[0]! <= 128);
		t.deepEqual([...alphaPixel.subarray(0, 3)], [alphaPixel[0]!, alphaPixel[0]!, alphaPixel[0]!]);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: generates package-level pixel hit test entries for Unity hit-test images', async (t) => {
	const io = new NodeIO();
	const doc = await io.readProject(UNITY_EXAMPLES_FAIRY);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-'));

	try {
		await doc.transform(
			publish({
				output: tmpDir,
				packages: ['HitTest'],
				fs: createFs(),
				encoder: sharp,
				basePath: path.join(path.dirname(UNITY_EXAMPLES_FAIRY), 'assets'),
			}),
		);

		const bytes = await fs.readFile(path.join(tmpDir, 'HitTest_fui.bytes'));
		const parsed = parsePackageBinary(bytes);
		t.deepEqual(
			parsed.hitTestIds.sort((a, b) => a.localeCompare(b)),
			['g40j8', 'g40j9', 'g40ja'],
			'pixel hit test block is emitted for referenced image hit-test targets',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: sample packages retain exported items and indirect resource references', async (t) => {
	const io = new NodeIO();
	const doc = await io.readProject(UNITY_EXAMPLES_FAIRY);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-pub-'));

	try {
		await doc.transform(
			publish({
				output: tmpDir,
				packages: [
					'Basics',
					'Emoji',
					'EmitNumbers',
					'HeadBar',
					'PullToRefresh',
					'Transition',
					'TreeView',
					'TurnPage',
					'TypingEffect',
				],
				fs: createFs(),
				encoder: sharp,
				basePath: path.join(path.dirname(UNITY_EXAMPLES_FAIRY), 'assets'),
			}),
		);

		const checks: Array<{
			file: string;
			itemIds: string[];
			spriteIds?: string[];
		}> = [
			{ file: 'Basics_fui.bytes', itemIds: ['o4lt7w'] },
			{ file: 'Emoji_fui.bytes', itemIds: ['l7d51l', 'mwdy25'], spriteIds: ['l7d51l', 'mwdy25'] },
			{ file: 'EmitNumbers_fui.bytes', itemIds: ['mulj0', 'muljc', 'muljo'], spriteIds: ['muljo'] },
			{ file: 'HeadBar_fui.bytes', itemIds: ['rfrh8'] },
			{ file: 'PullToRefresh_fui.bytes', itemIds: ['n3qdr', '9sflu'] },
			{ file: 'Transition_fui.bytes', itemIds: ['gkq03'] },
			{ file: 'TreeView_fui.bytes', itemIds: ['pmk32'], spriteIds: ['pmk32'] },
			{ file: 'TurnPage_fui.bytes', itemIds: ['jva6h'], spriteIds: ['jva6h'] },
			{ file: 'TypingEffect_fui.bytes', itemIds: ['jruo1', 'jruo2', 'jruo3'] },
		];

		for (const check of checks) {
			const bytes = await fs.readFile(path.join(tmpDir, check.file));
			const parsed = parsePackageBinary(bytes);
			const itemIds = new Set(parsed.items.map((item) => item.id));
			for (const itemId of check.itemIds) {
				t.true(itemIds.has(itemId), `${check.file} contains item ${itemId}`);
			}
			if (check.spriteIds) {
				const spriteIds = new Set(parsed.spriteIds);
				for (const spriteId of check.spriteIds) {
					t.true(spriteIds.has(spriteId), `${check.file} contains sprite ${spriteId}`);
				}
			}
		}
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('resolvePublishOptions: Unity defaults to bytes and ignores project compression', (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	doc.getRoot().setSettings({
		publish: {
			compressDesc: true,
			fileExtension: 'fui',
		},
	} as RootProjectSettings);

	const resolved = resolvePublishOptions(doc);
	t.is(resolved.fileExtension, 'bytes', 'Unity defaults to .bytes');
	t.false(resolved.compressed, 'Unity publish is uncompressed by default');
});

test('resolvePublishOptions: Layabox defaults to fui and keeps non-Unity compression behavior', (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(4);
	doc.getRoot().setSettings({
		publish: {
			compressDesc: true,
		},
	} as RootProjectSettings);

	const resolved = resolvePublishOptions(doc);
	t.is(resolved.fileExtension, 'fui', 'Layabox defaults to .fui');
	t.true(resolved.compressed, 'Layabox keeps publish compression when configured');
});

test('resolvePublishOptions: Layabox respects explicit fileExtension overrides', (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(4);
	doc.getRoot().setSettings({
		publish: {
			fileExtension: 'fui',
			compressDesc: true,
		},
	} as RootProjectSettings);

	const resolved = resolvePublishOptions(doc, { fileExtension: 'bin' });
	t.is(resolved.fileExtension, 'bin', 'explicit override wins over Layabox defaults');
	t.true(resolved.compressed, 'override does not discard non-Unity compression behavior');
});

test('resolvePublishOptions: Cocos Creator defaults to bin and disables unsupported compression', (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(3);
	doc.getRoot().setSettings({
		publish: {
			compressDesc: true,
		},
	} as RootProjectSettings);

	const resolved = resolvePublishOptions(doc);
	t.is(resolved.fileExtension, 'bin', 'Cocos Creator defaults to .bin');
	t.false(resolved.compressed, 'Cocos Creator ignores persisted compression unsupported by its runtime');
});

test('resolvePublishOptions: Cocos Creator respects explicit fileExtension overrides', (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(3);
	doc.getRoot().setSettings({
		publish: {
			compressDesc: true,
		},
	} as RootProjectSettings);

	const resolved = resolvePublishOptions(doc, { fileExtension: 'fui' });
	t.is(resolved.fileExtension, 'fui', 'explicit override wins over Creator defaults');
	t.false(resolved.compressed, 'file extension overrides do not re-enable unsupported compression');
});

test('resolvePublishOptions: Unity, Cocos Creator, ThreeJS, Cocos2dx, and Unreal reject explicit compression', (t) => {
	for (const projectType of [
		ProjectType.Unity,
		ProjectType.CocosCreator,
		ProjectType.ThreeJS,
		ProjectType.Cocos2dx,
		ProjectType.Unreal,
	]) {
		const doc = new Document();
		doc.getRoot().setProjectType(projectType);
		const error = t.throws(() => resolvePublishOptions(doc, { compressed: true }));
		t.regex(error?.message ?? '', /does not support compressed package data/);
	}

	const threeDoc = new Document();
	threeDoc.getRoot().setProjectType(ProjectType.ThreeJS);
	threeDoc.getRoot().setSettings({
		publish: {
			compressDesc: true,
			atlasSetting: {
				allowRotation: true,
			},
		},
	} as RootProjectSettings);
	const resolvedThree = resolvePublishOptions(threeDoc, { atlas: { allowRotation: true } });
	t.is(resolvedThree.fileExtension, 'fui', 'ThreeJS defaults to .fui');
	t.false(resolvedThree.compressed, 'ThreeJS ignores persisted compression unsupported by its runtime');
	t.false(resolvedThree.atlas.allowRotation, 'ThreeJS disables atlas rotation due to pinned runtime UV bug');
	t.is(resolvePublishOptions(threeDoc, { fileExtension: 'bin' }).fileExtension, 'bin');

	const c2Doc = new Document();
	c2Doc
		.getRoot()
		.setProjectType(ProjectType.Cocos2dx)
		.setSettings({
			publish: {
				compressDesc: true,
				atlasSetting: { allowRotation: true, extractAlpha: true },
			},
		} as RootProjectSettings);
	const resolvedC2 = resolvePublishOptions(c2Doc);
	t.is(resolvedC2.fileExtension, 'fui');
	t.false(resolvedC2.compressed, 'Cocos2dx ignores persisted compression unsupported by its runtime');
	t.true(resolvedC2.atlas.allowRotation);
	t.true(resolvedC2.atlas.extractAlpha, 'Cocos2dx supports !a alpha extraction');

	const ueDoc = new Document();
	ueDoc
		.getRoot()
		.setProjectType(ProjectType.Unreal)
		.setSettings({
			publish: {
				compressDesc: true,
				atlasSetting: { allowRotation: true, extractAlpha: true },
			},
		} as RootProjectSettings);
	const resolvedUe = resolvePublishOptions(ueDoc);
	t.is(resolvedUe.fileExtension, 'fui');
	t.false(resolvedUe.compressed, 'Unreal ignores persisted compression unsupported by its runtime');
	t.true(resolvedUe.atlas.allowRotation);
	t.false(resolvedUe.atlas.extractAlpha, 'Unreal does not use !a alpha extraction');
});

test('resolvePublishAtlasRuntimeOptions: profile-driven and legacy extension-based toggles stay explicit', (t) => {
	t.deepEqual(resolvePublishAtlasRuntimeOptions(ProjectType.Unity), {
		preserveInputOrderOnTie: false,
		directSingleImageOutput: true,
	});
	t.deepEqual(resolvePublishAtlasRuntimeOptions(ProjectType.LayaBox), {
		preserveInputOrderOnTie: true,
		directSingleImageOutput: false,
	});
	t.deepEqual(resolvePublishAtlasRuntimeOptions(ProjectType.CocosCreator), {
		preserveInputOrderOnTie: false,
		directSingleImageOutput: false,
	});
	t.deepEqual(resolvePublishAtlasRuntimeOptions(ProjectType.ThreeJS), {
		preserveInputOrderOnTie: true,
		directSingleImageOutput: true,
	});
	t.deepEqual(resolvePublishAtlasRuntimeOptions(ProjectType.Egret), {
		preserveInputOrderOnTie: true,
		directSingleImageOutput: false,
	});
	t.deepEqual(resolvePublishAtlasRuntimeOptions(ProjectType.Cocos2dx), {
		preserveInputOrderOnTie: false,
		directSingleImageOutput: false,
	});
	t.deepEqual(resolvePublishAtlasRuntimeOptions(ProjectType.Unreal), {
		preserveInputOrderOnTie: false,
		directSingleImageOutput: false,
	});
	t.deepEqual(resolvePublishAtlasRuntimeOptions('fui'), {
		preserveInputOrderOnTie: true,
		directSingleImageOutput: false,
	});
	t.deepEqual(resolvePublishAtlasRuntimeOptions('bytes'), {
		preserveInputOrderOnTie: false,
		directSingleImageOutput: true,
	});
	t.deepEqual(resolvePublishAtlasRuntimeOptions('bin'), {
		preserveInputOrderOnTie: false,
		directSingleImageOutput: false,
	});
});

test('resolvePublishOptions: maps publish atlas settings into reusable atlas options', (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(7);
	doc.getRoot().setSettings({
		publish: {
			compressDesc: true,
			fileExtension: 'bin',
			atlasSetting: {
				maxSize: 512,
				fast: false,
				allowRotation: true,
				padding: 4,
				sizeOption: 'pot',
				forceSquare: true,
				paging: false,
				trimImage: true,
			},
		},
	} as RootProjectSettings);

	const resolved = resolvePublishOptions(doc, { packages: ['PkgA'] });
	t.is(resolved.fileExtension, 'bin');
	t.true(resolved.compressed);
	t.deepEqual(resolved.packages, ['PkgA']);
	t.deepEqual(resolved.atlas, {
		maxSize: 512,
		fast: false,
		allowRotation: true,
		padding: 4,
		powerOfTwo: true,
		maxAtlasIndex: 10,
		multipleOfFour: false,
		square: true,
		multiPage: false,
		trimImage: true,
		extractAlpha: false,
	});
});

test('resolvePublishOptions: atlas maxSize defaults to 2048 when project setting is absent', (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	doc.getRoot().setSettings({
		publish: {
			atlasSetting: {
				allowRotation: true,
				paging: true,
				sizeOption: 'pot',
				trimImage: true,
			},
		},
	} as RootProjectSettings);

	const resolved = resolvePublishOptions(doc);
	t.is(resolved.atlas.maxSize, 2048);
});

test('publish: Layabox sample emits editor-aligned .fui outputs and reference release layout', async (t) => {
	const io = new NodeIO();
	const doc = await io.readProject(LAYABOX_EXAMPLES_FAIRY);
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-laya-pub-'));
	const referenceNames = await readReferenceReleaseNames(LAYABOX_RELEASE_DIR);
	const basePath = path.join(path.dirname(LAYABOX_EXAMPLES_FAIRY), 'assets');

	try {
		await doc.transform(
			publish({
				output: tmpDir,
				fs: createFs(),
				encoder: sharp,
				basePath,
			}),
		);

		const outputNames = (await fs.readdir(tmpDir)).sort();
		const outputSet = new Set(outputNames);
		t.deepEqual(outputNames, referenceNames, 'Layabox publish matches the reference release layout exactly');

		t.false(
			outputNames.some((name) => /_fui\.bytes$/i.test(name)),
			'Layabox publish does not emit Unity-style _fui.bytes packages',
		);
		t.true(outputSet.has('Bag.fui'), 'representative package uses .fui output');
		t.true(outputSet.has('Bag_atlas0.png'), 'representative atlas png is emitted');
		t.true(outputSet.has('Basics_o4lt7w.wav'), 'representative loose audio file is emitted with package prefix');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Cocos Creator stays on the generic path and defaults package output to .bin', async (t) => {
	const io = new NodeIO();
	const doc = await io.readProject(LAYABOX_EXAMPLES_FAIRY);
	const settings = doc.getRoot().getSettings() as RootProjectSettings;
	const creatorSettings: RootProjectSettings = {
		...settings,
		publish: {
			...(settings.publish ?? {}),
		},
	};
	delete creatorSettings.publish?.fileExtension;
	doc.getRoot().setProjectType(3);
	doc.getRoot().setSettings(creatorSettings);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-creator-pub-'));
	const referenceNames = await readReferenceReleaseNames(LAYABOX_RELEASE_DIR);
	const expectedNames = referenceNames.map((name) => name.replace(/\.fui$/i, '.bin'));
	const basePath = path.join(path.dirname(LAYABOX_EXAMPLES_FAIRY), 'assets');

	try {
		await doc.transform(
			publish({
				output: tmpDir,
				fs: createFs(),
				encoder: sharp,
				basePath,
			}),
		);

		const outputNames = (await fs.readdir(tmpDir)).sort();
		const outputSet = new Set(outputNames);
		t.deepEqual(
			outputNames,
			expectedNames,
			'Cocos Creator stays on the generic publish layout and only changes descriptor extension defaults',
		);
		t.false(
			outputNames.some((name) => /_fui\.bytes$/i.test(name)),
			'Cocos Creator publish does not emit Unity-style _fui.bytes packages',
		);
		t.true(outputSet.has('Bag.bin'), 'representative package uses .bin output');
		t.true(outputSet.has('Bag_atlas0.png'), 'representative atlas png is emitted on the generic path');
		t.false(
			outputNames.includes('resources'),
			'Cocos Creator publish does not introduce Creator-specific resources/ shaping',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: code generation gates on global allowGenCode and package genCode', async (t) => {
	const combinations = [
		{ allowGenCode: true, genCode: true, shouldGenerate: true },
		{ allowGenCode: false, genCode: true, shouldGenerate: false },
		{ allowGenCode: true, genCode: false, shouldGenerate: false },
		{ allowGenCode: false, genCode: false, shouldGenerate: false },
	];

	for (const combination of combinations) {
		const doc = new Document();
		doc.getRoot().setProjectType(0);
		doc.getRoot().setSettings({
			publish: {
				codeGeneration: {
					allowGenCode: combination.allowGenCode,
					codePath: 'generated',
					codeType: '',
				},
			},
		} as RootProjectSettings);

		const pkg = doc.createPackage('DemoPkg');
		pkg.setId('pkg00001');
		pkg.setGenCode(combination.genCode);

		const component = doc.createComponent('Main');
		component.setId('cmp00001');
		component.setExported(true);
		const child = doc.createGTextField('content');
		child.setId('n0');
		component.addChild(child);
		pkg.addResource(component);

		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-gates-'));

		try {
			await doc.transform(
				publish({
					output: path.join(tmpDir, 'release'),
					basePath: path.join(tmpDir, 'assets'),
					fs: createFs(),
				}),
			);

			const generatedPath = path.join(tmpDir, 'generated', 'DemoPkg', 'UI_Main.cs');
			t.is(
				await fs
					.stat(generatedPath)
					.then(() => true)
					.catch(() => false),
				combination.shouldGenerate,
				`generation outcome matches ${JSON.stringify(combination)}`,
			);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	}
});

test('publish: package codePath overrides global codeGeneration.codePath', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	doc.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: true,
				codePath: 'global-generated',
				codeType: '',
			},
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('DemoPkg');
	pkg.setId('pkg00001');
	pkg.setGenCode(true);
	pkg.setCodePath('package-generated');

	const component = doc.createComponent('Main');
	component.setId('cmp00001');
	component.setExported(true);
	const child = doc.createGTextField('content');
	child.setId('n0');
	component.addChild(child);
	pkg.addResource(component);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-path-'));

	try {
		await doc.transform(
			publish({
				output: path.join(tmpDir, 'release'),
				basePath: path.join(tmpDir, 'assets'),
				fs: createFs(),
			}),
		);

		t.true(
			await fs
				.stat(path.join(tmpDir, 'package-generated', 'DemoPkg', 'UI_Main.cs'))
				.then(() => true)
				.catch(() => false),
			'package codePath wins',
		);
		t.false(
			await fs
				.stat(path.join(tmpDir, 'global-generated', 'DemoPkg', 'UI_Main.cs'))
				.then(() => true)
				.catch(() => false),
			'global codePath is not used when package codePath is set',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Unity blank codeType generates binder and component classes with non-ignored members', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	doc.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: true,
				classNamePrefix: 'UI_',
				memberNamePrefix: 'm_',
				codePath: 'generated',
				codeType: '',
				getMemberByName: true,
				ignoreNoname: true,
			},
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('DemoPkg');
	pkg.setId('pkg00001');
	pkg.setGenCode(true);

	const subPanel = doc.createComponent('SubPanel');
	subPanel.setId('cmp00002');
	subPanel.setExported(true);
	const subPanelChild = doc.createGTextField('content');
	subPanelChild.setId('n0');
	subPanel.addChild(subPanelChild);
	pkg.addResource(subPanel);

	const main = doc.createComponent('Main');
	main.setId('cmp00001');
	main.setExtensionType('Button');
	main.setExported(true);
	const namedChild = doc.createGTextField('content');
	namedChild.setId('n0');
	main.addChild(namedChild);
	const defaultChild = doc.createGTextField('title');
	defaultChild.setId('n1');
	main.addChild(defaultChild);
	const nested = doc.createGComponent('subPanel');
	nested.setId('n2');
	nested.setSrc('cmp00002');
	main.addChild(nested);
	const controller = doc.createController('button');
	main.addController(controller);
	const transition = doc.createTransition('fadeIn');
	main.addTransition(transition);
	pkg.addResource(main);

	const internal = doc.createComponent('Internal');
	internal.setId('cmp00003');
	internal.setExported(false);
	pkg.addResource(internal);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-unity-'));

	try {
		await doc.transform(
			publish({
				output: path.join(tmpDir, 'release'),
				basePath: path.join(tmpDir, 'assets'),
				fs: createFs(),
			}),
		);

		const generatedDir = path.join(tmpDir, 'generated', 'DemoPkg');
		const mainClassPath = path.join(generatedDir, 'UI_Main.cs');
		const subClassPath = path.join(generatedDir, 'UI_SubPanel.cs');
		const internalClassPath = path.join(generatedDir, 'UI_Internal.cs');
		const binderPath = path.join(generatedDir, 'DemoPkgBinder.cs');

		t.true(
			await fs
				.stat(mainClassPath)
				.then(() => true)
				.catch(() => false),
			'main component generates a class',
		);
		t.true(
			await fs
				.stat(subClassPath)
				.then(() => true)
				.catch(() => false),
			'referenced component generates a class',
		);
		t.false(
			await fs
				.stat(internalClassPath)
				.then(() => true)
				.catch(() => false),
			'component with no generated members does not generate a class',
		);
		t.true(
			await fs
				.stat(binderPath)
				.then(() => true)
				.catch(() => false),
			'binder file is generated',
		);

		const mainClass = await fs.readFile(mainClassPath, 'utf-8');
		t.true(
			mainClass.startsWith(
				'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/',
			),
		);
		t.false(mainClass.includes('fairygui-cc'), 'Layabox continues using the host global fgui namespace');
		t.true(
			mainClass.includes('public partial class UI_Main : GButton'),
			'component extension maps to GButton base class',
		);
		t.true(mainClass.includes('public UI_SubPanel m_subPanel;'), 'local component child uses generated class type');
		t.true(mainClass.includes('public Transition m_fadeIn;'), 'transition field is generated');
		t.false(mainClass.includes('m_title'), 'default child name is ignored when ignoreNoname=true');
		t.false(mainClass.includes('m_button'), 'default controller name is ignored when ignoreNoname=true');
		t.true(
			mainClass.includes('m_content = (GTextField)this.GetChild("content");'),
			'named child uses GetChild when getMemberByName=true',
		);

		const binder = await fs.readFile(binderPath, 'utf-8');
		t.true(binder.includes('UIObjectFactory.SetPackageItemExtension(UI_Main.URL, typeof(UI_Main));'));
		t.true(binder.includes('UIObjectFactory.SetPackageItemExtension(UI_SubPanel.URL, typeof(UI_SubPanel));'));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: omitted ignoreNoname keeps default members generated', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	doc.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: true,
				classNamePrefix: 'UI_',
				memberNamePrefix: 'm_',
				codePath: 'generated',
				codeType: '',
				getMemberByName: true,
			},
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('DemoPkg');
	pkg.setId('pkg00001');
	pkg.setGenCode(true);

	const main = doc.createComponent('Main');
	main.setId('cmp00001');
	main.setExtensionType('Button');
	main.setExported(true);
	const titleChild = doc.createGTextField('title');
	titleChild.setId('n0');
	main.addChild(titleChild);
	const controller = doc.createController('button');
	main.addController(controller);
	pkg.addResource(main);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-ignore-default-'));

	try {
		await doc.transform(
			publish({
				output: path.join(tmpDir, 'release'),
				basePath: path.join(tmpDir, 'assets'),
				fs: createFs(),
			}),
		);

		const mainClass = await fs.readFile(path.join(tmpDir, 'generated', 'DemoPkg', 'UI_Main.cs'), 'utf-8');
		t.true(
			mainClass.includes('public GTextField m_title;'),
			'default title child remains generated when ignoreNoname is omitted',
		);
		t.true(
			mainClass.includes('public Controller m_button;'),
			'default button controller remains generated when ignoreNoname is omitted',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: code generation cleanup removes only prior marked files', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(0);
	doc.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: true,
				codePath: 'generated',
				codeType: '',
			},
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('DemoPkg');
	pkg.setId('pkg00001');
	pkg.setGenCode(true);

	const component = doc.createComponent('Main');
	component.setId('cmp00001');
	component.setExported(true);
	const child = doc.createGTextField('content');
	child.setId('n0');
	component.addChild(child);
	pkg.addResource(component);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-cleanup-'));
	const generatedDir = path.join(tmpDir, 'generated', 'DemoPkg');

	try {
		await fs.mkdir(generatedDir, { recursive: true });
		await fs.writeFile(
			path.join(generatedDir, 'Stale.cs'),
			'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/\nold',
			'utf-8',
		);
		await fs.writeFile(path.join(generatedDir, 'Keep.cs'), 'user-authored file', 'utf-8');

		await doc.transform(
			publish({
				output: path.join(tmpDir, 'release'),
				basePath: path.join(tmpDir, 'assets'),
				fs: createFs(),
			}),
		);

		t.false(
			await fs
				.stat(path.join(generatedDir, 'Stale.cs'))
				.then(() => true)
				.catch(() => false),
			'stale marked file is deleted',
		);
		t.true(
			await fs
				.stat(path.join(generatedDir, 'Keep.cs'))
				.then(() => true)
				.catch(() => false),
			'unmarked file is preserved',
		);
		t.true(
			await fs
				.stat(path.join(generatedDir, 'UI_Main.cs'))
				.then(() => true)
				.catch(() => false),
			'new component file is generated',
		);
		t.true(
			await fs
				.stat(path.join(generatedDir, 'DemoPkgBinder.cs'))
				.then(() => true)
				.catch(() => false),
			'new binder file is generated',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Layabox modern TypeScript code generates package-scoped .ts output', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(4);
	doc.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: true,
				classNamePrefix: 'UI_',
				memberNamePrefix: 'm_',
				codePath: 'generated',
				getMemberByName: true,
				ignoreNoname: true,
			},
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('DemoPkg');
	pkg.setId('pkg00001');
	pkg.setGenCode(true);

	const subPanel = doc.createComponent('SubPanel');
	subPanel.setId('cmp00002');
	subPanel.setExported(true);
	const subPanelChild = doc.createGTextField('content');
	subPanelChild.setId('n0');
	subPanel.addChild(subPanelChild);
	pkg.addResource(subPanel);

	const main = doc.createComponent('Main');
	main.setId('cmp00001');
	main.setExtensionType('Button');
	main.setExported(true);
	const namedChild = doc.createGTextField('content');
	namedChild.setId('n0');
	main.addChild(namedChild);
	const defaultChild = doc.createGTextField('title');
	defaultChild.setId('n1');
	main.addChild(defaultChild);
	const nested = doc.createGComponent('subPanel');
	nested.setId('n2');
	nested.setSrc('cmp00002');
	main.addChild(nested);
	const controller = doc.createController('button');
	main.addController(controller);
	const transition = doc.createTransition('fadeIn');
	main.addTransition(transition);
	pkg.addResource(main);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-laya-modern-ts-'));

	try {
		await doc.transform(
			publish({
				output: path.join(tmpDir, 'release'),
				basePath: path.join(tmpDir, 'assets'),
				fs: createFs(),
			}),
		);

		const generatedDir = path.join(tmpDir, 'generated', 'DemoPkg');
		const mainClassPath = path.join(generatedDir, 'UI_Main.ts');
		const binderPath = path.join(generatedDir, 'DemoPkgBinder.ts');

		t.true(
			await fs
				.stat(mainClassPath)
				.then(() => true)
				.catch(() => false),
			'Layabox generates component file',
		);
		t.true(
			await fs
				.stat(binderPath)
				.then(() => true)
				.catch(() => false),
			'Layabox generates binder file',
		);

		const mainClass = await fs.readFile(mainClassPath, 'utf-8');
		t.true(
			mainClass.startsWith(
				'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/',
			),
		);
		t.true(mainClass.includes('export default class UI_Main extends fgui.GButton'));
		t.true(mainClass.includes('return <UI_Main><any>(fgui.UIPackage.createObject("DemoPkg","Main"));'));
		t.true(mainClass.includes('public m_content:fgui.GTextField;'));
		t.true(mainClass.includes('public m_fadeIn:fgui.Transition;'));
		t.true(mainClass.includes('this.m_content = <fgui.GTextField><any>(this.getChild("content"));'));
		t.true(mainClass.includes('this.m_fadeIn = this.getTransition("fadeIn");'));
		t.true(mainClass.includes('import UI_SubPanel from "./UI_SubPanel";'));
		t.true(mainClass.includes('public m_subPanel:UI_SubPanel;'));
		t.false(mainClass.includes('m_title'), 'default title member is ignored');
		t.false(mainClass.includes('m_button'), 'default button controller is ignored');
		t.false(mainClass.includes('import fgui.GTextField'), 'builtin runtime types are not imported');

		const binder = await fs.readFile(binderPath, 'utf-8');
		t.true(binder.includes('import UI_Main from "./UI_Main";'));
		t.true(binder.includes('import UI_SubPanel from "./UI_SubPanel";'));
		t.true(binder.includes('fgui.UIObjectFactory.setExtension(UI_Main.URL, UI_Main);'));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Layabox modern TypeScript code keeps positional member access semantics', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(4);
	doc.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: true,
				classNamePrefix: 'UI_',
				memberNamePrefix: 'm_',
				codePath: 'generated',
				getMemberByName: false,
				ignoreNoname: false,
			},
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('DemoPkg');
	pkg.setId('pkg00001');
	pkg.setGenCode(true);

	const subPanel = doc.createComponent('SubPanel');
	subPanel.setId('cmp00002');
	subPanel.setExported(true);
	const subPanelChild = doc.createGTextField('content');
	subPanelChild.setId('n0');
	subPanel.addChild(subPanelChild);
	pkg.addResource(subPanel);

	const main = doc.createComponent('Main');
	main.setId('cmp00001');
	main.setExtensionType('Button');
	main.setExported(true);
	const content = doc.createGTextField('content');
	content.setId('n0');
	main.addChild(content);
	const sub = doc.createGComponent('subPanel');
	sub.setId('n1');
	sub.setSrc('cmp00002');
	main.addChild(sub);
	const controller = doc.createController('button');
	main.addController(controller);
	const transition = doc.createTransition('fadeIn');
	main.addTransition(transition);
	pkg.addResource(main);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-laya-modern-ts-pos-'));

	try {
		await doc.transform(
			publish({
				output: path.join(tmpDir, 'release'),
				basePath: path.join(tmpDir, 'assets'),
				fs: createFs(),
			}),
		);

		const mainClass = await fs.readFile(path.join(tmpDir, 'generated', 'DemoPkg', 'UI_Main.ts'), 'utf-8');
		t.true(mainClass.includes('this.m_content = <fgui.GTextField><any>(this.getChildAt(0));'));
		t.true(mainClass.includes('this.m_subPanel = <UI_SubPanel><any>(this.getChildAt(1));'));
		t.true(mainClass.includes('this.m_button = this.getControllerAt(0);'));
		t.true(mainClass.includes('this.m_fadeIn = this.getTransitionAt(0);'));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Layabox modern TypeScript code namespaces builtin runtime types instead of importing them as local classes', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(4);
	doc.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: true,
				classNamePrefix: 'UI_',
				memberNamePrefix: 'm_',
				codePath: 'generated',
				getMemberByName: true,
				ignoreNoname: false,
			},
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('DemoPkg');
	pkg.setId('pkg00001');
	pkg.setGenCode(true);

	const main = doc.createComponent('Main');
	main.setId('cmp00001');
	main.setExported(true);

	const preview = doc.createGLoader3D('preview');
	preview.setId('n0');
	main.addChild(preview);

	const tree = doc.createGTree('tree');
	tree.setId('n1');
	main.addChild(tree);

	pkg.addResource(main);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-laya-modern-ts-builtins-'));

	try {
		await doc.transform(
			publish({
				output: path.join(tmpDir, 'release'),
				basePath: path.join(tmpDir, 'assets'),
				fs: createFs(),
			}),
		);

		const mainClass = await fs.readFile(path.join(tmpDir, 'generated', 'DemoPkg', 'UI_Main.ts'), 'utf-8');
		t.true(mainClass.includes('public m_preview:fgui.GLoader3D;'));
		t.true(mainClass.includes('public m_tree:fgui.GTree;'));
		t.true(mainClass.includes('this.m_preview = <fgui.GLoader3D><any>(this.getChild("preview"));'));
		t.true(mainClass.includes('this.m_tree = <fgui.GTree><any>(this.getChild("tree"));'));
		t.false(mainClass.includes('import GLoader3D from "./GLoader3D";'));
		t.false(mainClass.includes('import GTree from "./GTree";'));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Layabox modern TypeScript code works without codeType configuration', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(4);
	doc.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: true,
				codePath: 'generated',
			},
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('DemoPkg');
	pkg.setId('pkg00001');
	pkg.setGenCode(true);
	const component = doc.createComponent('Main');
	component.setId('cmp00001');
	component.setExported(true);
	const child = doc.createGTextField('content');
	child.setId('n0');
	component.addChild(child);
	pkg.addResource(component);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-laya-no-codetype-'));

	try {
		await doc.transform(
			publish({
				output: path.join(tmpDir, 'release'),
				basePath: path.join(tmpDir, 'assets'),
				fs: createFs(),
			}),
		);

		t.true(
			await fs
				.stat(path.join(tmpDir, 'generated', 'DemoPkg', 'UI_Main.ts'))
				.then(() => true)
				.catch(() => false),
			'Layabox code generation no longer depends on codeType',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Cocos Creator reuses the shared fgui TypeScript lane without codeType configuration', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(3);
	doc.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: true,
				classNamePrefix: 'UI_',
				memberNamePrefix: 'm_',
				codePath: 'generated',
				getMemberByName: true,
				ignoreNoname: true,
			},
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('DemoPkg');
	pkg.setId('pkg00001');
	pkg.setGenCode(true);

	const subPanel = doc.createComponent('SubPanel');
	subPanel.setId('cmp00002');
	subPanel.setExported(true);
	const subPanelChild = doc.createGTextField('content');
	subPanelChild.setId('n0');
	subPanel.addChild(subPanelChild);
	pkg.addResource(subPanel);

	const main = doc.createComponent('Main');
	main.setId('cmp00001');
	main.setExtensionType('Button');
	main.setExported(true);
	const namedChild = doc.createGTextField('content');
	namedChild.setId('n0');
	main.addChild(namedChild);
	const defaultChild = doc.createGTextField('title');
	defaultChild.setId('n1');
	main.addChild(defaultChild);
	const nested = doc.createGComponent('subPanel');
	nested.setId('n2');
	nested.setSrc('cmp00002');
	main.addChild(nested);
	const controller = doc.createController('button');
	main.addController(controller);
	const transition = doc.createTransition('fadeIn');
	main.addTransition(transition);
	pkg.addResource(main);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-creator-shared-ts-'));

	try {
		await doc.transform(
			publish({
				output: path.join(tmpDir, 'release'),
				basePath: path.join(tmpDir, 'assets'),
				fs: createFs(),
			}),
		);

		const generatedDir = path.join(tmpDir, 'generated', 'DemoPkg');
		const mainClassPath = path.join(generatedDir, 'UI_Main.ts');
		const binderPath = path.join(generatedDir, 'DemoPkgBinder.ts');

		t.true(
			await fs
				.stat(mainClassPath)
				.then(() => true)
				.catch(() => false),
			'Cocos Creator generates component file',
		);
		t.true(
			await fs
				.stat(binderPath)
				.then(() => true)
				.catch(() => false),
			'Cocos Creator generates binder file',
		);

		const mainClass = await fs.readFile(mainClassPath, 'utf-8');
		t.true(mainClass.includes('import * as fgui from "fairygui-cc";'));
		t.true(mainClass.includes('export default class UI_Main extends fgui.GButton'));
		t.true(mainClass.includes('return <UI_Main><any>(fgui.UIPackage.createObject("DemoPkg","Main"));'));
		t.true(mainClass.includes('public m_content:fgui.GTextField;'));
		t.true(mainClass.includes('public m_fadeIn:fgui.Transition;'));
		t.true(mainClass.includes('this.m_content = <fgui.GTextField><any>(this.getChild("content"));'));
		t.true(mainClass.includes('import UI_SubPanel from "./UI_SubPanel";'));
		t.false(mainClass.includes('m_title'), 'default title member is ignored');
		t.false(mainClass.includes('m_button'), 'default button controller is ignored');

		const binder = await fs.readFile(binderPath, 'utf-8');
		t.true(binder.includes('import * as fgui from "fairygui-cc";'));
		t.true(binder.includes('fgui.UIObjectFactory.setExtension(UI_Main.URL, UI_Main);'));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: unsupported project types still skip the shared fgui TypeScript lane', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(7);
	doc.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: true,
				codePath: 'generated',
			},
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('DemoPkg');
	pkg.setId('pkg00001');
	pkg.setGenCode(true);
	const component = doc.createComponent('Main');
	component.setId('cmp00001');
	component.setExported(true);
	const child = doc.createGTextField('content');
	child.setId('n0');
	component.addChild(child);
	pkg.addResource(component);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-unsupported-ts-'));

	try {
		await doc.transform(
			publish({
				output: path.join(tmpDir, 'release'),
				basePath: path.join(tmpDir, 'assets'),
				fs: createFs(),
			}),
		);

		t.false(
			await fs
				.stat(path.join(tmpDir, 'generated', 'DemoPkg', 'UI_Main.ts'))
				.then(() => true)
				.catch(() => false),
			'unsupported project types still do not opt into the shared fgui TypeScript lane',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Layabox modern TypeScript cleanup removes only prior marked .ts files', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(4);
	doc.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: true,
				codePath: 'generated',
			},
		},
	} as RootProjectSettings);

	const pkg = doc.createPackage('DemoPkg');
	pkg.setId('pkg00001');
	pkg.setGenCode(true);

	const component = doc.createComponent('Main');
	component.setId('cmp00001');
	component.setExported(true);
	const child = doc.createGTextField('content');
	child.setId('n0');
	component.addChild(child);
	pkg.addResource(component);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-laya-cleanup-'));
	const generatedDir = path.join(tmpDir, 'generated', 'DemoPkg');

	try {
		await fs.mkdir(generatedDir, { recursive: true });
		await fs.writeFile(
			path.join(generatedDir, 'Stale.ts'),
			'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/\nold',
			'utf-8',
		);
		await fs.writeFile(path.join(generatedDir, 'Keep.ts'), 'user-authored file', 'utf-8');

		await doc.transform(
			publish({
				output: path.join(tmpDir, 'release'),
				basePath: path.join(tmpDir, 'assets'),
				fs: createFs(),
			}),
		);

		t.false(
			await fs
				.stat(path.join(generatedDir, 'Stale.ts'))
				.then(() => true)
				.catch(() => false),
			'stale marked .ts file is deleted',
		);
		t.true(
			await fs
				.stat(path.join(generatedDir, 'Keep.ts'))
				.then(() => true)
				.catch(() => false),
			'unmarked .ts file is preserved',
		);
		t.true(
			await fs
				.stat(path.join(generatedDir, 'UI_Main.ts'))
				.then(() => true)
				.catch(() => false),
			'new .ts component file is generated',
		);
		t.true(
			await fs
				.stat(path.join(generatedDir, 'DemoPkgBinder.ts'))
				.then(() => true)
				.catch(() => false),
			'new .ts binder file is generated',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Node raster backend publishes mixed PNG/JPEG MovieClip textures', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-jta-mixed-'));
	const assetsDir = path.join(tmpDir, 'assets');
	const outputDir = path.join(tmpDir, 'release');
	const png = new Uint8Array(
		await sharp({ create: { width: 2, height: 3, channels: 4, background: '#ff0000ff' } })
			.png()
			.toBuffer(),
	);
	const jpeg = new Uint8Array(
		await sharp({ create: { width: 4, height: 5, channels: 3, background: '#00ff00' } })
			.jpeg()
			.toBuffer(),
	);
	const doc = new Document();
	const pkg = doc.createPackage('MovieFx');
	pkg.setId('moviepkg');
	const movieClip = doc.createMovieClipResource('spinner');
	movieClip.setId('movie001').setPath('/clips/').setFileName('spinner.jta').setExported(true);
	pkg.addResource(movieClip);

	try {
		await fs.mkdir(path.join(assetsDir, 'MovieFx', 'clips'), { recursive: true });
		await fs.writeFile(
			path.join(assetsDir, 'MovieFx', 'clips', 'spinner.jta'),
			createTestJta(
				[png, jpeg],
				[
					{ textureIndex: 1, rectWidth: 4, rectHeight: 5 },
					{ textureIndex: 0, rectWidth: 2, rectHeight: 3 },
					{ textureIndex: 1, rectWidth: 4, rectHeight: 5 },
					{ textureIndex: -1, rectWidth: 0, rectHeight: 0 },
				],
			),
		);

		await doc.transform(
			publish({
				output: outputDir,
				basePath: assetsDir,
				fileExtension: 'fui',
				encoder: sharp,
				fs: createFs(),
				codeGeneration: false,
				atlas: { allowRotation: false },
			}),
		);

		t.true(
			await fs
				.stat(path.join(outputDir, 'MovieFx.fui'))
				.then(() => true)
				.catch(() => false),
		);
		t.true(
			await fs
				.stat(path.join(outputDir, 'MovieFx_atlas0.png'))
				.then(() => true)
				.catch(() => false),
		);
		t.deepEqual(
			movieClip.listFrames().map((frame) => frame.getSpriteId()),
			['movie001_0', 'movie001_1', 'movie001_0', ''],
		);
		const atlasMetadata = await sharp(path.join(outputDir, 'MovieFx_atlas0.png')).metadata();
		t.is(atlasMetadata.format, 'png');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: later truncated and unsupported MovieClips leave all Node built-in output untouched', async (t) => {
	const createRaster = () => sharp({ create: { width: 8, height: 8, channels: 4, background: '#ffffffff' } });
	const png = new Uint8Array(await createRaster().png().toBuffer());
	const jpeg = new Uint8Array(await createRaster().jpeg().toBuffer());
	const invalidTextures = [
		['truncated PNG', png.subarray(0, png.byteLength - 1), /Could not decode MovieClip/],
		['truncated JPEG', jpeg.subarray(0, jpeg.byteLength - 1), /Could not decode MovieClip/],
		['WebP', new Uint8Array(await createRaster().webp().toBuffer()), /unsupported raster format/],
		['GIF', new Uint8Array(await createRaster().gif().toBuffer()), /unsupported raster format/],
		['TIFF', new Uint8Array(await createRaster().tiff().toBuffer()), /unsupported raster format/],
	] as const;

	for (const [name, invalidTexture, expectedMessage] of invalidTextures) {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-jta-preflight-'));
		const assetsDir = path.join(tmpDir, 'assets');
		const outputDir = path.join(tmpDir, 'release');
		const generatedDir = path.join(tmpDir, 'generated');
		const doc = new Document();
		doc.setProjectDir(tmpDir);
		doc.getRoot().setProjectType(4);
		doc.getRoot().setSettings({
			publish: {
				codeGeneration: {
					allowGenCode: true,
					codePath: 'generated',
				},
			},
		} as RootProjectSettings);

		const addPackage = async (packageName: string, packageId: string, jta: Uint8Array) => {
			const pkg = doc.createPackage(packageName);
			pkg.setId(packageId);
			const movieClip = doc.createMovieClipResource('spinner');
			movieClip.setId(`${packageId}mc`).setPath('/clips/').setFileName('spinner.jta').setExported(true);
			pkg.addResource(movieClip);
			const sourceDir = path.join(assetsDir, packageName, 'clips');
			await fs.mkdir(sourceDir, { recursive: true });
			await fs.writeFile(path.join(sourceDir, 'spinner.jta'), jta);
			return pkg;
		};

		try {
			const first = await addPackage('First', 'first001', createTestJta([png], [{ textureIndex: 0 }]));
			first.setGenCode(true);
			const component = doc.createComponent('Main');
			component.setId('main0001').setExported(true);
			first.addResource(component);
			const sound = doc.createSoundResource('click');
			sound.setId('sound001').setPath('/sound/').setFile('click.wav').setExported(true);
			first.addResource(sound);
			const misc = doc.createMiscResource('config');
			misc.setId('misc0001').setPath('/data/').setFile('config.json').setExported(true);
			first.addResource(misc);
			await fs.mkdir(path.join(assetsDir, 'First', 'sound'), { recursive: true });
			await fs.mkdir(path.join(assetsDir, 'First', 'data'), { recursive: true });
			await fs.writeFile(path.join(assetsDir, 'First', 'sound', 'click.wav'), new Uint8Array([1, 2, 3]));
			await fs.writeFile(path.join(assetsDir, 'First', 'data', 'config.json'), new Uint8Array([4, 5, 6]));
			await addPackage('Second', 'second01', createTestJta([invalidTexture], [{ textureIndex: 0 }]));

			await t.throwsAsync(
				() =>
					doc.transform(
						publish({
							output: outputDir,
							basePath: assetsDir,
							fileExtension: 'fui',
							encoder: sharp,
							fs: createFs(),
						}),
					),
				{ message: expectedMessage },
			);
			t.false(
				await fs
					.stat(outputDir)
					.then(() => true)
					.catch(() => false),
				`${name}: no release output`,
			);
			t.false(
				await fs
					.stat(generatedDir)
					.then(() => true)
					.catch(() => false),
				`${name}: no generated code output`,
			);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	}
});

test('publish: CocosCreator rotated atlas uses rotationDir=1 (+90° CW pixels, unrotated sprite rect) and restores pixel-identically', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-cocos-rot-'));
	const assetsDir = path.join(tmpDir, 'assets');
	const pkgDir = path.join(assetsDir, 'RotPkg');
	const publishDir = path.join(tmpDir, 'release');
	const restoredDir = path.join(tmpDir, 'restored');
	try {
		await fs.mkdir(pkgDir, { recursive: true });
		// Build an asymmetric 14x58 image with distinct quadrant colors so +90° vs -90° rotation is unambiguous.
		const width = 14;
		const height = 58;
		const rawPixels = new Uint8Array(width * height * 4);
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const offset = (y * width + x) * 4;
				const topHalf = y < height / 2;
				const leftHalf = x < width / 2;
				rawPixels[offset] = topHalf ? (leftHalf ? 240 : 40) : leftHalf ? 40 : 220;
				rawPixels[offset + 1] = topHalf ? (leftHalf ? 30 : 220) : leftHalf ? 50 : 210;
				rawPixels[offset + 2] = topHalf ? (leftHalf ? 30 : 40) : leftHalf ? 230 : 40;
				rawPixels[offset + 3] = 255;
			}
		}
		const sourcePath = path.join(pkgDir, 'card.png');
		await sharp(rawPixels, { raw: { width, height, channels: 4 } })
			.png()
			.toFile(sourcePath);

		// Add a 60x36 banner so the remaining 64x26 strip in a single 64x64 page forces 14x58 card to rotate to 58x14.
		const widePath = path.join(pkgDir, 'banner.png');
		await sharp({
			create: { width: 60, height: 36, channels: 4, background: { r: 100, g: 100, b: 100, alpha: 1 } },
		})
			.png()
			.toFile(widePath);

		const doc = new Document();
		doc.getRoot()
			.setProjectType(ProjectType.CocosCreator)
			.setSettings({
				publish: {
					atlasSetting: { maxSize: 64, allowRotation: true, sizeOption: 'pot', paging: false },
				},
			} as RootProjectSettings);
		const pkg = doc.createPackage('RotPkg').setId('rotpkg01');
		const card = doc
			.createImageResource('card')
			.setId('card01')
			.setPath('/')
			.setFileName('card.png')
			.setExported(true);
		const banner = doc
			.createImageResource('banner')
			.setId('banr01')
			.setPath('/')
			.setFileName('banner.png')
			.setExported(true);
		pkg.addResource(card).addResource(banner);

		await doc.transform(
			publish({
				output: publishDir,
				basePath: assetsDir,
				fs: createFs(),
				encoder: sharp,
				atlas: { allowRotation: true, powerOfTwo: true, maxSize: 64, padding: 2, multiPage: false },
			}),
		);

		const publishedDoc = await new NodeIO().readBinary(path.join(publishDir, 'RotPkg.bin'));
		const cardSprite = publishedDoc
			.getRoot()
			.getPackage('RotPkg')!
			.listAtlases()
			.flatMap((atlas) => atlas.listSprites())
			.find((sprite) => sprite.getItemId() === 'card01')!;
		t.truthy(cardSprite, 'card sprite exists in published CocosCreator binary');
		t.true(cardSprite.getRotated(), 'card sprite was rotated during packing');
		t.is(cardSprite.getRectWidth(), width, 'CocosCreator Block 2 sprite stores unrotated width');
		t.is(cardSprite.getRectHeight(), height, 'CocosCreator Block 2 sprite stores unrotated height');

		// Restore through the real Node restore pipeline and verify exact pixel round-trip.
		const restoreResult = await restoreNode({
			inputDir: publishDir,
			output: restoredDir,
			projectType: ProjectType.CocosCreator,
		});
		t.is(restoreResult.document.getRoot().getSettings().publish?.fileExtension, 'bin');
		const restoredCardPath = path.join(restoredDir, 'assets', 'RotPkg', 'card.png');
		const restoredRaw = await sharp(restoredCardPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
		t.is(restoredRaw.info.width, width);
		t.is(restoredRaw.info.height, height);
		t.deepEqual(
			new Uint8Array(restoredRaw.data),
			rawPixels,
			'restored CocosCreator rotated sprite matches source pixels',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: reachability closure excludes unexported unreferenced components and their dependencies', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-reachability-'));
	const assetsDir = path.join(tmpDir, 'assets');
	const outDir = path.join(tmpDir, 'release');
	try {
		await fs.mkdir(path.join(assetsDir, 'Main'), { recursive: true });
		await fs.mkdir(path.join(assetsDir, 'DepUsed'), { recursive: true });
		await fs.mkdir(path.join(assetsDir, 'DepOrphan'), { recursive: true });
		const png = await sharp({ create: { width: 8, height: 8, channels: 4, background: '#112233ff' } })
			.png()
			.toBuffer();
		await fs.writeFile(path.join(assetsDir, 'Main', 'used.png'), png);
		await fs.writeFile(path.join(assetsDir, 'Main', 'orphan.png'), png);

		const doc = new Document();
		doc.getRoot().setProjectType(ProjectType.Pixi);
		const depUsed = doc.createPackage('DepUsed').setId('depused1');
		depUsed.addResource(doc.createComponent('UsedBtn').setId('ubtn01').setExported(true));
		const depOrphan = doc.createPackage('DepOrphan').setId('deporph1');
		depOrphan.addResource(doc.createComponent('OrphanBtn').setId('obtn01').setExported(true));

		const main = doc.createPackage('Main').setId('mainpkg1');
		main.addResource(doc.createImageResource('used').setId('imgUsed').setPath('/').setFileName('used.png'));
		main.addResource(doc.createImageResource('orphan').setId('imgOrph').setPath('/').setFileName('orphan.png'));

		const entry = doc.createComponent('Entry').setId('cmpEntry').setExported(true);
		entry.addChild(doc.createGImage('u').setId('n0').setSrc('imgUsed'));
		entry.addChild(doc.createGComponent('ub').setId('n1').setSrc('ubtn01').setPackageId('depused1'));
		main.addResource(entry);

		const orphanComp = doc.createComponent('Orphan').setId('cmpOrph').setExported(false);
		orphanComp.addChild(doc.createGImage('o').setId('n0').setSrc('imgOrph'));
		orphanComp.addChild(doc.createGComponent('ob').setId('n1').setSrc('obtn01').setPackageId('deporph1'));
		main.addResource(orphanComp);

		await doc.transform(
			publish({
				output: outDir,
				packages: ['Main'],
				basePath: assetsDir,
				fs: createFs(),
				encoder: sharp,
				codeGeneration: false,
			}),
		);

		const published = await new NodeIO().readBinary(path.join(outDir, 'Main.fui'));
		const publishedMain = published.getRoot().getPackage('Main')!;
		const itemIds = publishedMain.listResources().map((r) => r.getId());
		t.true(itemIds.includes('cmpEntry'));
		t.true(itemIds.includes('imgUsed'));
		t.false(itemIds.includes('cmpOrph'), 'unexported unreferenced component is excluded');
		t.false(itemIds.includes('imgOrph'), 'image only used by unexported component is excluded');
		t.deepEqual(
			publishedMain.listDependencies().map((dep) => dep.getId()),
			['depused1'],
			'cross-package dependency from unexported unreferenced component is excluded',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: dotted high-res names, merged-branch high-res & MovieClips, Cocos2dx extractAlpha, and non-Unity bytes naming', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-p6-p9-'));
	const assetsDir = path.join(tmpDir, 'assets');
	const branchAssetsDir = path.join(tmpDir, 'assets_dev');
	const outDir = path.join(tmpDir, 'release');
	try {
		await fs.mkdir(path.join(assetsDir, 'Mixed'), { recursive: true });
		await fs.mkdir(path.join(branchAssetsDir, 'Mixed'), { recursive: true });
		const basePng = await sharp({
			create: { width: 10, height: 10, channels: 4, background: { r: 20, g: 40, b: 60, alpha: 0.5 } },
		})
			.png()
			.toBuffer();
		const hiPng = await sharp({
			create: { width: 20, height: 20, channels: 4, background: { r: 80, g: 100, b: 120, alpha: 0.5 } },
		})
			.png()
			.toBuffer();
		await fs.writeFile(path.join(assetsDir, 'Mixed', 'foo.bar.png'), basePng);
		await fs.writeFile(path.join(branchAssetsDir, 'Mixed', 'foo.bar.png'), basePng);
		await fs.writeFile(path.join(branchAssetsDir, 'Mixed', 'foo.bar@2x.png'), hiPng);
		await fs.writeFile(
			path.join(assetsDir, 'Mixed', 'clip.jta'),
			createTestJta([basePng], [{ textureIndex: 0, rectWidth: 10, rectHeight: 10 }], { width: 10, height: 10 }),
		);
		await fs.writeFile(
			path.join(branchAssetsDir, 'Mixed', 'clip_dev.jta'),
			createTestJta([hiPng], [{ textureIndex: 0, rectWidth: 20, rectHeight: 20 }], { width: 20, height: 20 }),
		);

		const doc = new Document();
		doc.getRoot()
			.setProjectType(ProjectType.Cocos2dx)
			.setBranches(['dev'])
			.setSettings({
				publish: {
					fileExtension: 'bytes',
					branchProcessing: 1,
					includeHighResolution: 1,
				},
			} as RootProjectSettings);
		const pkg = doc.createPackage('Mixed').setId('mixed001');
		pkg.setSourceAtlasSettings({ ...pkg.getSourceAtlasSettings(), useGlobal: false, extractAlpha: true });
		pkg.addResource(
			doc
				.createImageResource('foo.bar')
				.setId('mainImg')
				.setPath('/')
				.setFileName('foo.bar.png')
				.setExported(true),
		);
		pkg.addResource(
			doc
				.createImageResource('foo.bar')
				.setId('devImg')
				.setBranch('dev')
				.setPath('/')
				.setFileName('foo.bar.png')
				.setExported(true),
		);
		pkg.addResource(
			doc
				.createImageResource('foo.bar@2x')
				.setId('devImg2x')
				.setBranch('dev')
				.setPath('/')
				.setFileName('foo.bar@2x.png'),
		);
		pkg.addResource(
			doc.createMovieClipResource('clip').setId('mainMc').setPath('/').setFileName('clip.jta').setExported(true),
		);
		pkg.addResource(
			doc
				.createMovieClipResource('clip')
				.setId('devMc')
				.setBranch('dev')
				.setPath('/')
				.setFileName('clip_dev.jta')
				.setExported(true),
		);

		await doc.transform(
			publish({
				output: outDir,
				basePath: assetsDir,
				branch: 'dev',
				fs: createFs(),
				encoder: sharp,
				codeGeneration: false,
			}),
		);

		// Non-Unity with fileExtension='bytes' must NOT receive Unity's '_fui' suffix.
		t.truthy(
			await fs.stat(path.join(outDir, 'Mixed.bytes')).catch(() => null),
			'Cocos2dx bytes output omits _fui suffix',
		);
		t.falsy(await fs.stat(path.join(outDir, 'Mixed_fui.bytes')).catch(() => null));
		// Cocos2dx supports extractAlpha -> !a.png output.
		t.truthy(
			await fs.stat(path.join(outDir, 'Mixed_atlas0!a.png')).catch(() => null),
			'Cocos2dx supports extractAlpha',
		);

		const parsed = parsePackageBinary(new Uint8Array(await fs.readFile(path.join(outDir, 'Mixed.bytes'))));
		const byId = new Map(parsed.items.map((item) => [item.id, item]));
		t.deepEqual(
			byId.get('mainImg')?.highResolutionItems,
			['devImg2x'],
			'dotted extensionless name links @2x after branch merge',
		);
		t.deepEqual(byId.get('mainImg')?.branchItems, ['devImg'], 'merged image keeps branch alias');
		t.deepEqual(byId.get('mainMc')?.branchItems, ['devMc'], 'merged movieclip keeps branch alias');
		t.is(byId.get('mainMc')?.width, 20, 'branch movieclip loaded from assets_dev with custom fileName');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish context resolves active-branch overrides for skeleton image and misc dependencies', async (t) => {
	const doc = new Document();
	doc.getRoot().setBranches(['dev']);
	const pkg = doc.createPackage('SkeletonDeps').setId('skeldeps');

	pkg.addResource(
		doc
			.createMiscResource('hero.atlas')
			.setId('atlasMain')
			.setPath('/spine/')
			.setFile('hero.atlas')
			.setExported(false),
	);
	pkg.addResource(
		doc
			.createMiscResource('hero.atlas')
			.setId('atlasDev')
			.setBranch('dev')
			.setPath('/spine/')
			.setFile('hero.atlas')
			.setExported(false),
	);
	pkg.addResource(
		doc
			.createMiscResource('shared.atlas')
			.setId('atlasShared')
			.setPath('/spine/')
			.setFile('shared.atlas')
			.setExported(false),
	);
	pkg.addResource(
		doc.createImageResource('hero').setId('texMain').setPath('/spine/').setFileName('hero.png').setExported(false),
	);
	pkg.addResource(
		doc
			.createImageResource('hero')
			.setId('texDev')
			.setBranch('dev')
			.setPath('/spine/')
			.setFileName('hero.png')
			.setExported(false),
	);
	pkg.addResource(
		doc
			.createSpineResource('hero')
			.setId('skelMain')
			.setPath('/spine/')
			.setFile('hero.skel')
			.setExported(true)
			.setRequireIds(['atlasMain', 'atlasShared', 'texMain']),
	);

	const merged = await preparePackagePublishContext(pkg, undefined, undefined, {
		projectType: ProjectType.Unity,
		activeBranch: 'dev',
		includeBranches: false,
		includeHighResolution: 0,
	});
	t.deepEqual([...merged.publishedResourceIds], ['skelMain']);
	t.deepEqual([...merged.exportedResourceIds].sort(), ['atlasDev', 'atlasShared', 'skelMain', 'texDev']);
	t.deepEqual([...merged.skeletonDependencyImageIds], ['texDev']);
	t.deepEqual([...merged.skeletonDependencyMiscIds].sort(), ['atlasDev', 'atlasShared']);

	// Excluded active-branch override falls back to the main-branch dependency.
	pkg.setSourceAtlasSettings({ ...pkg.getSourceAtlasSettings(), excludedResourceIds: ['texDev'] });
	const fallback = await preparePackagePublishContext(pkg, undefined, undefined, {
		projectType: ProjectType.Unity,
		activeBranch: 'dev',
		includeBranches: false,
		includeHighResolution: 0,
	});
	t.deepEqual([...fallback.skeletonDependencyImageIds], ['texMain']);
	t.deepEqual([...fallback.skeletonDependencyMiscIds].sort(), ['atlasDev', 'atlasShared']);

	// Separate-branches mode retains main-branch skeleton dependency IDs.
	pkg.setSourceAtlasSettings({ ...pkg.getSourceAtlasSettings(), excludedResourceIds: [] });
	const separated = await preparePackagePublishContext(pkg, undefined, undefined, {
		projectType: ProjectType.Unity,
		activeBranch: 'dev',
		includeBranches: true,
		includeHighResolution: 0,
	});
	t.deepEqual([...separated.skeletonDependencyImageIds], ['texMain']);
	t.deepEqual([...separated.skeletonDependencyMiscIds].sort(), ['atlasMain', 'atlasShared']);
});

test('publish: merged active branch exports branch-overridden skeleton texture and atlas sidecars', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-branch-skel-'));
	const assetsDir = path.join(tmpDir, 'assets');
	const branchAssetsDir = path.join(tmpDir, 'assets_dev');
	const outDir = path.join(tmpDir, 'release');

	try {
		await fs.mkdir(path.join(assetsDir, 'Loader', 'spine'), { recursive: true });
		await fs.mkdir(path.join(branchAssetsDir, 'Loader', 'spine'), { recursive: true });

		const mainPng = await sharp({
			create: { width: 16, height: 16, channels: 4, background: { r: 220, g: 30, b: 30, alpha: 1 } },
		})
			.png()
			.toBuffer();
		const devPng = await sharp({
			create: { width: 24, height: 24, channels: 4, background: { r: 30, g: 90, b: 220, alpha: 1 } },
		})
			.png()
			.toBuffer();

		await fs.writeFile(path.join(assetsDir, 'Loader', 'spine', 'alien-pro.skel'), 'main skel');
		await fs.writeFile(path.join(assetsDir, 'Loader', 'spine', 'alien-pma.atlas'), 'main atlas');
		await fs.writeFile(path.join(assetsDir, 'Loader', 'spine', 'alien-pma.png'), mainPng);
		await fs.writeFile(path.join(assetsDir, 'Loader', 'spine', 'alien-pma2.png'), mainPng);
		await fs.writeFile(path.join(branchAssetsDir, 'Loader', 'spine', 'alien-pma.atlas'), 'dev atlas');
		await fs.writeFile(path.join(branchAssetsDir, 'Loader', 'spine', 'alien-pma.png'), devPng);
		await fs.writeFile(path.join(branchAssetsDir, 'Loader', 'spine', 'alien-pma2.png'), devPng);

		const doc = new Document();
		doc.getRoot()
			.setProjectType(ProjectType.Unity)
			.setBranches(['dev'])
			.setSettings({
				publish: {
					branchProcessing: 1,
				},
			} as RootProjectSettings);

		const pkg = doc.createPackage('Loader').setId('loader01').setPublishName('Loader');
		pkg.addResource(
			doc
				.createMiscResource('alien-pma.atlas')
				.setId('miscMain')
				.setPath('/spine/')
				.setFile('alien-pma.atlas')
				.setExported(false),
		);
		pkg.addResource(
			doc
				.createMiscResource('alien-pma.atlas')
				.setId('miscDev')
				.setBranch('dev')
				.setPath('/spine/')
				.setFile('alien-pma.atlas')
				.setExported(false),
		);
		pkg.addResource(
			doc
				.createImageResource('alien-pma')
				.setId('imgMain')
				.setPath('/spine/')
				.setFileName('alien-pma.png')
				.setWidth(16)
				.setHeight(16)
				.setExported(false),
		);
		pkg.addResource(
			doc
				.createImageResource('alien-pma')
				.setId('imgDev')
				.setBranch('dev')
				.setPath('/spine/')
				.setFileName('alien-pma.png')
				.setWidth(24)
				.setHeight(24)
				.setExported(false),
		);
		pkg.addResource(
			doc
				.createImageResource('alien-pma2')
				.setId('imgExportedMain')
				.setPath('/spine/')
				.setFileName('alien-pma2.png')
				.setWidth(16)
				.setHeight(16)
				.setExported(true),
		);
		pkg.addResource(
			doc
				.createImageResource('alien-pma2')
				.setId('imgExportedDev')
				.setBranch('dev')
				.setPath('/spine/')
				.setFileName('alien-pma2.png')
				.setWidth(24)
				.setHeight(24)
				.setExported(true),
		);
		pkg.addResource(
			doc
				.createSpineResource('alien-pro')
				.setId('spineMain')
				.setPath('/spine/')
				.setFile('alien-pro.skel')
				.setExported(true)
				.setRequireIds(['miscMain', 'imgMain', 'imgExportedMain'])
				.setAtlasNames(['alien-pma']),
		);

		await doc.transform(
			publish({
				output: outDir,
				packages: ['Loader'],
				branch: 'dev',
				fs: createFs(),
				encoder: sharp,
				basePath: assetsDir,
				codeGeneration: false,
			}),
		);

		t.is(await fs.readFile(path.join(outDir, 'alien-pro.skel.bytes'), 'utf8'), 'main skel');
		t.is(
			await fs.readFile(path.join(outDir, 'alien-pma.atlas.txt'), 'utf8'),
			'dev atlas',
			'overridden skeleton atlas sidecar is exported from active branch',
		);
		t.deepEqual(
			await fs.readFile(path.join(outDir, 'alien-pma.png')),
			devPng,
			'unexported overridden skeleton texture sidecar is exported from active branch',
		);
		t.deepEqual(
			await fs.readFile(path.join(outDir, 'alien-pma2.png')),
			devPng,
			'exported overridden skeleton texture sidecar is exported from active branch',
		);
		t.falsy(
			await fs.stat(path.join(outDir, 'Loader_atlas0.png')).catch(() => null),
			'overridden skeleton texture images are not packed into a UI atlas',
		);

		const parsed = parsePackageBinary(new Uint8Array(await fs.readFile(path.join(outDir, 'Loader_fui.bytes'))));
		const byId = new Map(parsed.items.map((item) => [item.id, item]));
		t.is(byId.get('spineMain')?.file, 'alien-pro.skel.bytes');
		t.false(byId.has('miscMain'), 'skeleton-only misc dependency stays sidecar-only');
		t.false(byId.has('miscDev'), 'overridden skeleton-only misc dependency stays sidecar-only');
		t.false(byId.has('imgMain'), 'skeleton-only image dependency stays sidecar-only');
		t.false(byId.has('imgDev'), 'overridden skeleton-only image dependency stays sidecar-only');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('resolvePublishOptions and publishNode support includeHighResolution overrides and publish FairyGUI-Editor Basic+Builder cleanly', async (t) => {
	const fairyPath = getFixtureProjectPath('FairyGUI-Editor', 'ui/FairyGUI-Editor.fairy');
	const publishJsonPath = path.join(path.dirname(fairyPath), 'settings', 'Publish.json');
	const publishJsonBefore = await fs.readFile(publishJsonPath, 'utf8');
	const io = new NodeIO();
	const probeDoc = await io.readProject(fairyPath);

	t.is(resolvePublishOptions(probeDoc).includeHighResolution, 5);
	t.is(resolvePublishOptions(probeDoc, { includeHighResolution: 0 }).includeHighResolution, 0);
	t.is(resolvePublishOptions(probeDoc, { includeHighResolution: 1 }).includeHighResolution, 1);
	t.is(resolvePublishOptions(probeDoc, { includeHighResolution: 7 }).includeHighResolution, 7);
	for (const bad of [-1, 8, 1.5, Number.NaN]) {
		t.throws(() => resolvePublishOptions(probeDoc, { includeHighResolution: bad }), {
			message: /includeHighResolution/,
		});
	}

	const outZero = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-hires-zero-'));
	const outTwoX = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-hires-2x-'));
	try {
		const docZero = await io.readProject(fairyPath);
		docZero.getRoot().setProjectType(ProjectType.LayaBox);
		const resolvedZero = resolvePublishOptions(docZero, {
			targetProjectType: ProjectType.LayaBox,
			packages: ['Basic', 'Builder'],
			includeHighResolution: 0,
		});
		await publishNode({
			document: docZero,
			output: outZero,
			compressed: resolvedZero.compressed,
			fileExtension: resolvedZero.fileExtension,
			includeHighResolution: resolvedZero.includeHighResolution,
			packages: resolvedZero.packages,
			atlas: resolvedZero.atlas,
			allowProjectPlugins: false,
		});

		const builderBinZero = await io.readBinary(path.join(outZero, 'Builder.fui'));
		const builderPkgZero = builderBinZero.getRoot().getPackage('Builder')!;
		t.truthy(builderPkgZero);
		const builderSpriteIdsZero = new Set(
			builderPkgZero.listAtlases().flatMap((atlasNode) => atlasNode.listSprites().map((sp) => sp.getItemId())),
		);
		for (const svgId of ['n8o8a7iug2', 'n8o8a7iug3', 'mmf5a7iuj0', 'g5gnixics7']) {
			t.true(builderSpriteIdsZero.has(svgId), `Builder atlas includes rasterized 1x inline-style SVG ${svgId}`);
		}
		for (const highResSvgId of ['n8o8a7iug4', 'n8o8a7iug5', 'o17vixicwe']) {
			t.false(builderSpriteIdsZero.has(highResSvgId), `includeHighResolution: 0 omits ${highResSvgId}`);
		}
		t.false(
			builderPkgZero.listResources().some((res) => {
				const getter = (res as { getHighResolutionItemIds?: () => Array<string | null> })
					.getHighResolutionItemIds;
				return getter?.call(res).some(Boolean) ?? false;
			}),
			'includeHighResolution: 0 omits @2x/@4x references from Builder.fui',
		);

		const basicBinZero = await io.readBinary(path.join(outZero, 'Basic.fui'));
		const basicPkgZero = basicBinZero.getRoot().getPackage('Basic')!;
		t.false(
			basicPkgZero.listResources().some((res) => {
				const getter = (res as { getHighResolutionItemIds?: () => Array<string | null> })
					.getHighResolutionItemIds;
				return getter?.call(res).some(Boolean) ?? false;
			}),
			'includeHighResolution: 0 omits @2x/@4x references from Basic.fui',
		);

		// Verify menubar_bg.png (au3nf) has 1px duplicatePadding on all 4 edges and all 4 corners.
		const menubarAtlas = builderPkgZero
			.listAtlases()
			.find((entry) => entry.listSprites().some((sp) => sp.getItemId() === 'au3nf'))!;
		t.truthy(menubarAtlas, 'menubar_bg.png (au3nf) is packed in a Builder atlas');
		const menubarSprite = menubarAtlas.listSprites().find((sp) => sp.getItemId() === 'au3nf')!;
		const menubarAtlasFile = menubarAtlas.getFile().startsWith('Builder_')
			? menubarAtlas.getFile()
			: `Builder_${menubarAtlas.getFile()}`;
		const { data, info } = await sharp(path.join(outZero, menubarAtlasFile))
			.ensureAlpha()
			.raw()
			.toBuffer({ resolveWithObject: true });
		const px = (x: number, y: number) => {
			const offset = (y * info.width + x) * info.channels;
			return [data[offset], data[offset + 1], data[offset + 2], data[offset + 3]];
		};
		const mx = menubarSprite.getRectX();
		const my = menubarSprite.getRectY();
		const mw = menubarSprite.getRectWidth();
		const mh = menubarSprite.getRectHeight();
		t.true(mx >= 1 && my >= 1 && mx + mw < info.width && my + mh < info.height);
		t.deepEqual(px(mx, my - 1), px(mx, my), 'menubar_bg top edge duplicated');
		t.deepEqual(px(mx, my + mh), px(mx, my + mh - 1), 'menubar_bg bottom edge duplicated');
		t.deepEqual(px(mx - 1, my), px(mx, my), 'menubar_bg left edge duplicated');
		t.deepEqual(px(mx + mw, my), px(mx + mw - 1, my), 'menubar_bg right edge duplicated');
		t.deepEqual(px(mx - 1, my - 1), px(mx, my), 'menubar_bg top-left corner duplicated');
		t.deepEqual(px(mx + mw, my - 1), px(mx + mw - 1, my), 'menubar_bg top-right corner duplicated');
		t.deepEqual(px(mx - 1, my + mh), px(mx, my + mh - 1), 'menubar_bg bottom-left corner duplicated');
		t.deepEqual(px(mx + mw, my + mh), px(mx + mw - 1, my + mh - 1), 'menubar_bg bottom-right corner duplicated');

		// Override with bitmask 1 (2x only): keeps @2x slot 0 and omits @4x slot 2.
		const docTwoX = await io.readProject(fairyPath);
		docTwoX.getRoot().setProjectType(ProjectType.LayaBox);
		const resolvedTwoX = resolvePublishOptions(docTwoX, {
			targetProjectType: ProjectType.LayaBox,
			packages: ['Builder'],
			includeHighResolution: 1,
		});
		await publishNode({
			document: docTwoX,
			output: outTwoX,
			compressed: resolvedTwoX.compressed,
			fileExtension: resolvedTwoX.fileExtension,
			includeHighResolution: resolvedTwoX.includeHighResolution,
			packages: resolvedTwoX.packages,
			atlas: resolvedTwoX.atlas,
			allowProjectPlugins: false,
		});
		const builderBinTwoX = await io.readBinary(path.join(outTwoX, 'Builder.fui'));
		const builderPkgTwoX = builderBinTwoX.getRoot().getPackage('Builder')!;
		const highResSlots = builderPkgTwoX
			.listResources()
			.map(
				(res) =>
					(res as { getHighResolutionItemIds?: () => Array<string | null> }).getHighResolutionItemIds?.() ??
					[],
			)
			.filter((slots) => slots.length > 0);
		t.true(
			highResSlots.some((slots) => Boolean(slots[0])),
			'includeHighResolution: 1 keeps @2x variants',
		);
		t.true(
			highResSlots.every((slots) => !slots[1] && !slots[2]),
			'includeHighResolution: 1 omits @3x/@4x variants',
		);
		t.is(await fs.readFile(publishJsonPath, 'utf8'), publishJsonBefore, 'Publish.json on disk is untouched');
	} finally {
		await fs.rm(outZero, { recursive: true, force: true });
		await fs.rm(outTwoX, { recursive: true, force: true });
	}
});

test('PUBLISH_TARGET_PROFILES covers all 18 ProjectType values and fails closed for project-I/O-only types', async (t) => {
	t.is(PUBLISH_TARGET_PROFILES.length, PROJECT_TYPE_DESCRIPTORS.length);
	for (const descriptor of PROJECT_TYPE_DESCRIPTORS) {
		const profile = getPublishTargetProfile(descriptor.id);
		t.is(profile.projectType, descriptor.id);
	}
	t.throws(() => getPublishTargetProfile(999), { message: /Unsupported project type/u });

	for (const legacyType of [ProjectType.Flash, ProjectType.Starling, ProjectType.Haxe]) {
		const profile = getPublishTargetProfile(legacyType);
		t.is(profile.supportTier, 'project-io-only');
		t.false(profile.browserPublishable);
		t.throws(() => assertPublishableTargetProfile(legacyType), { message: /project I\/O only/u });

		const doc = new Document();
		doc.getRoot().setProjectType(legacyType);
		const pkg = doc.createPackage('LegacyPkg').setId('legacypk');
		pkg.addResource(doc.createComponent('Main').setId('main0001').setExported(true));

		t.throws(() => resolvePublishOptions(doc), { message: /project I\/O only/u });

		let writes = 0;
		let hookCalls = 0;
		await t.throwsAsync(
			doc.transform(
				publish({
					output: 'out',
					fs: {
						join: (...parts) => parts.join('/'),
						async mkdir() {
							writes++;
						},
						async writeFileRaw() {
							writes++;
						},
					},
					plugins: [
						{
							name: 'probe',
							plugin: {
								onPublishStart() {
									hookCalls++;
								},
							},
						},
					],
				}),
			),
			{ message: /project I\/O only/u },
		);
		t.is(writes, 0, 'fail-closed legacy publish creates no output');
		t.is(hookCalls, 0, 'fail-closed legacy publish aborts before hooks');
	}
});

test('publish: targetProjectType override publishes CocosCreator binary without mutating Document root', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-target-override-'));
	const assetsDir = path.join(tmpDir, 'assets');
	const outDir = path.join(tmpDir, 'release');
	try {
		await fs.mkdir(path.join(assetsDir, 'Demo'), { recursive: true });
		const cardPng = await sharp({
			create: { width: 40, height: 12, channels: 4, background: { r: 30, g: 120, b: 220, alpha: 1 } },
		})
			.png()
			.toBuffer();
		await fs.writeFile(path.join(assetsDir, 'Demo', 'card.png'), cardPng);

		const doc = new Document();
		doc.getRoot()
			.setProjectType(ProjectType.Unity)
			.setSettings({
				publish: {
					fileExtension: 'bytes',
					atlasSetting: { allowRotation: true, maxSize: 128, trimImage: false },
				},
			} as RootProjectSettings);
		const pkg = doc.createPackage('Demo').setId('demo0001');
		pkg.addResource(
			doc.createImageResource('card').setId('card01').setPath('/').setFileName('card.png').setExported(true),
		);

		await publishNode({
			document: doc,
			output: outDir,
			assetsPath: assetsDir,
			targetProjectType: ProjectType.CocosCreator,
			codeGeneration: false,
			allowProjectPlugins: false,
		});

		t.is(doc.getRoot().getProjectType(), ProjectType.Unity, 'Document projectType remains Unity');
		const outputFiles = (await fs.readdir(outDir)).sort();
		t.true(outputFiles.includes('Demo.bin'), 'CocosCreator target emits Demo.bin instead of Demo_fui.bytes');
		t.false(outputFiles.includes('Demo_fui.bytes'));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: official FairyGUI-cocoscreator sample matches reference .bin release layout, binary semantics, and fairygui-cc codegen', async (t) => {
	t.is(getPublishTargetProfile(ProjectType.CocosCreator).supportTier, 'tier1');

	const io = new NodeIO();
	const doc = await io.readProject(COCOS_CREATOR_EXAMPLES_FAIRY);
	t.is(doc.getRoot().getProjectType(), ProjectType.CocosCreator);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-cocoscreator-tier1-'));
	const releaseDir = path.join(tmpDir, 'release');
	const codeDir = path.join(tmpDir, 'generated');
	const basePath = path.join(path.dirname(COCOS_CREATOR_EXAMPLES_FAIRY), 'assets');
	const referenceNames = await readReferenceReleaseNames(COCOS_CREATOR_RELEASE_DIR);

	try {
		const bagPkg = doc.getRoot().getPackage('Bag');
		t.truthy(bagPkg);
		bagPkg!.setGenCode(true);
		const currentSettings = doc.getRoot().getSettings() as RootProjectSettings;
		doc.getRoot().setSettings({
			...currentSettings,
			publish: {
				...(currentSettings.publish ?? {}),
				codeGeneration: {
					...(currentSettings.publish?.codeGeneration ?? {}),
					allowGenCode: true,
					codePath: codeDir,
				},
			},
		});

		await fs.mkdir(path.join(codeDir, 'Bag'), { recursive: true });
		await fs.writeFile(
			path.join(codeDir, 'Bag', 'StaleGenerated.ts'),
			'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/\nexport {};\n',
			'utf8',
		);
		await fs.writeFile(path.join(codeDir, 'Bag', 'Handwritten.ts'), 'export const keep = true;\n', 'utf8');

		await publishNode({
			document: doc,
			output: releaseDir,
			assetsPath: basePath,
			allowProjectPlugins: false,
		});

		const outputNames = (await fs.readdir(releaseDir)).sort();
		t.deepEqual(
			outputNames,
			referenceNames,
			'CocosCreator publish matches the pinned official reference release layout exactly',
		);
		t.false(outputNames.some((name) => /_fui\.bytes$/i.test(name)));

		// Verify loose audio bytes match official reference artifacts.
		for (const audioFile of ['Basics_gojg7u.wav', 'Basics_o4lt7w.wav', 'Transition_lvxrs.mp3']) {
			const emittedBytes = await fs.readFile(path.join(releaseDir, audioFile));
			const refBytes = await fs.readFile(path.join(COCOS_CREATOR_RELEASE_DIR, audioFile));
			t.deepEqual(emittedBytes, refBytes, `loose audio matches reference: ${audioFile}`);
		}

		// Compare every published .bin package semantically against the official reference .bin.
		const binFiles = referenceNames.filter((name) => name.endsWith('.bin'));
		t.is(binFiles.length, 16);
		let rotatedSpriteCount = 0;

		for (const binFile of binFiles) {
			const emittedRaw = await fs.readFile(path.join(releaseDir, binFile));
			const refRaw = await fs.readFile(path.join(COCOS_CREATOR_RELEASE_DIR, binFile));
			const emittedParsed = parsePackageBinary(
				new Uint8Array(emittedRaw.buffer, emittedRaw.byteOffset, emittedRaw.byteLength),
			);
			const refParsed = parsePackageBinary(new Uint8Array(refRaw.buffer, refRaw.byteOffset, refRaw.byteLength));

			t.is(emittedRaw[8], 0, `${binFile}: CocosCreator binary header compressed flag must be 0`);
			t.is(refRaw[8], 0, `${binFile}: reference CocosCreator binary header compressed flag is 0`);

			const nonAtlasSummary = (parsed: ReturnType<typeof parsePackageBinary>) =>
				parsed.items
					.filter((item) => item.type !== 4)
					.map((item) => ({
						id: item.id,
						type: item.type,
						file: item.file,
					}))
					.sort((a, b) => (a.id ?? '').localeCompare(b.id ?? ''));
			t.deepEqual(
				nonAtlasSummary(emittedParsed),
				nonAtlasSummary(refParsed),
				`${binFile}: non-atlas package items match official reference`,
			);

			const emittedDoc = await io.readBinary(path.join(releaseDir, binFile));
			const refDoc = await io.readBinary(path.join(COCOS_CREATOR_RELEASE_DIR, binFile));
			const emittedPkg = emittedDoc.getRoot().listPackages()[0]!;
			const refPkg = refDoc.getRoot().listPackages()[0]!;
			t.is(emittedPkg.getId(), refPkg.getId(), `${binFile}: package ID matches`);
			t.is(emittedPkg.getName(), refPkg.getName(), `${binFile}: package name matches`);
			t.deepEqual(
				emittedPkg.listDependencies().map((dep) => ({ id: dep.getId(), name: dep.getName() })),
				refPkg.listDependencies().map((dep) => ({ id: dep.getId(), name: dep.getName() })),
				`${binFile}: dependencies match`,
			);
			for (const atlasNode of emittedPkg.listAtlases()) {
				for (const sprite of atlasNode.listSprites()) {
					if (!sprite.getRotated()) continue;
					rotatedSpriteCount += 1;
					const img = emittedPkg
						.listImageResources()
						.find((candidate) => candidate.getId() === sprite.getItemId());
					if (img) {
						t.true(
							sprite.getRectWidth() <= sprite.getOriginalWidth() &&
								sprite.getRectHeight() <= sprite.getOriginalHeight(),
							`${binFile}/${sprite.getItemId()}: rotationDir=1 keeps unrotated image sprite bounds within original dimensions`,
						);
					}
				}
			}
		}

		t.true(rotatedSpriteCount > 0, 'official CocosCreator demo exercises rotated sprites (allowRotation=true)');

		// Verify HitTest.bin: BinaryReader decodes all 3 pixel hit-test masks from the official reference
		// (whose legacy button1..3.xml still carry pre-3.0 `forHitTest="true"`), while formal `<component hitTest="..."/>`
		// on button4 matches the official reference identically.
		const emittedHitTest = await io.readBinary(path.join(releaseDir, 'HitTest.bin'));
		const refHitTest = await io.readBinary(path.join(COCOS_CREATOR_RELEASE_DIR, 'HitTest.bin'));
		const countPixelHitTests = (binaryDoc: Document) =>
			binaryDoc
				.getRoot()
				.listPackages()[0]!
				.listImageResources()
				.filter((image) => Boolean(image.getPixelHitTestData())).length;
		t.is(countPixelHitTests(refHitTest), 3, 'BinaryReader decodes all 3 official reference pixel hit-test masks');
		const emittedButton4 = emittedHitTest
			.getRoot()
			.listPackages()[0]!
			.listComponents()
			.find((comp) => comp.getId() === 'blfwi');
		const refButton4 = refHitTest
			.getRoot()
			.listPackages()[0]!
			.listComponents()
			.find((comp) => comp.getId() === 'blfwi');
		t.truthy(emittedButton4?.getHitTest());
		t.is(emittedButton4?.getHitTest(), refButton4?.getHitTest(), 'HitTest.bin button4 hitTest matches reference');

		// Verify fairygui-cc TypeScript codegen & stale-file cleanup on Bag package.
		const generatedBagFiles = (await fs.readdir(path.join(codeDir, 'Bag'))).sort();
		t.false(generatedBagFiles.includes('StaleGenerated.ts'), 'marked stale generated TS file was removed');
		t.true(generatedBagFiles.includes('Handwritten.ts'), 'unmarked user TS file was preserved');
		t.true(generatedBagFiles.includes('BagBinder.ts'));
		const binderContent = await fs.readFile(path.join(codeDir, 'Bag', 'BagBinder.ts'), 'utf8');
		t.true(binderContent.includes('import * as fgui from "fairygui-cc";'));
		t.true(binderContent.includes('fgui.UIObjectFactory.setExtension('));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: official FairyGUI-threejs sample matches reference .fui release layout, binary semantics, and fairygui-three codegen', async (t) => {
	const profile = getPublishTargetProfile(ProjectType.ThreeJS);
	t.is(profile.supportTier, 'tier1');
	t.is(profile.binary.defaultExtension, 'fui');
	t.is(profile.binary.compression, 'forbidden');
	t.false(profile.atlas.allowRotation);
	t.true(profile.browserPublishable);

	const io = new NodeIO();
	const doc = await io.readProject(THREEJS_EXAMPLES_FAIRY);
	t.is(doc.getRoot().getProjectType(), ProjectType.ThreeJS);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-threejs-tier1-'));
	const releaseDir = path.join(tmpDir, 'release');
	const codeDir = path.join(tmpDir, 'generated');
	const basePath = path.join(path.dirname(THREEJS_EXAMPLES_FAIRY), 'assets');
	const referenceNames = await readReferenceReleaseNames(THREEJS_RELEASE_DIR);

	try {
		const pkg = doc.getRoot().getPackage('Package1');
		t.truthy(pkg);
		pkg!.setGenCode(true);
		const currentSettings = doc.getRoot().getSettings() as RootProjectSettings;
		doc.getRoot().setSettings({
			...currentSettings,
			publish: {
				...(currentSettings.publish ?? {}),
				codeGeneration: {
					...(currentSettings.publish?.codeGeneration ?? {}),
					allowGenCode: true,
					codePath: codeDir,
				},
			},
		});

		await fs.mkdir(path.join(codeDir, 'Package1'), { recursive: true });
		await fs.writeFile(
			path.join(codeDir, 'Package1', 'StaleGenerated.ts'),
			'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/\nexport {};\n',
			'utf8',
		);
		await fs.writeFile(path.join(codeDir, 'Package1', 'Handwritten.ts'), 'export const keep = true;\n', 'utf8');

		await publishNode({
			document: doc,
			output: releaseDir,
			assetsPath: basePath,
			allowProjectPlugins: false,
		});

		const outputNames = (await fs.readdir(releaseDir)).sort();
		t.deepEqual(
			outputNames,
			referenceNames,
			'ThreeJS publish matches the pinned official reference release layout exactly',
		);
		t.deepEqual(outputNames, ['Package1.fui', 'Package1_atlas0.png']);

		const emittedRaw = await fs.readFile(path.join(releaseDir, 'Package1.fui'));
		const refRaw = await fs.readFile(path.join(THREEJS_RELEASE_DIR, 'Package1.fui'));
		t.is(emittedRaw[8], 0, 'ThreeJS binary header compressed flag must be 0');
		t.is(refRaw[8], 0, 'reference ThreeJS binary header compressed flag is 0');

		const emittedParsed = parsePackageBinary(
			new Uint8Array(emittedRaw.buffer, emittedRaw.byteOffset, emittedRaw.byteLength),
		);
		const refParsed = parsePackageBinary(new Uint8Array(refRaw.buffer, refRaw.byteOffset, refRaw.byteLength));
		const nonAtlasSummary = (parsed: ReturnType<typeof parsePackageBinary>) =>
			parsed.items
				.filter((item) => item.type !== 4)
				.map((item) => ({
					id: item.id,
					type: item.type,
					file: item.file,
				}))
				.sort((a, b) => (a.id ?? '').localeCompare(b.id ?? ''));
		t.deepEqual(nonAtlasSummary(emittedParsed), nonAtlasSummary(refParsed));

		const emittedDoc = await io.readBinary(path.join(releaseDir, 'Package1.fui'));
		const refDoc = await io.readBinary(path.join(THREEJS_RELEASE_DIR, 'Package1.fui'));
		const emittedPkg = emittedDoc.getRoot().listPackages()[0]!;
		const refPkg = refDoc.getRoot().listPackages()[0]!;
		t.is(emittedPkg.getId(), refPkg.getId());
		t.is(emittedPkg.getName(), refPkg.getName());
		const emittedMain = emittedPkg.listComponents().find((comp) => comp.getName() === 'Main');
		const refMain = refPkg.listComponents().find((comp) => comp.getName() === 'Main');
		t.truthy(emittedMain);
		t.is(emittedMain?.listChildren().length, refMain?.listChildren().length);

		const emittedSprites = emittedPkg.listAtlases().flatMap((atlasNode) => atlasNode.listSprites());
		const refSprites = refPkg.listAtlases().flatMap((atlasNode) => atlasNode.listSprites());
		t.is(emittedSprites.length, 1);
		t.is(refSprites.length, 1);
		t.false(emittedSprites[0]!.getRotated());
		t.is(emittedSprites[0]!.getRectX(), refSprites[0]!.getRectX());
		t.is(emittedSprites[0]!.getRectY(), refSprites[0]!.getRectY());
		t.is(emittedSprites[0]!.getRectWidth(), refSprites[0]!.getRectWidth());
		t.is(emittedSprites[0]!.getRectHeight(), refSprites[0]!.getRectHeight());

		const emittedAtlasMeta = await sharp(path.join(releaseDir, 'Package1_atlas0.png')).metadata();
		const refAtlasMeta = await sharp(path.join(THREEJS_RELEASE_DIR, 'Package1_atlas0.png')).metadata();
		t.is(emittedAtlasMeta.width, refAtlasMeta.width);
		t.is(emittedAtlasMeta.height, refAtlasMeta.height);

		const generatedFiles = (await fs.readdir(path.join(codeDir, 'Package1'))).sort();
		t.false(generatedFiles.includes('StaleGenerated.ts'), 'marked stale generated TS file was removed');
		t.true(generatedFiles.includes('Handwritten.ts'), 'unmarked user TS file was preserved');
		t.true(generatedFiles.includes('Package1Binder.ts'));
		t.true(generatedFiles.includes('UI_Main.ts'));

		const binderContent = await fs.readFile(path.join(codeDir, 'Package1', 'Package1Binder.ts'), 'utf8');
		t.true(binderContent.includes('import * as fgui from "fairygui-three";'));
		t.true(binderContent.includes('fgui.UIObjectFactory.setExtension(UI_Main.URL, UI_Main);'));

		const mainContent = await fs.readFile(path.join(codeDir, 'Package1', 'UI_Main.ts'), 'utf8');
		t.true(mainContent.includes('import * as fgui from "fairygui-three";'));
		t.true(mainContent.includes('public m_logo:fgui.GImage;'));
		t.true(mainContent.includes('fgui.UIPackage.createObject("Package1","Main")'));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: Egret rotated atlas uses rotationDir=1 (+90° CW pixels, unrotated sprite rect) and supports optional compression', async (t) => {
	const profile = getPublishTargetProfile(ProjectType.Egret);
	t.is(profile.supportTier, 'tier1');
	t.is(profile.binary.defaultExtension, 'fui');
	t.is(profile.binary.compression, 'optional');
	t.true(profile.atlas.allowRotation);
	t.true(profile.browserPublishable);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-egret-rot-'));
	const assetsDir = path.join(tmpDir, 'assets');
	const outDir = path.join(tmpDir, 'release');
	const restoredDir = path.join(tmpDir, 'restored');
	try {
		await fs.mkdir(path.join(assetsDir, 'RotEgret'), { recursive: true });
		const width = 14;
		const height = 58;
		const rawPixels = Buffer.alloc(width * height * 4);
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const offset = (y * width + x) * 4;
				const topHalf = y < height / 2;
				const leftHalf = x < width / 2;
				rawPixels[offset] = topHalf ? (leftHalf ? 240 : 40) : leftHalf ? 40 : 220;
				rawPixels[offset + 1] = topHalf ? (leftHalf ? 30 : 220) : leftHalf ? 50 : 210;
				rawPixels[offset + 2] = topHalf ? (leftHalf ? 30 : 40) : leftHalf ? 230 : 40;
				rawPixels[offset + 3] = 255;
			}
		}
		const cardPng = await sharp(rawPixels, { raw: { width, height, channels: 4 } })
			.png()
			.toBuffer();
		await fs.writeFile(path.join(assetsDir, 'RotEgret', 'card.png'), cardPng);
		const fillerPng = await sharp({
			create: { width: 60, height: 36, channels: 4, background: { r: 20, g: 160, b: 80, alpha: 1 } },
		})
			.png()
			.toBuffer();
		await fs.writeFile(path.join(assetsDir, 'RotEgret', 'filler.png'), fillerPng);

		const doc = new Document();
		doc.getRoot()
			.setProjectType(ProjectType.Egret)
			.setSettings({
				publish: {
					compressDesc: true,
					atlasSetting: {
						maxSize: 64,
						allowRotation: true,
						trimImage: false,
						padding: 2,
						fast: false,
					},
				},
			} as RootProjectSettings);
		const pkg = doc.createPackage('RotEgret').setId('rotegr01');
		pkg.addResource(
			doc.createImageResource('card').setId('card01').setPath('/').setFileName('card.png').setExported(true),
		);
		pkg.addResource(
			doc.createImageResource('filler').setId('fill01').setPath('/').setFileName('filler.png').setExported(true),
		);

		const resolved = resolvePublishOptions(doc);
		t.is(resolved.fileExtension, 'fui');
		t.true(resolved.compressed, 'Egret supports optional Zlib.RawInflate descriptor compression');
		t.true(resolved.atlas.allowRotation, 'Egret enables atlas rotation when requested');

		await publishNode({
			document: doc,
			output: outDir,
			assetsPath: assetsDir,
			codeGeneration: false,
			allowProjectPlugins: false,
		});

		const emittedRaw = await fs.readFile(path.join(outDir, 'RotEgret.fui'));
		t.is(emittedRaw[8], 1, 'Egret emits compressed header flag when compressDesc=true');

		const io = new NodeIO();
		const parsed = await io.readBinary(path.join(outDir, 'RotEgret.fui'));
		const cardSprite = parsed
			.getRoot()
			.listPackages()[0]!
			.listAtlases()
			.flatMap((atlasNode) => atlasNode.listSprites())
			.find((sprite) => sprite.getItemId() === 'card01');
		t.truthy(cardSprite);
		t.true(cardSprite!.getRotated(), 'card sprite was packed rotated in Egret atlas');
		t.is(cardSprite!.getRectWidth(), width, 'Egret rotationDir=1 stores unrotated width in Block 2');
		t.is(cardSprite!.getRectHeight(), height, 'Egret rotationDir=1 stores unrotated height in Block 2');

		await restoreNode({
			inputDir: outDir,
			output: restoredDir,
			projectType: ProjectType.Egret,
		});
		const restoredCardRaw = await sharp(path.join(restoredDir, 'assets', 'RotEgret', 'card.png'))
			.ensureAlpha()
			.raw()
			.toBuffer({ resolveWithObject: true });
		t.is(restoredCardRaw.info.width, width);
		t.is(restoredCardRaw.info.height, height);
		t.deepEqual(restoredCardRaw.data, rawPixels, 'restored Egret rotated sprite matches source pixels');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: official FairyGUI-egret sample matches reference .fui release layout, binary semantics, and namespace TS codegen', async (t) => {
	const io = new NodeIO();
	const doc = await io.readProject(EGRET_EXAMPLES_FAIRY);
	t.is(doc.getRoot().getProjectType(), ProjectType.Egret);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-egret-tier1-'));
	const releaseDir = path.join(tmpDir, 'release');
	const codeDir = path.join(tmpDir, 'generated');
	const basePath = path.join(path.dirname(EGRET_EXAMPLES_FAIRY), 'assets');
	const referenceNames = await readReferenceReleaseNames(EGRET_RELEASE_DIR);

	try {
		const bagPkg = doc.getRoot().getPackage('Bag');
		t.truthy(bagPkg);
		bagPkg!.setGenCode(true);
		const currentSettings = doc.getRoot().getSettings() as RootProjectSettings;
		doc.getRoot().setSettings({
			...currentSettings,
			publish: {
				...(currentSettings.publish ?? {}),
				codeGeneration: {
					...(currentSettings.publish?.codeGeneration ?? {}),
					allowGenCode: true,
					classNamePrefix: 'UI_',
					packageName: 'Game.UI',
					codePath: codeDir,
				},
			},
		});

		await fs.mkdir(path.join(codeDir, 'Bag'), { recursive: true });
		await fs.writeFile(
			path.join(codeDir, 'Bag', 'StaleGenerated.ts'),
			'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/\nnamespace Game.UI.Bag {}\n',
			'utf8',
		);
		await fs.writeFile(path.join(codeDir, 'Bag', 'Handwritten.ts'), 'class Handwritten {}\n', 'utf8');

		await publishNode({
			document: doc,
			output: releaseDir,
			assetsPath: basePath,
			allowProjectPlugins: false,
		});

		const outputNames = (await fs.readdir(releaseDir)).sort();
		t.deepEqual(
			outputNames,
			referenceNames,
			'Egret publish matches the pinned official 16-package reference release layout exactly',
		);

		for (const audioFile of ['Basics_gojg7u.wav', 'Basics_o4lt7w.wav', 'Transition_lvxrs.mp3']) {
			const emittedBytes = await fs.readFile(path.join(releaseDir, audioFile));
			const refBytes = await fs.readFile(path.join(EGRET_RELEASE_DIR, audioFile));
			t.deepEqual(emittedBytes, refBytes, `loose audio matches reference: ${audioFile}`);
		}

		const fuiFiles = referenceNames.filter((name) => name.endsWith('.fui'));
		t.is(fuiFiles.length, 16);

		for (const fuiFile of fuiFiles) {
			const emittedRaw = await fs.readFile(path.join(releaseDir, fuiFile));
			const refRaw = await fs.readFile(path.join(EGRET_RELEASE_DIR, fuiFile));
			t.is(emittedRaw[8], 0, `${fuiFile}: uncompressed per Publish.json compressDesc=false`);
			t.is(refRaw[8], 0, `${fuiFile}: reference Egret binary header compressed flag is 0`);

			const emittedParsed = parsePackageBinary(
				new Uint8Array(emittedRaw.buffer, emittedRaw.byteOffset, emittedRaw.byteLength),
			);
			const refParsed = parsePackageBinary(new Uint8Array(refRaw.buffer, refRaw.byteOffset, refRaw.byteLength));
			const nonAtlasSummary = (parsed: ReturnType<typeof parsePackageBinary>) =>
				parsed.items
					.filter((item) => item.type !== 4)
					.map((item) => ({
						id: item.id,
						type: item.type,
						file: item.file,
					}))
					.sort((a, b) => (a.id ?? '').localeCompare(b.id ?? ''));
			t.deepEqual(
				nonAtlasSummary(emittedParsed),
				nonAtlasSummary(refParsed),
				`${fuiFile}: non-atlas package items match official reference`,
			);

			const emittedDoc = await io.readBinary(path.join(releaseDir, fuiFile));
			const refDoc = await io.readBinary(path.join(EGRET_RELEASE_DIR, fuiFile));
			const emittedPkg = emittedDoc.getRoot().listPackages()[0]!;
			const refPkg = refDoc.getRoot().listPackages()[0]!;
			t.is(emittedPkg.getId(), refPkg.getId(), `${fuiFile}: package ID matches`);
			t.is(emittedPkg.getName(), refPkg.getName(), `${fuiFile}: package name matches`);
			t.deepEqual(
				emittedPkg.listDependencies().map((dep) => ({ id: dep.getId(), name: dep.getName() })),
				refPkg.listDependencies().map((dep) => ({ id: dep.getId(), name: dep.getName() })),
				`${fuiFile}: dependencies match`,
			);
		}

		// Verify ambient namespace TypeScript codegen & stale-file cleanup on Bag package.
		const generatedBagFiles = (await fs.readdir(path.join(codeDir, 'Bag'))).sort();
		t.false(generatedBagFiles.includes('StaleGenerated.ts'), 'marked stale generated TS file was removed');
		t.true(generatedBagFiles.includes('Handwritten.ts'), 'unmarked user TS file was preserved');
		t.true(generatedBagFiles.includes('BagBinder.ts'));
		t.true(generatedBagFiles.includes('UI_Main.ts'));

		const binderContent = await fs.readFile(path.join(codeDir, 'Bag', 'BagBinder.ts'), 'utf8');
		t.true(binderContent.includes('namespace Game.UI.Bag'));
		t.true(binderContent.includes('export class BagBinder'));
		t.true(binderContent.includes('fgui.UIObjectFactory.setExtension('));
		t.false(binderContent.includes('import '), 'Egret namespace output emits no ES imports');
		t.false(binderContent.includes('export default'), 'Egret namespace output emits no export default');

		const mainContent = await fs.readFile(path.join(codeDir, 'Bag', 'UI_Main.ts'), 'utf8');
		t.true(mainContent.includes('namespace Game.UI.Bag'));
		t.true(mainContent.includes('export class UI_Main extends fgui.GComponent'));
		t.false(mainContent.includes('import '), 'Egret component class emits no ES imports');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: official FairyGUI-cocos2dx sample matches reference .fui release layout, rotationDir=1, and C++ .h/.cpp codegen', async (t) => {
	const profile = getPublishTargetProfile(ProjectType.Cocos2dx);
	t.is(profile.supportTier, 'tier1');
	t.is(profile.binary.defaultExtension, 'fui');
	t.is(profile.binary.compression, 'forbidden');
	t.true(profile.atlas.allowRotation);
	t.true(profile.atlas.supportsExtractAlpha);
	t.false(profile.browserPublishable);

	const io = new NodeIO();
	const doc = await io.readProject(COCOS2DX_EXAMPLES_FAIRY);
	t.is(doc.getRoot().getProjectType(), ProjectType.Cocos2dx);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-cocos2dx-tier1-'));
	const releaseDir = path.join(tmpDir, 'release');
	const codeDir = path.join(tmpDir, 'generated');
	const basePath = path.join(path.dirname(COCOS2DX_EXAMPLES_FAIRY), 'assets');
	const referenceNames = await readReferenceReleaseNames(COCOS2DX_RELEASE_DIR);

	try {
		const bagPkg = doc.getRoot().getPackage('Bag');
		t.truthy(bagPkg);
		bagPkg!.setGenCode(true);
		const currentSettings = doc.getRoot().getSettings() as RootProjectSettings;
		doc.getRoot().setSettings({
			...currentSettings,
			publish: {
				...(currentSettings.publish ?? {}),
				codeGeneration: {
					...(currentSettings.publish?.codeGeneration ?? {}),
					allowGenCode: true,
					classNamePrefix: 'UI_',
					memberNamePrefix: 'm_',
					packageName: 'Game.UI',
					codePath: codeDir,
				},
			},
		});

		await fs.mkdir(path.join(codeDir, 'Bag'), { recursive: true });
		await fs.writeFile(
			path.join(codeDir, 'Bag', 'StaleGenerated.h'),
			'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/\n',
			'utf8',
		);
		await fs.writeFile(
			path.join(codeDir, 'Bag', 'StaleGenerated.cpp'),
			'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/\n',
			'utf8',
		);
		await fs.writeFile(path.join(codeDir, 'Bag', 'Handwritten.h'), '#pragma once\n', 'utf8');

		await publishNode({
			document: doc,
			output: releaseDir,
			assetsPath: basePath,
			allowProjectPlugins: false,
		});

		const outputNames = (await fs.readdir(releaseDir)).sort();
		t.deepEqual(
			outputNames,
			referenceNames,
			'Cocos2dx publish matches the pinned official 16-package reference release layout exactly',
		);

		for (const audioFile of ['Basics_gojg7u.mp3', 'Basics_o4lt7w.mp3', 'Transition_gkq03.mp3']) {
			const emittedBytes = await fs.readFile(path.join(releaseDir, audioFile));
			const refBytes = await fs.readFile(path.join(COCOS2DX_RELEASE_DIR, audioFile));
			t.deepEqual(emittedBytes, refBytes, `loose audio matches reference: ${audioFile}`);
		}

		const fuiFiles = referenceNames.filter((name) => name.endsWith('.fui'));
		t.is(fuiFiles.length, 16);
		let rotatedSpriteCount = 0;

		for (const fuiFile of fuiFiles) {
			const emittedRaw = await fs.readFile(path.join(releaseDir, fuiFile));
			const refRaw = await fs.readFile(path.join(COCOS2DX_RELEASE_DIR, fuiFile));
			t.is(emittedRaw[8], 0, `${fuiFile}: Cocos2dx binary header compressed flag must be 0`);
			t.is(refRaw[8], 0, `${fuiFile}: reference Cocos2dx binary header compressed flag is 0`);

			const emittedParsed = parsePackageBinary(
				new Uint8Array(emittedRaw.buffer, emittedRaw.byteOffset, emittedRaw.byteLength),
			);
			const refParsed = parsePackageBinary(new Uint8Array(refRaw.buffer, refRaw.byteOffset, refRaw.byteLength));
			const nonAtlasSummary = (parsed: ReturnType<typeof parsePackageBinary>) =>
				parsed.items
					.filter((item) => item.type !== 4)
					.map((item) => ({
						id: item.id,
						type: item.type,
						file: item.file,
					}))
					.sort((a, b) => (a.id ?? '').localeCompare(b.id ?? ''));
			t.deepEqual(
				nonAtlasSummary(emittedParsed),
				nonAtlasSummary(refParsed),
				`${fuiFile}: non-atlas package items match official reference`,
			);

			const emittedDoc = await io.readBinary(path.join(releaseDir, fuiFile));
			const refDoc = await io.readBinary(path.join(COCOS2DX_RELEASE_DIR, fuiFile));
			const emittedPkg = emittedDoc.getRoot().listPackages()[0]!;
			const refPkg = refDoc.getRoot().listPackages()[0]!;
			t.is(emittedPkg.getId(), refPkg.getId(), `${fuiFile}: package ID matches`);
			t.is(emittedPkg.getName(), refPkg.getName(), `${fuiFile}: package name matches`);
			t.deepEqual(
				emittedPkg.listDependencies().map((dep) => ({ id: dep.getId(), name: dep.getName() })),
				refPkg.listDependencies().map((dep) => ({ id: dep.getId(), name: dep.getName() })),
				`${fuiFile}: dependencies match`,
			);
			for (const atlasNode of emittedPkg.listAtlases()) {
				for (const sprite of atlasNode.listSprites()) {
					if (!sprite.getRotated()) continue;
					rotatedSpriteCount += 1;
					const img = emittedPkg
						.listImageResources()
						.find((candidate) => candidate.getId() === sprite.getItemId());
					if (img) {
						t.true(
							sprite.getRectWidth() <= sprite.getOriginalWidth() &&
								sprite.getRectHeight() <= sprite.getOriginalHeight(),
							`${fuiFile}/${sprite.getItemId()}: rotationDir=1 keeps unrotated image sprite bounds`,
						);
					}
				}
			}
		}
		t.true(rotatedSpriteCount > 0, 'official Cocos2dx demo exercises rotated sprites');

		const generatedBagFiles = (await fs.readdir(path.join(codeDir, 'Bag'))).sort();
		t.false(generatedBagFiles.includes('StaleGenerated.h'), 'marked stale .h file was removed');
		t.false(generatedBagFiles.includes('StaleGenerated.cpp'), 'marked stale .cpp file was removed');
		t.true(generatedBagFiles.includes('Handwritten.h'), 'unmarked user .h file was preserved');
		t.true(generatedBagFiles.includes('BagBinder.h'));
		t.true(generatedBagFiles.includes('BagBinder.cpp'));
		t.true(generatedBagFiles.includes('UI_Main.h'));
		t.true(generatedBagFiles.includes('UI_Main.cpp'));

		const binderCpp = await fs.readFile(path.join(codeDir, 'Bag', 'BagBinder.cpp'), 'utf8');
		t.true(binderCpp.includes('namespace Game {\nnamespace UI {\nnamespace Bag {'));
		t.true(binderCpp.includes('fairygui::UIObjectFactory::setPackageItemExtension(UI_Main::URL,'));

		const mainH = await fs.readFile(path.join(codeDir, 'Bag', 'UI_Main.h'), 'utf8');
		t.true(mainH.includes('#include "FairyGUI.h"'));
		t.true(mainH.includes('CREATE_FUNC(UI_Main);'));

		// Verify Cocos2dx !a alpha extraction outputs RGB atlas + !a.png alpha atlas.
		const alphaOutDir = path.join(tmpDir, 'alpha-release');
		await publishNode({
			document: doc,
			output: alphaOutDir,
			assetsPath: basePath,
			packages: ['MainMenu'],
			atlas: { extractAlpha: true },
			codeGeneration: false,
			allowProjectPlugins: false,
		});
		const alphaFiles = (await fs.readdir(alphaOutDir)).sort();
		t.deepEqual(alphaFiles, ['MainMenu.fui', 'MainMenu_atlas0!a.png', 'MainMenu_atlas0.png']);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publish: official FairyGUI-unreal-example sample matches reference .fui release layout, rotationDir=0, and Unreal C++ .h/.cpp codegen', async (t) => {
	const profile = getPublishTargetProfile(ProjectType.Unreal);
	t.is(profile.supportTier, 'tier1');
	t.is(profile.binary.defaultExtension, 'fui');
	t.is(profile.binary.compression, 'forbidden');
	t.true(profile.atlas.allowRotation);
	t.false(profile.atlas.supportsExtractAlpha);
	t.false(profile.browserPublishable);

	const io = new NodeIO();
	const doc = await io.readProject(UNREAL_EXAMPLES_FAIRY);
	t.is(doc.getRoot().getProjectType(), ProjectType.Unreal);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-unreal-tier1-'));
	const releaseDir = path.join(tmpDir, 'release');
	const codeDir = path.join(tmpDir, 'generated');
	const basePath = path.join(path.dirname(UNREAL_EXAMPLES_FAIRY), 'assets');
	// Filter UE imported .uasset files and the single stray legacy Unity MainMenu_fui.bytes file in Content/UI.
	const referenceNames = (await readReferenceReleaseNames(UNREAL_RELEASE_DIR)).filter(
		(name) => !name.endsWith('.uasset') && name !== 'MainMenu_fui.bytes',
	);

	try {
		const bagPkg = doc.getRoot().getPackage('Bag');
		t.truthy(bagPkg);
		bagPkg!.setGenCode(true);
		const currentSettings = doc.getRoot().getSettings() as RootProjectSettings;
		doc.getRoot().setSettings({
			...currentSettings,
			publish: {
				...(currentSettings.publish ?? {}),
				codeGeneration: {
					...(currentSettings.publish?.codeGeneration ?? {}),
					allowGenCode: true,
					codePath: codeDir,
				},
			},
		});

		await fs.mkdir(path.join(codeDir, 'Bag'), { recursive: true });
		await fs.writeFile(
			path.join(codeDir, 'Bag', 'StaleGenerated.h'),
			'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/\n',
			'utf8',
		);
		await fs.writeFile(
			path.join(codeDir, 'Bag', 'StaleGenerated.cpp'),
			'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/\n',
			'utf8',
		);
		await fs.writeFile(path.join(codeDir, 'Bag', 'Handwritten.h'), '#pragma once\n', 'utf8');

		await publishNode({
			document: doc,
			output: releaseDir,
			assetsPath: basePath,
			allowProjectPlugins: false,
		});

		const outputNames = (await fs.readdir(releaseDir)).sort();
		t.deepEqual(
			outputNames,
			referenceNames,
			'Unreal publish matches the pinned official 16-package reference release layout exactly',
		);

		for (const audioFile of ['Basics_gojg7u.wav', 'Basics_o4lt7w.wav', 'Transition_gkq03.wav']) {
			const emittedBytes = await fs.readFile(path.join(releaseDir, audioFile));
			const refBytes = await fs.readFile(path.join(UNREAL_RELEASE_DIR, audioFile));
			t.deepEqual(emittedBytes, refBytes, `loose audio matches reference: ${audioFile}`);
		}

		const fuiFiles = referenceNames.filter((name) => name.endsWith('.fui'));
		t.is(fuiFiles.length, 16);
		let rotatedSpriteCount = 0;

		for (const fuiFile of fuiFiles) {
			const emittedRaw = await fs.readFile(path.join(releaseDir, fuiFile));
			const refRaw = await fs.readFile(path.join(UNREAL_RELEASE_DIR, fuiFile));
			t.is(emittedRaw[8], 0, `${fuiFile}: Unreal binary header compressed flag must be 0`);
			t.is(refRaw[8], 0, `${fuiFile}: reference Unreal binary header compressed flag is 0`);

			const emittedParsed = parsePackageBinary(
				new Uint8Array(emittedRaw.buffer, emittedRaw.byteOffset, emittedRaw.byteLength),
			);
			const refParsed = parsePackageBinary(new Uint8Array(refRaw.buffer, refRaw.byteOffset, refRaw.byteLength));
			const nonAtlasSummary = (parsed: ReturnType<typeof parsePackageBinary>) =>
				parsed.items
					.filter((item) => item.type !== 4)
					.map((item) => ({
						id: item.id,
						type: item.type,
						file: item.file,
					}))
					.sort((a, b) => (a.id ?? '').localeCompare(b.id ?? ''));
			t.deepEqual(
				nonAtlasSummary(emittedParsed),
				nonAtlasSummary(refParsed),
				`${fuiFile}: non-atlas package items match official reference`,
			);

			const emittedDoc = await io.readBinary(path.join(releaseDir, fuiFile));
			const refDoc = await io.readBinary(path.join(UNREAL_RELEASE_DIR, fuiFile));
			const emittedPkg = emittedDoc.getRoot().listPackages()[0]!;
			const refPkg = refDoc.getRoot().listPackages()[0]!;
			t.is(emittedPkg.getId(), refPkg.getId(), `${fuiFile}: package ID matches`);
			t.is(emittedPkg.getName(), refPkg.getName(), `${fuiFile}: package name matches`);
			t.deepEqual(
				emittedPkg.listDependencies().map((dep) => ({ id: dep.getId(), name: dep.getName() })),
				refPkg.listDependencies().map((dep) => ({ id: dep.getId(), name: dep.getName() })),
				`${fuiFile}: dependencies match`,
			);
			for (const atlasNode of emittedPkg.listAtlases()) {
				for (const sprite of atlasNode.listSprites()) {
					if (!sprite.getRotated()) continue;
					rotatedSpriteCount += 1;
					const img = emittedPkg
						.listImageResources()
						.find((candidate) => candidate.getId() === sprite.getItemId());
					if (img) {
						t.true(
							sprite.getRectWidth() <= sprite.getOriginalHeight() &&
								sprite.getRectHeight() <= sprite.getOriginalWidth(),
							`${fuiFile}/${sprite.getItemId()}: rotationDir=0 stores swapped atlas sprite bounds`,
						);
					}
				}
			}
		}
		t.true(rotatedSpriteCount > 0, 'official Unreal demo exercises rotated sprites');

		const generatedBagFiles = (await fs.readdir(path.join(codeDir, 'Bag'))).sort();
		t.false(generatedBagFiles.includes('StaleGenerated.h'), 'marked stale .h file was removed');
		t.false(generatedBagFiles.includes('StaleGenerated.cpp'), 'marked stale .cpp file was removed');
		t.true(generatedBagFiles.includes('Handwritten.h'), 'unmarked user .h file was preserved');
		t.true(generatedBagFiles.includes('BagBinder.h'));
		t.true(generatedBagFiles.includes('BagBinder.cpp'));
		t.true(generatedBagFiles.includes('Main.h'));
		t.true(generatedBagFiles.includes('Main.cpp'));

		const mainH = await fs.readFile(path.join(codeDir, 'Bag', 'Main.h'), 'utf8');
		t.true(mainH.includes('UCLASS(BlueprintType)\nclass UMain : public UGComponent'));
		t.true(mainH.includes('#include "Main.generated.h"'));
		t.false(mainH.includes('namespace '));

		const binderCpp = await fs.readFile(path.join(codeDir, 'Bag', 'BagBinder.cpp'), 'utf8');
		t.true(binderCpp.includes('FUIObjectFactory::SetExtension(UMain::URL, UMain::StaticClass());'));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});
