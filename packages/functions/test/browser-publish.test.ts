import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'ava';
import {
	applyUamTransaction,
	Document,
	liftDocumentToUamProject,
	materializeUamProject,
	probeRasterImage,
	ProjectType,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { BinaryReader } from '@openfairygui/core/project-io';
import { getFixtureProjectPath } from '@openfairygui/test-utils';
import type { RootProjectSettings } from '../src/index.js';
import { BROWSER_PUBLISH_PROJECT_TYPES, publishBrowser } from '../src/web.js';
import { createTestJta, TEST_JPEG as JPEG, TEST_PNG as PNG } from './test-jta.js';

class MemoryFileSystem {
	readonly files = new Map<string, Uint8Array>();
	readonly readCalls = new Map<string, number>();
	mkdirCalls = 0;

	async readFileRaw(path: string): Promise<Uint8Array> {
		this.readCalls.set(path, (this.readCalls.get(path) ?? 0) + 1);
		const data = this.files.get(path);
		if (!data) throw new Error(`File not found: ${path}`);
		return data.slice();
	}

	async writeFileRaw(path: string, data: Uint8Array): Promise<void> {
		this.files.set(path, data.slice());
	}

	async mkdir(): Promise<void> {
		this.mkdirCalls += 1;
	}

	join(...paths: string[]): string {
		return paths.filter(Boolean).join('/').replace(/\/+/g, '/');
	}
}

class FailingOutputFileSystem extends MemoryFileSystem {
	constructor(private readonly failingPath: string) {
		super();
	}

	override async writeFileRaw(path: string, data: Uint8Array): Promise<void> {
		if (path === this.failingPath) throw new Error(`Write failed: ${path}`);
		await super.writeFileRaw(path, data);
	}
}

function addMovieClipPackage(
	document: Document,
	source: MemoryFileSystem,
	packageName: string,
	packageId: string,
	jta: Uint8Array,
	resourceId = `${packageId}mc`,
): ReturnType<Document['createMovieClipResource']> {
	const pkg = document.createPackage(packageName);
	pkg.setId(packageId);
	const movieClip = document.createMovieClipResource('spinner');
	movieClip.setId(resourceId).setPath('/clips/').setFileName('spinner.jta').setExported(true);
	pkg.addResource(movieClip);
	source.files.set(`assets/${packageName}/clips/spinner.jta`, jta);
	return movieClip;
}

function addSvgPackage(document: Document, source: MemoryFileSystem, svg: string): void {
	const pkg = document.createPackage('SvgPackage');
	pkg.setId('svgpkg01');
	const image = document.createImageResource('icon.svg');
	image.setId('svgimage').setPath('/images/').setFileName('icon.svg').setWidth(2).setHeight(2).setExported(true);
	pkg.addResource(image);
	source.files.set('assets/SvgPackage/images/icon.svg', new TextEncoder().encode(svg));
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

class BrowserImageStub {
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;
	readonly naturalWidth = 2;
	readonly naturalHeight = 2;
	readonly width = 2;
	readonly height = 2;

	set src(_value: string) {
		queueMicrotask(() => this.onload?.());
	}
}

class FailingBrowserImageStub extends BrowserImageStub {
	override set src(_value: string) {
		queueMicrotask(() => this.onerror?.());
	}
}

test.serial('publishBrowser falls back to HTMLImageElement for validated SVG and revokes Blob URLs', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	const previousImage = globals.Image;
	const previousCreateObjectUrl = globalThis.URL.createObjectURL;
	const previousRevokeObjectUrl = globalThis.URL.revokeObjectURL;
	let createdUrls = 0;
	let revokedUrls = 0;
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async (blob: Blob) => {
		if (blob.type === 'image/svg+xml') throw new Error('SVG ImageBitmap decode rejected');
		return { width: 2, height: 2, close() {} };
	};
	globals.Image = BrowserImageStub;
	globalThis.URL.createObjectURL = () => `blob:svg-${++createdUrls}`;
	globalThis.URL.revokeObjectURL = () => {
		revokedUrls += 1;
	};

	try {
		const source = new MemoryFileSystem();
		const output = new MemoryFileSystem();
		const document = new Document();
		addSvgPackage(
			document,
			source,
			'<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2" viewBox="0 0 2 2"><rect width="2" height="2" fill="#fff"/></svg>',
		);

		const result = await publishBrowser({
			document,
			sourceFileSystem: source,
			outputFileSystem: output,
			projectType: 'layabox',
			output: '.fairygui-runtime',
		});

		t.true(result.success, result.diagnostics.map((entry) => entry.message).join('\n'));
		t.true(output.files.has('.fairygui-runtime/SvgPackage_atlas0.png'));
		t.true(createdUrls > 0);
		t.is(revokedUrls, createdUrls);

		globals.Image = FailingBrowserImageStub;
		const failedOutput = new MemoryFileSystem();
		const failedResult = await publishBrowser({
			document,
			sourceFileSystem: source,
			outputFileSystem: failedOutput,
			projectType: 'layabox',
			output: '.fairygui-runtime',
		});
		t.false(failedResult.success);
		t.true(failedResult.diagnostics.some((entry) => entry.message.includes('DOM image decoding failed for SVG')));
		t.is(failedOutput.files.size, 0);
		t.is(revokedUrls, createdUrls);
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
		if (previousImage === undefined) delete globals.Image;
		else globals.Image = previousImage;
		globalThis.URL.createObjectURL = previousCreateObjectUrl;
		globalThis.URL.revokeObjectURL = previousRevokeObjectUrl;
	}
});

test.serial('publishBrowser rejects unsafe SVG before decode and leaves output untouched', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	let decoderCalls = 0;
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async () => {
		decoderCalls += 1;
		return { width: 2, height: 2, close() {} };
	};

	try {
		for (const svg of [
			'<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2" onload="alert(1)"><rect width="2" height="2"/></svg>',
			'<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><script>alert(1)</script></svg>',
			'<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><use href="https://example.com/icon.svg#shape"/></svg>',
			'<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/2000/svg" width="2" height="2"><x:script>alert(1)</x:script></svg>',
			'<svg xmlns="http://www.w3.org/2000/svg" width="20000" height="2"><rect width="2" height="2"/></svg>',
		]) {
			const source = new MemoryFileSystem();
			const output = new MemoryFileSystem();
			const document = new Document();
			addSvgPackage(document, source, svg);

			const result = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: output,
				projectType: 'layabox',
				output: '.fairygui-runtime',
			});

			t.false(result.success);
			t.true(result.diagnostics.some((entry) => entry.message.includes('unsafe SVG input')));
			t.is(output.files.size, 0);
		}
		t.is(decoderCalls, 0);
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
	}
});

