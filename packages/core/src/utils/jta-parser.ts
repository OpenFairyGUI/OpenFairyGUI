/** Parser and canonical MovieClip-model derivation for FairyGUI `.jta` files. */

import type { Document } from '../document.js';
import type { MovieClipResource } from '../properties/movie-clip-resource.js';

const FILE_MARK = 'yytou';

export interface JtaFrame {
	delay: number;
	rectX: number;
	rectY: number;
	rectWidth: number;
	rectHeight: number;
	textureIndex: number;
}

export interface JtaTexture {
	/** Raw image data (PNG or JPG). */
	raw: Uint8Array;
}

export interface JtaDef {
	version: number;
	fps: number;
	speed: number;
	repeatDelay: number;
	swing: boolean;
	boundsWidth: number;
	boundsHeight: number;
	frames: JtaFrame[];
	textures: JtaTexture[];
}

export interface DerivedMovieClipFrame {
	rectX: number;
	rectY: number;
	rectWidth: number;
	rectHeight: number;
	addDelay: number;
	textureIndex: number;
}

export interface DerivedMovieClipModel {
	dimensions: { width: number; height: number };
	interval: number;
	repeatDelay: number;
	swing: boolean;
	frames: DerivedMovieClipFrame[];
}

export interface EncodeJtaFrameInput {
	/** Additional frame delay in JTA ticks (at `fps`, default 24). Takes precedence over `addDelayMs`. */
	delay?: number;
	/** Additional frame delay in milliseconds (converted to JTA ticks at `fps`). */
	addDelayMs?: number;
	rectX: number;
	rectY: number;
	rectWidth: number;
	rectHeight: number;
	/** Explicit index into `textures` (`-1` for an empty frame). */
	textureIndex?: number;
	/** Inline frame texture bytes (PNG or JPEG). Ignored when `textureIndex` is provided. */
	texture?: Uint8Array | null;
}

export interface EncodeJtaInput {
	/** Frames per second (1..127; default 24). */
	fps?: number;
	/** Frame interval in JTA ticks (1..255). Takes precedence over `intervalMs`. */
	speed?: number;
	/** Frame interval in milliseconds (converted to JTA ticks at `fps`). */
	intervalMs?: number;
	/** Repeat delay in JTA ticks (0..255). Takes precedence over `repeatDelayMs`. */
	repeatDelay?: number;
	/** Repeat delay in milliseconds (converted to JTA ticks at `fps`). */
	repeatDelayMs?: number;
	swing?: boolean;
	boundsWidth: number;
	boundsHeight: number;
	frames: readonly EncodeJtaFrameInput[];
	/** Explicit texture table referenced by `frame.textureIndex`. */
	textures?: readonly (Uint8Array | JtaTexture)[];
	/** Deduplicate byte-identical textures when encoding. Defaults to `false`. */
	deduplicateTextures?: boolean;
}

class JtaCursor {
	public offset = 0;
	private readonly view: DataView;

	public constructor(private readonly data: Uint8Array) {
		this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	}

	public readUint8(label: string): number {
		this.ensure(1, label);
		return this.view.getUint8(this.offset++);
	}

	public readInt8(label: string): number {
		this.ensure(1, label);
		return this.view.getInt8(this.offset++);
	}

	public readUint16(label: string): number {
		this.ensure(2, label);
		const value = this.view.getUint16(this.offset, false);
		this.offset += 2;
		return value;
	}

	public readInt16(label: string): number {
		this.ensure(2, label);
		const value = this.view.getInt16(this.offset, false);
		this.offset += 2;
		return value;
	}

	public readInt32(label: string): number {
		this.ensure(4, label);
		const value = this.view.getInt32(this.offset, false);
		this.offset += 4;
		return value;
	}

	public readBytes(length: number, label: string): Uint8Array {
		if (!Number.isInteger(length) || length < 0) throw new Error(`Invalid .jta file: negative ${label} length`);
		this.ensure(length, label);
		const value = this.data.subarray(this.offset, this.offset + length);
		this.offset += length;
		return value;
	}

	public skip(length: number, label: string): void {
		this.ensure(length, label);
		this.offset += length;
	}

	private ensure(length: number, label: string): void {
		if (this.offset + length > this.data.byteLength) {
			throw new Error(`Invalid .jta file: truncated ${label}`);
		}
	}
}

/**
 * Parse a `.jta` binary buffer into frame and texture data.
 */
