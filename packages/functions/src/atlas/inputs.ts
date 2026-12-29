import type { Document, FontResource, ILogger, ImageResource, MovieClipResource, Package } from '@openfairygui/core';
import type { AtlasOptions } from '../atlas.js';
import type { AtlasRasterBackend, AtlasRasterInput, AtlasRasterResolvedBuffer } from '../publish/contracts.js';
import {
	DEFAULT_BROWSER_DECODE_MEMORY_BUDGET_BYTES,
	isPublishAbortedError,
	throwIfPublishAborted,
} from '../publish/concurrency.js';
import {
	isFontResource,
	isImageResource,
	isMovieClipResource,
	resolveFontPath,
	resolveImageFileName,
	resolveImagePath,
	resolveMovieClipPath,
} from '../publish/package-context.js';
import { getDirectAtlasController, type DirectRasterHandle } from './browser-fast-path.js';
import { parseFntSource } from './font.js';
import { prepareJtaForPublish, type PreparedJtaData } from './jta.js';

/** Trim info for a single image. */
interface TrimInfo {
	/** Trimmed pixel data (PNG). */
	buffer: Uint8Array;
	/** Trimmed width. */
	width: number;
	/** Trimmed height. */
	height: number;
	/** Offset from original left edge. */
	offsetX: number;
	/** Offset from original top edge. */
	offsetY: number;
	/** Original width before trim. */
	originalWidth: number;
	/** Original height before trim. */
	originalHeight: number;
}

export type PackageResource = ReturnType<Package['listResources']>[number];
export type PackableResource = ImageResource | MovieClipResource | FontResource;
export type PackInputResource = ImageResource | MovieClipResource;

export function getPublishedItemId(
	resource: PackageResource,
	publishedResources?: ReadonlyMap<PackageResource, string>,
): string {
	return publishedResources?.get(resource) ?? resource.getId();
}

/**
 * Trim transparent edges from an image using the host raster backend.
 * Returns the trimmed buffer, dimensions, and offsets.
 * Falls back to the original image if trim fails (e.g. no alpha channel, no transparent edges).
 */
