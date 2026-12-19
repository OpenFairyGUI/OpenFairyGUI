import test from 'ava';
import { BackendRuntime as BrowserSafeBackendRuntime } from '@openfairygui/backend';
import { createNodeBackendFileSystem, createNodeBackendRuntime } from '@openfairygui/backend/node';
import {
	callOpenFairyGuiBackendTool,
	OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS,
	OPENFAIRYGUI_BACKEND_TOOL_NAMES,
	type OpenFairyGuiBackendRuntime,
	type OpenFairyGuiBackendToolName,
} from '../src/index.js';
import { createMcpFixtureProject, createTempMcpProject } from './helpers.js';
import { CONTRACT_SNAPSHOT } from '../src/contract-schema.js';

interface BackendToolResult {
	ok: boolean;
	meta?: unknown;
	data?: unknown;
	error?: {
		code: string;
	};
}

function backendResultOf(result: Awaited<ReturnType<typeof callOpenFairyGuiBackendTool>>): BackendToolResult {
	const structured = result.structuredContent as { backendResult?: BackendToolResult } | undefined;
	if (!structured?.backendResult) throw new Error('Missing structured backendResult');
	return structured.backendResult;
}

async function callTool(
	runtime: OpenFairyGuiBackendRuntime,
	name: OpenFairyGuiBackendToolName,
	input: Record<string, unknown> = {},
): Promise<BackendToolResult> {
	const result = await callOpenFairyGuiBackendTool(runtime, name, input);
	return backendResultOf(result);
}

test('MCP P0 tool definitions exactly map backend P2 methods', (t) => {
	const runtime = new BrowserSafeBackendRuntime();
	const capabilities = runtime.getCapabilities();
	t.true(capabilities.ok);
	if (!capabilities.ok) return;

	const mappedMethods = OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS.map((definition) => definition.backendMethod);
	t.deepEqual(mappedMethods, [...capabilities.data.methods]);
	t.deepEqual(
		OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS.map((definition) => definition.name),
		[...OPENFAIRYGUI_BACKEND_TOOL_NAMES],
	);
	t.is(new Set(OPENFAIRYGUI_BACKEND_TOOL_NAMES).size, capabilities.data.methods.length);
	t.is(
		new Set(OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS.map((definition) => definition.outputSchema)).size,
		mappedMethods.length,
	);
	t.false(OPENFAIRYGUI_BACKEND_TOOL_NAMES.some((name) => name.includes('artifact')));
	for (const name of OPENFAIRYGUI_BACKEND_TOOL_NAMES) {
		t.true(name.startsWith('openfairygui_backend_'));
	}
});

test('MCP schemas reject unknown transaction kinds and oversized batches', (t) => {
	const byMethod = new Map(
		OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS.map((definition) => [definition.backendMethod, definition]),
	);
	const applySchema = byMethod.get('applyTransaction')!.inputSchema;
	t.deepEqual(CONTRACT_SNAPSHOT.tools.preflightTransaction.input, CONTRACT_SNAPSHOT.tools.applyTransaction.input);
	t.false(
		applySchema.safeParse({ sessionId: 's', expectedRevision: 0, operations: [{ kind: 'notAnOperation' }] })
			.success,
	);
	t.false(
		applySchema.safeParse({
			sessionId: 's',
			expectedRevision: 0,
			operations: Array.from({ length: 1_001 }, () => ({ kind: 'removeBranch', selector: { branch: 'x' } })),
		}).success,
	);
	t.true(
		applySchema.safeParse({
			sessionId: 's',
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'p', componentResourceId: 'c', displayNodeId: 'n' },
					props: { text: 'ok' },
				},
			],
		}).success,
	);
	t.true(
		applySchema.safeParse({
			sessionId: 's',
			expectedRevision: 0,
			operations: [
				{
					kind: 'replaceResourceBytes',
					selector: { packageId: 'p', resourceId: 'r' },
					sourceBytes: Buffer.from([0, 255]).toString('base64'),
				},
			],
		}).success,
	);

	const projectSchema = byMethod.get('openProjectSession')!.inputSchema;
	t.false(projectSchema.safeParse({ project: { projectId: 'p' } }).success);
	const wireProject = structuredClone(createMcpFixtureProject()) as unknown as Record<string, unknown>;
	for (const pkg of wireProject.packages as Array<{ resources: Array<Record<string, unknown>> }>) {
		for (const resource of pkg.resources) {
			if (resource.sourceBytes instanceof Uint8Array) {
				resource.sourceBytes = Buffer.from(resource.sourceBytes).toString('base64');
			}
		}
	}
	t.true(projectSchema.safeParse({ project: wireProject }).success);
});