export function parseJta(data: Uint8Array): JtaDef {
	const cursor = new JtaCursor(data);
	const markLen = cursor.readUint16('file mark length');
	const mark = new TextDecoder('utf-8').decode(cursor.readBytes(markLen, 'file mark'));

	if (mark !== FILE_MARK) {
		throw new Error(`Invalid .jta file: expected "${FILE_MARK}", got "${mark}"`);
	}

	const version = cursor.readInt32('version');
	if (version < 100 || version > 102) {
		throw new Error(`Unsupported .jta version: ${version}`);
	}
	let fps = cursor.readInt8('fps');
	if (fps < 0) throw new Error(`Invalid .jta file: negative fps ${fps}`);
	if (fps === 0) fps = 24;
	cursor.skip(3, 'reserved header');

	let boundsWidth = 0,
		boundsHeight = 0;

	if (version >= 102) {
		cursor.skip(4, 'bounds origin');
		boundsWidth = cursor.readUint16('bounds width');
		boundsHeight = cursor.readUint16('bounds height');
	}

	const speed = cursor.readUint8('speed');
	const repeatDelay = cursor.readUint8('repeat delay');
	const swing = cursor.readInt8('swing') === 1;

	// Frames
	const frameCount = cursor.readInt16('frame count');
	if (frameCount < 0) throw new Error('Invalid .jta file: negative frame count');
	const frames: JtaFrame[] = [];
	for (let i = 0; i < frameCount; i++) {
		const delay = cursor.readInt16(`frame ${i} delay`);
		const rectX = cursor.readInt16(`frame ${i} rect x`);
		const rectY = cursor.readInt16(`frame ${i} rect y`);
		const rectWidth = cursor.readInt16(`frame ${i} rect width`);
		const rectHeight = cursor.readInt16(`frame ${i} rect height`);
		const textureIndex = cursor.readInt16(`frame ${i} texture index`);
		if (delay < 0 || rectWidth < 0 || rectHeight < 0) {
			throw new Error(`Invalid .jta file: frame ${i} has negative delay or dimensions`);
		}
		frames.push({ delay, rectX, rectY, rectWidth, rectHeight, textureIndex });
	}

	// Textures
	const textureCount = cursor.readInt16('texture count');
	if (textureCount < 0) throw new Error('Invalid .jta file: negative texture count');
	const textures: JtaTexture[] = [];
	for (let i = 0; i < textureCount; i++) {
		const rawLen = cursor.readInt32(`texture ${i} length`);
		textures.push({ raw: cursor.readBytes(rawLen, `texture ${i} data`) });
	}

	if (version === 101) {
		cursor.skip(4, 'bounds origin');
		boundsWidth = cursor.readUint16('bounds width');
		boundsHeight = cursor.readUint16('bounds height');
	} else if (version === 100) {
		let minX = Number.POSITIVE_INFINITY;
		let minY = Number.POSITIVE_INFINITY;
		let maxX = Number.NEGATIVE_INFINITY;
		let maxY = Number.NEGATIVE_INFINITY;
		for (const frame of frames) {
			if (frame.rectWidth <= 0 || frame.rectHeight <= 0) continue;
			minX = Math.min(minX, frame.rectX);
			minY = Math.min(minY, frame.rectY);
			maxX = Math.max(maxX, frame.rectX + frame.rectWidth);
			maxY = Math.max(maxY, frame.rectY + frame.rectHeight);
		}
		if (Number.isFinite(minX)) {
			boundsWidth = maxX - Math.min(minX, 0);
			boundsHeight = maxY - Math.min(minY, 0);
		}
	}
	for (let index = 0; index < frames.length; index += 1) {
		const textureIndex = frames[index]!.textureIndex;
		if (textureIndex < -1 || textureIndex >= textures.length) {
			throw new Error(
				`Invalid .jta file: frame ${index} texture index ${textureIndex} is outside -1..${textures.length - 1}`,
			);
		}
	}

	return {
		version,
		fps,
		speed,
		repeatDelay,
		swing,
		boundsWidth,
		boundsHeight,
		frames,
		textures,
	};
}

/** Converts parsed JTA frame units to the millisecond-based Document/UAM model. */
export function deriveMovieClipModel(parsed: JtaDef): DerivedMovieClipModel {
	const millisecondsPerFrame = 1000 / parsed.fps;
	return {
		dimensions: { width: parsed.boundsWidth, height: parsed.boundsHeight },
		interval: Math.trunc(millisecondsPerFrame * (parsed.speed || 1)),
		repeatDelay: Math.trunc(millisecondsPerFrame * parsed.repeatDelay),
		swing: parsed.swing,
		frames: parsed.frames.map((frame) => ({
			rectX: frame.rectX,
			rectY: frame.rectY,
			rectWidth: frame.rectWidth,
			rectHeight: frame.rectHeight,
			addDelay: Math.trunc(millisecondsPerFrame * frame.delay),
			textureIndex: frame.textureIndex,
		})),
	};
}

