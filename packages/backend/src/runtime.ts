import {
	compileComponentPreview,
	type CompileComponentPreviewOptions,
	type CompileComponentPreviewResult,
} from '@openfairygui/functions';
import type { ApplyUamTransactionAppError } from '@openfairygui/functions/uam';
import type { ProjectValidationReport } from '@openfairygui/core';
import { resolveComponentExtensionRegistry } from '@openfairygui/core/uam';
import { classifyProjectOpenFailure, type PathPolicyViolationError } from './path-policy.js';
import { AuthoringService } from './services/authoring-service.js';
import { PersistenceService } from './services/persistence-service.js';
import { type BackendContext, createMeta, failure, readView, success } from './services/context.js';
import { SessionRegistry } from './services/session-registry.js';
import { SessionOperationQueue } from './services/session-operation-queue.js';
import { ReadService } from './services/read-service.js';
import {
	RuntimeService,
	type CapturedSessionPublishSnapshot,
	type SessionDirtyError,
} from './services/runtime-service.js';
import { createCapabilities, DEFAULT_MAX_SESSIONS, type ResolvedSessionReadLimits } from './runtime/capabilities.js';
import { BACKEND_SESSION_READ_LIMITS } from './runtime/contracts.js';
import type { BackendResponseMeta } from './contracts.js';
import type {
	AdvisoryLockConflictError,
	ApplySessionTransactionInput,
	BackendCapabilities,
	BackendCapabilityUnavailableError,
	BackendFailure,
	BackendFileSystem,
	BackendMethodCallEvent,
	BackendMethodName,
	BackendProjectOutline,
	BackendResourceBytesBatchSnapshot,
	BackendResourceDigestsSnapshot,
	BackendResult,
	BackendRuntimeOptions,
	BackendSessionCheckpointSnapshot,
	BackendSessionDirtySummary,
	BackendSessionReadLimitsOptions,
	BackendSessionSnapshot,
	BackendSuccess,
	BackendTransactionPreview,
	CreateBackendSessionCheckpointInput,
	DiscardBackendSessionCheckpointInput,
	GetBackendSessionDirtySummaryInput,
	GetProjectOutlineInput,
	ListBackendResourceDigestsInput,
	ListBackendSessionCheckpointsInput,
	QueryDisplayNodesInput,
	BackendDisplayNodeQueryResult,
	SearchDisplayNodesInput,
	BackendDisplayNodeSearchResult,
	QueryResourceReferencesInput,
	BackendResourceReferencesSnapshot,
	QueryEntityInput,
	BackendEntitySnapshot,
	QueryEntitiesInput,
	BackendBatchEntitySnapshot,
	EntityQueryError,
	ReadResourceBytesBatchInput,
	ReadSessionStateInput,
	ReadResourceBytesInput,
	BackendSessionStateSnapshot,
	BackendResourceBytesSnapshot,
	RestoreBackendSessionCheckpointInput,
	RevertBackendSessionComponentInput,
	RevertBackendSessionInput,
	SaveBackendSessionComponentsInput,
	SessionReadError,
	SessionStaleReadError,
	ValidateSessionInput,
	InProcessLockConflictError,
	MaterializeSessionInput,
	MaterializeSessionSnapshot,
	MaterializeValidationFailedError,
	MaterializeWriteFailedError,
	OpenProjectSessionInput,
	ProjectOpenFailedError,
	ProjectRootNotAllowedError,
	SavePartialFailureError,
	SaveSessionInput,
	SaveSessionSnapshot,
	SessionIdConflictError,
	SessionLimitExceededError,
	SessionNotFoundError,
	SessionCloseFailedError,
	SessionStaleWriteError,
	TransactionPreviewError,
	UamFidelityUnsupportedError,
} from './runtime/contracts.js';

export * from './runtime/contracts.js';
export type { SessionDirtyError };

const DEFAULT_MAX_SESSION_CHECKPOINTS = 16;
const MAX_CONFIGURABLE_SESSION_CHECKPOINTS = 256;

