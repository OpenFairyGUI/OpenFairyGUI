export interface ParsedSpineAtlasRegion {
	name: string;
	bounds?: { x: number; y: number; width: number; height: number };
	orig?: { width: number; height: number };
	offset?: { x: number; y: number };
	rotate?: boolean | number;
	index?: number;
}

export interface ParsedSpineAtlasPage {
	name: string;
	size?: { width: number; height: number };
	format?: string;
	filter?: [string, string];
	repeat?: string;
	pma?: boolean;
	scale?: number;
	regions: ParsedSpineAtlasRegion[];
}

export interface ParsedSpineAtlas {
	pages: ParsedSpineAtlasPage[];
	/** Deduplicated texture page filenames in encounter order. */
	textureNames: string[];
}

export interface ParsedSpineSkeletonMetadata {
	format: 'json';
	version: string | null;
	hash: string | null;
	x: number | null;
	y: number | null;
	width: number | null;
	height: number | null;
	fps: number | null;
	imagesPath: string | null;
	audioPath: string | null;
	skins: string[];
	animations: string[];
	boneCount: number;
	slotCount: number;
}

export interface ProbedSpineSkelHeader {
	format: 'skel';
	/** Probed Spine runtime version string (e.g. "3.8.99", "4.1.24"), or null if unrecognized. */
	version: string | null;
	/** Major.minor pair when `version` matches `<major>.<minor>`, otherwise null. */
	majorMinor: string | null;
	/** Header layout variant detected during version probing. */
	headerLayout: 'spine3' | 'spine4' | null;
	/** Optional finite bounds read immediately after the version string when available. */
	bounds?: { x: number; y: number; width: number; height: number };
}

export interface ParsedDragonBonesSubTexture {
	name: string;
	x: number;
	y: number;
	width: number;
	height: number;
	frameX?: number;
	frameY?: number;
	frameWidth?: number;
	frameHeight?: number;
	rotated?: boolean;
}

export interface ParsedDragonBonesTexAtlas {
	name: string;
	imagePath: string;
	width?: number;
	height?: number;
	subTextures: ParsedDragonBonesSubTexture[];
}

function parseIntPair(raw: string): [number, number] | null {
	const parts = raw.split(',').map((part) => Number.parseInt(part.trim(), 10));
	if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
	return [parts[0]!, parts[1]!];
}

function parseIntQuad(raw: string): [number, number, number, number] | null {
	const parts = raw.split(',').map((part) => Number.parseInt(part.trim(), 10));
	if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
	return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
}

function parseKeyValue(line: string): [string, string] | null {
	const colon = line.indexOf(':');
	if (colon < 0) return null;
	return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()];
}

/**
 * Parse a Spine `.atlas` text file (3.x and 4.x) to extract texture page filenames, page metadata, and regions.
 */
