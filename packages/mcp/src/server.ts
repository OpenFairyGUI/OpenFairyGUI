import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { UamComponentExtensionRegistryInput } from '@openfairygui/backend';
import { createNodeBackendRuntime, disposeBackendRuntime } from '@openfairygui/backend/node';
import { createRequire } from 'node:module';
import { z } from 'zod';
import { getInstalledDocumentationIndex, readInstalledDocumentation } from '@openfairygui/backend/docs';
import { isOpenFairyGuiMcpPayloadWithinBudget } from './tool-definitions.js';
import { registerOpenFairyGuiBackendPrompts } from './prompt-definitions.js';
import { registerOpenFairyGuiBackendResources } from './resource-definitions.js';
import { compactToolListOutputSchema, compactToolSchema, CONTRACT_SNAPSHOT } from './contract-schema.js';
import { stripClientMetadataArgs } from './client-metadata.js';
import {
	executeOpenFairyGuiBackendTool,
	type OpenFairyGuiBackendRuntime,
	type OpenFairyGuiMcpTextContentMode,
	type OpenFairyGuiMcpToolPolicy,
} from './tool-handler.js';
import { resolveTextMirrorOptions } from './text-mirror.js';
import { OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS, type OpenFairyGuiBackendToolName } from './tool-definitions.js';

const require = createRequire(import.meta.url);
declare const __OPENFAIRYGUI_PACKAGE_VERSION__: string | undefined;

function getInjectedPackageVersion(): string | null {
	const version = typeof __OPENFAIRYGUI_PACKAGE_VERSION__ === 'string' ? __OPENFAIRYGUI_PACKAGE_VERSION__ : null;
	return typeof version === 'string' && version.length > 0 ? version : null;
}

function readPackageVersion(): string {
	const injectedVersion = getInjectedPackageVersion();
	if (injectedVersion) return injectedVersion;
	for (const candidate of ['../package.json', '../../package.json']) {
		try {
			const pkg = require(candidate) as { name?: unknown; version?: unknown };
			if (pkg.name === '@openfairygui/mcp' && typeof pkg.version === 'string' && pkg.version.length > 0) {
				return pkg.version;
			}
		} catch {
			// Keep the MCP server usable when executed from a bundled artifact missing package.json.
		}
	}
	return '0.0.0-dev';
}

const PACKAGE_VERSION = readPackageVersion();

export const DEFAULT_INSTRUCTIONS = [
	'Read openfairygui_docs_read with id index, then workflow and the needed operation/method documents.',
	'Open a project directory or .fairy file within the configured allowed roots.',
	'Read the project outline, use openfairygui_backend_query_display_nodes to filter candidate nodes within a component by property when needed, and query exact entity IDs and their current revision.',
	'Preflight the operation batch with expectedRevision before applying it.',
	'Apply at that same revision; on stale_write re-query and reconsider, never retry blindly.',
	'Validate the edited session, save with its current revision, and close the session when finished.',
].join('\n');

export type OpenFairyGuiMcpRegisteredToolName =
	| OpenFairyGuiBackendToolName
	| 'openfairygui_docs_read'
	| 'openfairygui_host_publish';

export interface CreateOpenFairyGuiMcpServerOptions {
	/** Explicit host-owned publishing authority. Absent by default; host validates paths, permissions and plugin policy. */
	publish?: (input: {
		projectPath: string;
		outputDirectory: string;
		packageNames?: string[];
	}) => Promise<CallToolResult>;
	runtime?: OpenFairyGuiBackendRuntime;
	/** Filesystem roots exposed by the default Node backend runtime. Defaults to process.cwd(). */
	allowedProjectRoots?: readonly string[];
	/** Host-supplied data-only custom component extension registrations for the default Node backend runtime. */
	componentExtensions?: UamComponentExtensionRegistryInput;
	name?: string;
	version?: string;
	/** Host guidance returned by the SDK initialize handshake. */
	instructions?: string;
	/** Per-tool Host failures do not change the canonical Backend contracts. */
	toolPolicies?: Partial<Record<OpenFairyGuiBackendToolName, OpenFairyGuiMcpToolPolicy>>;
	/**
	 * Optional list of top-level client-injected metadata keys (for example, `['toolSummary']`)
	 * stripped from raw tool arguments immediately before strict schema validation and handler dispatch.
	 */
	stripClientMetadataKeys?: readonly string[];
	/**
	 * Optional narrow pre-validation input normalizer run on a shallow copy of raw tool arguments
	 * immediately before strict input validation and before `toolPolicies.beforeCall`.
	 */
	beforeValidate?: (
		toolName: OpenFairyGuiMcpRegisteredToolName,
		input: Record<string, unknown>,
	) => Record<string, unknown>;
	/** Controls how `backendResult` is mirrored into `content[].text`. Defaults to `'json'`. */
	textContentMode?: OpenFairyGuiMcpTextContentMode;
	/** Maximum UTF-8 byte budget for the mirrored `content[].text` block in `'json'` mode. Defaults to 256 KiB. */
	textContentMaxBytes?: number;
}

