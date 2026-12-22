export type OpenFairyGuiMcpTextContentMode = 'json' | 'summary' | 'placeholder';

export const DEFAULT_TEXT_CONTENT_MODE: OpenFairyGuiMcpTextContentMode = 'json';
export const DEFAULT_TEXT_CONTENT_MAX_BYTES = 262_144;
export const MIN_TEXT_CONTENT_MAX_BYTES = 256;
export const MAX_TEXT_CONTENT_MAX_BYTES = 4_194_304;

const BINARY_LEAF_REDACT_THRESHOLD_CHARS = 256;
const STRING_LEAF_REDACT_THRESHOLD_CHARS = 16_384;
const STRING_LEAF_PREVIEW_CHARS = 1_024;
const TRUNCATED_ARRAY_ITEM_LIMIT = 8;

export const PLACEHOLDER_SUCCESS_TEXT = 'Result available in structuredContent.backendResult.';

const VALID_TEXT_CONTENT_MODES = new Set<OpenFairyGuiMcpTextContentMode>(['json', 'summary', 'placeholder']);

export interface ResolvedTextMirrorOptions {
	mode: OpenFairyGuiMcpTextContentMode;
	maxBytes: number;
}

export function resolveTextMirrorOptions(options?: {
	textContentMode?: OpenFairyGuiMcpTextContentMode;
	textContentMaxBytes?: number;
}): ResolvedTextMirrorOptions {
	const mode = options?.textContentMode ?? DEFAULT_TEXT_CONTENT_MODE;
	if (!VALID_TEXT_CONTENT_MODES.has(mode)) {
		throw new RangeError(
			`Unsupported OpenFairyGUI MCP textContentMode: ${String(mode)}. Expected "json", "summary", or "placeholder".`,
		);
	}
	const maxBytes = options?.textContentMaxBytes ?? DEFAULT_TEXT_CONTENT_MAX_BYTES;
	if (
		typeof maxBytes !== 'number' ||
		!Number.isSafeInteger(maxBytes) ||
		maxBytes < MIN_TEXT_CONTENT_MAX_BYTES ||
		maxBytes > MAX_TEXT_CONTENT_MAX_BYTES
	) {
		throw new RangeError(
			`textContentMaxBytes must be an integer between ${MIN_TEXT_CONTENT_MAX_BYTES} and ${MAX_TEXT_CONTENT_MAX_BYTES}.`,
		);
	}
	return { mode, maxBytes };
}

function asRecord(value: unknown): Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function safeSliceChars(value: string, maxChars: number): string {
	if (maxChars <= 0) return '';
	if (value.length <= maxChars) return value;
	const code = value.charCodeAt(maxChars - 1);
	const end = code >= 0xd800 && code <= 0xdbff ? maxChars - 1 : maxChars;
	return value.slice(0, end);
}

function boundedString(value: unknown, limit: number): string | undefined {
	return typeof value === 'string' ? safeSliceChars(value, limit) : undefined;
}

function decodedBase64ByteLength(value: string): number {
	const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
	return Math.max(0, Math.floor((value.length * 3) / 4) - padding);
}

function collectDiagnosticCodes(payload: unknown): { codes: string[]; truncated: boolean } {
	const root = asRecord(payload);
	const error = asRecord(root.error);
	const meta = asRecord(root.meta);
	const codes = new Set<string>();
	let truncated = false;
	for (const entries of [error.issues, error.diagnostics, meta.diagnostics]) {
		if (!Array.isArray(entries)) continue;
		for (const entry of entries) {
			const code = boundedString(asRecord(entry).code, 128);
			if (!code || codes.has(code)) continue;
			if (codes.size === 32) {
				truncated = true;
				break;
			}
			codes.add(code);
		}
	}
	return { codes: [...codes], truncated };
}

function extractSummaryMeta(payload: unknown): Record<string, unknown> {
	const meta = asRecord(asRecord(payload).meta);
	const summary: Record<string, unknown> = {};
	const requestId = boundedString(meta.requestId, 128);
	const sessionId = boundedString(meta.sessionId, 256);
	const stage = boundedString(meta.stage, 64);
	if (requestId !== undefined) summary.requestId = requestId;
	if (sessionId !== undefined) summary.sessionId = sessionId;
	if (typeof meta.revision === 'number' && Number.isFinite(meta.revision)) summary.revision = meta.revision;
	if (stage !== undefined) summary.stage = stage;
	return summary;
}

export function failureSummaryText(payload: unknown): string {
	const root = asRecord(payload);
	const error = asRecord(root.error);
	const meta = asRecord(root.meta);
	const { codes, truncated } = collectDiagnosticCodes(payload);
	return JSON.stringify({
		ok: false,
		error: { code: boundedString(error.code, 128), message: boundedString(error.message, 1024) },
		diagnosticCodes: codes,
		...(truncated ? { diagnosticCodesTruncated: true } : {}),
		requestId: boundedString(meta.requestId, 128),
		fullResult: 'structuredContent.backendResult',
	});
}