interface BackendRuntimeHostControl {
	dispose(): Promise<void>;
	listSessions(): BackendSessionSnapshot[];
	revertSession: RuntimeService['revertSession'];
	revertComponent: RuntimeService['revertComponent'];
	saveComponents: PersistenceService['saveComponents'];
	createCheckpoint: RuntimeService['createCheckpoint'];
	listCheckpoints: RuntimeService['listCheckpoints'];
	restoreCheckpoint: RuntimeService['restoreCheckpoint'];
	discardCheckpoint: RuntimeService['discardCheckpoint'];
	captureSessionForPublish: RuntimeService['captureSessionForPublish'];
	getSessionDirtySummary: RuntimeService['getSessionDirtySummary'];
	listResourceDigests: RuntimeService['listResourceDigests'];
	readResourceBytesBatch: RuntimeService['readResourceBytesBatch'];
	inspectResourceLocation: RuntimeService['inspectResourceLocation'];
}

export interface CompileBackendSessionPreviewInput extends Omit<CompileComponentPreviewOptions, 'readSourceBytes'> {
	sessionId: string;
	/** Optional expected edit revision; when omitted uses the session's current revision. */
	expectedRevision?: number;
	/** Allow compiling unsaved in-memory edits (default: `true` for interactive preview). */
	allowDirty?: boolean;
}

export interface CompiledBackendSessionPreview extends CompileComponentPreviewResult {
	sessionId: string;
	revision: number;
	dirty: boolean;
}

export interface PreviewCompileFailedError {
	code: 'preview_compile_failed';
	message: string;
	sessionId: string;
	revision: number;
}

export type CompileBackendSessionPreviewResult =
	| BackendSuccess<CompiledBackendSessionPreview>
	| BackendFailure<
			| SessionNotFoundError
			| SessionStaleWriteError
			| UamFidelityUnsupportedError
			| MaterializeValidationFailedError
	  >
	| {
			ok: false;
			meta: BackendResponseMeta;
			error: SessionDirtyError | PreviewCompileFailedError;
			session?: BackendSessionSnapshot;
	  };

/**
 * Cohesive browser-safe host control surface bound to a `BackendRuntime` instance.
 * Keeps `keyof BackendRuntime` 1:1 with formal Backend/MCP methods while giving hosts a single handle.
 */
export interface BackendHostController {
	dispose(): Promise<void>;
	listSessions(): BackendSessionSnapshot[];
	revertSession: RuntimeService['revertSession'];
	revertComponent: RuntimeService['revertComponent'];
	saveComponents: PersistenceService['saveComponents'];
	createCheckpoint: RuntimeService['createCheckpoint'];
	listCheckpoints: RuntimeService['listCheckpoints'];
	restoreCheckpoint: RuntimeService['restoreCheckpoint'];
	discardCheckpoint: RuntimeService['discardCheckpoint'];
	getSessionDirtySummary: RuntimeService['getSessionDirtySummary'];
	listResourceDigests: RuntimeService['listResourceDigests'];
	readResourceBytesBatch: RuntimeService['readResourceBytesBatch'];
	compileComponentPreview(input: CompileBackendSessionPreviewInput): Promise<CompileBackendSessionPreviewResult>;
}

const runtimeHostControls = new WeakMap<BackendRuntime, BackendRuntimeHostControl>();

function requireRuntimeHostControl(runtime: BackendRuntime): BackendRuntimeHostControl {
	const control = runtimeHostControls.get(runtime);
	if (!control) throw new TypeError('Expected an active BackendRuntime instance.');
	return control;
}

