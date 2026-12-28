import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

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
 * Wraps a Zod object schema so `tools/list` advertises the original strict JSON Schema while
 * runtime validation strips undeclared client metadata keys (and runs optional `beforeValidate`)
 * without monkey-patching `McpServer` internals.
 */
export function wrapToolInputSchemaWithClientMetadataStripping(
	toolName: string,
	schema: z.ZodObject,
	options: ClientMetadataStrippingOptions = {},
): z.ZodObject {
	const stripSet = toKeySet(options.stripClientMetadataKeys);
	const beforeValidate = options.beforeValidate;
	if (stripSet.size === 0 && !beforeValidate) return schema;
	const declaredSet = new Set<string>(Object.keys(schema.shape));

	let cachedMetadata: Record<string, unknown> | undefined;
	const getMetadata = (): Record<string, unknown> => {
		if (!cachedMetadata) {
			cachedMetadata = { ...z.toJSONSchema(schema, { target: 'draft-07', io: 'input', reused: 'ref' }) };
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
			const parsed = schema.safeParse(normalized);
			if (!parsed.success) {
				for (const issue of parsed.error.issues) context.addIssue({ ...issue });
			}
		})
		.meta(lazyMetadata);
}

export interface RegisterToolWithClientMetadataStrippingConfig<
	TInput extends z.ZodObject | undefined = z.ZodObject | undefined,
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
 * schemas strict while passing stripped, validated arguments to `handler`.
 */
export function registerToolWithClientMetadataStripping<
	TInput extends z.ZodObject | undefined = undefined,
	TOutput extends z.ZodType | undefined = undefined,
>(
	server: McpServer,
	name: string,
	config: RegisterToolWithClientMetadataStrippingConfig<TInput, TOutput>,
	handler: (
		args: TInput extends z.ZodObject ? z.infer<TInput> : Record<string, never>,
		extra: unknown,
	) => CallToolResult | Promise<CallToolResult>,
	options: ClientMetadataStrippingOptions = {},
): RegisteredTool {
	const baseSchema = (config.inputSchema ?? z.strictObject({})) as z.ZodObject;
	const stripSet = toKeySet(options.stripClientMetadataKeys);
	const declaredSet = new Set<string>(Object.keys(baseSchema.shape));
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
		async (rawArgs: Record<string, unknown>, extra: unknown) => {
			const normalized = normalizeRawToolArgs(name, rawArgs, stripSet, declaredSet, options.beforeValidate);
			const parsed = baseSchema.parse(normalized);
			return await handler(parsed as TInput extends z.ZodObject ? z.infer<TInput> : Record<string, never>, extra);
		},
	);
}
