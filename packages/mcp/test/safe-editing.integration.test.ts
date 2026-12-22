import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import sharp from 'sharp';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
	BackendRuntime,
	type BackendDisplayNodeQueryResult,
	type BackendEntitySnapshot,
	type BackendResult,
	type BackendTransactionPreview,
	type BackendSessionSnapshot,
	type BackendSessionStateSnapshot,
} from '@openfairygui/backend';
import { createNodeBackendFileSystem, createNodeBackendRuntime } from '@openfairygui/backend/node';
import {
	composeController,
	composeTransition,
	materializeUamProject,
	liftDocumentToUamProject,
	readProjectAsUam,
	writeProjectFromUam,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { getFixturePath, getFixtureProjectPath } from '@openfairygui/test-utils';
import { isOpenFairyGuiMcpPayloadWithinBudget } from '../src/tool-definitions.js';
import {
	createOpenFairyGuiMcpServer,
	callOpenFairyGuiBackendTool,
	OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS,
} from '../src/index.js';
import { createTempMcpProject, createMcpFixtureProject, createMcpTestClient } from './helpers.js';

test('MCP round-trips a real image above the generic array budget through read, preview and apply', async (t) => {
	const project = createMcpFixtureProject();
	const sourceBytes = new Uint8Array(
		await fs.readFile(getFixturePath('FairyGUI-unity', 'UIProject', 'assets', 'VirtualList', '8.png')),
	);
	t.true(sourceBytes.length > 10_000);
	const image = project.packages[0].resources[0];
	assert(image.kind === 'image');
	image.sourceBytes = sourceBytes;
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({ project });
	assert(opened.ok);
	const sessionId = opened.data.sessionId,
		selector = { packageId: 'pkg001', resourceId: 'img001' };
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const server = createOpenFairyGuiMcpServer({ runtime });
	const client = createMcpTestClient('image-roundtrip');
	await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
	try {
		await client.listTools();
		const read = await client.callTool({
			name: 'openfairygui_backend_read_resource_bytes',
			arguments: { sessionId, expectedRevision: 0, selector },
		});
		t.false(read.isError);
		const wireBytes = (read.structuredContent as { backendResult: { data: { sourceBytes: string } } }).backendResult
			.data.sourceBytes;
		t.is(wireBytes, Buffer.from(sourceBytes).toString('base64'));
		const input = {
			sessionId,
			expectedRevision: 0,
			operations: [{ kind: 'replaceResourceBytes', selector, sourceBytes: wireBytes }],
		};
		for (const method of ['preflight_transaction', 'apply_transaction']) {
			const result = await client.callTool({ name: `openfairygui_backend_${method}`, arguments: input });
			t.false(result.isError, JSON.stringify(result));
		}
		const current = runtime.readResourceBytes({ sessionId, expectedRevision: 1, selector });
		assert(current.ok);
		t.deepEqual(current.data.sourceBytes, sourceBytes);
	} finally {
		await runtime.closeSession({ sessionId });
		await client.close();
		await server.close();
	}
});

test('MCP byte allowances are schema-scoped, base64-only and bounded in aggregate', (t) => {
	const bytePaths = [['operations', '*', 'sourceBytes']];
	const payload = (bytes: unknown) => ({ operations: [{ sourceBytes: bytes }] });
	const largeBase64 = Buffer.alloc(1_000_001, 255).toString('base64');
	t.true(largeBase64.length > 1_000_000);
	t.true(isOpenFairyGuiMcpPayloadWithinBudget(payload(largeBase64), bytePaths));
	t.false(isOpenFairyGuiMcpPayloadWithinBudget(payload(largeBase64)));
	t.false(isOpenFairyGuiMcpPayloadWithinBudget({ metadata: { sourceBytes: largeBase64 } }, bytePaths));
	for (const value of [[1, 2], 'not-base64!', 'ABC', '====', 123])
		t.false(isOpenFairyGuiMcpPayloadWithinBudget(payload(value), bytePaths));
	t.false(
		isOpenFairyGuiMcpPayloadWithinBudget(payload(Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64')), bytePaths),
	);
	t.false(
		isOpenFairyGuiMcpPayloadWithinBudget(
			{
				operations: [
					{ sourceBytes: Buffer.alloc(5 * 1024 * 1024).toString('base64') },
					{ sourceBytes: Buffer.alloc(5 * 1024 * 1024).toString('base64') },
				],
			},
			bytePaths,
		),
	);
});

test('MCP session reads expose current unsaved state and primary bytes at one revision', async (t) => {
	const fixture = await createTempMcpProject();
	const project = createMcpFixtureProject();
	const image = project.packages[0].resources[0];
	assert(image.kind === 'image');
	image.sourceBytes = new Uint8Array(
		await sharp({ create: { width: 320, height: 180, channels: 4, background: '#123456' } })
			.png()
			.toBuffer(),
	);
	project.settings.publish = Object.assign({ compressDesc: false }, { unmodeledEditorFlag: true });
	project.settings.customProperties = { extension: { sourceBytes: [7, 8] } };
	await writeProjectFromUam(new NodeIO(), project, fixture.fairyPath);
	const runtime = createNodeBackendRuntime({ allowedProjectRoots: [fixture.rootDir] });
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const server = createOpenFairyGuiMcpServer({ runtime });
	const client = createMcpTestClient('session-state-reader');
	await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
	let sessionId: string | undefined;
	try {
		const { tools } = await client.listTools();
		for (const name of ['read_session_state', 'read_resource_bytes']) {
			const tool = tools.find((entry) => entry.name === `openfairygui_backend_${name}`);
			assert(tool);
			t.true(tool.annotations?.readOnlyHint);
			t.true(tool.annotations?.idempotentHint);
		}
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		sessionId = opened.data.sessionId;
		const before = runtime.readSessionState({ sessionId });
		assert(before.ok);
		const applied = await runtime.applyTransaction({
			sessionId,
			expectedRevision: before.data.revision,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'Read before save' },
				},
			],
		});
		assert(applied.ok);
		const result = await client.callTool({
			name: 'openfairygui_backend_read_session_state',
			arguments: { sessionId },
		});
		t.false(result.isError);
		const backend = (result.structuredContent as { backendResult: BackendResult<BackendSessionStateSnapshot> })
			.backendResult;
		assert(backend.ok);
		t.is(backend.data.revision, 1);
		t.true(backend.data.dirty);
		t.is(backend.data.lastSavedRevision, 0);
		const native = runtime.readSessionState({ sessionId, expectedRevision: 1 });
		assert(native.ok);
		t.deepEqual(backend.data, JSON.parse(JSON.stringify(native.data)));
		t.deepEqual(backend.data.project.settings.customProperties, project.settings.customProperties);
		t.true((backend.data.project.settings.publish as Record<string, unknown>).unmodeledEditorFlag);
		const definition = OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS.find(
			(entry) => entry.backendMethod === 'readSessionState',
		)!;
		const invalid = structuredClone(backend);
		Object.assign(invalid.data.project.packages[0].resources.find((entry) => entry.kind === 'image')!, {
			sourceBytes: [1, 2],
		});
		t.false(definition.outputSchema.safeParse({ backendResult: invalid }).success);
		const text = (result.content as Array<{ type: string; text: string }>)[0];
		assert(text.type === 'text');
		t.deepEqual(JSON.parse(text.text), backend);
		const selector = { packageId: 'pkg001', resourceId: 'img001' };
		const bytes = await client.callTool({
			name: 'openfairygui_backend_read_resource_bytes',
			arguments: { sessionId, expectedRevision: 1, selector },
		});
		t.false(bytes.isError);
		const source = runtime.readResourceBytes({ sessionId, expectedRevision: 1, selector });
		assert(source.ok);
		const expectedBase64 = Buffer.from(source.data.sourceBytes).toString('base64');
		t.deepEqual((bytes.structuredContent as { backendResult: { data: unknown } }).backendResult.data, {
			...source.data,
			sourceBytes: expectedBase64,
		});
		const bytesText = (bytes.content as Array<{ type: string; text: string }>)[0];
		assert(bytesText.type === 'text');
		const mirroredBytes = JSON.parse(bytesText.text) as {
			ok: boolean;
			data: { sessionId: string; revision: number; selector: unknown; sourceBytes: string };
		};
		t.true(mirroredBytes.ok);
		t.is(mirroredBytes.data.sessionId, sessionId);
		t.is(mirroredBytes.data.revision, 1);
		t.deepEqual(mirroredBytes.data.selector, selector);
		t.regex(mirroredBytes.data.sourceBytes, /^\[base64 omitted from text mirror: \d+ bytes;/);
		t.false(bytesText.text.includes(expectedBase64));
		for (const method of ['read_session_state', 'read_resource_bytes']) {
			const stale = await client.callTool({
				name: `openfairygui_backend_${method}`,
				arguments: {
					sessionId,
					expectedRevision: 0,
					...(method === 'read_resource_bytes' ? { selector } : {}),
				},
			});
			t.true(stale.isError);
			t.is(
				(stale.structuredContent as { backendResult: { error: { code: string } } }).backendResult.error.code,
				'stale_read',
			);
		}
		t.true(
			(
				await client.callTool({
					name: 'openfairygui_backend_read_resource_bytes',
					arguments: { sessionId, selector },
				})
			).isError,
		);
		const after = runtime.readSessionState({ sessionId });
		assert(after.ok);
		t.deepEqual(after.data, native.data);
	} finally {
		if (sessionId) await runtime.closeSession({ sessionId });
		await client.close();
		await server.close();
		await fixture.cleanup();
	}
});

test('MCP bounds the full session-read response independently of Backend limits', async (t) => {
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({ project: createMcpFixtureProject() });
	assert(opened.ok);
	const sessionId = opened.data.sessionId;
	try {
		const native = runtime.readSessionState({ sessionId });
		assert(native.ok);
		// Simulate a Backend adapter exceeding the transport budget, including both response representations.
		native.data.project.settings.customProperties = { content: 'x'.repeat(17 * 1024 * 1024) };
		runtime.readSessionState = () => native;
		const result = await callOpenFairyGuiBackendTool(runtime, 'openfairygui_backend_read_session_state', {
			sessionId,
		});
		t.true(result.isError);
		const definition = OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS.find(
			(entry) => entry.backendMethod === 'readSessionState',
		)!;
		assert(definition.maxResponseBytes !== undefined);
		t.notThrows(() => definition.outputSchema.parse(result.structuredContent));
		const error = (result.structuredContent as { backendResult: { error: { code: string; maxBytes: number } } })
			.backendResult.error;
		t.is(error.code, 'mcp_response_budget_exceeded');
		t.is(error.maxBytes, definition.maxResponseBytes);
		t.true(Buffer.byteLength(JSON.stringify(result)) < 2000);
	} finally {
		await runtime.closeSession({ sessionId });
	}
});

test('MCP reads complete project and package settings before editing only the requested fields', async (t) => {
	const fixture = await createTempMcpProject();
	const io = new NodeIO();
	const project = await readProjectAsUam(io, fixture.fairyPath);
	project.settings = {
		publish: { compressDesc: true, codeGeneration: { codePath: './generated', packageName: 'ui' } },
		common: { font: 'PreserveFont', fontSize: 18 },
		adaptation: { designResolutionX: 1280, designResolutionY: 720 },
		customProperties: { theme: { accents: ['blue', 'green'] } },
	};
	const pkg = project.packages[0];
	pkg.compressPNG = true;
	pkg.jpegQuality = 85;
	assert(pkg.publish);
	pkg.publish.atlases = [{ index: 0, name: 'main', compression: true }];
	await writeProjectFromUam(io, project, fixture.fairyPath);
	const expected = await readProjectAsUam(io, fixture.fairyPath);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const server = createOpenFairyGuiMcpServer({ allowedProjectRoots: [fixture.rootDir] });
	const client = createMcpTestClient('settings-editing');
	await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
	let sessionId: string | undefined;
	async function call<T>(method: string, input: Record<string, unknown>): Promise<T> {
		const result = await client.callTool({ name: `openfairygui_backend_${method}`, arguments: input });
		t.false(result.isError, JSON.stringify(result));
		const backend = (result.structuredContent as { backendResult: BackendResult<T> }).backendResult;
		assert(backend.ok, JSON.stringify(backend));
		return backend.data;
	}
	try {
		await client.listTools(); // Validate responses against the advertised, generated wire schemas.
		const opened = await call<BackendSessionSnapshot>('open_session', { projectPath: fixture.fairyPath });
		sessionId = opened.sessionId;
		for (const target of [
			{ kind: 'project', selector: {} },
			{ kind: 'package', selector: {} },
		]) {
			t.true(
				(await client.callTool({ name: 'openfairygui_backend_query_entity', arguments: { sessionId, target } }))
					.isError,
			);
		}
		const projectQuery = await call<BackendEntitySnapshot>('query_entity', {
			sessionId,
			target: { kind: 'project' },
		});
		const packageQuery = await call<BackendEntitySnapshot>('query_entity', {
			sessionId,
			target: { kind: 'package', selector: { packageId: pkg.id } },
		});
		assert(projectQuery.entity.kind === 'project' && packageQuery.entity.kind === 'package');
		t.deepEqual(projectQuery.entity.properties.settings, expected.settings);
		t.deepEqual(packageQuery.entity.properties.settings, {
			compressPNG: expected.packages[0].compressPNG,
			jpegQuality: expected.packages[0].jpegQuality,
			publish: expected.packages[0].publish,
		});
		assert(projectQuery.entity.properties.settings.common && expected.settings.common);
		projectQuery.entity.properties.settings.common.fontSize = 24;
		packageQuery.entity.properties.settings.jpegQuality = 90;
		expected.settings.common.fontSize = 24;
		expected.packages[0].jpegQuality = 90;
		const transaction = {
			sessionId,
			expectedRevision: projectQuery.revision,
			operations: [
				{ kind: 'updateProjectSettings', settings: projectQuery.entity.properties.settings },
				{
					kind: 'updatePackageSettings',
					selector: { packageId: pkg.id },
					settings: packageQuery.entity.properties.settings,
				},
			],
		};
		const applied = await call<BackendSessionSnapshot>('apply_transaction', transaction);
		t.is(applied.revision, projectQuery.revision + 1);
		const projectAgain = await call<BackendEntitySnapshot>('query_entity', {
			sessionId,
			target: projectQuery.target,
		});
		const packageAgain = await call<BackendEntitySnapshot>('query_entity', {
			sessionId,
			target: packageQuery.target,
		});
		assert(projectAgain.entity.kind === 'project' && packageAgain.entity.kind === 'package');
		t.is(projectAgain.revision, applied.revision);
		t.is(packageAgain.revision, applied.revision);
		t.deepEqual(projectAgain.entity.properties.settings, expected.settings);
		t.deepEqual(packageAgain.entity.properties.settings, packageQuery.entity.properties.settings);
		const stale = await client.callTool({ name: 'openfairygui_backend_apply_transaction', arguments: transaction });
		t.true(stale.isError);
		t.is(
			(stale.structuredContent as { backendResult: { error: { code: string } } }).backendResult.error.code,
			'stale_write',
		);
		await call('save_session', { sessionId, expectedRevision: applied.revision });
		t.deepEqual(await readProjectAsUam(io, fixture.fairyPath), expected);
	} finally {
		if (sessionId) await call('close_session', { sessionId });
		await client.close();
		await server.close();
		await fixture.cleanup();
	}
});

for (const [fixtureName, relativeFairyPath] of [
	['FairyGUI-layabox', 'demo/UIProject/FairyGUI-layabox-demo.fairy'],
	['FairyGUI-Editor', 'ui/FairyGUI-Editor.fairy'],
] as const) {
	test(`MCP resubmits project settings queried from the pinned ${fixtureName} project`, async (t) => {
		const sourcePath = getFixtureProjectPath(fixtureName, relativeFairyPath);
		const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-mcp-settings-'));
		const fairyPath = path.join(rootDir, path.basename(sourcePath));
		// Only the project file and settings sidecars are under test; packages would make open, save and reread
		// process the whole fixture.
		await fs.copyFile(sourcePath, fairyPath);
		await fs.cp(path.join(path.dirname(sourcePath), 'settings'), path.join(rootDir, 'settings'), {
			recursive: true,
		});
		const readSidecar = async (name: string) =>
			JSON.parse(await fs.readFile(path.join(rootDir, 'settings', name), 'utf8')) as Record<string, unknown>;
		const [sourcePublish, sourceCommon] = [await readSidecar('Publish.json'), await readSidecar('Common.json')];
		t.is(sourcePublish.fileName, 'Publish');
		t.is(typeof sourcePublish.include2x, 'boolean');
		t.is(typeof sourcePublish.jpegQuality, 'number');
		const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
		const server = createOpenFairyGuiMcpServer({ allowedProjectRoots: [rootDir] });
		const client = createMcpTestClient('fixture-settings');
		await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
		let sessionId: string | undefined;
		async function callBackend<T>(method: string, input: Record<string, unknown>): Promise<BackendResult<T>> {
			const result = await client.callTool({ name: `openfairygui_backend_${method}`, arguments: input });
			const backend = (result.structuredContent as { backendResult?: BackendResult<T> } | undefined)
				?.backendResult;
			assert(backend, `MCP rejected ${method} before Backend: ${JSON.stringify(result.content)}`);
			return backend;
		}
		try {
			await client.listTools();
			const opened = await callBackend<BackendSessionSnapshot>('open_session', { projectPath: fairyPath });
			assert(opened.ok);
			sessionId = opened.data.sessionId;
			const query = await callBackend<BackendEntitySnapshot>('query_entity', {
				sessionId,
				target: { kind: 'project' },
			});
			assert(query.ok && query.data.entity.kind === 'project');
			const settings = query.data.entity.properties.settings;
			assert(settings.publish && settings.common);
			t.is<unknown, unknown>(settings.publish.jpegQuality, sourcePublish.jpegQuality);
			t.is<unknown, unknown>(settings.publish.compressPNG, sourcePublish.compressPNG);
			t.is<unknown, unknown>(settings.common.fontAdjustment, sourceCommon.fontAdjustment);
			for (const derived of ['fileName', 'include2x', 'include3x', 'include4x'])
				t.false(derived in settings.publish, derived);
			t.false('fileName' in settings.common);
			t.false('fileName' in (settings.adaptation ?? {}));

			const unchanged = await callBackend('preflight_transaction', {
				sessionId,
				expectedRevision: query.data.revision,
				operations: [{ kind: 'updateProjectSettings', settings }],
			});
			assert(!unchanged.ok);
			t.is(unchanged.meta.diagnostics?.[0]?.code, 'project_settings_unchanged');
			settings.common.fontSize = (settings.common.fontSize ?? 12) + 1;
			const applied = await callBackend<BackendSessionSnapshot>('apply_transaction', {
				sessionId,
				expectedRevision: query.data.revision,
				operations: [{ kind: 'updateProjectSettings', settings }],
			});
			assert(applied.ok, JSON.stringify(applied));
			assert((await callBackend('save_session', { sessionId, expectedRevision: applied.data.revision })).ok);
			t.deepEqual((await readProjectAsUam(new NodeIO(), fairyPath)).settings, settings);
			const savedPublish = await readSidecar('Publish.json');
			t.is(savedPublish.jpegQuality, sourcePublish.jpegQuality);
			t.is(savedPublish.includeHighResolution, sourcePublish.includeHighResolution);
			t.false('fileName' in savedPublish);
			t.false('include2x' in savedPublish);
		} finally {
			if (sessionId) await callBackend('close_session', { sessionId });
			await client.close();
			await server.close();
			await fs.rm(rootDir, { recursive: true, force: true });
		}
	});
}

test('MCP queries, previews, applies and saves with generated schemas and revision checks', async (t) => {
	const fixture = await createTempMcpProject();
	const runtime = createNodeBackendRuntime();
	const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
	assert(opened.ok);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const server = createOpenFairyGuiMcpServer({ runtime });
	const client = createMcpTestClient('safe-editing');
	await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
	try {
		const tools = await client.listTools();
		const tool = tools.tools.find((entry) => entry.name === 'openfairygui_backend_query_entity');
		t.true(tool?.annotations?.readOnlyHint);
		t.true(
			tools.tools.find((entry) => entry.name === 'openfairygui_backend_preflight_transaction')?.annotations
				?.readOnlyHint,
		);
		const result = await client.callTool({
			name: 'openfairygui_backend_query_entity',
			arguments: {
				sessionId: opened.data.sessionId,
				target: {
					kind: 'displayNode',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
				},
			},
		});
		t.false(result.isError);
		const structured = result.structuredContent as { backendResult: BackendResult<BackendEntitySnapshot> };
		assert(structured.backendResult.ok);
		const snapshot = structured.backendResult.data;
		t.is(snapshot.revision, opened.data.revision);
		assert(snapshot.entity.kind === 'displayNode' && snapshot.entity.properties.kind === 'text');
		t.is(typeof snapshot.entity.properties.text, 'string');
		const invalid = await client.callTool({
			name: 'openfairygui_backend_query_entity',
			arguments: {
				sessionId: opened.data.sessionId,
				target: { kind: 'resource', selector: { packageId: 'pkg001' } },
			},
		});
		t.true(invalid.isError);
		const transaction = {
			sessionId: opened.data.sessionId,
			expectedRevision: snapshot.revision,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'MCP safe edit' },
				},
			],
		};
		const binaryPreview = await client.callTool({
			name: 'openfairygui_backend_preflight_transaction',
			arguments: {
				...transaction,
				operations: [
					{
						kind: 'addResource',
						selector: { packageId: 'pkg001' },
						resource: {
							kind: 'misc',
							id: 'preview-only',
							name: 'preview.bin',
							path: '/',
							file: 'preview.bin',
							exported: false,
							favorite: false,
							branch: '',
							branchItemIds: [],
							metadata: null,
							sourceBytes: Buffer.from([1, 2, 3]).toString('base64'),
						},
					},
				],
			},
		});
		t.false(binaryPreview.isError);
		const rejected = await client.callTool({
			name: 'openfairygui_backend_preflight_transaction',
			arguments: {
				...transaction,
				operations: [
					...transaction.operations,
					{
						kind: 'removeController',
						selector: { packageId: 'pkg001', componentResourceId: 'cmp001', controllerName: 'missing' },
					},
				],
			},
		});
		t.true(rejected.isError);
		const failure = (rejected.structuredContent as { backendResult: BackendResult<BackendTransactionPreview> })
			.backendResult;
		assert(!failure.ok && failure.error.code === 'execution_failure');
		t.is(failure.error.stage, 'execution');
		t.true(failure.meta.diagnostics.length > 0);
		const previewed = await client.callTool({
			name: 'openfairygui_backend_preflight_transaction',
			arguments: transaction,
		});
		t.false(previewed.isError);
		const preview = (previewed.structuredContent as { backendResult: BackendResult<BackendTransactionPreview> })
			.backendResult;
		assert(preview.ok);
		t.is(preview.data.baseRevision, snapshot.revision);
		t.is(preview.data.mode, 'execute-and-discard');
		t.is(preview.data.projectedRevision, snapshot.revision + 1);
		t.deepEqual(
			preview.data.impact.entities.find(
				(entry) => entry.target.kind === 'displayNode' && entry.target.selector.displayNodeId === 'n1',
			),
			{ target: snapshot.target, change: 'updated', fields: ['text'] },
		);
		t.deepEqual(preview.data.impact.files, [{ path: 'assets/Main/MainView.xml', kind: 'file', change: 'updated' }]);
		t.is(preview.data.persistence.nextAction, 'saveSession');
		const unchanged = await client.callTool({
			name: 'openfairygui_backend_query_entity',
			arguments: { sessionId: opened.data.sessionId, target: snapshot.target },
		});
		const unchangedResult = (unchanged.structuredContent as { backendResult: BackendResult<BackendEntitySnapshot> })
			.backendResult;
		assert(unchangedResult.ok);
		t.deepEqual(unchangedResult.data, snapshot);
		const applied = await client.callTool({
			name: 'openfairygui_backend_apply_transaction',
			arguments: transaction,
		});
		t.false(applied.isError);
		const changed = (applied.structuredContent as { backendResult: BackendResult<BackendSessionSnapshot> })
			.backendResult;
		assert(changed.ok);
		t.is(changed.data.revision, snapshot.revision + 1);
		const stale = await client.callTool({ name: 'openfairygui_backend_apply_transaction', arguments: transaction });
		t.true(stale.isError);
		t.is(
			(stale.structuredContent as { backendResult: { error: { code: string } } }).backendResult.error.code,
			'stale_write',
		);
		const saved = await client.callTool({
			name: 'openfairygui_backend_save_session',
			arguments: { sessionId: opened.data.sessionId, expectedRevision: changed.data.revision },
		});
		t.false(saved.isError);
		const reread = await readProjectAsUam(new NodeIO(), fixture.fairyPath);
		const component = reread.packages[0].resources.find((entry) => entry.id === 'cmp001');
		assert(component?.kind === 'component');
		const title = component.component.displayList.find((entry) => entry.id === 'n1');
		assert(title?.kind === 'text');
		t.is(title.text, 'MCP safe edit');
	} finally {
		await client.close();
		await server.close();
		await runtime.closeSession({ sessionId: opened.data.sessionId });
		await fixture.cleanup();
	}
});

