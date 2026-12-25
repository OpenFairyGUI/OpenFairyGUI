import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import sharp from 'sharp';
import {
	createDefaultUamImageResourceProperties,
	readProjectAsUam,
	writeProjectFromUam,
	type UamImageResource,
	type UamProject,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { createUamDisplayNodeBase } from '@openfairygui/test-utils';
import {
	createNodeBackendFileSystem,
	createNodeBackendRuntime,
	disposeBackendRuntime,
	materializeSessionDocument,
	publishBackendSession,
} from '../src/node.js';
import { createBackendFixtureProject } from './helpers.js';

async function createSolidPng(r: number, g: number, b: number, width = 8, height = 8): Promise<Uint8Array> {
	const buffer = await sharp({
		create: {
			width,
			height,
			channels: 4,
			background: { r, g, b, alpha: 1 },
		},
	})
		.png()
		.toBuffer();
	return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

async function createTempPublishProject(pngBytes: Uint8Array) {
	const rootDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-session-pub-')));
	const fairyPath = path.join(rootDir, 'PublishBridge.fairy');
	const project: UamProject = createBackendFixtureProject();
	const pkg = project.packages[0]!;
	const img = pkg.resources.find((resource) => resource.id === 'img001') as UamImageResource;
	img.dimensions = { width: 8, height: 8 };
	img.sourceBytes = new Uint8Array(pngBytes);
	await writeProjectFromUam(new NodeIO(), project, fairyPath);

	return {
		rootDir,
		fairyPath,
		async cleanup(): Promise<void> {
			const lockPath = createNodeBackendFileSystem().getSessionLockPath!(rootDir);
			await fs.rm(lockPath, { force: true });
			await fs.rm(rootDir, { recursive: true, force: true });
		},
	};
}

test('materializeSessionDocument enforces clean/revision guards and returns detached Document', async (t) => {
	const redPng = await createSolidPng(220, 20, 20);
	const fixture = await createTempPublishProject(redPng);
	const runtime = createNodeBackendRuntime();
	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		const cleanDoc = await materializeSessionDocument(runtime, { sessionId, expectedRevision: 0 });
		assert(cleanDoc.ok);
		t.is(cleanDoc.data.sessionId, sessionId);
		t.is(cleanDoc.data.revision, 0);
		t.false(cleanDoc.data.dirty);
		t.is(cleanDoc.data.assetsPath, path.join(fixture.rootDir, 'assets'));
		t.is(cleanDoc.data.document.getProjectDir(), fixture.rootDir);
		t.truthy(cleanDoc.data.document.getRoot().getPackage('Main'));

		// Mutate session without saving.
		const edited = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'Unsaved Preview Title' },
				},
			],
		});
		assert(edited.ok);

		// Stale revision fails.
		const stale = await materializeSessionDocument(runtime, { sessionId, expectedRevision: 0, allowDirty: true });
		t.false(stale.ok);
		if (!stale.ok) t.is(stale.error.code, 'stale_write');

		// Dirty session rejected by default.
		const dirtyRefused = await materializeSessionDocument(runtime, { sessionId, expectedRevision: 1 });
		t.false(dirtyRefused.ok);
		if (!dirtyRefused.ok) t.is(dirtyRefused.error.code, 'session_dirty');

		// allowDirty: true returns the live unsaved edits in a detached Document.
		const dirtyDoc = await materializeSessionDocument(runtime, {
			sessionId,
			expectedRevision: 1,
			allowDirty: true,
		});
		assert(dirtyDoc.ok);
		t.true(dirtyDoc.data.dirty);
		const textNode = dirtyDoc.data.document
			.getRoot()
			.getPackage('Main')
			?.getComponent('MainView')
			?.listChildren()
			.find((child) => child.getId() === 'n1');
		t.is((textNode as { getText?: () => string } | undefined)?.getText?.(), 'Unsaved Preview Title');

		// Missing session returns session_not_found.
		const missing = await materializeSessionDocument(runtime, {
			sessionId: 'missing-session',
			expectedRevision: 0,
		});
		t.false(missing.ok);
		if (!missing.ok) t.is(missing.error.code, 'session_not_found');
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}
});

