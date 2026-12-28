import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'ava';
import { createComponentExtensionRegistry, Document, ProjectType } from '@openfairygui/core';
import { AUTO_GENERATED_CODE_MARK, type RootProjectSettings } from '../src/index.js';
import { publishBrowser, type BrowserPublishCodeGenerationFileSystem, type BrowserPublishOptions } from '../src/web.js';
import { TEST_PNG as PNG } from './test-jta.js';

class MemoryBrowserFs implements BrowserPublishCodeGenerationFileSystem {
	readonly files = new Map<string, Uint8Array>();
	readonly dirs = new Set<string>();
	readonly deleted: string[] = [];

	async readFileRaw(filePath: string): Promise<Uint8Array> {
		const data = this.files.get(filePath);
		if (!data) throw new Error(`File not found: ${filePath}`);
		return data.slice();
	}

	async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
		this.files.set(filePath, data.slice());
	}

	async mkdir(dirPath: string): Promise<void> {
		this.dirs.add(dirPath);
	}

	async readdir(dirPath: string): Promise<string[]> {
		const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
		const entries = new Set<string>();
		for (const filePath of this.files.keys()) {
			if (!filePath.startsWith(prefix)) continue;
			const rest = filePath.slice(prefix.length);
			if (!rest || rest.includes('/')) continue;
			entries.add(rest);
		}
		return [...entries].sort();
	}

	async deleteFile(filePath: string): Promise<void> {
		this.files.delete(filePath);
		this.deleted.push(filePath);
	}

	join(...paths: string[]): string {
		return paths.filter(Boolean).join('/').replace(/\/+/g, '/');
	}

	readText(filePath: string): string {
		const data = this.files.get(filePath);
		if (!data) throw new Error(`Missing text file: ${filePath}`);
		return new TextDecoder().decode(data);
	}
}

class MinimalOutputFs {
	readonly files = new Map<string, Uint8Array>();
	mkdirCalls = 0;

	async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
		this.files.set(filePath, data.slice());
	}

	async mkdir(): Promise<void> {
		this.mkdirCalls += 1;
	}

	join(...paths: string[]): string {
		return paths.filter(Boolean).join('/').replace(/\/+/g, '/');
	}
}

class BrowserCanvasStub {
	readonly width: number;
	readonly height: number;
	constructor(width: number, height: number) {
		this.width = width;
		this.height = height;
	}
	getContext(): unknown {
		return {
			clearRect() {},
			drawImage() {},
			fillRect() {},
			fillStyle: '',
			getImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4) }),
			putImageData() {},
			rotate() {},
			restore() {},
			save() {},
			translate() {},
		};
	}
	async convertToBlob(): Promise<Blob> {
		return new Blob([PNG], { type: 'image/png' });
	}
}

function withBrowserGlobals<T>(fn: () => Promise<T>): Promise<T> {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
	return fn().finally(() => {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
	});
}

function createCodegenDocument(options?: {
	projectType?: ProjectType;
	allowGenCode?: boolean;
	pkgGenCode?: boolean;
	codeType?: string;
	customExtensionId?: string;
}): { document: Document; source: MemoryBrowserFs } {
	const document = new Document();
	document.setProjectDir('/imported-workspace/project');
	document.getRoot().setProjectType(options?.projectType ?? ProjectType.LayaBox);
	document.getRoot().setSettings({
		publish: {
			codeGeneration: {
				allowGenCode: options?.allowGenCode ?? true,
				codePath: '../Assets/Scripts/UI',
				codeType: options?.codeType ?? '',
				classNamePrefix: 'UI_',
				memberNamePrefix: 'm_',
				packageName: 'GameUI',
				ignoreNoname: true,
				getMemberByName: false,
			},
		},
		customProperties: {
			evilVar: '../../escape',
		},
	} as RootProjectSettings);

	const pkg = document.createPackage('Lobby');
	pkg.setId('lobby001')
		.setGenCode(options?.pkgGenCode ?? true)
		.setCodePath('C:\\host\\disk\\path');

	const btnComp = document.createComponent('ActionBtn');
	btnComp.setId('btn00001').setExported(true).setExtensionType('Button');
	const btnLabel = document.createGTextField('label');
	btnLabel.setId('n0').setText('Play');
	btnComp.addChild(btnLabel);
	if (options?.customExtensionId) {
		btnComp.setCustomExtensionId(options.customExtensionId);
	}
	pkg.addResource(btnComp);

	const mainComp = document.createComponent('MainView');
	mainComp.setId('main0001').setExported(true);
	const title = document.createGTextField('title');
	title.setId('n0').setText('Hello');
	const unnamed = document.createGTextField('n1');
	unnamed.setId('n1').setText('Unnamed');
	const btnInstance = document.createGComponent('playBtn');
	btnInstance.setId('n2').setSrc('btn00001');
	mainComp.addChild(title);
	mainComp.addChild(unnamed);
	mainComp.addChild(btnInstance);
	pkg.addResource(mainComp);

	return { document, source: new MemoryBrowserFs() };
}

