import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

/** Accepted input schema forms for client-metadata stripping helpers: a Zod object or a raw Zod shape. */
export type ClientMetadataToolInputSchema = z.ZodObject | z.ZodRawShape;

type InferClientMetadataToolInput<TInput extends ClientMetadataToolInputSchema | undefined> = TInput extends z.ZodObject
	? z.infer<TInput>
	: TInput extends z.ZodRawShape
		? z.infer<z.ZodObject<TInput>>
		: Record<string, never>;

export interface ClientMetadataStrippingOptions {
	/**
	 * Top-level client-injected metadata keys (for example, `['toolSummary']`) stripped from
	 * raw tool arguments before strict schema validation, unless explicitly declared by the tool.
	 */
	stripClientMetadataKeys?: readonly string[];
	/**
	 * Optional pre-validation input normalizer invoked on a shallow copy of the stripped arguments.
	 */
	beforeValidate?: (toolName: string, input: Record<string, unknown>) => Record<string, unknown>;
}

function toKeySet(keys: readonly string[] | ReadonlySet<string> | undefined): ReadonlySet<string> {
	if (!keys) return EMPTY_KEY_SET;
	return keys instanceof Set ? keys : new Set(keys);
}

const EMPTY_KEY_SET: ReadonlySet<string> = new Set<string>();

/**
 * Strips undeclared top-level client metadata keys (such as `toolSummary`) from raw tool arguments.
 * Keys listed in `declaredKeys` are preserved even when also present in `stripKeys`.
 */
export function stripClientMetadataArgs(
	args: Record<string, unknown>,
	stripKeys: readonly string[] | ReadonlySet<string>,
	declaredKeys?: readonly string[] | ReadonlySet<string>,
): Record<string, unknown> {
	const stripSet = toKeySet(stripKeys);
	if (stripSet.size === 0) return args;
	const declaredSet = toKeySet(declaredKeys);
	let needsStrip = false;
	for (const key of stripSet) {
		if (!declaredSet.has(key) && Object.hasOwn(args, key)) {
			needsStrip = true;
			break;
		}
	}
	if (!needsStrip) return args;
	const next: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(args)) {
		if (stripSet.has(key) && !declaredSet.has(key)) continue;
		next[key] = value;
	}
	return next;
}

function normalizeRawToolArgs(
	toolName: string,
	raw: Record<string, unknown>,
	stripSet: ReadonlySet<string>,
	declaredSet: ReadonlySet<string>,
	beforeValidate?: (toolName: string, input: Record<string, unknown>) => Record<string, unknown>,
): Record<string, unknown> {
	let next = stripClientMetadataArgs(raw, stripSet, declaredSet);
	if (beforeValidate) {
		const copy = next === raw ? { ...raw } : next;
		const transformed = beforeValidate(toolName, copy);
		if (transformed && typeof transformed === 'object' && !Array.isArray(transformed)) {
			next = transformed;
		}
	}
	return next;
}

/**
 * Replaces own enumerable properties on Zod's freshly allocated parsed object with `source`
 * inside `superRefine`, preserving `_zod.def.type === 'object'` required by MCP SDK discovery
 * while propagating stripped keys, `beforeValidate` edits, and Zod defaults to tool handlers.
 */
export function replaceObjectProperties(target: Record<string, unknown>, source: Record<string, unknown>): void {
	for (const key of Object.keys(target)) {
		if (!Object.hasOwn(source, key)) {
			delete target[key];
		}
	}
	for (const [key, value] of Object.entries(source)) {
		Object.defineProperty(target, key, {
			value,
			enumerable: true,
			configurable: true,
			writable: true,
		});
	}
}

function isZodObjectSchema(schema: ClientMetadataToolInputSchema): schema is z.ZodObject {
	return (
		typeof schema === 'object' &&
		schema !== null &&
		'_zod' in schema &&
		typeof (schema as { safeParse?: unknown }).safeParse === 'function'
	);
}

function normalizeToZodObject(schema: ClientMetadataToolInputSchema): z.ZodObject {
	if (isZodObjectSchema(schema)) return schema;
	return z.strictObject(schema);
}