/** Create a unified browser-safe host controller bound to one `BackendRuntime` instance. */
export function createBackendHostController(runtime: BackendRuntime): BackendHostController {
	const control = requireRuntimeHostControl(runtime);
	return {
		dispose: () => control.dispose(),
		listSessions: () => control.listSessions(),
		revertSession: (input) => control.revertSession(input),
		revertComponent: (input) => control.revertComponent(input),
		saveComponents: (input) => control.saveComponents(input),
		createCheckpoint: (input) => control.createCheckpoint(input),
		listCheckpoints: (input) => control.listCheckpoints(input),
		restoreCheckpoint: (input) => control.restoreCheckpoint(input),
		discardCheckpoint: (input) => control.discardCheckpoint(input),
		getSessionDirtySummary: (input) => control.getSessionDirtySummary(input),
		listResourceDigests: (input) => control.listResourceDigests(input),
		readResourceBytesBatch: (input) => control.readResourceBytesBatch(input),
		compileComponentPreview: (input) => compileBackendSessionComponentPreview(runtime, input),
	};
}

/**
 * Compile a single component and its transitive dependency closure from a live Backend session directly
 * into in-memory `.fui` bytes and raw asset buffers (browser-safe, zero Sharp, zero disk I/O).
 */
export async function compileBackendSessionComponentPreview(
	runtime: BackendRuntime,
	input: CompileBackendSessionPreviewInput,
): Promise<CompileBackendSessionPreviewResult> {
	const startedAt = Date.now();
	const current = runtime.getSession({ sessionId: input.sessionId });
	if (!current.ok) return current;
	const expectedRevision = input.expectedRevision ?? current.data.revision;
	const captured = await captureBackendSessionForPublish(runtime, {
		sessionId: input.sessionId,
		expectedRevision,
		allowDirty: input.allowDirty ?? true,
	});
	if (!captured.ok) return captured as CompileBackendSessionPreviewResult;

	try {
		const {
			sessionId: _sessionId,
			expectedRevision: _expectedRevision,
			allowDirty: _allowDirty,
			...previewOptions
		} = input;
		const compiled = await compileComponentPreview(captured.data.project, previewOptions);
		return success(
			'runtime',
			startedAt,
			{
				...compiled,
				sessionId: captured.data.sessionId,
				revision: captured.data.revision,
				dirty: captured.data.dirty,
			},
			{
				sessionId: captured.data.sessionId,
				revision: captured.data.revision,
			},
		);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			ok: false,
			meta: createMeta('runtime', startedAt, {
				sessionId: captured.data.sessionId,
				revision: captured.data.revision,
			}),
			error: {
				code: 'preview_compile_failed',
				message,
				sessionId: captured.data.sessionId,
				revision: captured.data.revision,
			},
		};
	}
}

/** Return modified packages and resources since the session's last open/save/revert baseline. */
export function getBackendSessionDirtySummary(
	runtime: BackendRuntime,
	input: GetBackendSessionDirtySummaryInput,
): BackendResult<BackendSessionDirtySummary, SessionNotFoundError> {
	return requireRuntimeHostControl(runtime).getSessionDirtySummary(input);
}

/** Return byte lengths and lazily cached browser-safe SHA-256 digests for binary resources in a session. */
export function listBackendResourceDigests(
	runtime: BackendRuntime,
	input: ListBackendResourceDigestsInput,
): Promise<
	BackendResult<BackendResourceDigestsSnapshot, SessionNotFoundError | SessionReadError | SessionStaleReadError>
> {
	return requireRuntimeHostControl(runtime).listResourceDigests(input);
}

/** Atomically read multiple binary resource payloads pinned to one `expectedRevision` under a shared byte budget. */
export function readBackendResourceBytesBatch(
	runtime: BackendRuntime,
	input: ReadResourceBytesBatchInput,
): BackendResult<BackendResourceBytesBatchSnapshot, SessionNotFoundError | SessionReadError | SessionStaleReadError> {
	return requireRuntimeHostControl(runtime).readResourceBytesBatch(input);
}

/** @internal Used by `@openfairygui/backend/node` to resolve canonical on-disk paths for a session resource. */
export function inspectBackendResourceLocation(
	runtime: BackendRuntime,
	input: { sessionId: string; packageId: string; resourceId?: string },
): ReturnType<RuntimeService['inspectResourceLocation']> {
	return requireRuntimeHostControl(runtime).inspectResourceLocation(input);
}

