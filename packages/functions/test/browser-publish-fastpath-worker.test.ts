import test from 'ava';
import sharp from 'sharp';
import { Document, ProjectType } from '@openfairygui/core';
import { atlas } from '../src/atlas.js';
import { createBrowserImageEncoder } from '../src/adapters/web/raster.js';
import { publish } from '../src/publish.js';
import { mapPublishWithConcurrency } from '../src/publish/concurrency.js';
import { publishBrowser, type BrowserPublishProgressEvent } from '../src/web.js';

interface PixelSurface {
	width: number;
	height: number;
	pixels: Uint8ClampedArray;
}

/**
 * Pixel-accurate software OffscreenCanvas backed by RGBA Uint8ClampedArray + sharp PNG encoding,
 * supporting exact 90/180/270-degree rotation transforms and counting every convertToBlob/decode call.
 */
function installSoftwareBrowserCanvas() {
	const counters = {
		pngEncodes: 0,
		imageDecodes: 0,
	};

	class SoftwareImageBitmap implements PixelSurface {
		constructor(
			public readonly width: number,
			public readonly height: number,
			public readonly pixels: Uint8ClampedArray,
		) {}
		close(): void {}
	}

	class SoftwareOffscreenCanvas implements PixelSurface {
		public pixels: Uint8ClampedArray;
		private _width: number;
		private _height: number;

		constructor(width: number, height: number) {
			this._width = width;
			this._height = height;
			this.pixels = new Uint8ClampedArray(width * height * 4);
		}

		get width(): number {
			return this._width;
		}
		set width(value: number) {
			this._width = value;
			this.pixels = new Uint8ClampedArray(this._width * this._height * 4);
		}
		get height(): number {
			return this._height;
		}
		set height(value: number) {
			this._height = value;
			this.pixels = new Uint8ClampedArray(this._width * this._height * 4);
		}

		getContext(): unknown {
			const canvas = this;
			type TransformState = { tx: number; ty: number; rot: 0 | 90 | 180 | 270 };
			const stack: TransformState[] = [];
			let state: TransformState = { tx: 0, ty: 0, rot: 0 };

			const writePixel = (dx: number, dy: number, r: number, g: number, b: number, a: number) => {
				const ix = Math.floor(dx);
				const iy = Math.floor(dy);
				if (ix < 0 || iy < 0 || ix >= canvas._width || iy >= canvas._height) return;
				const dstOff = (iy * canvas._width + ix) * 4;
				// Standard Porter-Duff source-over for transparent/opaque atlas blits
				if (a === 255 || canvas.pixels[dstOff + 3] === 0) {
					canvas.pixels[dstOff] = r;
					canvas.pixels[dstOff + 1] = g;
					canvas.pixels[dstOff + 2] = b;
					canvas.pixels[dstOff + 3] = a;
				} else if (a > 0) {
					const sa = a / 255;
					const da = canvas.pixels[dstOff + 3]! / 255;
					const outA = sa + da * (1 - sa);
					canvas.pixels[dstOff] = Math.round((r * sa + canvas.pixels[dstOff]! * da * (1 - sa)) / outA);
					canvas.pixels[dstOff + 1] = Math.round(
						(g * sa + canvas.pixels[dstOff + 1]! * da * (1 - sa)) / outA,
					);
					canvas.pixels[dstOff + 2] = Math.round(
						(b * sa + canvas.pixels[dstOff + 2]! * da * (1 - sa)) / outA,
					);
					canvas.pixels[dstOff + 3] = Math.round(outA * 255);
				}
			};

			const mapPoint = (lx: number, ly: number): [number, number] => {
				// Transform pixel center (lx + 0.5, ly + 0.5) under translate(tx, ty) * rotate(rot)
				const cx = lx + 0.5;
				const cy = ly + 0.5;
				let rx = cx;
				let ry = cy;
				if (state.rot === 90) {
					rx = -cy;
					ry = cx;
				} else if (state.rot === 180) {
					rx = -cx;
					ry = -cy;
				} else if (state.rot === 270) {
					rx = cy;
					ry = -cx;
				}
				return [state.tx + rx, state.ty + ry];
			};

			return {
				fillStyle: '',
				imageSmoothingEnabled: true,
				save() {
					stack.push({ ...state });
				},
				restore() {
					const prev = stack.pop();
					if (prev) state = prev;
				},
				translate(x: number, y: number) {
					// Apply in current local basis (we only translate before rotate in raster.ts)
					state.tx += x;
					state.ty += y;
				},
				rotate(angle: number) {
					const deg = Math.round((angle * 180) / Math.PI);
					const norm = (((state.rot + deg) % 360) + 360) % 360;
					state.rot = (norm === 90 || norm === 180 || norm === 270 ? norm : 0) as 0 | 90 | 180 | 270;
				},
				clearRect(x: number, y: number, w: number, h: number) {
					for (let py = y; py < y + h; py += 1) {
						for (let px = x; px < x + w; px += 1) {
							if (px < 0 || py < 0 || px >= canvas._width || py >= canvas._height) continue;
							const off = (py * canvas._width + px) * 4;
							canvas.pixels[off] = 0;
							canvas.pixels[off + 1] = 0;
							canvas.pixels[off + 2] = 0;
							canvas.pixels[off + 3] = 0;
						}
					}
				},
				fillRect() {},
				getImageData(sx: number, sy: number, sw: number, sh: number) {
					const data = new Uint8ClampedArray(sw * sh * 4);
					for (let py = 0; py < sh; py += 1) {
						for (let px = 0; px < sw; px += 1) {
							const srcOff = ((sy + py) * canvas._width + (sx + px)) * 4;
							const dstOff = (py * sw + px) * 4;
							data[dstOff] = canvas.pixels[srcOff]!;
							data[dstOff + 1] = canvas.pixels[srcOff + 1]!;
							data[dstOff + 2] = canvas.pixels[srcOff + 2]!;
							data[dstOff + 3] = canvas.pixels[srcOff + 3]!;
						}
					}
					return { data, width: sw, height: sh };
				},
				putImageData(
					imageData: { data: Uint8ClampedArray; width?: number; height?: number },
					dx: number,
					dy: number,
				) {
					const sw = imageData.width ?? canvas._width;
					const sh = imageData.height ?? canvas._height;
					for (let py = 0; py < sh; py += 1) {
						for (let px = 0; px < sw; px += 1) {
							const srcOff = (py * sw + px) * 4;
							const dstOff = ((dy + py) * canvas._width + (dx + px)) * 4;
							canvas.pixels[dstOff] = imageData.data[srcOff]!;
							canvas.pixels[dstOff + 1] = imageData.data[srcOff + 1]!;
							canvas.pixels[dstOff + 2] = imageData.data[srcOff + 2]!;
							canvas.pixels[dstOff + 3] = imageData.data[srcOff + 3]!;
						}
					}
				},
				drawImage(source: PixelSurface, ...args: number[]) {
					let sx = 0;
					let sy = 0;
					let sw = source.width;
					let sh = source.height;
					let dx = 0;
					let dy = 0;
					let dw = source.width;
					let dh = source.height;
					if (args.length === 2) {
						[dx, dy] = args as [number, number];
					} else if (args.length === 4) {
						[dx, dy, dw, dh] = args as [number, number, number, number];
					} else if (args.length === 8) {
						[sx, sy, sw, sh, dx, dy, dw, dh] = args as [
							number,
							number,
							number,
							number,
							number,
							number,
							number,
							number,
						];
					}
					for (let ly = 0; ly < dh; ly += 1) {
						const srcY = sy + Math.min(sh - 1, Math.floor((ly * sh) / Math.max(1, dh)));
						for (let lx = 0; lx < dw; lx += 1) {
							const srcX = sx + Math.min(sw - 1, Math.floor((lx * sw) / Math.max(1, dw)));
							const srcOff = (srcY * source.width + srcX) * 4;
							const [tx, ty] = mapPoint(dx + lx, dy + ly);
							writePixel(
								tx,
								ty,
								source.pixels[srcOff]!,
								source.pixels[srcOff + 1]!,
								source.pixels[srcOff + 2]!,
								source.pixels[srcOff + 3]!,
							);
						}
					}
				},
			};
		}

		async convertToBlob(): Promise<Blob> {
			counters.pngEncodes += 1;
			const pngBuf = await sharp(Buffer.from(this.pixels), {
				raw: { width: this._width, height: this._height, channels: 4 },
			})
				.png()
				.toBuffer();
			return new Blob([new Uint8Array(pngBuf)], { type: 'image/png' });
		}
	}

	const createImageBitmapImpl = async (blob: Blob): Promise<SoftwareImageBitmap> => {
		counters.imageDecodes += 1;
		if (blob.type === 'image/svg+xml') {
			throw new Error('SVG ImageBitmap decode unsupported in worker');
		}
		const buf = Buffer.from(await blob.arrayBuffer());
		const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
		return new SoftwareImageBitmap(info.width, info.height, new Uint8ClampedArray(data));
	};

	const globals = globalThis as Record<string, unknown>;
	const saved = {
		OffscreenCanvas: globals.OffscreenCanvas,
		createImageBitmap: globals.createImageBitmap,
		window: globals.window,
		document: globals.document,
		Image: globals.Image,
	};
	globals.OffscreenCanvas = SoftwareOffscreenCanvas;
	globals.createImageBitmap = createImageBitmapImpl;
	// Dedicated Web Worker environment: zero window/document/Image globals
	delete globals.window;
	delete globals.document;
	delete globals.Image;

	return {
		counters,
		restore() {
			for (const [key, value] of Object.entries(saved)) {
				if (value === undefined) delete globals[key];
				else globals[key] = value;
			}
		},
	};
}

