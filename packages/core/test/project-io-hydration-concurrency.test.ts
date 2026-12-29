import test from 'ava';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { getFixtureProjectPath } from '@openfairygui/test-utils';
import { ProjectReader, ProjectWriter, liftDocumentToUamProject, type FileSystem } from '../src/index.js';
import { NodeIO } from '../src/node.js';

function createNodeFs(): FileSystem {
	return (new NodeIO() as unknown as { createFileSystem(): FileSystem }).createFileSystem();
}

const LAYABOX_PROJECT_PATH = getFixtureProjectPath('FairyGUI-layabox', 'demo/UIProject/FairyGUI-layabox-demo.fairy');
const BRANCH_PROJECT_PATH = getFixtureProjectPath('FairyGUI-Experiments');

function wrapFileSystem(
	base: FileSystem,
	hooks: {
		onReadFileRaw?: (filePath: string) => void | Promise<void>;
		onReadFile?: (filePath: string) => void | Promise<void>;
		delayMs?: (filePath: string, op: string) => number;
	} = {},
): FileSystem {
	const maybeDelay = async (filePath: string, op: string): Promise<void> => {
		const ms = hooks.delayMs?.(filePath, op) ?? 0;
		if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
	};
	return {
		async readFile(filePath) {
			await hooks.onReadFile?.(filePath);
			await maybeDelay(filePath, 'readFile');
			return base.readFile(filePath);
		},
		async readFileRaw(filePath) {
			await hooks.onReadFileRaw?.(filePath);
			await maybeDelay(filePath, 'readFileRaw');
			return base.readFileRaw(filePath);
		},
		async writeFile(filePath, content) {
			await maybeDelay(filePath, 'writeFile');
			return base.writeFile(filePath, content);
		},
		async writeFileRaw(filePath, data) {
			await maybeDelay(filePath, 'writeFileRaw');
			return base.writeFileRaw(filePath, data);
		},
		mkdir: (dirPath) => base.mkdir(dirPath),
		readdir: (dirPath) => base.readdir(dirPath),
		exists: (filePath) => base.exists(filePath),
		stat: base.stat ? (filePath) => base.stat!(filePath) : undefined,
		unlink: base.unlink ? (filePath) => base.unlink!(filePath) : undefined,
		rmdir: base.rmdir ? (dirPath) => base.rmdir!(dirPath) : undefined,
		resolvePath: base.resolvePath ? (filePath) => base.resolvePath!(filePath) : undefined,
		join: (...parts) => base.join(...parts),
		dirname: (filePath) => base.dirname(filePath),
	};
}

test('ProjectReader skips image dimension probing when hydrateImageSizes is false and lifts cleanly to UAM (#231)', async (t) => {
	const rawReads: string[] = [];
	const trackedFs = wrapFileSystem(createNodeFs(), {
		onReadFileRaw(filePath) {
			rawReads.push(filePath);
		},
	});
	const reader = new ProjectReader(trackedFs);
	const doc = await reader.read(LAYABOX_PROJECT_PATH, {
		hydrateResourceBytes: false,
		hydrateImageSizes: false,
	});
	t.deepEqual(rawReads, [], 'read() with hydrateImageSizes:false performs zero readFileRaw calls');
	const uam = liftDocumentToUamProject(doc);
	t.true(uam.packages.length > 0);

	const detailed = await reader.readDetailed(LAYABOX_PROJECT_PATH, {
		hydrateResourceBytes: false,
		hydrateImageSizes: false,
	});
	t.true(detailed.complete);
	t.truthy(detailed.document);
	t.deepEqual(rawReads, [], 'readDetailed() with hydrateImageSizes:false performs zero readFileRaw calls');

	// Verify default behavior still probes image sizes
	const defaultRawReads: string[] = [];
	const defaultDoc = await new ProjectReader(
		wrapFileSystem(createNodeFs(), {
			onReadFileRaw(filePath) {
				defaultRawReads.push(filePath);
			},
		}),
	).read(LAYABOX_PROJECT_PATH, { hydrateResourceBytes: false });
	t.true(defaultRawReads.length > 0, 'default read probes missing image sizes');
	const bagImage = defaultDoc.getRoot().getPackage('Bag')?.listImageResources()[0];
	t.truthy(bagImage);
	t.true((bagImage!.getWidth() ?? 0) > 0 && (bagImage!.getHeight() ?? 0) > 0);
});