test('publishBackendSession publishes unsaved text edits, replaced image pixels, and newly added images without touching disk project files', async (t) => {
	const redPng = await createSolidPng(240, 10, 10);
	const bluePng = await createSolidPng(10, 20, 245);
	const greenPng = await createSolidPng(10, 220, 30);
	const fixture = await createTempPublishProject(redPng);
	const outputDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-session-pub-out-')));
	const runtime = createNodeBackendRuntime();
	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		// 1. Clean publish works directly from session state.
		const cleanOut = path.join(outputDir, 'clean');
		const cleanPublish = await publishBackendSession(runtime, {
			sessionId,
			expectedRevision: 0,
			output: cleanOut,
		});
		assert(cleanPublish.ok, cleanPublish.ok ? '' : cleanPublish.error.message);
		t.false(cleanPublish.data.dirty);
		t.true(cleanPublish.data.files.some((file) => file.path.endsWith('Main_fui.bytes')));
		t.true(cleanPublish.data.files.some((file) => file.path.endsWith('Main_atlas0.png')));

		// 2. Apply unsaved edits: change text, replace img001 bytes (red -> blue), and add a brand-new green image + node.
		const addedImg: UamImageResource = {
			kind: 'image',
			id: 'img_unsaved',
			name: 'unsaved_green.png',
			path: '/images/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			fileName: 'unsaved_green.png',
			dimensions: { width: 8, height: 8 },
			image: { ...createDefaultUamImageResourceProperties(), textureSetMode: 'atlas' },
			sourceBytes: new Uint8Array(greenPng),
		};
		const edited = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'Live Dirty Publish' },
				},
				{
					kind: 'replaceResourceBytes',
					selector: { packageId: 'pkg001', resourceId: 'img001' },
					sourceBytes: new Uint8Array(bluePng),
				},
				{
					kind: 'addResource',
					selector: { packageId: 'pkg001' },
					resource: addedImg,
				},
				{
					kind: 'attachDisplayNode',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
					atIndex: 2,
					node: {
						kind: 'image',
						...createUamDisplayNodeBase('n_green', 'greenBox'),
						group: '',
						color: '#ffffff',
						flip: 0,
						fillMethod: 0,
						fillOrigin: 0,
						fillClockwise: true,
						fillAmount: 1,
						resource: { resourceId: 'img_unsaved' },
					},
				},
			],
		});
		assert(edited.ok, edited.ok ? '' : edited.error.message);

		// Refused without allowDirty: true.
		const dirtyRefused = await publishBackendSession(runtime, {
			sessionId,
			expectedRevision: 1,
			output: path.join(outputDir, 'refused'),
		});
		t.false(dirtyRefused.ok);
		if (!dirtyRefused.ok) t.is(dirtyRefused.error.code, 'session_dirty');

		// Publish dirty session directly from memory overlay!
		const dirtyOut = path.join(outputDir, 'dirty');
		const dirtyPublish = await publishBackendSession(runtime, {
			sessionId,
			expectedRevision: 1,
			allowDirty: true,
			output: dirtyOut,
		});
		assert(dirtyPublish.ok, dirtyPublish.ok ? '' : dirtyPublish.error.message);
		t.true(dirtyPublish.data.dirty);

		// Verify published _fui.bytes contains unsaved text and newly added image resource.
		const decoded = await new NodeIO().readBinary(path.join(dirtyOut, 'Main_fui.bytes'));
		const mainPkg = decoded.getRoot().getPackage('Main');
		assert(mainPkg);
		const titleNode = mainPkg
			.getComponent('MainView')
			?.listChildren()
			.find((child) => child.getId() === 'n1');
		t.is((titleNode as { getText?: () => string } | undefined)?.getText?.(), 'Live Dirty Publish');
		t.truthy(mainPkg.getResourceById('img_unsaved'));

		// Verify published atlas PNG contains BLUE (replaced) and GREEN (added) pixels, NOT stale RED disk pixels!
		const atlasPath = path.join(dirtyOut, 'Main_atlas0.png');
		const { data, info } = await sharp(atlasPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
		let sawRed = false;
		let sawBlue = false;
		let sawGreen = false;
		for (let i = 0; i < data.length; i += info.channels) {
			const r = data[i]!;
			const g = data[i + 1]!;
			const b = data[i + 2]!;
			const a = data[i + 3]!;
			if (a < 200) continue;
			if (r > 200 && g < 50 && b < 50) sawRed = true;
			if (b > 200 && r < 50 && g < 50) sawBlue = true;
			if (g > 180 && r < 50 && b < 80) sawGreen = true;
		}
		t.false(sawRed, 'published dirty atlas must not read stale red image bytes from disk');
		t.true(sawBlue, 'published dirty atlas must include replaced blue image bytes from session memory');
		t.true(sawGreen, 'published dirty atlas must include newly added green image bytes from session memory');

		// Disk project files MUST remain untouched!
		const diskDiskBytes = await fs.readFile(
			path.join(fixture.rootDir, 'assets', 'Main', 'images', 'background.png'),
		);
		t.deepEqual(new Uint8Array(diskDiskBytes), redPng);
		await t.throwsAsync(
			() => fs.stat(path.join(fixture.rootDir, 'assets', 'Main', 'images', 'unsaved_green.png')),
			{ code: 'ENOENT' },
		);
		const diskProject = await readProjectAsUam(new NodeIO(), fixture.fairyPath);
		t.false(diskProject.packages[0]!.resources.some((resource) => resource.id === 'img_unsaved'));
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
		await fs.rm(outputDir, { recursive: true, force: true });
	}
});

