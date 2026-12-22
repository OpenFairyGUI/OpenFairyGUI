import type { ApplyUamTransactionAppError } from '@openfairygui/functions/uam';
import type { ProjectValidationReport } from '@openfairygui/core';
import { resolveComponentExtensionRegistry } from '@openfairygui/core/uam';
import { classifyProjectOpenFailure, type PathPolicyViolationError } from './path-policy.js';
import { AuthoringService } from './services/authoring-service.js';
import { PersistenceService } from './services/persistence-service.js';
import { type BackendContext, failure, readView } from './services/context.js';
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
import type {
	AdvisoryLockConflictError,
	ApplySessionTransactionInput,
	BackendCapabilities,
	BackendCapabilityUnavailableError,
	BackendFileSystem,
	BackendProjectOutline,
	BackendResult,
	BackendRuntimeOptions,
	BackendSessionCheckpointSnapshot,
	BackendSessionReadLimitsOptions,
	BackendSessionSnapshot,
	BackendSuccess,
	BackendTransactionPreview,
	CreateBackendSessionCheckpointInput,
	DiscardBackendSessionCheckpointInput,
	GetProjectOutlineInput,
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
	ReadSessionStateInput,
	ReadResourceBytesInput,
	BackendSessionStateSnapshot,
	BackendResourceBytesSnapshot,
	RestoreBackendSessionCheckpointInput,
	RevertBackendSessionInput,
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
	createCheckpoint: RuntimeService['createCheckpoint'];
	listCheckpoints: RuntimeService['listCheckpoints'];
	restoreCheckpoint: RuntimeService['restoreCheckpoint'];
	discardCheckpoint: RuntimeService['discardCheckpoint'];
	captureSessionForPublish: RuntimeService['captureSessionForPublish'];
}

const runtimeHostControls = new WeakMap<BackendRuntime, BackendRuntimeHostControl>();

function requireRuntimeHostControl(runtime: BackendRuntime): BackendRuntimeHostControl {
	const control = runtimeHostControls.get(runtime);
	if (!control) throw new TypeError('Expected an active BackendRuntime instance.');
	return control;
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

	public constructor(options: BackendRuntimeOptions = {}) {
		this.fileSystem = options.fileSystem;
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
			createCheckpoint: (input) => this.runtimeService.createCheckpoint(input),
			listCheckpoints: (input) => this.runtimeService.listCheckpoints(input),
			restoreCheckpoint: (input) => this.runtimeService.restoreCheckpoint(input),
			discardCheckpoint: (input) => this.runtimeService.discardCheckpoint(input),
			captureSessionForPublish: (input) => this.runtimeService.captureSessionForPublish(input),
		});
	}

	public getCapabilities(): BackendSuccess<BackendCapabilities> {
		return this.readService.getCapabilities() as BackendSuccess<BackendCapabilities>;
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
	}

	public openProjectSession(
		input: OpenProjectSessionInput,
	): BackendResult<
		BackendSessionSnapshot,
		InProcessLockConflictError | SessionIdConflictError | SessionLimitExceededError
	> {
		return this.runtimeService.openProjectSession(input);
	}

	public getSession(input: { sessionId: string }): BackendResult<BackendSessionSnapshot, SessionNotFoundError> {
		return this.readService.getSession(input);
	}

	public getProjectOutline(
		input: GetProjectOutlineInput,
	): BackendResult<BackendProjectOutline, SessionNotFoundError> {
		return this.readService.getProjectOutline(input);
	}

	public queryEntity(
		input: QueryEntityInput,
	): BackendResult<BackendEntitySnapshot, SessionNotFoundError | EntityQueryError> {
		return this.readService.queryEntity(input);
	}

	public queryEntities(
		input: QueryEntitiesInput,
	): BackendResult<BackendBatchEntitySnapshot, SessionNotFoundError | EntityQueryError> {
		return this.readService.queryEntities(input);
	}

	public queryDisplayNodes(
		input: QueryDisplayNodesInput,
	): BackendResult<BackendDisplayNodeQueryResult, SessionNotFoundError | EntityQueryError> {
		return this.readService.queryDisplayNodes(input);
	}

	public searchDisplayNodes(
		input: SearchDisplayNodesInput,
	): BackendResult<BackendDisplayNodeSearchResult, SessionNotFoundError | EntityQueryError> {
		return this.readService.searchDisplayNodes(input);
	}

	public queryResourceReferences(
		input: QueryResourceReferencesInput,
	): BackendResult<BackendResourceReferencesSnapshot, SessionNotFoundError | EntityQueryError> {
		return this.readService.queryResourceReferences(input);
	}

	public readSessionState(
		input: ReadSessionStateInput,
	): BackendResult<BackendSessionStateSnapshot, SessionNotFoundError | SessionReadError | SessionStaleReadError> {
		return this.readService.readSessionState(input);
	}

	public readResourceBytes(
		input: ReadResourceBytesInput,
	): BackendResult<BackendResourceBytesSnapshot, SessionNotFoundError | SessionReadError | SessionStaleReadError> {
		return this.readService.readResourceBytes(input);
	}

	public validateSession(input: ValidateSessionInput): BackendResult<ProjectValidationReport, SessionNotFoundError> {
		return this.readService.validateSession(input);
	}

	public async preflightTransaction(
		input: ApplySessionTransactionInput,
	): Promise<
		BackendResult<
			BackendTransactionPreview,
			SessionNotFoundError | SessionStaleWriteError | ApplyUamTransactionAppError | TransactionPreviewError
		>
	> {
		return this.authoringService.preflightTransaction(input);
	}

	public async applyTransaction(
		input: ApplySessionTransactionInput,
	): Promise<
		BackendResult<
			BackendSessionSnapshot,
			SessionNotFoundError | SessionStaleWriteError | ApplyUamTransactionAppError
		>
	> {
		return this.authoringService.applyTransaction(input);
	}

	public async saveSession(
		input: SaveSessionInput,
	): Promise<
		BackendResult<
			BackendSessionSnapshot | MaterializeSessionSnapshot,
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
		return this.persistenceService.saveSession(input);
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
		return this.persistenceService.materializeSession(input);
	}

	public async closeSession(input: {
		sessionId: string;
	}): Promise<BackendResult<{ sessionId: string; closed: true }, SessionNotFoundError | SessionCloseFailedError>> {
		const captured = { ...input };
		return this.sessionOperations.run(captured.sessionId, () => this.runtimeService.closeSession(captured));
	}
}
