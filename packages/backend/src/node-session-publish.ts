import fs from 'node:fs/promises';
import path from 'node:path';
import type { Document } from '@openfairygui/core';
import type { UamAssetResource } from '@openfairygui/core/uam';
import {
	publishNode,
	type PublishNodeOptions,
	type PublishNodeResult,
	type PublishSourceBytesResolver,
} from '@openfairygui/functions/node';
import type { BackendResponseMeta } from './contracts.js';
import { normalizeComparablePath } from './path-policy.js';
import {
	captureBackendSessionForPublish,
	inspectBackendResourceLocation,
	type BackendFailure,
	type BackendResult,
	type BackendRuntime,
	type BackendSessionSnapshot,
	type BackendSuccess,
	type CapturedSessionPublishSnapshot,
	type MaterializeValidationFailedError,
	type SessionDirtyError,
	type SessionNotFoundError,
	type SessionReadError,
	type SessionStaleWriteError,
	type UamFidelityUnsupportedError,
} from './runtime.js';
import { createMeta, success } from './services/context.js';

const MEMORY_SESSION_ROOT = '/__openfairygui_memory__';
const MEMORY_SESSION_ASSETS_PATH = `${MEMORY_SESSION_ROOT}/assets`;

export interface MaterializeSessionDocumentInput {
	sessionId: string;
	expectedRevision: number;
	/**
	 * Allow materializing unsaved in-memory edits without saving the session first.
	 * Default: false.
	 */
	allowDirty?: boolean;
}

export interface MaterializedSessionDocument {
	sessionId: string;
	revision: number;
	lastSavedRevision: number;
	dirty: boolean;
	canonicalProjectPath: string;
	/** File-backed project's `<canonicalProjectPath>/assets` directory when the session is disk-backed. */
	assetsPath?: string;
	/** Detached FairyGUI `Document` materialized from the revision-pinned session state. */
	document: Document;
}

export interface PublishBackendSessionOptions extends Omit<PublishNodeOptions, 'document' | 'resolveSourceBytes'> {
	sessionId: string;
	expectedRevision: number;
	/**
	 * Allow publishing unsaved in-memory edits (including added, replaced, or deleted assets)
	 * directly from the session overlay without writing project files to disk.
	 * Default: false.
	 */
	allowDirty?: boolean;
}

export interface PublishBackendSessionResult extends PublishNodeResult {
	sessionId: string;
	revision: number;
	lastSavedRevision: number;
	dirty: boolean;
	canonicalProjectPath: string;
	output?: string;
}

export interface PublishBackendSessionFailedError {
	code: 'publish_failed';
	message: string;
	sessionId: string;
	revision: number;
	output?: string;
}

export type SessionDocumentCaptureFailure =
	| BackendFailure<
			| SessionNotFoundError
			| SessionStaleWriteError
			| UamFidelityUnsupportedError
			| MaterializeValidationFailedError
	  >
	| { ok: false; meta: BackendResponseMeta; error: SessionDirtyError; session?: BackendSessionSnapshot };

export type MaterializeSessionDocumentResult =
	| BackendSuccess<MaterializedSessionDocument>
	| SessionDocumentCaptureFailure;

export type PublishBackendSessionResponse =
	| BackendSuccess<PublishBackendSessionResult>
	| SessionDocumentCaptureFailure
	| {
			ok: false;
			meta: BackendResponseMeta;
			error: PublishBackendSessionFailedError;
			session?: BackendSessionSnapshot;
	  };

function isComparablePathContained(rootKey: string, targetKey: string): boolean {
	if (targetKey === rootKey) return true;
	const prefix = rootKey.endsWith('/') ? rootKey : `${rootKey}/`;
	return targetKey.startsWith(prefix);
}

function resolvePackageAssetsBasePath(basePath: string, branch: string): string {
	if (!branch) return basePath;
	const normalized = basePath.replace(/[/\\]+$/, '');
	if (/[\\/]assets$/i.test(normalized)) {
		return normalized.replace(/([\\/])assets$/i, `$1assets_${branch}`);
	}
	return `${normalized}_${branch}`;
}

function resolveAssetFileName(resource: UamAssetResource): string {
	if (resource.kind === 'image') {
		return resource.fileName || resource.name;
	}
	if (resource.kind === 'movieClip') {
		return resource.fileName || (/\.jta$/i.test(resource.name) ? resource.name : `${resource.name}.jta`);
	}
	if (resource.kind === 'font') {
		return resource.fileName || (/\.fnt$/i.test(resource.name) ? resource.name : `${resource.name}.fnt`);
	}
	return resource.file ?? ('fileName' in resource ? resource.fileName : undefined) ?? resource.name;
}

