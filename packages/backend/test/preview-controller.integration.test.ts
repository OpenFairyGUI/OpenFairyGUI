import test from 'ava';
import type { FileSystem, UamProject } from '@openfairygui/core';
import { BinaryReader } from '@openfairygui/core/project-io';
import { BackendRuntime, createBackendHostController } from '../src/index.js';
import { createSupportedProject } from '../../core/test/uam-transaction-fixtures.js';

const PNG_1X1_A = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);

const PNG_1X1_B = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
		'base64',
	),
);

function createMemoryFs(files: Record<string, Uint8Array>): FileSystem {
	return {
		async readFile() {
			throw new Error('unused');
		},
		async readFileRaw(p: string) {
			const data = files[p];
			if (!data) throw new Error(`ENOENT: ${p}`);
			return data;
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
		async exists(p: string) {
			return p in files;
		},
		join(...parts: string[]) {
			return parts.join('/');
		},
		dirname(p: string) {
			return p;
		},
	};
}

test('createBackendHostController.compileComponentPreview compiles dirty unsaved edits into zero-drift .fui', async (t) => {
	const project: UamProject = createSupportedProject();
	const img = project.packages[0]!.resources.find((r) => r.kind === 'image');
	if (img && img.kind === 'image') {
		img.sourceBytes = PNG_1X1_A;
		img.dimensions = { width: 1, height: 1 };
	}

	const runtime = new BackendRuntime();
	const host = createBackendHostController(runtime);
	const opened = runtime.openProjectSession({ project });
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;

	// Mutate text AND replace image bytes without saving
	const applied = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
				props: { text: 'Live Unsaved Preview' },
			},
			{
				kind: 'replaceResourceBytes',
				selector: { packageId: 'pkg001', resourceId: 'img001' },
				sourceBytes: PNG_1X1_B,
			},
		],
	});
	t.true(applied.ok);
	if (!applied.ok) return;
	t.is(applied.data.revision, 1);
	t.true(applied.data.dirty);

	// Stale revision check
	const stale = await host.compileComponentPreview({
		sessionId,
		expectedRevision: 0,
		selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
	});
	t.false(stale.ok);
	if (!stale.ok) t.is(stale.error.code, 'stale_write');

	// Current revision preview reflects live unsaved text AND replaced PNG bytes
	const preview = await host.compileComponentPreview({
		sessionId,
		expectedRevision: 1,
		selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
	});
	t.true(preview.ok);
	if (!preview.ok) return;
	t.is(preview.data.revision, 1);
	t.true(preview.data.dirty);
	t.is(preview.data.packages.length, 1);
	const pkgOut = preview.data.packages[0]!;
	t.deepEqual(pkgOut.resources.get('Main_atlas_img001.png'), PNG_1X1_B);

	const decoded = await new BinaryReader(createMemoryFs({ 'Main.fui': pkgOut.fuiBytes })).read('Main.fui');
	const comp = decoded.getRoot().listPackages()[0]!.getComponent('MainView')!;
	const textChild = comp.listChildren().find((c) => c.getId() === 'n1') as { getText(): string } | undefined;
	t.is(textChild?.getText(), 'Live Unsaved Preview');

	await host.dispose();
});