test.serial('publishBrowser reports unavailable SVG decoders with zero output', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	const previousImage = globals.Image;
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async () => {
		throw new Error('SVG ImageBitmap decode rejected');
	};
	delete globals.Image;

	try {
		const source = new MemoryFileSystem();
		const output = new MemoryFileSystem();
		const document = new Document();
		addSvgPackage(
			document,
			source,
			'<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2"/></svg>',
		);

		const result = await publishBrowser({
			document,
			sourceFileSystem: source,
			outputFileSystem: output,
			projectType: 'layabox',
			output: '.fairygui-runtime',
		});

		t.false(result.success);
		t.true(result.diagnostics.some((entry) => entry.message.includes('DOM image decoding is unavailable')));
		t.is(output.files.size, 0);
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
		if (previousImage === undefined) delete globals.Image;
		else globals.Image = previousImage;
	}
});

test.serial('publishBrowser writes Layabox .fui and atlas PNG through browser file systems', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });

	try {
		const source = new MemoryFileSystem();
		const output = new MemoryFileSystem();
		source.files.set('assets/Demo/images/icon.png', PNG);

		const document = new Document();
		document.getRoot().setProjectType(ProjectType.Pixi);
		const pkg = document.createPackage('Demo');
		pkg.setId('demo0001');
		const image = document.createImageResource('icon.png');
		image.setId('img0001').setPath('/images/').setFileName('icon.png').setWidth(2).setHeight(2).setExported(true);
		pkg.addResource(image);

		const result = await publishBrowser({
			document,
			sourceFileSystem: source,
			outputFileSystem: output,
			projectType: 'layabox',
			output: '.fairygui-runtime',
		});

		t.true(result.success, result.diagnostics.map((entry) => entry.message).join('\n'));
		t.deepEqual(result.files.map((file) => file.path).sort(), [
			'.fairygui-runtime/Demo.fui',
			'.fairygui-runtime/Demo_atlas0.png',
		]);
		t.true(output.files.has('.fairygui-runtime/Demo.fui'));
		t.true(output.files.has('.fairygui-runtime/Demo_atlas0.png'));
		t.deepEqual(
			[...output.files.get('.fairygui-runtime/Demo_atlas0.png')!.subarray(0, 8)],
			[...PNG.subarray(0, 8)],
		);
		t.is(
			document.getRoot().getProjectType(),
			ProjectType.Pixi,
			'publish target does not change the loaded project type',
		);
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
	}
});

test.serial('publishBrowser resolves supported settings and rejects unsafe browser output', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

	try {
		const document = new Document();
		document.getRoot().setSettings({
			publish: {
				fileExtension: 'bin',
				codeGeneration: { allowGenCode: true },
			},
		} as RootProjectSettings);
		const included = document.createPackage('Included');
		included.setId('include1').setPublishPath('../desktop').setPublishBranchPath('C:\\desktop');
		const component = document.createComponent('Main');
		component.setId('main0001').setExported(true);
		included.addResource(component);
		const ignored = document.createPackage('CodegenOnly');
		ignored.setId('codegen1').setGenCode(true);

		const extensionOutput = new MemoryFileSystem();
		const extensionResult = await publishBrowser({
			document,
			sourceFileSystem: new MemoryFileSystem(),
			outputFileSystem: extensionOutput,
			projectType: 'layabox',
			output: '.fairygui-runtime',
			packages: ['Included'],
		});

		t.true(extensionResult.success, extensionResult.diagnostics.map((entry) => entry.message).join('\n'));
		t.deepEqual(
			extensionResult.files.map((file) => file.path),
			['.fairygui-runtime/Included.bin'],
		);
		t.true(extensionOutput.files.has('.fairygui-runtime/Included.bin'));
		t.false(extensionOutput.files.has('.fairygui-runtime/CodegenOnly.bin'));

		delete globals.OffscreenCanvas;
		delete globals.createImageBitmap;
		const codegenDocument = new Document();
		codegenDocument.getRoot().setSettings({
			publish: { codeGeneration: { allowGenCode: true } },
		} as RootProjectSettings);
		const codegenPackage = codegenDocument.createPackage('Demo');
		codegenPackage.setId('demo0001').setGenCode(true);
		const codegenOutput = new MemoryFileSystem();

		const codegenResult = await publishBrowser({
			document: codegenDocument,
			sourceFileSystem: new MemoryFileSystem(),
			outputFileSystem: codegenOutput,
			projectType: 'layabox',
			output: '.fairygui-runtime',
		});

		t.false(codegenResult.success);
		t.like(codegenResult.diagnostics.at(-1), {
			code: 'unsupported_publish_setting',
			setting: 'codeGeneration',
			path: 'packages[0].publish.genCode',
		});
		t.deepEqual(codegenResult.files, []);
		t.is(codegenOutput.mkdirCalls, 0);
		t.is(codegenOutput.files.size, 0);

		const extensionDocument = new Document();
		extensionDocument.getRoot().setSettings({ publish: { fileExtension: '../bin' } } as RootProjectSettings);
		const extensionPackage = extensionDocument.createPackage('Demo');
		extensionPackage.setId('demo0001');
		const unsafeOutput = new MemoryFileSystem();
		const unsafeResult = await publishBrowser({
			document: extensionDocument,
			sourceFileSystem: new MemoryFileSystem(),
			outputFileSystem: unsafeOutput,
			projectType: 'layabox',
			output: '.fairygui-runtime',
		});

		t.false(unsafeResult.success);
		t.like(unsafeResult.diagnostics.at(-1), {
			code: 'unsupported_publish_setting',
			setting: 'fileExtension',
			path: 'settings.publish.fileExtension',
		});
		t.deepEqual(unsafeResult.files, []);
		t.is(unsafeOutput.mkdirCalls, 0);
		t.is(unsafeOutput.files.size, 0);

		globals.OffscreenCanvas = BrowserCanvasStub;
		globals.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
		const source = new MemoryFileSystem();
		source.files.set('assets/Demo/images/icon.png', PNG);
		const partialDocument = new Document();
		const pkg = partialDocument.createPackage('Demo');
		pkg.setId('demo0001');
		const image = partialDocument.createImageResource('icon.png');
		image.setId('img0001').setPath('/images/').setFileName('icon.png').setWidth(2).setHeight(2).setExported(true);
		pkg.addResource(image);
		const partialOutput = new FailingOutputFileSystem('.fairygui-runtime/Demo.fui');

		const partialResult = await publishBrowser({
			document: partialDocument,
			sourceFileSystem: source,
			outputFileSystem: partialOutput,
			projectType: 'layabox',
			output: '.fairygui-runtime',
		});

		t.false(partialResult.success);
		t.is(partialResult.diagnostics.at(-1)?.code, 'publish_failed');
		t.deepEqual(
			partialResult.files.map((file) => file.path),
			['.fairygui-runtime/Demo_atlas0.png'],
		);
		t.true(partialOutput.files.has('.fairygui-runtime/Demo_atlas0.png'));
		t.false(partialOutput.files.has('.fairygui-runtime/Demo.fui'));
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
	}
});