async function makeRgbaPng(
	width: number,
	height: number,
	fill: (x: number, y: number) => [number, number, number, number],
): Promise<Uint8Array> {
	const raw = Buffer.alloc(width * height * 4);
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const [r, g, b, a] = fill(x, y);
			const off = (y * width + x) * 4;
			raw[off] = r;
			raw[off + 1] = g;
			raw[off + 2] = b;
			raw[off + 3] = a;
		}
	}
	return new Uint8Array(
		await sharp(raw, { raw: { width, height, channels: 4 } })
			.png()
			.toBuffer(),
	);
}

class MemoryFs {
	readonly files = new Map<string, Uint8Array>();
	readonly readCounts = new Map<string, number>();

	constructor(private readonly hooks?: { onRead?: (path: string) => Promise<void> | void }) {}

	async readFileRaw(path: string): Promise<Uint8Array> {
		this.readCounts.set(path, (this.readCounts.get(path) ?? 0) + 1);
		await this.hooks?.onRead?.(path);
		const data = this.files.get(path);
		if (!data) throw new Error(`File not found: ${path}`);
		return data.slice();
	}

	async writeFileRaw(path: string, data: Uint8Array): Promise<void> {
		this.files.set(path, data.slice());
	}

	async mkdir(): Promise<void> {}

