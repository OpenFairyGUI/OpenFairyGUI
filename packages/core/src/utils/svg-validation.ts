import { XMLParser, XMLValidator } from 'fast-xml-parser';

const MAX_SVG_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_SVG_NODES = 50_000;
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';
const SAFE_W3C_SVG_PUBLIC_DOCTYPE =
	/<!DOCTYPE\s+svg\s+PUBLIC\s+(["'])-\/\/W3C\/\/DTD SVG 1\.[01]\/\/EN\1\s+(["'])https?:\/\/www\.w3\.org\/Graphics\/SVG\/1\.[01]\/DTD\/svg1[01]\.dtd\2\s*>/giu;
const EMPTY_SVG_STYLE_ELEMENT = /<style(?:\s+type\s*=\s*(?:"text\/css"|'text\/css'))?\s*(?:\/>|>\s*<\/style>)/giu;
const UNSAFE_SVG_ELEMENTS = new Set([
	'a',
	'animate',
	'animatecolor',
	'animatemotion',
	'animatetransform',
	'audio',
	'canvas',
	'discard',
	'embed',
	'feimage',
	'foreignobject',
	'iframe',
	'image',
	'object',
	'script',
	'set',
	'style',
	'video',
]);

type ParsedSvgEntry = Record<string, unknown> & { ':@'?: Record<string, unknown> };

function invalidSvg(message: string): never {
	throw new Error(`Invalid or unsafe SVG source (${message}).`);
}

const XML_PREDEFINED_ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
};

function decodeXmlAttributeEntities(value: string, attrName: string): string {
	return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z_][\w.-]*);/gu, (_match, ref: string) => {
		if (ref.startsWith('#x') || ref.startsWith('#X')) {
			const codePoint = Number.parseInt(ref.slice(2), 16);
			if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) {
				invalidSvg(`invalid character reference in "${attrName}"`);
			}
			return String.fromCodePoint(codePoint);
		}
		if (ref.startsWith('#')) {
			const codePoint = Number.parseInt(ref.slice(1), 10);
			if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) {
				invalidSvg(`invalid character reference in "${attrName}"`);
			}
			return String.fromCodePoint(codePoint);
		}
		const predefined = XML_PREDEFINED_ENTITIES[ref];
		if (predefined === undefined) {
			invalidSvg(`entity reference "&${ref};" in "${attrName}" is not allowed`);
		}
		return predefined;
	});
}

function decodeCssEscapes(value: string): string {
	return value.replace(/\\([0-9a-fA-F]{1,6}\s?|[\s\S])/gu, (_match, seq: string) => {
		if (/^[0-9a-fA-F]/u.test(seq)) {
			const codePoint = Number.parseInt(seq.trim(), 16);
			if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
				return String.fromCodePoint(codePoint);
			}
			return '';
		}
		return seq;
	});
}

