import type {
	UamComponentExtensionDefinition,
	UamComponentExtensionRegistryInput,
	UamDisplayNodeKind,
	UamDisplayNode,
	UamDisplayNodeSelector,
	UamComponentModel,
	UamComponentSelector,
	UamControllerModel,
	UamControllerSelector,
	UamTransitionModel,
	UamTransitionSelector,
	UamResourceReferenceLocation,
	UamResourceSelector,
	UamImageResource,
	UamMovieClipResource,
	UamFontResource,
	UamFontResourceProperties,
	UamSkeletonResource,
	UamSkeletonResourceProperties,
	UamGenericAssetResource,
	UamComponentResource,
	UamProject,
	UamPackage,
	UamPackageSettings,
	UamPackageSelector,
	UamResource,
	UamTransactionNoopPolicy,
	UamTransactionOperation,
} from '@openfairygui/core/uam';
import type { ApplyUamTransactionAppError } from '@openfairygui/functions/uam';
import type {
	BACKEND_CAPABILITY_SCHEMA_VERSION,
	BACKEND_COMPATIBILITY_POLICY,
	BACKEND_CONTRACT_VERSION,
	BackendDiagnostic,
	BackendResponseMeta,
} from '../contracts.js';
import type { PathPolicyViolationError } from '../path-policy.js';
import type { BACKEND_METHODS } from './capabilities.js';
import type { BackendRuntime } from '../runtime.js';

export type BackendMethodName = keyof BackendRuntime;

export const BACKEND_ENTITY_QUERY_LIMITS = { maxBytes: 262144, maxDepth: 32, maxNodes: 100000 } as const;
export const BACKEND_BATCH_ENTITY_QUERY_LIMITS = {
	maxTargets: 50,
	maxBytes: 262144,
	maxDepth: 32,
	maxNodes: 100000,
} as const;
export const BACKEND_DISPLAY_NODE_QUERY_LIMITS = {
	maxBytes: 262144,
	maxDepth: 32,
	maxNodes: 100000,
	defaultLimit: 50,
	maxLimit: 200,
} as const;
export const BACKEND_RESOURCE_REFERENCE_QUERY_LIMITS = {
	maxBytes: 262144,
	maxDepth: 32,
	maxNodes: 100000,
	defaultLimit: 500,
	maxLimit: 2000,
} as const;
export const BACKEND_DISPLAY_NODE_FILTER_FIELDS = [
	'kind',
	'name',
	'nameContains',
	'text',
	'textContains',
	'title',
	'titleContains',
	'group',
	'resourceId',
	'url',
	'visible',
	'locked',
	'touchable',
	'hasGears',
	'hasRelations',
] as const;
export const BACKEND_SESSION_READ_LIMITS = {
	model: { maxBytes: 4194304, maxDepth: 64, maxNodes: 500000 },
	resourceBytes: 1048576,
} as const;

export interface BackendSessionModelReadLimits {
	maxBytes: number;
	maxDepth: number;
	maxNodes: number;
}

export interface BackendSessionReadLimitsOptions {
	/** Maximum compact UTF-8 JSON bytes for `readSessionState`. Defaults to 4 MiB (`4194304`). */
	modelMaxBytes?: number;
	/** Maximum JSON nesting depth for `readSessionState`. Defaults to `64`. */
	modelMaxDepth?: number;
	/** Maximum traversed JSON nodes for `readSessionState`. Defaults to `500000`. */
	modelMaxNodes?: number;
	/** Maximum byte length for `readResourceBytes`. Defaults to 1 MiB (`1048576`). */
	resourceMaxBytes?: number;
}

/** The public UAM model, excluding only each asset resource's primary sourceBytes. */
export type BackendSessionResourceModel =
	| UamComponentResource
	| Omit<UamImageResource, 'sourceBytes'>
	| Omit<UamMovieClipResource, 'sourceBytes'>
	| Omit<UamFontResource, 'sourceBytes'>
	| Omit<UamSkeletonResource, 'sourceBytes'>
	| Omit<UamGenericAssetResource, 'sourceBytes'>;