	join(...parts: string[]): string {
		return parts.filter(Boolean).join('/').replace(/\/+/g, '/');
	}
}

async function buildRichAtlasProject(): Promise<{ document: Document; source: MemoryFs }> {
	const source = new MemoryFs();
	const document = new Document();
	document.getRoot().setProjectId('fastpath').setProjectType(ProjectType.Unity).setVersion('3.0');
	const pkg = document.createPackage('Sprites').setId('sprpkg01');

	// Sprite 1: Asymmetric trimmed sprite with transparent margin & duplicatePadding
	// Distinctive per-pixel colors so any rotation/padding bug shows up immediately!
	const sprite1Png = await makeRgbaPng(16, 10, (x, y) => {
		if (x < 2 || x >= 12 || y < 1 || y >= 6) return [0, 0, 0, 0];
		const u = x - 2; // 0..9 (10px wide)
		const v = y - 1; // 0..4 (5px tall)
		return [20 + u * 20, 40 + v * 40, 200 - u * 10, 255];
	});
	// Sprite 2: Large block (20x18) with duplicatePadding + semi-transparent edge
	const sprite2Png = await makeRgbaPng(20, 18, (x, y) => [10 + x * 10, 15 + y * 10, 220, y === 0 ? 128 : 255]);
	// Sprite 3: Wide bar (24x6) with duplicatePadding — must rotate 90°/270° into the right vertical strip of a 32x32 atlas!
	const sprite3Png = await makeRgbaPng(24, 6, (x, y) => [240 - x * 8, 30 + y * 35, 50 + x * 6, 255]);

	const specs = [
		{ id: 'img0001', file: 's1.png', w: 16, h: 10, png: sprite1Png, dup: true },
		{ id: 'img0002', file: 's2.png', w: 20, h: 18, png: sprite2Png, dup: true },
		{ id: 'img0003', file: 's3.png', w: 24, h: 6, png: sprite3Png, dup: true },
	];

	for (const spec of specs) {
		const img = document.createImageResource(spec.file);
		img.setId(spec.id)
			.setPath('/')
			.setFileName(spec.file)
			.setWidth(spec.w)
			.setHeight(spec.h)
			.setExported(true)
			.setDuplicatePadding(spec.dup);
		pkg.addResource(img);
		source.files.set(`assets/Sprites/${spec.file}`, spec.png);
	}

	return { document, source };
}