export function parseSpineAtlas(text: string): ParsedSpineAtlas {
	const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
	const pages: ParsedSpineAtlasPage[] = [];
	const textureNames: string[] = [];
	const seenTextures = new Set<string>();

	let currentPage: ParsedSpineAtlasPage | null = null;
	let currentRegion: ParsedSpineAtlasRegion | null = null;
	let expectingPage = true;

	for (const rawLine of lines) {
		const trimmed = rawLine.trim();
		if (trimmed.length === 0) {
			expectingPage = true;
			currentRegion = null;
			continue;
		}
		if (expectingPage || !currentPage) {
			currentPage = { name: trimmed, regions: [] };
			pages.push(currentPage);
			if (!seenTextures.has(trimmed)) {
				seenTextures.add(trimmed);
				textureNames.push(trimmed);
			}
			currentRegion = null;
			expectingPage = false;
			continue;
		}
		const kv = parseKeyValue(trimmed);
		if (!kv) {
			currentRegion = { name: trimmed };
			currentPage.regions.push(currentRegion);
			continue;
		}
		const [key, value] = kv;
		if (!currentRegion) {
			switch (key) {
				case 'size': {
					const pair = parseIntPair(value);
					if (pair) currentPage.size = { width: pair[0], height: pair[1] };
					break;
				}
				case 'format':
					currentPage.format = value;
					break;
				case 'filter': {
					const parts = value.split(',').map((part) => part.trim());
					if (parts.length === 2 && parts[0] && parts[1]) currentPage.filter = [parts[0], parts[1]];
					break;
				}
				case 'repeat':
					currentPage.repeat = value;
					break;
				case 'pma':
					currentPage.pma = value.toLowerCase() === 'true';
					break;
				case 'scale': {
					const scale = Number.parseFloat(value);
					if (Number.isFinite(scale)) currentPage.scale = scale;
					break;
				}
			}
			continue;
		}
		switch (key) {
			case 'bounds': {
				const quad = parseIntQuad(value);
				if (quad) currentRegion.bounds = { x: quad[0], y: quad[1], width: quad[2], height: quad[3] };
				break;
			}
			case 'xy': {
				const pair = parseIntPair(value);
				if (pair) {
					currentRegion.bounds = {
						x: pair[0],
						y: pair[1],
						width: currentRegion.bounds?.width ?? 0,
						height: currentRegion.bounds?.height ?? 0,
					};
				}
				break;
			}
			case 'size': {
				const pair = parseIntPair(value);
				if (pair) {
					currentRegion.bounds = {
						x: currentRegion.bounds?.x ?? 0,
						y: currentRegion.bounds?.y ?? 0,
						width: pair[0],
						height: pair[1],
					};
				}
				break;
			}
			case 'orig': {
				const pair = parseIntPair(value);
				if (pair) currentRegion.orig = { width: pair[0], height: pair[1] };
				break;
			}
			case 'offset': {
				const pair = parseIntPair(value);
				if (pair) currentRegion.offset = { x: pair[0], y: pair[1] };
				break;
			}
			case 'offsets': {
				const quad = parseIntQuad(value);
				if (quad) {
					currentRegion.offset = { x: quad[0], y: quad[1] };
					currentRegion.orig = { width: quad[2], height: quad[3] };
				}
				break;
			}
			case 'rotate':
				if (value.toLowerCase() === 'true') currentRegion.rotate = true;
				else if (value.toLowerCase() === 'false') currentRegion.rotate = false;
				else {
					const degrees = Number.parseInt(value, 10);
					if (Number.isFinite(degrees)) currentRegion.rotate = degrees;
				}
				break;
			case 'index': {
				const idx = Number.parseInt(value, 10);
				if (Number.isFinite(idx)) currentRegion.index = idx;
				break;
			}
		}
	}

	return { pages, textureNames };
}

