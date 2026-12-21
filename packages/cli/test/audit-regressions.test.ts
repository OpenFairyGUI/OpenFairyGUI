import fs from 'node:fs/promises';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'ava';
import { Document, ProjectType } from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';

function runCli(args: string[], input?: string) {
	return spawnSync(process.execPath, ['--import', 'tsx/esm', path.resolve('packages/cli/src/cli.ts'), ...args], {
		encoding: 'utf8',
		timeout: 30_000,
		input,
	});
}

test('CLI rejects empty path options, empty docs find queries, and invalid --project-type/--packages with exit 2', (t) => {
	const cases: Array<{ args: string[]; command: string }> = [
		{ args: ['restore', './missing', '--output', '', '--json'], command: 'restore' },
		{ args: ['publish', './missing', '--output', '   ', '--json'], command: 'publish' },
		{ args: ['publish', './missing', '--project-type', 'bogus', '--json'], command: 'publish' },
		{ args: ['publish', './missing', '--packages', ' , ', '--json'], command: 'publish' },
		{ args: ['publish', './missing', '--include-high-resolution', '-1', '--json'], command: 'publish' },
		{ args: ['publish', './missing', '--include-high-resolution', '8', '--json'], command: 'publish' },
		{ args: ['publish', './missing', '--include-high-resolution', '1.5', '--json'], command: 'publish' },
		{ args: ['publish', './missing', '--include-high-resolution', 'abc', '--json'], command: 'publish' },
		{
			args: ['publish', './missing', '--include-high-resolution', '0', '--no-high-resolution', '--json'],
			command: 'publish',
		},
		{
			args: ['publish', './missing', '--no-high-resolution', '--include-high-resolution', '5', '--json'],
			command: 'publish',
		},
		{ args: ['doctor', '', '--json'], command: 'doctor' },
		{ args: ['doctor', '--output-dir', '  ', '--json'], command: 'doctor' },
		{ args: ['docs', 'find', '   ', '--json'], command: 'docs find' },
		{ args: ['prune', '', '--json'], command: 'prune' },
		{ args: ['rename', './missing', '--json'], command: 'rename' },
		{ args: ['codegen', './missing', '--project-type', 'bogus', '--json'], command: 'codegen' },
	];

	for (const entry of cases) {
		const result = runCli(entry.args);
		t.is(result.status, 2, `${entry.args.join(' ')} stderr=${result.stderr} stdout=${result.stdout}`);
		const envelope = JSON.parse(result.stdout) as {
			schemaVersion: number;
			command: string;
			success: boolean;
			error?: { code: string };
		};
		t.is(envelope.schemaVersion, 1);
		t.is(envelope.command, entry.command);
		t.false(envelope.success);
		t.is(envelope.error?.code, 'invalid_arguments');
	}

	const textConflict = runCli(['publish', './missing', '--include-high-resolution', '0', '--no-high-resolution']);
	t.is(textConflict.status, 2);
	t.regex(textConflict.stderr, /cannot be used with option/i);
});