test.serial(
	'publishBrowser eliminates intermediate PNG round-trips and matches sharp pixel-for-pixel across trim, rotation, duplicatePadding, and extractAlpha (#233)',
	async (t) => {
		const env = installSoftwareBrowserCanvas();
		try {
			const cases: ReadonlyArray<{
				projectType: 'unity' | 'cocoscreator' | 'layabox';
				targetType: ProjectType;
				extractAlpha: boolean;
				expectRotation: boolean;
			}> = [
				{ projectType: 'unity', targetType: ProjectType.Unity, extractAlpha: false, expectRotation: true },
				{ projectType: 'unity', targetType: ProjectType.Unity, extractAlpha: true, expectRotation: true },
				{
					projectType: 'cocoscreator',
					targetType: ProjectType.CocosCreator,
					extractAlpha: false,
					expectRotation: true,
				},
				{ projectType: 'layabox', targetType: ProjectType.LayaBox, extractAlpha: false, expectRotation: false },
			];
			for (const { projectType, targetType, extractAlpha, expectRotation } of cases) {
				env.counters.pngEncodes = 0;
				env.counters.imageDecodes = 0;

				const browserFixture = await buildRichAtlasProject();
				const browserOut = new MemoryFs();
				const browserResult = await publishBrowser({
					document: browserFixture.document,
					sourceFileSystem: browserFixture.source,
					outputFileSystem: browserOut,
					projectType,
					output: 'out',
					atlas: {
						maxSize: 32,
						powerOfTwo: true,
						allowRotation: true,
						trimImage: true,
						padding: 2,
						extractAlpha,
					},
				});

				t.true(browserResult.success, browserResult.diagnostics.map((d) => d.message).join('\n'));
				const pngFiles = [...browserOut.files.keys()].filter((p) => p.endsWith('.png')).sort();
				t.true(pngFiles.length >= (extractAlpha ? 2 : 1));
				// #233 core acceptance criterion: convertToBlob("image/png") invoked EXACTLY once per written atlas PNG file!
				t.is(
					env.counters.pngEncodes,
					pngFiles.length,
					`${projectType} extractAlpha=${extractAlpha}: expected ${pngFiles.length} PNG encodes, got ${env.counters.pngEncodes}`,
				);
				// Also verify each source sprite was decoded only once (0 redundant re-decodes!)
				t.is(
					env.counters.imageDecodes,
					3,
					`${projectType} extractAlpha=${extractAlpha}: expected 3 source decodes (1 per sprite), got ${env.counters.imageDecodes}`,
				);

				const sprites = browserFixture.document
					.getRoot()
					.listPackages()[0]!
					.listAtlases()
					.flatMap((a) => a.listSprites());
				if (expectRotation) {
					t.true(
						sprites.some((s) => s.getRotated()),
						`${projectType} extractAlpha=${extractAlpha}: expected at least one rotated sprite in test fixture`,
					);
				}

				// Compare pixel-for-pixel against Node sharp publish()
				const nodeFixture = await buildRichAtlasProject();
				const nodeOut = new MemoryFs();
				const wrapSharp = (instance: ReturnType<typeof sharp>): ReturnType<typeof sharp> => {
					(instance as unknown as { toFile: (p: string) => Promise<void> }).toFile = async (
						filePath: string,
					) => {
						const buf = await instance.png().toBuffer();
						await nodeOut.writeFileRaw(filePath, new Uint8Array(buf));
					};
					return instance;
				};
				await nodeFixture.document.transform(
					publish({
						output: 'out',
						targetProjectType: targetType,
						basePath: 'assets',
						encoder: ((input: unknown) => {
							if (typeof input === 'string') {
								const raw = nodeFixture.source.files.get(input);
								if (!raw) throw new Error(`Missing ${input}`);
								return wrapSharp(sharp(raw));
							}
							return wrapSharp(sharp(input as Parameters<typeof sharp>[0]));
						}) as never,
						atlas: {
							maxSize: 32,
							powerOfTwo: true,
							allowRotation: true,
							trimImage: true,
							padding: 2,
							extractAlpha,
							readFileRaw: (p) => nodeFixture.source.readFileRaw(p),
						},
						fs: {
							join: (...parts) => nodeOut.join(...parts),
							mkdir: () => nodeOut.mkdir(),
							writeFileRaw: (p, d) => nodeOut.writeFileRaw(p, d),
						},
						plugins: [],
						codeGeneration: false,
					}),
				);

				t.deepEqual([...browserOut.files.keys()].sort(), [...nodeOut.files.keys()].sort());
				for (const filePath of [...nodeOut.files.keys()].sort()) {
					if (filePath.endsWith('.png')) {
						const browserRaw = await sharp(browserOut.files.get(filePath)!)
							.ensureAlpha()
							.raw()
							.toBuffer({ resolveWithObject: true });
						const nodeRaw = await sharp(nodeOut.files.get(filePath)!)
							.ensureAlpha()
							.raw()
							.toBuffer({ resolveWithObject: true });
						t.deepEqual(browserRaw.info, nodeRaw.info, `${projectType} ${filePath} dimensions match`);
						t.true(
							browserRaw.data.equals(nodeRaw.data),
							`${projectType} extractAlpha=${extractAlpha} ${filePath}: pixel-identical to sharp`,
						);
					} else {
						t.true(
							Buffer.from(browserOut.files.get(filePath)!).equals(
								Buffer.from(nodeOut.files.get(filePath)!),
							),
							`${projectType} ${filePath}: .fui binary identical to Node publish`,
						);
					}
				}
			}
		} finally {
			env.restore();
		}
	},
);