export interface BackendSessionPackageModel extends Omit<UamPackage, 'resources'> {
	resources: BackendSessionResourceModel[];
}
export interface BackendSessionProjectModel extends Omit<UamProject, 'packages'> {
	packages: BackendSessionPackageModel[];
}
export interface ReadSessionStateInput {
	sessionId: string;
	expectedRevision?: number;
	/** Optional package ID to return only that package in `project.packages` instead of serializing the entire project. */
	packageId?: string;
}
export interface ReadResourceBytesInput {
	sessionId: string;
	expectedRevision: number;
	selector: UamResourceSelector;
}
export interface BackendSessionStateSnapshot
	extends Pick<
		BackendSessionSnapshot,
		'sessionId' | 'revision' | 'lastSavedRevision' | 'dirty' | 'uamFidelity' | 'uamFidelityReport'
	> {
	/** Present when `readSessionState` was scoped to a single `packageId`. */
	packageId?: string;
	project: BackendSessionProjectModel;
	readDiagnostics: import('@openfairygui/core').ProjectDiagnostic[];
	/** Source-read completeness, not a guarantee of resource bytes or downstream usability. */
	readComplete: boolean;
}
export interface BackendResourceBytesSnapshot {
	sessionId: string;
	revision: number;
	selector: UamResourceSelector;
	/** Only primary bytes already held in this session; no filesystem hydration. */
	sourceBytes: Uint8Array;
}
export interface SessionReadError {
	code: 'session_read_failed';
	message: string;
	sessionId: string;
	reason:
		| 'invalid_query'
		| 'not_found'
		| 'ambiguous'
		| 'unsupported_resource'
		| 'bytes_unavailable'
		| 'response_budget_exceeded'
		| 'non_json_value';
}
export interface SessionStaleReadError {
	code: 'stale_read';
	message: string;
	sessionId: string;
	expectedRevision: number;
	actualRevision: number;
}
export const BACKEND_TRANSACTION_PREVIEW_LIMITS = { maxBytes: 262144, maxEntries: 2000 } as const;
/** Fixed resource projection. Binary content, source bookkeeping and arbitrary metadata are excluded. */
export const BACKEND_RESOURCE_QUERY_FIELDS = [
	'kind',
	'id',
	'name',
	'path',
	'exported',
	'favorite',
	'branch',
	'branchItemIds',
	'fileName',
	'file',
	'dimensions',
	'image',
	'movieClip',
	'font',
	'skeleton',
] as const;
type ResourceQueryFields<T> = Pick<T, Extract<keyof T, (typeof BACKEND_RESOURCE_QUERY_FIELDS)[number]>>;
export type BackendFontResourceProperties = UamFontResourceProperties;
export type BackendFontResourceSnapshot = ResourceQueryFields<UamFontResource>;
export type BackendSkeletonResourceProperties = UamSkeletonResourceProperties;
export type BackendSkeletonResourceSnapshot = ResourceQueryFields<UamSkeletonResource>;
export type BackendOtherAssetResourceSnapshot = ResourceQueryFields<UamGenericAssetResource>;
export type BackendResourceSnapshot =
	| ResourceQueryFields<UamImageResource>
	| ResourceQueryFields<UamMovieClipResource>
	| BackendFontResourceSnapshot
	| BackendSkeletonResourceSnapshot
	| BackendOtherAssetResourceSnapshot
	| ResourceQueryFields<UamComponentResource>;
export type BackendComponentSnapshot = Pick<UamComponentModel, 'size' | 'properties' | 'customData' | 'relations'>;
export type BackendProjectSnapshot = Pick<UamProject, 'projectId' | 'settings'>;
export interface BackendPackageSnapshot {
	id: string;
	name: string;
	settings: UamPackageSettings;
}
export type BackendEntityTarget =
	| { kind: 'project' }
	| { kind: 'package'; selector: UamPackageSelector }
	| { kind: 'resource'; selector: UamResourceSelector }
	| { kind: 'component'; selector: UamComponentSelector }
	| { kind: 'displayNode'; selector: UamDisplayNodeSelector }
	| { kind: 'controller'; selector: UamControllerSelector }
	| { kind: 'transition'; selector: UamTransitionSelector };
export interface QueryEntityInput {
	sessionId: string;
	target: BackendEntityTarget;
}
export interface BackendEntitySnapshot {
	sessionId: string;
	revision: number;
	target: BackendEntityTarget;
	entity:
		| { kind: 'project'; properties: BackendProjectSnapshot }
		| { kind: 'package'; properties: BackendPackageSnapshot }
		| { kind: 'resource'; properties: BackendResourceSnapshot }
		| { kind: 'component'; properties: BackendComponentSnapshot }
		| { kind: 'displayNode'; properties: UamDisplayNode }
		| { kind: 'controller'; properties: UamControllerModel }
		| { kind: 'transition'; properties: UamTransitionModel };
}
export interface EntityQueryError {
	code: 'entity_query_failed';
	message: string;
	sessionId: string;
	reason: 'invalid_query' | 'not_found' | 'ambiguous' | 'response_budget_exceeded' | 'non_json_value';
}
export interface DisplayNodeFilter {
	kind?: UamDisplayNodeKind;
	name?: string;
	nameContains?: string;
	text?: string;
	textContains?: string;
	title?: string;
	titleContains?: string;
	group?: string;
	resourceId?: string;
	url?: string;
	visible?: boolean;
	locked?: boolean;
	touchable?: boolean;
	hasGears?: boolean;
	hasRelations?: boolean;
}
export interface QueryDisplayNodesInput {
	sessionId: string;
	selector: UamComponentSelector;
	filter?: DisplayNodeFilter;
	/** Maximum candidate entries to return (default 50, max 200). */
	limit?: number;
}
export interface BackendDisplayNodeCandidate {
	/** Exact display node ID to pass to queryEntity or mutation selectors. */
	id: string;
	name: string;
	kind: UamDisplayNodeKind;
	/** Zero-based index in the component's displayList. */
	index: number;
	position: { x: number; y: number };
	size: { width: number; height: number };
	visible: boolean;
	locked: boolean;
	touchable: boolean;
	group?: string;
	text?: string;
	title?: string;
	resource?: { packageId?: string; resourceId: string };
	url?: string;
	gearCount: number;
	relationCount: number;
}
export interface QueryEntitiesInput {
	sessionId: string;
	/** Ordered list of 1..50 entity targets to inspect at the same revision. */
	targets: BackendEntityTarget[];
}
export type BackendBatchEntityEntry =
	| { target: BackendEntityTarget; ok: true; entity: BackendEntitySnapshot['entity'] }
	| {
			target: BackendEntityTarget;
			ok: false;
			error: { reason: 'invalid_query' | 'not_found' | 'ambiguous'; message: string };
	  };
