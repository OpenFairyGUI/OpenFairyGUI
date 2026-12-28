import test from 'ava';
import { getFixtureProjectPath } from '@openfairygui/test-utils';
import { ProjectReader, liftDocumentToUamProject, type FileSystem } from '../src/index.js';
import { NodeIO } from '../src/node.js';

function createNodeFs(): FileSystem {
	return (new NodeIO() as unknown as { createFileSystem(): FileSystem }).createFileSystem();
}

const LAYABOX_PROJECT_PATH = getFixtureProjectPath('FairyGUI-layabox', 'demo/UIProject/FairyGUI-layabox-demo.fairy');

function wrapFileSystem(
	base: FileSystem,
	hooks: {
		onReadFileRaw?: (filePath: string) => void | Promise<void>;
	} = {},
): FileSystem {
	return {
		readFile: (filePath) => base.readFile(filePath),
		async readFileRaw(filePath) {
			await hooks.onReadFileRaw?.(filePath);
			return base.readFileRaw(filePath);
		},
		writeFile: (filePath, content) => base.writeFile(filePath, content),
		writeFileRaw: (filePath, data) => base.writeFileRaw(filePath, data),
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
