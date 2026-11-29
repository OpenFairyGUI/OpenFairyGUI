import { getBackendDiagnosticCatalog, getBackendDiagnosticGuide, type BackendDiagnosticGuide } from './diagnostics.js';
import { CONTRACT_SNAPSHOT } from './generated/contracts.js';
import { INSTALLED_DOCS } from './generated/docs.js';

/** JSON Schema data, not another validator or operation grammar. */
export interface ContractSchema {
	$ref?: string;
	[keyword: string]: unknown;
}
export interface ContractSnapshot {
	digest: string;
	schemaVersion: number;
	versions: { BACKEND_CONTRACT_VERSION: string; BACKEND_CAPABILITY_SCHEMA_VERSION: number };
	operations: Record<string, ContractSchema>;
	tools: Record<
		string,
		{
			input: ContractSchema;
			output: ContractSchema;
			bytePaths: string[][];
			outputBytePaths: string[][];
			[metadata: string]: unknown;
		}
	>;
	cli: Record<string, ContractSchema>;
	$defs: Record<string, ContractSchema>;
	diagnostics: BackendDiagnosticGuide[];
}

export const OPENFAIRYGUI_DOCS_INDEX_URI = 'openfairygui://docs/index';

const BASE64_BODY_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
export const MAX_CONTRACT_BINARY_BYTES = 8 * 1024 * 1024;

export function isValidContractBase64(value: string): boolean {
	return value.length % 4 === 0 && BASE64_BODY_PATTERN.test(value);
}

export function decodedContractBase64Length(value: string): number {
	if (value.length === 0) return 0;
	return (value.length / 4) * 3 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);
}

function decodeBase64Bytes(value: string): Uint8Array {
	const decodedLength = decodedContractBase64Length(value);
	if (decodedLength > MAX_CONTRACT_BINARY_BYTES) {
		throw new RangeError('Binary input exceeds 8 MiB.');
	}
	if (typeof Buffer === 'function') {
		return new Uint8Array(Buffer.from(value, 'base64'));
	}
	const binary = atob(value);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
	return out;
}

/** Decode only generated native-byte paths in JSON transport inputs, preserving extension JSON. */
export function decodeContractBytes(input: Record<string, unknown>, paths: string[][]): Record<string, unknown> {
	if (!paths.length) return input;
	const result = structuredClone(input);
	let bytes = 0;
	function visit(value: unknown, parts: string[]): unknown {
		if (!parts.length) {
			if (value === null || value instanceof Uint8Array) return value;
			if (typeof value !== 'string' || !isValidContractBase64(value))
				throw new TypeError('Binary input must be a base64 string.');
			const decoded = decodeBase64Bytes(value);
			bytes += decoded.byteLength;
			if (bytes > MAX_CONTRACT_BINARY_BYTES) throw new RangeError('Binary input exceeds 8 MiB.');
			return decoded;
		}
		if (!value || typeof value !== 'object') return value;
		const [key, ...rest] = parts;
		const record = value as Record<string, unknown>;
		for (const name of key === '*' ? Object.keys(record) : [key])
			if (Object.hasOwn(record, name)) record[name] = visit(record[name], rest);
		return value;
	}
	for (const parts of paths) visit(result, parts);
	return result;
}
export const OPENFAIRYGUI_OPERATION_CATALOG_URI = 'openfairygui://contracts/operations';
export const OPENFAIRYGUI_OPERATION_SCHEMA_TEMPLATE = `${OPENFAIRYGUI_OPERATION_CATALOG_URI}/{kind}`;

/** Detached copy for wire adapters; documentation and adapters share one generated snapshot. */
export function getInstalledContractSnapshot(): ContractSnapshot {
	return structuredClone(CONTRACT_SNAPSHOT);
}

/** Lightweight copy of generated native-byte paths for a single Backend/MCP tool method. */
export function getInstalledContractToolBytePaths(method: string): string[][] {
	if (!Object.hasOwn(CONTRACT_SNAPSHOT.tools, method)) {
		throw new RangeError(`Unknown backend contract tool method: ${method}`);
	}
	return CONTRACT_SNAPSHOT.tools[method].bytePaths.map((parts) => [...parts]);
}

export function getInstalledDocumentationVersion() {
	return { ...INSTALLED_DOCS.version, ...CONTRACT_SNAPSHOT.versions, contractDigest: CONTRACT_SNAPSHOT.digest };
}

export function getOpenFairyGuiOperationCatalog() {
	return {
		digest: CONTRACT_SNAPSHOT.digest,
		schemaVersion: CONTRACT_SNAPSHOT.schemaVersion,
		...CONTRACT_SNAPSHOT.versions,
		operations: Object.keys(CONTRACT_SNAPSHOT.operations).map((kind) => ({
			kind,
			schemaUri: `${OPENFAIRYGUI_OPERATION_CATALOG_URI}/${kind}`,
		})),
	};
}

/** Include only reachable definitions, so an individual schema works fully offline. */
function standaloneSchema(schema: ContractSchema): ContractSchema {
	const definitions: Record<string, ContractSchema> = {};
	function visit(value: unknown): void {
		if (!value || typeof value !== 'object') return;
		const ref = (value as ContractSchema).$ref;
		if (ref) {
			const key = ref.slice('#/$defs/'.length);
			if (Object.hasOwn(definitions, key)) return;
			definitions[key] = CONTRACT_SNAPSHOT.$defs[key];
			visit(definitions[key]);
		} else for (const child of Object.values(value)) visit(child);
	}
	visit(schema);
	return structuredClone({ $schema: 'https://json-schema.org/draft/2020-12/schema', ...schema, $defs: definitions });
}