test('MCP complex queries validate formal selectors and round-trip full snapshots without losing untouched data', async (t) => {
	const fixture = await createTempMcpProject();
	const io = new NodeIO();
	const doc = materializeUamProject(await readProjectAsUam(io, fixture.fairyPath));
	const component = doc.getRoot().getPackage('Main')!.getResourceById('cmp001');
	assert(component && 'addController' in component);
	composeController(doc, component, {
		name: 'state',
		pages: [
			{ id: '0', name: 'Idle', remark: 'Preserve me' },
			{ id: '1', name: 'Active' },
		],
		actions: [{ actionType: 0, fromPage: ['0'], toPage: ['1'], transitionName: 'intro' }],
	});
	composeTransition(doc, component, {
		name: 'intro',
		items: [
			{
				name: 'move',
				time: 0,
				actionType: 0,
				target: 'n1',
				tween: true,
				duration: 12,
				startValue: [16, 18],
				endValue: [96, 48],
			},
		],
	});
	composeTransition(doc, component, { name: 'outro' });
	await writeProjectFromUam(io, liftDocumentToUamProject(doc), fixture.fairyPath);
	const expected = await readProjectAsUam(io, fixture.fairyPath);
	const runtime = createNodeBackendRuntime();
	const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
	assert(opened.ok);
	const sessionId = opened.data.sessionId;
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const server = createOpenFairyGuiMcpServer({ runtime });
	const client = createMcpTestClient('complex-editing');
	await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
	try {
		await client.listTools(); // The SDK validates actual output against the advertised schema.
		for (const kind of ['controller', 'transition'] as const) {
			const key = kind === 'controller' ? 'controllerName' : 'transitionName';
			const target = {
				kind,
				selector: {
					packageId: 'pkg001',
					componentResourceId: 'cmp001',
					[key]: kind === 'controller' ? 'state' : 'intro',
				},
			};
			const result = await client.callTool({
				name: 'openfairygui_backend_query_entity',
				arguments: { sessionId, target },
			});
			t.false(result.isError);
			const queried = (result.structuredContent as { backendResult: BackendResult<BackendEntitySnapshot> })
				.backendResult;
			assert(queried.ok);
			const expectedComponent = expected.packages[0].resources.find((entry) => entry.id === 'cmp001');
			assert(expectedComponent?.kind === 'component');
			let operation;
			if (queried.data.entity.kind === 'controller') {
				t.deepEqual(queried.data.entity.properties, expectedComponent.component.controllers[0]);
				queried.data.entity.properties.pages[1].name = 'Ready';
				expectedComponent.component.controllers[0].pages[1].name = 'Ready';
				operation = {
					kind: 'updateController',
					selector: target.selector,
					controller: queried.data.entity.properties,
				};
			} else {
				assert(queried.data.entity.kind === 'transition');
				t.deepEqual(queried.data.entity.properties, expectedComponent.component.transitions[0]);
				queried.data.entity.properties.items[0].duration = 18;
				queried.data.entity.properties.items[0].endValue = [120, 64];
				expectedComponent.component.transitions[0].items[0].duration = 18;
				expectedComponent.component.transitions[0].items[0].endValue = ['120', '64']; // Current XML reader's CSV representation.
				operation = {
					kind: 'updateTransition',
					selector: target.selector,
					transition: queried.data.entity.properties,
				};
			}
			const before = runtime.getSession({ sessionId });
			assert(before.ok);
			for (const selector of [
				{ packageId: 'pkg001', componentResourceId: 'cmp001' },
				{ ...target.selector, [key]: '' },
				{ ...target.selector, [key]: 'x'.repeat(257) },
				{ ...target.selector, inventedId: 'x' },
			]) {
				t.true(
					(
						await client.callTool({
							name: 'openfairygui_backend_query_entity',
							arguments: { sessionId, target: { kind, selector } },
						})
					).isError,
				);
			}
			const absent = await client.callTool({
				name: 'openfairygui_backend_query_entity',
				arguments: { sessionId, target: { kind, selector: { ...target.selector, [key]: 'absent' } } },
			});
			const failure = (absent.structuredContent as { backendResult: BackendResult<BackendEntitySnapshot> })
				.backendResult;
			assert(!failure.ok && failure.error.code === 'entity_query_failed');
			t.is(failure.error.reason, 'not_found');
			const after = runtime.getSession({ sessionId });
			assert(after.ok);
			t.deepEqual(after.data, before.data);
			const transaction = { sessionId, expectedRevision: queried.data.revision, operations: [operation] };
			t.false(
				(await client.callTool({ name: 'openfairygui_backend_preflight_transaction', arguments: transaction }))
					.isError,
			);
			t.false(
				(await client.callTool({ name: 'openfairygui_backend_apply_transaction', arguments: transaction }))
					.isError,
			);
			t.true(
				(await client.callTool({ name: 'openfairygui_backend_apply_transaction', arguments: transaction }))
					.isError,
			);
		}
		t.false(
			(
				await client.callTool({
					name: 'openfairygui_backend_save_session',
					arguments: { sessionId, expectedRevision: 2 },
				})
			).isError,
		);
		t.deepEqual(await readProjectAsUam(io, fixture.fairyPath), expected);
	} finally {
		await client.close();
		await server.close();
		await runtime.closeSession({ sessionId });
		await fixture.cleanup();
	}
});

