import test from 'ava';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Document, ProjectType } from '@openfairygui/core';
import { publish, type RootProjectSettings } from '../src/index.js';
import { discoverPublishPlugins, publishNode } from '../src/node.js';
import sharp from 'sharp';

function createCodegenDocument(projectDir: string): Document {
	const doc = new Document();
	doc.setProjectDir(projectDir);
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

	return doc;
}

test('publishNode returns actual final writes across direct, paged, alpha and generated-code outputs', async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-publish-manifest-'));
	try {
		for (const [index, [count, alpha]] of [
			[1, false],
			[2, false],
			[2, true],
		].entries()) {
			const projectDir = path.join(root, String(index));
			const doc = createCodegenDocument(projectDir);
			const pkg = doc.getRoot().listPackages()[0]!;
			const source = path.join(projectDir, 'assets', pkg.getName());
			await fs.mkdir(source, { recursive: true });
			for (let image = 0; image < Number(count); image++) {
				const name = `image${image}.png`;
				pkg.addResource(
					doc
						.createImageResource(name)
						.setId(`img${image}`)
						.setFileName(name)
						.setPath('/')
						.setWidth(2)
						.setHeight(2)
						.setExported(true),
				);
				await sharp({ create: { width: 2, height: 2, channels: 4, background: '#ff000080' } })
					.png()
					.toFile(path.join(source, name));
			}
			const output = path.join(projectDir, 'release');
			await fs.mkdir(output);
			await fs.writeFile(path.join(output, 'untouched.txt'), 'keep');
			const result = await publishNode({
				document: doc,
				output,
				plugins: [],
				atlas: { extractAlpha: Boolean(alpha), trimImage: false },
			});
			t.false(
				result.files.some((file) => file.path.includes('.publish-') || file.path.endsWith('untouched.txt')),
			);
			t.true(result.files.some((file) => file.path.endsWith('_fui.bytes')));
			t.true(result.files.some((file) => file.path.endsWith('.cs')));
			t.is(result.files.filter((file) => file.path.endsWith('.png')).length, alpha ? 2 : 1);
			for (const file of result.files) t.is((await fs.stat(file.path)).size, file.size);
			t.deepEqual(
				(await fs.readdir(output)).filter((name) => name !== 'untouched.txt').sort(),
				result.files
					.filter((file) => path.dirname(file.path) === output)
					.map((file) => path.basename(file.path))
					.sort(),
			);
		}
		const doc = createCodegenDocument(root);
		doc.getRoot().listPackages()[0]!.setPublishPath('configured-release');
		const result = await publishNode({ document: doc, plugins: [], codeGeneration: false });
		t.deepEqual(
			result.files.map((file) => file.path),
			[path.join(root, 'configured-release', 'DemoPkg_fui.bytes')],
		);
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});

async function writePlugin(
	projectDir: string,
	pluginName: string,
	source: string,
	manifest: Record<string, unknown> = {},
	fileName = 'index.mjs',
): Promise<void> {
	const pluginDir = path.join(projectDir, 'plugins', pluginName);
	await fs.mkdir(pluginDir, { recursive: true });
	const fullManifest: Record<string, unknown> = {
		name: pluginName,
		main: fileName,
		openfairygui: true,
		...manifest,
	};
	for (const [key, value] of Object.entries(fullManifest)) {
		if (value === undefined) delete fullManifest[key];
	}
	await fs.writeFile(path.join(pluginDir, 'package.json'), JSON.stringify(fullManifest), 'utf-8');
	await fs.writeFile(path.join(pluginDir, fileName), source, 'utf-8');
}

