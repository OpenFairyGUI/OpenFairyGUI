import type {
	AtlasRasterBackend,
	AtlasRasterInput,
	AtlasRasterPipeline,
	AtlasRasterResolvedBuffer,
	PublishFileSystem,
	PublishSourceFileSystem,
} from '../../publish/contracts.js';
import {
	attachDirectAtlasController,
	type DirectAtlasRasterController,
	type DirectAtlasSpriteDrawSpec,
	type DirectRasterHandle,
} from '../../atlas/browser-fast-path.js';
import { throwIfPublishAborted } from '../../publish/concurrency.js';
import { validateSafeSvgSource } from '@openfairygui/core';
import { XMLParser } from 'fast-xml-parser';

type BrowserCanvas = OffscreenCanvas | HTMLCanvasElement;

interface BrowserContext {
	clearRect(x: number, y: number, width: number, height: number): void;
	drawImage(image: CanvasImageSource, dx: number, dy: number): void;
	drawImage(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number): void;
	drawImage(
		image: CanvasImageSource,
		sx: number,
		sy: number,
		sw: number,
		sh: number,
		dx: number,
		dy: number,
		dw: number,
		dh: number,
	): void;
	fillRect(x: number, y: number, width: number, height: number): void;
	getImageData(sx: number, sy: number, sw: number, sh: number): ImageData;
	putImageData(imageData: ImageData, dx: number, dy: number): void;
	rotate(angle: number): void;
	restore(): void;
	save(): void;
	translate(x: number, y: number): void;
	fillStyle: string | CanvasGradient | CanvasPattern;
	imageSmoothingEnabled?: boolean;
}

interface BrowserRaster {
	canvas: BrowserCanvas;
	width: number;
	height: number;
}

interface InternalDirectRasterHandle extends DirectRasterHandle {
	readonly raster: BrowserRaster;
	disposed: boolean;
}

function disposeBrowserRaster(raster: BrowserRaster | null | undefined): void {
	if (!raster) return;
	try {
		(raster.canvas as { width: number; height: number }).width = 0;
		(raster.canvas as { width: number; height: number }).height = 0;
	} catch {
		// Read-only stub canvases in unit tests may ignore dimension resets.
	}
}

function wrapDirectRasterHandle(raster: BrowserRaster): InternalDirectRasterHandle {
	const handle: InternalDirectRasterHandle = {
		raster,
		width: raster.width,
		height: raster.height,
		byteSize: raster.width * raster.height * 4,
		disposed: false,
		dispose() {
			if (this.disposed) return;
			this.disposed = true;
			disposeBrowserRaster(this.raster);
		},
	};
	return handle;
}

function isDirectRasterHandle(value: unknown): value is InternalDirectRasterHandle {
	return (
		typeof value === 'object' &&
		value !== null &&
		'raster' in value &&
		'dispose' in value &&
		typeof (value as { dispose?: unknown }).dispose === 'function'
	);
}

const MAX_RASTER_DIMENSION = 16_384;
const MAX_RASTER_PIXELS = 16_777_216;
const MAX_SVG_DIMENSION = MAX_RASTER_DIMENSION;
const MAX_SVG_PIXELS = MAX_RASTER_PIXELS;

export class BrowserDecodeCapabilityError extends Error {
	public constructor(message: string) {
		super(message);
		this.name = 'BrowserDecodeCapabilityError';
	}
}

type ParsedSvgEntry = Record<string, unknown> & { ':@'?: Record<string, unknown> };

function unsafeSvg(message: string): never {
	throw new Error(`publishBrowser: unsafe SVG input (${message}).`);
}

function svgLocalName(name: string): string {
	return name.split(':').at(-1)!.toLowerCase();
}

function parseSvgLength(value: unknown, name: string): number | undefined {
	if (value === undefined) return undefined;
	const match = String(value).match(/^\s*(?:\d+(?:\.\d+)?|\.\d+)(?:px)?\s*$/iu);
	if (!match) unsafeSvg(`${name} must use a finite pixel value`);
	const parsed = Number.parseFloat(match[0]);
	if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_SVG_DIMENSION) {
		unsafeSvg(`${name} exceeds the supported dimensions`);
	}
	return parsed;
}

function validateSvg(bytes: Uint8Array): string {
	try {
		const source = validateSafeSvgSource(bytes);
		validateSvgDimensions(source);
		return source;
	} catch (error) {
		unsafeSvg(error instanceof Error ? error.message : String(error));
	}
}