/** Parses JTA bytes and derives the Document/UAM MovieClip model. */
export function deriveMovieClipModelFromJta(data: Uint8Array): DerivedMovieClipModel {
	return deriveMovieClipModel(parseJta(data));
}

function assertIntInRange(value: number, min: number, max: number, label: string): number {
	if (!Number.isInteger(value) || value < min || value > max) {
		throw new RangeError(`encodeJta: ${label} must be an integer between ${min} and ${max} (got ${value}).`);
	}
	return value;
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
	if (left.byteLength !== right.byteLength) return false;
	for (let index = 0; index < left.byteLength; index += 1) {
		if (left[index] !== right[index]) return false;
	}
	return true;
}

function textureFingerprint(bytes: Uint8Array): string {
	let hash = 2166136261;
	const stride = Math.max(1, Math.floor(bytes.byteLength / 64));
	for (let index = 0; index < bytes.byteLength; index += stride) {
		hash ^= bytes[index]!;
		hash = Math.imul(hash, 16777619);
	}
	return `${bytes.byteLength}:${hash >>> 0}`;
}

function unwrapJtaTexture(entry: Uint8Array | JtaTexture): Uint8Array {
	return entry instanceof Uint8Array ? entry : entry.raw;
}

/**
 * Deterministic JTA v102 binary encoder symmetric to `parseJta()`.
 * Supports explicit texture tables, inline per-frame textures, and optional byte-level deduplication.
 */
