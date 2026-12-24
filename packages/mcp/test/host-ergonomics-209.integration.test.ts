import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { BackendRuntime } from '@openfairygui/backend';
import test from 'ava';
import { z } from 'zod';
import { createOpenFairyGuiMcpServer } from '../src/index.js';

const dummyFailureSchema = z.strictObject({
	ok: z.literal(false),
	error: z.strictObject({
		code: z.literal('host_denied'),
		message: z.string(),
	}),
});

test('#209 MCP: stripClientMetadataKeys strips declared keys before strict validation while still rejecting unknown keys', async (t) => {
	const seenBeforeCall: Record<string, unknown>[] = [];
	const server = createOpenFairyGuiMcpServer({
		runtime: new BackendRuntime(),
		stripClientMetadataKeys: ['toolSummary'],
		toolPolicies: {
			openfairygui_backend_get_capabilities: {
				failureSchema: dummyFailureSchema,
				beforeCall(input) {
					seenBeforeCall.push({ ...input });
					return undefined;
				},
			},
		},
	});
	const client = new Client({ name: 'strip-meta-test', version: '1.0.0' });
	const [ct, st] = InMemoryTransport.createLinkedPair();
	await Promise.all([client.connect(ct), server.connect(st)]);
	try {
		// Backend tool accepts stripped client metadata key and hides it from policy.beforeCall
		const capsRes = await client.callTool({
			name: 'openfairygui_backend_get_capabilities',
			arguments: { toolSummary: 'Inspect backend capabilities' },
		});
		t.false(Boolean(capsRes.isError));
		t.deepEqual(seenBeforeCall, [{}]);

		// Built-in docs tool also strips declared client metadata key
		const docsRes = await client.callTool({
			name: 'openfairygui_docs_read',
			arguments: { id: 'index', toolSummary: 'Read docs index' },
		});
		t.false(Boolean(docsRes.isError));

		// Genuine undeclared unknown keys are STILL rejected by strict validation
		const bogusRes = await client.callTool({
			name: 'openfairygui_backend_get_capabilities',
			arguments: { bogusUnknownField: 123 },
		});
		t.true(Boolean(bogusRes.isError));
	} finally {
		await client.close();
		await server.close();
	}
});

test('#209 MCP: toolPolicies.requiredFields monotonically tightens advertised tools/list schema and runtime validation', async (t) => {
	// Rejecting undeclared field names at server creation preserves monotonic tightening
	t.throws(
		() =>
			createOpenFairyGuiMcpServer({
				runtime: new BackendRuntime(),
				toolPolicies: {
					openfairygui_backend_save_session: {
						failureSchema: dummyFailureSchema,
						beforeCall: () => undefined,
						requiredFields: ['nonExistentField'],
					},
				},
			}),
		{ instanceOf: RangeError, message: /cannot require unknown field/ },
	);

	const server = createOpenFairyGuiMcpServer({
		runtime: new BackendRuntime(),
		toolPolicies: {
			openfairygui_backend_save_session: {
				failureSchema: dummyFailureSchema,
				beforeCall: () => undefined,
				requiredFields: ['expectedRevision'],
			},
		},
	});
	const client = new Client({ name: 'required-fields-test', version: '1.0.0' });
	const [ct, st] = InMemoryTransport.createLinkedPair();
	await Promise.all([client.connect(ct), server.connect(st)]);
	try {
		const { tools } = await client.listTools();
		const saveTool = tools.find((entry) => entry.name === 'openfairygui_backend_save_session');
		t.truthy(saveTool);
		const required = (saveTool?.inputSchema as { required?: string[] } | undefined)?.required ?? [];
		t.true(required.includes('sessionId'));
		t.true(required.includes('expectedRevision'));

		// Calling save_session without expectedRevision fails validation even with force: true
		const missingRev = await client.callTool({
			name: 'openfairygui_backend_save_session',
			arguments: { sessionId: 'missing-session', force: true },
		});
		t.true(Boolean(missingRev.isError));

		// Supplying expectedRevision passes validation and reaches Backend (returning structured session_not_found)
		const withRev = await client.callTool({
			name: 'openfairygui_backend_save_session',
			arguments: { sessionId: 'missing-session', expectedRevision: 0 },
		});
		const backendResult = (withRev.structuredContent as { backendResult?: { error?: { code?: string } } })
			?.backendResult;
		t.is(backendResult?.error?.code, 'session_not_found');
	} finally {
		await client.close();
		await server.close();
	}
});