test.serial('publishBrowser decodes PNG/JPEG JTA textures in authoritative texture-table order', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	const decodedMimeTypes: string[] = [];
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async (source: Blob) => {
		decodedMimeTypes.push(source.type);
		return { width: 2, height: 2, close() {} };
	};

	try {
		const source = new MemoryFileSystem();
		const output = new MemoryFileSystem();
		const document = new Document();
		const movieClip = addMovieClipPackage(
			document,
			source,
			'Demo',
			'demo0001',
			createTestJta(
				[PNG, JPEG],
				[{ textureIndex: 1 }, { textureIndex: 0 }, { textureIndex: 1 }, { textureIndex: -1 }],
			),
		);

		const result = await publishBrowser({
			document,
			sourceFileSystem: source,
			outputFileSystem: output,
			projectType: 'layabox',
			output: '.fairygui-runtime',
			atlas: { allowRotation: false },
		});

		t.true(result.success, result.diagnostics.map((entry) => entry.message).join('\n'));
		t.deepEqual(
			movieClip.listFrames().map((frame) => frame.getSpriteId()),
			['demo0001mc_0', 'demo0001mc_1', 'demo0001mc_0', ''],
		);
		t.deepEqual(
			movieClip
				.listFrames()
				.map((frame) => frame.getSpriteId())
				.filter((id, index, ids) => id && ids.indexOf(id) === index),
			['demo0001mc_0', 'demo0001mc_1'],
			'sprite IDs and insertion order follow the first frame that references each texture',
		);
		t.deepEqual(
			document
				.getRoot()
				.listPackages()[0]
				?.listAtlases()[0]
				?.listSprites()
				.map((sprite) => sprite.getItemId()),
			['demo0001mc_1', 'demo0001mc_0'],
		);
		t.is(source.readCalls.get('assets/Demo/clips/spinner.jta'), 1, 'publish reuses the global JTA preflight cache');
		t.true(decodedMimeTypes.includes('image/jpeg'), 'embedded JPEG bytes use the JPEG Blob MIME type');
		t.true(decodedMimeTypes.includes('image/png'), 'mixed embedded PNG bytes remain PNG');
		t.true(output.files.has('.fairygui-runtime/Demo.fui'));
		t.true(output.files.has('.fairygui-runtime/Demo_atlas0.png'));
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
	}
});

test.serial('publishBrowser preflights every package before creating or writing output', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });

	try {
		const source = new MemoryFileSystem();
		const output = new MemoryFileSystem();
		const document = new Document();
		addMovieClipPackage(document, source, 'First', 'first001', createTestJta([PNG], [{ textureIndex: 0 }]));
		addMovieClipPackage(document, source, 'Second', 'second01', createTestJta([PNG], [{ textureIndex: 2 }]));

		const result = await publishBrowser({
			document,
			sourceFileSystem: source,
			outputFileSystem: output,
			projectType: 'layabox',
			output: '.fairygui-runtime',
		});

		t.false(result.success);
		t.regex(result.diagnostics.at(-1)?.message ?? '', /texture index 2 is outside/);
		t.is(output.mkdirCalls, 0, 'global preflight fails before the first output directory is created');
		t.is(output.files.size, 0, 'global preflight fails before any package or atlas bytes are written');
		t.deepEqual(result.files, []);
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
	}
});

