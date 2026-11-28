import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import test from 'ava';
import { createNodeBackendRuntime, disposeBackendRuntime } from '@openfairygui/backend/node';
import { Document } from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import {
	createOpenFairyGuiMcpServer,
	OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS,
	OPENFAIRYGUI_BACKEND_TOOL_NAMES,
} from '../src/index.js';

async function createMinimalProject(): Promise<{ rootDir: string; cleanup: () => Promise<void> }> {
	const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-mcp-audit-'));
	const doc = new Document();
	doc.createPackage('Main')
		.setId('pkgdemo1')
		.addResource(doc.createComponent('MainView').setId('cmpdemo1').setPath('/').setSize(64, 64));
	await new NodeIO().writeProject(doc, path.join(rootDir, 'Demo.fairy'));
	return {
		rootDir,
		cleanup: () => fs.rm(rootDir, { recursive: true, force: true }),
	};
}

test('MCP server.close() releases active session locks, sanitizes host_publish errors, and handles bad URI percent-encoding', async (t) => {
	const fixture = await createMinimalProject();
	t.teardown(() => fixture.cleanup());

	const server = createOpenFairyGuiMcpServer({
		allowedProjectRoots: [fixture.rootDir],
		publish: async () => {
			throw new Error('SECRET_INTERNAL_STACK_DETAIL');
		},
	});
	const client = new Client({ name: 'audit-regression', version: 'test' });
	const [ct, st] = InMemoryTransport.createLinkedPair();
	await Promise.all([client.connect(ct), server.connect(st)]);

	try {
		// Verify openfairygui_host_publish exposes contractDigest metadata and strict schema.
		const listed = await client.listTools();
		const publishTool = listed.tools.find((tool) => tool.name === 'openfairygui_host_publish');
		t.truthy(publishTool?._meta?.['openfairygui/contractDigest']);

		// Unknown keys must fail strict input validation before invoking the host callback.
		const badArgs = await client.callTool({
			name: 'openfairygui_host_publish',
			arguments: { projectPath: fixture.rootDir, extraField: true },
		});
		t.true(badArgs.isError);

		// Unexpected host publish error must be sanitized (no internal secret leaked).
		const hostError = await client.callTool({
			name: 'openfairygui_host_publish',
			arguments: { projectPath: fixture.rootDir },
		});
		t.true(hostError.isError);
		t.false(JSON.stringify(hostError).includes('SECRET_INTERNAL_STACK_DETAIL'));

		// Malformed percent-encoding in resource URI template returns InvalidParams (-32602), not raw URIError.
		const uriError = (await t.throwsAsync(client.readResource({ uri: 'openfairygui://docs/cli/%ZZ' }))) as Error & {
			code?: number;
		};
		t.is(uriError.code, ErrorCode.InvalidParams);

		// Open a locked session and do NOT close it via tool; closing server must release the lock.
		const opened = await client.callTool({
			name: 'openfairygui_backend_open_session',
			arguments: { projectPath: fixture.rootDir },
		});
		t.false(opened.isError);
	} finally {
		await client.close();
		await server.close();
	}

	const probeRuntime = createNodeBackendRuntime({ allowedProjectRoots: [fixture.rootDir] });
	try {
		const reopened = await probeRuntime.openSession({ projectPath: fixture.rootDir });
		t.true(reopened.ok, 'Closing MCP server must release owned session locks');
	} finally {
		await disposeBackendRuntime(probeRuntime);
	}
});

test.serial('built packages/mcp/dist/stdio.mjs executes directly over stdio', async (t) => {
	const entry = path.resolve('packages/mcp/dist/stdio.mjs');
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [entry],
		cwd: process.cwd(),
		stderr: 'pipe',
	});
	const client = new Client({ name: 'direct-stdio-mjs-test', version: 'test' });
	await client.connect(transport);
	try {
		const tools = await client.listTools();
		t.deepEqual(
			tools.tools.map((tool) => tool.name),
			[...OPENFAIRYGUI_BACKEND_TOOL_NAMES, 'openfairygui_docs_read'],
		);
	} finally {
		await client.close();
	}
});