test.serial(
	'publishBrowser supports codeGeneration skip, false, and { enabled: false } without mutating settings',
	async (t) => {
		await withBrowserGlobals(async () => {
			for (const mode of ['skip', false, { enabled: false }] as const) {
				const { document, source } = createCodegenDocument();
				const output = new MinimalOutputFs();
				const result = await publishBrowser({
					document,
					sourceFileSystem: source,
					outputFileSystem: output,
					projectType: 'layabox',
					output: 'runtime',
					codeGeneration: mode,
				});

				t.true(result.success, result.diagnostics.map((d) => d.message).join('\n'));
				t.is(result.codeGeneration, undefined);
				t.deepEqual(
					result.files.map((f) => f.path),
					['runtime/Lobby.fui'],
				);
				t.true(output.files.has('runtime/Lobby.fui'));
				t.is(output.files.size, 1);
				// Persisted settings were NOT mutated
				t.true(document.getRoot().listPackages()[0]!.getGenCode());
			}

			// Explicit 'reject' keeps backward-compatible fail-closed behavior
			const { document, source } = createCodegenDocument();
			const rejectedOut = new MinimalOutputFs();
			const rejected = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: rejectedOut,
				projectType: 'layabox',
				output: 'runtime',
				codeGeneration: 'reject',
			});
			t.false(rejected.success);
			t.is(rejectedOut.files.size, 0);
			t.like(rejected.diagnostics.at(-1), {
				code: 'unsupported_publish_setting',
				setting: 'codeGeneration',
			});
		});
	},
);

test.serial(
	'publishBrowser runs built-in emitters in contained output directory ignoring host codePath and projectDir',
	async (t) => {
		await withBrowserGlobals(async () => {
			const registry = createComponentExtensionRegistry([
				{ id: 'Custom.FancyButton', displayName: 'Fancy Button', baseExtensionType: 'Button' },
			]);
			const { document, source } = createCodegenDocument({
				projectType: ProjectType.LayaBox,
				customExtensionId: 'Custom.FancyButton',
			});
			const output = new MemoryBrowserFs();

			const result = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: output,
				projectType: 'layabox',
				output: 'runtime',
				componentExtensions: registry,
				codeGeneration: {
					enabled: true,
					output: 'generated/code',
					overrides: {
						classNamePrefix: 'FGUI_',
						memberNamePrefix: 'ui_',
						packageName: 'App.Screens',
						getMemberByName: true,
						ignoreNoname: true,
					},
				},
			});

			t.true(result.success, result.diagnostics.map((d) => d.message).join('\n'));
			// Binary files stay cleanly separated from generated code files
			t.deepEqual(
				result.files.map((f) => f.path),
				['runtime/Lobby.fui'],
			);
			t.truthy(result.codeGeneration);
			t.is(result.codeGeneration!.emitterId, 'layabox-typescript');
			t.deepEqual(result.codeGeneration!.packages, ['Lobby']);
			t.is(result.codeGeneration!.files.length, 3);
			for (const file of result.codeGeneration!.files) {
				t.true(
					file.path.startsWith('generated/code/Lobby/'),
					`expected path under generated/code/Lobby/, got ${file.path}`,
				);
				t.false(file.path.includes('imported-workspace'), 'must not prepend document projectDir');
			}

			const btnCode = output.readText('generated/code/Lobby/FGUI_ActionBtn.ts');
			t.regex(btnCode, /extends\s+(?:fgui\.)?Custom\.FancyButton/); // componentExtensions respected
			const mainCode = output.readText('generated/code/Lobby/FGUI_MainView.ts');
			t.regex(mainCode, /public ui_title:fgui\.GTextField;/);
			t.regex(mainCode, /public ui_playBtn:FGUI_ActionBtn;/);
			t.notRegex(mainCode, /ui_n1/); // ignoreNoname: true respected
			t.regex(mainCode, /getChild\("title"\)/); // getMemberByName: true respected
		});
	},
);

