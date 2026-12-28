import test from 'ava';
import {
	createDefaultUamComponentProperties,
	createDefaultUamImageResourceProperties,
	materializeUamProject,
	normalizeUamProject,
	ProjectType,
	validateTransactionSupport,
	type FileSystem,
	type UamImageProperties,
	type UamProject,
} from '@openfairygui/core';
import { BinaryReader } from '@openfairygui/core/project-io';
import { compileComponentPreview } from '../src/index.js';
import { publishBrowser } from '../src/web.js';

function defaultImageProps(): UamImageProperties {
	return {
		color: '#ffffff',
		flip: 0,
		fillMethod: 0,
		fillOrigin: 0,
		fillClockwise: true,
		fillAmount: 1,
	};
}

function createMemoryReaderFs(files: Record<string, Uint8Array>): FileSystem {
	return {
		async readFile() {
			throw new Error('unused');
		},
		async readFileRaw(filePath: string) {
			const hit = files[filePath];
			if (!hit) throw new Error(`ENOENT: ${filePath}`);
			return hit;
		},
		async writeFile() {},
		async writeFileRaw() {},
		async mkdir() {},
		async readdir() {
			return [];
		},
		async exists(filePath: string) {
			return filePath in files;
		},
		join(...parts: string[]) {
			return parts.join('/');
		},
		dirname(p: string) {
			return p;
		},
	};
}

const PNG_1X1 = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);

class CanvasStub {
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
		return new Blob([PNG_1X1], { type: 'image/png' });
	}
}

function createCrossPackageImageProject(): UamProject {
	return normalizeUamProject({
		version: '3.0',
		projectId: 'proj-cross-img-fn',
		projectType: ProjectType.LayaBox,
		settings: {},
		branches: [],
		packages: [
			{
				id: 'pkgMain1',
				name: 'Main',
				compressPNG: false,
				jpegQuality: null,
				publish: null,
				branchNames: [],
				folders: [],
				resources: [
					{
						kind: 'component',
						id: 'cmp00001',
						name: 'View',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 120, height: 80 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							displayList: [
								{
									kind: 'image',
									id: 'n0',
									name: 'remotePic',
									position: { x: 4, y: 4 },
									size: { width: 32, height: 32 },
									locked: false,
									aspect: false,
									minSize: { width: 0, height: 0 },
									maxSize: { width: 0, height: 0 },
									scale: { x: 1, y: 1 },
									skew: { x: 0, y: 0 },
									visible: true,
									touchable: true,
									grayed: false,
									alpha: 1,
									rotation: 0,
									tooltips: '',
									blendMode: 'normal',
									filter: '',
									filterData: '',
									customData: '',
									group: '',
									relations: [],
									gears: [],
									...defaultImageProps(),
									resource: { packageId: 'pkgShrd1', resourceId: 'img00001' },
								},
							],
							controllers: [],
							transitions: [],
						},
					},
				],
			},
			{
				id: 'pkgShrd1',
				name: 'Shared',
				compressPNG: false,
				jpegQuality: null,
				publish: null,
				branchNames: [],
				folders: [],
				resources: [
					{
						kind: 'image',
						id: 'img00001',
						name: 'icon.png',
						fileName: 'icon.png',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						dimensions: { width: 1, height: 1 },
						image: createDefaultUamImageResourceProperties(),
						sourceBytes: PNG_1X1,
					},
				],
			},
		],
	});
}

test('cross-package UamImageNode works end-to-end across validateTransactionSupport, compileComponentPreview, and publishBrowser', async (t) => {
	const project = createCrossPackageImageProject();
	t.deepEqual(validateTransactionSupport(project), []);

	// 1. compileComponentPreview resolves cross-package image dependency
	const preview = await compileComponentPreview(project, {
		selector: { packageId: 'pkgMain1', componentResourceId: 'cmp00001' },
	});
	t.true(preview.packages.some((pkg) => pkg.packageId === 'pkgMain1'));
	t.true(preview.packages.some((pkg) => pkg.packageId === 'pkgShrd1'));
	const mainPreviewPkg = preview.packages.find((pkg) => pkg.packageId === 'pkgMain1')!;
	t.deepEqual(mainPreviewPkg.dependencyPackageIds, ['pkgShrd1']);
	const previewReader = new BinaryReader(createMemoryReaderFs({ 'Main.fui': mainPreviewPkg.fuiBytes }));
	const decodedPreviewDoc = await previewReader.read('Main.fui');
	const decodedPreviewPkg = decodedPreviewDoc.getRoot().listPackages()[0]!;
	t.true(decodedPreviewPkg.listDependencies().some((dep) => dep.getId() === 'pkgShrd1'));

	// 2. publishBrowser publishes both packages with cross-package dependency & atlas
	const globals = globalThis as Record<string, unknown>;
	const prevCanvas = globals.OffscreenCanvas;
	const prevBitmap = globals.createImageBitmap;
	globals.OffscreenCanvas = CanvasStub;
	globals.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
	try {
		const doc = materializeUamProject(project);
		const outFiles = new Map<string, Uint8Array>();
		const sourceFs: FileSystem = {
			async readFile() {
				throw new Error('unused');
			},
			async readFileRaw(filePath: string) {
				if (filePath.endsWith('icon.png')) return PNG_1X1.slice();
				throw new Error(`ENOENT: ${filePath}`);
			},
			async writeFile() {},
			async writeFileRaw() {},
			async mkdir() {},
			async readdir() {
				return [];
			},
			async exists() {
				return true;
			},
			join(...parts: string[]) {
				return parts.filter(Boolean).join('/');
			},
			dirname(p: string) {
				return p;
			},
		};
		const outputFs = {
			async writeFileRaw(filePath: string, data: Uint8Array) {
				outFiles.set(filePath, data.slice());
			},
			async mkdir() {},
			join(...parts: string[]) {
				return parts.filter(Boolean).join('/');
			},
		};
		const published = await publishBrowser({
			document: doc,
			sourceFileSystem: sourceFs,
			outputFileSystem: outputFs,
			projectType: 'layabox',
			output: 'out',
		});
		t.true(published.success, published.diagnostics.map((d) => d.message).join('\n'));
		t.true(outFiles.has('out/Main.fui'));
		t.true(outFiles.has('out/Shared.fui'));
		t.true(outFiles.has('out/Shared_atlas0.png'));
		const binReader = new BinaryReader(createMemoryReaderFs({ 'Main.fui': outFiles.get('out/Main.fui')! }));
		const mainBinDoc = await binReader.read('Main.fui');
		t.true(
			mainBinDoc
				.getRoot()
				.listPackages()[0]!
				.listDependencies()
				.some((dep) => dep.getId() === 'pkgShrd1'),
		);
	} finally {
		if (prevCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = prevCanvas;
		if (prevBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = prevBitmap;
	}
});
