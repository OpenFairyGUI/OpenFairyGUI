import type { AtlasRasterBackend } from '../publish/contracts.js';

/**
 * Opaque in-memory raster handle retained by the browser atlas fast path
 * between decode/trim and final atlas compositing (zero intermediate PNG round-trips).
 */
export interface DirectRasterHandle {
	readonly width: number;
	readonly height: number;
	readonly byteSize: number;
	/** Releases underlying OffscreenCanvas/canvas backing memory. */
	dispose(): void;
}

export interface DirectAtlasSpriteDrawSpec {
	/** Pre-decoded raster handle, raw PNG/JPEG bytes (e.g. JTA frame), or source file path. */
	source: DirectRasterHandle | Uint8Array | string;
	x: number;
	y: number;
	/** Packed dimensions on the atlas page (reflects rotation when `rotated` is true). */
	width: number;
	height: number;
	rotated: boolean;
	clockwiseRotation: boolean;
	duplicatePadding: boolean;
	/** Optional SVG target dimensions when a resized handle was spilled to stay within memory budget. */
	resizeSvgTo?: { width: number; height: number };
	/** Optional trim crop rect applied when a trimmed handle was spilled to stay within memory budget. */
	cropRect?: { x: number; y: number; width: number; height: number };
}

export interface DirectImageProbeResult {
	width: number;
	height: number;
	hasAlpha: boolean;
	handle?: DirectRasterHandle;
}

export interface DirectTrimResult {
	handle: DirectRasterHandle | null;
	width: number;
	height: number;
	offsetX: number;
	offsetY: number;
	originalWidth: number;
	originalHeight: number;
}

export interface DirectAtlasRasterController {
	/**
	 * Decodes an image source once (preserving SVG sanitization & capability errors),
	 * optionally resizing SVGs directly in memory without PNG round-trips.
	 */
	probeImage(
		filePath: string,
		options?: {
			resizeSvgTo?: { width: number; height: number };
			retainHandle?: boolean;
			signal?: AbortSignal;
		},
	): Promise<DirectImageProbeResult>;

	/**
	 * Single-decode transparent-edge trim using an already-decoded handle or file path.
	 * Retains the compact trimmed raster handle in memory with 0 PNG encodes.
	 */
	trimImage(
		source: DirectRasterHandle | string,
		originalWidth: number,
		originalHeight: number,
		signal?: AbortSignal,
	): Promise<DirectTrimResult>;

	/**
	 * Composes an entire atlas page onto one canvas (direct drawImage rotation + direct
	 * duplicatePadding edges/corners + single-pass extractAlpha) and encodes PNG only once
	 * per final output PNG file.
	 */
	composeAtlasPage(input: {
		width: number;
		height: number;
		sprites: readonly DirectAtlasSpriteDrawSpec[];
		outputFile: string;
		alphaOutputFile?: string;
		signal?: AbortSignal;
	}): Promise<void>;

	/**
	 * Writes a single-image direct output atlas with a single PNG encode.
	 */
	writeDirectSingleImage(input: {
		filePath: string;
		handle?: DirectRasterHandle;
		resizeSvgTo?: { width: number; height: number };
		sourceWidth: number;
		sourceHeight: number;
		atlasWidth: number;
		atlasHeight: number;
		outputFile: string;
		signal?: AbortSignal;
	}): Promise<void>;

	/**
	 * Extracts 1/2-scale pixel hit-test alpha mask in a single decode with 0 PNG encodes.
	 */
	extractPixelHitTest(
		filePath: string,
		signal?: AbortSignal,
	): Promise<{
		pixelWidth: number;
		scaleDenominator: number;
		pixels: Uint8Array;
	} | null>;

	/**
	 * Validates a MovieClip JTA frame texture by decoding once without re-encoding to PNG.
	 */
	validateJtaFrame(raw: Uint8Array, signal?: AbortSignal): Promise<void>;
}

const directControllers = new WeakMap<AtlasRasterBackend, DirectAtlasRasterController>();

export function attachDirectAtlasController(
	encoder: AtlasRasterBackend,
	controller: DirectAtlasRasterController,
): AtlasRasterBackend {
	directControllers.set(encoder, controller);
	return encoder;
}

export function getDirectAtlasController(
	encoder: AtlasRasterBackend | undefined,
): DirectAtlasRasterController | undefined {
	return encoder ? directControllers.get(encoder) : undefined;
}
