import assert from 'node:assert/strict';
import test from 'ava';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
	BACKEND_CAPABILITY_SCHEMA_VERSION,
	BACKEND_CONTRACT_VERSION,
	BackendRuntime,
	type BackendResult,
	type BackendSessionStateSnapshot,
} from '@openfairygui/backend';
import { z } from 'zod';
import {
	callOpenFairyGuiBackendTool,
	createOpenFairyGuiMcpServer,
	OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS,
} from '../src/index.js';
import { createMcpFixtureProject } from './helpers.js';

function getFirstText(result: Record<string, unknown>): string {
	assert(Array.isArray(result.content));
	const entries = result.content as Array<{ type: string; text?: string }>;
	const first = entries[0];
	assert(first?.type === 'text' && typeof first.text === 'string');
	return first.text;
}

test('MCP json textContentMode mirrors successful tool payloads and actionable errors into content[].text', async (t) => {
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({ project: createMcpFixtureProject() });
	assert(opened.ok);
	const sessionId = opened.data.sessionId;
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const server = createOpenFairyGuiMcpServer({ runtime });
	const client = new Client({ name: 'text-mirror-json', version: 'test' });
	await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
	try {
		const outline = await client.callTool({
			name: 'openfairygui_backend_get_project_outline',
			arguments: { sessionId },
		});
		t.false(outline.isError);
		t.deepEqual(
			JSON.parse(getFirstText(outline)),
			(outline.structuredContent as { backendResult: unknown }).backendResult,
		);

		const stale = await client.callTool({
			name: 'openfairygui_backend_apply_transaction',
			arguments: {
				sessionId,
				expectedRevision: 99,
				operations: [
					{
						kind: 'setDisplayNodeProps',
						selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
						props: { text: 'Stale' },
					},
				],
			},
		});
		t.true(stale.isError);
		const mirroredStale = JSON.parse(getFirstText(stale)) as {
			ok: boolean;
			error: { code: string; expectedRevision: number; actualRevision: number };
		};
		t.false(mirroredStale.ok);
		t.is(mirroredStale.error.code, 'stale_write');
		t.is(mirroredStale.error.expectedRevision, 99);
		t.is(mirroredStale.error.actualRevision, 0);
	} finally {
		await runtime.closeSession({ sessionId });
		await client.close();
		await server.close();
	}
});

test('MCP text mirror omits large read_resource_bytes base64 while keeping tiny binary values readable', async (t) => {
	const project = createMcpFixtureProject();
	const image = project.packages[0].resources[0];
	assert(image.kind === 'image');
	const tinyBytes = new Uint8Array([1, 2, 3]);
	image.sourceBytes = tinyBytes;

	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({ project });
	assert(opened.ok);
	const sessionId = opened.data.sessionId;
	const selector = { packageId: 'pkg001', resourceId: 'img001' };

	try {
		const tinyResult = await callOpenFairyGuiBackendTool(runtime, 'openfairygui_backend_read_resource_bytes', {
			sessionId,
			expectedRevision: 0,
			selector,
		});
		t.false(tinyResult.isError);
		const tinyMirrored = JSON.parse(getFirstText(tinyResult)) as { data: { sourceBytes: string } };
		t.is(tinyMirrored.data.sourceBytes, Buffer.from(tinyBytes).toString('base64'));

		const largeBytes = new Uint8Array(4096).fill(0x5a);
		const originalReadBytes = runtime.readResourceBytes.bind(runtime);
		runtime.readResourceBytes = () => ({
			ok: true,
			meta: {
				requestId: 'req-large-bytes',
				sessionId,
				revision: 0,
				durationMs: 0,
				warnings: [],
				diagnostics: [],
				stage: 'read',
				contractVersion: BACKEND_CONTRACT_VERSION,
				capabilitySchemaVersion: BACKEND_CAPABILITY_SCHEMA_VERSION,
			},
			data: { sessionId, revision: 0, selector, sourceBytes: largeBytes },
		});

		const largeResult = await callOpenFairyGuiBackendTool(runtime, 'openfairygui_backend_read_resource_bytes', {
			sessionId,
			expectedRevision: 0,
			selector,
		});
		runtime.readResourceBytes = originalReadBytes;
		t.false(largeResult.isError);
		const expectedBase64 = Buffer.from(largeBytes).toString('base64');
		t.is(
			(largeResult.structuredContent as { backendResult: { data: { sourceBytes: string } } }).backendResult.data
				.sourceBytes,
			expectedBase64,
		);
		const largeText = getFirstText(largeResult);
		t.false(largeText.includes(expectedBase64));
		const largeMirrored = JSON.parse(largeText) as { ok: boolean; data: { sourceBytes: string } };
		t.true(largeMirrored.ok);
		t.is(
			largeMirrored.data.sourceBytes,
			'[base64 omitted from text mirror: 4096 bytes; full payload in structuredContent.backendResult]',
		);
	} finally {
		await runtime.closeSession({ sessionId });
	}
});

