import {
	BACKEND_CAPABILITY_SCHEMA_VERSION,
	BACKEND_CONTRACT_VERSION,
	type BackendDiagnostic,
	type BackendMessage,
	type BackendResponseMeta,
	type BackendStage,
} from '../contracts.js';
import { enrichBackendDiagnostic } from '../diagnostics.js';
import type { SessionRegistry } from './session-registry.js';
import type {
	BackendCapabilities,
	BackendError,
	BackendFailure,
	BackendFileSystem,
	BackendHostAdapter,
	BackendSessionEvent,
	BackendSessionEventKind,
	BackendSessionLock,
	BackendSessionSnapshot,
	BackendSuccess,
} from '../runtime/contracts.js';

export interface BackendSessionCheckpointRecord {
	readonly checkpointId: string;
	readonly revision: number;
	readonly dirty: boolean;
	readonly saveEpoch: number;
	readonly createdAt: string;
	readonly label?: string;
	readonly project: import('@openfairygui/core/uam').UamProject;
	readonly readDiagnostics: import('@openfairygui/core').ProjectDiagnostic[];
	readonly readComplete: boolean;
	readonly uamFidelity: 'full' | 'unsupported';
	readonly uamFidelityReport?: import('../runtime/contracts.js').UamFidelityReport;
	readonly pendingStaleSourceFiles: Map<string, import('@openfairygui/core/project-io').ProjectSourceFile>;
	readonly pendingStaleResourceFolders: Map<string, import('@openfairygui/core/project-io').ProjectResourceFolder>;
	readonly pendingStaleBranchDirectories: Map<string, import('@openfairygui/core/project-io').ProjectBranchDirectory>;
}

export interface BackendSessionState {
	readonly sessionId: string;
	readonly fairyPath: string;
	readonly canonicalProjectPath: string;
	readonly canonicalPathKey: string;
	readonly lockFilePath: string;
	sessionLock: BackendSessionLock | null;
	fileSystem?: BackendFileSystem;
	project: import('@openfairygui/core/uam').UamProject;
	/** Clean baseline snapshot captured on open, save, or revert (sharing immutable sourceBytes refs). */
	cleanBaselineProject: import('@openfairygui/core/uam').UamProject;
	/** True only when storage at `fairyPath` has been synchronized with `cleanBaselineProject` via open, save, materialize, or revert. */
	storageBaselineSynced: boolean;
	readDiagnostics: import('@openfairygui/core').ProjectDiagnostic[];
	readComplete: boolean;
	uamFidelity: 'full' | 'unsupported';
	uamFidelityReport?: import('../runtime/contracts.js').UamFidelityReport;
	revision: number;
	lastSavedRevision: number;
	/** Monotonic counter incremented whenever disk/storage state is saved or reloaded. */
	saveEpoch: number;
	/** Bounded FIFO list of in-session checkpoints sharing immutable asset sourceBytes references. */
	checkpoints: BackendSessionCheckpointRecord[];
	/** Package-controlled files deferred until a successful replacement project write. */
	pendingStaleSourceFiles: Map<string, import('@openfairygui/core/project-io').ProjectSourceFile>;
	/** Empty resource directories deferred until a successful replacement project write. */
	pendingStaleResourceFolders: Map<string, import('@openfairygui/core/project-io').ProjectResourceFolder>;
	/** Removed package-branch and root-branch directories deferred until controlled files are replaced. */
	pendingStaleBranchDirectories: Map<string, import('@openfairygui/core/project-io').ProjectBranchDirectory>;
	dirty: boolean;
	lockHeld: boolean;
	closed: boolean;
}

export interface BackendContext {
	fileSystem?: BackendFileSystem;
	host?: BackendHostAdapter;
	allowedProjectRoots?: readonly string[];
	componentExtensions?: import('@openfairygui/core/uam').UamComponentExtensionRegistryInput;
	capabilities: BackendCapabilities;
	sessions: SessionRegistry;
	onSessionEvent?: (event: BackendSessionEvent) => void;
	maxSessionCheckpoints: number;
}

/** Clone UAM model metadata while sharing immutable primary `sourceBytes` Uint8Array buffers by reference. */
export function cloneUamProjectSharingBytes(
	project: import('@openfairygui/core/uam').UamProject,
): import('@openfairygui/core/uam').UamProject {
	return {
		projectId: project.projectId,
		projectType: project.projectType,
		version: project.version,
		branches: [...project.branches],
		settings: structuredClone(project.settings),
		packages: project.packages.map((pkg) => ({
			id: pkg.id,
			name: pkg.name,
			compressPNG: pkg.compressPNG,
			jpegQuality: pkg.jpegQuality,
			publish: pkg.publish ? structuredClone(pkg.publish) : null,
			branchNames: [...pkg.branchNames],
			folders: structuredClone(pkg.folders),
			resources: pkg.resources.map((resource) => {
				if (resource.kind === 'component') return structuredClone(resource);
				const { sourceBytes, ...rest } = resource;
				const cloned = structuredClone(rest);
				return sourceBytes instanceof Uint8Array
					? ({ ...cloned, sourceBytes } as typeof resource)
					: sourceBytes === null
						? ({ ...cloned, sourceBytes: null } as typeof resource)
						: (cloned as typeof resource);
			}),
		})),
	};
}