export interface BackendBatchEntitySnapshot {
	sessionId: string;
	revision: number;
	results: BackendBatchEntityEntry[];
}
export interface BackendDisplayNodeQueryResult {
	sessionId: string;
	revision: number;
	selector: UamComponentSelector;
	totalMatched: number;
	truncated: boolean;
	nodes: BackendDisplayNodeCandidate[];
}
export interface SearchDisplayNodesInput {
	sessionId: string;
	/** Optional package ID to scope the search; omit to search across all packages. */
	packageId?: string;
	filter?: DisplayNodeFilter;
	/** Maximum candidate entries to return (default 50, max 200). */
	limit?: number;
}
export interface BackendCrossComponentDisplayNodeCandidate extends BackendDisplayNodeCandidate {
	packageId: string;
	componentResourceId: string;
	componentName: string;
}
export interface BackendDisplayNodeSearchResult {
	sessionId: string;
	revision: number;
	packageId?: string;
	totalMatched: number;
	truncated: boolean;
	nodes: BackendCrossComponentDisplayNodeCandidate[];
}
export interface QueryResourceReferencesInput {
	sessionId: string;
	selector: UamResourceSelector;
	/** Optional revision pin; required when `cursor` is provided. Mismatches fail with `stale_read`. */
	expectedRevision?: number;
	/** Opaque continuation cursor returned by a previous page's `nextCursor`. Requires `expectedRevision`. */
	cursor?: string;
	/** Maximum reference locations to return per page (default 500, max 2000). */
	limit?: number;
}
export interface BackendResourceReferencesSnapshot {
	sessionId: string;
	revision: number;
	target: UamResourceSelector;
	totalMatched: number;
	truncated: boolean;
	/** Opaque continuation cursor when more reference locations remain after this page. */
	nextCursor?: string;
	references: UamResourceReferenceLocation[];
	/** Same-package bitmap fonts whose `.fnt` sourceBytes were not hydrated, preventing glyph `img=` inspection. */
	uninspectedBitmapFonts: UamResourceSelector[];
}

/** An exclusive lock owned for the lifetime of one backend session. */
export interface BackendSessionLock {
	/** Persist optional host metadata without changing lock ownership. */
	writeMetadata(content: string): Promise<void>;
	/** Release ownership. Browser implementations must also release when their document terminates. */
	release(): Promise<void>;
}

export interface BackendFileStat {
	isFile(): boolean;
	isDirectory(): boolean;
}

/** A committed staged write. Cleanup problems after commit are reported here instead of failing the save. */
export interface ProjectWriteTransactionResult {
	/** Previous project copies the host could not remove; the committed project is unaffected. */
	retainedBackupPaths?: string[];
}

/** A failed staged write with an explicit outcome for the original project. */
export class ProjectWriteTransactionError extends Error {
	public readonly code = 'project_write_transaction_failed';

	/** Recognizes the same contract across separately bundled Node/root or ESM/require(esm) entries. */
	public static is(error: unknown): error is ProjectWriteTransactionError {
		if (typeof error !== 'object' || error === null) return false;
		const value = error as Partial<ProjectWriteTransactionError>;
		return (
			value.code === 'project_write_transaction_failed' &&
			typeof value.message === 'string' &&
			typeof value.diskMayBePartiallyUpdated === 'boolean' &&
			Array.isArray(value.recoveryPaths) &&
			value.recoveryPaths.every((path) => typeof path === 'string')
		);
	}

	constructor(
		cause: unknown,
		public readonly diskMayBePartiallyUpdated: boolean,
		public readonly recoveryPaths: string[] = [],
	) {
		super(cause instanceof Error ? cause.message : String(cause), { cause });
		this.name = 'ProjectWriteTransactionError';
	}
}