test('ProjectReader reads each image only once when hydrateResourceBytes is true (#231)', async (t) => {
	const counts = new Map<string, number>();
	const trackedFs = wrapFileSystem(createNodeFs(), {
		onReadFileRaw(filePath) {
			counts.set(filePath, (counts.get(filePath) ?? 0) + 1);
		},
	});
	const doc = await new ProjectReader(trackedFs).read(LAYABOX_PROJECT_PATH, {
		hydrateResourceBytes: true,
		hydratePackages: ['Bag'],
		hydrateImageSizes: false,
	});
	t.true(counts.size > 0);
	for (const [filePath, count] of counts.entries()) {
		t.is(count, 1, `expected single readFileRaw for ${filePath}, got ${count}`);
	}
	const bag = doc.getRoot().getPackage('Bag')!;
	const bagImage = bag.listImageResources()[0]!;
	t.truthy(bagImage.getSourceData()?.getData());
	t.true(bagImage.getWidth() > 0 && bagImage.getHeight() > 0);
});

test('ProjectReader hydratePackages filters binary hydration by name or ID including branches (#234)', async (t) => {
	const rawReadsByName: string[] = [];
	const docByName = await new ProjectReader(
		wrapFileSystem(createNodeFs(), {
			onReadFileRaw(filePath) {
				rawReadsByName.push(filePath.replace(/\\/g, '/'));
			},
		}),
	).read(LAYABOX_PROJECT_PATH, {
		hydrateResourceBytes: true,
		hydrateImageSizes: false,
		hydratePackages: ['Bag'],
	});
	t.true(rawReadsByName.length > 0);
	t.true(
		rawReadsByName.every((p) => p.includes('/assets/Bag/')),
		'only Bag resources read via readFileRaw',
	);
	const bag = docByName.getRoot().getPackage('Bag')!;
	const basics = docByName.getRoot().getPackage('Basics')!;
	t.true(bag.listImageResources().every((img) => img.getSourceData()?.getData() instanceof Uint8Array));
	t.true(basics.listImageResources().every((img) => img.getSourceData() === null));
	t.true(basics.listComponents().length > 0, 'unrelated package components still parsed for cross-package refs');

	// Filter by package ID
	const rawReadsById: string[] = [];
	const docById = await new ProjectReader(
		wrapFileSystem(createNodeFs(), {
			onReadFileRaw(filePath) {
				rawReadsById.push(filePath.replace(/\\/g, '/'));
			},
		}),
	).read(LAYABOX_PROJECT_PATH, {
		hydrateResourceBytes: true,
		hydrateImageSizes: false,
		hydratePackages: [bag.getId()],
	});
	t.deepEqual(rawReadsById, rawReadsByName);
	t.truthy(docById.getRoot().getPackage('Bag')!.listImageResources()[0]!.getSourceData()?.getData());

	// Branch package hydration follows the same package filter
	const branchReads: string[] = [];
	const branchDoc = await new ProjectReader(
		wrapFileSystem(createNodeFs(), {
			onReadFileRaw(filePath) {
				branchReads.push(filePath.replace(/\\/g, '/'));
			},
		}),
	).read(BRANCH_PROJECT_PATH, {
		hydrateResourceBytes: true,
		hydrateImageSizes: false,
		hydratePackages: ['Branch'],
	});
	t.true(branchReads.some((p) => p.includes('/assets_dev/Branch/')));
	t.true(branchReads.every((p) => p.includes('/Branch/')));
	t.true(branchDoc.getRoot().listPackages().length > 0);
});