function validateAttributeValueText(name: string, localName: string, text: string): void {
	if (localName === 'href' && !/^#[A-Za-z_][\w:.-]*$/u.test(text)) {
		invalidSvg(`external reference in "${name}" is not allowed`);
	}
	if (/(?:^|[\s("'=])(?:https?:|file:|javascript:|data:|\/\/)/iu.test(text)) {
		invalidSvg(`external URL in "${name}" is not allowed`);
	}
	for (const match of text.matchAll(/url\s*\(([^)]*)\)/giu)) {
		const reference = (match[1] ?? '').trim().replace(/^(['"])(.*)\1$/u, '$2');
		if (!/^#[A-Za-z_][\w:.-]*$/u.test(reference)) invalidSvg(`external url() in "${name}" is not allowed`);
	}
}

const SAFE_SVG_INLINE_STYLE_PROPERTIES = new Set([
	'fill',
	'fill-opacity',
	'fill-rule',
	'stroke',
	'stroke-width',
	'stroke-opacity',
	'stroke-linecap',
	'stroke-linejoin',
	'stroke-miterlimit',
	'stroke-dasharray',
	'stroke-dashoffset',
	'opacity',
	'stop-color',
	'stop-opacity',
	'color',
	'display',
	'visibility',
	'mix-blend-mode',
	'clip-rule',
	'vector-effect',
]);

// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly block ASCII control characters in CSS inline styles
const UNSAFE_INLINE_STYLE_CHARS_RE = /\\|\/\*|\*\/|[@{}<>!]|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u;
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/u;
const NAMED_COLOR_RE = /^[a-z]{3,20}$/iu;
const RGB_COMMA_RE =
	/^rgba?\(\s*(?:\d+(?:\.\d+)?|\.\d+)%?(?:\s*,\s*(?:\d+(?:\.\d+)?|\.\d+)%?){2}(?:\s*,\s*(?:\d+(?:\.\d+)?|\.\d+)%?)?\s*\)$/iu;
const RGB_SPACE_RE =
	/^rgba?\(\s*(?:\d+(?:\.\d+)?|\.\d+)%?\s+(?:\d+(?:\.\d+)?|\.\d+)%?\s+(?:\d+(?:\.\d+)?|\.\d+)%?(?:\s*\/\s*(?:\d+(?:\.\d+)?|\.\d+)%?)?\s*\)$/iu;
const HSL_COMMA_RE =
	/^hsla?\(\s*[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:deg|rad|grad|turn)?\s*,\s*(?:\d+(?:\.\d+)?|\.\d+)%\s*,\s*(?:\d+(?:\.\d+)?|\.\d+)%(?:\s*,\s*(?:\d+(?:\.\d+)?|\.\d+)%?)?\s*\)$/iu;
const HSL_SPACE_RE =
	/^hsla?\(\s*[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:deg|rad|grad|turn)?\s+(?:\d+(?:\.\d+)?|\.\d+)%\s+(?:\d+(?:\.\d+)?|\.\d+)%(?:\s*\/\s*(?:\d+(?:\.\d+)?|\.\d+)%?)?\s*\)$/iu;
const LOCAL_PAINT_URL_RE = /^url\(\s*(?:(['"])#[A-Za-z_][\w.-]*\1|#[A-Za-z_][\w.-]*)\s*\)(?:\s+(.+))?$/iu;
const NON_NEGATIVE_NUMBER_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/u;
const NON_NEGATIVE_PERCENTAGE_RE = /^(?:\d+(?:\.\d+)?|\.\d+)%$/u;
const LENGTH_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|ex|pt|pc|mm|cm|in|%)?$/iu;
const NON_NEGATIVE_LENGTH_RE = /^(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|ex|pt|pc|mm|cm|in|%)?$/iu;

const FILL_RULE_VALUES = new Set(['nonzero', 'evenodd', 'inherit']);
const LINE_CAP_VALUES = new Set(['butt', 'round', 'square', 'inherit']);
const LINE_JOIN_VALUES = new Set(['miter', 'miter-clip', 'round', 'bevel', 'arcs', 'inherit']);
const DISPLAY_VALUES = new Set(['none', 'inline', 'block', 'contents', 'inherit']);
const VISIBILITY_VALUES = new Set(['visible', 'hidden', 'collapse', 'inherit']);
const MIX_BLEND_MODE_VALUES = new Set([
	'normal',
	'multiply',
	'screen',
	'overlay',
	'darken',
	'lighten',
	'color-dodge',
	'color-burn',
	'hard-light',
	'soft-light',
	'difference',
	'exclusion',
	'hue',
	'saturation',
	'color',
	'luminosity',
	'plus-darker',
	'plus-lighter',
	'inherit',
]);
const VECTOR_EFFECT_VALUES = new Set([
	'none',
	'non-scaling-stroke',
	'non-scaling-size',
	'non-rotation',
	'fixed-position',
	'inherit',
]);

function isSafeStaticColorValue(value: string): boolean {
	return (
		HEX_COLOR_RE.test(value) ||
		NAMED_COLOR_RE.test(value) ||
		RGB_COMMA_RE.test(value) ||
		RGB_SPACE_RE.test(value) ||
		HSL_COMMA_RE.test(value) ||
		HSL_SPACE_RE.test(value)
	);
}

function isSafeStaticPaintValue(value: string): boolean {
	const lowered = value.toLowerCase();
	if (lowered === 'none' || lowered === 'inherit' || isSafeStaticColorValue(value)) {
		return true;
	}
	const urlMatch = LOCAL_PAINT_URL_RE.exec(value);
	if (!urlMatch) return false;
	const fallback = urlMatch[2]?.trim();
	if (!fallback) return true;
	const loweredFallback = fallback.toLowerCase();
	return loweredFallback === 'none' || isSafeStaticColorValue(fallback);
}

function isSafeInlineStylePropertyValue(property: string, value: string): boolean {
	const lowered = value.toLowerCase();
	switch (property) {
		case 'fill':
		case 'stroke':
			return isSafeStaticPaintValue(value);
		case 'stop-color':
		case 'color':
			return isSafeStaticColorValue(value);
		case 'opacity':
		case 'fill-opacity':
		case 'stroke-opacity':
		case 'stop-opacity':
			return (
				lowered === 'inherit' || NON_NEGATIVE_NUMBER_RE.test(value) || NON_NEGATIVE_PERCENTAGE_RE.test(value)
			);
		case 'fill-rule':
		case 'clip-rule':
			return FILL_RULE_VALUES.has(lowered);
		case 'stroke-width':
			return lowered === 'inherit' || NON_NEGATIVE_LENGTH_RE.test(value);
		case 'stroke-linecap':
			return LINE_CAP_VALUES.has(lowered);
		case 'stroke-linejoin':
			return LINE_JOIN_VALUES.has(lowered);
		case 'stroke-miterlimit':
			return lowered === 'inherit' || NON_NEGATIVE_NUMBER_RE.test(value);
		case 'stroke-dasharray': {
			if (lowered === 'none' || lowered === 'inherit') return true;
			if (/(?:^,|,$|,\s*,)/u.test(value)) return false;
			const parts = value.split(/[\s,]+/u).filter(Boolean);
			return parts.length > 0 && parts.every((part) => NON_NEGATIVE_LENGTH_RE.test(part));
		}
		case 'stroke-dashoffset':
			return lowered === 'inherit' || LENGTH_RE.test(value);
		case 'display':
			return DISPLAY_VALUES.has(lowered);
		case 'visibility':
			return VISIBILITY_VALUES.has(lowered);
		case 'mix-blend-mode':
			return MIX_BLEND_MODE_VALUES.has(lowered);
		case 'vector-effect':
			return VECTOR_EFFECT_VALUES.has(lowered);
		default:
			return false;
	}
}

function validateInlineStyleAttribute(name: string, text: string): void {
	if (UNSAFE_INLINE_STYLE_CHARS_RE.test(text)) {
		invalidSvg(`unsafe syntax in "${name}" is not allowed`);
	}
	for (const rawDeclaration of text.split(';')) {
		const declaration = rawDeclaration.trim();
		if (!declaration) continue;
		const colonIndex = declaration.indexOf(':');
		if (colonIndex <= 0) {
			invalidSvg(`malformed declaration in "${name}"`);
		}
		const rawProperty = declaration.slice(0, colonIndex).trim();
		const value = declaration.slice(colonIndex + 1).trim();
		if (!rawProperty || !value) {
			invalidSvg(`malformed declaration in "${name}"`);
		}
		if (!/^[a-zA-Z-]+$/u.test(rawProperty)) {
			invalidSvg(`style property "${rawProperty}" in "${name}" is not allowed`);
		}
		const property = rawProperty.toLowerCase();
		if (!SAFE_SVG_INLINE_STYLE_PROPERTIES.has(property)) {
			invalidSvg(`style property "${rawProperty}" in "${name}" is not allowed`);
		}
		validateAttributeValueText(name, 'style', value);
		if (!isSafeInlineStylePropertyValue(property, value)) {
			invalidSvg(`style value for "${property}" in "${name}" is not allowed`);
		}
	}
}

function validateAttribute(name: string, value: unknown): void {
	const normalizedName = name.toLowerCase();
	const rawText = String(value);
	const decodedText = decodeXmlAttributeEntities(rawText, name);
	if (normalizedName === 'xmlns') {
		if (decodedText !== SVG_NAMESPACE) invalidSvg('the default namespace must be SVG');
		return;
	}
	if (normalizedName === 'xmlns:xlink') {
		if (decodedText !== XLINK_NAMESPACE) invalidSvg('the xlink namespace is invalid');
		return;
	}
	if (normalizedName.includes(':') && normalizedName !== 'xlink:href' && normalizedName !== 'xml:space') {
		invalidSvg(`qualified attribute "${name}" is not allowed`);
	}
	const localName = normalizedName.split(':').at(-1)!;
	if (localName.startsWith('on')) invalidSvg(`event attribute "${name}" is not allowed`);
	if (localName === 'src') invalidSvg(`attribute "${name}" is not allowed`);
	if (localName === 'style') {
		validateInlineStyleAttribute(name, decodedText);
		return;
	}
	validateAttributeValueText(name, localName, decodedText);
	const cssDecoded = decodeCssEscapes(decodedText);
	if (cssDecoded !== decodedText) {
		validateAttributeValueText(name, localName, cssDecoded);
	}
}

/**
 * Validate SVG bytes before handing them to a host image decoder and return
 * sanitized XML with benign W3C SVG public DOCTYPE and empty `<style>` stripped.
 */
export function validateSafeSvgSource(bytes: Uint8Array): string {
	if (bytes.byteLength === 0 || bytes.byteLength > MAX_SVG_SOURCE_BYTES) invalidSvg('source size is unsupported');
	let source: string;
	try {
		source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		invalidSvg('source is not valid UTF-8');
	}
	source = source.replace(SAFE_W3C_SVG_PUBLIC_DOCTYPE, '').replace(EMPTY_SVG_STYLE_ELEMENT, '');
	if (/<!\s*(?:doctype|entity)\b|<\?xml-stylesheet\b/iu.test(source)) {
		invalidSvg('DTD, entities, and stylesheets are not allowed');
	}
	if (XMLValidator.validate(source, { allowBooleanAttributes: false }) !== true)
		invalidSvg('source is not well-formed XML');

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
	if (roots.length !== 1 || roots[0]!.name !== 'svg') invalidSvg('a single unqualified <svg> root is required');
	if (roots[0]!.entry[':@']?.xmlns !== SVG_NAMESPACE) invalidSvg('the SVG namespace is required');

	const pending = [roots[0]!.entry];
	let nodeCount = 0;
	while (pending.length > 0) {
		const current = pending.pop()!;
		for (const [name, value] of Object.entries(current)) {
			if (name === ':@' || name.startsWith('#') || name.startsWith('?')) continue;
			if (++nodeCount > MAX_SVG_NODES) invalidSvg('node count exceeds the supported limit');
			if (name.includes(':')) invalidSvg(`qualified element <${name}> is not allowed`);
			if (UNSAFE_SVG_ELEMENTS.has(name.toLowerCase())) invalidSvg(`element <${name}> is not allowed`);
			for (const [attributeName, attributeValue] of Object.entries(current[':@'] ?? {})) {
				validateAttribute(attributeName, attributeValue);
			}
			if (Array.isArray(value)) {
				for (const child of value) {
					if (child && typeof child === 'object' && !Array.isArray(child))
						pending.push(child as ParsedSvgEntry);
				}
			}
		}
	}
	return source;
}
