import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Document, ProjectType } from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import test from 'ava';
import { Command } from 'commander';
import sharp from 'sharp';
import { registerPublishCommand } from '../src/commands/publish.js';

const UNITY_EDITOR_PROJECT = path.resolve('packages/test-utils/test/fixtures/FairyGUI-Editor/ui/FairyGUI-Editor.fairy');

test('publish --project-type layabox applies the Layabox output profile', async (t) => {
	const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-cli-layabox-'));

	try {
		const io = new NodeIO();
		const source = await io.readProject(UNITY_EDITOR_PROJECT);
		const sourcePublishSettings = source.getRoot().getSettings().publish;
		t.is(source.getRoot().getProjectType(), ProjectType.Unity);
		t.is(sourcePublishSettings?.fileExtension, 'bytes');
		t.is(sourcePublishSettings?.includeHighResolution, 5);
		t.true(sourcePublishSettings?.atlasSetting?.allowRotation);

		const program = new Command();
		program.exitOverride();
		registerPublishCommand(program);
		await program.parseAsync([
			'node',
			'ofgui',
			'publish',
			UNITY_EDITOR_PROJECT,
			'--output',
			outputDir,
			'--project-type',
			'layabox',
			'--packages',
			'Basic',
		]);

		const outputNames = await fs.readdir(outputDir);
		t.true(outputNames.includes('Basic.fui'));
		t.false(outputNames.includes('Basic_fui.bytes'));

		const published = await io.readBinary(path.join(outputDir, 'Basic.fui'));
		const pkg = published.getRoot().getPackage('Basic');
		t.truthy(pkg);
		t.is(
			pkg!
				.listAtlases()
				.flatMap((atlas) => atlas.listSprites())
				.filter((sprite) => sprite.getRotated()).length,
			0,
		);
		t.true(
			pkg!.listResources().some((resource) => {
				const getter = (resource as { getHighResolutionItemIds?: () => Array<string | null> })
					.getHighResolutionItemIds;
				return getter?.call(resource).some(Boolean) ?? false;
			}),
			'Layabox target rules keep configured high-resolution resources',
		);
	} finally {
		await fs.rm(outputDir, { recursive: true, force: true });
	}
});

