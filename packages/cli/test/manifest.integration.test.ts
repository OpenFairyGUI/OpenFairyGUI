import test from 'ava';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { materializeUamProject, parseProjectManifest } from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { ProjectManifestError, generateProjectManifestNode } from '@openfairygui/functions/node';
import { createSupportedProject } from '../../core/test/uam-transaction-fixtures.js';

const VALID_PNG_1X1 = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);

async function createTempProject(t: import('ava').ExecutionContext, validImage = true): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-manifest-'));
	t.teardown(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});
	const project = createSupportedProject();
	if (validImage) {
		const img = project.packages[0]!.resources.find((r) => r.kind === 'image');
		if (img && img.kind === 'image') {
			img.sourceBytes = VALID_PNG_1X1;
			img.dimensions = { width: 1, height: 1 };
		}
	}
	const fairyPath = path.join(dir, 'Sample.fairy');
	await new NodeIO().writeProject(materializeUamProject(project), fairyPath);
	// Add unrelated files that MUST be ignored by semantic scoping
	await fs.mkdir(path.join(dir, '.git'), { recursive: true });
	await fs.writeFile(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
	await fs.writeFile(path.join(dir, 'README.tmp'), 'unrelated root file');
	return dir;
}

test('generateProjectManifestNode scopes semantically, hashes deterministically, and writes atomically', async (t) => {
	const dir = await createTempProject(t);
	const result = await generateProjectManifestNode(dir, { omitGenerator: true });
	t.true(result.written);
	t.is(result.validation.status, 'valid');
	t.is(result.fairyPath, 'Sample.fairy');
	t.is(result.manifest.generator, undefined);
	t.false(result.manifest.files.some((e) => (typeof e === 'string' ? e : e.path).includes('.git')));
	t.false(result.manifest.files.some((e) => (typeof e === 'string' ? e : e.path).includes('README.tmp')));
	t.false(result.manifest.files.some((e) => (typeof e === 'string' ? e : e.path) === 'manifest.json'));
	t.true(result.manifest.files.every((e) => typeof e !== 'string' && typeof e.sha256 === 'string'));

	const diskRaw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
	const parsed = parseProjectManifest(diskRaw);
	t.deepEqual(parsed, result.manifest);

	// Re-running omits manifest.json itself and produces byte-identical output
	const rerun = await generateProjectManifestNode(dir, { omitGenerator: true });
	const diskRaw2 = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
	t.is(diskRaw2, diskRaw);
	t.is(rerun.fileCount, result.fileCount);
});

test('generateProjectManifestNode rejects symlinks inside the project tree', async (t) => {
	const dir = await createTempProject(t);
	const linkPath = path.join(dir, 'assets', 'Main', 'linked.txt');
	const targetPath = path.join(dir, 'Sample.fairy');
	try {
		await fs.symlink(targetPath, linkPath);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException | null)?.code;
		if (code === 'EPERM' || code === 'EACCES') {
			t.pass('Symlink creation requires elevated privilege on this Windows environment; skipping symlink check.');
			return;
		}
		throw error;
	}
	const err = await t.throwsAsync(() => generateProjectManifestNode(dir), { instanceOf: ProjectManifestError });
	t.is(err?.code, 'manifest_symlink_rejected');
});

test('CLI ofgui manifest supports --json, --dry-run, --output -, and exit code 2 for invalid flag combos', async (t) => {
	const dir = await createTempProject(t);
	const entry = path.resolve('packages/cli/src/cli.ts');

	// --output - combined with --json => exit 2, snake_case invalid_arguments
	const badCombo = spawnSync(
		process.execPath,
		['--import', 'tsx/esm', entry, 'manifest', dir, '--output', '-', '--json'],
		{ encoding: 'utf8', timeout: 30_000 },
	);
	t.is(badCombo.status, 2);
	t.like(JSON.parse(badCombo.stdout), {
		schemaVersion: 1,
		command: 'manifest',
		success: false,
		error: { code: 'invalid_arguments' },
	});

	// --json write returns summary WITHOUT full manifest
	const runJson = spawnSync(process.execPath, ['--import', 'tsx/esm', entry, 'manifest', dir, '--json'], {
		encoding: 'utf8',
		timeout: 30_000,
	});
	t.is(runJson.status, 0, runJson.stderr);
	const body = JSON.parse(runJson.stdout) as {
		success: boolean;
		result: { written: boolean; fileCount: number; manifest?: unknown };
	};
	t.true(body.success);
	t.true(body.result.written);
	t.true(body.result.fileCount >= 3);
	t.is(body.result.manifest, undefined);

	// --dry-run --json includes manifest and does not touch custom output path
	const dryOut = path.join(dir, 'should-not-exist.json');
	const runDry = spawnSync(
		process.execPath,
		['--import', 'tsx/esm', entry, 'manifest', dir, '--output', dryOut, '--dry-run', '--json'],
		{ encoding: 'utf8', timeout: 30_000 },
	);
	t.is(runDry.status, 0, runDry.stderr);
	const dryBody = JSON.parse(runDry.stdout) as {
		success: boolean;
		result: { written: boolean; manifest?: { schemaVersion: number } };
	};
	t.false(dryBody.result.written);
	t.is(dryBody.result.manifest?.schemaVersion, 1);
	await t.throwsAsync(() => fs.access(dryOut));

	// --output - writes raw manifest JSON directly to stdout
	const runRaw = spawnSync(process.execPath, ['--import', 'tsx/esm', entry, 'manifest', dir, '--output', '-'], {
		encoding: 'utf8',
		timeout: 30_000,
	});
	t.is(runRaw.status, 0, runRaw.stderr);
	const rawManifest = parseProjectManifest(runRaw.stdout);
	t.is(rawManifest.fairyPath, 'Sample.fairy');

	// Invalid project (corrupt image) refuses write and exits 1 with validation_failed
	const invalidDir = await createTempProject(t, false);
	const runInvalid = spawnSync(process.execPath, ['--import', 'tsx/esm', entry, 'manifest', invalidDir, '--json'], {
		encoding: 'utf8',
		timeout: 30_000,
	});
	t.is(runInvalid.status, 1, runInvalid.stderr);
	const invalidBody = JSON.parse(runInvalid.stdout) as {
		success: boolean;
		error: { code: string };
		result: { written: boolean; validation: { status: string } };
	};
	t.false(invalidBody.success);
	t.is(invalidBody.error.code, 'validation_failed');
	t.false(invalidBody.result.written);
	t.is(invalidBody.result.validation.status, 'invalid');
	await t.throwsAsync(() => fs.access(path.join(invalidDir, 'manifest.json')));
});