test('MCP exposes uamFidelityReport on session reads and save_session failures under generated schemas', async (t) => {
	const fixture = await createTempMcpProject();
	const blockedDir = path.join(fixture.rootDir, 'assets', 'Main', 'blocked');
	await fs.mkdir(blockedDir, { recursive: true });
	const baseFs = createNodeBackendFileSystem();
	const runtime = new BackendRuntime({
		fileSystem: {
			...baseFs,
			async readdir(dirPath) {
				if (path.basename(dirPath) === 'blocked') throw new Error('EACCES: blocked dir');
				return baseFs.readdir(dirPath);
			},
		},
	});
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const server = createOpenFairyGuiMcpServer({ runtime });
	const client = createMcpTestClient('openfairygui-mcp-fidelity-test');
	let sessionId: string | undefined;

	try {
		await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
		const openedTool = await client.callTool({
			name: 'openfairygui_backend_open_session',
			arguments: { projectPath: fixture.fairyPath },
		});
		t.false(openedTool.isError);
		const opened = (openedTool.structuredContent as { backendResult: BackendResult<BackendSessionSnapshot> })
			.backendResult;
		assert(opened.ok);
		sessionId = opened.data.sessionId;
		t.is(opened.data.uamFidelity, 'unsupported');
		t.is(opened.data.uamFidelityReport?.reason, 'incomplete_read');
		t.truthy(opened.data.uamFidelityReport?.errorMessage);

		const stateTool = await client.callTool({
			name: 'openfairygui_backend_read_session_state',
			arguments: { sessionId },
		});
		t.false(stateTool.isError);
		const state = (stateTool.structuredContent as { backendResult: BackendResult<BackendSessionStateSnapshot> })
			.backendResult;
		assert(state.ok);
		t.is(state.data.uamFidelity, 'unsupported');
		t.deepEqual(state.data.uamFidelityReport, opened.data.uamFidelityReport);

		const appliedTool = await client.callTool({
			name: 'openfairygui_backend_apply_transaction',
			arguments: {
				sessionId,
				expectedRevision: 0,
				operations: [
					{
						kind: 'setDisplayNodeProps',
						selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
						props: { text: 'Blocked Save' },
					},
				],
			},
		});
		t.false(appliedTool.isError);

		const savedTool = await client.callTool({
			name: 'openfairygui_backend_save_session',
			arguments: { sessionId, expectedRevision: 1 },
		});
		t.true(savedTool.isError);
		const savedText = (savedTool.content as Array<{ type: string; text?: string }>)[0]?.text ?? '';
		t.regex(savedText, /uam_fidelity_unsupported/);
		t.regex(savedText, /incomplete/i);
		const saved = (savedTool.structuredContent as { backendResult: BackendResult<BackendSessionSnapshot> })
			.backendResult;
		assert(!saved.ok && saved.error.code === 'uam_fidelity_unsupported');
		t.deepEqual(saved.error.fidelityReport, opened.data.uamFidelityReport);
		t.true(saved.meta.diagnostics.some((entry) => entry.code === 'uam_fidelity_unsupported'));
	} finally {
		await client.close();
		await server.close();
		if (sessionId) await runtime.closeSession({ sessionId });
		await fixture.cleanup();
	}
});