test('publish Basic,Builder on FairyGUI-Editor handles inline SVG styles, duplicatePadding corners, and high-res overrides', async (t) => {
	const outFull = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-cli-builder-full-'));
	const outNoHiRes = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-cli-builder-nohires-'));
	const outMaskZero = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-cli-builder-mask0-'));

	const runPublish = async (args: string[]) => {
		const program = new Command();
		program.exitOverride();
		registerPublishCommand(program);
		await program.parseAsync(['node', 'ofgui', 'publish', ...args]);
	};

	const hasAnyHighRes = (
		pkg: NonNullable<ReturnType<ReturnType<Awaited<ReturnType<NodeIO['readBinary']>>['getRoot']>['getPackage']>>,
	) =>
		pkg.listResources().some((resource) => {
			const getter = (resource as { getHighResolutionItemIds?: () => Array<string | null> })
				.getHighResolutionItemIds;
			return getter?.call(resource).some(Boolean) ?? false;
		});

	try {
		const io = new NodeIO();

		// 1. Default Basic,Builder publish succeeds end-to-end including all 7 inline-style Builder SVGs.
		await runPublish([
			UNITY_EDITOR_PROJECT,
			'--output',
			outFull,
			'--project-type',
			'layabox',
			'--packages',
			'Basic,Builder',
		]);
		const fullFiles = await fs.readdir(outFull);
		t.true(fullFiles.includes('Basic.fui'));
		t.true(fullFiles.includes('Builder.fui'));
		const fullBuilder = (await io.readBinary(path.join(outFull, 'Builder.fui'))).getRoot().getPackage('Builder')!;
		const fullSpriteIds = new Set(
			fullBuilder.listAtlases().flatMap((atlasNode) => atlasNode.listSprites().map((sp) => sp.getItemId())),
		);
		for (const svgId of [
			'n8o8a7iug2', // icon_folder.svg
			'n8o8a7iug4', // icon_folder@2x.svg
			'n8o8a7iug3', // icon_folder_open.svg
			'n8o8a7iug5', // icon_folder_open@2x.svg
			'o17vixicwe', // icon_folder_open@4x.svg
			'mmf5a7iuj0', // icon_lang.svg
			'g5gnixics7', // icon_swf.svg
		]) {
			t.true(fullSpriteIds.has(svgId), `Builder atlas includes rasterized inline-style SVG ${svgId}`);
		}
		t.true(hasAnyHighRes(fullBuilder), 'default publish retains configured @2x/@4x variants');

		// Verify menubar_bg.png (au3nf) has 1px duplicatePadding edges and corners on its Builder atlas page.
		const menubarAtlas = fullBuilder
			.listAtlases()
			.find((atlas) => atlas.listSprites().some((sp) => sp.getItemId() === 'au3nf'))!;
		t.truthy(menubarAtlas);
		const menubarSprite = menubarAtlas.listSprites().find((sp) => sp.getItemId() === 'au3nf')!;
		const menubarAtlasFile = menubarAtlas.getFile().startsWith('Builder_')
			? menubarAtlas.getFile()
			: `Builder_${menubarAtlas.getFile()}`;
		const { data, info } = await sharp(path.join(outFull, menubarAtlasFile))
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
		t.deepEqual(px(mx - 1, my - 1), px(mx, my), 'CLI publish duplicates menubar_bg top-left corner');
		t.deepEqual(
			px(mx + mw, my + mh),
			px(mx + mw - 1, my + mh - 1),
			'CLI publish duplicates menubar_bg bottom-right corner',
		);

		// 2. --no-high-resolution omits @2x/@4x variants.
		await runPublish([
			UNITY_EDITOR_PROJECT,
			'--output',
			outNoHiRes,
			'--project-type',
			'layabox',
			'--packages',
			'Basic,Builder',
			'--no-high-resolution',
		]);
		const noHiResBuilder = (await io.readBinary(path.join(outNoHiRes, 'Builder.fui')))
			.getRoot()
			.getPackage('Builder')!;
		const noHiResBasic = (await io.readBinary(path.join(outNoHiRes, 'Basic.fui'))).getRoot().getPackage('Basic')!;
		t.false(hasAnyHighRes(noHiResBuilder), '--no-high-resolution omits Builder high-res variants');
		t.false(hasAnyHighRes(noHiResBasic), '--no-high-resolution omits Basic high-res variants');

		// 3. --include-high-resolution 0 matches --no-high-resolution.
		await runPublish([
			UNITY_EDITOR_PROJECT,
			'--output',
			outMaskZero,
			'--project-type',
			'layabox',
			'--packages',
			'Builder',
			'--include-high-resolution',
			'0',
		]);
		const maskZeroBuilder = (await io.readBinary(path.join(outMaskZero, 'Builder.fui')))
			.getRoot()
			.getPackage('Builder')!;
		t.false(hasAnyHighRes(maskZeroBuilder), '--include-high-resolution 0 omits Builder high-res variants');
	} finally {
		await fs.rm(outFull, { recursive: true, force: true });
		await fs.rm(outNoHiRes, { recursive: true, force: true });
		await fs.rm(outMaskZero, { recursive: true, force: true });
	}
});

test('publish: onPublishStart mutations to Document publish settings take effect through CLI', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-cli-plugin-settings-'));
	try {
		const projectPath = path.join(tmpDir, 'Demo.fairy');
		const io = new NodeIO();
		const doc = new Document();
		doc.getRoot().setProjectType(ProjectType.LayaBox);
		doc.getRoot().setSettings({
			publish: {
				compressDesc: false,
				fileExtension: 'fui',
			},
		});
		doc.createPackage('Main')
			.setId('pkgmain1')
			.addResource(doc.createComponent('View').setId('cmpview1').setPath('/').setSize(32, 32).setExported(true));
		await io.writeProject(doc, projectPath);

		const pluginDir = path.join(tmpDir, 'plugins', 'ext-override');
		await fs.mkdir(pluginDir, { recursive: true });
		await fs.writeFile(
			path.join(pluginDir, 'package.json'),
			JSON.stringify({ name: 'ext-override', main: 'index.mjs', openfairygui: true }),
			'utf-8',
		);
		await fs.writeFile(
			path.join(pluginDir, 'index.mjs'),
			`
export function onPublishStart(document) {
	const settings = document.getRoot().getSettings();
	settings.publish = { ...settings.publish, fileExtension: 'bin' };
	document.getRoot().setSettings(settings);
}
`,
			'utf-8',
		);

		const outputDir = path.join(tmpDir, 'release');
		const program = new Command();
		program.exitOverride();
		registerPublishCommand(program);
		await program.parseAsync(['node', 'ofgui', 'publish', projectPath, '--output', outputDir]);

		const outputFiles = await fs.readdir(outputDir);
		t.true(outputFiles.includes('Main.bin'), 'CLI does not shadow onPublishStart fileExtension mutation');
		t.false(outputFiles.includes('Main.fui'));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});