test.serial('publishBrowser publishes single-frame PNG/JPEG resources with same-ID cache isolation', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

	try {
		const source = new MemoryFileSystem();
		const output = new MemoryFileSystem();
		const document = new Document();
		const pngMovieClip = addMovieClipPackage(
			document,
			source,
			'PngPackage',
			'pngpkg01',
			createTestJta([PNG], [{ textureIndex: 0 }]),
			'sharedmc',
		);
		const jpegMovieClip = addMovieClipPackage(
			document,
			source,
			'JpegPackage',
			'jpegpkg1',
			createTestJta([JPEG], [{ textureIndex: 0 }]),
			'sharedmc',
		);

		const result = await publishBrowser({
			document,
			sourceFileSystem: source,
			outputFileSystem: output,
			projectType: 'layabox',
			output: '.fairygui-runtime',
		});

		t.true(result.success, result.diagnostics.map((entry) => entry.message).join('\n'));
		t.deepEqual(
			pngMovieClip.listFrames().map((frame) => frame.getSpriteId()),
			['sharedmc_0'],
		);
		t.deepEqual(
			jpegMovieClip.listFrames().map((frame) => frame.getSpriteId()),
			['sharedmc_0'],
		);
		t.is(source.readCalls.get('assets/PngPackage/clips/spinner.jta'), 1);
		t.is(source.readCalls.get('assets/JpegPackage/clips/spinner.jta'), 1);
		t.true(output.files.has('.fairygui-runtime/PngPackage_atlas0.png'));
		t.true(output.files.has('.fairygui-runtime/JpegPackage_atlas0.png'));
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
	}
});

test.serial('publishBrowser skips an invalid unselected MovieClip during preflight', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

	try {
		const source = new MemoryFileSystem();
		const output = new MemoryFileSystem();
		const document = new Document();
		addMovieClipPackage(document, source, 'Demo', 'demo0001', createTestJta([PNG], [{ textureIndex: 0 }]));
		const pkg = document.getRoot().listPackages()[0]!;
		const ignored = document.createMovieClipResource('ignored');
		ignored.setId('ignored1').setPath('/clips/').setFileName('ignored.jta');
		pkg.addResource(ignored);
		source.files.set(
			'assets/Demo/clips/ignored.jta',
			createTestJta([Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])], [{ textureIndex: 0 }]),
		);

		const result = await publishBrowser({
			document,
			sourceFileSystem: source,
			outputFileSystem: output,
			projectType: 'layabox',
			output: '.fairygui-runtime',
		});

		t.true(result.success, result.diagnostics.map((entry) => entry.message).join('\n'));
		t.is(source.readCalls.get('assets/Demo/clips/spinner.jta'), 1);
		t.false(source.readCalls.has('assets/Demo/clips/ignored.jta'));
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
	}
});

test.serial('publishBrowser rejects truncated and unsupported JTA textures before built-in output', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	globals.OffscreenCanvas = BrowserCanvasStub;
	let decoderCalls = 0;
	globals.createImageBitmap = async () => {
		decoderCalls += 1;
		return { width: 1, height: 1, close() {} };
	};

	try {
		const invalidTextures = [
			['truncated PNG', PNG.subarray(0, PNG.byteLength - 1), /Could not decode MovieClip/],
			['truncated JPEG', JPEG.subarray(0, JPEG.byteLength - 1), /Could not decode MovieClip/],
			[
				'WebP',
				Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
				/unsupported raster format/,
			],
			['GIF', Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), /unsupported raster format/],
			['TIFF', Uint8Array.from([0x49, 0x49, 0x2a, 0x00]), /unsupported raster format/],
		] as const;

		for (const [name, texture, expectedMessage] of invalidTextures) {
			const source = new MemoryFileSystem();
			const output = new MemoryFileSystem();
			const document = new Document();
			addMovieClipPackage(
				document,
				source,
				'Broken',
				'broken01',
				createTestJta([texture], [{ textureIndex: 0 }]),
			);

			const result = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: output,
				projectType: 'layabox',
				output: '.fairygui-runtime',
			});

			t.false(result.success, name);
			t.regex(result.diagnostics.at(-1)?.message ?? '', expectedMessage, name);
			t.is(output.mkdirCalls, 0, `${name}: no built-in output directory`);
			t.is(output.files.size, 0, `${name}: no built-in output files`);
		}
		t.is(decoderCalls, 0, 'shared validation rejects invalid data before the browser host decoder');
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
	}
});

test.serial('publishBrowser respects MovieClip textureSetMode updated via setMovieClipResourceProps', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

	try {
		const source = new MemoryFileSystem();
		const baseDoc = new Document();
		addMovieClipPackage(
			baseDoc,
			source,
			'ClipBrowser',
			'clipbr01',
			createTestJta([PNG], [{ textureIndex: 0 }]),
			'mc001',
		);
		const baseUam = liftDocumentToUamProject(baseDoc);

		for (const [mode, expectedAtlasFile] of [
			['1', '.fairygui-runtime/ClipBrowser_atlas1.png'],
			['alone_npot', '.fairygui-runtime/ClipBrowser_atlas_mc001.png'],
			['', '.fairygui-runtime/ClipBrowser_atlas0.png'],
		] as const) {
			const updated = applyUamTransaction(baseUam, [
				{
					kind: 'setMovieClipResourceProps',
					selector: { packageId: 'clipbr01', resourceId: 'mc001' },
					props: { textureSetMode: mode },
				},
			]);
			const output = new MemoryFileSystem();
			const result = await publishBrowser({
				document: materializeUamProject(updated),
				sourceFileSystem: source,
				outputFileSystem: output,
				projectType: 'layabox',
				output: '.fairygui-runtime',
			});
			t.true(result.success, `${mode}: ${result.diagnostics.map((entry) => entry.message).join('\n')}`);
			t.true(output.files.has(expectedAtlasFile), `${mode} writes ${expectedAtlasFile}`);
		}
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
	}
});

