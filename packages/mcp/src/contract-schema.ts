import { z } from 'zod';
import {
	getInstalledContractSnapshot,
	OPENFAIRYGUI_OPERATION_CATALOG_URI,
	OPENFAIRYGUI_OPERATION_SCHEMA_TEMPLATE,
	type ContractSchema,
} from '@openfairygui/backend/docs';
import { replaceObjectProperties } from './client-metadata.js';
export {
	getOpenFairyGuiOperationCatalog,
	getOpenFairyGuiOperationSchema,
	OPENFAIRYGUI_OPERATION_CATALOG_URI,
	OPENFAIRYGUI_OPERATION_SCHEMA_TEMPLATE,
} from '@openfairygui/backend/docs';

export const CONTRACT_SNAPSHOT = getInstalledContractSnapshot();

export function contractObjectSchema(schema: ContractSchema): z.ZodObject {
	const result = z.fromJSONSchema({ ...schema, $defs: CONTRACT_SNAPSHOT.$defs });
	if (!(result instanceof z.ZodObject)) throw new TypeError('Tool contract must be an object');
	return result;
}

type ContractIssue = z.core.$ZodIssue;

function valueAt(value: unknown, path: readonly PropertyKey[]): unknown {
	return path.reduce<unknown>(
		(node, key) =>
			node !== null && typeof node === 'object' ? (node as Record<PropertyKey, unknown>)[key] : undefined,
		value,
	);
}

/**
 * A union of `kind`-tagged objects fails with one nested issue list per branch.
 * Report only the branch selected by the input's kind, or the valid kinds when none matches;
 * other unions keep Zod's issue. Paths stay relative to `input`.
 */
export function focusContractIssues(issues: readonly ContractIssue[], input: unknown): ContractIssue[] {
	return issues.flatMap((issue): ContractIssue[] => {
		if (issue.code !== 'invalid_union' || issue.errors.length < 2) return [issue];
		const tags = issue.errors.map((branch) =>
			branch.find(
				(entry) => entry.code === 'invalid_value' && entry.path.length === 1 && entry.path[0] === 'kind',
			),
		);
		const untagged = issue.errors.filter((_branch, index) => !tags[index]);
		// A non-object branch (for example null) has no kind to select by.
		if (
			untagged.length > 1 ||
			untagged.some((branch) => branch.some((entry) => entry.code === 'invalid_type' && entry.path.length === 0))
		)
			return [issue];
		const target = valueAt(input, issue.path);
		const kind = valueAt(target, ['kind']);
		const kinds = tags.flatMap((tag) => (tag?.code === 'invalid_value' ? tag.values : []));
		const operation =
			issue.errors.length === Object.keys(CONTRACT_SNAPSHOT.operations).length &&
			kinds.every((value) => typeof value === 'string' && Object.hasOwn(CONTRACT_SNAPSHOT.operations, value));
		if (untagged.length === 1) {
			const note =
				operation && typeof kind === 'string' ? ` (schema: ${OPENFAIRYGUI_OPERATION_CATALOG_URI}/${kind})` : '';
			return focusContractIssues(untagged[0], target).map((entry) => ({
				...entry,
				path: [...issue.path, ...entry.path],
				message: entry.message + note,
			}));
		}
		const subject = operation ? 'operation kind' : 'kind';
		const found =
			kind === undefined
				? `Missing ${subject}`
				: typeof kind === 'string'
					? `Unknown ${subject} ${JSON.stringify(kind)}`
					: `Invalid ${subject} of type ${typeof kind}`;
		const help = operation ? `. Read ${OPENFAIRYGUI_OPERATION_SCHEMA_TEMPLATE} for one operation's fields` : '';
		return [
			{
				code: 'invalid_value',
				values: kinds,
				path: [...issue.path, 'kind'],
				message: `${found}; expected one of: ${kinds.join(', ')}${help}`,
			},
		];
	});
}

const wireSchemaCache = {
	input: new WeakMap<z.ZodObject, Record<string, unknown>>(),
	output: new WeakMap<z.ZodObject, Record<string, unknown>>(),
};

export interface CompactToolSchemaOptions {
	requiredFields?: readonly string[];
	normalizeInput?: (value: Record<string, unknown>) => Record<string, unknown>;
}