test.serial(
	'publishBrowser supports Dedicated Web Worker, bounded concurrency determinism, monotonic onProgress, and structured SVG capability error (#235)',
	async (t) => {
		const env = installSoftwareBrowserCanvas();
		try {
			// Verify zero window/document/Image globals (Worker environment)
			t.is(typeof (globalThis as Record<string, unknown>).window, 'undefined');
			t.is(typeof (globalThis as Record<string, unknown>).document, 'undefined');
			t.is(typeof (globalThis as Record<string, unknown>).Image, 'undefined');

			// 1. Concurrency 1 vs concurrency 4 with out-of-order async delays -> identical deterministic outputs
			const serialFixture = await buildRichAtlasProject();
			const serialOut = new MemoryFs();
			const serialResult = await publishBrowser({
				document: serialFixture.document,
				sourceFileSystem: serialFixture.source,
				outputFileSystem: serialOut,
				projectType: 'layabox',
				output: 'out',
				concurrency: 1,
				atlas: { maxSize: 32, powerOfTwo: true, allowRotation: true, trimImage: true, padding: 2 },
			});
			t.true(serialResult.success);

			let readIdx = 0;
			const concurrentFixture = await buildRichAtlasProject();
			const delayedSource = new MemoryFs({
				async onRead() {
					readIdx += 1;
					await new Promise((resolve) => setTimeout(resolve, (4 - (readIdx % 4)) * 4));
				},
			});
			for (const [k, v] of concurrentFixture.source.files) delayedSource.files.set(k, v);
			const concurrentOut = new MemoryFs();
			const progressEvents: BrowserPublishProgressEvent[] = [];
			const concurrentResult = await publishBrowser({
				document: concurrentFixture.document,
				sourceFileSystem: delayedSource,
				outputFileSystem: concurrentOut,
				projectType: 'layabox',
				output: 'out',
				concurrency: 4,
				onProgress: (event) => progressEvents.push({ ...event }),
				atlas: { maxSize: 32, powerOfTwo: true, allowRotation: true, trimImage: true, padding: 2 },
			});
			t.true(concurrentResult.success);
			t.deepEqual([...concurrentOut.files.keys()].sort(), [...serialOut.files.keys()].sort());
			for (const [filePath, bytes] of serialOut.files) {
				t.true(
					Buffer.from(concurrentOut.files.get(filePath)!).equals(Buffer.from(bytes)),
					`concurrency=4 matches concurrency=1 for ${filePath}`,
				);
			}

			// Verify monotonic onProgress updates per (phase, packageName)
			t.true(progressEvents.length >= 5);
			const lastByKey = new Map<string, { completed: number; total: number }>();
			for (const event of progressEvents) {
				t.true(event.completed >= 0 && event.completed <= event.total, `bounds: ${JSON.stringify(event)}`);
				const key = `${event.phase}:${event.packageName ?? ''}`;
				const prev = lastByKey.get(key);
				if (prev) {
					t.true(event.completed >= prev.completed, `monotonic completed for ${key}`);
					t.is(event.total, prev.total, `stable total for ${key}`);
				}
				lastByKey.set(key, { completed: event.completed, total: event.total });
			}
			t.true(progressEvents.some((e) => e.phase === 'prepare'));
			t.true(progressEvents.some((e) => e.phase === 'decode'));
			t.true(progressEvents.some((e) => e.phase === 'pack'));
			t.true(progressEvents.some((e) => e.phase === 'encode'));
			t.true(progressEvents.some((e) => e.phase === 'binary'));

			// 2. Worker SVG decode fallback unavailable -> structured decode_capability_unavailable diagnostic
			const svgDoc = new Document();
			const svgPkg = svgDoc.createPackage('SvgWorker').setId('svgwrk01');
			const svgImg = svgDoc.createImageResource('icon.svg');
			svgImg.setId('svg0001').setPath('/').setFileName('icon.svg').setWidth(4).setHeight(4).setExported(true);
			svgPkg.addResource(svgImg);
			const svgSource = new MemoryFs();
			svgSource.files.set(
				'assets/SvgWorker/icon.svg',
				new TextEncoder().encode(
					'<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>',
				),
			);
			const svgOut = new MemoryFs();
			const svgResult = await publishBrowser({
				document: svgDoc,
				sourceFileSystem: svgSource,
				outputFileSystem: svgOut,
				projectType: 'layabox',
				output: 'out',
			});
			t.false(svgResult.success);
			t.true(
				svgResult.diagnostics.some((d) => d.code === 'decode_capability_unavailable'),
				`expected decode_capability_unavailable, got ${JSON.stringify(svgResult.diagnostics)}`,
			);
			t.is(svgOut.files.size, 0);
		} finally {
			env.restore();
		}
	},
);