test.serial(
	'publishBrowser supports Unity C# built-in emitter and dedicated codeGeneration outputFileSystem with stale cleanup',
	async (t) => {
		await withBrowserGlobals(async () => {
			const { document, source } = createCodegenDocument({ projectType: ProjectType.Unity });
			const runtimeFs = new MinimalOutputFs();
			const codeFs = new MemoryBrowserFs();
			// Pre-seed one stale auto-generated file and one hand-written file inside code/Lobby
			codeFs.files.set(
				'code/Lobby/UI_StaleOld.cs',
				new TextEncoder().encode(`${AUTO_GENERATED_CODE_MARK}\npublic class UI_StaleOld {}`),
			);
			codeFs.files.set('code/Lobby/HandWritten.cs', new TextEncoder().encode('// custom user helper\n'));

			const result = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: runtimeFs,
				projectType: 'unity',
				output: 'unity-out',
				codeGeneration: {
					enabled: true,
					output: 'code',
					outputFileSystem: codeFs,
				},
			});

			t.true(result.success, result.diagnostics.map((d) => d.message).join('\n'));
			t.deepEqual(
				result.files.map((f) => f.path),
				['unity-out/Lobby_fui.bytes'],
			);
			t.is(runtimeFs.files.size, 1);
			t.truthy(result.codeGeneration);
			t.is(result.codeGeneration!.emitterId, 'unity-csharp');
			t.true(codeFs.files.has('code/Lobby/LobbyBinder.cs'));
			t.true(codeFs.files.has('code/Lobby/UI_MainView.cs'));
			t.false(codeFs.files.has('code/Lobby/UI_StaleOld.cs'));
			t.true(codeFs.files.has('code/Lobby/HandWritten.cs'));
			t.deepEqual(result.codeGeneration!.deletedFiles, ['code/Lobby/UI_StaleOld.cs']);
		});
	},
);

test.serial(
	'publishBrowser fails closed with zero writes on unsafe codeGeneration.output, smuggled codePath, or invalid overrides',
	async (t) => {
		await withBrowserGlobals(async () => {
			const badConfigs: Array<BrowserPublishOptions['codeGeneration']> = [
				{ enabled: true },
				{ enabled: true, output: '' },
				{ enabled: true, output: '   ' },
				{ enabled: true, output: '/abs/code' },
				{ enabled: true, output: '\\\\server\\share\\code' },
				{ enabled: true, output: 'C:/code' },
				{ enabled: true, output: 'C:\\code' },
				{ enabled: true, output: '../escape' },
				{ enabled: true, output: 'code/../escape' },
				{ enabled: true, output: './code' },
				{ enabled: true, output: '{evilVar}' },
				{ enabled: true, output: 'code\0bad' },
				{ enabled: true, output: 'code', overrides: { codePath: '../escape' } as never },
				{ enabled: true, output: 'code', overrides: { ignorePackageCodePath: false } as never },
				{ enabled: true, output: 'code', overrides: { packageName: 'bad-namespace!' } },
				{ enabled: true, output: 'code', overrides: { classNamePrefix: '9Bad' } },
				{ enabled: true, output: 'code', overrides: { memberNamePrefix: 'bad-prefix' } },
				'unknown-mode' as never,
			];

			for (const badConfig of badConfigs) {
				const { document, source } = createCodegenDocument();
				const output = new MinimalOutputFs();
				const result = await publishBrowser({
					document,
					sourceFileSystem: source,
					outputFileSystem: output,
					projectType: 'layabox',
					output: 'runtime',
					codeGeneration: badConfig,
				});

				t.false(result.success, `expected failure for config ${JSON.stringify(badConfig)}`);
				t.is(output.files.size, 0, `expected zero files written for config ${JSON.stringify(badConfig)}`);
				t.is(output.mkdirCalls, 0, `expected zero mkdir calls for config ${JSON.stringify(badConfig)}`);
				t.true(result.diagnostics.some((d) => d.code === 'unsupported_publish_setting'));
			}
		});
	},
);