function createSessionSourceBytesResolver(
	snapshot: CapturedSessionPublishSnapshot,
	assetsPath: string,
): PublishSourceBytesResolver {
	const caseSensitive = process.platform !== 'win32';
	const memoryFiles = new Map<string, Uint8Array>();
	const deletedFiles = new Set<string>();
	const memoryRootKey = normalizeComparablePath(MEMORY_SESSION_ROOT, caseSensitive);

	for (const pkg of snapshot.project.packages) {
		for (const resource of pkg.resources) {
			if (resource.kind === 'component') continue;
			if (!(resource.sourceBytes instanceof Uint8Array)) continue;
			const fileName = resolveAssetFileName(resource);
			if (!fileName) continue;
			const baseDir = resolvePackageAssetsBasePath(assetsPath, resource.branch);
			const resourcePath = resource.path || '/';
			const rawPath = `${baseDir}/${pkg.name}${resourcePath}${fileName}`;
			memoryFiles.set(normalizeComparablePath(rawPath, caseSensitive), resource.sourceBytes);
		}
	}

	for (const stale of snapshot.staleSourceFiles) {
		const baseDir = resolvePackageAssetsBasePath(assetsPath, stale.branch);
		const resourcePath = stale.path || '/';
		const rawPath = `${baseDir}/${stale.packageName}${resourcePath}${stale.fileName}`;
		const key = normalizeComparablePath(rawPath, caseSensitive);
		if (!memoryFiles.has(key)) {
			deletedFiles.add(key);
		}
	}

	return (filePath: string): Uint8Array | null | undefined => {
		const key = normalizeComparablePath(filePath, caseSensitive);
		const memoryBytes = memoryFiles.get(key);
		if (memoryBytes) return memoryBytes;
		if (deletedFiles.has(key)) return null;
		if (!snapshot.isFileBacked && isComparablePathContained(memoryRootKey, key)) {
			return null;
		}
		return undefined;
	};
}

function createPublishFailure(
	startedAt: number,
	snapshot: CapturedSessionPublishSnapshot,
	message: string,
	output: string | undefined,
	session?: BackendSessionSnapshot,
): { ok: false; meta: BackendResponseMeta; error: PublishBackendSessionFailedError; session?: BackendSessionSnapshot } {
	const error: PublishBackendSessionFailedError = {
		code: 'publish_failed',
		message,
		sessionId: snapshot.sessionId,
		revision: snapshot.revision,
		...(output !== undefined ? { output } : {}),
	};
	return {
		ok: false,
		meta: createMeta('runtime', startedAt, {
			sessionId: snapshot.sessionId,
			revision: snapshot.revision,
			diagnostics: [{ code: 'publish_failed' as never, message, severity: 'error' }],
		}),
		error,
		...(session !== undefined ? { session } : {}),
	};
}

export interface ResolveBackendResourceDiskPathInput {
	sessionId: string;
	packageId: string;
	resourceId?: string;
}

export interface ResolvedBackendResourceDiskPath {
	sessionId: string;
	revision: number;
	canonicalProjectPath: string;
	isFileBacked: boolean;
	packageDir: string;
	filePath: string | null;
	existsOnDisk: boolean;
}

/**
 * Resolve the canonical on-disk directory or primary resource file path for an open session
 * using Backend's exact branch, package, folder, and file-name rules.
 */
export async function resolveBackendResourceDiskPath(
	runtime: BackendRuntime,
	input: ResolveBackendResourceDiskPathInput,
): Promise<BackendResult<ResolvedBackendResourceDiskPath, SessionNotFoundError | SessionReadError>> {
	const startedAt = Date.now();
	const inspected = inspectBackendResourceLocation(runtime, input);
	if (!inspected.ok) return inspected;
	const loc = inspected.data;
	const assetsRootName = loc.branch ? `assets_${loc.branch}` : 'assets';
	const packageDir = loc.isFileBacked
		? path.join(loc.canonicalProjectPath, assetsRootName, loc.packageName)
		: `${loc.canonicalProjectPath}/${assetsRootName}/${loc.packageName}`;
	let filePath: string | null = null;
	if (loc.resourceId !== undefined && loc.fileName) {
		const relSegments = (loc.resourcePath ?? '/').replace(/\\/g, '/').split('/').filter(Boolean);
		filePath = loc.isFileBacked
			? path.join(packageDir, ...relSegments, loc.fileName)
			: [packageDir, ...relSegments, loc.fileName].join('/');
	}
	let existsOnDisk = false;
	if (loc.isFileBacked) {
		const probeTarget = filePath ?? packageDir;
		existsOnDisk = await fs.stat(probeTarget).then(
			() => true,
			() => false,
		);
	}
	return success(
		'read',
		startedAt,
		{
			sessionId: loc.sessionId,
			revision: loc.revision,
			canonicalProjectPath: loc.canonicalProjectPath,
			isFileBacked: loc.isFileBacked,
			packageDir,
			filePath,
			existsOnDisk,
		},
		{ sessionId: loc.sessionId, revision: loc.revision },
	);
}