test.serial(
	'publishBrowser AbortSignal returns publish_aborted without rolling back prior completed packages (#235)',
	async (t) => {
		const env = installSoftwareBrowserCanvas();
		try {
			// 1. Pre-aborted signal -> immediate publish_aborted, zero files
			const preAborted = new AbortController();
			preAborted.abort(new Error('already-cancelled'));
			const f1 = await buildRichAtlasProject();
			const out1 = new MemoryFs();
			const res1 = await publishBrowser({
				document: f1.document,
				sourceFileSystem: f1.source,
				outputFileSystem: out1,
				projectType: 'layabox',
				output: 'out',
				signal: preAborted.signal,
			});
			t.false(res1.success);
			t.is(res1.files.length, 0);
			t.is(out1.files.size, 0);
			t.true(res1.diagnostics.some((d) => d.code === 'publish_aborted'));

			// 2. Abort mid-publish between Package A (completed) and Package B (aborted)
			const doc = new Document();
			const png = await makeRgbaPng(8, 8, () => [255, 0, 0, 255]);
			const pkgA = doc.createPackage('PkgA').setId('pkga0001');
			const imgA = doc.createImageResource('a.png');
			imgA.setId('imga0001').setPath('/').setFileName('a.png').setWidth(8).setHeight(8).setExported(true);
			pkgA.addResource(imgA);

			const pkgB = doc.createPackage('PkgB').setId('pkgb0002');
			const imgB = doc.createImageResource('b.png');
			imgB.setId('imgb0002').setPath('/').setFileName('b.png').setWidth(8).setHeight(8).setExported(true);
			pkgB.addResource(imgB);

			const controller = new AbortController();
			const source = new MemoryFs({
				onRead(filePath) {
					if (filePath.includes('PkgB')) {
						controller.abort(new Error('cancel-before-pkgB'));
					}
				},
			});
			source.files.set('assets/PkgA/a.png', png);
			source.files.set('assets/PkgB/b.png', png);

			const out2 = new MemoryFs();
			const res2 = await publishBrowser({
				document: doc,
				sourceFileSystem: source,
				outputFileSystem: out2,
				projectType: 'layabox',
				output: 'out',
				signal: controller.signal,
			});
			t.false(res2.success);
			t.true(res2.diagnostics.some((d) => d.code === 'publish_aborted'));
			// Package A outputs remain intact (not rolled back); Package B produces 0 files
			t.true(out2.files.has('out/PkgA.fui'));
			t.true(out2.files.has('out/PkgA_atlas0.png'));
			t.false(out2.files.has('out/PkgB.fui'));
			t.false(out2.files.has('out/PkgB_atlas0.png'));
			t.true(res2.files.some((f) => f.path === 'out/PkgA.fui'));
		} finally {
			env.restore();
		}
	},
);