export interface BackendFileSystem {
	stat(filePath: string): Promise<BackendFileStat>;
	readdir(dirPath: string): Promise<string[]>;
	readFile(filePath: string): Promise<string>;
	readFileRaw(filePath: string): Promise<Uint8Array>;
	writeFile(filePath: string, content: string): Promise<void>;
	writeFileRaw(filePath: string, data: Uint8Array): Promise<void>;
	mkdir(dirPath: string, options?: { recursive?: boolean }): Promise<void>;
	resolvePath(filePath: string): Promise<string>;
	/** Compare resolved paths case-sensitively. Omitted means case-insensitive comparison. */
	caseSensitivePaths?: boolean;
	/** Optional host validation before a project is read. Node rejects links in project-owned assets, settings and project files. */
	validateProjectRoot?(projectRoot: string): Promise<void>;
	/** Optional host-specific lock location. Node defaults to a per-user local lock directory. */
	getSessionLockPath?(canonicalProjectPath: string): string;
	/** Stages project writes. On failure, throw ProjectWriteTransactionError to report rollback and recovery paths. */
	runProjectWriteTransaction?(
		projectRoot: string,
		write: (stagedFileSystem: BackendFileSystem) => Promise<void>,
	): Promise<ProjectWriteTransactionResult>;
	acquireSessionLock(lockPath: string): Promise<BackendSessionLock>;
	unlink(filePath: string): Promise<void>;
	rmdir(dirPath: string): Promise<void>;
	join(...paths: string[]): string;
	dirname(filePath: string): string;
	resolve(...paths: string[]): string;
}

export interface BackendHostAdapter {
	lockMetadata?(input: { canonicalPathKey: string; canonicalProjectPath: string; lockFilePath: string }): unknown;
}

export interface BackendArtifactBridgeCapability {
	available: false;
	requiredHost: 'node';
	executionBoundary: 'external-bridge';
	bridgeEntrypoint: '@openfairygui/backend/node';
	reason: string;
}

export interface BackendCapabilityManifest {
	browserSafe: true;
	rootEntrypoint: '@openfairygui/backend';
	nodeEntrypoint: '@openfairygui/backend/node';
	adapters: {
		fileSystem: {
			injected: true;
			requiredFor: readonly ['openSession', 'saveSession', 'materializeSession'];
		};
		projectStorage: {
			injected: true;
			browserSafe: true;
			requiredFor: readonly ['openProjectSession.writeback', 'saveSession', 'materializeSession'];
			adapterFactory: 'createBackendStorageFileSystem';
		};
		host: {
			injected: true;
			requiredFor: readonly ['advisoryLockMetadata'];
		};
	};
	executionBoundaries: {
		projectSession: 'in-process-browser-safe';
		fileBackedSession: 'adapter-backed';
		artifactPublish: BackendArtifactBridgeCapability;
		artifactRestore: BackendArtifactBridgeCapability;
	};
	diagnostics: {
		stableCodes: true;
		errorDiagnosticMirror: true;
		recoveryGuides: 'all-formal-codes';
		automaticRepair: false;
	};
}

export interface BackendCapabilities {
	contractVersion: typeof BACKEND_CONTRACT_VERSION;
	capabilitySchemaVersion: typeof BACKEND_CAPABILITY_SCHEMA_VERSION;
	transactionKernelOwner: '@openfairygui/core';
	appSeamOwner: '@openfairygui/functions';
	runtimeOwner: '@openfairygui/backend';
	methods: typeof BACKEND_METHODS;
	read: {
		capabilitySnapshot: true;
		sessionSnapshot: true;
		projectOutline: true;
		entityQuery: {
			kinds: readonly BackendEntityTarget['kind'][];
			projection: 'properties';
			sourceBytes: false;
			limits: typeof BACKEND_ENTITY_QUERY_LIMITS;
		};
		batchEntityQuery: {
			kinds: readonly BackendEntityTarget['kind'][];
			projection: 'properties';
			sourceBytes: false;
			limits: typeof BACKEND_BATCH_ENTITY_QUERY_LIMITS;
		};
		displayNodeQuery: {
			scope: 'component';
			filterFields: readonly (keyof DisplayNodeFilter)[];
			projection: 'summary';
			sourceBytes: false;
			limits: typeof BACKEND_DISPLAY_NODE_QUERY_LIMITS;
		};
		displayNodeSearch: {
			scope: 'project';
			filterFields: readonly (keyof DisplayNodeFilter)[];
			projection: 'summary';
			sourceBytes: false;
			limits: typeof BACKEND_DISPLAY_NODE_QUERY_LIMITS;
		};
		resourceReferences: {
			scope: 'project';
			sourceBytes: false;
			pagination: {
				cursor: true;
				expectedRevisionRequiredForCursor: true;
			};
			limits: typeof BACKEND_RESOURCE_REFERENCE_QUERY_LIMITS;
		};
		sessionState: {
			sourceBytes: false;
			packageFilter: true;
			limits: BackendSessionModelReadLimits;
		};
		resourceBytes: {
			expectedRevisionRequired: true;
			hydration: false;
			maxBytes: number;
		};
		projectValidation: true;
	};
	authoring: {
		preflightTransaction: {
			mode: 'execute-and-discard';
			reservesRevision: false;
			impact: 'model-diff';
			limits: typeof BACKEND_TRANSACTION_PREVIEW_LIMITS;
		};
		applyTransaction: true;
		saveSession: true;
		resourceKinds: readonly string[];
		nodeKinds: readonly string[];
		gearKinds: readonly string[];
		transactionScope: {
			resourceKinds: readonly string[];
			nodeKinds: readonly string[];
			gearKinds: readonly string[];
		};
		/** Host-registered data-only custom component extensions exposed to clients. */
		componentExtensions: readonly UamComponentExtensionDefinition[];
		unsupported: readonly ['artifact.publish', 'artifact.restore'];
	};
	artifact: {
		publish: false;
		restore: false;
		status: 'bridge-required';
		publishBridge: BackendArtifactBridgeCapability;
		restoreBridge: BackendArtifactBridgeCapability;
	};
	manifest: BackendCapabilityManifest;
	compatibilityPolicy: typeof BACKEND_COMPATIBILITY_POLICY;
	runtime: {
		sessionRuntime: true;
		/** Open and opening sessions allowed at once; further opens fail with session_limit_exceeded. */
		maxSessions: number;
		/** Clean idle sessions are closed after this interval; zero disables expiry. Dirty sessions are retained. */
		idleSessionTimeoutMs: number;
		advisoryLocking: true;
		coordinatedSave: true;
		atomicSave: boolean;
		staleRevisionProtection: true;
		pathPolicy: {
			canonicalization: 'realpath+normalized' | 'realpath+normalized-casefold';
			sessionIdentity: 'project-root';
			saveTarget: 'opened-project-only';
			outputTargets: 'deferred';
			workspaceBoundary: 'project-root-only';
		};
	};
}