test('MCP pure UAM sessions cannot materialize or save through the runtime filesystem', async (t) => {
	const calls: string[] = [];
	const fileSystem = new Proxy(createNodeBackendFileSystem(), {
		get(target, key, receiver) {
			const value = Reflect.get(target, key, receiver);
			return typeof value === 'function'
				? () => {
						calls.push(String(key));
						throw new Error('No runtime filesystem operation is allowed for this memory session.');
					}
				: value;
		},
	});
	const runtime = createNodeBackendRuntime({ fileSystem });
	const opened = await callTool(runtime, 'openfairygui_backend_open_project_session', {
		project: createMcpFixtureProject(),
		canonicalProjectPath: 'memory://mcp-project',
	});
	t.true(opened.ok);
	const sessionId = (opened.data as { sessionId: string }).sessionId;
	try {
		const applied = await callTool(runtime, 'openfairygui_backend_apply_transaction', {
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'Memory only' },
				},
			],
		});
		t.true(applied.ok);
		for (const name of ['openfairygui_backend_save_session', 'openfairygui_backend_materialize_session'] as const) {
			const result = await callOpenFairyGuiBackendTool(runtime, name, { sessionId, expectedRevision: 1 });
			t.true(result.isError);
			t.is(backendResultOf(result).error?.code, 'capability_unavailable');
		}
		t.deepEqual(calls, [], 'the injected Node adapter is never called');
	} finally {
		await callTool(runtime, 'openfairygui_backend_close_session', { sessionId });
	}
});

test('MCP P0 preserves backend failure envelopes as structured tool errors', async (t) => {
	const runtime = new BrowserSafeBackendRuntime();
	const result = await callOpenFairyGuiBackendTool(runtime, 'openfairygui_backend_get_session', {
		sessionId: 'missing-session',
	});
	const backendResult = backendResultOf(result);

	t.true(result.isError);
	t.false(backendResult.ok);
	t.truthy(backendResult.meta);
	t.is(backendResult.error?.code, 'session_not_found');
});

test('MCP P0 converts thrown backend failures into a stable envelope', async (t) => {
	const runtime = {
		getCapabilities(): never {
			throw new Error('sensitive local path');
		},
	} as unknown as OpenFairyGuiBackendRuntime;
	const result = await callOpenFairyGuiBackendTool(runtime, 'openfairygui_backend_get_capabilities', {});
	const backendResult = backendResultOf(result);

	t.true(result.isError);
	t.false(backendResult.ok);
	t.is(backendResult.error?.code, 'backend_unhandled_error');
	t.false(JSON.stringify(backendResult).includes('sensitive local path'));
});

test('MCP P0 tool annotations reflect backend side effects and non-goals', (t) => {
	const definitionsByMethod = new Map(
		OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS.map((definition) => [definition.backendMethod, definition]),
	);

	for (const method of [
		'getCapabilities',
		'getSession',
		'getProjectOutline',
		'queryEntity',
		'queryDisplayNodes',
		'readSessionState',
		'readResourceBytes',
		'validateSession',
		'preflightTransaction',
	] as const) {
		t.true(definitionsByMethod.get(method)?.annotations.readOnlyHint);
	}

	for (const method of [
		'openSession',
		'openProjectSession',
		'applyTransaction',
		'saveSession',
		'materializeSession',
		'closeSession',
	] as const) {
		t.false(definitionsByMethod.get(method)?.annotations.readOnlyHint ?? false);
	}

	const applyTransactionAnnotations = definitionsByMethod.get('applyTransaction')?.annotations;
	const saveSessionAnnotations = definitionsByMethod.get('saveSession')?.annotations;
	t.true(
		Boolean(
			applyTransactionAnnotations &&
				'destructiveHint' in applyTransactionAnnotations &&
				applyTransactionAnnotations.destructiveHint,
		),
	);
	t.true(
		Boolean(
			saveSessionAnnotations &&
				'destructiveHint' in saveSessionAnnotations &&
				saveSessionAnnotations.destructiveHint,
		),
	);
});