test('mapPublishWithConcurrency reserves active slots and byte budget before yielding (#235)', async (t) => {
	// Exact boundary: concurrency 4, maxInFlightBytes 64, estimateBytes 48 -> only 1 active at a time (never 4 * 48 = 192).
	let active = 0;
	let peakActive = 0;
	let inFlightBytes = 0;
	let peakInFlightBytes = 0;
	const outputs = await mapPublishWithConcurrency(
		[0, 1, 2, 3],
		{
			concurrency: 4,
			maxInFlightBytes: 64,
			estimateBytes: () => 48,
		},
		async (item) => {
			active += 1;
			inFlightBytes += 48;
			peakActive = Math.max(peakActive, active);
			peakInFlightBytes = Math.max(peakInFlightBytes, inFlightBytes);
			await new Promise((resolve) => setTimeout(resolve, 10));
			active -= 1;
			inFlightBytes -= 48;
			return item * 10;
		},
	);
	t.deepEqual(outputs, [0, 10, 20, 30]);
	t.is(peakActive, 1, 'initial workers must not bypass maxInFlightBytes before activeCount increments');
	t.is(peakInFlightBytes, 48);

	// 24 bytes each under a 64-byte budget allows at most 2 concurrent tasks (48 <= 64, 72 > 64).
	active = 0;
	peakActive = 0;
	const outputs2 = await mapPublishWithConcurrency(
		[0, 1, 2, 3, 4],
		{
			concurrency: 4,
			maxInFlightBytes: 64,
			estimateBytes: () => 24,
		},
		async (item) => {
			active += 1;
			peakActive = Math.max(peakActive, active);
			await new Promise((resolve) => setTimeout(resolve, 10));
			active -= 1;
			return item;
		},
	);
	t.deepEqual(outputs2, [0, 1, 2, 3, 4]);
	t.is(peakActive, 2);
});