export type UamFidelityFailureReason = 'incomplete_read' | 'materialize_failed' | 'round_trip_mismatch';

export interface UamFidelityDiffEntry {
	/** Project-relative path of the differing file or directory. */
	path: string;
	kind: 'file' | 'directory';
	change: 'missing' | 'extra' | 'modified' | 'type_mismatch';
	/** First differing 1-based line number for text files. */
	line?: number;
	/** Bounded excerpt of the source writer line at `line`. */
	sourceExcerpt?: string;
	/** Bounded excerpt of the materialized writer line at `line`. */
	materializedExcerpt?: string;
}

export interface UamFidelityReport {
	reason: UamFidelityFailureReason;
	/** Bounded message when read failed completeness or materialization threw. */
	errorMessage?: string;
	/** Total number of differing files and directories detected before truncation. */
	totalDiffCount: number;
	/** Bounded list of detected differences, sorted deterministically by path and kind. */
	diffs: UamFidelityDiffEntry[];
	/** True when `diffs` was capped to stay within response bounds. */
	truncated: boolean;
}

export interface BackendSessionSnapshot {
	sessionId: string;
	canonicalProjectPath: string;
	revision: number;
	lastSavedRevision: number;
	dirty: boolean;
	uamFidelity: 'full' | 'unsupported';
	/** Present when `uamFidelity` is `unsupported` and a bounded failure report was captured. */
	uamFidelityReport?: UamFidelityReport;
	lockHeld: boolean;
}

export interface BackendProjectOutline {
	sessionId: string;
	revision: number;
	projectId: string;
	projectType: number;
	version: string;
	branches: string[];
	packages: BackendProjectOutlinePackage[];
}

export interface BackendProjectOutlinePackage {
	id: string;
	name: string;
	branchNames: string[];
	folders: Array<{ branch: string; path: string }>;
	resources: BackendProjectOutlineResource[];
}

export interface BackendProjectOutlineResource {
	id: string;
	name: string;
	path: string;
	kind: UamResource['kind'];
	branch: string;
	component?: {
		displayList: Array<{ id: string; name: string; kind: UamDisplayNodeKind }>;
		controllers: Array<{ name: string; pages: Array<{ id: string; name: string }> }>;
		transitions: Array<{ name: string }>;
	};
}

export interface SaveSessionSnapshot extends BackendSessionSnapshot {
	/** Adapter storage paths written during this save call. Empty on no-op saves. */
	writtenPaths: string[];
	/** Adapter storage file paths removed via unlink during this save call (excludes removed directories). Empty on no-op saves. */
	deletedPaths: string[];
}

export interface MaterializeSessionSnapshot extends BackendSessionSnapshot {
	mode: 'fullProject';
	reason?: string;
	materializeRevision: number;
	saveRevision: number;
	writtenPaths: string[];
	/** Adapter storage file paths removed via unlink during this materialize call (excludes removed directories). */
	deletedPaths?: string[];
	skippedPaths: string[];
	diagnostics: BackendDiagnostic[];
}

export interface BackendSuccess<T> {
	ok: true;
	meta: BackendResponseMeta;
	data: T;
}

export interface BackendFailure<E extends BackendError = BackendError> {
	ok: false;
	meta: BackendResponseMeta;
	error: E;
	session?: BackendSessionSnapshot;
}

export type BackendResult<T, E extends BackendError = BackendError> = BackendSuccess<T> | BackendFailure<E>;

