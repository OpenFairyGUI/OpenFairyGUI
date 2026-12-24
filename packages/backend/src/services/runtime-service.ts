import { type FileSystem, ProjectReader } from '@openfairygui/core/project-io';
import {
	liftDocumentToUamProject,
	materializeUamProject,
	normalizeUamProject,
	staleBranchDirectories,
	staleResourceFolders,
	staleSourceFiles,
	validateUamProject,
	type UamProject,
} from '@openfairygui/core/uam';
import {
	assertProjectPathContained,
	classifyProjectOpenFailure,
	createProjectReadFailure,
	normalizeComparablePath,
	resolveCanonicalProjectRoot,
} from '../path-policy.js';
import type {
	AdvisoryLockConflictError,
	BackendCapabilityUnavailableError,
	BackendFailure,
	BackendResourceBytesBatchSnapshot,
	BackendResourceDigestsSnapshot,
	BackendResult,
	BackendSessionCheckpointSnapshot,
	BackendSessionDirtySummary,
	BackendSessionLock,
	BackendSessionSnapshot,
	CheckpointDisabledError,
	CheckpointNotFoundError,
	CreateBackendSessionCheckpointInput,
	DiscardBackendSessionCheckpointInput,
	GetBackendSessionDirtySummaryInput,
	InProcessLockConflictError,
	ListBackendResourceDigestsInput,
	ListBackendSessionCheckpointsInput,
	MaterializeValidationFailedError,
	OpenProjectSessionInput,
	ProjectOpenFailedError,
	ProjectRootNotAllowedError,
	ReadResourceBytesBatchInput,
	RestoreBackendSessionCheckpointInput,
	RevertBackendSessionInput,
	SessionIdConflictError,
	SessionLimitExceededError,
	SessionNotFoundError,
	SessionReadError,
	SessionStaleReadError,
	SessionCloseFailedError,
	SessionStaleWriteError,
	UamFidelityUnsupportedError,
} from '../runtime/contracts.js';
import {
	type BackendContext,
	type BackendSessionCheckpointRecord,
	type BackendSessionState,
	cloneUamProjectSharingBytes,
	createMeta,
	emitSessionEvent,
	failure,
	success,
} from './context.js';
import {
	computeSessionDirtySummary,
	inspectSessionResourceLocation,
	type InspectedSessionResourceLocation,
	listSessionResourceDigests,
	readSessionResourceBytesBatch,
} from './host-queries.js';
import type { SessionOperationQueue } from './session-operation-queue.js';
import { createSessionNotFoundError, createStaleWriteError, toSessionSnapshot } from './session-utils.js';
import {
	createUamFidelityDiagnostics,
	evaluateUamFidelity,
	formatUamFidelityUnsupportedMessage,
} from './uam-fidelity.js';

function randomId(): string {
	return crypto.randomUUID();
}

function createCapabilityUnavailableError(
	capability: BackendCapabilityUnavailableError['capability'],
): BackendCapabilityUnavailableError {
	const artifactCapability = capability === 'artifact.publish' || capability === 'artifact.restore';
	return {
		code: 'capability_unavailable',
		message: artifactCapability
			? `${capability} requires the Node bridge boundary exposed by @openfairygui/backend/node.`
			: `${capability} requires an injected BackendFileSystem adapter.`,
		capability,
		requiredAdapter: capability === 'fileSystem' ? 'BackendFileSystem' : undefined,
		requiredHost: artifactCapability ? 'node' : undefined,
		bridgeBoundary: artifactCapability ? 'external-bridge' : undefined,
	};
}

function createProjectReaderFileSystem(
	fileSystem: NonNullable<BackendContext['fileSystem']>,
	projectRoot: string,
): FileSystem {
	const contained = async <T>(filePath: string, operation: () => Promise<T>): Promise<T> => {
		await assertProjectPathContained(fileSystem, projectRoot, filePath);
		return operation();
	};
	return {
		stat: (path) => contained(path, () => fileSystem.stat(path)),
		readFile(filePath: string): Promise<string> {
			return contained(filePath, () => fileSystem.readFile(filePath));
		},
		readFileRaw(filePath: string): Promise<Uint8Array> {
			return contained(filePath, () => fileSystem.readFileRaw(filePath));
		},
		writeFile(filePath: string, content: string): Promise<void> {
			return contained(filePath, () => fileSystem.writeFile(filePath, content));
		},
		writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
			return contained(filePath, () => fileSystem.writeFileRaw(filePath, data));
		},
		async mkdir(dirPath: string): Promise<void> {
			await contained(dirPath, () => fileSystem.mkdir(dirPath, { recursive: true }));
		},
		readdir(dirPath: string): Promise<string[]> {
			return contained(dirPath, () => fileSystem.readdir(dirPath));
		},
		async exists(filePath: string): Promise<boolean> {
			try {
				await contained(filePath, () => fileSystem.stat(filePath));
				return true;
			} catch {
				return false;
			}
		},
		join(...paths: string[]): string {
			return fileSystem.join(...paths);
		},
		dirname(filePath: string): string {
			return fileSystem.dirname(filePath);
		},
	};
}

