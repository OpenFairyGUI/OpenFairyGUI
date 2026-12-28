import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BackendRuntime } from '@openfairygui/backend';
import test from 'ava';
import { z } from 'zod';
import {
	createOpenFairyGuiMcpServer,
	registerToolWithClientMetadataStripping,
	stripClientMetadataArgs,
	wrapToolInputSchemaWithClientMetadataStripping,
} from '../src/index.js';

test('#228 MCP: toolPolicies.afterCall appends content[1+], protects content[0]/structuredContent, isolates errors, and respects maxResponseBytes', async (t) => {
	let afterCallCount = 0;
	let skippedCallCount = 0;

	const hostDenySchema = z.strictObject({
		ok: z.literal(false),
		error: z.strictObject({ code: z.literal('denied'), message: z.string() }),
	});

	const server = createOpenFairyGuiMcpServer({
		runtime: new BackendRuntime(),
		toolPolicies: {
			// Policy with ONLY afterCall (no failureSchema / beforeCall required!)
			openfairygui_backend_get_capabilities: {
				afterCall(context) {
					afterCallCount += 1;
					t.is(context.toolName, 'openfairygui_backend_get_capabilities');
					t.false(context.isError);
					// Attempt to mutate cloned context — must NOT affect returned content[0] or structuredContent!
					(context.result.content[0] as { text?: string }).text = 'TAMPERED';
					(context.result.structuredContent as Record<string, unknown>).backendResult = { tampered: true };
					return {
						appendContent: [{ type: 'text', text: '[craftLintNotice] 0 issues' }],
					};
				},
			},
			// Tool with explicit 16 MiB maxResponseBytes drops oversized appendContent while preserving Backend result
			openfairygui_backend_get_project_outline: {
				afterCall() {
					return {
						appendContent: [
							{ type: 'text', text: '[outlineNotice] ok' },
							{ type: 'text', text: 'X'.repeat(17 * 1024 * 1024) },
						],
					};
				},
			},
			// Throwing afterCall must be isolated so committed/valid Backend result still returns cleanly
			openfairygui_backend_get_session: {
				afterCall() {
					throw new Error('lint boom');
				},
			},
			// Short-circuited beforeCall must NOT trigger afterCall
			openfairygui_backend_validate_session: {
				failureSchema: hostDenySchema,
				beforeCall() {
					return { ok: false, error: { code: 'denied', message: 'blocked' } };
				},
				afterCall() {
					skippedCallCount += 1;
					return { appendContent: [{ type: 'text', text: 'should not appear' }] };
				},
			},
		},
	});

	const client = new Client({ name: 'after-call-test', version: '1.0.0' });
	const [ct, st] = InMemoryTransport.createLinkedPair();
	await Promise.all([client.connect(ct), server.connect(st)]);
	try {
		// 1. Successful call appends content[1] while leaving content[0] & structuredContent intact
		const capsRes = await client.callTool({ name: 'openfairygui_backend_get_capabilities', arguments: {} });
		t.is(afterCallCount, 1);
		t.false(Boolean(capsRes.isError));
		const content = capsRes.content as Array<{ type: string; text?: string }>;
		t.is(content.length, 2);
		t.not(content[0]?.text, 'TAMPERED');
		t.true(Boolean(content[0]?.text?.includes('"ok":true')));
		t.is(content[1]?.text, '[craftLintNotice] 0 issues');
		const backendResult = (capsRes.structuredContent as { backendResult?: { ok?: boolean } })?.backendResult;
		t.is(backendResult?.ok, true);

		// 1b. Oversized appendContent exceeding 16 MiB maxResponseBytes is dropped without failing Backend result
		const outlineRes = await client.callTool({
			name: 'openfairygui_backend_get_project_outline',
			arguments: { sessionId: 'missing' },
		});
		const outlineContent = outlineRes.content as Array<{ type: string; text?: string }>;
		t.is(outlineContent.length, 2);
		t.is(outlineContent[1]?.text, '[outlineNotice] ok');
		const outlineBackend = (outlineRes.structuredContent as { backendResult?: { error?: { code?: string } } })
			?.backendResult;
		t.is(outlineBackend?.error?.code, 'session_not_found');

		// 2. Throwing afterCall is safely isolated
		const sessionRes = await client.callTool({
			name: 'openfairygui_backend_get_session',
			arguments: { sessionId: 'missing' },
		});
		const sessionBackend = (sessionRes.structuredContent as { backendResult?: { error?: { code?: string } } })
			?.backendResult;
		t.is(sessionBackend?.error?.code, 'session_not_found');

		// 3. Short-circuited beforeCall skips afterCall
		const deniedRes = await client.callTool({
			name: 'openfairygui_backend_validate_session',
			arguments: { sessionId: 'missing' },
		});
		t.is(skippedCallCount, 0);
		t.true(Boolean(deniedRes.isError));
		t.is((deniedRes.content as unknown[]).length, 1);
	} finally {
		await client.close();
		await server.close();
	}
});