test.serial(
	'publishBrowser sanitizes benign W3C DOCTYPE, empty <style>, and safe inline style attributes before decoding',
	async (t) => {
		const globals = globalThis as Record<string, unknown>;
		const previousCanvas = globals.OffscreenCanvas;
		const previousCreateImageBitmap = globals.createImageBitmap;
		const decodedBlobs: string[] = [];
		globals.OffscreenCanvas = BrowserCanvasStub;
		globals.createImageBitmap = async (blob: Blob) => {
			if (blob.type === 'image/svg+xml') {
				decodedBlobs.push(await blob.text());
			}
			return { width: 32, height: 32, close() {} };
		};

		try {
			const source = new MemoryFileSystem();
			const output = new MemoryFileSystem();
			const document = new Document();
			addSvgPackage(
				document,
				source,
				'<?xml version="1.0" standalone="no"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><style type="text/css"></style><linearGradient id="a"/></defs><path d="M0 0h32v32H0z" style="fill:url(#a)"/><path d="M0 0h16v16H0z" style="fill:#fff;fill-rule:evenodd"/></svg>',
			);

			const result = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: output,
				projectType: 'layabox',
				output: '.fairygui-runtime',
			});

			t.true(result.success, result.diagnostics.map((entry) => entry.message).join('\n'));
			t.true(decodedBlobs.length > 0);
			for (const svgText of decodedBlobs) {
				t.false(svgText.includes('<!DOCTYPE'), 'sanitized browser SVG blob omits DOCTYPE');
				t.false(svgText.includes('<style'), 'sanitized browser SVG blob omits empty <style>');
			}

			const badBeforeCount = decodedBlobs.length;
			for (const unsafeSvg of [
				'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect style="fill:url(https://evil.example/x.svg#a)"/></svg>',
				'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><style type="text/css">rect{fill:red}</style><rect width="32" height="32"/></svg>',
			]) {
				const badSource = new MemoryFileSystem();
				const badOutput = new MemoryFileSystem();
				const badDoc = new Document();
				addSvgPackage(badDoc, badSource, unsafeSvg);
				const badResult = await publishBrowser({
					document: badDoc,
					sourceFileSystem: badSource,
					outputFileSystem: badOutput,
					projectType: 'layabox',
					output: '.fairygui-runtime',
				});
				t.false(badResult.success, unsafeSvg);
				t.is(badOutput.files.size, 0, unsafeSvg);
			}
			t.is(decodedBlobs.length, badBeforeCount, 'unsafe SVGs are blocked before browser decoding');
		} finally {
			if (previousCanvas === undefined) delete globals.OffscreenCanvas;
			else globals.OffscreenCanvas = previousCanvas;
			if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
			else globals.createImageBitmap = previousCreateImageBitmap;
		}
	},
);

test.serial('publishBrowser honors includeHighResolution overrides and rejects invalid masks', async (t) => {
	const globals = globalThis as Record<string, unknown>;
	const previousCanvas = globals.OffscreenCanvas;
	const previousCreateImageBitmap = globals.createImageBitmap;
	globals.OffscreenCanvas = BrowserCanvasStub;
	globals.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });

	try {
		const buildDoc = () => {
			const source = new MemoryFileSystem();
			const document = new Document();
			document
				.getRoot()
				.setProjectType(ProjectType.LayaBox)
				.setSettings({
					publish: {
						includeHighResolution: 5,
					},
				});
			const pkg = document.createPackage('HiRes').setId('hiresbr1');
			pkg.addResource(
				document
					.createImageResource('icon.png')
					.setId('img1x')
					.setPath('/')
					.setFileName('icon.png')
					.setExported(true),
			);
			pkg.addResource(
				document
					.createImageResource('icon@2x.png')
					.setId('img2x')
					.setPath('/')
					.setFileName('icon@2x.png')
					.setExported(false),
			);
			source.files.set('assets/HiRes/icon.png', PNG);
			source.files.set('assets/HiRes/icon@2x.png', PNG);
			return { document, source };
		};

		const omitted = buildDoc();
		const omittedOutput = new MemoryFileSystem();
		const omittedResult = await publishBrowser({
			document: omitted.document,
			sourceFileSystem: omitted.source,
			outputFileSystem: omittedOutput,
			projectType: 'layabox',
			output: '.fairygui-runtime',
			includeHighResolution: 0,
		});
		t.true(omittedResult.success, omittedResult.diagnostics.map((entry) => entry.message).join('\n'));
		t.false(omitted.source.readCalls.has('assets/HiRes/icon@2x.png'), 'override 0 skips @2x image');

		const kept = buildDoc();
		const keptOutput = new MemoryFileSystem();
		const keptResult = await publishBrowser({
			document: kept.document,
			sourceFileSystem: kept.source,
			outputFileSystem: keptOutput,
			projectType: 'layabox',
			output: '.fairygui-runtime',
			includeHighResolution: 1,
		});
		t.true(keptResult.success, keptResult.diagnostics.map((entry) => entry.message).join('\n'));
		t.true(kept.source.readCalls.has('assets/HiRes/icon@2x.png'), 'override 1 includes @2x image');

		for (const invalidMask of [-1, 8, 1.5, Number.NaN]) {
			const invalid = buildDoc();
			const invalidOutput = new MemoryFileSystem();
			const invalidResult = await publishBrowser({
				document: invalid.document,
				sourceFileSystem: invalid.source,
				outputFileSystem: invalidOutput,
				projectType: 'layabox',
				output: '.fairygui-runtime',
				includeHighResolution: invalidMask,
			});
			t.false(invalidResult.success, `invalid mask ${String(invalidMask)} fails`);
			t.is(invalidOutput.files.size, 0, `invalid mask ${String(invalidMask)} writes nothing`);
			t.regex(invalidResult.diagnostics.at(-1)?.message ?? '', /includeHighResolution/);
		}
	} finally {
		if (previousCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = previousCanvas;
		if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = previousCreateImageBitmap;
	}
});