async function _trimImage(
	encoder: AtlasRasterBackend,
	input: AtlasRasterInput,
	originalWidth: number,
	originalHeight: number,
): Promise<TrimInfo> {
	try {
		const trimResult = await encoder(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
		if (!isResolvedBuffer(trimResult)) {
			throw new Error('atlas: encoder raw alpha trim did not return resolved metadata.');
		}
		const { data, info } = trimResult;
		const width = info.width;
		const height = info.height;
		const channels = info.channels || 4;
		let minX = width;
		let minY = height;
		let maxX = -1;
		let maxY = -1;

		for (let y = 0; y < height; y += 1) {
			for (let x = 0; x < width; x += 1) {
				const alphaIndex = (y * width + x) * channels + 3;
				if ((data[alphaIndex] ?? 0) === 0) continue;
				if (x < minX) minX = x;
				if (y < minY) minY = y;
				if (x > maxX) maxX = x;
				if (y > maxY) maxY = y;
			}
		}

		if (maxX < minX || maxY < minY) {
			return {
				buffer: new Uint8Array(0),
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
		const buffer = await encoder(input)
			.extract({
				left: minX,
				top: minY,
				width: trimmedWidth,
				height: trimmedHeight,
			})
			.toBuffer();

		return {
			buffer,
			width: trimmedWidth,
			height: trimmedHeight,
			offsetX: minX,
			offsetY: minY,
			originalWidth,
			originalHeight,
		};
	} catch {
		// Trim failed (e.g. JPEG without alpha, nothing to trim) — return original
		const buf = await encoder(input).png().toBuffer();
		return {
			buffer: buf,
			width: originalWidth,
			height: originalHeight,
			offsetX: 0,
			offsetY: 0,
			originalWidth,
			originalHeight,
		};
	}
}

/**
 * Resolve an ImageResource to its actual file path on disk.
 */
export type InputItem = {
	id: string;
	width: number;
	height: number;
	originalWidth: number;
	originalHeight: number;
	offsetX: number;
	offsetY: number;
	resource: PackInputResource;
	trimBuffer?: Uint8Array;
	rasterizedBuffer?: Uint8Array;
	/** In-memory browser raster handle retained until atlas compositing finishes (0 PNG round-trips). */
	directHandle?: DirectRasterHandle;
	/** Target SVG raster dimensions preserved if `directHandle` is spilled due to memory budget. */
	resizeSvgTo?: { width: number; height: number };
	sourceKind: 'image' | 'movieclip-frame';
};

export interface RetainedHandleBudget {
	remainingBytes: number;
}

export function createRetainedHandleBudget(
	maxBytes = DEFAULT_BROWSER_DECODE_MEMORY_BUDGET_BYTES,
): RetainedHandleBudget {
	return { remainingBytes: maxBytes };
}

export interface StandaloneAtlasGroup {
	resource: PackInputResource;
	branchName: string;
	branchOrdinal: number;
	sizeMode: 'default' | 'npot' | 'multipleOf4';
	inputs: InputItem[];
}

export interface PagedAtlasGroup {
	pageIndex: number;
	branchName: string;
	branchOrdinal: number;
	inputs: InputItem[];
}

export function resolveMovieClipSourcePath(resource: MovieClipResource, pkg: Package, basePath: string): string {
	return resolveMovieClipPath(resource, pkg, basePath);
}

export async function prepareMovieClipResource(
	resource: MovieClipResource,
	pkg: Package,
	encoder: AtlasRasterBackend | undefined,
	basePath: string,
	readFileRaw: (path: string) => Promise<Uint8Array>,
	signal?: AbortSignal,
): Promise<PreparedJtaData> {
	throwIfPublishAborted(signal);
	const filePath = resolveMovieClipSourcePath(resource, pkg, basePath);
	let raw: Uint8Array;
	try {
		raw = await readFileRaw(filePath);
	} catch (error) {
		if (isPublishAbortedError(error, signal)) throw error;
		throw new Error(`atlas: Could not read MovieClip "${filePath}".`, { cause: error });
	}

	try {
		return await prepareJtaForPublish(raw, encoder, filePath, signal);
	} catch (error) {
		if (isPublishAbortedError(error, signal)) throw error;
		if (error instanceof Error && error.message.startsWith('atlas:')) throw error;
		const detail = error instanceof Error ? ` ${error.message}` : '';
		throw new Error(`atlas: Could not parse MovieClip "${filePath}".${detail}`, { cause: error });
	}
}

/** Collect a single ImageResource into an InputItem (browser fast path uses 0 intermediate PNG round-trips). */
export async function prepareImageInput(
	resource: ImageResource,
	pkg: Package,
	encoder: AtlasRasterBackend | undefined,
	options: AtlasOptions,
	doTrim: boolean,
	logger: ILogger,
	retainedBudget?: RetainedHandleBudget,
): Promise<{ item: InputItem; resolvedSize?: { width: number; height: number } } | null> {
	throwIfPublishAborted(options.signal);
	let origW = resource.getWidth() ?? 0;
	let origH = resource.getHeight() ?? 0;
	const declaredWidth = origW;
	const declaredHeight = origH;
	let resolvedSize: { width: number; height: number } | undefined;
	let sourceHasAlpha = false;
	let rasterizedBuffer: Uint8Array | undefined;
	let directHandle: DirectRasterHandle | undefined;
	const direct = getDirectAtlasController(encoder);
	const willTrim = doTrim && !resource.getDisableTrim?.();

	if (direct && options.basePath) {
		const filePath = resolveImagePath(resource, pkg, options.basePath);
		const isSvg = /\.svg$/i.test(resolveImageFileName(resource));
		const resizeSvgTo =
			isSvg && declaredWidth > 0 && declaredHeight > 0
				? { width: declaredWidth, height: declaredHeight }
				: undefined;
		const estimatedBytes = Math.max(1, (declaredWidth || 256) * (declaredHeight || 256) * 4);
		// Retain during probe when trimming immediately (trimImage disposes the raw handle), or when within budget.
		const shouldRetain = willTrim || !retainedBudget || retainedBudget.remainingBytes >= estimatedBytes;
		try {
			const probed = await direct.probeImage(filePath, {
				resizeSvgTo,
				retainHandle: shouldRetain,
				signal: options.signal,
			});
			if (origW === 0 || origH === 0) {
				origW = probed.width ?? 0;
				origH = probed.height ?? 0;
				resolvedSize = { width: origW, height: origH };
			}
			sourceHasAlpha = probed.hasAlpha;
			directHandle = probed.handle;
			if (directHandle && !willTrim && retainedBudget) {
				if (retainedBudget.remainingBytes >= directHandle.byteSize) {
					retainedBudget.remainingBytes -= directHandle.byteSize;
				} else {
					directHandle.dispose();
					directHandle = undefined;
				}
			}
		} catch (error) {
			if (isPublishAbortedError(error, options.signal)) throw error;
			if (options.strictOutput) {
				const detail =
					error instanceof Error && error.message.startsWith('publishBrowser:') ? ` ${error.message}` : '';
				throw new Error(`atlas: Could not read image "${filePath}".${detail}`, { cause: error });
			}
			if (origW === 0 || origH === 0) {
				logger.warn(`atlas: Could not read image "${filePath}", skipping.`);
				return null;
			}
		}

		if (origW <= 0 || origH <= 0) {
			directHandle?.dispose();
			return null;
		}

		let packW = origW;
		let packH = origH;
		let offX = 0;
		let offY = 0;
		let trimBuf: Uint8Array | undefined;

		if (willTrim && sourceHasAlpha) {
			try {
				const trimResult = await direct.trimImage(directHandle ?? filePath, origW, origH, options.signal);
				packW = trimResult.width;
				packH = trimResult.height;
				offX = trimResult.offsetX;
				offY = trimResult.offsetY;
				if (!trimResult.handle) {
					// Fully transparent image trimmed to empty rect.
					directHandle = undefined;
					trimBuf = new Uint8Array(0);
				} else if (retainedBudget) {
					if (retainedBudget.remainingBytes >= trimResult.handle.byteSize) {
						retainedBudget.remainingBytes -= trimResult.handle.byteSize;
						directHandle = trimResult.handle;
					} else {
						// Exceeds retained RGBA budget: release handle immediately and re-crop on demand during compose.
						trimResult.handle.dispose();
						directHandle = undefined;
					}
				} else {
					directHandle = trimResult.handle;
				}
			} catch (error) {
				directHandle = undefined;
				if (isPublishAbortedError(error, options.signal)) throw error;
				logger.warn(`atlas: Could not trim "${filePath}", using original.`);
			}
		} else if (directHandle && willTrim && retainedBudget) {
			// Trimming was skipped (e.g. no alpha); still enforce retained handle budget.
			if (retainedBudget.remainingBytes >= directHandle.byteSize) {
				retainedBudget.remainingBytes -= directHandle.byteSize;
			} else {
				directHandle.dispose();
				directHandle = undefined;
			}
		}

		return {
			item: {
				id: getPublishedItemId(resource, options.publishResources),
				width: packW,
				height: packH,
				originalWidth: origW,
				originalHeight: origH,
				offsetX: offX,
				offsetY: offY,
				resource,
				trimBuffer: trimBuf,
				directHandle,
				resizeSvgTo,
				sourceKind: 'image',
			},
			resolvedSize,
		};
	}

	if (encoder && options.basePath) {
		const filePath = resolveImagePath(resource, pkg, options.basePath);
		try {
			const metadata = await encoder(filePath).metadata();
			if (origW === 0 || origH === 0) {
				origW = metadata.width ?? 0;
				origH = metadata.height ?? 0;
				resolvedSize = { width: origW, height: origH };
			}
			sourceHasAlpha = metadata.hasAlpha === true || metadata.channels === 4;
			if (/\.svg$/i.test(resolveImageFileName(resource)) && declaredWidth > 0 && declaredHeight > 0) {
				rasterizedBuffer = await encoder(filePath)
					.resize({ width: declaredWidth, height: declaredHeight, fit: 'fill' })
					.png()
					.toBuffer();
				sourceHasAlpha = true;
			}
		} catch (error) {
			if (isPublishAbortedError(error, options.signal)) throw error;
			if (options.strictOutput) {
				const detail =
					error instanceof Error && error.message.startsWith('publishBrowser:') ? ` ${error.message}` : '';
				throw new Error(`atlas: Could not read image "${filePath}".${detail}`, { cause: error });
			}
			if (origW === 0 || origH === 0) {
				logger.warn(`atlas: Could not read image "${filePath}", skipping.`);
				return null;
			}
		}
	}

	if (origW <= 0 || origH <= 0) return null;

	let packW = origW,
		packH = origH,
		offX = 0,
		offY = 0;
	let trimBuf: Uint8Array | undefined;

	if (doTrim && !resource.getDisableTrim?.() && sourceHasAlpha && options.basePath && encoder) {
		const filePath = resolveImagePath(resource, pkg, options.basePath);
		try {
			const trimResult = await _trimImage(encoder, rasterizedBuffer ?? filePath, origW, origH);
			packW = trimResult.width;
			packH = trimResult.height;
			offX = trimResult.offsetX;
			offY = trimResult.offsetY;
			trimBuf = trimResult.buffer;
		} catch (error) {
			if (isPublishAbortedError(error, options.signal)) throw error;
			logger.warn(`atlas: Could not trim "${filePath}", using original.`);
		}
	}

	return {
		item: {
			id: getPublishedItemId(resource, options.publishResources),
			width: packW,
			height: packH,
			originalWidth: origW,
			originalHeight: origH,
			offsetX: offX,
			offsetY: offY,
			resource,
			trimBuffer: trimBuf,
			rasterizedBuffer,
			sourceKind: 'image',
		},
		resolvedSize,
	};
}

/** Collect a single ImageResource into the inputs array. */
export async function collectImage(
	resource: ImageResource,
	pkg: Package,
	inputs: InputItem[],
	encoder: AtlasRasterBackend | undefined,
	options: AtlasOptions,
	doTrim: boolean,
	logger: ILogger,
	retainedBudget?: RetainedHandleBudget,
): Promise<void> {
	const prepared = await prepareImageInput(resource, pkg, encoder, options, doTrim, logger, retainedBudget);
	if (!prepared) return;
	if (prepared.resolvedSize) {
		resource.setWidth(prepared.resolvedSize.width);
		resource.setHeight(prepared.resolvedSize.height);
	}
	inputs.push(prepared.item);
}

/** Collect MovieClip frame textures from a .jta file into the inputs array. */
export async function collectMovieClipFrames(
	doc: Document,
	resource: MovieClipResource,
	pkg: Package,
	inputs: InputItem[],
	encoder: AtlasRasterBackend | undefined,
	options: AtlasOptions,
	logger: ILogger,
): Promise<void> {
	if (!options.basePath || !options.readFileRaw) {
		if (options.strictOutput) {
			throw new Error(
				`atlas: MovieClip "${resource.getId()}" requires basePath and readFileRaw for complete raster output.`,
			);
		}
		return;
	}
	if (!encoder && options.strictOutput) {
		throw new Error(`atlas: MovieClip "${resource.getId()}" requires an encoder for complete raster output.`);
	}

	const mcId = getPublishedItemId(resource, options.publishResources);
	const filePath = resolveMovieClipSourcePath(resource, pkg, options.basePath);

	try {
		const jta =
			options.preparedMovieClips?.get(resource) ??
			(await prepareMovieClipResource(resource, pkg, encoder, options.basePath, options.readFileRaw));
		for (const frame of resource.listFrames()) {
			resource.removeFrame(frame);
		}
		resource.setInterval(jta.meta.interval).setSwing(jta.meta.swing).setRepeatDelay(jta.meta.repeatDelay);
		const spriteIdByTextureIndex = new Map<number, string>();
		for (const texture of jta.referencedTextures) {
			if (texture.width <= 0 || texture.height <= 0) continue;
			const itemId = `${mcId}_${texture.firstFrameIndex}`;
			inputs.push({
				id: itemId,
				width: texture.width,
				height: texture.height,
				originalWidth: texture.width,
				originalHeight: texture.height,
				offsetX: 0,
				offsetY: 0,
				resource,
				trimBuffer: texture.buffer,
				sourceKind: 'movieclip-frame',
			});
			spriteIdByTextureIndex.set(texture.textureIndex, itemId);
		}

		for (let frameIndex = 0; frameIndex < jta.meta.frames.length; frameIndex += 1) {
			const meta = jta.meta.frames[frameIndex]!;
			const frame = doc.createMovieFrame(`${mcId}_${frameIndex}`);
			frame
				.setRectX(meta.offsetX)
				.setRectY(meta.offsetY)
				.setRectWidth(meta.width)
				.setRectHeight(meta.height)
				.setAddDelay(meta.addDelay)
				.setSpriteId(meta.textureIndex === -1 ? '' : (spriteIdByTextureIndex.get(meta.textureIndex) ?? ''));
			resource.addFrame(frame);
		}

		if (jta.meta.width > 0 && jta.meta.height > 0) {
			resource.setWidth(jta.meta.width);
			resource.setHeight(jta.meta.height);
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : `atlas: Could not parse MovieClip "${filePath}".`;
		if (options.strictOutput) throw error;
		logger.warn(`${message} Skipping frames.`);
	}
}

/** Collect a Bitmap Font's texture image, packed under the font's ID. */
export async function collectFontTexture(
	doc: Document,
	fontRes: FontResource,
	pkg: Package,
	options: AtlasOptions,
): Promise<void> {
	if (fontRes.isExternalFont()) return;

	// Parse .fnt file for glyph data (needed for binary encoding)
	// Bitmap fonts may reference individual glyph images without a textureId.
	if (options.readFileRaw && options.basePath) {
		const fntFile = resolveFontPath(fontRes, pkg, options.basePath);
		try {
			const fntData = await options.readFileRaw(fntFile);
			const fntParsed = parseFntSource(fntData);
			for (const glyph of fontRes.listGlyphs()) {
				fontRes.removeGlyph(glyph);
				glyph.dispose();
			}
			fontRes
				.setTtf(fntParsed.hasFace)
				.setTint(fntParsed.colored)
				.setAutoScale(fntParsed.resizable)
				.setHasChannel(fntParsed.hasChannel)
				.setFontSize(fntParsed.fontSize)
				.setXAdvance(fntParsed.xadvance)
				.setLineHeight(fntParsed.lineHeight);
			for (const item of fntParsed.glyphs) {
				const glyph = doc.createFontGlyph(`${fontRes.getId()}_${item.charId}`);
				glyph
					.setCharId(item.charId)
					.setChar(item.charId > 0 ? String.fromCodePoint(item.charId) : '')
					.setImg(item.img ?? '')
					.setX(item.x)
					.setY(item.y)
					.setXOffset(item.xoffset)
					.setYOffset(item.yoffset)
					.setWidth(item.width)
					.setHeight(item.height)
					.setAdvance(item.xadvance)
					.setLineHeight(fntParsed.lineHeight)
					.setChannel(item.channel);
				fontRes.addGlyph(glyph);
			}
		} catch (error) {
			if (options.strictOutput) {
				throw new Error(
					`atlas: Could not read bitmap font "${fontRes.getId()}" (${fntFile}): ${error instanceof Error ? error.message : String(error)}`,
					{ cause: error },
				);
			}
		}
	}
}

export function isPackableResource(resource: PackageResource): resource is PackableResource {
	return (
		isImageResource(resource) ||
		isMovieClipResource(resource) ||
		(isFontResource(resource) && !resource.isExternalFont())
	);
}

function isResolvedBuffer(value: Uint8Array | AtlasRasterResolvedBuffer): value is AtlasRasterResolvedBuffer {
	return typeof value === 'object' && value !== null && 'data' in value && 'info' in value;
}