/**
 * Close all open sessions owned by a runtime and release their session locks and timers.
 * Kept as a standalone helper so `keyof BackendRuntime` stays 1:1 with the formal Backend/MCP methods.
 */
export async function disposeBackendRuntime(runtime: BackendRuntime): Promise<void> {
	const control = runtimeHostControls.get(runtime);
	if (control) await control.dispose();
}

/**
 * Return detached snapshots of all currently open sessions without resetting idle expiry timers.
 * Kept as a standalone host helper so `keyof BackendRuntime` stays 1:1 with the formal Backend/MCP methods.
 */
export function listBackendSessions(runtime: BackendRuntime): BackendSessionSnapshot[] {
	return requireRuntimeHostControl(runtime).listSessions();
}

/**
 * Reload a file-backed session from disk in place while preserving `sessionId` and the held advisory lock.
 * Advances `revision` monotonically so stale clients still receive `stale_write` / `stale_read`.
 */
export function revertBackendSession(
	runtime: BackendRuntime,
	input: RevertBackendSessionInput,
): ReturnType<RuntimeService['revertSession']> {
	return requireRuntimeHostControl(runtime).revertSession(input);
}

/**
 * Restore a single component back to the session's clean baseline without discarding unsaved edits
 * in other components/packages. Fails closed on broken references, cross-package moves, or conflicts.
 */
export function revertBackendSessionComponent(
	runtime: BackendRuntime,
	input: RevertBackendSessionComponentInput,
): ReturnType<RuntimeService['revertComponent']> {
	return requireRuntimeHostControl(runtime).revertComponent(input);
}

/**
 * Persist only the selected component XML files when their edits are self-contained against the
 * synchronized storage baseline, preserving unrelated dirty components in memory untouched on disk.
 */
export function saveBackendSessionComponents(
	runtime: BackendRuntime,
	input: SaveBackendSessionComponentsInput,
): ReturnType<PersistenceService['saveComponents']> {
	return requireRuntimeHostControl(runtime).saveComponents(input);
}

/** Capture a bounded in-memory session checkpoint (sharing immutable asset `sourceBytes` references). */
export function createBackendSessionCheckpoint(
	runtime: BackendRuntime,
	input: CreateBackendSessionCheckpointInput,
): ReturnType<RuntimeService['createCheckpoint']> {
	return requireRuntimeHostControl(runtime).createCheckpoint(input);
}

/** List active in-memory checkpoints retained for one open session without resetting idle expiry timers. */
export function listBackendSessionCheckpoints(
	runtime: BackendRuntime,
	input: ListBackendSessionCheckpointsInput,
): BackendResult<BackendSessionCheckpointSnapshot[], SessionNotFoundError> {
	return requireRuntimeHostControl(runtime).listCheckpoints(input);
}

/** Restore a session to a prior in-memory checkpoint in place, preserving `sessionId` and advancing `revision`. */
export function restoreBackendSessionCheckpoint(
	runtime: BackendRuntime,
	input: RestoreBackendSessionCheckpointInput,
): ReturnType<RuntimeService['restoreCheckpoint']> {
	return requireRuntimeHostControl(runtime).restoreCheckpoint(input);
}

/** Discard a retained in-memory checkpoint from a session. */
export function discardBackendSessionCheckpoint(
	runtime: BackendRuntime,
	input: DiscardBackendSessionCheckpointInput,
): ReturnType<RuntimeService['discardCheckpoint']> {
	return requireRuntimeHostControl(runtime).discardCheckpoint(input);
}

/** @internal Used by `@openfairygui/backend/node` to atomically capture a revision-pinned Document and memory overlay. */
export function captureBackendSessionForPublish(
	runtime: BackendRuntime,
	input: { sessionId: string; expectedRevision: number; allowDirty?: boolean },
): ReturnType<RuntimeService['captureSessionForPublish']> {
	return requireRuntimeHostControl(runtime).captureSessionForPublish(input);
}

export type { CapturedSessionPublishSnapshot };