export interface SessionNotFoundError {
	code: 'session_not_found';
	message: string;
	sessionId: string;
}

export interface SessionCloseFailedError {
	code: 'session_close_failed';
	message: string;
	sessionId: string;
	lockFilePath: string;
}

export interface SessionStaleWriteError {
	code: 'stale_write';
	message: string;
	sessionId: string;
	canonicalPathKey: string;
	expectedRevision: number;
	actualRevision: number;
}

export interface InProcessLockConflictError {
	code: 'lock_conflict';
	kind: 'in_process_session_exists';
	message: string;
	canonicalPathKey: string;
	holderSessionId: string;
	lockFilePath?: string;
}

export interface AdvisoryLockConflictError {
	code: 'lock_conflict';
	kind: 'advisory_lock_conflict';
	message: string;
	canonicalPathKey: string;
	holderSessionId?: string;
	lockFilePath: string;
}

export interface SessionLimitExceededError {
	code: 'session_limit_exceeded';
	message: string;
	maxSessions: number;
}

export interface SessionIdConflictError {
	code: 'session_id_conflict';
	message: string;
	sessionId: string;
}

export interface SavePartialFailureError {
	code: 'save_partial_failure';
	message: string;
	sessionId: string;
	canonicalPathKey: string;
	attemptedRevision: number;
	lastSavedRevision: number;
	committedPaths: string[];
	failedPaths: string[];
	diskMayBePartiallyUpdated: boolean;
	recoveryPaths?: string[];
}

export interface UamFidelityUnsupportedError {
	code: 'uam_fidelity_unsupported';
	message: string;
	sessionId: string;
	canonicalPathKey: string;
	/** Bounded structured summary of why UAM fidelity is unsupported. */
	fidelityReport?: UamFidelityReport;
}

export interface MaterializeValidationFailedError {
	code: 'materialize_validation_failed';
	message: string;
	sessionId: string;
	canonicalPathKey: string;
	issueCount: number;
	diagnostics: BackendDiagnostic[];
}

export interface MaterializeWriteFailedError {
	code: 'write_failed';
	message: string;
	sessionId: string;
	canonicalPathKey: string;
	attemptedRevision: number;
	lastSavedRevision: number;
	writtenPaths: string[];
	failedPaths: string[];
	skippedPaths: string[];
	diagnostics: BackendDiagnostic[];
	diskMayBePartiallyUpdated: boolean;
	recoveryPaths?: string[];
}

export interface BackendCapabilityUnavailableError {
	code: 'capability_unavailable';
	message: string;
	capability: 'fileSystem' | 'artifact.publish' | 'artifact.restore';
	requiredAdapter?: 'BackendFileSystem';
	requiredHost?: 'node';
	bridgeBoundary?: 'external-bridge';
}

export type BackendError =
	| SessionNotFoundError
	| SessionCloseFailedError
	| TransactionPreviewError
	| EntityQueryError
	| SessionReadError
	| SessionStaleReadError
	| SessionIdConflictError
	| SessionLimitExceededError
	| SessionStaleWriteError
	| InProcessLockConflictError
	| AdvisoryLockConflictError
	| SavePartialFailureError
	| UamFidelityUnsupportedError
	| MaterializeValidationFailedError
	| MaterializeWriteFailedError
	| PathPolicyViolationError
	| BackendCapabilityUnavailableError
	| ProjectRootNotAllowedError
	| ProjectOpenFailedError
	| ApplyUamTransactionAppError;

export interface ProjectRootNotAllowedError {
	code: 'project_root_not_allowed';
	message: string;
	projectPath: string;
}

export type ProjectOpenFailureReason =
	| 'project_not_found'
	| 'not_a_project_file'
	| 'no_project_file'
	| 'multiple_project_files'
	| 'symbolic_link_unsupported'
	| 'access_denied'
	| 'project_read_failed'
	| 'unknown';

export interface ProjectOpenFailedError {
	code: 'project_open_failed';
	/** Why the project could not be opened; `unknown` keeps unexpected exception details out of the result. */
	reason: ProjectOpenFailureReason;
	message: string;
	projectPath: string;
}

export interface ApplySessionTransactionInput {
	sessionId: string;
	expectedRevision: number;
	operations: UamTransactionOperation[];
	/**
	 * Controls how no-op / unchanged operations are handled (`'error'` by default).
	 * Under `'ignore'`, an all-noop batch succeeds without incrementing `revision` or marking a clean session `dirty`.
	 */
	noopPolicy?: UamTransactionNoopPolicy;
}

export interface BackendTransactionPreview {
	sessionId: string;
	baseRevision: number;
	/** Revision after applying this batch at baseRevision, including an empty batch. Not reserved. */
	projectedRevision: number;
	mode: 'execute-and-discard';
	/** Complete, bounded comparison of current and projected UAM, not unsaved changes since last save. */
	impact: {
		entities: BackendTransactionEntityChange[];
		/** Project-relative paths from the actual ProjectWriter, including empty directories. Not a disk write plan. */
		files: Array<{ path: string; kind: 'file' | 'directory'; change: 'added' | 'removed' | 'updated' }>;
	};
	persistence: {
		requiredAfterApply: boolean;
		nextAction: 'saveSession' | 'materializeSession' | 'host-action';
		fileSystemAvailable: boolean;
		uamFidelity: BackendSessionSnapshot['uamFidelity'];
		/** Preflight never verifies filesystem permissions, materialize destinations or actual disk state. */
		writeVerified: false;
	};
}