test.serial(
	'publishBrowser supports CocosCreator and Unity targets, default projectType inference, and unsupported-target diagnostics',
	async (t) => {
		const globals = globalThis as Record<string, unknown>;
		const previousCanvas = globals.OffscreenCanvas;
		const previousCreateImageBitmap = globals.createImageBitmap;
		globals.OffscreenCanvas = BrowserCanvasStub;
		globals.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });

		t.deepEqual([...BROWSER_PUBLISH_PROJECT_TYPES], ['layabox', 'cocoscreator', 'unity', 'threejs', 'egret']);

		try {
			// 1. Explicit CocosCreator target: emits .bin, keeps Document projectType unchanged, rejects compressed: true.
			const ccSource = new MemoryFileSystem();
			ccSource.files.set('assets/Demo/images/icon.png', PNG);
			const ccDoc = new Document();
			ccDoc.getRoot().setProjectType(ProjectType.LayaBox);
			const ccPkg = ccDoc.createPackage('Demo').setId('demo0001');
			ccPkg.addResource(
				ccDoc
					.createImageResource('icon.png')
					.setId('img0001')
					.setPath('/images/')
					.setFileName('icon.png')
					.setWidth(2)
					.setHeight(2)
					.setExported(true),
			);
			const ccOutput = new MemoryFileSystem();
			const ccResult = await publishBrowser({
				document: ccDoc,
				sourceFileSystem: ccSource,
				outputFileSystem: ccOutput,
				projectType: 'cocoscreator',
				output: '.fairygui-runtime',
			});
			t.true(ccResult.success, ccResult.diagnostics.map((entry) => entry.message).join('\n'));
			t.deepEqual(ccResult.files.map((file) => file.path).sort(), [
				'.fairygui-runtime/Demo.bin',
				'.fairygui-runtime/Demo_atlas0.png',
			]);
			t.is(ccDoc.getRoot().getProjectType(), ProjectType.LayaBox, 'Document root projectType stays unchanged');

			const ccCompressedOutput = new MemoryFileSystem();
			const ccCompressedResult = await publishBrowser({
				document: ccDoc,
				sourceFileSystem: ccSource,
				outputFileSystem: ccCompressedOutput,
				projectType: 'cocoscreator',
				compressed: true,
				output: '.fairygui-runtime',
			});
			t.false(ccCompressedResult.success);
			t.is(ccCompressedOutput.files.size, 0);
			t.regex(ccCompressedResult.diagnostics.at(-1)?.message ?? '', /does not support compressed package data/u);

			// 2. Explicit Unity target: fixed _fui.bytes (ignores custom fileExtension), supports extractAlpha and Unity skeleton naming.
			const unitySource = new MemoryFileSystem();
			unitySource.files.set('assets/Hero/icon.png', PNG);
			unitySource.files.set('assets/Hero/hero.skel', new Uint8Array([1, 2, 3]));
			unitySource.files.set('assets/Hero/hero.atlas', new TextEncoder().encode('atlas'));
			const unityDoc = new Document();
			unityDoc
				.getRoot()
				.setProjectType(ProjectType.LayaBox)
				.setSettings({
					publish: {
						fileExtension: 'fui',
						compressDesc: true,
					},
				} as RootProjectSettings);
			const unityPkg = unityDoc.createPackage('Hero').setId('heropkg1');
			unityPkg.addResource(
				unityDoc
					.createImageResource('icon.png')
					.setId('img0001')
					.setPath('/')
					.setFileName('icon.png')
					.setWidth(2)
					.setHeight(2)
					.setExported(true),
			);
			unityPkg.addResource(
				unityDoc.createMiscResource('hero.atlas').setId('atl0001').setPath('/').setFile('hero.atlas'),
			);
			unityPkg.addResource(
				unityDoc
					.createSpineResource('hero.skel')
					.setId('skl0001')
					.setPath('/')
					.setFile('hero.skel')
					.setRequireIds(['atl0001'])
					.setExported(true),
			);
			const unityOutput = new MemoryFileSystem();
			const unityResult = await publishBrowser({
				document: unityDoc,
				sourceFileSystem: unitySource,
				outputFileSystem: unityOutput,
				projectType: 'unity',
				output: '.fairygui-runtime',
				atlas: { extractAlpha: true },
			});
			t.true(unityResult.success, unityResult.diagnostics.map((entry) => entry.message).join('\n'));
			t.deepEqual(unityResult.files.map((file) => file.path).sort(), [
				'.fairygui-runtime/Hero_atlas0!a.png',
				'.fairygui-runtime/Hero_atlas0.png',
				'.fairygui-runtime/Hero_fui.bytes',
				'.fairygui-runtime/hero.atlas.txt',
				'.fairygui-runtime/hero.skel.bytes',
			]);
			t.is(
				unityDoc.getRoot().getProjectType(),
				ProjectType.LayaBox,
				'Unity browser publish does not mutate root',
			);
			const parsedUnity = await new BinaryReader({
				readFile: async () => '',
				readFileRaw: async (filePath) => unityOutput.readFileRaw(filePath),
				writeFile: async () => {},
				writeFileRaw: async () => {},
				mkdir: async () => {},
				readdir: async () => [],
				exists: async (filePath) => unityOutput.files.has(filePath),
				join: (...parts) => unityOutput.join(...parts),
				dirname: () => '',
			}).read('.fairygui-runtime/Hero_fui.bytes');
			t.is(parsedUnity.getRoot().listPackages()[0]?.getName(), 'Hero');

			// 3. Omitting projectType resolves from Document root when browser-publishable.
			const inferredDoc = new Document();
			inferredDoc.getRoot().setProjectType(ProjectType.CocosCreator);
			inferredDoc
				.createPackage('AutoTarget')
				.setId('autopkg1')
				.addResource(inferredDoc.createComponent('Main').setId('main0001').setExported(true));
			const inferredOutput = new MemoryFileSystem();
			const inferredResult = await publishBrowser({
				document: inferredDoc,
				sourceFileSystem: new MemoryFileSystem(),
				outputFileSystem: inferredOutput,
				output: '.fairygui-runtime',
			});
			t.true(inferredResult.success, inferredResult.diagnostics.map((entry) => entry.message).join('\n'));
			t.deepEqual(
				inferredResult.files.map((file) => file.path),
				['.fairygui-runtime/AutoTarget.bin'],
			);

			// 4. Unsupported Document or explicit projectType fails closed before touching Canvas or output.
			delete globals.OffscreenCanvas;
			delete globals.createImageBitmap;

			for (const unsupportedType of [ProjectType.Pixi, ProjectType.Flash]) {
				const unsupportedDoc = new Document();
				unsupportedDoc.getRoot().setProjectType(unsupportedType);
				unsupportedDoc
					.createPackage('Blocked')
					.setId('block001')
					.addResource(unsupportedDoc.createComponent('Main').setId('main0001').setExported(true));
				const blockedOutput = new MemoryFileSystem();
				const blockedResult = await publishBrowser({
					document: unsupportedDoc,
					sourceFileSystem: new MemoryFileSystem(),
					outputFileSystem: blockedOutput,
					output: '.fairygui-runtime',
				});
				t.false(blockedResult.success);
				t.like(blockedResult.diagnostics.at(-1), {
					code: 'unsupported_publish_setting',
					setting: 'projectType',
					path: 'projectType',
				});
				t.deepEqual(blockedResult.files, []);
				t.is(blockedOutput.mkdirCalls, 0);
				t.is(blockedOutput.files.size, 0);
			}

			const invalidExplicitOutput = new MemoryFileSystem();
			const invalidExplicitResult = await publishBrowser({
				document: inferredDoc,
				sourceFileSystem: new MemoryFileSystem(),
				outputFileSystem: invalidExplicitOutput,
				projectType: 'pixi' as unknown as 'layabox',
				output: '.fairygui-runtime',
			});
			t.false(invalidExplicitResult.success);
			t.like(invalidExplicitResult.diagnostics.at(-1), {
				code: 'unsupported_publish_setting',
				setting: 'projectType',
				path: 'projectType',
			});
			t.is(invalidExplicitOutput.mkdirCalls, 0);
		} finally {
			if (previousCanvas === undefined) delete globals.OffscreenCanvas;
			else globals.OffscreenCanvas = previousCanvas;
			if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
			else globals.createImageBitmap = previousCreateImageBitmap;
		}
	},
);