function validateSvgDimensions(source: string): void {
	const parsed = new XMLParser({
		preserveOrder: true,
		ignoreAttributes: false,
		attributeNamePrefix: '',
		parseAttributeValue: false,
		parseTagValue: false,
		processEntities: false,
		trimValues: false,
	}).parse(source) as ParsedSvgEntry[];
	const roots = parsed.flatMap((entry) =>
		Object.keys(entry)
			.filter((name) => name !== ':@' && !name.startsWith('#') && !name.startsWith('?'))
			.map((name) => ({ entry, name })),
	);
	if (roots.length !== 1 || svgLocalName(roots[0]!.name) !== 'svg') unsafeSvg('a single <svg> root is required');
	const root = roots[0]!.entry;
	const attributes = root[':@'] ?? {};
	const width = parseSvgLength(attributes.width, 'width');
	const height = parseSvgLength(attributes.height, 'height');
	let viewBoxWidth: number | undefined;
	let viewBoxHeight: number | undefined;
	if (attributes.viewBox !== undefined) {
		const viewBox = String(attributes.viewBox)
			.trim()
			.split(/[\s,]+/u)
			.map(Number);
		if (
			viewBox.length !== 4 ||
			viewBox.some((value) => !Number.isFinite(value)) ||
			viewBox[2]! <= 0 ||
			viewBox[3]! <= 0
		) {
			unsafeSvg('viewBox must contain four finite values with positive dimensions');
		}
		viewBoxWidth = viewBox[2];
		viewBoxHeight = viewBox[3];
		if (viewBoxWidth > MAX_SVG_DIMENSION || viewBoxHeight > MAX_SVG_DIMENSION)
			unsafeSvg('viewBox exceeds the supported dimensions');
	}
	const rasterWidth = width ?? viewBoxWidth ?? 300;
	const rasterHeight = height ?? viewBoxHeight ?? 150;
	if (rasterWidth * rasterHeight > MAX_SVG_PIXELS) unsafeSvg('pixel count exceeds the supported limit');
}

function getBrowserContext(canvas: BrowserCanvas): BrowserContext {
	const context = canvas.getContext('2d');
	if (!context) throw new Error('publishBrowser: a 2D canvas context is unavailable.');
	return context as unknown as BrowserContext;
}

function createBrowserCanvas(width: number, height: number): BrowserCanvas {
	if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
	if (typeof globalThis.document === 'undefined') {
		throw new Error('publishBrowser: OffscreenCanvas or a DOM canvas is required for atlas PNG generation.');
	}
	const canvas = globalThis.document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	return canvas;
}

export function assertBrowserImageSupport(): void {
	if (typeof createImageBitmap !== 'function') {
		throw new Error('publishBrowser: createImageBitmap is required for atlas PNG generation.');
	}
	if (typeof OffscreenCanvas === 'undefined' && typeof globalThis.document === 'undefined') {
		throw new Error('publishBrowser: OffscreenCanvas or a DOM canvas is required for atlas PNG generation.');
	}
}

function createRaster(
	width: number,
	height: number,
	background?: { r: number; g: number; b: number; alpha: number },
): BrowserRaster {
	const canvas = createBrowserCanvas(width, height);
	const context = getBrowserContext(canvas);
	context.clearRect(0, 0, width, height);
	if (background && background.alpha > 0) {
		context.fillStyle = `rgba(${background.r}, ${background.g}, ${background.b}, ${background.alpha})`;
		context.fillRect(0, 0, width, height);
	}
	return { canvas, width, height };
}

function imageMimeType(path: string): string {
	if (/\.svg$/iu.test(path)) return 'image/svg+xml';
	if (/\.jpe?g$/iu.test(path)) return 'image/jpeg';
	if (/\.webp$/iu.test(path)) return 'image/webp';
	if (/\.gif$/iu.test(path)) return 'image/gif';
	return 'image/png';
}

function imageMimeTypeFromBytes(bytes: Uint8Array): string {
	if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
	if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
	if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return 'image/webp';
	return 'image/png';
}

async function canvasToPng(canvas: BrowserCanvas): Promise<Uint8Array> {
	let blob: Blob;
	if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
		blob = await canvas.convertToBlob({ type: 'image/png' });
	} else {
		blob = await new Promise<Blob>((resolve, reject) => {
			(canvas as HTMLCanvasElement).toBlob((value) => {
				if (value) resolve(value);
				else reject(new Error('publishBrowser: canvas PNG encoding failed.'));
			}, 'image/png');
		});
	}
	return new Uint8Array(await blob.arrayBuffer());
}