test('ProjectReader concurrency > 1 produces identical UAM graph and diagnostic order as concurrency: 1 (#234)', async (t) => {
	const serial = await new ProjectReader(createNodeFs()).readDetailed(LAYABOX_PROJECT_PATH, {
		hydrateResourceBytes: true,
		concurrency: 1,
	});
	// Inject deterministic reverse-jitter async delays so tasks resolve out of order.
	let seq = 0;
	const jitteredFs = wrapFileSystem(createNodeFs(), {
		delayMs() {
			seq += 1;
			return (7 - (seq % 7)) * 2;
		},
	});
	const concurrent = await new ProjectReader(jitteredFs).readDetailed(LAYABOX_PROJECT_PATH, {
		hydrateResourceBytes: true,
		concurrency: 8,
	});
	t.is(concurrent.complete, serial.complete);
	t.deepEqual(concurrent.diagnostics, serial.diagnostics);
	t.deepEqual(liftDocumentToUamProject(concurrent.document!), liftDocumentToUamProject(serial.document!));
});

test('ProjectReader concurrency > 1 respects AbortSignal and shouldAbortOnError fail-fast (#234)', async (t) => {
	const controller = new AbortController();
	let readCount = 0;
	const abortingFs = wrapFileSystem(createNodeFs(), {
		onReadFile() {
			readCount += 1;
			if (readCount === 4) controller.abort(new Error('cancelled-mid-read'));
		},
		delayMs() {
			return 3;
		},
	});
	await t.throwsAsync(
		new ProjectReader(abortingFs).readDetailed(LAYABOX_PROJECT_PATH, {
			hydrateResourceBytes: true,
			concurrency: 6,
			signal: controller.signal,
		}),
		{ message: /cancelled-mid-read/ },
	);

	class PolicyError extends Error {}
	let rawCount = 0;
	const policyFs = wrapFileSystem(createNodeFs(), {
		onReadFileRaw() {
			rawCount += 1;
			if (rawCount === 3) throw new PolicyError('budget-exceeded');
		},
		delayMs() {
			return 2;
		},
	});
	await t.throwsAsync(
		new ProjectReader(policyFs).readDetailed(LAYABOX_PROJECT_PATH, {
			hydrateResourceBytes: true,
			concurrency: 6,
			shouldAbortOnError: (error) => error instanceof PolicyError,
		}),
		{ instanceOf: PolicyError, message: 'budget-exceeded' },
	);
});

test('ProjectWriter concurrency > 1 produces byte-for-byte identical output to concurrency: 1 (#234)', async (t) => {
	const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-writer-conc-'));
	t.teardown(() => fs.rm(tempDir, { recursive: true, force: true }));

	const doc = await new ProjectReader(createNodeFs()).read(LAYABOX_PROJECT_PATH, {
		hydrateResourceBytes: true,
		hydratePackages: ['Bag'],
		hydrateImageSizes: false,
	});
	const serialDir = path.join(tempDir, 'serial');
	const concurrentDir = path.join(tempDir, 'concurrent');
	await fs.mkdir(serialDir, { recursive: true });
	await fs.mkdir(concurrentDir, { recursive: true });

	await new ProjectWriter(createNodeFs()).write(doc, path.join(serialDir, 'Demo.fairy'), { concurrency: 1 });
	let writeSeq = 0;
	await new ProjectWriter(
		wrapFileSystem(createNodeFs(), {
			delayMs() {
				writeSeq += 1;
				return (5 - (writeSeq % 5)) * 2;
			},
		}),
	).write(doc, path.join(concurrentDir, 'Demo.fairy'), { concurrency: 8 });

	const collectFiles = async (root: string): Promise<Map<string, Buffer>> => {
		const out = new Map<string, Buffer>();
		const walk = async (dir: string): Promise<void> => {
			for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) =>
				a.name.localeCompare(b.name),
			)) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) {
					await walk(full);
				} else {
					out.set(path.relative(root, full).replace(/\\/g, '/'), await fs.readFile(full));
				}
			}
		};
		await walk(root);
		return out;
	};

	const serialFiles = await collectFiles(serialDir);
	const concurrentFiles = await collectFiles(concurrentDir);
	t.deepEqual([...concurrentFiles.keys()], [...serialFiles.keys()]);
	for (const [rel, buf] of serialFiles) {
		t.true(buf.equals(concurrentFiles.get(rel)!), `file mismatch: ${rel}`);
	}
});