function asFiniteNumberOrNull(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asStringOrNull(value: unknown): string | null {
	return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Parse header metadata, skins, and animations from a Spine JSON skeleton file (3.x and 4.x).
 */
export function parseSpineJson(input: string | Record<string, unknown>): ParsedSpineSkeletonMetadata {
	const data = typeof input === 'string' ? (JSON.parse(input.replace(/^\uFEFF/, '')) as unknown) : (input as unknown);
	if (!data || typeof data !== 'object' || Array.isArray(data)) {
		throw new Error('Invalid Spine JSON: expected a root JSON object.');
	}
	const root = data as Record<string, unknown>;
	const skeleton =
		root.skeleton && typeof root.skeleton === 'object' && !Array.isArray(root.skeleton)
			? (root.skeleton as Record<string, unknown>)
			: {};

	const skins: string[] = [];
	if (Array.isArray(root.skins)) {
		for (const skin of root.skins) {
			if (skin && typeof skin === 'object' && typeof (skin as Record<string, unknown>).name === 'string') {
				skins.push((skin as Record<string, unknown>).name as string);
			}
		}
	} else if (root.skins && typeof root.skins === 'object') {
		skins.push(...Object.keys(root.skins as Record<string, unknown>));
	}

	const animations =
		root.animations && typeof root.animations === 'object' && !Array.isArray(root.animations)
			? Object.keys(root.animations as Record<string, unknown>)
			: [];

	return {
		format: 'json',
		version: asStringOrNull(skeleton.spine),
		hash: asStringOrNull(skeleton.hash),
		x: asFiniteNumberOrNull(skeleton.x),
		y: asFiniteNumberOrNull(skeleton.y),
		width: asFiniteNumberOrNull(skeleton.width),
		height: asFiniteNumberOrNull(skeleton.height),
		fps: asFiniteNumberOrNull(skeleton.fps),
		imagesPath: asStringOrNull(skeleton.images),
		audioPath: asStringOrNull(skeleton.audio),
		skins,
		animations,
		boneCount: Array.isArray(root.bones) ? root.bones.length : 0,
		slotCount: Array.isArray(root.slots) ? root.slots.length : 0,
	};
}

const SPINE_VERSION_RE = /^(\d+\.\d+)(?:\.\d+)*(?:[-+._a-zA-Z0-9]{0,24})?$/;

function readSpineVarint(bytes: Uint8Array, offset: number): { value: number; nextOffset: number } | null {
	let result = 0;
	let shift = 0;
	let pos = offset;
	for (let i = 0; i < 5; i += 1) {
		if (pos >= bytes.length) return null;
		const b = bytes[pos++]!;
		result |= (b & 0x7f) << shift;
		if ((b & 0x80) === 0) return { value: result >>> 0, nextOffset: pos };
		shift += 7;
	}
	return null;
}

function readSpineBinaryString(
	bytes: Uint8Array,
	offset: number,
	maxBytes = 128,
): { value: string | null; nextOffset: number } | null {
	const lenVarint = readSpineVarint(bytes, offset);
	if (!lenVarint) return null;
	const encodedLen = lenVarint.value;
	if (encodedLen === 0) return { value: null, nextOffset: lenVarint.nextOffset };
	if (encodedLen === 1) return { value: '', nextOffset: lenVarint.nextOffset };
	const byteLen = encodedLen - 1;
	if (byteLen > maxBytes || lenVarint.nextOffset + byteLen > bytes.length) return null;
	const slice = bytes.subarray(lenVarint.nextOffset, lenVarint.nextOffset + byteLen);
	try {
		const decoded = new TextDecoder('utf-8', { fatal: true }).decode(slice);
		return { value: decoded, nextOffset: lenVarint.nextOffset + byteLen };
	} catch {
		return null;
	}
}

function readOptionalSpineBounds(
	bytes: Uint8Array,
	offset: number,
): { x: number; y: number; width: number; height: number } | undefined {
	if (offset + 16 > bytes.length) return undefined;
	const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 16);
	const x = view.getFloat32(0, false);
	const y = view.getFloat32(4, false);
	const width = view.getFloat32(8, false);
	const height = view.getFloat32(12, false);
	if (
		!Number.isFinite(x) ||
		!Number.isFinite(y) ||
		!Number.isFinite(width) ||
		!Number.isFinite(height) ||
		width < 0 ||
		height < 0 ||
		Math.abs(x) > 1e7 ||
		Math.abs(y) > 1e7 ||
		width > 1e7 ||
		height > 1e7
	) {
		return undefined;
	}
	return { x, y, width, height };
}

/**
 * Lightweight, header-only version and bounds probe for binary Spine `.skel` files (Spine 3.x and 4.x).
 * Intentionally does not attempt a full multi-version `.skel` skeleton decode; returns `version: null` when unrecognized.
 */
export function probeSpineSkelVersion(bytes: Uint8Array): ProbedSpineSkelHeader {
	// Spine 4.x layout: int64 hash (8 bytes) followed by varint-prefixed version string, then float32 x, y, width, height.
	if (bytes.length >= 10) {
		const version4 = readSpineBinaryString(bytes, 8, 64);
		if (version4?.value) {
			const match = SPINE_VERSION_RE.exec(version4.value);
			if (match) {
				const major = Number.parseInt(match[1]!.split('.')[0]!, 10);
				if (major >= 4) {
					const bounds = readOptionalSpineBounds(bytes, version4.nextOffset);
					return {
						format: 'skel',
						version: version4.value,
						majorMinor: match[1]!,
						headerLayout: 'spine4',
						...(bounds ? { bounds } : {}),
					};
				}
			}
		}
	}

	// Spine 3.x layout: varint-prefixed hash string, then varint-prefixed version string, then float32 x, y, width, height.
	const hash3 = readSpineBinaryString(bytes, 0, 128);
	if (hash3) {
		const version3 = readSpineBinaryString(bytes, hash3.nextOffset, 64);
		if (version3?.value) {
			const match = SPINE_VERSION_RE.exec(version3.value);
			if (match) {
				const bounds = readOptionalSpineBounds(bytes, version3.nextOffset);
				return {
					format: 'skel',
					version: version3.value,
					majorMinor: match[1]!,
					headerLayout: 'spine3',
					...(bounds ? { bounds } : {}),
				};
			}
		}
	}

	return {
		format: 'skel',
		version: null,
		majorMinor: null,
		headerLayout: null,
	};
}

/**
 * Parse a DragonBones `*_tex.json` texture atlas descriptor to extract texture image path and sub-textures.
 */
export function parseDragonBonesTexJson(input: string | Record<string, unknown>): ParsedDragonBonesTexAtlas {
	const data = typeof input === 'string' ? (JSON.parse(input.replace(/^\uFEFF/, '')) as unknown) : (input as unknown);
	if (!data || typeof data !== 'object' || Array.isArray(data)) {
		throw new Error('Invalid DragonBones *_tex.json: expected a root JSON object.');
	}
	const root = data as Record<string, unknown>;
	const imagePath = typeof root.imagePath === 'string' ? root.imagePath : '';
	if (!imagePath) {
		throw new Error('Invalid DragonBones *_tex.json: missing non-empty imagePath.');
	}
	const name = typeof root.name === 'string' ? root.name : '';
	const width = asFiniteNumberOrNull(root.width);
	const height = asFiniteNumberOrNull(root.height);
	const rawSubs = Array.isArray(root.SubTexture) ? root.SubTexture : [];
	const subTextures: ParsedDragonBonesSubTexture[] = [];

	for (const entry of rawSubs) {
		if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
		const sub = entry as Record<string, unknown>;
		const subName = typeof sub.name === 'string' ? sub.name : '';
		const x = asFiniteNumberOrNull(sub.x);
		const y = asFiniteNumberOrNull(sub.y);
		const subWidth = asFiniteNumberOrNull(sub.width);
		const subHeight = asFiniteNumberOrNull(sub.height);
		if (!subName || x === null || y === null || subWidth === null || subHeight === null) continue;
		const frameX = asFiniteNumberOrNull(sub.frameX);
		const frameY = asFiniteNumberOrNull(sub.frameY);
		const frameWidth = asFiniteNumberOrNull(sub.frameWidth);
		const frameHeight = asFiniteNumberOrNull(sub.frameHeight);
		subTextures.push({
			name: subName,
			x,
			y,
			width: subWidth,
			height: subHeight,
			...(frameX !== null ? { frameX } : {}),
			...(frameY !== null ? { frameY } : {}),
			...(frameWidth !== null ? { frameWidth } : {}),
			...(frameHeight !== null ? { frameHeight } : {}),
			...(typeof sub.rotated === 'boolean' ? { rotated: sub.rotated } : {}),
		});
	}

	return {
		name,
		imagePath,
		...(width !== null ? { width } : {}),
		...(height !== null ? { height } : {}),
		subTextures,
	};
}