test('MCP query_display_nodes disambiguates same-name nodes in one call under generated schemas and commits by exact ID', async (t) => {
	const project = createMcpFixtureProject();
	const component = project.packages[0].resources[1];
	assert(component.kind === 'component');
	const originalTitle = component.component.displayList[1];
	assert(originalTitle.kind === 'text');
	const distractor = structuredClone(originalTitle);
	distractor.id = 'n_dup_title';
	distractor.text = 'Distractor Heading';
	component.component.displayList.splice(1, 0, distractor);

	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-mcp-display-node-query-'));
	const fairyPath = path.join(tmpDir, 'FilterDemo.fairy');
	const io = new NodeIO();
	await writeProjectFromUam(io, project, fairyPath);

	const runtime = createNodeBackendRuntime({ allowedProjectRoots: [tmpDir] });
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const server = createOpenFairyGuiMcpServer({ runtime });
	const client = createMcpTestClient('openfairygui-mcp-display-node-query-test');
	let sessionId: string | undefined;

	try {
		await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
		const opened = runtime.openSession({ projectPath: fairyPath });
		const openedResult = await opened;
		assert(openedResult.ok);
		sessionId = openedResult.data.sessionId;

		for (const invalidArgs of [
			{
				sessionId,
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
				limit: 0,
			},
			{
				sessionId,
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
				limit: 201,
			},
			{
				sessionId,
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
				filter: { inventedField: 'x' },
			},
			{
				sessionId,
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
				filter: { textContains: '' },
			},
		]) {
			t.true(
				(
					await client.callTool({
						name: 'openfairygui_backend_query_display_nodes',
						arguments: invalidArgs,
					})
				).isError,
				JSON.stringify(invalidArgs),
			);
		}

		const filteredTool = await client.callTool({
			name: 'openfairygui_backend_query_display_nodes',
			arguments: {
				sessionId,
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001' },
				filter: { kind: 'text', name: 'title', text: originalTitle.text },
			},
		});
		t.false(filteredTool.isError);
		const filtered = (
			filteredTool.structuredContent as { backendResult: BackendResult<BackendDisplayNodeQueryResult> }
		).backendResult;
		assert(filtered.ok);
		t.is(filtered.data.revision, 0);
		t.is(filtered.data.totalMatched, 1);
		t.false(filtered.data.truncated);
		t.is(filtered.data.nodes.length, 1);
		t.is(filtered.data.nodes[0]?.id, originalTitle.id);
		t.is(filtered.data.nodes[0]?.index, 2);
		t.is(filtered.data.nodes[0]?.text, originalTitle.text);

		const txArgs = {
			sessionId,
			expectedRevision: filtered.data.revision,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: {
						packageId: 'pkg001',
						componentResourceId: 'cmp001',
						displayNodeId: filtered.data.nodes[0]!.id,
					},
					props: { text: 'Edited Exact Title', position: { x: 40, y: 56 } },
				},
			],
		};
		t.false(
			(await client.callTool({ name: 'openfairygui_backend_preflight_transaction', arguments: txArgs })).isError,
		);
		t.false((await client.callTool({ name: 'openfairygui_backend_apply_transaction', arguments: txArgs })).isError);
		t.false(
			(
				await client.callTool({
					name: 'openfairygui_backend_save_session',
					arguments: { sessionId, expectedRevision: 1 },
				})
			).isError,
		);

		const reread = await readProjectAsUam(io, fairyPath);
		const savedComp = reread.packages[0]!.resources[1]!;
		assert(savedComp.kind === 'component');
		const savedDistractor = savedComp.component.displayList.find((node) => node.id === 'n_dup_title');
		const savedTarget = savedComp.component.displayList.find((node) => node.id === originalTitle.id);
		assert(savedDistractor?.kind === 'text' && savedTarget?.kind === 'text');
		t.is(savedDistractor.text, 'Distractor Heading');
		t.is(savedTarget.text, 'Edited Exact Title');
		t.deepEqual(savedTarget.position, { x: 40, y: 56 });
	} finally {
		await client.close();
		await server.close();
		if (sessionId) await runtime.closeSession({ sessionId });
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
});

