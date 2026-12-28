/** Shared text & BMFont binary v3 `.fnt` parser, formatter, and derived-metadata helper. */

export interface ParsedFontGlyph {
	charId: number;
	img: string | null;
	x: number;
	y: number;
	xoffset: number;
	yoffset: number;
	width: number;
	height: number;
	xadvance: number;
	channel: number;
}

export interface ParsedFont {
	hasFace: boolean;
	colored: boolean;
	resizable: boolean;
	hasChannel: boolean;
	fontSize: number;
	xadvance: number;
	lineHeight: number;
	spacing?: [number, number];
	base?: number;
	scaleW?: number;
	scaleH?: number;
	pagesCount?: number;
	glyphs: ParsedFontGlyph[];
	pages?: string[];
}

export interface DerivedFontMetadata {
	ttf: boolean;
	tint: boolean;
	autoScale: boolean;
	hasChannel: boolean;
	fontSize: number;
	xAdvance: number;
	lineHeight: number;
}

export interface FormatFntGlyphInput {
	charId: number;
	img?: string | null;
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	xoffset?: number;
	yoffset?: number;
	xadvance?: number;
	channel?: number;
}

export interface FormatFntInput {
	/** Font face name for atlas-based BMFont files; omit for loose-image FairyGUI `.fnt` files. */
	face?: string;
	fontSize: number;
	lineHeight?: number;
	xadvance?: number;
	colored?: boolean;
	resizable?: boolean;
	/** Optional `[horizontal, vertical]` spacing emitted as `spacing=x,y` on `info`. */
	spacing?: readonly [number, number];
	/** Optional baseline metric emitted as `base=...` on `common`. */
	base?: number;
	/** Optional atlas page width emitted as `scaleW=...` on `common`. */
	scaleW?: number;
	/** Optional atlas page height emitted as `scaleH=...` on `common`. */
	scaleH?: number;
	/** Optional atlas page count emitted as `pages=...` on `common` (auto-emitted from `pages.length` when `scaleW`/`scaleH` are provided). */
	pagesCount?: number;
	pages?: readonly string[];
	glyphs: readonly FormatFntGlyphInput[];
}

const BMF_MAGIC_0 = 0x42; // 'B'
const BMF_MAGIC_1 = 0x4d; // 'M'
const BMF_MAGIC_2 = 0x46; // 'F'
const BMF_VERSION_3 = 0x03;

/** Returns true when `data` begins with the AngelCode BMFont binary v3 header (`BMF\x03`). */
export function isBinaryFnt(data: Uint8Array): boolean {
	return (
		data.byteLength >= 4 &&
		data[0] === BMF_MAGIC_0 &&
		data[1] === BMF_MAGIC_1 &&
		data[2] === BMF_MAGIC_2 &&
		data[3] === BMF_VERSION_3
	);
}