const MAX_CONFIGURABLE_SESSION_READ_BYTES = 512 * 1024 * 1024;
const MIN_CONFIGURABLE_MODEL_MAX_BYTES = 1024;
const MIN_CONFIGURABLE_MODEL_MAX_DEPTH = 8;
const MAX_CONFIGURABLE_MODEL_MAX_DEPTH = 512;
const MIN_CONFIGURABLE_MODEL_MAX_NODES = 100;
const MAX_CONFIGURABLE_MODEL_MAX_NODES = 50_000_000;

function resolveIntegerLimit(
	name: string,
	value: number | undefined,
	defaultValue: number,
	min: number,
	max: number,
): number {
	if (value === undefined) return defaultValue;
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
		throw new RangeError(`${name} must be an integer between ${min} and ${max}.`);
	}
	return value;
}

function resolveSessionReadLimits(options?: BackendSessionReadLimitsOptions): ResolvedSessionReadLimits {
	if (options === undefined) {
		return {
			model: { ...BACKEND_SESSION_READ_LIMITS.model },
			resourceBytes: BACKEND_SESSION_READ_LIMITS.resourceBytes,
		};
	}
	if (typeof options !== 'object' || options === null || Array.isArray(options)) {
		throw new RangeError('sessionReadLimits must be an object when provided.');
	}
	return {
		model: {
			maxBytes: resolveIntegerLimit(
				'sessionReadLimits.modelMaxBytes',
				options.modelMaxBytes,
				BACKEND_SESSION_READ_LIMITS.model.maxBytes,
				MIN_CONFIGURABLE_MODEL_MAX_BYTES,
				MAX_CONFIGURABLE_SESSION_READ_BYTES,
			),
			maxDepth: resolveIntegerLimit(
				'sessionReadLimits.modelMaxDepth',
				options.modelMaxDepth,
				BACKEND_SESSION_READ_LIMITS.model.maxDepth,
				MIN_CONFIGURABLE_MODEL_MAX_DEPTH,
				MAX_CONFIGURABLE_MODEL_MAX_DEPTH,
			),
			maxNodes: resolveIntegerLimit(
				'sessionReadLimits.modelMaxNodes',
				options.modelMaxNodes,
				BACKEND_SESSION_READ_LIMITS.model.maxNodes,
				MIN_CONFIGURABLE_MODEL_MAX_NODES,
				MAX_CONFIGURABLE_MODEL_MAX_NODES,
			),
		},
		resourceBytes: resolveIntegerLimit(
			'sessionReadLimits.resourceMaxBytes',
			options.resourceMaxBytes,
			BACKEND_SESSION_READ_LIMITS.resourceBytes,
			1,
			MAX_CONFIGURABLE_SESSION_READ_BYTES,
		),
	};
}

export class BackendRuntime {
	private readonly fileSystem?: BackendFileSystem;
	private readonly capabilities: BackendCapabilities;
	private readonly sessions: SessionRegistry;
	private readonly sessionOperations = new SessionOperationQueue();
	private readonly context: BackendContext;
	private readonly readService: ReadService;
	private readonly runtimeService: RuntimeService;
	private readonly authoringService: AuthoringService;
	private readonly persistenceService: PersistenceService;
	private readonly onMethodCall?: (event: BackendMethodCallEvent) => void;