test('MCP text mirror redacts oversized string leaves without altering structuredContent.backendResult', async (t) => {
	const project = createMcpFixtureProject();
	const hugeText = `prefix-${'a'.repeat(20_000)}-suffix`;
	project.settings.customProperties = { hugeText, nested: [hugeText] };
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({ project });
	assert(opened.ok);
	const sessionId = opened.data.sessionId;
	try {
		const result = await callOpenFairyGuiBackendTool(runtime, 'openfairygui_backend_read_session_state', {
			sessionId,
		});
		t.false(result.isError);
		const structured = (result.structuredContent as { backendResult: BackendResult<BackendSessionStateSnapshot> })
			.backendResult;
		assert(structured.ok);
		t.is((structured.data.project.settings.customProperties as { hugeText: string }).hugeText, hugeText);
		const mirrored = JSON.parse(getFirstText(result)) as {
			ok: boolean;
			data: { project: { settings: { customProperties: { hugeText: string; nested: string[] } } } };
		};
		t.true(mirrored.ok);
		t.regex(mirrored.data.project.settings.customProperties.hugeText, /^prefix-a+\.\.\. \[truncated 20014 chars;/);
		t.regex(
			mirrored.data.project.settings.customProperties.nested[0]!,
			/^prefix-a+\.\.\. \[truncated 20014 chars;/,
		);
	} finally {
		await runtime.closeSession({ sessionId });
	}
});

test('MCP text mirror bounds oversized success and failure payloads as valid JSON within textContentMaxBytes', async (t) => {
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({ project: createMcpFixtureProject() });
	assert(opened.ok);
	const sessionId = opened.data.sessionId;
	try {
		for (const limit of [512, 256]) {
			const result = await callOpenFairyGuiBackendTool(
				runtime,
				'openfairygui_backend_read_session_state',
				{ sessionId },
				undefined,
				{ textContentMaxBytes: limit },
			);
			t.false(result.isError);
			const text = getFirstText(result);
			t.true(
				Buffer.byteLength(text, 'utf8') <= limit,
				`limit=${limit}, actual=${Buffer.byteLength(text, 'utf8')}`,
			);
			const parsed = JSON.parse(text) as { ok: boolean; truncated?: boolean; fullResult?: string };
			t.true(parsed.ok);
			t.true(parsed.truncated);
			t.is(parsed.fullResult, 'structuredContent.backendResult');
		}

		const richHostFailureSchema = z.strictObject({
			ok: z.literal(false),
			error: z.strictObject({
				code: z.literal('save_approval_required'),
				message: z.string(),
				approval: z.strictObject({ approvalRequestId: z.string(), reason: z.string() }),
				approvalPath: z.literal('/#save-approvals'),
				issues: z.array(z.strictObject({ code: z.string(), path: z.string(), message: z.string() })),
			}),
		});
		const bigHostFailure = {
			ok: false as const,
			error: {
				code: 'save_approval_required' as const,
				message: `Approval needed: ${'detail '.repeat(300)}`,
				approval: { approvalRequestId: 'req-42', reason: 'owner sign-off required' },
				approvalPath: '/#save-approvals' as const,
				issues: Array.from({ length: 12 }, (_, index) => ({
					code: `issue_${index}`,
					path: `operations[${index}]`,
					message: `Issue detail ${index}`,
				})),
			},
		};
		const policy = {
			failureSchema: richHostFailureSchema,
			beforeCall: () => bigHostFailure,
		};

		const richTruncated = await callOpenFairyGuiBackendTool(
			runtime,
			'openfairygui_backend_save_session',
			{ sessionId, expectedRevision: 0 },
			policy,
			{ textContentMaxBytes: 2048 },
		);
		t.true(richTruncated.isError);
		const richText = getFirstText(richTruncated);
		t.true(Buffer.byteLength(richText, 'utf8') <= 2048);
		const richParsed = JSON.parse(richText) as {
			ok: boolean;
			truncated: boolean;
			error: { code: string; approval: { approvalRequestId: string }; approvalPath: string; issues: unknown[] };
		};
		t.false(richParsed.ok);
		t.true(richParsed.truncated);
		t.is(richParsed.error.code, 'save_approval_required');
		t.is(richParsed.error.approval.approvalRequestId, 'req-42');
		t.is(richParsed.error.approvalPath, '/#save-approvals');
		t.is(richParsed.error.issues.length, 9);

		for (const tightLimit of [320, 256]) {
			const tightTruncated = await callOpenFairyGuiBackendTool(
				runtime,
				'openfairygui_backend_save_session',
				{ sessionId, expectedRevision: 0 },
				policy,
				{ textContentMaxBytes: tightLimit },
			);
			t.true(tightTruncated.isError);
			const tightText = getFirstText(tightTruncated);
			t.true(
				Buffer.byteLength(tightText, 'utf8') <= tightLimit,
				`tightLimit=${tightLimit}, actual=${Buffer.byteLength(tightText, 'utf8')}`,
			);
			const tightParsed = JSON.parse(tightText) as { ok: boolean; truncated: boolean; error: { code: string } };
			t.false(tightParsed.ok);
			t.true(tightParsed.truncated);
			t.is(tightParsed.error.code, 'save_approval_required');
		}
	} finally {
		await runtime.closeSession({ sessionId });
	}
});

test('MCP text mirror shrinks before pushing a near-limit structuredContent payload over maxResponseBytes', async (t) => {
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({ project: createMcpFixtureProject() });
	assert(opened.ok);
	const sessionId = opened.data.sessionId;
	try {
		const definition = OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS.find(
			(entry) => entry.backendMethod === 'readSessionState',
		)!;
		assert(definition.maxResponseBytes !== undefined);
		const native = runtime.readSessionState({ sessionId });
		assert(native.ok);
		// Keep structuredContent just below 16 MiB so naive duplication of content[].text would exceed maxResponseBytes.
		const targetPayloadBytes = definition.maxResponseBytes - 16_384;
		const filler = 'x'.repeat(targetPayloadBytes - 2048);
		native.data.project.settings.customProperties = { filler };
		runtime.readSessionState = () => native;

		const result = await callOpenFairyGuiBackendTool(runtime, 'openfairygui_backend_read_session_state', {
			sessionId,
		});
		t.false(result.isError);
		t.true(Buffer.byteLength(JSON.stringify(result), 'utf8') <= definition.maxResponseBytes);
		t.notThrows(() => definition.outputSchema.parse(result.structuredContent));
		const parsed = JSON.parse(getFirstText(result)) as { ok: boolean };
		t.true(parsed.ok);
	} finally {
		await runtime.closeSession({ sessionId });
	}
});

test('MCP supports summary and placeholder textContentMode and validates mirror options', async (t) => {
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({ project: createMcpFixtureProject() });
	assert(opened.ok);
	const sessionId = opened.data.sessionId;
	try {
		for (const mode of ['summary', 'placeholder'] as const) {
			const server = createOpenFairyGuiMcpServer({ runtime, textContentMode: mode });
			const client = new Client({ name: `text-mirror-${mode}`, version: 'test' });
			const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
			await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
			try {
				const okResult = await client.callTool({
					name: 'openfairygui_backend_get_session',
					arguments: { sessionId },
				});
				t.false(okResult.isError);
				const okText = getFirstText(okResult);
				if (mode === 'placeholder') {
					t.is(okText, 'Result available in structuredContent.backendResult.');
				} else {
					const summary = JSON.parse(okText) as {
						ok: boolean;
						meta: { sessionId: string; revision: number };
						fullResult: string;
					};
					t.true(summary.ok);
					t.is(summary.meta.sessionId, sessionId);
					t.is(summary.meta.revision, 0);
					t.is(summary.fullResult, 'structuredContent.backendResult');
				}

				const errResult = await client.callTool({
					name: 'openfairygui_backend_get_session',
					arguments: { sessionId: 'missing-session' },
				});
				t.true(errResult.isError);
				const errSummary = JSON.parse(getFirstText(errResult)) as {
					ok: boolean;
					error: { code: string };
					diagnosticCodes: string[];
					fullResult: string;
				};
				t.false(errSummary.ok);
				t.is(errSummary.error.code, 'session_not_found');
				t.true(errSummary.diagnosticCodes.includes('session_not_found'));
				t.is(errSummary.fullResult, 'structuredContent.backendResult');
			} finally {
				await client.close();
				await server.close();
			}
		}

		t.throws(() => createOpenFairyGuiMcpServer({ runtime, textContentMode: 'invalid' as never }), {
			instanceOf: RangeError,
		});
		t.throws(() => createOpenFairyGuiMcpServer({ runtime, textContentMaxBytes: 100 }), {
			instanceOf: RangeError,
		});
		t.throws(() => createOpenFairyGuiMcpServer({ runtime, textContentMaxBytes: 5_000_000 }), {
			instanceOf: RangeError,
		});
		await t.throwsAsync(
			callOpenFairyGuiBackendTool(runtime, 'openfairygui_backend_get_capabilities', {}, undefined, {
				textContentMode: 'bogus' as never,
			}),
			{ instanceOf: RangeError },
		);
	} finally {
		await runtime.closeSession({ sessionId });
	}
});