function extractFairyFileName(fairyPath: string): string {
	return fairyPath.replace(/\\/g, '/').split('/').at(-1) || 'Project.fairy';
}

function toCheckpointSnapshot(
	sessionId: string,
	record: BackendSessionCheckpointRecord,
): BackendSessionCheckpointSnapshot {
	return {
		checkpointId: record.checkpointId,
		sessionId,
		revision: record.revision,
		dirty: record.dirty,
		createdAt: record.createdAt,
		...(record.label !== undefined ? { label: record.label } : {}),
	};
}

function cloneMap<V>(source: Map<string, V>): Map<string, V> {
	const copy = new Map<string, V>();
	for (const [key, value] of source.entries()) {
		copy.set(key, structuredClone(value));
	}
	return copy;
}

function hostFailure<E extends { code: string; message: string }>(
	stage: 'runtime' | 'authoring' | 'read',
	startedAt: number,
	error: E,
	session?: BackendSessionSnapshot,
	options?: { sessionId?: string; revision?: number },
): { ok: false; meta: ReturnType<typeof createMeta>; error: E; session?: BackendSessionSnapshot } {
	return {
		ok: false,
		meta: createMeta(stage, startedAt, {
			...options,
			diagnostics: [{ code: error.code as never, message: error.message, severity: 'error' }],
		}),
		error,
		session,
	};
}

export interface SessionDirtyError {
	code: 'session_dirty';
	message: string;
	sessionId: string;
	revision: number;
	lastSavedRevision: number;
}

export interface CapturedSessionPublishSnapshot {
	sessionId: string;
	revision: number;
	lastSavedRevision: number;
	dirty: boolean;
	canonicalProjectPath: string;
	fairyPath: string;
	isFileBacked: boolean;
	document: ReturnType<typeof materializeUamProject>;
	project: UamProject;
	staleSourceFiles: import('@openfairygui/core/project-io').ProjectSourceFile[];
}

export class RuntimeService {
	public constructor(
		private readonly context: BackendContext,
		private readonly sessionOperations: SessionOperationQueue,
	) {}

	public listSessions(): BackendSessionSnapshot[] {
		const snapshots: BackendSessionSnapshot[] = [];
		for (const sessionId of this.context.sessions.listSessionIds()) {
			const session = this.context.sessions.peek(sessionId);
			if (session && !session.closed) {
				snapshots.push(toSessionSnapshot(session));
			}
		}
		return snapshots;
	}