	public constructor(options: BackendRuntimeOptions = {}) {
		this.fileSystem = options.fileSystem;
		if (options.onMethodCall !== undefined && typeof options.onMethodCall !== 'function') {
			throw new RangeError('onMethodCall must be a function when provided.');
		}
		this.onMethodCall = options.onMethodCall;
		const maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS;
		if (!Number.isSafeInteger(maxSessions) || maxSessions < 1)
			throw new RangeError(`maxSessions must be a positive integer: ${maxSessions}`);
		const idleTimeout = options.idleSessionTimeoutMs ?? 30 * 60_000;
		if (!Number.isSafeInteger(idleTimeout) || idleTimeout < 0 || idleTimeout > 2_147_483_647) {
			throw new RangeError('idleSessionTimeoutMs must be an integer between 0 and 2147483647.');
		}
		if (options.onSessionEvent !== undefined && typeof options.onSessionEvent !== 'function') {
			throw new RangeError('onSessionEvent must be a function when provided.');
		}
		const maxSessionCheckpoints = resolveIntegerLimit(
			'maxSessionCheckpoints',
			options.maxSessionCheckpoints,
			DEFAULT_MAX_SESSION_CHECKPOINTS,
			0,
			MAX_CONFIGURABLE_SESSION_CHECKPOINTS,
		);
		const sessionReadLimits = resolveSessionReadLimits(options.sessionReadLimits);
		this.sessions = new SessionRegistry(maxSessions, idleTimeout, (sessionId, activity) =>
			this.runtimeService.expireIdleSession(sessionId, activity),
		);
		const resolvedComponentExtensions =
			options.componentExtensions !== undefined
				? resolveComponentExtensionRegistry(options.componentExtensions)
				: undefined;
		const registeredComponentExtensions = resolvedComponentExtensions?.registry
			? resolvedComponentExtensions.registry.list()
			: [];
		this.capabilities = createCapabilities(
			Boolean(options.fileSystem?.runProjectWriteTransaction),
			options.fileSystem?.caseSensitivePaths ?? false,
			maxSessions,
			idleTimeout,
			registeredComponentExtensions,
			sessionReadLimits,
		);
		this.context = {
			fileSystem: this.fileSystem,
			host: options.host,
			allowedProjectRoots: options.allowedProjectRoots,
			componentExtensions: resolvedComponentExtensions?.registry ?? options.componentExtensions,
			capabilities: this.capabilities,
			sessions: this.sessions,
			onSessionEvent: options.onSessionEvent,
			maxSessionCheckpoints,
		};
		const getSession = (sessionId: string) => this.sessions.get(sessionId);
		this.readService = new ReadService(
			(sessionId) => readView(getSession(sessionId)),
			this.capabilities,
			this.context.componentExtensions,
		);
		this.runtimeService = new RuntimeService(this.context, this.sessionOperations);
		this.authoringService = new AuthoringService(this.context, this.sessionOperations);
		this.persistenceService = new PersistenceService(this.context, this.sessionOperations);
		runtimeHostControls.set(this, {
			dispose: async () => {
				const sessionIds = this.sessions.listSessionIds();
				await Promise.allSettled(sessionIds.map((sessionId) => this.closeSession({ sessionId })));
			},
			listSessions: () => this.runtimeService.listSessions(),
			revertSession: (input) => this.runtimeService.revertSession(input),
			revertComponent: (input) => this.runtimeService.revertComponent(input),
			saveComponents: (input) => this.persistenceService.saveComponents(input),
			createCheckpoint: (input) => this.runtimeService.createCheckpoint(input),
			listCheckpoints: (input) => this.runtimeService.listCheckpoints(input),
			restoreCheckpoint: (input) => this.runtimeService.restoreCheckpoint(input),
			discardCheckpoint: (input) => this.runtimeService.discardCheckpoint(input),
			captureSessionForPublish: (input) => this.runtimeService.captureSessionForPublish(input),
			getSessionDirtySummary: (input) => this.runtimeService.getSessionDirtySummary(input),
			listResourceDigests: (input) => this.runtimeService.listResourceDigests(input),
			readResourceBytesBatch: (input) => this.runtimeService.readResourceBytesBatch(input),
			inspectResourceLocation: (input) => this.runtimeService.inspectResourceLocation(input),
		});
	}

	private emitMethodCall(event: BackendMethodCallEvent): void {
		const listener = this.onMethodCall;
		if (!listener) return;
		try {
			listener(event);
		} catch {
			// Host observer failures must never interrupt Backend calls.
		}
	}