/** Notify an in-process host observer with a detached snapshot while isolating callback errors. */
export function emitSessionEvent(
	context: Pick<BackendContext, 'onSessionEvent'>,
	kind: BackendSessionEventKind,
	session: Pick<
		BackendSessionState,
		'sessionId' | 'canonicalProjectPath' | 'revision' | 'lastSavedRevision' | 'dirty' | 'lockHeld'
	>,
	extra?: {
		checkpointId?: string;
		componentSelector?: import('@openfairygui/core/uam').UamComponentSelector;
		componentSelectors?: readonly import('@openfairygui/core/uam').UamComponentSelector[];
	},
): void {
	const listener = context.onSessionEvent;
	if (!listener) return;
	const event: BackendSessionEvent = {
		kind,
		sessionId: session.sessionId,
		canonicalProjectPath: session.canonicalProjectPath,
		revision: session.revision,
		lastSavedRevision: session.lastSavedRevision,
		dirty: session.dirty,
		lockHeld: session.lockHeld,
		...(extra?.checkpointId !== undefined ? { checkpointId: extra.checkpointId } : {}),
		...(extra?.componentSelector !== undefined
			? {
					componentSelector: {
						packageId: extra.componentSelector.packageId,
						componentResourceId: extra.componentSelector.componentResourceId,
					},
				}
			: {}),
		...(extra?.componentSelectors !== undefined
			? {
					componentSelectors: extra.componentSelectors.map((selector) => ({
						packageId: selector.packageId,
						componentResourceId: selector.componentResourceId,
					})),
				}
			: {}),
	};
	try {
		listener(event);
	} catch {
		// Host observer failures must never interrupt session state commits or lock release.
	}
}

/** Borrowed data is read-only, including nested arrays and primary resource bytes. */
export type ReadonlyData<T> = unknown extends T
	? T
	: T extends Uint8Array
		? Readonly<Pick<Uint8Array, 'length' | 'byteLength' | typeof Symbol.iterator>> & {
				readonly [index: number]: number;
			}
		: { readonly [K in keyof T]: ReadonlyData<T[K]> };

export type SessionReadView = ReadonlyData<
	Pick<
		BackendSessionState,
		| 'sessionId'
		| 'canonicalProjectPath'
		| 'canonicalPathKey'
		| 'project'
		| 'readDiagnostics'
		| 'readComplete'
		| 'uamFidelity'
		| 'uamFidelityReport'
		| 'revision'
		| 'lastSavedRevision'
		| 'dirty'
		| 'lockHeld'
		| 'closed'
	>
>;
export type SessionLookup = (sessionId: string) => SessionReadView | undefined;

/** Borrow without copying the entire project before a read has checked its response budget. */
export function readView<T>(value: T): ReadonlyData<T> {
	return value as ReadonlyData<T>;
}

/** A detached copy is writable again; this is the only conversion from a borrowed read view. */
export function cloneReadData<T>(value: ReadonlyData<T>): T {
	return structuredClone(value) as T;
}

function diagnosticFromError(error: BackendError): BackendDiagnostic {
	return {
		code: error.code,
		message: error.message,
		severity: 'error',
	};
}

function randomId(): string {
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createMeta(
	stage: BackendStage,
	startedAt: number,
	options?: {
		requestId?: string;
		sessionId?: string;
		revision?: number;
		warnings?: BackendMessage[];
		diagnostics?: BackendDiagnostic[];
	},
): BackendResponseMeta {
	return {
		requestId: options?.requestId ?? randomId(),
		sessionId: options?.sessionId,
		revision: options?.revision,
		durationMs: Math.max(0, Date.now() - startedAt),
		warnings: options?.warnings ?? [],
		diagnostics: (options?.diagnostics ?? []).map((entry) => enrichBackendDiagnostic(entry, options?.sessionId)),
		stage,
		contractVersion: BACKEND_CONTRACT_VERSION,
		capabilitySchemaVersion: BACKEND_CAPABILITY_SCHEMA_VERSION,
	};
}

export function success<T>(
	stage: BackendStage,
	startedAt: number,
	data: T,
	options?: {
		requestId?: string;
		sessionId?: string;
		revision?: number;
		warnings?: BackendMessage[];
		diagnostics?: BackendDiagnostic[];
	},
): BackendSuccess<T> {
	return {
		ok: true,
		meta: createMeta(stage, startedAt, options),
		data,
	};
}

export function failure<E extends BackendError>(
	stage: BackendStage,
	startedAt: number,
	error: E,
	session?: BackendSessionSnapshot,
	options?: {
		requestId?: string;
		sessionId?: string;
		revision?: number;
		warnings?: BackendMessage[];
		diagnostics?: BackendDiagnostic[];
	},
): BackendFailure<E> {
	const diagnostics = options?.diagnostics ?? [diagnosticFromError(error)];
	return {
		ok: false,
		meta: createMeta(stage, startedAt, { ...options, diagnostics }),
		error,
		session,
	};
}