function assertBrowserRasterDimensions(width: number, height: number): void {
	if (
		!Number.isFinite(width) ||
		!Number.isFinite(height) ||
		width <= 0 ||
		height <= 0 ||
		width > MAX_RASTER_DIMENSION ||
		height > MAX_RASTER_DIMENSION ||
		width * height > MAX_RASTER_PIXELS
	) {
		throw new Error(
			`publishBrowser: image dimensions ${width}x${height} exceed supported browser raster limits (${MAX_RASTER_PIXELS} pixels).`,
		);
	}
}

async function decodeRaster(bytes: Uint8Array, mimeType: string): Promise<BrowserRaster> {
	if (typeof createImageBitmap !== 'function') {
		throw new BrowserDecodeCapabilityError(
			'publishBrowser: createImageBitmap is required for atlas PNG generation.',
		);
	}
	let payloadBytes = bytes.slice();
	if (mimeType === 'image/svg+xml') {
		const sanitizedSource = validateSvg(payloadBytes);
		payloadBytes = new TextEncoder().encode(sanitizedSource);
	}
	const blob = new Blob([payloadBytes.buffer as ArrayBuffer], { type: mimeType });
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(blob);
	} catch (error) {
		if (mimeType !== 'image/svg+xml') throw error;
		return decodeSvgWithDom(blob);
	}
	try {
		assertBrowserRasterDimensions(bitmap.width, bitmap.height);
		const raster = createRaster(bitmap.width, bitmap.height);
		getBrowserContext(raster.canvas).drawImage(bitmap, 0, 0);
		return raster;
	} finally {
		bitmap.close();
	}
}

export async function validateBrowserImageSource(bytes: Uint8Array, path: string): Promise<void> {
	await decodeRaster(bytes, imageMimeType(path));
}

async function decodeSvgWithDom(blob: Blob): Promise<BrowserRaster> {
	if (
		typeof globalThis.Image !== 'function' ||
		typeof globalThis.URL?.createObjectURL !== 'function' ||
		typeof globalThis.URL?.revokeObjectURL !== 'function'
	) {
		throw new BrowserDecodeCapabilityError(
			'publishBrowser: createImageBitmap rejected SVG and DOM image decoding is unavailable.',
		);
	}
	const url = globalThis.URL.createObjectURL(blob);
	try {
		const image = new globalThis.Image();
		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve();
			image.onerror = () => reject(new Error('publishBrowser: DOM image decoding failed for SVG.'));
			image.src = url;
		});
		const width = image.naturalWidth || image.width;
		const height = image.naturalHeight || image.height;
		if (
			!Number.isFinite(width) ||
			!Number.isFinite(height) ||
			width <= 0 ||
			height <= 0 ||
			width > MAX_SVG_DIMENSION ||
			height > MAX_SVG_DIMENSION ||
			width * height > MAX_SVG_PIXELS
		)
			unsafeSvg('decoded dimensions exceed the supported limit');
		const raster = createRaster(width, height);
		getBrowserContext(raster.canvas).drawImage(image, 0, 0);
		return raster;
	} finally {
		globalThis.URL.revokeObjectURL(url);
	}
}

class BrowserImagePipeline implements AtlasRasterPipeline {
	private rawOutput = false;

	constructor(
		private raster: Promise<BrowserRaster>,
		private readonly decode: (bytes: Uint8Array) => Promise<BrowserRaster>,
		private readonly write: (path: string, data: Uint8Array) => Promise<void>,
	) {}

	ensureAlpha(): this {
		return this;
	}

	removeAlpha(): this {
		this.raster = this.raster.then((source) => {
			const context = getBrowserContext(source.canvas);
			const image = context.getImageData(0, 0, source.width, source.height);
			for (let index = 3; index < image.data.length; index += 4) image.data[index] = 255;
			context.putImageData(image, 0, 0);
			return source;
		});
		return this;
	}

	extractChannel(channel: 'alpha'): this {
		if (channel !== 'alpha') throw new Error(`publishBrowser: Unsupported channel "${channel}".`);
		this.raster = this.raster.then((source) => {
			const context = getBrowserContext(source.canvas);
			const image = context.getImageData(0, 0, source.width, source.height);
			for (let index = 0; index < image.data.length; index += 4) {
				const alpha = image.data[index + 3] ?? 0;
				image.data[index] = alpha;
				image.data[index + 1] = alpha;
				image.data[index + 2] = alpha;
				image.data[index + 3] = 255;
			}
			context.putImageData(image, 0, 0);
			return source;
		});
		return this;
	}

