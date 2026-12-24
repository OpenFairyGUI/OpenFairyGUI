import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import { Document, ProjectType } from '@openfairygui/core';
import { AUTO_GENERATED_CODE_MARK, publishCodeGeneration, type PublishFileSystem } from '../src/index.js';
import { publishNode } from '../src/node.js';

function createCodegenTestDoc(): Document {
	const doc = new Document();
	doc.getRoot()
		.setProjectType(ProjectType.Unity)
		.setSettings({
			publish: {
				codeGeneration: {
					allowGenCode: false,
					codePath: 'OriginalCode',
					packageName: 'OriginalNS',
					ignoreNoname: false,
					getMemberByName: false,
				},
			},
		});
	const pkg = doc.createPackage('Lobby');
	pkg.setId('pkg_lobby').setGenCode(false).setCodePath('PkgSpecificCode');
	const comp = doc.createComponent('MainView');
	comp.setId('cmp_main').setPath('/').setExported(true).setSize(400, 300);
	const title = doc.createGTextField('title');
	title.setId('n0').setText('Hello');
	comp.addChild(title);
	pkg.addResource(comp);
	return doc;
}

test('#208: publishCodeGeneration applies overrides non-destructively and returns emitted/deleted files', async (t) => {
	const doc = createCodegenTestDoc();
	const pkg = doc.getRoot().listPackages()[0]!;
	const written = new Map<string, Uint8Array>();
	const staleFile = '/staging/Lobby/UI_Obsolete.cs';
	const userFile = '/staging/Lobby/Custom.meta';
	written.set(staleFile, new TextEncoder().encode(`${AUTO_GENERATED_CODE_MARK}\nclass UI_Obsolete {}`));
	written.set(userFile, new TextEncoder().encode('unity meta file'));

	const memFs: PublishFileSystem = {
		join: (...parts) => parts.join('/').replace(/\/+/g, '/'),
		async mkdir() {},
		async readdir(dir) {
			const prefix = `${dir}/`;
			return [...written.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
		},
		async readFileRaw(filePath) {
			const data = written.get(filePath);
			if (!data) throw new Error(`ENOENT: ${filePath}`);
			return data;
		},
		async writeFileRaw(filePath, data) {
			written.set(filePath, new Uint8Array(data));
		},
		async deleteFile(filePath) {
			written.delete(filePath);
		},
	};

	const result = await publishCodeGeneration(doc, {
		fs: memFs,
		packages: [pkg],
		overrides: {
			allowGenCode: true,
			codePath: '/staging',
			packageName: 'Game.UI',
			forcePackageGenCode: true,
			ignorePackageCodePath: true,
			getMemberByName: true,
		},
	});

	t.is(result.emitterId, 'unity-csharp');
	t.deepEqual(result.packages, ['Lobby']);
	t.true(result.files.some((f) => f.path === '/staging/Lobby/UI_MainView.cs' && f.size > 0));
	t.true(result.files.some((f) => f.path === '/staging/Lobby/LobbyBinder.cs' && f.size > 0));
	t.deepEqual(result.deletedFiles, [staleFile]);
	// Unrelated .meta file preserved!
	t.true(written.has(userFile));

	// Verify Document settings and Package were NOT mutated
	const settings = doc.getRoot().getSettings().publish?.codeGeneration as Record<string, unknown>;
	t.is(settings.allowGenCode, false);
	t.is(settings.codePath, 'OriginalCode');
	t.is(settings.packageName, 'OriginalNS');
	t.is(pkg.getGenCode(), false);
	t.is(pkg.getCodePath(), 'PkgSpecificCode');
});

test('#208: publishNode accepts codeGeneration overrides, preserves unrelated files, and enforces containment', async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-codegen-override-'));
	try {
		const doc = createCodegenTestDoc();
		const outDir = path.join(root, 'bin-out');
		const codeDir = path.join(root, 'code-out');
		await fs.mkdir(path.join(codeDir, 'Lobby'), { recursive: true });
		await fs.writeFile(path.join(codeDir, 'Lobby', 'keep.meta'), 'keep-me', 'utf8');
		await fs.writeFile(
			path.join(codeDir, 'Lobby', 'UI_Old.cs'),
			`${AUTO_GENERATED_CODE_MARK}\nclass UI_Old {}`,
			'utf8',
		);

		const result = await publishNode({
			document: doc,
			output: outDir,
			plugins: [],
			codeGeneration: {
				allowGenCode: true,
				codePath: codeDir,
				packageName: 'Staged.UI',
				forcePackageGenCode: true,
				ignorePackageCodePath: true,
			},
		});

		t.is(result.codeEmitterId, 'unity-csharp');
		t.true((result.codeFiles?.length ?? 0) >= 2);
		t.true(result.codeFiles?.some((f) => f.path.endsWith('UI_MainView.cs')) ?? false);
		t.true(result.deletedCodeFiles?.some((p) => p.endsWith('UI_Old.cs')) ?? false);
		t.is(await fs.readFile(path.join(codeDir, 'Lobby', 'keep.meta'), 'utf8'), 'keep-me');
		t.true(result.files.some((f) => f.path.endsWith('_fui.bytes')));

		// Path containment guard rejects package codePath escaping explicit codePath override
		doc.getRoot().listPackages()[0]!.setCodePath(path.join(root, 'escaped'));
		await t.throwsAsync(
			() =>
				publishNode({
					document: doc,
					output: outDir,
					plugins: [],
					codeGeneration: {
						allowGenCode: true,
						codePath: codeDir,
						forcePackageGenCode: true,
						ignorePackageCodePath: false,
					},
				}),
			{ message: /escapes configured codePath/ },
		);
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});