test.serial(
	'browser atlas fast path enforces retained-handle RGBA budget for trimmed images and preserves pixel parity on spill (#233, #235)',
	async (t) => {
		const env = installSoftwareBrowserCanvas();
		try {
			// Sprite1 trimmed is 10x5 (200 bytes RGBA, offset 2,1); Sprite2 is 20x18 (1440 bytes); Sprite3 is 24x6 (576 bytes).
			// With a 64-byte budget, ALL three (including the cropped Sprite1!) MUST spill and be re-decoded & cropped
			// on demand during composeAtlasPage without exceeding budget or encoding extra PNGs.
			const browserFixture = await buildRichAtlasProject();
			const browserOut = new MemoryFs();
			const encoder = createBrowserImageEncoder(browserFixture.source, browserOut);
			await browserFixture.document.transform(
				atlas({
					encoder,
					basePath: 'assets',
					outputPath: 'out',
					maxSize: 32,
					powerOfTwo: true,
					allowRotation: true,
					trimImage: true,
					padding: 2,
					extractAlpha: true,
					strictOutput: true,
					retainedHandleBudgetBytes: 64,
				}),
			);

			const pngFiles = [...browserOut.files.keys()].filter((p) => p.endsWith('.png')).sort();
			t.is(pngFiles.length, 2, 'RGB + !a alpha atlas PNGs written');
			t.is(env.counters.pngEncodes, 2, 'still zero intermediate PNG encodes even when trimmed handles spill');
			t.is(
				env.counters.imageDecodes,
				6,
				`expected all 3 spilled sprites (including trimmed Sprite1) to re-decode on demand during compose`,
			);

			// Compare pixel-for-pixel against normal full-budget publishBrowser output
			const baselineFixture = await buildRichAtlasProject();
			const baselineOut = new MemoryFs();
			const baselineResult = await publishBrowser({
				document: baselineFixture.document,
				sourceFileSystem: baselineFixture.source,
				outputFileSystem: baselineOut,
				projectType: 'unity',
				output: 'out',
				atlas: {
					maxSize: 32,
					powerOfTwo: true,
					allowRotation: true,
					trimImage: true,
					padding: 2,
					extractAlpha: true,
				},
			});
			t.true(baselineResult.success);

			for (const filePath of pngFiles) {
				const spilledRaw = await sharp(browserOut.files.get(filePath)!)
					.ensureAlpha()
					.raw()
					.toBuffer({ resolveWithObject: true });
				const baselineRaw = await sharp(baselineOut.files.get(filePath)!)
					.ensureAlpha()
					.raw()
					.toBuffer({ resolveWithObject: true });
				t.deepEqual(spilledRaw.info, baselineRaw.info);
				t.true(
					spilledRaw.data.equals(baselineRaw.data),
					`${filePath}: spilled trimmed atlas matches pixel-for-pixel`,
				);
			}
		} finally {
			env.restore();
		}
	},
);