test('publishNode: code generation plugin supports default object export', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-plugin-default-'));

	try {
		const doc = createCodegenDocument(tmpDir);
		await writePlugin(
			tmpDir,
			'default-plugin',
			`
export default {
	async genCode(doc, settings, options) {
		await options.fs.writeFileRaw(options.fs.join(doc.getProjectDir(), 'plugin-default.txt'), new TextEncoder().encode('default:' + settings.codePath + ':' + options.packages.length));
	}
};
`,
		);

		await publishNode({
			document: doc,
			output: path.join(tmpDir, 'release'),
		});

		t.is(await fs.readFile(path.join(tmpDir, 'plugin-default.txt'), 'utf-8'), 'default:generated:1');
		t.false(
			await fs
				.stat(path.join(tmpDir, 'generated', 'DemoPkg', 'UI_Main.cs'))
				.then(() => true)
				.catch(() => false),
			'plugin codegen replaces built-in codegen',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: code generation plugin supports named genCode export', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-codegen-plugin-named-'));

	try {
		const doc = createCodegenDocument(tmpDir);
		await writePlugin(
			tmpDir,
			'named-plugin',
			`
export async function genCode(doc, settings, options) {
	await options.fs.writeFileRaw(options.fs.join(doc.getProjectDir(), 'plugin-named.txt'), new TextEncoder().encode(settings.codePath + ':' + doc.getProjectDir() + ':' + options.packages.length));
}
`,
		);

		await publishNode({
			document: doc,
			output: path.join(tmpDir, 'release'),
			assetsPath: path.join(tmpDir, 'assets'),
		});

		t.is(await fs.readFile(path.join(tmpDir, 'plugin-named.txt'), 'utf-8'), `generated:${tmpDir}:1`);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: plugin publish hooks run around publish and built-in codegen', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-plugin-hooks-'));

	try {
		const doc = createCodegenDocument(tmpDir);
		await writePlugin(
			tmpDir,
			'hooks-plugin',
			`
async function append(options, value) {
	const filePath = options.fs.join(options.basePath, '..', 'hook-order.txt');
	let current = '';
	try {
		current = new TextDecoder().decode(await options.fs.readFileRaw(filePath));
	} catch {}
	await options.fs.writeFileRaw(filePath, new TextEncoder().encode(current + value));
}

export function onPublishStart(doc, options) {
	return append(options, 'start>');
}

export function onPublishEnd(doc, options) {
	return append(options, 'end');
}
`,
		);

		await publishNode({
			document: doc,
			output: path.join(tmpDir, 'release'),
			assetsPath: path.join(tmpDir, 'assets'),
		});

		t.is(await fs.readFile(path.join(tmpDir, 'hook-order.txt'), 'utf-8'), 'start>end');
		t.true(
			await fs
				.stat(path.join(tmpDir, 'generated', 'DemoPkg', 'UI_Main.cs'))
				.then(() => true)
				.catch(() => false),
			'plugins without genCode do not replace built-in codegen',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: empty plugin does not replace built-in codegen', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-empty-plugin-'));

	try {
		const doc = createCodegenDocument(tmpDir);
		await writePlugin(
			tmpDir,
			'empty-plugin',
			`
export default {};
`,
		);

		await publishNode({
			document: doc,
			output: path.join(tmpDir, 'release'),
			assetsPath: path.join(tmpDir, 'assets'),
		});

		t.true(
			await fs
				.stat(path.join(tmpDir, 'generated', 'DemoPkg', 'UI_Main.cs'))
				.then(() => true)
				.catch(() => false),
			'empty plugins do not replace built-in codegen',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: derives plugin directory from assets_branch without string replacement', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-assets-branch-plugin-'));

	try {
		const doc = createCodegenDocument('');
		await writePlugin(
			tmpDir,
			'branch-plugin',
			`
export async function genCode(doc, settings, options) {
	await options.fs.writeFileRaw(options.fs.join(options.basePath, '..', 'plugin-branch.txt'), new TextEncoder().encode(settings.codePath));
}
`,
		);

		await publishNode({
			document: doc,
			output: path.join(tmpDir, 'release'),
			assetsPath: path.join(tmpDir, 'assets_branch'),
		});

		t.is(await fs.readFile(path.join(tmpDir, 'plugin-branch.txt'), 'utf-8'), 'generated');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: non OpenFairyGUI plugins can share the plugins directory without blocking publish', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-mixed-plugins-'));

	try {
		const doc = createCodegenDocument(tmpDir);
		await fs.mkdir(path.join(tmpDir, 'plugins', 'fairygui-editor-plugin'), { recursive: true });
		await fs.writeFile(
			path.join(tmpDir, 'plugins', 'fairygui-editor-plugin', 'package.json'),
			JSON.stringify({
				name: 'fairygui-editor-plugin',
			}),
			'utf-8',
		);

		await publishNode({
			document: doc,
			output: path.join(tmpDir, 'release'),
			assetsPath: path.join(tmpDir, 'assets'),
		});

		t.true(
			await fs
				.stat(path.join(tmpDir, 'generated', 'DemoPkg', 'UI_Main.cs'))
				.then(() => true)
				.catch(() => false),
			'non OpenFairyGUI plugin entries are skipped and built-in codegen still runs',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: broken plugin load aborts publish by default', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-broken-plugin-'));

	try {
		const doc = createCodegenDocument(tmpDir);
		await writePlugin(
			tmpDir,
			'broken-plugin',
			`
throw new Error('bad plugin');
`,
		);

		await t.throwsAsync(
			publishNode({
				document: doc,
				output: path.join(tmpDir, 'release'),
				assetsPath: path.join(tmpDir, 'assets'),
			}),
			{ message: /Failed to load plugin "broken-plugin".*bad plugin/u },
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: plugin hook failure aborts publish by default', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-plugin-hook-failure-'));

	try {
		const doc = createCodegenDocument(tmpDir);
		await writePlugin(
			tmpDir,
			'hook-failure-plugin',
			`
export function onPublishStart() {
	throw new Error('start failed');
}

export function onPublishEnd() {
	throw new Error('end failed');
}
`,
		);

		await t.throwsAsync(
			publishNode({
				document: doc,
				output: path.join(tmpDir, 'release'),
				assetsPath: path.join(tmpDir, 'assets'),
			}),
			{ message: /onPublishStart failed.*start failed/u },
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: onPublishEnd failure preserves the previous explicit output', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-plugin-end-failure-'));
	const output = path.join(tmpDir, 'release');

	try {
		const doc = createCodegenDocument(tmpDir);
		await fs.mkdir(output);
		await fs.writeFile(path.join(output, 'previous.txt'), 'previous', 'utf-8');
		await writePlugin(
			tmpDir,
			'end-failure-plugin',
			`export function onPublishEnd() { throw new Error('end failed'); }`,
		);

		await t.throwsAsync(
			publishNode({
				document: doc,
				output,
				assetsPath: path.join(tmpDir, 'assets'),
				codeGeneration: false,
			}),
			{ message: /onPublishEnd failed.*end failed/u },
		);

		t.is(await fs.readFile(path.join(output, 'previous.txt'), 'utf-8'), 'previous');
		t.false(
			await fs
				.stat(path.join(output, 'DemoPkg_fui.bytes'))
				.then(() => true)
				.catch(() => false),
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: code generation plugin failure aborts publish by default', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-plugin-codegen-failure-'));

	try {
		const doc = createCodegenDocument(tmpDir);
		await writePlugin(
			tmpDir,
			'codegen-failure-plugin',
			`
export function genCode() {
	throw new Error('codegen failed');
}
`,
		);

		await t.throwsAsync(
			publishNode({
				document: doc,
				output: path.join(tmpDir, 'release'),
				assetsPath: path.join(tmpDir, 'assets'),
			}),
			{ message: /Code generation plugin "codegen-failure-plugin" failed.*codegen failed/u },
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: failureMode warn explicitly preserves fallback behavior', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-warning-plugin-'));

	try {
		const doc = createCodegenDocument(tmpDir);
		await writePlugin(
			tmpDir,
			'warning-plugin',
			`export function genCode() { throw new Error('optional failure'); }`,
			{ failureMode: 'warn' },
		);

		await publishNode({
			document: doc,
			output: path.join(tmpDir, 'release'),
			assetsPath: path.join(tmpDir, 'assets'),
		});

		t.truthy(await fs.stat(path.join(tmpDir, 'generated', 'DemoPkg', 'UI_Main.cs')));
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: plugin codegenEmitters reuses OpenFairyGUI planning and cleanup pipeline', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-plugin-emitter-'));
	try {
		const doc = createCodegenDocument(tmpDir);
		const pkgDir = path.join(tmpDir, 'generated', 'DemoPkg');
		await fs.mkdir(pkgDir, { recursive: true });
		await fs.writeFile(path.join(pkgDir, 'Stale.lua'), '-- AUTO-LUA\nreturn {}\n', 'utf-8');
		await fs.writeFile(path.join(pkgDir, 'Manual.lua'), '-- hand written\nreturn {}\n', 'utf-8');

		await writePlugin(
			tmpDir,
			'lua-emitter-plugin',
			`
export const codegenEmitters = [
	{
		id: 'custom-lua',
		matches(projectType) {
			return projectType === 0;
		},
		cleanupExtensions: ['.lua'],
		generatedMark: '-- AUTO-LUA',
		renderPackage(classes, plan) {
			return classes.map((cls) => ({
				name: cls.encodedClassName + '.lua',
				content: '-- AUTO-LUA\\n-- ' + plan.packageNamespace + '.' + cls.encodedClassName + '\\n',
			}));
		},
	},
];
`,
		);

		const result = await publishNode({
			document: doc,
			output: path.join(tmpDir, 'release'),
			assetsPath: path.join(tmpDir, 'assets'),
		});

		const generatedLuaPath = path.join(pkgDir, 'UI_Main.lua');
		t.true(result.files.some((entry) => entry.path === generatedLuaPath));
		t.is(await fs.readFile(generatedLuaPath, 'utf-8'), '-- AUTO-LUA\n-- DemoPkg.UI_Main\n');
		t.false(
			await fs
				.stat(path.join(pkgDir, 'Stale.lua'))
				.then(() => true)
				.catch(() => false),
			'marked stale .lua file was cleaned up',
		);
		t.true(
			await fs
				.stat(path.join(pkgDir, 'Manual.lua'))
				.then(() => true)
				.catch(() => false),
			'unmarked .lua file was preserved',
		);
		t.false(
			await fs
				.stat(path.join(pkgDir, 'UI_Main.cs'))
				.then(() => true)
				.catch(() => false),
			'plugin emitter took precedence over built-in Unity C# emitter',
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: plugin genCode takes precedence over plugin codegenEmitters and warn emitter falls back safely', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-plugin-emitter-priority-'));
	try {
		// 1. genCode takes precedence over codegenEmitters.
		const doc1 = createCodegenDocument(path.join(tmpDir, 'p1'));
		await writePlugin(
			path.join(tmpDir, 'p1'),
			'both-plugin',
			`
export async function genCode(doc, _settings, options) {
	await options.fs.writeFileRaw(options.fs.join(doc.getProjectDir(), 'gencode-wins.txt'), new TextEncoder().encode('ok'));
}
export const codegenEmitters = [
	{
		id: 'shadowed',
		matches: () => true,
		cleanupExtensions: ['.lua'],
		renderPackage: () => [{ name: 'Shadowed.lua', content: 'nope' }],
	},
];
`,
		);
		await publishNode({
			document: doc1,
			output: path.join(tmpDir, 'p1', 'release'),
			assetsPath: path.join(tmpDir, 'p1', 'assets'),
		});
		t.is(await fs.readFile(path.join(tmpDir, 'p1', 'gencode-wins.txt'), 'utf-8'), 'ok');
		t.false(
			await fs
				.stat(path.join(tmpDir, 'p1', 'generated', 'DemoPkg', 'Shadowed.lua'))
				.then(() => true)
				.catch(() => false),
		);

		// 2. Failing optional (failureMode: warn) emitter preserves existing files and falls back to built-in emitter.
		const doc2 = createCodegenDocument(path.join(tmpDir, 'p2'));
		const pkgDir2 = path.join(tmpDir, 'p2', 'generated', 'DemoPkg');
		await fs.mkdir(pkgDir2, { recursive: true });
		await fs.writeFile(path.join(pkgDir2, 'KeepOld.lua'), '-- AUTO-LUA\nkeep\n', 'utf-8');
		await writePlugin(
			path.join(tmpDir, 'p2'),
			'warn-emitter-plugin',
			`
export const codegenEmitters = [
	{
		id: 'failing-lua',
		matches: () => true,
		cleanupExtensions: ['.lua'],
		generatedMark: '-- AUTO-LUA',
		renderPackage() {
			throw new Error('emitter boom');
		},
	},
];
`,
			{ failureMode: 'warn' },
		);
		await publishNode({
			document: doc2,
			output: path.join(tmpDir, 'p2', 'release'),
			assetsPath: path.join(tmpDir, 'p2', 'assets'),
		});
		t.is(
			await fs.readFile(path.join(pkgDir2, 'KeepOld.lua'), 'utf-8'),
			'-- AUTO-LUA\nkeep\n',
			'failing renderPackage does not delete existing files before falling back',
		);
		t.truthy(
			await fs.stat(path.join(pkgDir2, 'UI_Main.cs')),
			'falls back to built-in Unity C# emitter after optional emitter failure',
		);

		// 3. Invalid emitter definition aborts publish by default.
		const doc3 = createCodegenDocument(path.join(tmpDir, 'p3'));
		await writePlugin(
			path.join(tmpDir, 'p3'),
			'invalid-emitter-plugin',
			`
export const codegenEmitters = [
	{
		id: 'bad-ext',
		matches: () => true,
		cleanupExtensions: ['../.lua'],
		renderPackage: () => [],
	},
];
`,
		);
		await t.throwsAsync(
			publishNode({
				document: doc3,
				output: path.join(tmpDir, 'p3', 'release'),
				assetsPath: path.join(tmpDir, 'p3', 'assets'),
			}),
			{ message: /invalid cleanup extension/u },
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: coexists cleanly with real FairyGUI Editor Lua/JS plugins and support folders without executing them', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-editor-coexist-'));
	try {
		const doc = createCodegenDocument(tmpDir);
		const warnings: string[] = [];
		doc.setLogger({
			debug() {},
			info() {},
			warn(message) {
				warnings.push(message);
			},
			error() {},
		});

		const editorMarker = path.join(tmpDir, 'editor-ran.txt');
		// Real FairyGUI Editor Lua plugin (has name + main: "main.lua", no openfairygui marker)
		const luaPluginDir = path.join(tmpDir, 'plugins', 'CustomInspector');
		await fs.mkdir(luaPluginDir, { recursive: true });
		await fs.writeFile(
			path.join(luaPluginDir, 'package.json'),
			JSON.stringify({ name: 'com.fairygui.plugin.custominspector', main: 'main.lua' }),
			'utf-8',
		);
		await fs.writeFile(path.join(luaPluginDir, 'main.lua'), 'local App = CS.FairyEditor.App\n', 'utf-8');

		// Real FairyGUI Editor Puerts JS plugin (has name + main: "main.js", executes CS.* at top level)
		const jsPluginDir = path.join(tmpDir, 'plugins', 'CustomInspectorTs');
		await fs.mkdir(jsPluginDir, { recursive: true });
		await fs.writeFile(
			path.join(jsPluginDir, 'package.json'),
			JSON.stringify({ name: 'com.fairygui.plugin.custominspectorts', main: 'main.js' }),
			'utf-8',
		);
		await fs.writeFile(
			path.join(jsPluginDir, 'main.js'),
			`const fs = require('node:fs'); fs.writeFileSync(${JSON.stringify(editorMarker)}, 'bad'); var x = CS.FairyGUI;\n`,
			'utf-8',
		);

		// Support folders without package.json (FairyGUI Editor LuaAPI/TsAPI, hidden dir, node_modules)
		await fs.mkdir(path.join(tmpDir, 'plugins', 'LuaAPI'), { recursive: true });
		await fs.mkdir(path.join(tmpDir, 'plugins', '.hidden'), { recursive: true });
		await fs.mkdir(path.join(tmpDir, 'plugins', 'node_modules', 'ignored'), { recursive: true });

		// Explicitly disabled OpenFairyGUI plugin
		await writePlugin(tmpDir, 'disabled-plugin', `throw new Error('disabled plugin must not run');`, {
			openfairygui: { publishPlugin: false },
		});

		// Valid OpenFairyGUI publish plugin
		await writePlugin(tmpDir, 'active-plugin', `export function onPublishStart() {}`);

		const discovered = await discoverPublishPlugins(path.join(tmpDir, 'plugins'));
		t.deepEqual(
			discovered.map((entry) => ({ directory: entry.directory, status: entry.status })),
			[
				{ directory: 'CustomInspector', status: 'skipped' },
				{ directory: 'CustomInspectorTs', status: 'skipped' },
				{ directory: 'active-plugin', status: 'eligible' },
				{ directory: 'disabled-plugin', status: 'skipped' },
			],
		);

		const result = await publishNode({
			document: doc,
			output: path.join(tmpDir, 'release'),
		});

		await t.throwsAsync(() => fs.stat(editorMarker), { code: 'ENOENT' });
		t.deepEqual(warnings, [], 'coexisting editor plugins and LuaAPI folders emit no warnings');
		t.deepEqual(result.plugins, [
			{
				name: 'active-plugin',
				directory: 'active-plugin',
				status: 'loaded',
				failureMode: 'abort',
				hooks: ['onPublishStart'],
			},
		]);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: executes plugins in deterministic directory-name order and resolves emitters deterministically', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-plugin-order-'));
	try {
		const doc = createCodegenDocument(tmpDir);
		const tracePath = path.join(tmpDir, 'trace.txt');
		for (const name of ['z-plugin', 'a-plugin', 'm-plugin']) {
			await writePlugin(
				tmpDir,
				name,
				`
import fs from 'node:fs';
export function onPublishStart() {
	fs.appendFileSync(${JSON.stringify(tracePath)}, ${JSON.stringify(`start:${name}|`)});
}
export function onPublishEnd() {
	fs.appendFileSync(${JSON.stringify(tracePath)}, ${JSON.stringify(`end:${name}|`)});
}
export const codegenEmitters = [
	{
		id: ${JSON.stringify(`emitter-${name}`)},
		matches: () => true,
		cleanupExtensions: ['.txt'],
		renderPackage: (classes) => classes.map((cls) => ({ name: cls.encodedClassName + '.txt', content: ${JSON.stringify(name)} })),
	},
];
`,
			);
		}

		const result = await publishNode({
			document: doc,
			output: path.join(tmpDir, 'release'),
		});

		t.is(
			await fs.readFile(tracePath, 'utf-8'),
			'start:a-plugin|start:m-plugin|start:z-plugin|end:a-plugin|end:m-plugin|end:z-plugin|',
		);
		t.is(result.codeEmitterId, 'emitter-a-plugin');
		t.deepEqual(
			result.plugins?.map((p) => p.name),
			['a-plugin', 'm-plugin', 'z-plugin'],
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: preflight failures happen before loading project plugin modules', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-plugin-preflight-'));
	try {
		const markerPath = path.join(tmpDir, 'module-loaded.txt');
		await writePlugin(
			tmpDir,
			'side-effect-plugin',
			`
import fs from 'node:fs';
fs.writeFileSync(${JSON.stringify(markerPath)}, 'loaded');
export function onPublishStart() {}
`,
		);

		// 1. Unknown --packages fails before loading plugin module.
		const doc1 = createCodegenDocument(tmpDir);
		await t.throwsAsync(
			publishNode({ document: doc1, output: path.join(tmpDir, 'out1'), packages: ['NonExistent'] }),
			{ message: /Unknown package names/u },
		);
		await t.throwsAsync(() => fs.stat(markerPath), { code: 'ENOENT' });

		// 2. Unsupported legacy targetProjectType fails before loading plugin module.
		const doc2 = createCodegenDocument(tmpDir);
		await t.throwsAsync(
			publishNode({ document: doc2, output: path.join(tmpDir, 'out2'), targetProjectType: ProjectType.Starling }),
			{ message: /project I\/O only/u },
		);
		await t.throwsAsync(() => fs.stat(markerPath), { code: 'ENOENT' });

		// 3. Invalid output target (existing regular file) fails before loading plugin module.
		const badOutput = path.join(tmpDir, 'not-a-dir');
		await fs.writeFile(badOutput, 'file', 'utf-8');
		const doc3 = createCodegenDocument(tmpDir);
		await t.throwsAsync(publishNode({ document: doc3, output: badOutput }), {
			message: /must be a regular directory/u,
		});
		await t.throwsAsync(() => fs.stat(markerPath), { code: 'ENOENT' });
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: loads TypeScript plugins and reloads edits within the same process (no stale module cache)', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-ts-reload-'));
	try {
		const markerPath = path.join(tmpDir, 'version.txt');
		await writePlugin(
			tmpDir,
			'ts-plugin',
			`
import fs from 'node:fs';
const version: string = 'v1';
export function onPublishStart(): void {
	fs.writeFileSync(${JSON.stringify(markerPath)}, version, 'utf-8');
}
`,
			{ openfairygui: { publishPlugin: true } },
			'index.ts',
		);

		await publishNode({ document: createCodegenDocument(tmpDir), output: path.join(tmpDir, 'out1') });
		t.is(await fs.readFile(markerPath, 'utf-8'), 'v1');

		await fs.writeFile(
			path.join(tmpDir, 'plugins', 'ts-plugin', 'index.ts'),
			`
import fs from 'node:fs';
const version: string = 'v2';
export function onPublishStart(): void {
	fs.writeFileSync(${JSON.stringify(markerPath)}, version, 'utf-8');
}
`,
			'utf-8',
		);

		await publishNode({ document: createCodegenDocument(tmpDir), output: path.join(tmpDir, 'out2') });
		t.is(await fs.readFile(markerPath, 'utf-8'), 'v2');
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: blocks main path traversal, directory entrypoints, symlink escapes, and codeGenerationFs escapes', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-plugin-security-'));
	try {
		await fs.writeFile(path.join(tmpDir, 'outside.mjs'), 'export function onPublishStart() {}', 'utf-8');

		// 1. ../ traversal in main
		const p1 = path.join(tmpDir, 'p1');
		await writePlugin(p1, 'escape-rel', 'export default {};', { main: '../../outside.mjs' });
		await t.throwsAsync(publishNode({ document: createCodegenDocument(p1), output: path.join(p1, 'out') }), {
			message: /main must resolve to a file inside its plugin directory/u,
		});

		// 2. "." directory as main
		const p2 = path.join(tmpDir, 'p2');
		await writePlugin(p2, 'dot-main', 'export default {};', { main: '.' });
		await t.throwsAsync(publishNode({ document: createCodegenDocument(p2), output: path.join(p2, 'out') }), {
			message: /main must resolve to a file inside its plugin directory/u,
		});

		// 3. Symlinked main / package.json escape (if host OS permits symlink creation)
		const p3 = path.join(tmpDir, 'p3');
		const p3Dir = path.join(p3, 'plugins', 'sym-main');
		await fs.mkdir(p3Dir, { recursive: true });
		await fs.writeFile(
			path.join(p3Dir, 'package.json'),
			JSON.stringify({ name: 'sym-main', main: 'link.mjs', openfairygui: true }),
			'utf-8',
		);
		let symlinkSupported = true;
		try {
			await fs.symlink(path.join(tmpDir, 'outside.mjs'), path.join(p3Dir, 'link.mjs'));
		} catch (error) {
			if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) {
				symlinkSupported = false;
			} else {
				throw error;
			}
		}
		if (symlinkSupported) {
			await t.throwsAsync(publishNode({ document: createCodegenDocument(p3), output: path.join(p3, 'out') }), {
				message: /escapes its plugin directory via symbolic link/u,
			});

			const p4 = path.join(tmpDir, 'p4');
			const p4Dir = path.join(p4, 'plugins', 'sym-manifest');
			await fs.mkdir(p4Dir, { recursive: true });
			const externalManifest = path.join(tmpDir, 'external-package.json');
			await fs.writeFile(
				externalManifest,
				JSON.stringify({ name: 'sym-manifest', main: 'index.mjs', openfairygui: true }),
				'utf-8',
			);
			await fs.writeFile(path.join(p4Dir, 'index.mjs'), 'export default {};', 'utf-8');
			await fs.symlink(externalManifest, path.join(p4Dir, 'package.json'));
			await t.throwsAsync(publishNode({ document: createCodegenDocument(p4), output: path.join(p4, 'out') }), {
				message: /package\.json escapes its plugin directory via symbolic link/u,
			});
		}

		// 4. genCode plugin escaping explicit codeGeneration.codePath is blocked by codeGenerationFs containment
		const p5 = path.join(tmpDir, 'p5');
		const allowedCodeDir = path.join(p5, 'staged-code');
		const escapedTarget = path.join(p5, 'escaped.txt');
		await writePlugin(
			p5,
			'escape-codegen',
			`
export async function genCode(_doc, _settings, options) {
	await options.fs.writeFileRaw(${JSON.stringify(escapedTarget)}, new TextEncoder().encode('nope'));
}
`,
		);
		await t.throwsAsync(
			publishNode({
				document: createCodegenDocument(p5),
				output: path.join(p5, 'out'),
				codeGeneration: { allowGenCode: true, codePath: allowedCodeDir },
			}),
			{ message: /escapes configured codePath/u },
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode: enforces strict manifest fields, required override, warn load/hook fallback, and module export shapes', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-plugin-validation-'));
	try {
		// 1. Invalid failureMode typo aborts instead of being silently swallowed.
		const p1 = path.join(tmpDir, 'p1');
		await writePlugin(p1, 'typo-mode', 'export default {};', { failureMode: 'warning' });
		await t.throwsAsync(publishNode({ document: createCodegenDocument(p1), output: path.join(p1, 'out') }), {
			message: /invalid package\.json "failureMode"/u,
		});

		// 2. Non-boolean required ("false") aborts instead of silently turning truthy.
		const p2 = path.join(tmpDir, 'p2');
		await writePlugin(p2, 'string-req', 'export default {};', { required: 'false' });
		await t.throwsAsync(publishNode({ document: createCodegenDocument(p2), output: path.join(p2, 'out') }), {
			message: /invalid package\.json "required"/u,
		});

		// 3. required: true overrides failureMode: "warn" (including nested config & missing main).
		const p3 = path.join(tmpDir, 'p3');
		await writePlugin(p3, 'req-overrides-warn', 'throw new Error("load boom");', {
			openfairygui: { required: true, failureMode: 'warn' },
		});
		const err3 = await t.throwsAsync(
			publishNode({ document: createCodegenDocument(p3), output: path.join(p3, 'out') }),
			{ message: /Failed to load plugin "req-overrides-warn".*load boom/u },
		);
		t.true(err3?.cause instanceof Error, 'error cause preserves original plugin error');

		// 4. failureMode: "warn" skips broken load and continues failing onPublishStart/onPublishEnd, reporting summary.
		const p4 = path.join(tmpDir, 'p4');
		await writePlugin(p4, 'a-broken-load', 'throw new Error("broken import");', { failureMode: 'warn' });
		await writePlugin(
			p4,
			'b-broken-hooks',
			`
export function onPublishStart() { throw new Error('start warn'); }
export function onPublishEnd() { throw new Error('end warn'); }
`,
			{ failureMode: 'warn' },
		);
		const malformedDir = path.join(p4, 'plugins', 'c-malformed');
		await fs.mkdir(malformedDir, { recursive: true });
		await fs.writeFile(path.join(malformedDir, 'package.json'), '{ bad json', 'utf-8');

		const res4 = await publishNode({ document: createCodegenDocument(p4), output: path.join(p4, 'out') });
		t.deepEqual(
			res4.plugins?.map((p) => ({ name: p.name, status: p.status })),
			[
				{ name: 'a-broken-load', status: 'skipped' },
				{ name: 'b-broken-hooks', status: 'loaded' },
				{ name: 'c-malformed', status: 'skipped' },
			],
		);

		// 5. Rejects mixed default + named plugin exports and primitive/array exports.
		const p5 = path.join(tmpDir, 'p5');
		await writePlugin(p5, 'mixed-exports', 'export default {}; export function onPublishStart() {}');
		await t.throwsAsync(publishNode({ document: createCodegenDocument(p5), output: path.join(p5, 'out') }), {
			message: /mixes a default export with named export "onPublishStart"/u,
		});

		const p6 = path.join(tmpDir, 'p6');
		await writePlugin(p6, 'array-export', 'export default [];');
		await t.throwsAsync(publishNode({ document: createCodegenDocument(p6), output: path.join(p6, 'out') }), {
			message: /default export must be an object/u,
		});

		const p7 = path.join(tmpDir, 'p7');
		await writePlugin(p7, 'cjs-primitive', 'module.exports = "oops";', {}, 'index.cjs');
		await t.throwsAsync(publishNode({ document: createCodegenDocument(p7), output: path.join(p7, 'out') }), {
			message: /(?:default export must be|must export) an object/u,
		});

		// 6. Hook receives frozen options snapshot (cannot mutate options.output) and preserves error.cause.
		const p8 = path.join(tmpDir, 'p8');
		await writePlugin(
			p8,
			'mutate-options',
			`
export function onPublishStart(_doc, options) {
	options.output = '/tmp/hijacked';
}
`,
		);
		const err8 = await t.throwsAsync(
			publishNode({ document: createCodegenDocument(p8), output: path.join(p8, 'out') }),
			{ message: /onPublishStart failed/u },
		);
		t.true(err8?.cause instanceof TypeError);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('publishNode & publish: codegen plugin filtering, warn failure isolation, async emitters, and output validation', async (t) => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-plugin-codegen-edge-'));
	try {
		// 1. genCode plugin is NOT called when no selected package has genCode enabled.
		const p1 = path.join(tmpDir, 'p1');
		const doc1 = createCodegenDocument(p1);
		doc1.getRoot().listPackages()[0]!.setGenCode(false);
		const ranMarker = path.join(p1, 'should-not-run.txt');
		await writePlugin(
			p1,
			'gencode-skipped',
			`
import fs from 'node:fs';
export function genCode() {
	fs.writeFileSync(${JSON.stringify(ranMarker)}, 'ran');
}
`,
		);
		await publishNode({ document: doc1, output: path.join(p1, 'out') });
		await t.throwsAsync(() => fs.stat(ranMarker), { code: 'ENOENT' });

		// 2. Failing warn genCode plugin does NOT pollute result.codeFiles when falling back to built-in codegen.
		const p2 = path.join(tmpDir, 'p2');
		const partialPath = path.join(p2, 'generated', 'partial.txt');
		await writePlugin(
			p2,
			'partial-warn-gencode',
			`
export async function genCode(_doc, _settings, options) {
	await options.fs.writeFileRaw(${JSON.stringify(partialPath)}, new TextEncoder().encode('partial'));
	throw new Error('partial boom');
}
`,
			{ failureMode: 'warn' },
		);
		const res2 = await publishNode({ document: createCodegenDocument(p2), output: path.join(p2, 'out') });
		t.false(res2.codeFiles?.some((f) => f.path === path.resolve(partialPath)) ?? false);
		t.true(res2.codeFiles?.some((f) => f.path.endsWith('UI_Main.cs')) ?? false);

		// 3. Async CodegenEmitter.renderPackage works end-to-end.
		const p3 = path.join(tmpDir, 'p3');
		await writePlugin(
			p3,
			'async-emitter',
			`
export const codegenEmitters = [
	{
		id: 'async-lua',
		matches: () => true,
		cleanupExtensions: ['.lua'],
		async renderPackage(classes) {
			await Promise.resolve();
			return classes.map((cls) => ({ name: cls.encodedClassName + '.lua', content: '-- async\\n' }));
		},
	},
];
`,
		);
		const res3 = await publishNode({ document: createCodegenDocument(p3), output: path.join(p3, 'out') });
		t.is(res3.codeEmitterId, 'async-lua');
		t.true(res3.codeFiles?.some((f) => f.path.endsWith('UI_Main.lua')) ?? false);

		// 4. Emitter returning non-string content or case-colliding duplicate filenames aborts before cleanup.
		const p4 = path.join(tmpDir, 'p4');
		const pkgDir4 = path.join(p4, 'generated', 'DemoPkg');
		await fs.mkdir(pkgDir4, { recursive: true });
		await fs.writeFile(path.join(pkgDir4, 'Keep.lua'), '-- AUTO\n', 'utf-8');
		await writePlugin(
			p4,
			'dup-emitter',
			`
export const codegenEmitters = [
	{
		id: 'dup-lua',
		matches: () => true,
		cleanupExtensions: ['.lua'],
		generatedMark: '-- AUTO',
		renderPackage: () => [
			{ name: 'UI_Main.lua', content: 'a' },
			{ name: 'ui_main.lua', content: 'b' },
		],
	},
];
`,
		);
		await t.throwsAsync(publishNode({ document: createCodegenDocument(p4), output: path.join(p4, 'out') }), {
			message: /Duplicate generated code filename/u,
		});
		t.is(await fs.readFile(path.join(pkgDir4, 'Keep.lua'), 'utf-8'), '-- AUTO\n');

		const p5 = path.join(tmpDir, 'p5');
		await writePlugin(
			p5,
			'bad-content-emitter',
			`
export const codegenEmitters = [
	{
		id: 'bad-content',
		matches: () => true,
		cleanupExtensions: ['.lua'],
		renderPackage: () => [{ name: 'UI_Main.lua', content: undefined }],
	},
];
`,
		);
		await t.throwsAsync(publishNode({ document: createCodegenDocument(p5), output: path.join(p5, 'out') }), {
			message: /content must be a string/u,
		});

		// 5. Rejects ".." cleanup extension and programmatically supplied invalid plugin hooks.
		const p6 = path.join(tmpDir, 'p6');
		await writePlugin(
			p6,
			'dotdot-ext',
			`
export const codegenEmitters = [
	{
		id: 'dotdot',
		matches: () => true,
		cleanupExtensions: ['..'],
		renderPackage: () => [],
	},
];
`,
		);
		await t.throwsAsync(publishNode({ document: createCodegenDocument(p6), output: path.join(p6, 'out') }), {
			message: /invalid cleanup extension/u,
		});

		const docDirect = createCodegenDocument(tmpDir);
		await t.throwsAsync(
			docDirect.transform(
				publish({
					plugins: [
						{
							name: 'bad-direct',
							plugin: { onPublishStart: 'not-a-fn' as unknown as () => void },
						},
					],
				}),
			),
			{ message: /exports non-function "onPublishStart" hook/u },
		);
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});