test('publishBackendSession supports pure in-memory sessions and enforces safe plugin/codegen defaults', async (t) => {
	const bluePng = await createSolidPng(15, 60, 240);
	const outputDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-mem-pub-out-')));
	const fixture = await createTempPublishProject(bluePng);
	const runtime = createNodeBackendRuntime();
	try {
		// 1. Pure in-memory session (never written to disk).
		const memProject = createBackendFixtureProject();
		const memImg = memProject.packages[0]!.resources.find((r) => r.id === 'img001') as UamImageResource;
		memImg.dimensions = { width: 8, height: 8 };
		memImg.sourceBytes = new Uint8Array(bluePng);

		const memOpened = runtime.openProjectSession({ project: memProject });
		assert(memOpened.ok);

		// Pure memory session without explicit output returns structured publish_failed.
		const noOutput = await publishBackendSession(runtime, {
			sessionId: memOpened.data.sessionId,
			expectedRevision: 0,
			allowDirty: true,
		});
		t.false(noOutput.ok);
		if (!noOutput.ok) t.is(noOutput.error.code, 'publish_failed');

		// Pure memory session with explicit output publishes cleanly without touching disk source paths.
		const memOut = path.join(outputDir, 'memory');
		const memPublished = await publishBackendSession(runtime, {
			sessionId: memOpened.data.sessionId,
			expectedRevision: 0,
			allowDirty: true,
			output: memOut,
		});
		assert(memPublished.ok, memPublished.ok ? '' : memPublished.error.message);
		t.true(memPublished.data.files.some((file) => file.path.endsWith('Main_fui.bytes')));
		t.true(memPublished.data.files.some((file) => file.path.endsWith('Main_atlas0.png')));

		// 2. Safe default: skips project plugins under <projectDir>/plugins unless allowProjectPlugins: true.
		const pluginDir = path.join(fixture.rootDir, 'plugins', 'probe-plugin');
		const markerFile = path.join(outputDir, 'plugin-ran.txt');
		await fs.mkdir(pluginDir, { recursive: true });
		await fs.writeFile(
			path.join(pluginDir, 'package.json'),
			JSON.stringify({ name: 'probe-plugin', main: 'main.js', type: 'module', openfairygui: true }),
			'utf8',
		);
		await fs.writeFile(
			path.join(pluginDir, 'main.js'),
			`import fs from 'node:fs'; export function onPublishStart() { fs.writeFileSync(${JSON.stringify(markerFile)}, 'ran'); }\n`,
			'utf8',
		);

		const fileOpened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(fileOpened.ok);

		const safePub = await publishBackendSession(runtime, {
			sessionId: fileOpened.data.sessionId,
			expectedRevision: 0,
			output: path.join(outputDir, 'safe-default'),
		});
		assert(safePub.ok, safePub.ok ? '' : safePub.error.message);
		await t.throwsAsync(() => fs.stat(markerFile), { code: 'ENOENT' });

		// Explicit opt-in runs the project plugin.
		const optInPub = await publishBackendSession(runtime, {
			sessionId: fileOpened.data.sessionId,
			expectedRevision: 0,
			output: path.join(outputDir, 'opt-in-plugin'),
			allowProjectPlugins: true,
		});
		assert(optInPub.ok, optInPub.ok ? '' : optInPub.error.message);
		t.is(await fs.readFile(markerFile, 'utf8'), 'ran');
		t.deepEqual(optInPub.data.plugins, [
			{
				name: 'probe-plugin',
				directory: 'probe-plugin',
				status: 'loaded',
				failureMode: 'abort',
				hooks: ['onPublishStart'],
			},
		]);

		// Pure in-memory sessions reject allowProjectPlugins: true explicitly.
		const memWithPlugins = await publishBackendSession(runtime, {
			sessionId: memOpened.data.sessionId,
			expectedRevision: 0,
			allowDirty: true,
			allowProjectPlugins: true,
			output: path.join(outputDir, 'mem-plugins-rejected'),
		});
		t.false(memWithPlugins.ok);
		if (!memWithPlugins.ok) {
			t.is(memWithPlugins.error.code, 'publish_failed');
			t.regex(memWithPlugins.error.message, /pure in-memory sessions/u);
		}

		// 3. Unsaved renamed image (populates staleSourceFiles) + misc resource + custom encoder wrapping.
		const renamed = await runtime.applyTransaction({
			sessionId: fileOpened.data.sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'renameResource',
					selector: { packageId: 'pkg001', resourceId: 'img001' },
					newName: 'renamed_bg.png',
				},
				{
					kind: 'addResource',
					selector: { packageId: 'pkg001' },
					resource: {
						kind: 'misc',
						id: 'misc_unsaved',
						name: 'note.txt',
						path: '/',
						file: 'note.txt',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						metadata: null,
						sourceBytes: new TextEncoder().encode('hello-overlay'),
					},
				},
			],
		});
		assert(renamed.ok, renamed.ok ? '' : renamed.error.message);

		const sawUint8ArrayInputs: number[] = [];
		const wrappedPub = await publishBackendSession(runtime, {
			sessionId: fileOpened.data.sessionId,
			expectedRevision: 1,
			allowDirty: true,
			output: path.join(outputDir, 'renamed-and-misc'),
			encoder: (input) => {
				if (input instanceof Uint8Array) sawUint8ArrayInputs.push(input.byteLength);
				return sharp(input as never) as never;
			},
		});
		assert(wrappedPub.ok, wrappedPub.ok ? '' : wrappedPub.error.message);
		t.true(sawUint8ArrayInputs.length > 0, 'custom encoder must receive in-memory Uint8Array bytes from overlay');
		const exportedMisc = wrappedPub.data.files.find((file) => file.path.endsWith('.txt'));
		assert(exportedMisc, 'expected exported unsaved misc resource');
		t.is(await fs.readFile(exportedMisc.path, 'utf8'), 'hello-overlay');

		// 4. Pure memory session with missing sourceBytes fails closed as structured publish_failed (never probes disk).
		const brokenMemProject = createBackendFixtureProject();
		const brokenImg = brokenMemProject.packages[0]!.resources.find((r) => r.id === 'img001') as UamImageResource;
		delete brokenImg.sourceBytes;
		const brokenOpened = runtime.openProjectSession({ project: brokenMemProject });
		assert(brokenOpened.ok);
		const brokenPub = await publishBackendSession(runtime, {
			sessionId: brokenOpened.data.sessionId,
			expectedRevision: 0,
			allowDirty: true,
			output: path.join(outputDir, 'broken-memory'),
			atlas: { strictOutput: true },
		});
		t.false(brokenPub.ok);
		if (!brokenPub.ok) t.is(brokenPub.error.code, 'publish_failed');
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
		await fs.rm(outputDir, { recursive: true, force: true });
	}
});