function createInputNormalizer(
	toolName: OpenFairyGuiMcpRegisteredToolName,
	stripKeys: ReadonlySet<string>,
	declaredKeys: ReadonlySet<string>,
	beforeValidate?: CreateOpenFairyGuiMcpServerOptions['beforeValidate'],
): ((raw: Record<string, unknown>) => Record<string, unknown>) | undefined {
	if (stripKeys.size === 0 && !beforeValidate) return undefined;
	return (raw: Record<string, unknown>): Record<string, unknown> => {
		let next = stripClientMetadataArgs(raw, stripKeys, declaredKeys);
		if (beforeValidate) {
			const copy = next === raw ? { ...raw } : next;
			const transformed = beforeValidate(toolName, copy);
			if (transformed && typeof transformed === 'object' && !Array.isArray(transformed)) {
				next = transformed;
			}
		}
		return next;
	};
}

export function createOpenFairyGuiMcpServer(options: CreateOpenFairyGuiMcpServerOptions = {}): McpServer {
	const textMirror = resolveTextMirrorOptions(options);
	const stripKeys = new Set<string>(options.stripClientMetadataKeys ?? []);
	for (const [name, policy] of Object.entries(options.toolPolicies ?? {})) {
		const definition = OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS.find((entry) => entry.name === name);
		if (!definition) {
			throw new RangeError(`Unknown OpenFairyGUI backend MCP tool policy: ${name}`);
		}
		if (policy?.requiredFields?.length) {
			const contractProps =
				(CONTRACT_SNAPSHOT.tools[definition.backendMethod]?.input.properties as
					| Record<string, unknown>
					| undefined) ?? {};
			for (const field of policy.requiredFields) {
				if (!Object.hasOwn(contractProps, field)) {
					throw new RangeError(
						`OpenFairyGUI backend MCP tool policy for "${name}" cannot require unknown field "${field}".`,
					);
				}
			}
		}
	}
	const ownedRuntime = options.runtime
		? null
		: createNodeBackendRuntime({
				allowedProjectRoots: options.allowedProjectRoots ?? [process.cwd()],
				...(options.componentExtensions !== undefined
					? { componentExtensions: options.componentExtensions }
					: {}),
			});
	const runtime: OpenFairyGuiBackendRuntime = options.runtime ?? ownedRuntime!;
	const trackedSessions = new Set<string>();
	const server = new McpServer(
		{
			name: options.name ?? 'openfairygui-mcp',
			version: options.version ?? PACKAGE_VERSION,
		},
		{ instructions: options.instructions ?? DEFAULT_INSTRUCTIONS },
	);

	const originalClose = server.close.bind(server);
	let closingSessions: Promise<void> | null = null;
	server.close = async () => {
		closingSessions ??= (async () => {
			if (ownedRuntime) {
				await disposeBackendRuntime(ownedRuntime);
				trackedSessions.clear();
				return;
			}
			const sessionIds = [...trackedSessions];
			trackedSessions.clear();
			await Promise.allSettled(sessionIds.map((sessionId) => runtime.closeSession({ sessionId })));
		})();
		await closingSessions;
		await originalClose();
	};

	for (const definition of OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS) {
		const policy = options.toolPolicies?.[definition.name];
		const declaredKeys = new Set<string>(
			Object.keys(
				(CONTRACT_SNAPSHOT.tools[definition.backendMethod]?.input.properties as
					| Record<string, unknown>
					| undefined) ?? {},
			),
		);
		const normalizeInput = createInputNormalizer(definition.name, stripKeys, declaredKeys, options.beforeValidate);
		const metadata = {
			name: definition.name,
			title: definition.title,
			description: definition.description,
			annotations: definition.annotations,
			_meta: {
				'openfairygui/backendMethod': definition.backendMethod,
				'openfairygui/adapter': 'backend',
				'openfairygui/contractDigest': CONTRACT_SNAPSHOT.digest,
				...(policy ? { 'openfairygui/hostPolicy': true } : {}),
			},
		};
		server.registerTool(
			definition.name,
			{
				...metadata,
				inputSchema: compactToolSchema(
					() => definition.inputSchema,
					'input',
					(value) =>
						isOpenFairyGuiMcpPayloadWithinBudget(
							value,
							CONTRACT_SNAPSHOT.tools[definition.backendMethod].bytePaths,
						),
					{
						...(policy?.requiredFields?.length ? { requiredFields: policy.requiredFields } : {}),
						...(normalizeInput ? { normalizeInput } : {}),
					},
				),
				outputSchema: compactToolSchema(
					() => compactToolListOutputSchema(definition.backendMethod, policy?.failureSchema),
					'output',
				),
			},
			async (args: Record<string, unknown>) => {
				const normalizedArgs = normalizeInput ? normalizeInput(args) : args;
				const result = await executeOpenFairyGuiBackendTool(runtime, definition.name, normalizedArgs, policy, {
					prevalidatedInput: true,
					textContentMode: textMirror.mode,
					textContentMaxBytes: textMirror.maxBytes,
				});
				if (!ownedRuntime && !result.isError) {
					const backendResult = (
						result.structuredContent as
							| { backendResult?: { ok?: boolean; data?: { sessionId?: string } } }
							| undefined
					)?.backendResult;
					const sessionId = backendResult?.ok ? backendResult.data?.sessionId : undefined;
					if (
						sessionId &&
						(definition.backendMethod === 'openSession' ||
							definition.backendMethod === 'openProjectSession')
					) {
						trackedSessions.add(sessionId);
					} else if (sessionId && definition.backendMethod === 'closeSession') {
						trackedSessions.delete(sessionId);
					}
				}
				return result;
			},
		);
	}
	const docsReadSchema = z.strictObject({ id: z.string().min(1).max(256).default('index') });
	const normalizeDocsInput = createInputNormalizer(
		'openfairygui_docs_read',
		stripKeys,
		new Set(Object.keys(docsReadSchema.shape)),
		options.beforeValidate,
	);
	server.registerTool(
		'openfairygui_docs_read',
		{
			title: 'Read installed documentation',
			description:
				'Read index first, then an exact document ID from that index. Offline, read-only and bound to the installed version.',
			inputSchema: normalizeDocsInput
				? compactToolSchema(() => docsReadSchema, 'input', undefined, { normalizeInput: normalizeDocsInput })
				: docsReadSchema,
			_meta: { 'openfairygui/contractDigest': CONTRACT_SNAPSHOT.digest },
			annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
		},
		async (rawArgs: Record<string, unknown>) => {
			const normalized = normalizeDocsInput ? normalizeDocsInput(rawArgs) : rawArgs;
			const id = typeof normalized.id === 'string' && normalized.id.length > 0 ? normalized.id : 'index';
			try {
				return {
					content: [
						{
							type: 'text' as const,
							text:
								id === 'index'
									? JSON.stringify(getInstalledDocumentationIndex())
									: readInstalledDocumentation(id).text,
						},
					],
				};
			} catch {
				return {
					isError: true,
					content: [{ type: 'text' as const, text: 'Unknown document ID; read index for available IDs.' }],
				};
			}
		},
	);

	registerOpenFairyGuiBackendResources(server, runtime);
	if (options.publish) {
		const hostPublish = options.publish;
		const hostPublishSchema = z.strictObject({
			projectPath: z.string().min(1).max(4096),
			outputDirectory: z.string().min(1).max(4096),
			packageNames: z.array(z.string().min(1).max(256)).max(1000).optional(),
		});
		const normalizePublishInput = createInputNormalizer(
			'openfairygui_host_publish',
			stripKeys,
			new Set(Object.keys(hostPublishSchema.shape)),
			options.beforeValidate,
		);
		server.registerTool(
			'openfairygui_host_publish',
			{
				title: 'Publish project through host',
				description:
					'Publish saved project files through an explicitly enabled host. Host owns path authorization, output policy and plugin execution; unsaved session edits are not included.',
				inputSchema: normalizePublishInput
					? compactToolSchema(() => hostPublishSchema, 'input', undefined, {
							normalizeInput: normalizePublishInput,
						})
					: hostPublishSchema,
				_meta: { 'openfairygui/contractDigest': CONTRACT_SNAPSHOT.digest },
				annotations: {
					readOnlyHint: false,
					destructiveHint: true,
					idempotentHint: false,
					openWorldHint: false,
				},
			},
			async (rawArgs: Record<string, unknown>) => {
				const args = (normalizePublishInput ? normalizePublishInput(rawArgs) : rawArgs) as {
					projectPath: string;
					outputDirectory: string;
					packageNames?: string[];
				};
				try {
					return await hostPublish({
						projectPath: args.projectPath,
						outputDirectory: args.outputDirectory,
						...(args.packageNames !== undefined ? { packageNames: args.packageNames } : {}),
					});
				} catch (error) {
					console.error('[openfairygui-mcp] openfairygui_host_publish failed:', error);
					return {
						isError: true,
						content: [{ type: 'text' as const, text: 'Host publish failed.' }],
					};
				}
			},
		);
	}
	registerOpenFairyGuiBackendPrompts(server);

	return server;
}