export interface BackendTransactionEntityChange {
	target: BackendEntityTarget;
	change: 'added' | 'removed' | 'updated';
	/** Changed top-level property names; child collections contain identities and preserve their order. */
	fields: string[];
}

export interface TransactionPreviewError {
	code: 'transaction_preview_failed';
	message: string;
	sessionId: string;
	reason: 'response_budget_exceeded' | 'projection_failed';
}

export interface GetProjectOutlineInput {
	sessionId: string;
}

export interface ValidateSessionInput {
	sessionId: string;
}

export interface OpenProjectSessionInput {
	/** Authoritative UAM project. Use BackendRuntime.openSession() when importing an existing project from storage. */
	project: UamProject;
	sessionId?: string;
	/** Session identity only; without explicit storage or a per-call filesystem this grants no filesystem access. */
	canonicalProjectPath?: string;
	/** Host-defined session identity; not a filesystem authorization or an allowed-root override. */
	canonicalPathKey?: string;
	/** Optional writeback target for the authoritative UAM project; this is not an import source. */
	storage?: BackendProjectSessionStorage;
}

export interface BackendProjectSessionStorage {
	fileSystem: BackendFileSystem;
	fairyPath: string;
	canonicalProjectPath?: string;
	canonicalPathKey?: string;
}

export interface SaveSessionInput {
	sessionId: string;
	expectedRevision?: number;
	targetPath?: string;
	fileSystem?: BackendFileSystem;
	force?: boolean;
	mode?: 'materializeCleanSession';
}

export interface MaterializeSessionInput {
	sessionId: string;
	expectedRevision?: number;
	storage?: BackendProjectSessionStorage;
	targetPath?: string;
	fileSystem?: BackendFileSystem;
	mode?: 'fullProject';
	reason?: string;
}

export type BackendSessionEventKind =
	| 'opened'
	| 'transactionApplied'
	| 'saved'
	| 'componentsSaved'
	| 'materialized'
	| 'reverted'
	| 'componentReverted'
	| 'checkpointRestored'
	| 'closed'
	| 'idleExpired';

export interface BackendSessionEvent {
	kind: BackendSessionEventKind;
	sessionId: string;
	canonicalProjectPath: string;
	revision: number;
	lastSavedRevision: number;
	dirty: boolean;
	lockHeld: boolean;
	/** Present when `kind` is `'checkpointRestored'`. */
	checkpointId?: string;
	/** Present when `kind` is `'componentReverted'`. */
	componentSelector?: UamComponentSelector;
	/** Present when `kind` is `'componentsSaved'`. */
	componentSelectors?: UamComponentSelector[];
}

export interface RevertBackendSessionInput {
	sessionId: string;
	expectedRevision?: number;
}

export interface RevertBackendSessionComponentInput {
	sessionId: string;
	expectedRevision?: number;
	selector: UamComponentSelector;
	/** Allow removing a component added after the last save when unreferenced (default: false, fail-closed). */
	allowRemoveAdded?: boolean;
}

export type RevertComponentFailureReason =
	| 'invalid_selector'
	| 'package_not_found'
	| 'package_renamed'
	| 'component_not_found'
	| 'component_not_in_baseline'
	| 'component_moved'
	| 'component_referenced'
	| 'branch_mismatch'
	| 'path_conflict'
	| 'integrity_failed';

export interface RevertComponentFailedError {
	code: 'component_revert_failed';
	reason: RevertComponentFailureReason;
	message: string;
	sessionId: string;
	selector: UamComponentSelector;
	diagnostics?: BackendDiagnostic[];
}

export const BACKEND_SCOPED_SAVE_MAX_SELECTORS = 256;

export interface SaveBackendSessionComponentsInput {
	sessionId: string;
	expectedRevision?: number;
	selectors: readonly UamComponentSelector[];
	targetPath?: string;
	fileSystem?: BackendFileSystem;
}

export interface SaveBackendSessionComponentsSnapshot extends BackendSessionSnapshot {
	savedSelectors: UamComponentSelector[];
	writtenPaths: string[];
}

export type ScopedSaveFailureReason =
	| 'invalid_selectors'
	| 'no_baseline_on_storage'
	| 'storage_out_of_sync'
	| 'package_not_found'
	| 'package_manifest_changed'
	| 'component_not_found'
	| 'component_not_in_baseline'
	| 'component_manifest_changed'
	| 'unsaved_dependency'
	| 'integrity_failed'
	| 'write_error';