export function getOpenFairyGuiOperationSchema(kind: string): ContractSchema {
	if (!Object.hasOwn(CONTRACT_SNAPSHOT.operations, kind)) throw new RangeError(`Unknown UAM operation: ${kind}`);
	return standaloneSchema(CONTRACT_SNAPSHOT.operations[kind]);
}

export function getInstalledDocumentationIndex() {
	return {
		...getInstalledDocumentationVersion(),
		documents: [
			{
				id: 'workflow',
				title: 'Safe editing workflow and installation checks',
				uri: 'openfairygui://docs/workflow',
			},
			{
				id: 'restore-limits',
				title: 'Trusted artifact recovery scope and unrecoverable editor information',
				uri: 'openfairygui://docs/restore-limits',
			},
			{ id: 'skill', title: 'Thin installed-version navigation skill', uri: 'openfairygui://docs/skill' },
			{
				id: 'contracts',
				title: 'Operation catalog and Backend/MCP method mapping',
				uri: 'openfairygui://docs/contracts',
			},
			...Object.keys(CONTRACT_SNAPSHOT.operations).map((kind) => ({
				id: `operations/${kind}`,
				title: `UAM operation: ${kind}`,
				uri: `${OPENFAIRYGUI_OPERATION_CATALOG_URI}/${kind}`,
			})),
			...Object.keys(CONTRACT_SNAPSHOT.tools).map((method) => ({
				id: `methods/${method}`,
				title: `Backend/MCP wire method: ${method}`,
				uri: `openfairygui://docs/methods/${method}`,
			})),
			...Object.keys(CONTRACT_SNAPSHOT.cli).map((command) => ({
				id: `cli/${command}`,
				title: `CLI JSON output: ${command}`,
				uri: `openfairygui://docs/cli/${encodeURIComponent(command)}`,
			})),
			...getBackendDiagnosticCatalog().map((guide) => ({
				id: `diagnostics/${guide.code}`,
				title: `Recovery: ${guide.code}`,
				uri: guide.docsUri,
			})),
		],
	};
}

function renderInstalledDocumentationEntry(
	entry: ReturnType<typeof getInstalledDocumentationIndex>['documents'][number],
	version: ReturnType<typeof getInstalledDocumentationVersion>,
) {
	const id = entry.id;
	let content: unknown;
	if (id === 'workflow') content = INSTALLED_DOCS.workflow;
	else if (id === 'restore-limits') content = INSTALLED_DOCS.restoreLimits;
	else if (id === 'skill') content = INSTALLED_DOCS.skill;
	else if (id === 'contracts')
		content = {
			...getOpenFairyGuiOperationCatalog(),
			methods: Object.entries(CONTRACT_SNAPSHOT.tools).map(
				([method, { input, output, bytePaths, ...metadata }]) => ({
					method,
					...metadata,
					docsUri: `openfairygui://docs/methods/${method}`,
				}),
			),
			cli: Object.keys(CONTRACT_SNAPSHOT.cli).map((command) => ({
				command,
				docsUri: `openfairygui://docs/cli/${encodeURIComponent(command)}`,
			})),
		};
	else if (id.startsWith('operations/')) content = getOpenFairyGuiOperationSchema(id.slice('operations/'.length));
	else if (id.startsWith('diagnostics/')) content = getBackendDiagnosticGuide(id.slice('diagnostics/'.length));
	else if (id.startsWith('cli/')) content = standaloneSchema(CONTRACT_SNAPSHOT.cli[id.slice('cli/'.length)]);
	else {
		const tool = CONTRACT_SNAPSHOT.tools[id.slice('methods/'.length)];
		content = { ...tool, input: standaloneSchema(tool.input), output: standaloneSchema(tool.output) };
	}
	return {
		...version,
		...entry,
		mimeType: typeof content === 'string' ? 'text/markdown' : 'application/json',
		text: typeof content === 'string' ? content : JSON.stringify(content, null, 2),
	};
}

/** IDs come from the index, never filesystem paths or remote URLs. */
export function readInstalledDocumentation(id: string) {
	const index = getInstalledDocumentationIndex();
	const entry = index.documents.find((document) => document.id === id);
	if (!entry) throw new RangeError(`Unknown installed documentation ID: ${id}`);
	return renderInstalledDocumentationEntry(entry, getInstalledDocumentationVersion());
}

let cachedSearchCorpus: Array<{ id: string; searchable: string }> | undefined;

function getSearchCorpus(): readonly { id: string; searchable: string }[] {
	if (cachedSearchCorpus) return cachedSearchCorpus;
	const index = getInstalledDocumentationIndex();
	const version = getInstalledDocumentationVersion();
	cachedSearchCorpus = index.documents.map((entry) => ({
		id: entry.id,
		searchable:
			`${entry.id}\n${entry.title}\n${renderInstalledDocumentationEntry(entry, version).text}`.toLowerCase(),
	}));
	return cachedSearchCorpus;
}

export function findInstalledDocumentation(query: string) {
	const term = query.trim().toLowerCase();
	if (!term) throw new RangeError('Documentation search must not be empty');
	const index = getInstalledDocumentationIndex();
	const matchingIds = new Set(
		getSearchCorpus()
			.filter((entry) => entry.searchable.includes(term))
			.map((entry) => entry.id),
	);
	return {
		...index,
		documents: index.documents.filter((entry) => matchingIds.has(entry.id)),
	};
}