	joinChannel(images: Uint8Array[]): this {
		this.raster = Promise.all([this.raster, ...images.map((image) => this.decode(image))]).then(
			([source, ...channels]) => {
				const context = getBrowserContext(source.canvas);
				const image = context.getImageData(0, 0, source.width, source.height);
				for (const [channelIndex, channel] of channels.slice(0, 2).entries()) {
					const channelData = getBrowserContext(channel.canvas).getImageData(
						0,
						0,
						channel.width,
						channel.height,
					).data;
					for (let index = 0; index < image.data.length; index += 4) {
						image.data[index + channelIndex + 1] = channelData[index] ?? 0;
					}
				}
				context.putImageData(image, 0, 0);
				return source;
			},
		);
		return this;
	}

	resize(options: { width: number; height: number; fit?: 'fill' }): this {
		this.raster = this.raster.then((source) => {
			const target = createRaster(options.width, options.height);
			getBrowserContext(target.canvas).drawImage(source.canvas, 0, 0, options.width, options.height);
			return target;
		});
		return this;
	}

	raw(): this {
		this.rawOutput = true;
		return this;
	}

	extract(options: { left: number; top: number; width: number; height: number }): this {
		this.raster = this.raster.then((source) => {
			const target = createRaster(options.width, options.height);
			getBrowserContext(target.canvas).drawImage(
				source.canvas,
				options.left,
				options.top,
				options.width,
				options.height,
				0,
				0,
				options.width,
				options.height,
			);
			return target;
		});
		return this;
	}

	png(): this {
		this.rawOutput = false;
		return this;
	}

	rotate(angle: number): this {
		this.raster = this.raster.then((source) => {
			const normalized = ((angle % 360) + 360) % 360;
			if (normalized === 0) return source;
			if (normalized === 180) {
				const target = createRaster(source.width, source.height);
				const context = getBrowserContext(target.canvas);
				context.save();
				context.translate(source.width, source.height);
				context.rotate(Math.PI);
				context.drawImage(source.canvas, 0, 0);
				context.restore();
				return target;
			}
			const target = createRaster(source.height, source.width);
			const context = getBrowserContext(target.canvas);
			context.save();
			if (normalized === 270) {
				context.translate(0, source.width);
				context.rotate(-Math.PI / 2);
			} else {
				context.translate(source.height, 0);
				context.rotate(Math.PI / 2);
			}
			context.drawImage(source.canvas, 0, 0);
			context.restore();
			return target;
		});
		return this;
	}

	composite(inputs: Array<{ input: Uint8Array; left: number; top: number }>): this {
		this.raster = this.raster.then(async (target) => {
			const context = getBrowserContext(target.canvas);
			for (const input of inputs) {
				const source = await this.decode(input.input);
				context.drawImage(source.canvas, input.left, input.top);
			}
			return target;
		});
		return this;
	}

	async metadata(): Promise<{ width: number; height: number; channels: number; hasAlpha: boolean }> {
		const raster = await this.raster;
		return { width: raster.width, height: raster.height, channels: 4, hasAlpha: true };
	}

	async toBuffer(options: { resolveWithObject: true }): Promise<AtlasRasterResolvedBuffer>;
	async toBuffer(options?: { resolveWithObject?: false }): Promise<Uint8Array>;
	async toBuffer(options?: { resolveWithObject?: boolean }): Promise<Uint8Array | AtlasRasterResolvedBuffer> {
		const raster = await this.raster;
		if (options?.resolveWithObject) {
			const data = getBrowserContext(raster.canvas).getImageData(0, 0, raster.width, raster.height).data;
			return { data: new Uint8Array(data), info: { width: raster.width, height: raster.height, channels: 4 } };
		}
		if (this.rawOutput)
			return new Uint8Array(
				getBrowserContext(raster.canvas).getImageData(0, 0, raster.width, raster.height).data,
			);
		return canvasToPng(raster.canvas);
	}

	async toFile(path: string): Promise<void> {
		const raster = await this.raster;
		await this.write(path, await canvasToPng(raster.canvas));
	}
}