	public async expireIdleSession(sessionId: string, activity: number): Promise<void> {
		const sessions = this.context.sessions;
		if (this.sessionOperations.isBusy(sessionId)) {
			sessions.touch(sessionId);
			return;
		}
		await this.sessionOperations.run(sessionId, async () => {
			const session = sessions.peek(sessionId);
			if (!session || !sessions.isIdle(sessionId, activity)) return;
			if (session.dirty) {
				sessions.touch(sessionId);
				return;
			}
			const result = await this.closeSession({ sessionId }, { reason: 'idleExpired' });
			if (!result.ok) sessions.touch(sessionId);
		});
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
			| SessionLimitExceededError
		>
	> {
		const startedAt = Date.now();
		if (!this.context.fileSystem) {
			return failure('runtime', startedAt, createCapabilityUnavailableError('fileSystem'));
		}
		const fileSystem = this.context.fileSystem;
		const isAllowedPath = async (candidatePath: string): Promise<boolean> => {
			if (!this.context.allowedProjectRoots) return true;
			for (const root of this.context.allowedProjectRoots) {
				try {
					await assertProjectPathContained(fileSystem, root, candidatePath);
					return true;
				} catch (error) {
					if ((error as { code?: unknown }).code !== 'EACCES') throw error;
				}
			}
			return false;
		};
		if (!(await isAllowedPath(input.projectPath))) {
			return failure('runtime', startedAt, {
				code: 'project_root_not_allowed',
				message: 'Project path is outside the configured allowed roots.',
				projectPath: input.projectPath,
			});
		}
		const resolvedInput = fileSystem.resolve(input.projectPath);
		const resolved = await resolveCanonicalProjectRoot(fileSystem, input.projectPath);
		const { fairyPath, canonicalProjectPath, canonicalPathKey } = resolved;
		// Re-verify allowed roots after following .fairy resolution so a symlinked .fairy cannot escape.
		if (!(await isAllowedPath(canonicalProjectPath)) || !(await isAllowedPath(fairyPath))) {
			return failure('runtime', startedAt, {
				code: 'project_root_not_allowed',
				message: 'Project path is outside the configured allowed roots.',
				projectPath: input.projectPath,
			});
		}
		// Reject symlinks inside the caller-supplied project directory even when target lies in an allowed root.
		const inputStat = await fileSystem.stat(resolvedInput).catch(() => null);
		if (inputStat?.isDirectory()) {
			await fileSystem.validateProjectRoot?.(resolvedInput);
		} else if (inputStat?.isFile()) {
			await fileSystem.validateProjectRoot?.(fileSystem.dirname(resolvedInput));
		}
		await fileSystem.validateProjectRoot?.(canonicalProjectPath);
		const lockFilePath =
			fileSystem.getSessionLockPath?.(canonicalProjectPath) ??
			fileSystem.join(canonicalProjectPath, '.openfairygui.backend.lock');
		const sessionId = randomId();
		const limit = this.context.sessions.checkCapacity();
		if (limit) return failure('runtime', startedAt, limit);
		const reservation = this.context.sessions.reserve(sessionId, {
			canonicalPathKey,
			canonicalProjectPath,
			lockFilePath,
		});
		if ('code' in reservation) return failure('runtime', startedAt, reservation);

		let sessionLock: BackendSessionLock | null = null;
		try {
			sessionLock = await fileSystem.acquireSessionLock(lockFilePath);
			await sessionLock.writeMetadata(
				JSON.stringify(
					this.context.host?.lockMetadata?.({
						canonicalPathKey,
						canonicalProjectPath,
						lockFilePath,
					}) ?? {
						createdAt: new Date().toISOString(),
						canonicalPathKey,
					},
				),
			);
			const reader = new ProjectReader(createProjectReaderFileSystem(fileSystem, canonicalProjectPath));
			const read = await reader.readDetailed(fairyPath, { hydrateResourceBytes: true });
			if (!read.document) throw createProjectReadFailure(read.diagnostics[0]?.message);
			const document = read.document;
			const project = liftDocumentToUamProject(document);
			const fidelity = await evaluateUamFidelity(document, project, {
				readComplete: read.complete,
				readDiagnostics: read.diagnostics,
				fairyFileName: extractFairyFileName(fairyPath),
			});
			const session: BackendSessionState = {
				sessionId,
				fairyPath,
				canonicalProjectPath,
				canonicalPathKey,
				lockFilePath,
				sessionLock,
				fileSystem,
				project,
				cleanBaselineProject: cloneUamProjectSharingBytes(project),
				readDiagnostics: read.diagnostics,
				readComplete: read.complete,
				uamFidelity: fidelity.uamFidelity,
				...(fidelity.uamFidelity === 'unsupported' ? { uamFidelityReport: fidelity.report } : {}),
				revision: 0,
				lastSavedRevision: 0,
				saveEpoch: 0,
				checkpoints: [],
				pendingStaleSourceFiles: new Map(),
				pendingStaleResourceFolders: new Map(),
				pendingStaleBranchDirectories: new Map(),
				dirty: false,
				lockHeld: true,
				closed: false,
			};
			reservation.commit(session);
			emitSessionEvent(this.context, 'opened', session);

			return success('runtime', startedAt, toSessionSnapshot(session), {
				sessionId: session.sessionId,
				revision: session.revision,
			});
		} catch (error) {
			if (sessionLock) await sessionLock.release().catch(() => undefined);
			if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') {
				return failure('runtime', startedAt, {
					code: 'lock_conflict',
					kind: 'advisory_lock_conflict',
					message: `Advisory lock already exists for project: ${canonicalProjectPath}`,
					canonicalPathKey,
					lockFilePath,
				});
			}
			if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOTSUP') {
				return failure('runtime', startedAt, {
					...createCapabilityUnavailableError('fileSystem'),
					message: error instanceof Error ? error.message : String(error),
				});
			}
			throw error;
		} finally {
			reservation.release();
		}
	}

	public openProjectSession(
		input: OpenProjectSessionInput,
	): BackendResult<
		BackendSessionSnapshot,
		InProcessLockConflictError | SessionIdConflictError | SessionLimitExceededError
	> {
		const startedAt = Date.now();
		const sessionId = input.sessionId ?? randomId();
		if (this.context.sessions.has(sessionId)) {
			return failure('runtime', startedAt, {
				code: 'session_id_conflict',
				message: `Session id is already in use: ${sessionId}`,
				sessionId,
			});
		}
		const storage = input.storage;
		const memoryProjectPath = `memory://${sessionId}`;
		const canonicalProjectPath =
			storage?.canonicalProjectPath ??
			input.canonicalProjectPath ??
			(storage ? storage.fileSystem.dirname(storage.fairyPath) || '.' : memoryProjectPath);
		const canonicalPathKey =
			storage?.canonicalPathKey ??
			input.canonicalPathKey ??
			(storage
				? normalizeComparablePath(canonicalProjectPath, storage.fileSystem.caseSensitivePaths)
				: canonicalProjectPath.toLowerCase());
		// Normalize before claiming a path: malformed native input must not leave a reservation behind.
		const project = normalizeUamProject(input.project);
		const limit = this.context.sessions.checkCapacity();
		if (limit) return failure('runtime', startedAt, limit);
		const reservation = this.context.sessions.reserve(sessionId, { canonicalPathKey, canonicalProjectPath });
		if ('code' in reservation) return failure('runtime', startedAt, reservation);

		const session: BackendSessionState = {
			sessionId,
			fairyPath: storage?.fairyPath ?? canonicalProjectPath,
			canonicalProjectPath,
			canonicalPathKey,
			lockFilePath: '',
			sessionLock: null,
			fileSystem: storage?.fileSystem,
			project,
			cleanBaselineProject: cloneUamProjectSharingBytes(project),
			readDiagnostics: [],
			readComplete: true,
			uamFidelity: 'full',
			revision: 0,
			lastSavedRevision: 0,
			saveEpoch: 0,
			checkpoints: [],
			pendingStaleSourceFiles: new Map(),
			pendingStaleResourceFolders: new Map(),
			pendingStaleBranchDirectories: new Map(),
			dirty: false,
			lockHeld: false,
			closed: false,
		};
		reservation.commit(session);
		emitSessionEvent(this.context, 'opened', session);

		return success('runtime', startedAt, toSessionSnapshot(session), {
			sessionId: session.sessionId,
			revision: session.revision,
		});
	}

	public async closeSession(
		input: { sessionId: string },
		options?: { reason?: 'closed' | 'idleExpired' },
	): Promise<BackendResult<{ sessionId: string; closed: true }, SessionNotFoundError | SessionCloseFailedError>> {
		const startedAt = Date.now();
		const session = this.context.sessions.get(input.sessionId);
		if (!session || session.closed) {
			return failure('runtime', startedAt, createSessionNotFoundError(input.sessionId));
		}

		try {
			await session.sessionLock?.release();
		} catch (error) {
			return failure(
				'runtime',
				startedAt,
				{
					code: 'session_close_failed',
					message: error instanceof Error ? error.message : String(error),
					sessionId: session.sessionId,
					lockFilePath: session.lockFilePath,
				},
				toSessionSnapshot(session),
				{ sessionId: session.sessionId, revision: session.revision },
			);
		}
		session.sessionLock = null;
		session.lockHeld = false;
		session.closed = true;
		session.checkpoints.length = 0;
		this.context.sessions.remove(session);
		emitSessionEvent(this.context, options?.reason ?? 'closed', session);

		return success(
			'runtime',
			startedAt,
			{
				sessionId: session.sessionId,
				closed: true,
			},
			{ sessionId: session.sessionId, revision: session.revision },
		);
	}

	public async revertSession(
		input: RevertBackendSessionInput,
	): Promise<
		BackendResult<
			BackendSessionSnapshot,
			SessionNotFoundError | SessionStaleWriteError | BackendCapabilityUnavailableError | ProjectOpenFailedError
		>
	> {
		const captured = { ...input };
		return this.sessionOperations.run(captured.sessionId, async () => {
			const startedAt = Date.now();
			const session = this.context.sessions.get(captured.sessionId);
			if (!session || session.closed) {
				return failure('runtime', startedAt, createSessionNotFoundError(captured.sessionId));
			}
			const meta = { sessionId: session.sessionId, revision: session.revision };
			if (captured.expectedRevision !== undefined && captured.expectedRevision !== session.revision) {
				return failure(
					'runtime',
					startedAt,
					createStaleWriteError(session, captured.expectedRevision),
					toSessionSnapshot(session),
					meta,
				);
			}
			if (!session.fileSystem) {
				return failure(
					'runtime',
					startedAt,
					createCapabilityUnavailableError('fileSystem'),
					toSessionSnapshot(session),
					meta,
				);
			}
			try {
				await session.fileSystem.validateProjectRoot?.(session.canonicalProjectPath);
				const reader = new ProjectReader(
					createProjectReaderFileSystem(session.fileSystem, session.canonicalProjectPath),
				);
				const read = await reader.readDetailed(session.fairyPath, { hydrateResourceBytes: true });
				if (!read.document) throw createProjectReadFailure(read.diagnostics[0]?.message);
				const project = liftDocumentToUamProject(read.document);
				const fidelity = await evaluateUamFidelity(read.document, project, {
					readComplete: read.complete,
					readDiagnostics: read.diagnostics,
					fairyFileName: extractFairyFileName(session.fairyPath),
				});
				session.project = project;
				session.cleanBaselineProject = cloneUamProjectSharingBytes(project);
				session.readDiagnostics = read.diagnostics;
				session.readComplete = read.complete;
				session.uamFidelity = fidelity.uamFidelity;
				if (fidelity.uamFidelity === 'unsupported') {
					session.uamFidelityReport = fidelity.report;
				} else {
					delete session.uamFidelityReport;
				}
				session.pendingStaleSourceFiles.clear();
				session.pendingStaleResourceFolders.clear();
				session.pendingStaleBranchDirectories.clear();
				session.revision += 1;
				session.lastSavedRevision = session.revision;
				session.saveEpoch += 1;
				session.dirty = false;
				emitSessionEvent(this.context, 'reverted', session);
				return success('runtime', startedAt, toSessionSnapshot(session), {
					sessionId: session.sessionId,
					revision: session.revision,
				});
			} catch (error) {
				return failure(
					'runtime',
					startedAt,
					{
						code: 'project_open_failed',
						...classifyProjectOpenFailure(error),
						projectPath: session.fairyPath,
					},
					toSessionSnapshot(session),
					meta,
				);
			}
		});
	}

	public async createCheckpoint(
		input: CreateBackendSessionCheckpointInput,
	): Promise<
		| ReturnType<typeof success<BackendSessionCheckpointSnapshot>>
		| BackendFailure<SessionNotFoundError | SessionStaleWriteError>
		| ReturnType<typeof hostFailure<CheckpointDisabledError>>
	> {
		const captured = { ...input };
		return this.sessionOperations.run(captured.sessionId, async () => {
			const startedAt = Date.now();
			const session = this.context.sessions.get(captured.sessionId);
			if (!session || session.closed) {
				return failure('runtime', startedAt, createSessionNotFoundError(captured.sessionId));
			}
			const meta = { sessionId: session.sessionId, revision: session.revision };
			if (captured.expectedRevision !== undefined && captured.expectedRevision !== session.revision) {
				return failure(
					'runtime',
					startedAt,
					createStaleWriteError(session, captured.expectedRevision),
					toSessionSnapshot(session),
					meta,
				);
			}
			if (this.context.maxSessionCheckpoints <= 0) {
				return hostFailure(
					'runtime',
					startedAt,
					{
						code: 'checkpoints_disabled',
						message:
							'In-session checkpoints are disabled on this BackendRuntime (maxSessionCheckpoints is 0).',
						sessionId: session.sessionId,
					},
					toSessionSnapshot(session),
					meta,
				);
			}
			const label =
				typeof captured.label === 'string' && captured.label.length > 0
					? captured.label.slice(0, 256)
					: undefined;
			const record: BackendSessionCheckpointRecord = {
				checkpointId: randomId(),
				revision: session.revision,
				dirty: session.dirty,
				saveEpoch: session.saveEpoch,
				createdAt: new Date().toISOString(),
				...(label !== undefined ? { label } : {}),
				project: cloneUamProjectSharingBytes(session.project),
				readDiagnostics: structuredClone(session.readDiagnostics),
				readComplete: session.readComplete,
				uamFidelity: session.uamFidelity,
				...(session.uamFidelityReport !== undefined
					? { uamFidelityReport: structuredClone(session.uamFidelityReport) }
					: {}),
				pendingStaleSourceFiles: cloneMap(session.pendingStaleSourceFiles),
				pendingStaleResourceFolders: cloneMap(session.pendingStaleResourceFolders),
				pendingStaleBranchDirectories: cloneMap(session.pendingStaleBranchDirectories),
			};
			session.checkpoints.push(record);
			while (session.checkpoints.length > this.context.maxSessionCheckpoints) {
				session.checkpoints.shift();
			}
			return success('runtime', startedAt, toCheckpointSnapshot(session.sessionId, record), meta);
		});
	}

	public listCheckpoints(
		input: ListBackendSessionCheckpointsInput,
	): BackendResult<BackendSessionCheckpointSnapshot[], SessionNotFoundError> {
		const startedAt = Date.now();
		const session = this.context.sessions.peek(input.sessionId);
		if (!session || session.closed) {
			return failure('runtime', startedAt, createSessionNotFoundError(input.sessionId));
		}
		return success(
			'runtime',
			startedAt,
			session.checkpoints.map((record) => toCheckpointSnapshot(session.sessionId, record)),
			{ sessionId: session.sessionId, revision: session.revision },
		);
	}

	public async restoreCheckpoint(
		input: RestoreBackendSessionCheckpointInput,
	): Promise<
		| ReturnType<typeof success<BackendSessionSnapshot>>
		| BackendFailure<SessionNotFoundError | SessionStaleWriteError>
		| ReturnType<typeof hostFailure<CheckpointNotFoundError>>
	> {
		const captured = { ...input };
		return this.sessionOperations.run(captured.sessionId, async () => {
			const startedAt = Date.now();
			const session = this.context.sessions.get(captured.sessionId);
			if (!session || session.closed) {
				return failure('runtime', startedAt, createSessionNotFoundError(captured.sessionId));
			}
			const meta = { sessionId: session.sessionId, revision: session.revision };
			if (captured.expectedRevision !== undefined && captured.expectedRevision !== session.revision) {
				return failure(
					'runtime',
					startedAt,
					createStaleWriteError(session, captured.expectedRevision),
					toSessionSnapshot(session),
					meta,
				);
			}
			const checkpoint = session.checkpoints.find((entry) => entry.checkpointId === captured.checkpointId);
			if (!checkpoint) {
				return hostFailure(
					'runtime',
					startedAt,
					{
						code: 'checkpoint_not_found',
						message: `Checkpoint was not found: ${captured.checkpointId}`,
						sessionId: session.sessionId,
						checkpointId: captured.checkpointId,
					},
					toSessionSnapshot(session),
					meta,
				);
			}
			const restoredProject = cloneUamProjectSharingBytes(checkpoint.project);
			if (checkpoint.saveEpoch === session.saveEpoch) {
				session.pendingStaleSourceFiles = cloneMap(checkpoint.pendingStaleSourceFiles);
				session.pendingStaleResourceFolders = cloneMap(checkpoint.pendingStaleResourceFolders);
				session.pendingStaleBranchDirectories = cloneMap(checkpoint.pendingStaleBranchDirectories);
			} else if (session.fileSystem) {
				const previousProject = session.project;
				for (const source of staleSourceFiles(previousProject, restoredProject)) {
					session.pendingStaleSourceFiles.set(
						[source.branch, source.packageName, source.path, source.fileName].join('\0'),
						source,
					);
				}
				for (const source of staleSourceFiles(restoredProject, previousProject)) {
					session.pendingStaleSourceFiles.delete(
						[source.branch, source.packageName, source.path, source.fileName].join('\0'),
					);
				}
				for (const folder of staleResourceFolders(previousProject, restoredProject)) {
					session.pendingStaleResourceFolders.set(
						[folder.branch, folder.packageName, folder.path].join('\0'),
						folder,
					);
				}
				for (const folder of staleResourceFolders(restoredProject, previousProject)) {
					session.pendingStaleResourceFolders.delete(
						[folder.branch, folder.packageName, folder.path].join('\0'),
					);
				}
				for (const directory of staleBranchDirectories(previousProject, restoredProject)) {
					session.pendingStaleBranchDirectories.set(
						[directory.branch, directory.packageName ?? ''].join('\0'),
						directory,
					);
				}
				for (const directory of staleBranchDirectories(restoredProject, previousProject)) {
					session.pendingStaleBranchDirectories.delete(
						[directory.branch, directory.packageName ?? ''].join('\0'),
					);
				}
			}
			session.project = restoredProject;
			session.readDiagnostics = structuredClone(checkpoint.readDiagnostics);
			session.readComplete = checkpoint.readComplete;
			session.uamFidelity = checkpoint.uamFidelity;
			if (checkpoint.uamFidelityReport !== undefined) {
				session.uamFidelityReport = structuredClone(checkpoint.uamFidelityReport);
			} else {
				delete session.uamFidelityReport;
			}
			session.revision += 1;
			if (checkpoint.saveEpoch === session.saveEpoch && !checkpoint.dirty) {
				session.dirty = false;
				session.lastSavedRevision = session.revision;
			} else {
				session.dirty = true;
			}
			emitSessionEvent(this.context, 'checkpointRestored', session, { checkpointId: checkpoint.checkpointId });
			return success('runtime', startedAt, toSessionSnapshot(session), {
				sessionId: session.sessionId,
				revision: session.revision,
			});
		});
	}

	public async discardCheckpoint(
		input: DiscardBackendSessionCheckpointInput,
	): Promise<
		| ReturnType<typeof success<{ sessionId: string; checkpointId: string; discarded: true }>>
		| BackendFailure<SessionNotFoundError>
		| ReturnType<typeof hostFailure<CheckpointNotFoundError>>
	> {
		const captured = { ...input };
		return this.sessionOperations.run(captured.sessionId, async () => {
			const startedAt = Date.now();
			const session = this.context.sessions.get(captured.sessionId);
			if (!session || session.closed) {
				return failure('runtime', startedAt, createSessionNotFoundError(captured.sessionId));
			}
			const index = session.checkpoints.findIndex((entry) => entry.checkpointId === captured.checkpointId);
			if (index < 0) {
				return hostFailure(
					'runtime',
					startedAt,
					{
						code: 'checkpoint_not_found',
						message: `Checkpoint was not found: ${captured.checkpointId}`,
						sessionId: session.sessionId,
						checkpointId: captured.checkpointId,
					},
					toSessionSnapshot(session),
					{ sessionId: session.sessionId, revision: session.revision },
				);
			}
			session.checkpoints.splice(index, 1);
			return success(
				'runtime',
				startedAt,
				{ sessionId: session.sessionId, checkpointId: captured.checkpointId, discarded: true },
				{ sessionId: session.sessionId, revision: session.revision },
			);
		});
	}

	public async captureSessionForPublish(input: {
		sessionId: string;
		expectedRevision: number;
		allowDirty?: boolean;
	}): Promise<
		| ReturnType<typeof success<CapturedSessionPublishSnapshot>>
		| BackendFailure<
				| SessionNotFoundError
				| SessionStaleWriteError
				| UamFidelityUnsupportedError
				| MaterializeValidationFailedError
		  >
		| ReturnType<typeof hostFailure<SessionDirtyError>>
	> {
		const captured = { ...input };
		return this.sessionOperations.run(captured.sessionId, async () => {
			const startedAt = Date.now();
			const session = this.context.sessions.get(captured.sessionId);
			if (!session || session.closed) {
				return failure('read', startedAt, createSessionNotFoundError(captured.sessionId));
			}
			const meta = { sessionId: session.sessionId, revision: session.revision };
			if (captured.expectedRevision !== session.revision) {
				return failure(
					'read',
					startedAt,
					createStaleWriteError(session, captured.expectedRevision),
					toSessionSnapshot(session),
					meta,
				);
			}
			if (!captured.allowDirty && session.dirty) {
				return hostFailure(
					'read',
					startedAt,
					{
						code: 'session_dirty',
						message:
							'Session has unsaved edits. Save the session first or pass allowDirty: true to materialize/publish unsaved changes.',
						sessionId: session.sessionId,
						revision: session.revision,
						lastSavedRevision: session.lastSavedRevision,
					},
					toSessionSnapshot(session),
					meta,
				);
			}
			if (session.uamFidelity === 'unsupported' || !session.readComplete) {
				const report = session.uamFidelityReport;
				const error: UamFidelityUnsupportedError = {
					code: 'uam_fidelity_unsupported',
					message: formatUamFidelityUnsupportedMessage(report),
					sessionId: session.sessionId,
					canonicalPathKey: session.canonicalPathKey,
					...(report ? { fidelityReport: structuredClone(report) } : {}),
				};
				return failure('read', startedAt, error, toSessionSnapshot(session), {
					...meta,
					diagnostics: createUamFidelityDiagnostics(report, error.message),
				});
			}
			const issues = validateUamProject(session.project);
			if (issues.length > 0) {
				const diagnostics = issues.map((issue) => ({
					code: 'materialize_validation_failed' as const,
					message: issue.message,
					severity: 'error' as const,
					path: issue.path,
					operationKind: 'materializeSession',
				}));
				return failure(
					'read',
					startedAt,
					{
						code: 'materialize_validation_failed',
						message: `UAM materialize validation failed with ${diagnostics.length} issue(s).`,
						sessionId: session.sessionId,
						canonicalPathKey: session.canonicalPathKey,
						issueCount: diagnostics.length,
						diagnostics,
					},
					toSessionSnapshot(session),
					{ ...meta, diagnostics },
				);
			}
			let document: ReturnType<typeof materializeUamProject>;
			try {
				document = materializeUamProject(session.project);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const diagnostics = [
					{
						code: 'materialize_validation_failed' as const,
						message,
						severity: 'error' as const,
						operationKind: 'materializeSession',
					},
				];
				return failure(
					'read',
					startedAt,
					{
						code: 'materialize_validation_failed',
						message,
						sessionId: session.sessionId,
						canonicalPathKey: session.canonicalPathKey,
						issueCount: 1,
						diagnostics,
					},
					toSessionSnapshot(session),
					{ ...meta, diagnostics },
				);
			}
			const isFileBacked = Boolean(session.fileSystem && !session.canonicalProjectPath.startsWith('memory://'));
			if (isFileBacked) {
				document.setProjectDir(session.canonicalProjectPath);
			}
			return success(
				'read',
				startedAt,
				{
					sessionId: session.sessionId,
					revision: session.revision,
					lastSavedRevision: session.lastSavedRevision,
					dirty: session.dirty,
					canonicalProjectPath: session.canonicalProjectPath,
					fairyPath: session.fairyPath,
					isFileBacked,
					document,
					project: cloneUamProjectSharingBytes(session.project),
					staleSourceFiles: [...session.pendingStaleSourceFiles.values()].map((entry) => ({ ...entry })),
				},
				meta,
			);
		});
	}

	public getSessionDirtySummary(
		input: GetBackendSessionDirtySummaryInput,
	): BackendResult<BackendSessionDirtySummary, SessionNotFoundError> {
		const startedAt = Date.now();
		const session = this.context.sessions.peek(input.sessionId);
		if (!session || session.closed) {
			return failure('read', startedAt, createSessionNotFoundError(input.sessionId));
		}
		return success('read', startedAt, computeSessionDirtySummary(session), {
			sessionId: session.sessionId,
			revision: session.revision,
		});
	}

	public async listResourceDigests(
		input: ListBackendResourceDigestsInput,
	): Promise<
		BackendResult<BackendResourceDigestsSnapshot, SessionNotFoundError | SessionReadError | SessionStaleReadError>
	> {
		const startedAt = Date.now();
		const session = this.context.sessions.get(input.sessionId);
		if (!session || session.closed) {
			return failure('read', startedAt, createSessionNotFoundError(input.sessionId));
		}
		return listSessionResourceDigests(session, input, startedAt);
	}

	public readResourceBytesBatch(
		input: ReadResourceBytesBatchInput,
	): BackendResult<
		BackendResourceBytesBatchSnapshot,
		SessionNotFoundError | SessionReadError | SessionStaleReadError
	> {
		const startedAt = Date.now();
		const session = this.context.sessions.get(input.sessionId);
		if (!session || session.closed) {
			return failure('read', startedAt, createSessionNotFoundError(input.sessionId));
		}
		const maxSingle = this.context.capabilities.read.resourceBytes.maxBytes;
		const defaultMaxTotal = Math.max(maxSingle * 8, 16 * 1024 * 1024);
		return readSessionResourceBytesBatch(session, input, defaultMaxTotal, maxSingle, startedAt);
	}

	public inspectResourceLocation(input: {
		sessionId: string;
		packageId: string;
		resourceId?: string;
	}): BackendResult<InspectedSessionResourceLocation, SessionNotFoundError | SessionReadError> {
		const startedAt = Date.now();
		const session = this.context.sessions.peek(input.sessionId);
		if (!session || session.closed) {
			return failure('read', startedAt, createSessionNotFoundError(input.sessionId));
		}
		return inspectSessionResourceLocation(session, input, startedAt);
	}
}