test('MCP exposes custom runtime sessionReadLimits in capabilities and supports package-scoped read_session_state', async (t) => {
	const project = createMcpFixtureProject();
	const secondPkg = structuredClone(project.packages[0]!);
	secondPkg.id = 'pkg002';
	secondPkg.name = 'Second';
	project.packages.push(secondPkg);

	const runtime = new BackendRuntime({
		sessionReadLimits: {
			modelMaxBytes: 12 * 1024 * 1024,
			resourceMaxBytes: 4 * 1024 * 1024,
		},
	});
	const opened = runtime.openProjectSession({ project });
	assert(opened.ok);
	const sessionId = opened.data.sessionId;
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const server = createOpenFairyGuiMcpServer({ runtime });
	const client = createMcpTestClient('configurable-read-limits');
	await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
	try {
		await client.listTools();
		const capsTool = await client.callTool({
			name: 'openfairygui_backend_get_capabilities',
			arguments: {},
		});
		t.false(capsTool.isError);
		const caps = (
			capsTool.structuredContent as {
				backendResult: {
					ok: boolean;
					data: {
						read: {
							sessionState: { packageFilter: boolean; limits: { maxBytes: number } };
							resourceBytes: { maxBytes: number };
						};
					};
				};
			}
		).backendResult;
		assert(caps.ok);
		t.true(caps.data.read.sessionState.packageFilter);
		t.is(caps.data.read.sessionState.limits.maxBytes, 12 * 1024 * 1024);
		t.is(caps.data.read.resourceBytes.maxBytes, 4 * 1024 * 1024);

		const scopedTool = await client.callTool({
			name: 'openfairygui_backend_read_session_state',
			arguments: { sessionId, expectedRevision: 0, packageId: 'pkg002' },
		});
		t.false(scopedTool.isError);
		const scoped = (scopedTool.structuredContent as { backendResult: BackendResult<BackendSessionStateSnapshot> })
			.backendResult;
		assert(scoped.ok);
		t.is(scoped.data.packageId, 'pkg002');
		t.deepEqual(
			scoped.data.project.packages.map((pkg) => pkg.id),
			['pkg002'],
		);
	} finally {
		await runtime.closeSession({ sessionId });
		await client.close();
		await server.close();
	}
});