export function encodeJta(spec: EncodeJtaInput): Uint8Array {
	const fps = spec.fps === undefined ? 24 : assertIntInRange(spec.fps, 1, 127, 'fps');
	const msPerTick = 1000 / fps;
	const boundsWidth = assertIntInRange(spec.boundsWidth, 0, 0xffff, 'boundsWidth');
	const boundsHeight = assertIntInRange(spec.boundsHeight, 0, 0xffff, 'boundsHeight');
	const speed =
		spec.speed !== undefined
			? assertIntInRange(spec.speed, 1, 0xff, 'speed')
			: spec.intervalMs !== undefined && spec.intervalMs > 0
				? Math.min(0xff, Math.max(1, Math.round(spec.intervalMs / msPerTick)))
				: 1;
	const repeatDelay =
		spec.repeatDelay !== undefined
			? assertIntInRange(spec.repeatDelay, 0, 0xff, 'repeatDelay')
			: spec.repeatDelayMs !== undefined && spec.repeatDelayMs > 0
				? Math.min(0xff, Math.max(1, Math.round(spec.repeatDelayMs / msPerTick)))
				: 0;
	const swing = Boolean(spec.swing);

	const rawTextures: Uint8Array[] = (spec.textures ?? []).map(unwrapJtaTexture);
	const resolvedFrames: Array<{
		delay: number;
		rectX: number;
		rectY: number;
		rectWidth: number;
		rectHeight: number;
		textureIndex: number;
	}> = [];

	for (const [index, frame] of spec.frames.entries()) {
		const delay =
			frame.delay !== undefined
				? assertIntInRange(frame.delay, 0, 0x7fff, `frames[${index}].delay`)
				: frame.addDelayMs !== undefined && frame.addDelayMs > 0
					? Math.min(0x7fff, Math.max(1, Math.round(frame.addDelayMs / msPerTick)))
					: 0;
		const rectX = assertIntInRange(frame.rectX, -0x8000, 0x7fff, `frames[${index}].rectX`);
		const rectY = assertIntInRange(frame.rectY, -0x8000, 0x7fff, `frames[${index}].rectY`);
		const rectWidth = assertIntInRange(frame.rectWidth, 0, 0x7fff, `frames[${index}].rectWidth`);
		const rectHeight = assertIntInRange(frame.rectHeight, 0, 0x7fff, `frames[${index}].rectHeight`);

		let textureIndex: number;
		if (frame.textureIndex !== undefined) {
			textureIndex = assertIntInRange(
				frame.textureIndex,
				-1,
				rawTextures.length - 1,
				`frames[${index}].textureIndex`,
			);
		} else if (frame.texture instanceof Uint8Array && frame.texture.byteLength > 0) {
			textureIndex = rawTextures.length;
			rawTextures.push(frame.texture);
		} else {
			textureIndex = -1;
		}
		resolvedFrames.push({ delay, rectX, rectY, rectWidth, rectHeight, textureIndex });
	}

	let finalTextures = rawTextures;
	if (spec.deduplicateTextures && rawTextures.length > 1) {
		const deduped: Uint8Array[] = [];
		const buckets = new Map<string, number[]>();
		const remap: number[] = new Array(rawTextures.length);
		for (let i = 0; i < rawTextures.length; i += 1) {
			const candidate = rawTextures[i]!;
			const key = textureFingerprint(candidate);
			const existing = buckets.get(key);
			let matchedIndex = -1;
			if (existing) {
				for (const targetIndex of existing) {
					if (bytesEqual(deduped[targetIndex]!, candidate)) {
						matchedIndex = targetIndex;
						break;
					}
				}
			}
			if (matchedIndex >= 0) {
				remap[i] = matchedIndex;
			} else {
				const nextIndex = deduped.length;
				deduped.push(candidate);
				if (existing) existing.push(nextIndex);
				else buckets.set(key, [nextIndex]);
				remap[i] = nextIndex;
			}
		}
		finalTextures = deduped;
		for (const frame of resolvedFrames) {
			if (frame.textureIndex >= 0) frame.textureIndex = remap[frame.textureIndex]!;
		}
	}

	assertIntInRange(resolvedFrames.length, 0, 0x7fff, 'frames.length');
	assertIntInRange(finalTextures.length, 0, 0x7fff, 'textures.length');

	const markBytes = new TextEncoder().encode(FILE_MARK);
	const textureTotalBytes = finalTextures.reduce((sum, tex) => sum + 4 + tex.byteLength, 0);
	const totalBytes =
		2 + markBytes.byteLength + 4 + 4 + 8 + 3 + 2 + resolvedFrames.length * 12 + 2 + textureTotalBytes;
	const output = new Uint8Array(totalBytes);
	const view = new DataView(output.buffer);
	let offset = 0;

	view.setUint16(offset, markBytes.byteLength, false);
	offset += 2;
	output.set(markBytes, offset);
	offset += markBytes.byteLength;
	view.setInt32(offset, 102, false);
	offset += 4;
	view.setInt8(offset, fps === 24 ? 0 : fps);
	offset += 1;
	// 3 reserved header bytes + 4 bytes bounds origin (zeros)
	offset += 7;
	view.setUint16(offset, boundsWidth, false);
	offset += 2;
	view.setUint16(offset, boundsHeight, false);
	offset += 2;
	view.setUint8(offset, speed);
	offset += 1;
	view.setUint8(offset, repeatDelay);
	offset += 1;
	view.setInt8(offset, swing ? 1 : 0);
	offset += 1;
	view.setInt16(offset, resolvedFrames.length, false);
	offset += 2;

	for (const frame of resolvedFrames) {
		view.setInt16(offset, frame.delay, false);
		view.setInt16(offset + 2, frame.rectX, false);
		view.setInt16(offset + 4, frame.rectY, false);
		view.setInt16(offset + 6, frame.rectWidth, false);
		view.setInt16(offset + 8, frame.rectHeight, false);
		view.setInt16(offset + 10, frame.textureIndex, false);
		offset += 12;
	}

	view.setInt16(offset, finalTextures.length, false);
	offset += 2;
	for (const texture of finalTextures) {
		view.setInt32(offset, texture.byteLength, false);
		offset += 4;
		output.set(texture, offset);
		offset += texture.byteLength;
	}

	return output;
}

/** Applies a fully parsed JTA model without changing XML-owned MovieClip settings such as smoothing. */
export function applyDerivedMovieClipModel(
	doc: Document,
	resource: MovieClipResource,
	model: DerivedMovieClipModel,
): void {
	const frames = model.frames.map((frame, index) =>
		doc
			.createMovieFrame(`${resource.getId()}_${index}`)
			.setRectX(frame.rectX)
			.setRectY(frame.rectY)
			.setRectWidth(frame.rectWidth)
			.setRectHeight(frame.rectHeight)
			.setAddDelay(frame.addDelay)
			.setSpriteId(''),
	);

	for (const frame of resource.listFrames()) {
		resource.removeFrame(frame);
		frame.dispose();
	}
	resource
		.setWidth(model.dimensions.width)
		.setHeight(model.dimensions.height)
		.setInterval(model.interval)
		.setRepeatDelay(model.repeatDelay)
		.setSwing(model.swing);
	for (const frame of frames) resource.addFrame(frame);
}