test('MCP server validates tool inputs once and encodes readResourceBytes without mutating backend bytes', async (t) => {
	const fixture = await createMinimalProject();
	t.teardown(() => fixture.cleanup());

	const png = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
		'base64',
	);
	const doc = await new NodeIO().readProject(path.join(fixture.rootDir, 'Demo.fairy'));
	doc.getRoot()
		.getPackageById('pkgdemo1')!
		.addResource(
			doc
				.createImageResource('pixel')
				.setId('img001')
				.setPath('/')
				.setFileName('pixel.png')
				.setSourceData(doc.createBuffer().setURI('pixel.png').setData(new Uint8Array(png))),
		);
	await new NodeIO().writeProject(doc, path.join(fixture.rootDir, 'Demo.fairy'));

	const getSessionDef = OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS.find((entry) => entry.backendMethod === 'getSession')!;
	const originalSafeParse = getSessionDef.inputSchema.safeParse.bind(getSessionDef.inputSchema);
	let parseCalls = 0;
	getSessionDef.inputSchema.safeParse = ((...args: Parameters<typeof originalSafeParse>) => {
		parseCalls += 1;
		return originalSafeParse(...args);
	}) as typeof getSessionDef.inputSchema.safeParse;
	t.teardown(() => {
		getSessionDef.inputSchema.safeParse = originalSafeParse;
	});

	const server = createOpenFairyGuiMcpServer({ allowedProjectRoots: [fixture.rootDir] });
	const client = new Client({ name: 'single-validate-regression', version: 'test' });
	const [ct, st] = InMemoryTransport.createLinkedPair();
	await Promise.all([client.connect(ct), server.connect(st)]);
	try {
		const opened = await client.callTool({
			name: 'openfairygui_backend_open_session',
			arguments: { projectPath: fixture.rootDir },
		});
		t.false(opened.isError);
		const sessionId = (opened.structuredContent as { backendResult: { data: { sessionId: string } } }).backendResult
			.data.sessionId;

		parseCalls = 0;
		const sessionRes = await client.callTool({
			name: 'openfairygui_backend_get_session',
			arguments: { sessionId },
		});
		t.false(sessionRes.isError);
		t.is(parseCalls, 1, 'MCP server must not double-validate inputSchema per tool call');

		const readBytes = await client.callTool({
			name: 'openfairygui_backend_read_resource_bytes',
			arguments: { sessionId, expectedRevision: 0, selector: { packageId: 'pkgdemo1', resourceId: 'img001' } },
		});
		t.false(readBytes.isError);
		const encoded = (readBytes.structuredContent as { backendResult: { data: { sourceBytes: string } } })
			.backendResult.data.sourceBytes;
		t.is(encoded, png.toString('base64'));

		const searched = await client.callTool({
			name: 'openfairygui_backend_search_display_nodes',
			arguments: { sessionId, filter: { nameContains: 'nonexistent' } },
		});
		t.false(searched.isError);
		t.is(
			(searched.structuredContent as { backendResult: { data: { totalMatched: number } } }).backendResult.data
				.totalMatched,
			0,
		);

		const batched = await client.callTool({
			name: 'openfairygui_backend_query_entities',
			arguments: {
				sessionId,
				targets: [
					{ kind: 'project' },
					{ kind: 'component', selector: { packageId: 'pkgdemo1', componentResourceId: 'cmpdemo1' } },
				],
			},
		});
		t.false(batched.isError);
		t.is(
			(batched.structuredContent as { backendResult: { data: { results: unknown[] } } }).backendResult.data
				.results.length,
			2,
		);
	} finally {
		await client.close();
		await server.close();
	}
});