/**
 * Materialize an open session's revision-pinned state into a detached FairyGUI `Document`
 * without writing files to disk.
 *
 * By default refuses dirty sessions unless `allowDirty: true` is passed.
 */
export async function materializeSessionDocument(
	runtime: BackendRuntime,
	input: MaterializeSessionDocumentInput,
): Promise<MaterializeSessionDocumentResult> {
	const startedAt = Date.now();
	const captured = await captureBackendSessionForPublish(runtime, input);
	if (!captured.ok) return captured;
	const snapshot = captured.data;
	return success(
		'read',
		startedAt,
		{
			sessionId: snapshot.sessionId,
			revision: snapshot.revision,
			lastSavedRevision: snapshot.lastSavedRevision,
			dirty: snapshot.dirty,
			canonicalProjectPath: snapshot.canonicalProjectPath,
			...(snapshot.isFileBacked ? { assetsPath: path.join(snapshot.canonicalProjectPath, 'assets') } : {}),
			document: snapshot.document,
		},
		{ sessionId: snapshot.sessionId, revision: snapshot.revision },
	);
}

/**
 * Publish an open backend session directly from its revision-pinned in-memory state using
 * `@openfairygui/functions/node`'s `publishNode()` with an in-memory source-byte overlay.
 *
 * Safe defaults:
 * - `allowDirty`: `false` (save first, or pass `allowDirty: true` to publish unsaved edits & assets)
 * - `allowProjectPlugins`: `false` (skips `<projectDir>/plugins` unless explicitly enabled)
 * - `codeGeneration`: `false` (skips codegen emission unless explicitly enabled)
 *
 * The session snapshot is captured atomically before releasing the session operation queue so
 * heavy Sharp atlas packing does not block concurrent session reads.
 */
export async function publishBackendSession(
	runtime: BackendRuntime,
	options: PublishBackendSessionOptions,
): Promise<PublishBackendSessionResponse> {
	const startedAt = Date.now();
	const {
		sessionId,
		expectedRevision,
		allowDirty = false,
		assetsPath: configuredAssetsPath,
		allowProjectPlugins = false,
		codeGeneration = false,
		...publishOptions
	} = options;

	const captured = await captureBackendSessionForPublish(runtime, {
		sessionId,
		expectedRevision,
		allowDirty,
	});
	if (!captured.ok) return captured;

	const snapshot = captured.data;
	if (!snapshot.isFileBacked && !publishOptions.output) {
		const sessionState = runtime.getSession({ sessionId: snapshot.sessionId });
		return createPublishFailure(
			startedAt,
			snapshot,
			'publishBackendSession requires an explicit output directory for pure in-memory sessions.',
			publishOptions.output,
			sessionState.ok ? sessionState.data : undefined,
		);
	}
	if (!snapshot.isFileBacked && allowProjectPlugins) {
		const sessionState = runtime.getSession({ sessionId: snapshot.sessionId });
		return createPublishFailure(
			startedAt,
			snapshot,
			'publishBackendSession does not support allowProjectPlugins for pure in-memory sessions.',
			publishOptions.output,
			sessionState.ok ? sessionState.data : undefined,
		);
	}

	const effectiveAssetsPath =
		configuredAssetsPath ??
		(snapshot.isFileBacked ? path.join(snapshot.canonicalProjectPath, 'assets') : MEMORY_SESSION_ASSETS_PATH);
	const resolveSourceBytes = createSessionSourceBytesResolver(snapshot, effectiveAssetsPath);

	try {
		const published = await publishNode({
			...publishOptions,
			document: snapshot.document,
			assetsPath: effectiveAssetsPath,
			allowProjectPlugins,
			codeGeneration,
			resolveSourceBytes,
		});
		return success(
			'runtime',
			startedAt,
			{
				sessionId: snapshot.sessionId,
				revision: snapshot.revision,
				lastSavedRevision: snapshot.lastSavedRevision,
				dirty: snapshot.dirty,
				canonicalProjectPath: snapshot.canonicalProjectPath,
				...(publishOptions.output !== undefined ? { output: path.resolve(publishOptions.output) } : {}),
				files: published.files,
				...(published.codeFiles !== undefined ? { codeFiles: published.codeFiles } : {}),
				...(published.deletedCodeFiles !== undefined ? { deletedCodeFiles: published.deletedCodeFiles } : {}),
				...(published.codeEmitterId !== undefined ? { codeEmitterId: published.codeEmitterId } : {}),
				...(published.plugins !== undefined ? { plugins: published.plugins } : {}),
			},
			{ sessionId: snapshot.sessionId, revision: snapshot.revision },
		);
	} catch (error) {
		const sessionState = runtime.getSession({ sessionId: snapshot.sessionId });
		return createPublishFailure(
			startedAt,
			snapshot,
			error instanceof Error ? error.message : String(error),
			publishOptions.output,
			sessionState.ok ? sessionState.data : undefined,
		);
	}
}