function drawSpriteDirect(
	context: BrowserContext,
	srcCanvas: BrowserCanvas,
	srcWidth: number,
	srcHeight: number,
	spec: DirectAtlasSpriteDrawSpec,
	atlasWidth: number,
	atlasHeight: number,
): void {
	const { x, y, width: w, height: h, rotated, clockwiseRotation, duplicatePadding } = spec;
	const hasTop = y > 0;
	const hasBottom = y + h < atlasHeight;
	const hasLeft = x > 0;
	const hasRight = x + w < atlasWidth;

	if (!rotated) {
		context.drawImage(srcCanvas, x, y);
		if (!duplicatePadding || w <= 0 || h <= 0) return;
		if (hasTop) context.drawImage(srcCanvas, 0, 0, w, 1, x, y - 1, w, 1);
		if (hasBottom) context.drawImage(srcCanvas, 0, h - 1, w, 1, x, y + h, w, 1);
		if (hasLeft) context.drawImage(srcCanvas, 0, 0, 1, h, x - 1, y, 1, h);
		if (hasRight) context.drawImage(srcCanvas, w - 1, 0, 1, h, x + w, y, 1, h);
		if (hasTop && hasLeft) context.drawImage(srcCanvas, 0, 0, 1, 1, x - 1, y - 1, 1, 1);
		if (hasTop && hasRight) context.drawImage(srcCanvas, w - 1, 0, 1, 1, x + w, y - 1, 1, 1);
		if (hasBottom && hasLeft) context.drawImage(srcCanvas, 0, h - 1, 1, 1, x - 1, y + h, 1, 1);
		if (hasBottom && hasRight) context.drawImage(srcCanvas, w - 1, h - 1, 1, 1, x + w, y + h, 1, 1);
		return;
	}

	const sw = srcWidth;
	const sh = srcHeight;
	if (clockwiseRotation) {
		// 90 degrees clockwise: (u, v) -> (-v, u) translated by (x + sh, y)
		context.save();
		context.translate(x + sh, y);
		context.rotate(Math.PI / 2);
		context.drawImage(srcCanvas, 0, 0);
		context.restore();
		if (!duplicatePadding || sw <= 0 || sh <= 0) return;
		if (hasTop) {
			context.save();
			context.translate(x + sh, y - 1);
			context.rotate(Math.PI / 2);
			context.drawImage(srcCanvas, 0, 0, 1, sh, 0, 0, 1, sh);
			context.restore();
		}
		if (hasBottom) {
			context.save();
			context.translate(x + sh, y + sw);
			context.rotate(Math.PI / 2);
			context.drawImage(srcCanvas, sw - 1, 0, 1, sh, 0, 0, 1, sh);
			context.restore();
		}
		if (hasLeft) {
			context.save();
			context.translate(x, y);
			context.rotate(Math.PI / 2);
			context.drawImage(srcCanvas, 0, sh - 1, sw, 1, 0, 0, sw, 1);
			context.restore();
		}
		if (hasRight) {
			context.save();
			context.translate(x + sh + 1, y);
			context.rotate(Math.PI / 2);
			context.drawImage(srcCanvas, 0, 0, sw, 1, 0, 0, sw, 1);
			context.restore();
		}
		if (hasTop && hasLeft) context.drawImage(srcCanvas, 0, sh - 1, 1, 1, x - 1, y - 1, 1, 1);
		if (hasTop && hasRight) context.drawImage(srcCanvas, 0, 0, 1, 1, x + sh, y - 1, 1, 1);
		if (hasBottom && hasLeft) context.drawImage(srcCanvas, sw - 1, sh - 1, 1, 1, x - 1, y + sw, 1, 1);
		if (hasBottom && hasRight) context.drawImage(srcCanvas, sw - 1, 0, 1, 1, x + sh, y + sw, 1, 1);
		return;
	}

	// 270 degrees clockwise (-90 degrees): (u, v) -> (v, -u) translated by (x, y + sw)
	context.save();
	context.translate(x, y + sw);
	context.rotate(-Math.PI / 2);
	context.drawImage(srcCanvas, 0, 0);
	context.restore();
	if (!duplicatePadding || sw <= 0 || sh <= 0) return;
	if (hasTop) {
		context.save();
		context.translate(x, y);
		context.rotate(-Math.PI / 2);
		context.drawImage(srcCanvas, sw - 1, 0, 1, sh, 0, 0, 1, sh);
		context.restore();
	}
	if (hasBottom) {
		context.save();
		context.translate(x, y + sw + 1);
		context.rotate(-Math.PI / 2);
		context.drawImage(srcCanvas, 0, 0, 1, sh, 0, 0, 1, sh);
		context.restore();
	}
	if (hasLeft) {
		context.save();
		context.translate(x - 1, y + sw);
		context.rotate(-Math.PI / 2);
		context.drawImage(srcCanvas, 0, 0, sw, 1, 0, 0, sw, 1);
		context.restore();
	}
	if (hasRight) {
		context.save();
		context.translate(x + sh, y + sw);
		context.rotate(-Math.PI / 2);
		context.drawImage(srcCanvas, 0, sh - 1, sw, 1, 0, 0, sw, 1);
		context.restore();
	}
	if (hasTop && hasLeft) context.drawImage(srcCanvas, sw - 1, 0, 1, 1, x - 1, y - 1, 1, 1);
	if (hasTop && hasRight) context.drawImage(srcCanvas, sw - 1, sh - 1, 1, 1, x + sh, y - 1, 1, 1);
	if (hasBottom && hasLeft) context.drawImage(srcCanvas, 0, 0, 1, 1, x - 1, y + sw, 1, 1);
	if (hasBottom && hasRight) context.drawImage(srcCanvas, 0, sh - 1, 1, 1, x + sh, y + sw, 1, 1);
}

