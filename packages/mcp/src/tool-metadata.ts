import type { BackendMethodName, BackendResponseMeta } from '@openfairygui/backend';

export interface BackendToolMetadata {
	name: `openfairygui_backend_${string}`;
	backendMethod: BackendMethodName;
	title: string;
	description: string;
	/** Bound the complete CallToolResult JSON; bounded reads use compact text JSON. */
	maxResponseBytes?: number;
	annotations: {
		readOnlyHint?: boolean;
		destructiveHint?: boolean;
		idempotentHint?: boolean;
		openWorldHint?: boolean;
	};
}

/** MCP transport failure, not a Backend domain error. */
export interface McpUnhandledFailure {
	ok: false;
	meta: BackendResponseMeta;
	error: { code: 'backend_unhandled_error'; message: string };
}

export interface McpResponseBudgetFailure {
	ok: false;
	meta: BackendResponseMeta;
	error: { code: 'mcp_response_budget_exceeded'; message: string; maxBytes: number };
}

/** Host objects cannot cross JSON; materialize keeps its existing MCP target boundary. */
export const MCP_OMITTED_INPUT_FIELDS = {
	openProjectSession: ['storage'],
	saveSession: ['fileSystem'],
	materializeSession: ['storage', 'fileSystem', 'targetPath'],
} as const;

