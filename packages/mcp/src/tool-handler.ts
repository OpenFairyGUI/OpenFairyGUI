import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
	BACKEND_CAPABILITY_SCHEMA_VERSION,
	BACKEND_CONTRACT_VERSION,
	type BackendRuntime,
	type BackendMethodName,
} from '@openfairygui/backend';
import {
	isOpenFairyGuiMcpPayloadWithinBudget,
	OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS,
	type OpenFairyGuiBackendToolName,
} from './tool-definitions.js';

import { decodeToolBytes, focusContractIssues, CONTRACT_SNAPSHOT } from './contract-schema.js';
import {
	failureSummaryText,
	formatBackendResultText,
	PLACEHOLDER_SUCCESS_TEXT,
	resolveTextMirrorOptions,
	type OpenFairyGuiMcpTextContentMode,
	type ResolvedTextMirrorOptions,
} from './text-mirror.js';
import type { McpUnhandledFailure, McpResponseBudgetFailure } from './tool-metadata.js';

export type { OpenFairyGuiMcpTextContentMode };

export type OpenFairyGuiBackendRuntime = Pick<BackendRuntime, BackendMethodName>;

/** Context passed to an `OpenFairyGuiMcpToolPolicy.afterCall` hook. */
export interface OpenFairyGuiMcpToolAfterCallContext {
	readonly toolName: OpenFairyGuiBackendToolName;
	readonly input: Readonly<Record<string, unknown>>;
	readonly result: Readonly<CallToolResult>;
	readonly backendResult: unknown;
	readonly isError: boolean;
}

/** Controlled return value from `OpenFairyGuiMcpToolPolicy.afterCall`. */
export interface OpenFairyGuiMcpToolAfterCallReturn {
	/** Additional non-structural content blocks appended as `content[1+]`, leaving `content[0]` and `structuredContent` untouched. */
	appendContent?: CallToolResult['content'];
}

/** Host policy hooks run around a single Backend invocation without altering canonical contracts. */
export interface OpenFairyGuiMcpToolPolicy {
	/** Explicit Host-owned failure envelope, carried in structuredContent.backendResult when `beforeCall` returns a failure. */
	failureSchema?: z.ZodType<{ ok: false }>;
	/** Return a declared failure (requires `failureSchema`) to stop, or undefined to call Backend with the original input. */
	beforeCall?: (
		input: Readonly<Record<string, unknown>>,
	) => { ok: false } | undefined | Promise<{ ok: false } | undefined>;
	/**
	 * Optional post-execution hook called after Backend execution completes and text mirroring finishes
	 * (skipped when `beforeCall` short-circuits or input validation fails).
	 * May return `{ appendContent }` blocks appended as `content[1+]` without mutating `content[0]` or
	 * `structuredContent`. Listener errors and oversized appendages are isolated so committed Backend
	 * results stay intact.
	 */
	afterCall?: (context: OpenFairyGuiMcpToolAfterCallContext) =>
		| OpenFairyGuiMcpToolAfterCallReturn
		| void
		| Promise<
				| OpenFairyGuiMcpToolAfterCallReturn
				// biome-ignore lint/suspicious/noConfusingVoidType: allow async void callbacks under strict TS
				| void
		  >;
	/**
	 * Optional list of existing optional top-level fields of this tool's canonical `inputSchema`
	 * that this host requires (for example, `['expectedRevision']` on `openfairygui_backend_save_session`).
	 * Monotonically tightens both advertised `tools/list` JSON Schema and runtime validation.
	 */
	requiredFields?: readonly string[];
}

function measureCallToolResultBytes(contentText: string, payloadBytes: number, isError: boolean): number {
	const wrapperBytes =
		Buffer.byteLength(
			JSON.stringify({
				content: [{ type: 'text', text: contentText }],
				structuredContent: { backendResult: null },
				isError,
			}),
			'utf8',
		) - 4;
	return wrapperBytes + payloadBytes;
}