test('MCP P0 direct tool handler can call every backend P2 method without redefining backend semantics', async (t) => {
	const fixture = await createTempMcpProject();
	const runtime = createNodeBackendRuntime();
	try {
		const capabilities = await callTool(runtime, 'openfairygui_backend_get_capabilities');
		t.true(capabilities.ok);

		const memoryOpened = await callTool(runtime, 'openfairygui_backend_open_project_session', {
			project: createMcpFixtureProject(),
			canonicalProjectPath: 'memory://mcp-project',
		});
		t.true(memoryOpened.ok);
		const memorySessionId = (memoryOpened.data as { sessionId: string }).sessionId;
		await callTool(runtime, 'openfairygui_backend_close_session', { sessionId: memorySessionId });

		const opened = await callTool(runtime, 'openfairygui_backend_open_session', { projectPath: fixture.rootDir });
		t.true(opened.ok);
		const sessionId = (opened.data as { sessionId: string }).sessionId;

		const session = await callTool(runtime, 'openfairygui_backend_get_session', { sessionId });
		t.true(session.ok);
		const outline = await callTool(runtime, 'openfairygui_backend_get_project_outline', { sessionId });
		t.true(outline.ok);
		t.is((outline.data as { revision: number }).revision, 0);
		const entity = await callTool(runtime, 'openfairygui_backend_query_entity', {
			sessionId,
			target: {
				kind: 'displayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
			},
		});
		t.true(entity.ok);
		const filtered = await callTool(runtime, 'openfairygui_backend_query_display_nodes', {
			sessionId,
			selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
			filter: { kind: 'text', name: 'title' },
		});
		t.true(filtered.ok);
		t.is((filtered.data as { nodes: Array<{ id: string }> }).nodes[0]?.id, 'n1');
		const references = await callTool(runtime, 'openfairygui_backend_query_resource_references', {
			sessionId,
			selector: { packageId: 'pkg001', resourceId: 'img001' },
		});
		t.true(references.ok);
		t.is((references.data as { totalMatched: number }).totalMatched, 1);
		t.is(
			(references.data as { references: Array<{ path: string }> }).references[0]?.path,
			'packages.pkg001.resources.cmp001.component.displayList.n0.resource',
		);
		const validation = await callTool(runtime, 'openfairygui_backend_validate_session', { sessionId });
		t.true(validation.ok);

		const transaction = {
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'MCP P0' },
				},
			],
		};
		const preview = await callTool(runtime, 'openfairygui_backend_preflight_transaction', transaction);
		t.true(preview.ok);
		t.is((preview.data as { baseRevision: number }).baseRevision, 0);
		const applied = await callTool(runtime, 'openfairygui_backend_apply_transaction', transaction);
		t.true(applied.ok);
		const updatedOutline = await callTool(runtime, 'openfairygui_backend_get_project_outline', { sessionId });
		t.true(updatedOutline.ok);
		t.is((updatedOutline.data as { revision: number }).revision, 1);

		const saved = await callTool(runtime, 'openfairygui_backend_save_session', { sessionId, expectedRevision: 1 });
		t.true(saved.ok);

		const materialized = await callTool(runtime, 'openfairygui_backend_materialize_session', {
			sessionId,
			expectedRevision: 1,
			mode: 'fullProject',
			reason: 'mcp_mapping',
		});
		t.true(materialized.ok);

		const closed = await callTool(runtime, 'openfairygui_backend_close_session', { sessionId });
		t.true(closed.ok);
	} finally {
		await fixture.cleanup();
	}
});