export const OPENFAIRYGUI_BACKEND_TOOL_METADATA = [
	{
		name: 'openfairygui_backend_get_capabilities',
		backendMethod: 'getCapabilities',
		title: 'Get Backend Capabilities',
		description: 'Return the OpenFairyGUI backend capability, version, and service-plane snapshot.',
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_open_session',
		backendMethod: 'openSession',
		title: 'Open Backend Session',
		description:
			'Open a project directory or .fairy file within allowed roots (stdio: OPENFAIRYGUI_ALLOWED_PROJECT_ROOTS). Acquire a session lock; close the session when finished.',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_open_project_session',
		backendMethod: 'openProjectSession',
		title: 'Open Project Session',
		description:
			'Open a browser-safe backend session from an already loaded UAM project without filesystem access.',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_get_session',
		backendMethod: 'getSession',
		title: 'Get Backend Session',
		description: 'Return a backend session snapshot by session id.',
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_get_project_outline',
		backendMethod: 'getProjectOutline',
		title: 'Get Project Outline',
		description:
			'Return a revision-bound project/package/resource/component identity outline without source bytes or full property payloads. Complete tool response is limited to 16 MiB.',
		maxResponseBytes: 16777216,
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_query_entity',
		backendMethod: 'queryEntity',
		title: 'Query Entity Properties',
		description:
			'Read revision-bound project/package settings, resource, component-property, display-node, controller (including pages/actions), or transition (including items) snapshots. Project queries use only kind; other queries use formal selectors. Settings snapshots include the complete settings payload for updateProjectSettings/updatePackageSettings. No source bytes; fixed projection with explicit response limits.',
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_query_entities',
		backendMethod: 'queryEntities',
		title: 'Batch Query Entity Properties',
		description:
			'Read up to 50 revision-bound entity snapshots in one call using formal entity targets (project, package, resource, component, displayNode, controller, transition). Per-target not_found/ambiguous errors are returned inline without discarding valid results. No source bytes; explicit response byte budget.',
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_query_display_nodes',
		backendMethod: 'queryDisplayNodes',
		title: 'Query Display Nodes in Component',
		description:
			'Filter display nodes within one component by modeled properties (kind, name, nameContains, text, textContains, title, titleContains, group, resourceId, url, visible, locked, touchable, hasGears, hasRelations) with an explicit limit (default 50, max 200) and response byte budget. Returns matching displayNode IDs, displayList indices, and key summary properties at the current revision; mutations still require exact displayNodeId selectors.',
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_search_display_nodes',
		backendMethod: 'searchDisplayNodes',
		title: 'Search Display Nodes Across Components',
		description:
			'Search display nodes across all components in the project (or within an optional packageId) using the same modeled DisplayNodeFilter fields as queryDisplayNodes, with an explicit limit (default 50, max 200) and response byte budget. Returns packageId, componentResourceId, componentName, displayNodeId, displayList index, and summary properties at the current revision.',
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_read_session_state',
		backendMethod: 'readSessionState',
		title: 'Read Session State',
		description:
			'Read a detached copy of the currently committed public UAM model without primary asset sourceBytes, with revision, dirty state and source-read diagnostics. Optional expectedRevision rejects stale reads. Does not hydrate, write, reserve history or guarantee downstream usability. Complete tool response is limited to 16 MiB.',
		maxResponseBytes: 16777216,
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_read_resource_bytes',
		backendMethod: 'readResourceBytes',
		title: 'Read Resource Bytes',
		description:
			'Read a detached copy of one asset resource primary sourceBytes already held in the session, using exact packageId/resourceId and the required model edit revision. No filesystem hydration or auxiliary-file discovery. Stale reads require restarting the model/bytes read. Complete tool response is limited to 16 MiB.',
		maxResponseBytes: 16777216,
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_validate_session',
		backendMethod: 'validateSession',
		title: 'Validate Project Session',
		description:
			'Validate the current session project structure, references, paths, and available source bytes without writing files. Complete tool response is limited to 16 MiB.',
		maxResponseBytes: 16777216,
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_preflight_transaction',
		backendMethod: 'preflightTransaction',
		title: 'Preview UAM Transaction',
		description:
			'Execute a revision-checked operation batch on an isolated project snapshot and discard the result. Each operations[] item is one object whose "kind" field selects its fields, e.g. {"kind":"renameResource","selector":{"packageId":"<packageId>","resourceId":"<resourceId>"},"newName":"Panel"} with IDs from openfairygui_backend_get_project_outline. Read openfairygui://contracts/operations for every kind and openfairygui://contracts/operations/{kind} for the exact fields of one kind before composing operations. Returns the base revision and Core diagnostics; does not write, reserve a revision, or guarantee a later apply/save.',
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_apply_transaction',
		backendMethod: 'applyTransaction',
		title: 'Apply UAM Transaction',
		description:
			'Apply a bounded, revision-checked UAM operation batch. Each operations[] item is one object whose "kind" field selects its fields, e.g. {"kind":"renameResource","selector":{"packageId":"<packageId>","resourceId":"<resourceId>"},"newName":"Panel"} with IDs from openfairygui_backend_get_project_outline. Read openfairygui://contracts/operations for every kind and openfairygui://contracts/operations/{kind} for the exact fields of one kind before composing operations. Check a batch first with openfairygui_backend_preflight_transaction. On stale_write, re-query and reconsider the batch; do not retry blindly. Validate and save afterward.',
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_save_session',
		backendMethod: 'saveSession',
		title: 'Save Backend Session',
		description:
			'Write the current backend session through its coordinated save path; Node stages project-owned files and reports rollback or retained-backup diagnostics.',
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_materialize_session',
		backendMethod: 'materializeSession',
		title: 'Materialize Backend Session',
		description:
			'Force materialize the current backend session project through the configured project storage without requiring a dirty edit revision.',
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_close_session',
		backendMethod: 'closeSession',
		title: 'Close Backend Session',
		description: 'Close a backend session and release its backend-local session lock.',
		annotations: { readOnlyHint: false, idempotentHint: false, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_get_events',
		backendMethod: 'getEvents',
		title: 'Get Runtime Events',
		description:
			'Poll backend runtime events for a session using the backend event cursor contract. Complete tool response is limited to 16 MiB.',
		maxResponseBytes: 16777216,
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_get_cache_snapshot',
		backendMethod: 'getCacheSnapshot',
		title: 'Get Cache Snapshot',
		description: 'Return the backend P2 derived read-only cache snapshot for a session.',
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'openfairygui_backend_refresh_cache',
		backendMethod: 'refreshCache',
		title: 'Refresh Cache',
		description: 'Synchronously refresh the derived session cache and return its revision-bound snapshot.',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	},
] as const satisfies readonly BackendToolMetadata[];