export interface ScopedSaveFailedError {
	code: 'scoped_save_failed';
	reason: ScopedSaveFailureReason;
	message: string;
	sessionId: string;
	selectors: UamComponentSelector[];
	diagnostics?: BackendDiagnostic[];
	committedPaths?: string[];
	failedPaths?: string[];
	diskMayBePartiallyUpdated?: boolean;
}

export interface CreateBackendSessionCheckpointInput {
	sessionId: string;
	expectedRevision?: number;
	label?: string;
}

export interface ListBackendSessionCheckpointsInput {
	sessionId: string;
}

export interface RestoreBackendSessionCheckpointInput {
	sessionId: string;
	checkpointId: string;
	expectedRevision?: number;
}

export interface DiscardBackendSessionCheckpointInput {
	sessionId: string;
	checkpointId: string;
}

export interface BackendSessionCheckpointSnapshot {
	checkpointId: string;
	sessionId: string;
	revision: number;
	dirty: boolean;
	createdAt: string;
	label?: string;
}

export interface CheckpointNotFoundError {
	code: 'checkpoint_not_found';
	message: string;
	sessionId: string;
	checkpointId: string;
}

export interface CheckpointDisabledError {
	code: 'checkpoints_disabled';
	message: string;
	sessionId: string;
}

export interface GetBackendSessionDirtySummaryInput {
	sessionId: string;
}

export interface BackendSessionDirtyPackageChange {
	packageId: string;
	packageName: string;
	change: 'added' | 'removed' | 'updated';
}

export interface BackendSessionDirtyResourceChange {
	packageId: string;
	resourceId: string;
	resourceName: string;
	kind: UamResource['kind'];
	change: 'added' | 'removed' | 'updated';
}

export interface BackendSessionDirtySummary {
	sessionId: string;
	revision: number;
	lastSavedRevision: number;
	dirty: boolean;
	projectSettingsChanged: boolean;
	branchesChanged: boolean;
	changedPackages: BackendSessionDirtyPackageChange[];
	changedResources: BackendSessionDirtyResourceChange[];
}

export interface ListBackendResourceDigestsInput {
	sessionId: string;
	expectedRevision?: number;
	packageId?: string;
	/** Whether to compute cached SHA-256 hex digests in addition to byteLength. Default: true. */
	includeSha256?: boolean;
}

export interface BackendResourceDigestEntry {
	packageId: string;
	resourceId: string;
	name: string;
	kind: Exclude<UamResource['kind'], 'component'>;
	fileName?: string;
	byteLength: number | null;
	sha256?: string | null;
}

export interface BackendResourceDigestsSnapshot {
	sessionId: string;
	revision: number;
	resources: BackendResourceDigestEntry[];
}

export interface ReadResourceBytesBatchInput {
	sessionId: string;
	expectedRevision: number;
	selectors: readonly UamResourceSelector[];
	/** Optional shared total byte budget for this batch. */
	maxTotalBytes?: number;
}

export interface BackendResourceBytesBatchItem {
	selector: UamResourceSelector;
	byteLength: number;
	sourceBytes: Uint8Array;
}

export interface BackendResourceBytesBatchSnapshot {
	sessionId: string;
	revision: number;
	totalBytes: number;
	items: BackendResourceBytesBatchItem[];
}

export interface BackendMethodCallEvent {
	method: BackendMethodName;
	phase: 'before' | 'after';
	sessionId?: string;
	revision?: number;
	ok?: boolean;
	errorCode?: string;
	durationMs?: number;
}

export interface BackendRuntimeOptions {
	fileSystem?: BackendFileSystem;
	host?: BackendHostAdapter;
	/** Canonical filesystem roots available to file-backed sessions. Omit for unrestricted library use; an empty list allows no roots. */
	allowedProjectRoots?: readonly string[];
	/** Maximum open sessions, each holding its project in memory. Defaults to 32. */
	maxSessions?: number;
	/** Close clean idle sessions after this interval. Defaults to 30 minutes; zero disables expiry. */
	idleSessionTimeoutMs?: number;
	/** Host-supplied data-only custom component extension registrations. */
	componentExtensions?: UamComponentExtensionRegistryInput;
	/** Override per-runtime budgets for `readSessionState` and `readResourceBytes`. Defaults to `BACKEND_SESSION_READ_LIMITS`. */
	sessionReadLimits?: BackendSessionReadLimitsOptions;
	/**
	 * Optional in-process lifecycle observer fired after session state transitions commit.
	 * Listener exceptions are isolated so host callbacks never disrupt locking or commits.
	 */
	onSessionEvent?: (event: BackendSessionEvent) => void;
	/**
	 * Optional in-process observer notified before and after every formal `BackendRuntime` method call,
	 * eliminating the need to wrap `BackendRuntime` in a `Proxy`. Listener exceptions are isolated.
	 */
	onMethodCall?: (event: BackendMethodCallEvent) => void;
	/**
	 * Maximum in-memory checkpoints retained per session (oldest evicted on overflow).
	 * Defaults to `16`; set to `0` to disable in-session checkpoints.
	 */
	maxSessionCheckpoints?: number;
}