test.serial(
	'publishBrowser publishes official FairyGUI-cocoscreator MainMenu package using inferred CocosCreator projectType',
	async (t) => {
		const globals = globalThis as Record<string, unknown>;
		const previousCanvas = globals.OffscreenCanvas;
		const previousCreateImageBitmap = globals.createImageBitmap;
		globals.OffscreenCanvas = BrowserCanvasStub;
		globals.createImageBitmap = async (blob: Blob) => {
			const bytes = new Uint8Array(await blob.arrayBuffer());
			const probed = probeRasterImage(bytes);
			return { width: probed?.width ?? 2, height: probed?.height ?? 2, close() {} };
		};

		try {
			const fairyPath = getFixtureProjectPath(
				'FairyGUI-cocoscreator',
				'demo/UIProject/FairyGUI-cocoscreator-demo.fairy',
			);
			const projectDir = path.dirname(fairyPath);
			const io = new NodeIO();
			const document = await io.readProject(fairyPath);
			t.is(document.getRoot().getProjectType(), ProjectType.CocosCreator);

			const source: {
				readFileRaw(filePath: string): Promise<Uint8Array>;
				join(...parts: string[]): string;
			} = {
				async readFileRaw(filePath: string) {
					const data = await fs.readFile(filePath);
					return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
				},
				join(...parts: string[]) {
					return path.join(...parts);
				},
			};
			const output = new MemoryFileSystem();
			document.setProjectDir(projectDir);

			const result = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: output,
				packages: ['MainMenu'],
				output: '.fairygui-runtime',
			});

			t.true(result.success, result.diagnostics.map((entry) => entry.message).join('\n'));
			t.deepEqual(result.files.map((file) => file.path).sort(), [
				'.fairygui-runtime/MainMenu.bin',
				'.fairygui-runtime/MainMenu_atlas0.png',
			]);
			const parsed = await new BinaryReader({
				readFile: async () => '',
				readFileRaw: async (filePath) => output.readFileRaw(filePath),
				writeFile: async () => {},
				writeFileRaw: async () => {},
				mkdir: async () => {},
				readdir: async () => [],
				exists: async (filePath) => output.files.has(filePath),
				join: (...parts) => output.join(...parts),
				dirname: () => '',
			}).read('.fairygui-runtime/MainMenu.bin');
			t.is(parsed.getRoot().listPackages()[0]?.getName(), 'MainMenu');
		} finally {
			if (previousCanvas === undefined) delete globals.OffscreenCanvas;
			else globals.OffscreenCanvas = previousCanvas;
			if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
			else globals.createImageBitmap = previousCreateImageBitmap;
		}
	},
);

