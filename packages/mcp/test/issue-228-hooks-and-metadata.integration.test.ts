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

test('#228 MCP: raw Zod shapes, direct schema wrapper stripping/defaults, single beforeValidate execution, and void afterCall callbacks', async (t) => {
	// 1. Raw Zod shapes & direct wrapToolInputSchemaWithClientMetadataStripping() strip keys, apply defaults, and run beforeValidate once
	const standalone = new McpServer({ name: 'standalone-raw-shape', version: '1.0.0' });
	let rawShapeBeforeValidateCalls = 0;
	let directWrapBeforeValidateCalls = 0;
	const seenRawShapeArgs: Array<Record<string, unknown>> = [];
	const seenDirectArgs: Array<Record<string, unknown>> = [];

	registerToolWithClientMetadataStripping(
		standalone,
		'host_raw_shape_tool',
		{
			description: 'Uses a raw ZodRawShape directly',
			inputSchema: {
				handoffId: z.string().min(1),
				limit: z.number().int().default(20),
			},
		},
		(args) => {
			// Compile-time check: args.handoffId is string, args.limit is number
			const id: string = args.handoffId;
			const limit: number = args.limit;
			seenRawShapeArgs.push({ ...args });
			return { content: [{ type: 'text', text: `${id}:${limit}` }] };
		},
		{
			stripClientMetadataKeys: ['toolSummary'],
			beforeValidate(_toolName, input) {
				rawShapeBeforeValidateCalls += 1;
				return {
					...input,
					...(typeof input.handoffId === 'string' ? { handoffId: input.handoffId.trim() } : {}),
				};
			},
		},
	);

	const directWrappedSchema = wrapToolInputSchemaWithClientMetadataStripping(
		'host_direct_wrapped',
		{
			tag: z.string().min(1),
			page: z.number().int().default(1),
		},
		{
			stripClientMetadataKeys: ['toolSummary'],
			beforeValidate(_toolName, input) {
				directWrapBeforeValidateCalls += 1;
				return {
					...input,
					...(typeof input.tag === 'string' ? { tag: input.tag.trim() } : {}),
				};
			},
		},
	);

	// Direct safeParse strips undeclared metadata, applies defaults, and never mutates caller input
	const callerInput = { tag: '  alpha  ', toolSummary: 'Should stay on caller object' };
	const parsedDirect = directWrappedSchema.safeParse(callerInput);
	t.true(parsedDirect.success);
	if (parsedDirect.success) {
		t.deepEqual(parsedDirect.data, { tag: 'alpha', page: 1 });
		t.false('toolSummary' in parsedDirect.data);
	}
	t.is(callerInput.toolSummary, 'Should stay on caller object');
	t.is(directWrapBeforeValidateCalls, 1);
	directWrapBeforeValidateCalls = 0;

	standalone.registerTool(
		'host_direct_wrapped',
		{
			description: 'Directly uses wrapToolInputSchemaWithClientMetadataStripping',
			inputSchema: directWrappedSchema,
		},
		(args) => {
			seenDirectArgs.push({ ...(args as Record<string, unknown>) });
			return {
				content: [{ type: 'text', text: `${String(args.tag)}:${String(args.page)}` }],
			};
		},
	);

	const standaloneClient = new Client({ name: 'raw-shape-client', version: '1.0.0' });
	const [sct, sst] = InMemoryTransport.createLinkedPair();
	await Promise.all([standaloneClient.connect(sct), standalone.connect(sst)]);
	try {
		const { tools } = await standaloneClient.listTools();
		for (const [toolName, expectedProps] of [
			['host_raw_shape_tool', ['handoffId', 'limit']],
			['host_direct_wrapped', ['tag', 'page']],
		] as const) {
			const tool = tools.find((entry) => entry.name === toolName);
			t.truthy(tool);
			const schema = tool?.inputSchema as {
				properties?: Record<string, unknown>;
				additionalProperties?: boolean;
			};
			for (const prop of expectedProps) t.true(prop in (schema.properties ?? {}));
			t.false('toolSummary' in (schema.properties ?? {}));
			t.is(schema.additionalProperties, false);
		}

		const rawRes = await standaloneClient.callTool({
			name: 'host_raw_shape_tool',
			arguments: { handoffId: '  h1  ', toolSummary: 'Inspect handoff' },
		});
		t.false(Boolean(rawRes.isError));
		t.is((rawRes.content as Array<{ text?: string }>)[0]?.text, 'h1:20');
		t.deepEqual(seenRawShapeArgs, [{ handoffId: 'h1', limit: 20 }]);
		t.is(rawShapeBeforeValidateCalls, 1);

		const badRawRes = await standaloneClient.callTool({
			name: 'host_raw_shape_tool',
			arguments: { handoffId: 'h1', unknownFlag: true },
		});
		t.true(Boolean(badRawRes.isError));

		const directRes = await standaloneClient.callTool({
			name: 'host_direct_wrapped',
			arguments: { tag: '  v2  ', toolSummary: 'Direct wrap call' },
		});
		t.false(Boolean(directRes.isError));
		t.is((directRes.content as Array<{ text?: string }>)[0]?.text, 'v2:1');
		t.deepEqual(seenDirectArgs, [{ tag: 'v2', page: 1 }]);
		t.is(directWrapBeforeValidateCalls, 1);
	} finally {
		await standaloneClient.close();
		await standalone.close();
	}

	// 2. createOpenFairyGuiMcpServer runs beforeValidate strictly once per call AND accepts void / Promise<void> afterCall callbacks
	const seenBeforeValidateTools: string[] = [];
	let syncVoidAfterCallCount = 0;
	let asyncVoidAfterCallCount = 0;

	const server = createOpenFairyGuiMcpServer({
		runtime: new BackendRuntime(),
		stripClientMetadataKeys: ['toolSummary'],
		beforeValidate(toolName, input) {
			seenBeforeValidateTools.push(toolName);
			return input;
		},
		toolPolicies: {
			openfairygui_backend_get_capabilities: {
				// Synchronous void-returning callback (no explicit return)
				afterCall() {
					syncVoidAfterCallCount += 1;
				},
			},
			openfairygui_backend_get_session: {
				// Async Promise<void>-returning callback (no explicit return)
				async afterCall() {
					await Promise.resolve();
					asyncVoidAfterCallCount += 1;
				},
			},
		},
	});

	const mcpClient = new Client({ name: 'single-before-validate-client', version: '1.0.0' });
	const [ct, st] = InMemoryTransport.createLinkedPair();
	await Promise.all([mcpClient.connect(ct), server.connect(st)]);
	try {
		const capsRes = await mcpClient.callTool({
			name: 'openfairygui_backend_get_capabilities',
			arguments: { toolSummary: 'Check capabilities' },
		});
		t.false(Boolean(capsRes.isError));
		t.is(syncVoidAfterCallCount, 1);

		const sessRes = await mcpClient.callTool({
			name: 'openfairygui_backend_get_session',
			arguments: { sessionId: 'missing', toolSummary: 'Read session' },
		});
		t.truthy(sessRes.structuredContent);
		t.is(asyncVoidAfterCallCount, 1);

		const docsRes = await mcpClient.callTool({
			name: 'openfairygui_docs_read',
			arguments: { toolSummary: 'Read docs index' },
		});
		t.false(Boolean(docsRes.isError));

		t.deepEqual(seenBeforeValidateTools, [
			'openfairygui_backend_get_capabilities',
			'openfairygui_backend_get_session',
			'openfairygui_docs_read',
		]);
	} finally {
		await mcpClient.close();
		await server.close();
	}
});