function createDirectBrowserController(
	sourceFileSystem: PublishSourceFileSystem,
	outputFileSystem: PublishFileSystem,
): DirectAtlasRasterController {
	const decodeFromPath = async (
		filePath: string,
		signal?: AbortSignal,
		resizeSvgTo?: { width: number; height: number },
	): Promise<BrowserRaster> => {
		throwIfPublishAborted(signal);
		const bytes = await sourceFileSystem.readFileRaw(filePath);
		throwIfPublishAborted(signal);
		let raster = await decodeRaster(bytes, imageMimeType(filePath));
		if (resizeSvgTo && /\.svg$/iu.test(filePath) && resizeSvgTo.width > 0 && resizeSvgTo.height > 0) {
			const resized = createRaster(resizeSvgTo.width, resizeSvgTo.height);
			getBrowserContext(resized.canvas).drawImage(raster.canvas, 0, 0, resizeSvgTo.width, resizeSvgTo.height);
			disposeBrowserRaster(raster);
			raster = resized;
		}
		return raster;
	};

	const decodeFromBytes = async (bytes: Uint8Array, signal?: AbortSignal): Promise<BrowserRaster> => {
		throwIfPublishAborted(signal);
		return decodeRaster(bytes, imageMimeTypeFromBytes(bytes));
	};

	return {
		async probeImage(filePath, options) {
			const raster = await decodeFromPath(filePath, options?.signal, options?.resizeSvgTo);
			const width = raster.width;
			const height = raster.height;
			if (options?.retainHandle) {
				return { width, height, hasAlpha: true, handle: wrapDirectRasterHandle(raster) };
			}
			disposeBrowserRaster(raster);
			return { width, height, hasAlpha: true };
		},

		async trimImage(source, originalWidth, originalHeight, signal) {
			throwIfPublishAborted(signal);
			const borrowedHandle = isDirectRasterHandle(source) && !source.disposed ? source : null;
			const raster = borrowedHandle
				? borrowedHandle.raster
				: typeof source === 'string'
					? await decodeFromPath(source, signal)
					: null;
			if (!raster) {
				throw new Error('publishBrowser: trimImage requires a valid raster source.');
			}
			try {
				throwIfPublishAborted(signal);
				const context = getBrowserContext(raster.canvas);
				const { data } = context.getImageData(0, 0, raster.width, raster.height);
				const width = raster.width;
				const height = raster.height;
				let minX = width;
				let minY = height;
				let maxX = -1;
				let maxY = -1;

				for (let y = 0; y < height; y += 1) {
					for (let x = 0; x < width; x += 1) {
						const alphaIndex = (y * width + x) * 4 + 3;
						if ((data[alphaIndex] ?? 0) === 0) continue;
						if (x < minX) minX = x;
						if (y < minY) minY = y;
						if (x > maxX) maxX = x;
						if (y > maxY) maxY = y;
					}
				}

				if (maxX < minX || maxY < minY) {
					if (borrowedHandle) borrowedHandle.dispose();
					else disposeBrowserRaster(raster);
					return {
						handle: null,
						width: 0,
						height: 0,
						offsetX: 0,
						offsetY: 0,
						originalWidth,
						originalHeight,
					};
				}

				const trimmedWidth = maxX - minX + 1;
				const trimmedHeight = maxY - minY + 1;
				if (minX === 0 && minY === 0 && trimmedWidth === width && trimmedHeight === height) {
					// Already tightly bounded: keep this raster directly without copying or PNG round-trips.
					const handle = borrowedHandle ?? wrapDirectRasterHandle(raster);
					return {
						handle,
						width: trimmedWidth,
						height: trimmedHeight,
						offsetX: 0,
						offsetY: 0,
						originalWidth,
						originalHeight,
					};
				}

				const cropped = createRaster(trimmedWidth, trimmedHeight);
				const croppedCtx = getBrowserContext(cropped.canvas);
				croppedCtx.imageSmoothingEnabled = false;
				croppedCtx.drawImage(
					raster.canvas,
					minX,
					minY,
					trimmedWidth,
					trimmedHeight,
					0,
					0,
					trimmedWidth,
					trimmedHeight,
				);
				if (borrowedHandle) borrowedHandle.dispose();
				else disposeBrowserRaster(raster);
				return {
					handle: wrapDirectRasterHandle(cropped),
					width: trimmedWidth,
					height: trimmedHeight,
					offsetX: minX,
					offsetY: minY,
					originalWidth,
					originalHeight,
				};
			} catch (error) {
				if (borrowedHandle) borrowedHandle.dispose();
				else disposeBrowserRaster(raster);
				throw error;
			}
		},

		async composeAtlasPage(input) {
			throwIfPublishAborted(input.signal);
			const atlas = createRaster(input.width, input.height);
			try {
				const context = getBrowserContext(atlas.canvas);
				context.imageSmoothingEnabled = false;

				for (const spec of input.sprites) {
					throwIfPublishAborted(input.signal);
					if (spec.width <= 0 || spec.height <= 0) continue;
					if (isDirectRasterHandle(spec.source) && !spec.source.disposed) {
						try {
							drawSpriteDirect(
								context,
								spec.source.raster.canvas,
								spec.source.width,
								spec.source.height,
								spec,
								input.width,
								input.height,
							);
						} finally {
							spec.source.dispose();
						}
						continue;
					}
					let decoded =
						spec.source instanceof Uint8Array
							? await decodeFromBytes(spec.source, input.signal)
							: typeof spec.source === 'string'
								? await decodeFromPath(spec.source, input.signal, spec.resizeSvgTo)
								: null;
					if (!decoded) continue;
					try {
						if (
							spec.cropRect &&
							(spec.cropRect.x !== 0 ||
								spec.cropRect.y !== 0 ||
								spec.cropRect.width !== decoded.width ||
								spec.cropRect.height !== decoded.height)
						) {
							const cropped = createRaster(spec.cropRect.width, spec.cropRect.height);
							const croppedCtx = getBrowserContext(cropped.canvas);
							croppedCtx.imageSmoothingEnabled = false;
							croppedCtx.drawImage(
								decoded.canvas,
								spec.cropRect.x,
								spec.cropRect.y,
								spec.cropRect.width,
								spec.cropRect.height,
								0,
								0,
								spec.cropRect.width,
								spec.cropRect.height,
							);
							disposeBrowserRaster(decoded);
							decoded = cropped;
						}
						drawSpriteDirect(
							context,
							decoded.canvas,
							decoded.width,
							decoded.height,
							spec,
							input.width,
							input.height,
						);
					} finally {
						disposeBrowserRaster(decoded);
					}
				}

				throwIfPublishAborted(input.signal);
				if (input.alphaOutputFile) {
					const imageData = context.getImageData(0, 0, input.width, input.height);
					const alphaRaster = createRaster(input.width, input.height);
					try {
						const alphaCtx = getBrowserContext(alphaRaster.canvas);
						const alphaImageData = alphaCtx.getImageData(0, 0, input.width, input.height);
						const rgbPixels = imageData.data;
						const alphaPixels = alphaImageData.data;
						for (let index = 0; index < rgbPixels.length; index += 4) {
							const alpha = rgbPixels[index + 3] ?? 0;
							rgbPixels[index + 3] = 255;
							alphaPixels[index] = alpha;
							alphaPixels[index + 1] = alpha;
							alphaPixels[index + 2] = alpha;
							alphaPixels[index + 3] = 255;
						}
						context.putImageData(imageData, 0, 0);
						alphaCtx.putImageData(alphaImageData, 0, 0);

						throwIfPublishAborted(input.signal);
						await outputFileSystem.writeFileRaw(input.outputFile, await canvasToPng(atlas.canvas));
						throwIfPublishAborted(input.signal);
						await outputFileSystem.writeFileRaw(
							input.alphaOutputFile,
							await canvasToPng(alphaRaster.canvas),
						);
					} finally {
						disposeBrowserRaster(alphaRaster);
					}
				} else {
					await outputFileSystem.writeFileRaw(input.outputFile, await canvasToPng(atlas.canvas));
				}
			} finally {
				disposeBrowserRaster(atlas);
			}
		},

		async writeDirectSingleImage(input) {
			throwIfPublishAborted(input.signal);
			const borrowed = isDirectRasterHandle(input.handle) && !input.handle.disposed ? input.handle : null;
			const decoded = borrowed
				? borrowed.raster
				: await decodeFromPath(input.filePath, input.signal, input.resizeSvgTo);
			try {
				throwIfPublishAborted(input.signal);
				if (input.atlasWidth === input.sourceWidth && input.atlasHeight === input.sourceHeight) {
					await outputFileSystem.writeFileRaw(input.outputFile, await canvasToPng(decoded.canvas));
					return;
				}
				const target = createRaster(input.atlasWidth, input.atlasHeight);
				try {
					const context = getBrowserContext(target.canvas);
					context.imageSmoothingEnabled = false;
					context.drawImage(decoded.canvas, 0, 0);
					throwIfPublishAborted(input.signal);
					await outputFileSystem.writeFileRaw(input.outputFile, await canvasToPng(target.canvas));
				} finally {
					disposeBrowserRaster(target);
				}
			} finally {
				if (borrowed) borrowed.dispose();
				else disposeBrowserRaster(decoded);
			}
		},

		async extractPixelHitTest(filePath, signal) {
			const decoded = await decodeFromPath(filePath, signal);
			try {
				if (!decoded.width || !decoded.height) return null;
				const resizedWidth = Math.max(1, Math.floor(decoded.width / 2));
				const resizedHeight = Math.max(1, Math.floor(decoded.height / 2));
				const resized = createRaster(resizedWidth, resizedHeight);
				try {
					const context = getBrowserContext(resized.canvas);
					context.drawImage(decoded.canvas, 0, 0, resizedWidth, resizedHeight);
					throwIfPublishAborted(signal);
					const { data } = context.getImageData(0, 0, resizedWidth, resizedHeight);
					const pixelCount = resizedWidth * resizedHeight;
					const maskBytes = new Uint8Array(Math.ceil(pixelCount / 8));
					let byteValue = 0;
					let bitIndex = 0;
					let maskIndex = 0;
					for (let pixel = 0; pixel < pixelCount; pixel += 1) {
						const alpha = data[pixel * 4 + 3] ?? 0;
						if (alpha > 10) byteValue |= 1 << bitIndex;
						bitIndex += 1;
						if (bitIndex === 8) {
							maskBytes[maskIndex++] = byteValue;
							bitIndex = 0;
							byteValue = 0;
						}
					}
					if (bitIndex !== 0) maskBytes[maskIndex] = byteValue;
					return { pixelWidth: resizedWidth, scaleDenominator: 2, pixels: maskBytes };
				} finally {
					disposeBrowserRaster(resized);
				}
			} finally {
				disposeBrowserRaster(decoded);
			}
		},

		async validateJtaFrame(raw, signal) {
			const decoded = await decodeFromBytes(raw, signal);
			disposeBrowserRaster(decoded);
		},
	};
}

export function createBrowserImageEncoder(
	sourceFileSystem: PublishSourceFileSystem,
	outputFileSystem: PublishFileSystem,
): AtlasRasterBackend {
	const decode = (bytes: Uint8Array) => decodeRaster(bytes, imageMimeTypeFromBytes(bytes));
	const encoder: AtlasRasterBackend = (input: AtlasRasterInput): BrowserImagePipeline => {
		const raster =
			typeof input === 'string'
				? sourceFileSystem.readFileRaw(input).then((bytes) => decodeRaster(bytes, imageMimeType(input)))
				: input instanceof Uint8Array
					? decode(input)
					: Promise.resolve(createRaster(input.create.width, input.create.height, input.create.background));
		return new BrowserImagePipeline(raster, decode, outputFileSystem.writeFileRaw);
	};
	return attachDirectAtlasController(encoder, createDirectBrowserController(sourceFileSystem, outputFileSystem));
}