/** Parse a text BMFont / FairyGUI `.fnt` file into structured glyph and metric data. */
export function parseFnt(text: string): ParsedFont {
	const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
	const lines = cleaned.split(/\r?\n/);
	let hasFace = false;
	let colored = false;
	let resizable = false;
	let hasChannel = false;
	let fontSize = 0;
	let globalXadvance = 0;
	let lineHeight = 0;
	let spacing: [number, number] | undefined;
	let base: number | undefined;
	let scaleW: number | undefined;
	let scaleH: number | undefined;
	let pagesCount: number | undefined;
	const glyphs: ParsedFontGlyph[] = [];
	const pages: string[] = [];

	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const headMatch = /^(\S+)/.exec(trimmed);
		const tag = headMatch?.[1] ?? '';
		const attrs: Record<string, string> = {};
		const rest = trimmed.slice(tag.length);
		for (const attrMatch of rest.matchAll(/([A-Za-z_][\w-]*)=("([^"]*)"|\S+)/gu)) {
			const key = attrMatch[1];
			if (!key) continue;
			attrs[key] = attrMatch[3] !== undefined ? attrMatch[3] : (attrMatch[2] ?? '');
		}

		switch (tag) {
			case 'info':
				hasFace = attrs.face != null;
				colored = hasFace;
				if (attrs.colored !== undefined) colored = attrs.colored === 'true';
				fontSize = Math.abs(parseInt(attrs.size ?? '', 10) || 0);
				resizable = attrs.resizable === 'true';
				if (attrs.spacing !== undefined) {
					const parts = attrs.spacing.split(',').map((token) => Number.parseInt(token.trim(), 10));
					if (parts.length >= 2 && Number.isInteger(parts[0]) && Number.isInteger(parts[1])) {
						spacing = [parts[0]!, parts[1]!];
					}
				}
				break;
			case 'common':
				lineHeight = parseInt(attrs.lineHeight ?? '', 10) || 0;
				globalXadvance = parseInt(attrs.xadvance ?? '', 10) || 0;
				if (attrs.base !== undefined) {
					const parsed = Number.parseInt(attrs.base, 10);
					if (Number.isInteger(parsed)) base = parsed;
				}
				if (attrs.scaleW !== undefined) {
					const parsed = Number.parseInt(attrs.scaleW, 10);
					if (Number.isInteger(parsed)) scaleW = parsed;
				}
				if (attrs.scaleH !== undefined) {
					const parsed = Number.parseInt(attrs.scaleH, 10);
					if (Number.isInteger(parsed)) scaleH = parsed;
				}
				if (attrs.pages !== undefined) {
					const parsed = Number.parseInt(attrs.pages, 10);
					if (Number.isInteger(parsed)) pagesCount = parsed;
				}
				if (fontSize === 0) fontSize = lineHeight;
				else if (lineHeight === 0) lineHeight = fontSize;
				break;
			case 'page':
				if (attrs.file) {
					const pageId = parseInt(attrs.id ?? '', 10);
					if (Number.isInteger(pageId) && pageId >= 0) pages[pageId] = attrs.file;
					else pages.push(attrs.file);
				}
				break;
			case 'char': {
				const charId = parseInt(attrs.id ?? '', 10) || 0;
				if (charId === 0) continue;
				const img = attrs.img || null;
				if (!hasFace && !img) continue;
				const channel = parseInt(attrs.chnl ?? '', 10) || 0;
				if (channel !== 0 && channel !== 15) hasChannel = true;
				glyphs.push({
					charId,
					img,
					x: parseInt(attrs.x ?? '', 10) || 0,
					y: parseInt(attrs.y ?? '', 10) || 0,
					xoffset: parseInt(attrs.xoffset ?? '', 10) || 0,
					yoffset: parseInt(attrs.yoffset ?? '', 10) || 0,
					width: parseInt(attrs.width ?? '', 10) || 0,
					height: parseInt(attrs.height ?? '', 10) || 0,
					xadvance: parseInt(attrs.xadvance ?? '', 10) || 0,
					channel,
				});
				break;
			}
		}
	}

	return {
		hasFace,
		colored,
		resizable: fontSize > 0 ? resizable : false,
		hasChannel,
		fontSize,
		xadvance: globalXadvance,
		lineHeight,
		...(spacing !== undefined ? { spacing } : {}),
		...(base !== undefined ? { base } : {}),
		...(scaleW !== undefined ? { scaleW } : {}),
		...(scaleH !== undefined ? { scaleH } : {}),
		...(pagesCount !== undefined ? { pagesCount } : {}),
		glyphs,
		...(pages.length > 0 ? { pages } : {}),
	};
}

function readNullTerminatedUtf8(data: Uint8Array, start: number, end: number): { value: string; nextOffset: number } {
	let pos = start;
	while (pos < end && data[pos] !== 0) pos += 1;
	const value = new TextDecoder('utf-8').decode(data.subarray(start, pos));
	return { value, nextOffset: pos < end ? pos + 1 : end };
}