/**
 * Wraps a Zod object schema or raw Zod shape so `tools/list` advertises the original strict JSON Schema
 * while runtime validation strips undeclared client metadata keys, runs optional `beforeValidate` once,
 * and outputs the validated/defaulted payload directly without monkey-patching `McpServer` internals.
 */
export function wrapToolInputSchemaWithClientMetadataStripping(
	toolName: string,
	schema: ClientMetadataToolInputSchema,
	options: ClientMetadataStrippingOptions = {},
): z.ZodObject {
	const objectSchema = normalizeToZodObject(schema);
	const stripSet = toKeySet(options.stripClientMetadataKeys);
	const beforeValidate = options.beforeValidate;
	if (stripSet.size === 0 && !beforeValidate) return objectSchema;
	const declaredSet = new Set<string>(Object.keys(objectSchema.shape));

	let cachedMetadata: Record<string, unknown> | undefined;
	const getMetadata = (): Record<string, unknown> => {
		if (!cachedMetadata) {
			cachedMetadata = { ...z.toJSONSchema(objectSchema, { target: 'draft-07', io: 'input', reused: 'ref' }) };
		}
		return cachedMetadata;
	};
	const lazyMetadata = new Proxy(
		{},
		{
			get: (_target, key) => Reflect.get(getMetadata(), key),
			ownKeys: () => Reflect.ownKeys(getMetadata()),
			getOwnPropertyDescriptor: (_target, key) => Object.getOwnPropertyDescriptor(getMetadata(), key),
		},
	);

	return z
		.looseObject({})
		.superRefine((rawValue, context) => {
			const normalized = normalizeRawToolArgs(toolName, rawValue, stripSet, declaredSet, beforeValidate);
			const parsed = objectSchema.safeParse(normalized);
			if (!parsed.success) {
				for (const issue of parsed.error.issues) context.addIssue({ ...issue });
				return;
			}
			replaceObjectProperties(rawValue, parsed.data);
		})
		.meta(lazyMetadata);
}

export interface RegisterToolWithClientMetadataStrippingConfig<
	TInput extends ClientMetadataToolInputSchema | undefined = ClientMetadataToolInputSchema | undefined,
	TOutput extends z.ZodType | undefined = z.ZodType | undefined,
> {
	title?: string;
	description?: string;
	inputSchema?: TInput;
	outputSchema?: TOutput;
	annotations?: ToolAnnotations;
	_meta?: Record<string, unknown>;
}

/**
 * Registers a custom host tool on any `McpServer` using the same client-metadata stripping and
 * optional `beforeValidate` pipeline as `createOpenFairyGuiMcpServer()`, keeping `tools/list`
 * schemas strict while passing stripped, validated arguments to `handler` with single-pass validation.
 */
export function registerToolWithClientMetadataStripping<
	TInput extends ClientMetadataToolInputSchema | undefined = undefined,
	TOutput extends z.ZodType | undefined = undefined,
>(
	server: McpServer,
	name: string,
	config: RegisterToolWithClientMetadataStrippingConfig<TInput, TOutput>,
	handler: (args: InferClientMetadataToolInput<TInput>, extra: unknown) => CallToolResult | Promise<CallToolResult>,
	options: ClientMetadataStrippingOptions = {},
): RegisteredTool {
	const baseSchema = config.inputSchema ? normalizeToZodObject(config.inputSchema) : z.strictObject({});
	const wrappedSchema = wrapToolInputSchemaWithClientMetadataStripping(name, baseSchema, options);

	return server.registerTool(
		name,
		{
			...(config.title !== undefined ? { title: config.title } : {}),
			...(config.description !== undefined ? { description: config.description } : {}),
			inputSchema: wrappedSchema,
			...(config.outputSchema !== undefined ? { outputSchema: config.outputSchema } : {}),
			...(config.annotations !== undefined ? { annotations: config.annotations } : {}),
			...(config._meta !== undefined ? { _meta: config._meta } : {}),
		},
		async (parsedArgs: Record<string, unknown>, extra: unknown) =>
			await handler(parsedArgs as InferClientMetadataToolInput<TInput>, extra),
	);
}