test.serial(
	'publishBrowser publishes official FairyGUI-threejs Package1 using inferred ThreeJS projectType and rejects compression',
	async (t) => {
		const globals = globalThis as Record<string, unknown>;
		const previousCanvas = globals.OffscreenCanvas;
		const previousCreateImageBitmap = globals.createImageBitmap;
		globals.OffscreenCanvas = BrowserCanvasStub;
		globals.createImageBitmap = async (blob: Blob) => {
			const bytes = new Uint8Array(await blob.arrayBuffer());
			const probed = probeRasterImage(bytes);
			return { width: probed?.width ?? 2, height: probed?.height ?? 2, close() {} };
		};

		try {
			const fairyPath = getFixtureProjectPath('FairyGUI-threejs', 'test/UIProject/FairyGUI-threejs-test.fairy');
			const projectDir = path.dirname(fairyPath);
			const io = new NodeIO();
			const document = await io.readProject(fairyPath);
			t.is(document.getRoot().getProjectType(), ProjectType.ThreeJS);

			const source: {
				readFileRaw(filePath: string): Promise<Uint8Array>;
				join(...parts: string[]): string;
			} = {
				async readFileRaw(filePath: string) {
					const data = await fs.readFile(filePath);
					return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
				},
				join(...parts: string[]) {
					return path.join(...parts);
				},
			};
			const output = new MemoryFileSystem();
			document.setProjectDir(projectDir);

			const result = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: output,
				output: '.fairygui-runtime',
			});

			t.true(result.success, result.diagnostics.map((entry) => entry.message).join('\n'));
			t.deepEqual(result.files.map((file) => file.path).sort(), [
				'.fairygui-runtime/Package1.fui',
				'.fairygui-runtime/Package1_atlas0.png',
			]);
			const emittedBinary = await output.readFileRaw('.fairygui-runtime/Package1.fui');
			t.is(emittedBinary[8], 0, 'ThreeJS browser publish emits uncompressed package binary');

			const parsed = await new BinaryReader({
				readFile: async () => '',
				readFileRaw: async (filePath) => output.readFileRaw(filePath),
				writeFile: async () => {},
				writeFileRaw: async () => {},
				mkdir: async () => {},
				readdir: async () => [],
				exists: async (filePath) => output.files.has(filePath),
				join: (...parts) => output.join(...parts),
				dirname: () => '',
			}).read('.fairygui-runtime/Package1.fui');
			t.is(parsed.getRoot().listPackages()[0]?.getName(), 'Package1');

			const compressedOutput = new MemoryFileSystem();
			const compressedResult = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: compressedOutput,
				projectType: 'threejs',
				compressed: true,
				output: '.fairygui-runtime',
			});
			t.false(compressedResult.success);
			t.is(compressedOutput.files.size, 0);
			t.regex(compressedResult.diagnostics.at(-1)?.message ?? '', /does not support compressed package data/u);
		} finally {
			if (previousCanvas === undefined) delete globals.OffscreenCanvas;
			else globals.OffscreenCanvas = previousCanvas;
			if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
			else globals.createImageBitmap = previousCreateImageBitmap;
		}
	},
);

test.serial(
	'publishBrowser publishes official FairyGUI-egret MainMenu package using inferred Egret projectType and supports compression',
	async (t) => {
		const globals = globalThis as Record<string, unknown>;
		const previousCanvas = globals.OffscreenCanvas;
		const previousCreateImageBitmap = globals.createImageBitmap;
		globals.OffscreenCanvas = BrowserCanvasStub;
		globals.createImageBitmap = async (blob: Blob) => {
			const bytes = new Uint8Array(await blob.arrayBuffer());
			const probed = probeRasterImage(bytes);
			return { width: probed?.width ?? 2, height: probed?.height ?? 2, close() {} };
		};

		try {
			const fairyPath = getFixtureProjectPath('FairyGUI-egret', 'demo/UIProject/FairyGUI-egret-demo.fairy');
			const projectDir = path.dirname(fairyPath);
			const io = new NodeIO();
			const document = await io.readProject(fairyPath);
			t.is(document.getRoot().getProjectType(), ProjectType.Egret);

			const source: {
				readFileRaw(filePath: string): Promise<Uint8Array>;
				join(...parts: string[]): string;
			} = {
				async readFileRaw(filePath: string) {
					const data = await fs.readFile(filePath);
					return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
				},
				join(...parts: string[]) {
					return path.join(...parts);
				},
			};
			const output = new MemoryFileSystem();
			document.setProjectDir(projectDir);

			const result = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: output,
				packages: ['MainMenu'],
				output: '.fairygui-runtime',
			});

			t.true(result.success, result.diagnostics.map((entry) => entry.message).join('\n'));
			t.deepEqual(result.files.map((file) => file.path).sort(), [
				'.fairygui-runtime/MainMenu.fui',
				'.fairygui-runtime/MainMenu_atlas0.png',
			]);
			const emittedBinary = await output.readFileRaw('.fairygui-runtime/MainMenu.fui');
			t.is(emittedBinary[8], 0, 'Egret browser publish honors Publish.json compressDesc=false');

			const compressedOutput = new MemoryFileSystem();
			const compressedResult = await publishBrowser({
				document,
				sourceFileSystem: source,
				outputFileSystem: compressedOutput,
				packages: ['MainMenu'],
				compressed: true,
				output: '.fairygui-runtime',
			});
			t.true(compressedResult.success, compressedResult.diagnostics.map((entry) => entry.message).join('\n'));
			const compressedBinary = await compressedOutput.readFileRaw('.fairygui-runtime/MainMenu.fui');
			t.is(compressedBinary[8], 1, 'Egret browser publish supports explicit compressed=true');

			const parsed = await new BinaryReader({
				readFile: async () => '',
				readFileRaw: async (filePath) => compressedOutput.readFileRaw(filePath),
				writeFile: async () => {},
				writeFileRaw: async () => {},
				mkdir: async () => {},
				readdir: async () => [],
				exists: async (filePath) => compressedOutput.files.has(filePath),
				join: (...parts) => compressedOutput.join(...parts),
				dirname: () => '',
			}).read('.fairygui-runtime/MainMenu.fui');
			t.is(parsed.getRoot().listPackages()[0]?.getName(), 'MainMenu');
		} finally {
			if (previousCanvas === undefined) delete globals.OffscreenCanvas;
			else globals.OffscreenCanvas = previousCanvas;
			if (previousCreateImageBitmap === undefined) delete globals.createImageBitmap;
			else globals.createImageBitmap = previousCreateImageBitmap;
		}
	},
);