/** Parse an AngelCode BMFont binary v3 (`.fnt`) buffer into structured glyph and metric data. */
export function parseFntBinary(data: Uint8Array): ParsedFont {
	if (!isBinaryFnt(data)) {
		throw new Error('Invalid binary .fnt file: expected BMFont v3 header ("BMF\\x03").');
	}
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	let offset = 4;
	let hasFace = false;
	let fontSize = 0;
	let lineHeight = 0;
	let hasChannel = false;
	let spacing: [number, number] | undefined;
	let base: number | undefined;
	let scaleW: number | undefined;
	let scaleH: number | undefined;
	let pagesCount: number | undefined;
	const pages: string[] = [];
	const glyphs: ParsedFontGlyph[] = [];

	while (offset < data.byteLength) {
		if (offset + 5 > data.byteLength) {
			throw new Error('Invalid binary .fnt file: truncated block header.');
		}
		const blockType = view.getUint8(offset);
		const blockSize = view.getUint32(offset + 1, true);
		const blockStart = offset + 5;
		const blockEnd = blockStart + blockSize;
		if (blockEnd > data.byteLength) {
			throw new Error(`Invalid binary .fnt file: block ${blockType} exceeds buffer length.`);
		}

		switch (blockType) {
			case 1: {
				// info block: 14 fixed bytes + null-terminated fontName
				if (blockSize < 14) throw new Error('Invalid binary .fnt file: truncated info block.');
				fontSize = Math.abs(view.getInt16(blockStart, true));
				spacing = [view.getInt8(blockStart + 11), view.getInt8(blockStart + 12)];
				const name = readNullTerminatedUtf8(data, blockStart + 14, blockEnd).value;
				hasFace = name.length > 0;
				break;
			}
			case 2: {
				// common block: 15 bytes
				if (blockSize < 15) throw new Error('Invalid binary .fnt file: truncated common block.');
				lineHeight = view.getUint16(blockStart, true);
				base = view.getUint16(blockStart + 2, true);
				scaleW = view.getUint16(blockStart + 4, true);
				scaleH = view.getUint16(blockStart + 6, true);
				pagesCount = view.getUint16(blockStart + 8, true);
				if (fontSize === 0) fontSize = lineHeight;
				else if (lineHeight === 0) lineHeight = fontSize;
				break;
			}
			case 3: {
				// pages block: null-terminated strings of equal stride
				let cursor = blockStart;
				while (cursor < blockEnd) {
					const parsed = readNullTerminatedUtf8(data, cursor, blockEnd);
					if (parsed.value.length > 0) pages.push(parsed.value);
					if (parsed.nextOffset <= cursor) break;
					cursor = parsed.nextOffset;
				}
				break;
			}
			case 4: {
				// chars block: 20 bytes per char entry
				if (blockSize % 20 !== 0) {
					throw new Error('Invalid binary .fnt file: chars block size is not a multiple of 20.');
				}
				for (let pos = blockStart; pos < blockEnd; pos += 20) {
					const charId = view.getUint32(pos, true);
					if (charId === 0) continue;
					const x = view.getUint16(pos + 4, true);
					const y = view.getUint16(pos + 6, true);
					const width = view.getUint16(pos + 8, true);
					const height = view.getUint16(pos + 10, true);
					const xoffset = view.getInt16(pos + 12, true);
					const yoffset = view.getInt16(pos + 14, true);
					const xadvance = view.getInt16(pos + 16, true);
					const channel = view.getUint8(pos + 19);
					if (channel !== 0 && channel !== 15) hasChannel = true;
					glyphs.push({
						charId,
						img: null,
						x,
						y,
						xoffset,
						yoffset,
						width,
						height,
						xadvance,
						channel,
					});
				}
				break;
			}
			case 5:
				// kerning pairs block (unused by FairyGUI bitmap font model)
				break;
			default:
				break;
		}
		offset = blockEnd;
	}

	return {
		hasFace,
		colored: hasFace,
		resizable: false,
		hasChannel,
		fontSize,
		xadvance: 0,
		lineHeight,
		...(spacing !== undefined ? { spacing } : {}),
		...(base !== undefined ? { base } : {}),
		...(scaleW !== undefined ? { scaleW } : {}),
		...(scaleH !== undefined ? { scaleH } : {}),
		...(pagesCount !== undefined ? { pagesCount } : {}),
		glyphs,
		...(pages.length > 0 ? { pages } : {}),
	};
}

/** Auto-detect and parse either a text `.fnt` or AngelCode BMFont binary v3 `.fnt` source. */
export function parseFntSource(data: string | Uint8Array): ParsedFont {
	if (typeof data === 'string') return parseFnt(data);
	if (isBinaryFnt(data)) return parseFntBinary(data);
	return parseFnt(new TextDecoder('utf-8').decode(data));
}