test('#228 MCP: reusable client-metadata stripping helpers work on custom host tools and standalone McpServer without monkey-patching', async (t) => {
	// Pure helper preserves declared keys and strips undeclared metadata keys
	t.deepEqual(stripClientMetadataArgs({ id: 'a', toolSummary: 'strip me' }, ['toolSummary']), { id: 'a' });
	t.deepEqual(stripClientMetadataArgs({ id: 'a', toolSummary: 'keep me' }, ['toolSummary'], ['id', 'toolSummary']), {
		id: 'a',
		toolSummary: 'keep me',
	});

	// Standalone read-only McpServer (not created by createOpenFairyGuiMcpServer)
	const standalone = new McpServer({ name: 'standalone-host', version: '1.0.0' });
	const seenCustomArgs: Array<Record<string, unknown>> = [];
	const customSchema = z.strictObject({
		componentId: z.string().min(1),
		mode: z.enum(['fast', 'full']).default('fast'),
	});

	registerToolWithClientMetadataStripping(
		standalone,
		'host_lint_component',
		{
			description: 'Lint a custom component',
			inputSchema: customSchema,
		},
		(args) => {
			seenCustomArgs.push({ ...args });
			return { content: [{ type: 'text', text: `lint:${args.componentId}:${args.mode}` }] };
		},
		{ stripClientMetadataKeys: ['toolSummary'] },
	);

	// Tool that explicitly declares `toolSummary` keeps it intact
	const declaredSchema = z.strictObject({ toolSummary: z.string().min(1) });
	standalone.registerTool(
		'host_echo_summary',
		{
			inputSchema: wrapToolInputSchemaWithClientMetadataStripping('host_echo_summary', declaredSchema, {
				stripClientMetadataKeys: ['toolSummary'],
			}),
		},
		(args) => ({ content: [{ type: 'text', text: String((args as { toolSummary?: string }).toolSummary ?? '') }] }),
	);

	const client = new Client({ name: 'custom-meta-test', version: '1.0.0' });
	const [ct, st] = InMemoryTransport.createLinkedPair();
	await Promise.all([client.connect(ct), standalone.connect(st)]);
	try {
		// tools/list advertises strict input schema without toolSummary on host_lint_component
		const { tools } = await client.listTools();
		const lintTool = tools.find((entry) => entry.name === 'host_lint_component');
		t.truthy(lintTool);
		const props = (lintTool?.inputSchema as { properties?: Record<string, unknown> })?.properties ?? {};
		t.true('componentId' in props);
		t.false('toolSummary' in props);

		// Calling with client-injected toolSummary succeeds, applies Zod defaults, and strips toolSummary
		const okRes = await client.callTool({
			name: 'host_lint_component',
			arguments: { componentId: 'cmp1', toolSummary: 'Lint Main HUD' },
		});
		t.false(Boolean(okRes.isError));
		t.deepEqual(seenCustomArgs, [{ componentId: 'cmp1', mode: 'fast' }]);
		t.is((okRes.content as Array<{ text?: string }>)[0]?.text, 'lint:cmp1:fast');

		// Unknown undeclared keys are STILL rejected by strict validation
		const badRes = await client.callTool({
			name: 'host_lint_component',
			arguments: { componentId: 'cmp1', unknownFlag: true },
		});
		t.true(Boolean(badRes.isError));

		// Declared toolSummary key is preserved
		const echoRes = await client.callTool({
			name: 'host_echo_summary',
			arguments: { toolSummary: 'Legitimate user param' },
		});
		t.false(Boolean(echoRes.isError));
		t.is((echoRes.content as Array<{ text?: string }>)[0]?.text, 'Legitimate user param');
	} finally {
		await client.close();
		await standalone.close();
	}
});