export function successSummaryText(payload: unknown): string {
	const summaryMeta = extractSummaryMeta(payload);
	return JSON.stringify({
		ok: true,
		...(Object.keys(summaryMeta).length > 0 ? { meta: summaryMeta } : {}),
		fullResult: 'structuredContent.backendResult',
	});
}

function redactBytePathInPayload(value: unknown, parts: readonly string[]): unknown {
	if (!value || typeof value !== 'object') return value;
	const [key, ...rest] = parts;
	if (key === undefined) return value;
	if (Array.isArray(value)) {
		let changed = false;
		const nextArray = value.map((item, index) => {
			if (key !== '*' && key !== String(index)) return item;
			const next =
				rest.length > 0
					? redactBytePathInPayload(item, rest)
					: typeof item === 'string' && item.length > BINARY_LEAF_REDACT_THRESHOLD_CHARS
						? `[base64 omitted from text mirror: ${decodedBase64ByteLength(item)} bytes; full payload in structuredContent.backendResult]`
						: item;
			if (next !== item) changed = true;
			return next;
		});
		return changed ? nextArray : value;
	}
	const record = value as Record<string, unknown>;
	let copy: Record<string, unknown> | undefined;
	for (const name of key === '*' ? Object.keys(record) : [key]) {
		if (!Object.hasOwn(record, name)) continue;
		const current = record[name];
		const next =
			rest.length > 0
				? redactBytePathInPayload(current, rest)
				: typeof current === 'string' && current.length > BINARY_LEAF_REDACT_THRESHOLD_CHARS
					? `[base64 omitted from text mirror: ${decodedBase64ByteLength(current)} bytes; full payload in structuredContent.backendResult]`
					: current;
		if (next !== current) {
			copy ??= { ...record };
			copy[name] = next;
		}
	}
	return copy ?? value;
}

function redactOversizedStrings(value: unknown): unknown {
	if (typeof value === 'string') {
		if (value.length <= STRING_LEAF_REDACT_THRESHOLD_CHARS) return value;
		return `${safeSliceChars(value, STRING_LEAF_PREVIEW_CHARS)}... [truncated ${value.length} chars; full value in structuredContent.backendResult]`;
	}
	if (!value || typeof value !== 'object') return value;
	if (Array.isArray(value)) {
		let changed = false;
		const nextArray = value.map((item) => {
			const next = redactOversizedStrings(item);
			if (next !== item) changed = true;
			return next;
		});
		return changed ? nextArray : value;
	}
	const record = value as Record<string, unknown>;
	let copy: Record<string, unknown> | undefined;
	for (const [key, current] of Object.entries(record)) {
		const next = redactOversizedStrings(current);
		if (next !== current) {
			copy ??= { ...record };
			copy[key] = next;
		}
	}
	return copy ?? value;
}

function compactValueForTruncatedError(value: unknown, depth = 0): unknown {
	if (typeof value === 'string') {
		return value.length > 512 ? `${safeSliceChars(value, 512)}...` : value;
	}
	if (!value || typeof value !== 'object') return value;
	if (depth >= 4) return '[truncated]';
	if (Array.isArray(value)) {
		const items = value
			.slice(0, TRUNCATED_ARRAY_ITEM_LIMIT)
			.map((item) => compactValueForTruncatedError(item, depth + 1));
		if (value.length > TRUNCATED_ARRAY_ITEM_LIMIT) {
			items.push(`[+${value.length - TRUNCATED_ARRAY_ITEM_LIMIT} more items in structuredContent.backendResult]`);
		}
		return items;
	}
	const compacted: Record<string, unknown> = {};
	const entries = Object.entries(value as Record<string, unknown>);
	for (const [key, entry] of entries.slice(0, 24)) {
		compacted[key] = compactValueForTruncatedError(entry, depth + 1);
	}
	if (entries.length > 24) {
		compacted._truncatedKeys = entries.length - 24;
	}
	return compacted;
}