test('CLI supports prune, rename, codegen, and tx stdin with default expected-revision 0', async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-cli-v090-'));
	t.teardown(() => fs.rm(root, { recursive: true, force: true }));

	const png = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
		'base64',
	);
	const doc = new Document();
	doc.getRoot()
		.setProjectType(ProjectType.LayaBox)
		.setSettings({
			publish: {
				codeGeneration: {
					allowGenCode: true,
					codePath: 'generated',
					codeType: '',
					classNamePrefix: 'UI_',
					memberNamePrefix: 'm_',
					packageName: '',
					ignoreNoname: false,
					getMemberByName: false,
				},
			},
		});
	const pkg = doc.createPackage('Main').setId('pkg001').setGenCode(true);
	const usedImg = doc
		.createImageResource('used')
		.setId('img001')
		.setPath('/')
		.setFileName('used.png')
		.setSourceData(doc.createBuffer().setURI('/used.png').setData(new Uint8Array(png)));
	const unusedImg = doc
		.createImageResource('unused')
		.setId('img002')
		.setPath('/')
		.setFileName('unused.png')
		.setSourceData(doc.createBuffer().setURI('/unused.png').setData(new Uint8Array(png)));
	const comp = doc.createComponent('MainView').setId('cmp001').setPath('/').setSize(200, 100).setExported(true);
	comp.addChild(doc.createGImage('bg').setId('n1').setSrc('img001'));
	pkg.addResource(usedImg).addResource(unusedImg).addResource(comp);

	const fairyPath = path.join(root, 'Demo.fairy');
	await new NodeIO().writeProject(doc, fairyPath);

	// 1. prune --dry-run preserves unused asset, then prune removes it.
	const pruneDry = runCli(['prune', root, '--dry-run', '--json']);
	t.is(pruneDry.status, 0, pruneDry.stderr);
	t.like(JSON.parse(pruneDry.stdout), { success: true, command: 'prune', result: { dryRun: true, removedCount: 1 } });

	const pruneReal = runCli(['prune', root, '--json']);
	t.is(pruneReal.status, 0, pruneReal.stderr);
	t.like(JSON.parse(pruneReal.stdout), {
		success: true,
		command: 'prune',
		result: { dryRun: false, removedCount: 1 },
	});

	// 2. rename renames resource & persists.
	const renameRes = runCli(['rename', root, '--package', 'Main', '--resource', 'used', '--to', 'heroBg', '--json']);
	t.is(renameRes.status, 0, renameRes.stderr);
	t.like(JSON.parse(renameRes.stdout), {
		success: true,
		command: 'rename',
		result: { oldName: 'used', newName: 'heroBg' },
	});
	await t.notThrowsAsync(() => fs.access(path.join(root, 'assets', 'Main', 'heroBg.png')));
	await t.throwsAsync(() => fs.access(path.join(root, 'assets', 'Main', 'used.png')));
	await t.throwsAsync(() => fs.access(path.join(root, 'assets', 'Main', 'unused.png')));

	// 3. codegen generates TS files into configured relative codePath (without --output) and custom --output dir.
	const canonicalRoot = await fs.realpath(root);
	const expectedGeneratedDir = path.join(canonicalRoot, 'generated');
	const codegenDefault = runCli(['codegen', root, '--json']);
	t.is(codegenDefault.status, 0, codegenDefault.stderr);
	const codegenDefaultBody = JSON.parse(codegenDefault.stdout) as {
		success: boolean;
		result: { files: Array<{ path: string }> };
	};
	t.true(codegenDefaultBody.success);
	t.true(codegenDefaultBody.result.files.length >= 2);
	for (const file of codegenDefaultBody.result.files) {
		t.true(
			path.resolve(file.path).startsWith(expectedGeneratedDir + path.sep),
			`expected generated file under project root: ${file.path}`,
		);
	}

	const codeOut = path.join(root, 'code-out');
	const codegenRes = runCli(['codegen', root, '--output', codeOut, '--json']);
	t.is(codegenRes.status, 0, codegenRes.stderr);
	const codegenBody = JSON.parse(codegenRes.stdout) as {
		success: boolean;
		result: { files: Array<{ path: string }> };
	};
	t.true(codegenBody.success);
	t.true(codegenBody.result.files.length >= 2);

	// 4. tx apply with --ops - (stdin) and omitted --expected-revision (defaults to 0).
	const txOps = JSON.stringify([
		{
			kind: 'setDisplayNodeProps',
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
			props: { name: 'bgRenamed' },
		},
	]);
	const txRes = runCli(['tx', 'apply', root, '--ops', '-', '--json'], txOps);
	t.is(txRes.status, 0, txRes.stderr || txRes.stdout);
	t.true(JSON.parse(txRes.stdout).success);
});