/** Derive the canonical FairyGUI `FontResource` metadata fields from a parsed `.fnt`. */
export function deriveFontMetadata(parsed: ParsedFont): DerivedFontMetadata {
	return {
		ttf: parsed.hasFace,
		tint: parsed.colored,
		autoScale: parsed.resizable,
		hasChannel: parsed.hasChannel,
		fontSize: parsed.fontSize,
		xAdvance: parsed.xadvance,
		lineHeight: parsed.lineHeight,
	};
}

/** Parse `.fnt` text or binary v3 bytes and derive canonical `FontResource` metadata fields. */
export function deriveFontMetadataFromFnt(data: string | Uint8Array): DerivedFontMetadata {
	return deriveFontMetadata(parseFntSource(data));
}

function escapeFntQuoted(value: string): string {
	return value.replace(/"/g, '');
}

/** Format a deterministic AngelCode / FairyGUI text `.fnt` file that round-trips with `parseFnt()`. */
export function formatFnt(spec: FormatFntInput): string {
	const fontSize = Math.max(0, Math.trunc(spec.fontSize));
	const lineHeight = spec.lineHeight !== undefined ? Math.max(0, Math.trunc(spec.lineHeight)) : fontSize;
	const globalXadvance = spec.xadvance !== undefined ? Math.trunc(spec.xadvance) : 0;
	const hasFace = typeof spec.face === 'string' && spec.face.length > 0;
	const colored = spec.colored ?? hasFace;
	const resizable = spec.resizable ?? false;

	const lines: string[] = [];
	const infoParts: string[] = [];
	if (hasFace) infoParts.push(`face="${escapeFntQuoted(spec.face!)}"`);
	infoParts.push(`size=${fontSize}`);
	infoParts.push(`colored=${colored ? 'true' : 'false'}`);
	infoParts.push(`resizable=${resizable ? 'true' : 'false'}`);
	if (spec.spacing !== undefined) {
		infoParts.push(`spacing=${Math.trunc(spec.spacing[0])},${Math.trunc(spec.spacing[1])}`);
	}
	lines.push(`info ${infoParts.join(' ')}`);

	const commonParts = [`lineHeight=${lineHeight}`];
	if (spec.base !== undefined) commonParts.push(`base=${Math.max(0, Math.trunc(spec.base))}`);
	if (spec.scaleW !== undefined) commonParts.push(`scaleW=${Math.max(0, Math.trunc(spec.scaleW))}`);
	if (spec.scaleH !== undefined) commonParts.push(`scaleH=${Math.max(0, Math.trunc(spec.scaleH))}`);
	const resolvedPagesCount =
		spec.pagesCount !== undefined
			? Math.max(0, Math.trunc(spec.pagesCount))
			: (spec.scaleW !== undefined || spec.scaleH !== undefined) && spec.pages && spec.pages.length > 0
				? spec.pages.length
				: undefined;
	if (resolvedPagesCount !== undefined) commonParts.push(`pages=${resolvedPagesCount}`);
	if (globalXadvance !== 0) commonParts.push(`xadvance=${globalXadvance}`);
	lines.push(`common ${commonParts.join(' ')}`);

	if (spec.pages && spec.pages.length > 0) {
		for (const [pageId, file] of spec.pages.entries()) {
			lines.push(`page id=${pageId} file="${escapeFntQuoted(file)}"`);
		}
	}

	for (const glyph of spec.glyphs) {
		const parts = [`id=${Math.trunc(glyph.charId)}`];
		if (glyph.img) parts.push(`img=${glyph.img}`);
		parts.push(
			`x=${Math.trunc(glyph.x ?? 0)}`,
			`y=${Math.trunc(glyph.y ?? 0)}`,
			`width=${Math.trunc(glyph.width ?? 0)}`,
			`height=${Math.trunc(glyph.height ?? 0)}`,
			`xoffset=${Math.trunc(glyph.xoffset ?? 0)}`,
			`yoffset=${Math.trunc(glyph.yoffset ?? 0)}`,
			`xadvance=${Math.trunc(glyph.xadvance ?? 0)}`,
		);
		if (glyph.channel !== undefined && glyph.channel !== 0) {
			parts.push(`chnl=${Math.trunc(glyph.channel)}`);
		}
		lines.push(`char ${parts.join(' ')}`);
	}

	return `${lines.join('\n')}\n`;
}