function fitStringPreview(
	build: (preview?: string) => Record<string, unknown>,
	source: string,
	maxBytes: number,
): string | null {
	const skeleton = JSON.stringify(build(undefined));
	if (Buffer.byteLength(skeleton, 'utf8') > maxBytes) return null;
	if (!source) return skeleton;

	let low = 0;
	let high = source.length;
	let best: string | null = null;
	while (low <= high) {
		const mid = Math.floor((low + high) / 2);
		const candidate = JSON.stringify(build(`${safeSliceChars(source, mid)}...`));
		if (Buffer.byteLength(candidate, 'utf8') <= maxBytes) {
			best = candidate;
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}
	if (!best || high < 16) return skeleton;
	return best;
}

function buildTruncatedFailureJson(payload: unknown, originalBytes: number, maxBytes: number): string {
	const root = asRecord(payload);
	const error = asRecord(root.error);
	const summaryMeta = extractSummaryMeta(payload);
	const { codes, truncated: diagnosticCodesTruncated } = collectDiagnosticCodes(payload);

	// 1. Preserve compacted error details including Host policy custom fields (e.g. approval metadata).
	const compactedError = compactValueForTruncatedError(error);
	const richCandidate = JSON.stringify({
		ok: false,
		...(Object.keys(summaryMeta).length > 0 ? { meta: summaryMeta } : {}),
		error: compactedError,
		...(codes.length > 0 ? { diagnosticCodes: codes } : {}),
		...(diagnosticCodesTruncated ? { diagnosticCodesTruncated: true } : {}),
		truncated: true,
		originalBytes,
		maxTextBytes: maxBytes,
		fullResult: 'structuredContent.backendResult',
	});
	if (Buffer.byteLength(richCandidate, 'utf8') <= maxBytes) return richCandidate;

	// 2. Fall back to bounded error summary with optional shrunk message.
	const errorCode = boundedString(error.code, 128);
	const rawMessage = typeof error.message === 'string' ? error.message : undefined;
	const requestId = boundedString(asRecord(root.meta).requestId, 128);
	const summaryBase = (message?: string): Record<string, unknown> => ({
		ok: false,
		error: {
			...(errorCode !== undefined ? { code: errorCode } : {}),
			...(message !== undefined ? { message } : {}),
		},
		...(codes.length > 0 ? { diagnosticCodes: codes } : {}),
		...(diagnosticCodesTruncated ? { diagnosticCodesTruncated: true } : {}),
		...(requestId !== undefined ? { requestId } : {}),
		truncated: true,
		originalBytes,
		maxTextBytes: maxBytes,
		fullResult: 'structuredContent.backendResult',
	});
	const withMessage = rawMessage
		? fitStringPreview((preview) => summaryBase(preview), safeSliceChars(rawMessage, 1024), maxBytes)
		: null;
	if (withMessage !== null) return withMessage;

	const compactBase = (message?: string): Record<string, unknown> => ({
		ok: false,
		error: {
			...(errorCode !== undefined ? { code: errorCode } : {}),
			...(message !== undefined ? { message } : {}),
		},
		truncated: true,
		fullResult: 'structuredContent.backendResult',
	});
	const compactFitted = rawMessage
		? fitStringPreview((preview) => compactBase(preview), safeSliceChars(rawMessage, 512), maxBytes)
		: null;
	if (compactFitted !== null) return compactFitted;

	const minimal = JSON.stringify(compactBase(undefined));
	if (Buffer.byteLength(minimal, 'utf8') <= maxBytes) return minimal;

	const tiny = JSON.stringify({ ok: false, ...(errorCode ? { code: errorCode } : {}), truncated: true });
	return Buffer.byteLength(tiny, 'utf8') <= maxBytes ? tiny : '{"ok":false,"truncated":true}';
}

function buildTruncatedSuccessJson(
	payload: unknown,
	mirroredJson: string,
	originalBytes: number,
	maxBytes: number,
): string {
	const summaryMeta = extractSummaryMeta(payload);
	const withMeta = fitStringPreview(
		(preview) => ({
			ok: true,
			...(Object.keys(summaryMeta).length > 0 ? { meta: summaryMeta } : {}),
			truncated: true,
			originalBytes,
			maxTextBytes: maxBytes,
			fullResult: 'structuredContent.backendResult',
			...(preview !== undefined ? { preview } : {}),
		}),
		mirroredJson,
		maxBytes,
	);
	if (withMeta !== null) return withMeta;

	const withoutMeta = fitStringPreview(
		(preview) => ({
			ok: true,
			truncated: true,
			fullResult: 'structuredContent.backendResult',
			...(preview !== undefined ? { preview } : {}),
		}),
		mirroredJson,
		maxBytes,
	);
	if (withoutMeta !== null) return withoutMeta;

	const minimal = JSON.stringify({ ok: true, truncated: true, fullResult: 'structuredContent.backendResult' });
	return Buffer.byteLength(minimal, 'utf8') <= maxBytes ? minimal : '{"ok":true,"truncated":true}';
}

export function formatBackendResultText(
	wirePayload: unknown,
	isError: boolean,
	outputBytePaths: readonly string[][],
	options: ResolvedTextMirrorOptions,
): string {
	if (options.mode === 'placeholder') {
		return isError ? failureSummaryText(wirePayload) : PLACEHOLDER_SUCCESS_TEXT;
	}
	if (options.mode === 'summary') {
		return isError ? failureSummaryText(wirePayload) : successSummaryText(wirePayload);
	}

	let mirrored = wirePayload;
	for (const path of outputBytePaths) {
		const payloadPath = path[0] === 'backendResult' ? path.slice(1) : path;
		if (payloadPath.length > 0) {
			mirrored = redactBytePathInPayload(mirrored, payloadPath);
		}
	}
	mirrored = redactOversizedStrings(mirrored);
	const mirroredJson = JSON.stringify(mirrored);
	const mirroredBytes = Buffer.byteLength(mirroredJson, 'utf8');
	if (mirroredBytes <= options.maxBytes) {
		return mirroredJson;
	}
	return isError
		? buildTruncatedFailureJson(wirePayload, mirroredBytes, options.maxBytes)
		: buildTruncatedSuccessJson(wirePayload, mirroredJson, mirroredBytes, options.maxBytes);
}