function fitContentTextToResponseBudget(
	wirePayload: unknown,
	isError: boolean,
	paths: readonly string[][],
	mirrorOptions: ResolvedTextMirrorOptions,
	payloadBytes: number,
	maxResponseBytes: number,
): string {
	const emptyBytes = measureCallToolResultBytes('', payloadBytes, isError);
	if (emptyBytes >= maxResponseBytes) {
		return isError ? failureSummaryText(wirePayload) : PLACEHOLDER_SUCCESS_TEXT;
	}
	const availableWireBytes = maxResponseBytes - emptyBytes;
	// Shrink text mirror budget without failing an otherwise valid structuredContent payload.
	let candidateMaxBytes = Math.min(mirrorOptions.maxBytes, availableWireBytes);
	for (let attempt = 0; attempt < 6 && candidateMaxBytes >= 64; attempt += 1) {
		const candidate = formatBackendResultText(wirePayload, isError, paths, {
			...mirrorOptions,
			maxBytes: candidateMaxBytes,
		});
		if (measureCallToolResultBytes(candidate, payloadBytes, isError) <= maxResponseBytes) {
			return candidate;
		}
		candidateMaxBytes = Math.floor(candidateMaxBytes / 2);
	}
	const fallback = isError ? failureSummaryText(wirePayload) : PLACEHOLDER_SUCCESS_TEXT;
	if (measureCallToolResultBytes(fallback, payloadBytes, isError) <= maxResponseBytes) {
		return fallback;
	}
	const tiny = isError ? '{"ok":false,"truncated":true}' : '{"ok":true,"truncated":true}';
	return measureCallToolResultBytes(tiny, payloadBytes, isError) <= maxResponseBytes ? tiny : fallback;
}