test.serial(
	'publishBrowser containment wrapper blocks escaping paths returned by custom codeGeneration.outputFileSystem.join',
	async (t) => {
		await withBrowserGlobals(async () => {
			const { document, source } = createCodegenDocument();
			const runtimeFs = new MinimalOutputFs();
			let underlyingWrites = 0;
			const escapingCodeFs: BrowserPublishCodeGenerationFileSystem = {
				join: () => '../outside/evil.ts',
				mkdir: async () => {
					underlyingWrites += 1;
				},
				writeFileRaw: async () => {
					underlyingWrites += 1;
				},
			};

			const result = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: runtimeFs,
				projectType: 'layabox',
				output: 'runtime',
				codeGeneration: {
					enabled: true,
					output: 'code',
					outputFileSystem: escapingCodeFs,
				},
			});

			t.false(result.success);
			t.is(underlyingWrites, 0);
			t.true(
				result.diagnostics.some(
					(d) => d.code === 'publish_failed' && d.message.includes('escapes contained output'),
				),
			);
		});
	},
);

test.serial(
	'publishBrowser supports non-destructive allowGenCode/forcePackageGenCode overrides and CocosCreator TS emitter',
	async (t) => {
		await withBrowserGlobals(async () => {
			const { document, source } = createCodegenDocument({
				projectType: ProjectType.CocosCreator,
				allowGenCode: false,
				pkgGenCode: false,
			});
			const output = new MemoryBrowserFs();

			const result = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: output,
				projectType: 'cocoscreator',
				output: 'cc-out',
				codeGeneration: {
					enabled: true,
					output: 'cc-code',
					overrides: {
						allowGenCode: true,
						forcePackageGenCode: true,
					},
				},
			});

			t.true(result.success, result.diagnostics.map((d) => d.message).join('\n'));
			t.deepEqual(
				result.files.map((f) => f.path),
				['cc-out/Lobby.bin'],
			);
			t.truthy(result.codeGeneration);
			t.is(result.codeGeneration!.emitterId, 'cocoscreator-typescript');
			t.deepEqual(result.codeGeneration!.packages, ['Lobby']);
			t.regex(output.readText('cc-code/Lobby/UI_MainView.ts'), /import \* as fgui from "fairygui-cc";/);
			// Verify persisted settings and package flag were NOT mutated
			const persisted = document.getRoot().getSettings().publish?.codeGeneration as Record<string, unknown>;
			t.is(persisted.allowGenCode, false);
			t.is(document.getRoot().listPackages()[0]!.getGenCode(), false);
		});
	},
);

test('@openfairygui/functions/web built bundle and local chunks contain zero Node builtin or jiti/sharp imports', async (t) => {
	const distDir = path.resolve(import.meta.dirname, '..', 'dist');
	const queue = [path.join(distDir, 'web.js')];
	const visited = new Set<string>();

	while (queue.length > 0) {
		const currentPath = queue.pop()!;
		if (visited.has(currentPath)) continue;
		visited.add(currentPath);

		const source = await fs.readFile(currentPath, 'utf8');
		// Ignore JSDoc/block comments (e.g. `@example import sharp from 'sharp'`) while checking real ESM/dynamic imports.
		const codeOnly = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
		t.notRegex(
			codeOnly,
			/(?:from\s+|import\s*\(\s*)['"]node:/,
			`${path.basename(currentPath)} must not import node: builtins`,
		);
		t.notRegex(
			codeOnly,
			/(?:from\s+|import\s*\(\s*)['"](?:jiti|sharp)['"]/,
			`${path.basename(currentPath)} must not import jiti/sharp`,
		);

		for (const match of codeOnly.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+\.js)['"]/g)) {
			queue.push(path.resolve(path.dirname(currentPath), match[1]!));
		}
	}

	t.true(visited.size >= 2, 'expected dist/web.js plus shared browser-safe chunk(s)');
});