	private observeSync<
		T extends { ok: boolean; meta?: { sessionId?: string; revision?: number }; error?: { code?: string } },
	>(method: BackendMethodName, sessionId: string | undefined, fn: () => T): T {
		if (!this.onMethodCall) return fn();
		const startedAt = Date.now();
		this.emitMethodCall({ method, phase: 'before', ...(sessionId !== undefined ? { sessionId } : {}) });
		const result = fn();
		const resolvedSessionId = result.meta?.sessionId ?? sessionId;
		this.emitMethodCall({
			method,
			phase: 'after',
			...(resolvedSessionId !== undefined ? { sessionId: resolvedSessionId } : {}),
			...(result.meta?.revision !== undefined ? { revision: result.meta.revision } : {}),
			ok: result.ok,
			...(!result.ok && result.error?.code ? { errorCode: result.error.code } : {}),
			durationMs: Math.max(0, Date.now() - startedAt),
		});
		return result;
	}

	private async observeAsync<
		T extends { ok: boolean; meta?: { sessionId?: string; revision?: number }; error?: { code?: string } },
	>(method: BackendMethodName, sessionId: string | undefined, fn: () => Promise<T>): Promise<T> {
		if (!this.onMethodCall) return fn();
		const startedAt = Date.now();
		this.emitMethodCall({ method, phase: 'before', ...(sessionId !== undefined ? { sessionId } : {}) });
		const result = await fn();
		const resolvedSessionId = result.meta?.sessionId ?? sessionId;
		this.emitMethodCall({
			method,
			phase: 'after',
			...(resolvedSessionId !== undefined ? { sessionId: resolvedSessionId } : {}),
			...(result.meta?.revision !== undefined ? { revision: result.meta.revision } : {}),
			ok: result.ok,
			...(!result.ok && result.error?.code ? { errorCode: result.error.code } : {}),
			durationMs: Math.max(0, Date.now() - startedAt),
		});
		return result;
	}

	public getCapabilities(): BackendSuccess<BackendCapabilities> {
		return this.observeSync(
			'getCapabilities',
			undefined,
			() => this.readService.getCapabilities() as BackendSuccess<BackendCapabilities>,
		);
	}

	public async openSession(input: {
		projectPath: string;
	}): Promise<
		BackendResult<
			BackendSessionSnapshot,
			| InProcessLockConflictError
			| AdvisoryLockConflictError
			| BackendCapabilityUnavailableError
			| ProjectRootNotAllowedError
			| ProjectOpenFailedError
			| SessionLimitExceededError
		>
	> {
		return this.observeAsync('openSession', undefined, async () => {
			const startedAt = Date.now();
			try {
				return await this.runtimeService.openSession(input);
			} catch (error) {
				return failure('runtime', startedAt, {
					code: 'project_open_failed',
					...classifyProjectOpenFailure(error),
					projectPath: input.projectPath,
				});
			}
		});
	}

	public openProjectSession(
		input: OpenProjectSessionInput,
	): BackendResult<
		BackendSessionSnapshot,
		InProcessLockConflictError | SessionIdConflictError | SessionLimitExceededError
	> {
		return this.observeSync('openProjectSession', input.sessionId, () =>
			this.runtimeService.openProjectSession(input),
		);
	}

	public getSession(input: { sessionId: string }): BackendResult<BackendSessionSnapshot, SessionNotFoundError> {
		return this.observeSync('getSession', input.sessionId, () => this.readService.getSession(input));
	}

	public getProjectOutline(
		input: GetProjectOutlineInput,
	): BackendResult<BackendProjectOutline, SessionNotFoundError> {
		return this.observeSync('getProjectOutline', input.sessionId, () => this.readService.getProjectOutline(input));
	}

	public queryEntity(
		input: QueryEntityInput,
	): BackendResult<BackendEntitySnapshot, SessionNotFoundError | EntityQueryError> {
		return this.observeSync('queryEntity', input.sessionId, () => this.readService.queryEntity(input));
	}

	public queryEntities(
		input: QueryEntitiesInput,
	): BackendResult<BackendBatchEntitySnapshot, SessionNotFoundError | EntityQueryError> {
		return this.observeSync('queryEntities', input.sessionId, () => this.readService.queryEntities(input));
	}

	public queryDisplayNodes(
		input: QueryDisplayNodesInput,
	): BackendResult<BackendDisplayNodeQueryResult, SessionNotFoundError | EntityQueryError> {
		return this.observeSync('queryDisplayNodes', input.sessionId, () => this.readService.queryDisplayNodes(input));
	}