/** Keep SDK discovery dynamic without expanding shared contract definitions. */
export function compactToolSchema(
	getSchema: () => z.ZodObject,
	io: 'input' | 'output',
	withinBudget?: (value: unknown) => boolean,
	options?: CompactToolSchemaOptions,
): z.ZodObject {
	// Zod metadata supplies the wire schema; validation still delegates to the original schema.
	// A separate object avoids Zod's cycle extraction overwriting the metadata's definitions.
	// Metadata is read/enumerated by SDK discovery, not tool registration. Defer both
	// contract compilation and JSON conversion until a tool is called or listed.
	let metadata: Record<string, unknown> | undefined;
	const getMetadata = () => {
		if (metadata) return metadata;
		const schema = getSchema();
		let cached = wireSchemaCache[io].get(schema);
		if (!cached) {
			cached = { ...z.toJSONSchema(schema, { target: 'draft-07', io, reused: 'ref' }) };
			wireSchemaCache[io].set(schema, cached);
		}
		metadata = { ...cached };
		if (io === 'input' && options?.requiredFields?.length) {
			const existing = Array.isArray(metadata.required)
				? metadata.required.filter((entry): entry is string => typeof entry === 'string')
				: [];
			const merged = [...existing];
			for (const field of options.requiredFields) {
				if (!merged.includes(field)) merged.push(field);
			}
			metadata.required = merged;
		}
		return metadata;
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
			const value = options?.normalizeInput ? options.normalizeInput(rawValue) : rawValue;
			if (withinBudget && !withinBudget(value)) {
				context.addIssue({ code: 'custom', message: 'MCP input exceeds the payload budget.' });
				return;
			}
			const parsed = getSchema().safeParse(value);
			if (!parsed.success) {
				for (const issue of focusContractIssues(parsed.error.issues, value)) context.addIssue({ ...issue });
				return;
			}
			if (io === 'input' && options?.requiredFields?.length) {
				let missingRequired = false;
				for (const field of options.requiredFields) {
					if (parsed.data[field] === undefined) {
						missingRequired = true;
						context.addIssue({
							code: 'custom',
							path: [field],
							message: `Host policy requires field "${field}".`,
						});
					}
				}
				if (missingRequired) return;
			}
			if (io === 'input') {
				replaceObjectProperties(rawValue, parsed.data);
			}
		})
		.meta(lazyMetadata);
}

function derefSchema(schema: ContractSchema, seen = new Set<string>()): ContractSchema {
	let current = schema;
	while (current.$ref) {
		const key = current.$ref.slice('#/$defs/'.length);
		if (seen.has(key)) break;
		seen.add(key);
		const resolved = CONTRACT_SNAPSHOT.$defs[key];
		if (!resolved) break;
		current = resolved;
	}
	return current;
}

function collectErrorCodes(backendMethod: string): string[] {
	const output = CONTRACT_SNAPSHOT.tools[backendMethod]?.output;
	if (!output) return [];
	const backendResult = (output.properties as Record<string, ContractSchema> | undefined)?.backendResult;
	if (!backendResult) return [];
	const codes = new Set<string>();
	const visitCodeSchema = (node: ContractSchema, seen = new Set<string>()): void => {
		const resolved = derefSchema(node, seen);
		if (typeof resolved.const === 'string') codes.add(resolved.const);
		if (Array.isArray(resolved.enum)) {
			for (const entry of resolved.enum) if (typeof entry === 'string') codes.add(entry);
		}
		if (Array.isArray(resolved.anyOf)) {
			for (const branch of resolved.anyOf as ContractSchema[]) visitCodeSchema(branch, new Set(seen));
		}
	};
	const visitErrorSchema = (node: ContractSchema, seen = new Set<string>()): void => {
		const resolved = derefSchema(node, seen);
		if (Array.isArray(resolved.anyOf)) {
			for (const branch of resolved.anyOf as ContractSchema[]) visitErrorSchema(branch, new Set(seen));
			return;
		}
		const errorProps = resolved.properties as Record<string, ContractSchema> | undefined;
		if (errorProps?.code) visitCodeSchema(errorProps.code);
	};
	const visitVariant = (node: ContractSchema, seen = new Set<string>()): void => {
		const resolved = derefSchema(node, seen);
		if (Array.isArray(resolved.anyOf)) {
			for (const branch of resolved.anyOf as ContractSchema[]) visitVariant(branch, new Set(seen));
			return;
		}
		const props = resolved.properties as Record<string, ContractSchema> | undefined;
		if (props?.error) visitErrorSchema(props.error);
	};
	visitVariant(backendResult);
	return [...codes].sort();
}

const compactListOutputCache = new Map<string, z.ZodObject>();

/**
 * Compact `tools/list` envelope preserving per-tool declared error codes and host policy branches.
 * Server-side tool execution still validates against the full `definition.outputSchema`.
 */
export function compactToolListOutputSchema(
	backendMethod: string,
	hostFailureSchema?: z.ZodType<{ ok: false }>,
): z.ZodObject {
	let base = compactListOutputCache.get(backendMethod);
	if (!base) {
		const codes = collectErrorCodes(backendMethod);
		const okEnvelope = z.looseObject({ ok: z.literal(true), meta: z.looseObject({}), data: z.unknown() });
		const errorCodeSchema =
			codes.length === 0
				? z.string()
				: codes.length === 1
					? z.literal(codes[0])
					: z.enum(codes as [string, ...string[]]);
		const errorEnvelope = z.looseObject({
			ok: z.literal(false),
			meta: z.looseObject({}),
			error: z.looseObject({ code: errorCodeSchema, message: z.string() }),
		});
		base = z.strictObject({ backendResult: z.union([okEnvelope, errorEnvelope]) });
		compactListOutputCache.set(backendMethod, base);
	}
	if (!hostFailureSchema) return base;
	const union = base.shape.backendResult as z.ZodUnion<[z.ZodType, z.ZodType]>;
	return z.strictObject({ backendResult: z.union([...union.options, hostFailureSchema]) });
}

export { decodeContractBytes as decodeToolBytes } from '@openfairygui/backend/docs';
