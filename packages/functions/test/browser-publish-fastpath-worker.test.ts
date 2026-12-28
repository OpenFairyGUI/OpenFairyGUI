import test from 'ava';
import sharp from 'sharp';
import { Document, ProjectType } from '@openfairygui/core';
import { publish } from '../src/publish.js';
import { publishBrowser } from '../src/web.js';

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