	public searchDisplayNodes(
		input: SearchDisplayNodesInput,
	): BackendResult<BackendDisplayNodeSearchResult, SessionNotFoundError | EntityQueryError> {
		return this.observeSync('searchDisplayNodes', input.sessionId, () =>
			this.readService.searchDisplayNodes(input),
		);
	}

	public queryResourceReferences(
		input: QueryResourceReferencesInput,
	): BackendResult<
		BackendResourceReferencesSnapshot,
		SessionNotFoundError | EntityQueryError | SessionStaleReadError
	> {
		return this.observeSync('queryResourceReferences', input.sessionId, () =>
			this.readService.queryResourceReferences(input),
		);
	}

	public readSessionState(
		input: ReadSessionStateInput,
	): BackendResult<BackendSessionStateSnapshot, SessionNotFoundError | SessionReadError | SessionStaleReadError> {
		return this.observeSync('readSessionState', input.sessionId, () => this.readService.readSessionState(input));
	}

	public readResourceBytes(
		input: ReadResourceBytesInput,
	): BackendResult<BackendResourceBytesSnapshot, SessionNotFoundError | SessionReadError | SessionStaleReadError> {
		return this.observeSync('readResourceBytes', input.sessionId, () => this.readService.readResourceBytes(input));
	}

	public validateSession(input: ValidateSessionInput): BackendResult<ProjectValidationReport, SessionNotFoundError> {
		return this.observeSync('validateSession', input.sessionId, () => this.readService.validateSession(input));
	}

	public async preflightTransaction(
		input: ApplySessionTransactionInput,
	): Promise<
		BackendResult<
			BackendTransactionPreview,
			SessionNotFoundError | SessionStaleWriteError | ApplyUamTransactionAppError | TransactionPreviewError
		>
	> {
		return this.observeAsync('preflightTransaction', input.sessionId, () =>
			this.authoringService.preflightTransaction(input),
		);
	}

	public async applyTransaction(
		input: ApplySessionTransactionInput,
	): Promise<
		BackendResult<
			BackendSessionSnapshot,
			SessionNotFoundError | SessionStaleWriteError | ApplyUamTransactionAppError
		>
	> {
		return this.observeAsync('applyTransaction', input.sessionId, () =>
			this.authoringService.applyTransaction(input),
		);
	}

	public async saveSession(
		input: SaveSessionInput,
	): Promise<
		BackendResult<
			SaveSessionSnapshot | MaterializeSessionSnapshot,
			| SessionNotFoundError
			| SessionStaleWriteError
			| SavePartialFailureError
			| UamFidelityUnsupportedError
			| MaterializeValidationFailedError
			| MaterializeWriteFailedError
			| PathPolicyViolationError
			| InProcessLockConflictError
			| BackendCapabilityUnavailableError
		>
	> {
		return this.observeAsync('saveSession', input.sessionId, () => this.persistenceService.saveSession(input));
	}

	public async materializeSession(
		input: MaterializeSessionInput,
	): Promise<
		BackendResult<
			MaterializeSessionSnapshot,
			| SessionNotFoundError
			| SessionStaleWriteError
			| UamFidelityUnsupportedError
			| MaterializeValidationFailedError
			| MaterializeWriteFailedError
			| PathPolicyViolationError
			| InProcessLockConflictError
			| BackendCapabilityUnavailableError
		>
	> {
		return this.observeAsync('materializeSession', input.sessionId, () =>
			this.persistenceService.materializeSession(input),
		);
	}

	public async closeSession(input: {
		sessionId: string;
	}): Promise<BackendResult<{ sessionId: string; closed: true }, SessionNotFoundError | SessionCloseFailedError>> {
		return this.observeAsync('closeSession', input.sessionId, () => {
			const captured = { ...input };
			return this.sessionOperations.run(captured.sessionId, () => this.runtimeService.closeSession(captured));
		});
	}
}