test('MCP preflight_transaction and apply_transaction accept partial *Properties and partial setImageResourceProps', async (t) => {
	const project = createMcpFixtureProject();
	const pkg = project.packages[0]!;
	const img = pkg.resources.find((resource) => resource.kind === 'image');
	const cmp = pkg.resources.find((resource) => resource.kind === 'component');
	assert(img && img.kind === 'image' && cmp && cmp.kind === 'component');
	const textNode = cmp.component.displayList.find((node) => node.kind === 'text');
	assert(textNode && textNode.kind === 'text');

	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({ project });
	assert(opened.ok);
	const sessionId = opened.data.sessionId;
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const server = createOpenFairyGuiMcpServer({ runtime });
	const client = createMcpTestClient('partial-props-patch');
	await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
	try {
		await client.listTools();
		const operations = [
			{
				kind: 'setDisplayNodeProps',
				selector: { packageId: pkg.id, componentResourceId: cmp.id, displayNodeId: textNode.id },
				props: { textProperties: { color: '#00ff00', bold: true } },
			},
			{
				kind: 'setImageResourceProps',
				selector: { packageId: pkg.id, resourceId: img.id },
				props: { scaleOption: 1, scale9Grid: [2, 2, 4, 4] },
			},
		];
		const preflight = await client.callTool({
			name: 'openfairygui_backend_preflight_transaction',
			arguments: { sessionId, expectedRevision: 0, operations },
		});
		t.false(preflight.isError);
		const applied = await client.callTool({
			name: 'openfairygui_backend_apply_transaction',
			arguments: { sessionId, expectedRevision: 0, operations },
		});
		t.false(applied.isError);

		const queriedNode = await client.callTool({
			name: 'openfairygui_backend_query_entity',
			arguments: {
				sessionId,
				target: {
					kind: 'displayNode',
					selector: { packageId: pkg.id, componentResourceId: cmp.id, displayNodeId: textNode.id },
				},
			},
		});
		t.false(queriedNode.isError);
		const nodeRes = (queriedNode.structuredContent as { backendResult: BackendResult<BackendEntitySnapshot> })
			.backendResult;
		assert(
			nodeRes.ok && nodeRes.data.entity.kind === 'displayNode' && nodeRes.data.entity.properties.kind === 'text',
		);
		t.is(nodeRes.data.entity.properties.color, '#00ff00');
		t.is(nodeRes.data.entity.properties.bold, true);
		t.is(nodeRes.data.entity.properties.text, textNode.text);
		t.is(nodeRes.data.entity.properties.fontSize, textNode.fontSize);

		const queriedImg = await client.callTool({
			name: 'openfairygui_backend_query_entity',
			arguments: {
				sessionId,
				target: { kind: 'resource', selector: { packageId: pkg.id, resourceId: img.id } },
			},
		});
		t.false(queriedImg.isError);
		const imgRes = (queriedImg.structuredContent as { backendResult: BackendResult<BackendEntitySnapshot> })
			.backendResult;
		assert(imgRes.ok && imgRes.data.entity.kind === 'resource' && imgRes.data.entity.properties.kind === 'image');
		t.is(imgRes.data.entity.properties.image.scaleOption, 1);
		t.deepEqual(imgRes.data.entity.properties.image.scale9Grid, [2, 2, 4, 4]);
		t.is(imgRes.data.entity.properties.image.quality, img.image.quality);
	} finally {
		await runtime.closeSession({ sessionId });
		await client.close();
		await server.close();
	}
});