function encodeBytesAlongPath(value: unknown, parts: readonly string[]): unknown {
	if (!value || typeof value !== 'object') return value;
	const [key, ...rest] = parts;
	if (Array.isArray(value)) {
		let changed = false;
		const nextArray = value.map((item, index) => {
			if (key !== '*' && key !== String(index)) return item;
			const next = rest.length
				? encodeBytesAlongPath(item, rest)
				: item instanceof Uint8Array
					? Buffer.from(item).toString('base64')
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
		const next = rest.length
			? encodeBytesAlongPath(current, rest)
			: current instanceof Uint8Array
				? Buffer.from(current).toString('base64')
				: current;
		if (next !== current) {
			copy ??= { ...record };
			copy[name] = next;
		}
	}
	return copy ?? value;
}

function jsonResult(
	payload: unknown,
	isError = false,
	paths: readonly string[][] = [],
	mirrorOptions: ResolvedTextMirrorOptions = resolveTextMirrorOptions(),
	maxResponseBytes?: number,
): { result: CallToolResult; serializedBytes: number } {
	let encodedPayload: unknown = payload;
	if (paths.length > 0) {
		let envelope: unknown = { backendResult: payload };
		for (const path of paths) envelope = encodeBytesAlongPath(envelope, path);
		encodedPayload = (envelope as { backendResult: unknown }).backendResult;
	}
	const text = JSON.stringify(encodedPayload);
	const payloadBytes = Buffer.byteLength(text, 'utf8');
	const wirePayload = JSON.parse(text) as unknown;
	let contentText = formatBackendResultText(wirePayload, isError, paths, mirrorOptions);
	let serializedBytes = measureCallToolResultBytes(contentText, payloadBytes, isError);
	if (maxResponseBytes !== undefined && serializedBytes > maxResponseBytes) {
		const fitted = fitContentTextToResponseBudget(
			wirePayload,
			isError,
			paths,
			mirrorOptions,
			payloadBytes,
			maxResponseBytes,
		);
		const fittedBytes = measureCallToolResultBytes(fitted, payloadBytes, isError);
		if (fittedBytes < serializedBytes) {
			contentText = fitted;
			serializedBytes = fittedBytes;
		}
	}
	const content: CallToolResult['content'] = [
		{
			type: 'text',
			text: contentText,
		},
	];
	return {
		result: {
			content,
			structuredContent: {
				backendResult: wirePayload,
			},
			isError,
		},
		serializedBytes,
	};
}

function isBackendFailure(value: unknown): boolean {
	return typeof value === 'object' && value !== null && 'ok' in value && (value as { ok?: unknown }).ok === false;
}

function unhandledBackendFailure(startedAt: number): McpUnhandledFailure {
	return {
		ok: false,
		meta: {
			requestId: crypto.randomUUID(),
			durationMs: Math.max(0, Date.now() - startedAt),
			warnings: [],
			diagnostics: [],
			stage: 'runtime',
			contractVersion: BACKEND_CONTRACT_VERSION,
			capabilitySchemaVersion: BACKEND_CAPABILITY_SCHEMA_VERSION,
		},
		error: {
			code: 'backend_unhandled_error',
			message: 'Backend tool execution failed.',
		},
	};
}

export interface CallOpenFairyGuiBackendToolOptions {
	/** Controls how `backendResult` is mirrored into `content[].text`. Defaults to `'json'`. */
	textContentMode?: OpenFairyGuiMcpTextContentMode;
	/** Maximum UTF-8 byte budget for the mirrored `content[].text` block in `'json'` mode. Defaults to 256 KiB. */
	textContentMaxBytes?: number;
}

export interface ExecuteOpenFairyGuiBackendToolOptions extends CallOpenFairyGuiBackendToolOptions {
	prevalidatedInput?: boolean;
}

function isValidContentBlock(entry: unknown): entry is CallToolResult['content'][number] {
	return (
		typeof entry === 'object' &&
		entry !== null &&
		!Array.isArray(entry) &&
		typeof (entry as { type?: unknown }).type === 'string' &&
		(entry as { type: string }).type.length > 0
	);
}

function applyAfterCallContent(
	name: OpenFairyGuiBackendToolName,
	baseResult: CallToolResult,
	appendContent: unknown,
	maxResponseBytes: number | undefined,
): CallToolResult {
	if (!Array.isArray(appendContent) || appendContent.length === 0) return baseResult;
	const baseContent0 = baseResult.content[0];
	if (!baseContent0) return baseResult;
	const accepted: CallToolResult['content'] = [];
	for (const entry of appendContent) {
		if (!isValidContentBlock(entry)) {
			console.error(`[openfairygui-mcp] ${name} afterCall returned an invalid content block; skipping.`);
			continue;
		}
		const cloned = structuredClone(entry);
		const candidateContent: CallToolResult['content'] = [baseContent0, ...accepted, cloned];
		if (maxResponseBytes !== undefined) {
			const candidateBytes = Buffer.byteLength(
				JSON.stringify({
					content: candidateContent,
					structuredContent: baseResult.structuredContent,
					isError: Boolean(baseResult.isError),
				}),
				'utf8',
			);
			if (candidateBytes > maxResponseBytes) {
				console.error(
					`[openfairygui-mcp] ${name} afterCall appendContent exceeded maxResponseBytes (${maxResponseBytes}); dropping overflow block to preserve Backend result.`,
				);
				continue;
			}
		}
		accepted.push(cloned);
	}
	if (accepted.length === 0) return baseResult;
	return {
		...baseResult,
		content: [baseContent0, ...accepted],
	};
}

export async function executeOpenFairyGuiBackendTool(
	runtime: OpenFairyGuiBackendRuntime,
	name: OpenFairyGuiBackendToolName,
	input: Record<string, unknown>,
	policy?: OpenFairyGuiMcpToolPolicy,
	options: ExecuteOpenFairyGuiBackendToolOptions = {},
): Promise<CallToolResult> {
	const definition = OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS.find((entry) => entry.name === name);
	if (!definition) throw new RangeError(`Unknown OpenFairyGUI backend MCP tool: ${name}`);
	const mirrorOptions = resolveTextMirrorOptions(options);
	const bytePaths = CONTRACT_SNAPSHOT.tools[definition.backendMethod].bytePaths;
	let parsed: Record<string, unknown>;
	if (options.prevalidatedInput) {
		parsed = input;
	} else {
		if (!isOpenFairyGuiMcpPayloadWithinBudget(input, bytePaths)) {
			throw new RangeError('MCP input exceeds the depth, node, key, string, or byte budget.');
		}
		const checked = definition.inputSchema.safeParse(input);
		if (!checked.success) throw new z.ZodRealError(focusContractIssues(checked.error.issues, input));
		parsed = checked.data as Record<string, unknown>;
		if (policy?.requiredFields?.length) {
			const missingIssues = policy.requiredFields
				.filter((field) => parsed[field] === undefined)
				.map((field) => ({
					code: 'custom' as const,
					path: [field],
					message: `Host policy requires field "${field}".`,
				}));
			if (missingIssues.length > 0) throw new z.ZodRealError(missingIssues);
		}
	}
	const startedAt = Date.now();
	try {
		let hostFailure = policy?.beforeCall ? await policy.beforeCall(structuredClone(parsed)) : undefined;
		if (hostFailure !== undefined) {
			if (!policy?.failureSchema) {
				throw new TypeError('Host policy returning a failure must declare failureSchema.');
			}
			hostFailure = policy.failureSchema.parse(hostFailure);
			if (!isBackendFailure(hostFailure)) throw new TypeError('Host policy must return a failure or undefined.');
		}
		const result =
			hostFailure ??
			(await Reflect.apply(
				runtime[definition.backendMethod],
				runtime,
				definition.backendMethod === 'getCapabilities' ? [] : [decodeToolBytes(parsed, bytePaths)],
			));
		let encoded = jsonResult(
			result,
			isBackendFailure(result),
			CONTRACT_SNAPSHOT.tools[definition.backendMethod].outputBytePaths,
			mirrorOptions,
			definition.maxResponseBytes,
		);
		if (definition.maxResponseBytes !== undefined && encoded.serializedBytes > definition.maxResponseBytes) {
			encoded = jsonResult(
				{
					...unhandledBackendFailure(startedAt),
					error: {
						code: 'mcp_response_budget_exceeded',
						message: 'The complete MCP tool response exceeds its byte limit.',
						maxBytes: definition.maxResponseBytes,
					},
				} satisfies McpResponseBudgetFailure,
				true,
				[],
				mirrorOptions,
			);
			hostFailure = undefined;
		}
		if (hostFailure === undefined) definition.outputSchema.parse(encoded.result.structuredContent);
		else policy!.failureSchema!.parse(encoded.result.structuredContent?.backendResult);

		let finalResult = encoded.result;
		if (hostFailure === undefined && policy?.afterCall) {
			const backendPayload = (finalResult.structuredContent as { backendResult?: unknown } | undefined)
				?.backendResult;
			try {
				const hookOutput = await policy.afterCall({
					toolName: name,
					input: structuredClone(parsed),
					result: structuredClone(finalResult),
					backendResult: structuredClone(backendPayload),
					isError: Boolean(finalResult.isError),
				});
				if (hookOutput && typeof hookOutput === 'object' && 'appendContent' in hookOutput) {
					finalResult = applyAfterCallContent(
						name,
						finalResult,
						hookOutput.appendContent,
						definition.maxResponseBytes,
					);
				}
			} catch (afterError) {
				console.error(`[openfairygui-mcp] ${name} afterCall hook failed (isolated):`, afterError);
			}
		}
		return finalResult;
	} catch (error) {
		const failure = unhandledBackendFailure(startedAt);
		// Callers get a stable envelope without internals; the host keeps the cause on stderr, which stdio leaves free.
		console.error(`[openfairygui-mcp] ${name} failed (requestId ${failure.meta.requestId}):`, error);
		return jsonResult(failure, true, [], mirrorOptions).result;
	}
}

export async function callOpenFairyGuiBackendTool(
	runtime: OpenFairyGuiBackendRuntime,
	name: OpenFairyGuiBackendToolName,
	input: Record<string, unknown>,
	policy?: OpenFairyGuiMcpToolPolicy,
	options?: CallOpenFairyGuiBackendToolOptions,
): Promise<CallToolResult> {
	return executeOpenFairyGuiBackendTool(runtime, name, input, policy, options);
}
