import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
	acquireNodeSessionLock,
	resolveNodeSessionLockConfig,
	resolveNodeSessionLockPath,
	type NodeBackendFileSystemOptions,
	type NodeSessionLockStrategy,
} from './node-session-lock.js';
import { resolveFairyPath } from './path-policy.js';
import {
	BACKEND_SCOPED_SAVE_MAX_SELECTORS,
	BackendRuntime,
	createBackendHostController,
	createBackendSessionCheckpoint,
	discardBackendSessionCheckpoint,
	disposeBackendRuntime,
	getBackendSessionDirtySummary,
	listBackendResourceDigests,
	listBackendSessionCheckpoints,
	listBackendSessions,
	ProjectWriteTransactionError,
	readBackendResourceBytesBatch,
	restoreBackendSessionCheckpoint,
	revertBackendSession,
	revertBackendSessionComponent,
	saveBackendSessionComponents,
	type BackendFileStat,
	type BackendFileSystem,
	type BackendHostAdapter,
	type BackendHostController,
	type BackendRuntimeOptions,
	type ProjectWriteTransactionResult,
} from './runtime.js';
import {
	materializeSessionDocument,
	publishBackendSession,
	resolveBackendResourceDiskPath,
	type MaterializedSessionDocument,
	type MaterializeSessionDocumentInput,
	type MaterializeSessionDocumentResult,
	type PublishBackendSessionFailedError,
	type PublishBackendSessionOptions,
	type PublishBackendSessionResponse,
	type PublishBackendSessionResult,
	type ResolveBackendResourceDiskPathInput,
	type ResolvedBackendResourceDiskPath,
	type SessionDocumentCaptureFailure,
} from './node-session-publish.js';

async function canonicalEntryName(parent: string, name: string): Promise<string> {
	const variant = name === name.toLowerCase() ? name.toUpperCase() : name.toLowerCase();
	if (variant === name) return name;
	const [target, alias] = await Promise.all([
		fs.stat(path.join(parent, name), { bigint: true }),
		fs.stat(path.join(parent, variant), { bigint: true }).catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return null;
			throw error;
		}),
	]);
	// A case variant that is missing or names another object proves this directory matches names exactly.
	if (!alias || alias.dev !== target.dev || alias.ino !== target.ino) return name;
	const entries = await fs.readdir(parent);
	if (entries.includes(name)) return name;
	for (const entry of entries) {
		if (entry.toLowerCase() !== name.toLowerCase()) continue;
		const candidate = await fs.stat(path.join(parent, entry), { bigint: true });
		if (candidate.dev === target.dev && candidate.ino === target.ino) return entry;
	}
	throw Object.assign(new Error('Unable to establish canonical path identity.'), { code: 'EACCES' });
}

async function canonicalExistingPath(filePath: string): Promise<string> {
	const resolved = await fs.realpath(filePath);
	// Windows realpath (GetFinalPathNameByHandleW) already reports the stored spelling of every component.
	if (process.platform === 'win32') return resolved;
	const { root } = path.parse(resolved);
	let canonical = root;
	for (const name of resolved.slice(root.length).split(path.sep)) {
		if (name) canonical = path.join(canonical, await canonicalEntryName(canonical, name));
	}
	return canonical;
}

async function retryWindowsRename(from: string, to: string): Promise<void> {
	for (let attempt = 0; ; attempt++) {
		try {
			await fs.rename(from, to);
			return;
		} catch (error) {
			const code = (error as NodeJS.ErrnoException | null)?.code;
			const transient = process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '');
			if (attempt >= 7 || !transient) throw error;
			await new Promise((resolve) => setTimeout(resolve, 10 * 2 ** attempt));
		}
	}
}

async function resolvePathThroughExistingAncestor(filePath: string): Promise<string> {
	const missing: string[] = [];
	let candidate = path.resolve(filePath);
	for (;;) {
		try {
			const resolved = await canonicalExistingPath(candidate);
			return path.join(resolved, ...missing);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
			// Reject dangling symlinks instead of treating them as missing regular paths.
			const linkStat = await fs.lstat(candidate).catch(() => null);
			if (linkStat?.isSymbolicLink()) {
				const linkError = new Error(
					`Symbolic links are not supported in project directories: ${candidate}`,
				) as Error & { code: string };
				linkError.code = 'ELOOP';
				throw linkError;
			}
			const parent = path.dirname(candidate);
			if (parent === candidate) return path.resolve(filePath);
			missing.unshift(path.basename(candidate));
			candidate = parent;
		}
	}
}

async function assertPathNotSymlink(filePath: string): Promise<void> {
	const stat = await fs.lstat(filePath).catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
		throw error;
	});
	if (stat?.isSymbolicLink()) {
		const error = new Error(`Symbolic links are not supported in project directories: ${filePath}`) as Error & {
			code: string;
		};
		error.code = 'ELOOP';
		throw error;
	}
}

async function pathExists(filePath: string): Promise<boolean> {
	return fs.stat(filePath).then(
		() => true,
		(error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return false;
			throw error;
		},
	);
}

function isProjectEntry(name: string): boolean {
	return name.endsWith('.fairy') || name === 'settings' || name === 'assets' || name.startsWith('assets_');
}

function isProjectEntryCaseInsensitive(name: string): boolean {
	const lower = name.toLowerCase();
	return lower.endsWith('.fairy') || lower === 'settings' || lower === 'assets' || lower.startsWith('assets_');
}

async function projectEntries(root: string): Promise<Set<string>> {
	const names = await fs.readdir(root);
	const owned = new Set(names.filter(isProjectEntry));
	for (const alias of names) {
		if (owned.has(alias) || !isProjectEntryCaseInsensitive(alias)) continue;
		const canonicalLower = alias.toLowerCase();
		let actual;
		try {
			actual = await fs.lstat(path.join(root, canonicalLower), { bigint: true });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
			throw error;
		}
		const entry = await fs.lstat(path.join(root, alias), { bigint: true });
		if (entry.dev === actual.dev && entry.ino === actual.ino) owned.add(alias);
	}
	return owned;
}

async function assertNoSymlinks(dirPath: string, projectRoot = false): Promise<void> {
	const owned = projectRoot ? await projectEntries(dirPath) : null;
	for (const entry of await fs.readdir(dirPath, { withFileTypes: true })) {
		if (owned && !owned.has(entry.name)) continue;
		const entryPath = path.join(dirPath, entry.name);
		if (entry.isSymbolicLink()) {
			const error = new Error(
				`Symbolic links are not supported in project directories: ${entryPath}`,
			) as Error & { code: string };
			error.code = 'ELOOP';
			throw error;
		}
		if (entry.isDirectory()) await assertNoSymlinks(entryPath);
	}
}

function createStagedNodeFileSystem(projectRoot: string, stagingRoot: string): BackendFileSystem {
	const { runProjectWriteTransaction: _, ...base } = createNodeBackendFileSystem();
	const translate = (filePath: string): string => {
		const relative = path.relative(projectRoot, path.resolve(filePath));
		if (
			relative === '..' ||
			relative.startsWith(`..${path.sep}`) ||
			path.isAbsolute(relative) ||
			(relative && !isProjectEntry(relative.split(path.sep)[0]!))
		) {
			const error = new Error(`Project path escapes the staged root: ${filePath}`) as Error & { code: string };
			error.code = 'EACCES';
			throw error;
		}
		return path.join(stagingRoot, relative);
	};
	return {
		...base,
		stat: (filePath) => fs.stat(translate(filePath)),
		async readdir(dirPath) {
			const entries = await fs.readdir(translate(dirPath), { withFileTypes: true });
			const symlink = entries.find((entry) => entry.isSymbolicLink());
			if (symlink) {
				const error = new Error(
					`Symbolic links are not supported in project directories: ${path.join(dirPath, symlink.name)}`,
				) as Error & { code: string };
				error.code = 'ELOOP';
				throw error;
			}
			return entries.map((entry) => entry.name);
		},
		readFile: (filePath) => fs.readFile(translate(filePath), 'utf-8'),
		async readFileRaw(filePath) {
			const buffer = await fs.readFile(translate(filePath));
			return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
		},
		writeFile: (filePath, content) => fs.writeFile(translate(filePath), content, 'utf-8'),
		writeFileRaw: (filePath, data) => fs.writeFile(translate(filePath), data),
		async mkdir(dirPath, options) {
			await fs.mkdir(translate(dirPath), { recursive: options?.recursive ?? false });
		},
		resolvePath: (filePath) => resolvePathThroughExistingAncestor(translate(filePath)),
		unlink: (filePath) => fs.unlink(translate(filePath)),
		rmdir: (dirPath) => fs.rmdir(translate(dirPath)),
	};
}

async function runNodeProjectWriteTransaction(
	projectRoot: string,
	write: (stagedFileSystem: BackendFileSystem) => Promise<void>,
): Promise<ProjectWriteTransactionResult> {
	const root = path.resolve(projectRoot);
	const parent = path.dirname(root);
	const name = path.basename(root);
	const staging = path.join(parent, `.${name}.save-${randomUUID()}`);
	const backup = path.join(parent, `.${name}.save-backup-${randomUUID()}`);
	const existed = await pathExists(root);
	const changes: Array<{ name: string; backedUp: boolean; installed: boolean }> = [];
	try {
		await fs.mkdir(staging, { recursive: true });
		await fs.mkdir(backup);
		const original = existed ? [...(await projectEntries(root))] : [];
		if (existed) {
			await assertNoSymlinks(root, true);
			for (const entry of original) {
				await fs.cp(path.join(root, entry), path.join(staging, entry), {
					recursive: true,
					errorOnExist: true,
					force: false,
				});
			}
			// Re-verify staging after copy so a TOCTOU symlink inserted between check and copy cannot escape.
			await assertNoSymlinks(staging, true);
		}
		await write(createStagedNodeFileSystem(root, staging));
		await assertNoSymlinks(root, true).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== 'ENOENT') throw error;
		});
		const entries = new Set([...original, ...(await fs.readdir(staging))]);
		if (!existed) await fs.mkdir(root, { recursive: true });
		try {
			for (const entry of entries) {
				const change = { name: entry, backedUp: false, installed: false };
				changes.push(change);
				if (await pathExists(path.join(root, entry))) {
					await retryWindowsRename(path.join(root, entry), path.join(backup, entry));
					change.backedUp = true;
				}
				if (await pathExists(path.join(staging, entry))) {
					await retryWindowsRename(path.join(staging, entry), path.join(root, entry));
					change.installed = true;
				}
			}
		} catch (commitError) {
			const errors: unknown[] = [commitError];
			for (const change of changes.reverse()) {
				try {
					if (change.installed)
						await retryWindowsRename(path.join(root, change.name), path.join(staging, change.name));
					if (change.backedUp)
						await retryWindowsRename(path.join(backup, change.name), path.join(root, change.name));
				} catch (error) {
					errors.push(error);
				}
			}
			if (errors.length > 1)
				throw new ProjectWriteTransactionError(
					new AggregateError(errors, 'Project commit and rollback both failed.'),
					true,
					[backup, staging],
				);
			if (!existed) await fs.rmdir(root).catch(() => undefined);
			throw commitError;
		}
	} catch (error) {
		if (ProjectWriteTransactionError.is(error)) throw error;
		await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
		await fs.rm(backup, { recursive: true, force: true }).catch(() => undefined);
		throw new ProjectWriteTransactionError(error, false);
	}
	const retainedBackupPaths: string[] = [];
	for (const directory of [backup, staging]) {
		try {
			await fs.rm(directory, { recursive: true, force: true });
		} catch {
			retainedBackupPaths.push(directory);
		}
	}
	return { retainedBackupPaths };
}

export function createNodeBackendFileSystem(options: NodeBackendFileSystemOptions = {}): BackendFileSystem {
	const lockConfig = resolveNodeSessionLockConfig(options);
	return {
		stat(filePath: string): Promise<BackendFileStat> {
			return fs.stat(filePath);
		},
		readdir(dirPath: string): Promise<string[]> {
			return fs.readdir(dirPath);
		},
		readFile(filePath: string): Promise<string> {
			return fs.readFile(filePath, 'utf-8');
		},
		async readFileRaw(filePath: string): Promise<Uint8Array> {
			const buffer = await fs.readFile(filePath);
			return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
		},
		async writeFile(filePath: string, content: string): Promise<void> {
			await assertPathNotSymlink(filePath);
			await fs.writeFile(filePath, content, 'utf-8');
		},
		async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
			await assertPathNotSymlink(filePath);
			await fs.writeFile(filePath, data);
		},
		async mkdir(dirPath: string, options?: { recursive?: boolean }): Promise<void> {
			await fs.mkdir(dirPath, { recursive: options?.recursive ?? false });
		},
		async resolvePath(filePath: string): Promise<string> {
			return resolvePathThroughExistingAncestor(filePath);
		},
		caseSensitivePaths: true,
		validateProjectRoot: (root) => assertNoSymlinks(root, true),
		getSessionLockPath(canonicalProjectPath: string): string {
			return resolveNodeSessionLockPath(canonicalProjectPath, lockConfig);
		},
		runProjectWriteTransaction: runNodeProjectWriteTransaction,
		acquireSessionLock: acquireNodeSessionLock,
		unlink(filePath: string): Promise<void> {
			return fs.unlink(filePath);
		},
		rmdir(dirPath: string): Promise<void> {
			return fs.rmdir(dirPath);
		},
		join(...paths: string[]): string {
			return path.join(...paths);
		},
		dirname(filePath: string): string {
			return path.dirname(filePath);
		},
		resolve(...paths: string[]): string {
			return path.resolve(...paths);
		},
	};
}

export function createNodeBackendHostAdapter(): BackendHostAdapter {
	return {
		lockMetadata(input) {
			return {
				canonicalPathKey: input.canonicalPathKey,
			};
		},
	};
}

export interface CreateNodeBackendRuntimeOptions extends BackendRuntimeOptions, NodeBackendFileSystemOptions {}

export function createNodeBackendRuntime(options: CreateNodeBackendRuntimeOptions = {}): BackendRuntime {
	const { lockStrategy, lockDir, ...runtimeOptions } = options;
	const fileSystem =
		runtimeOptions.fileSystem ??
		createNodeBackendFileSystem({
			...(lockStrategy !== undefined ? { lockStrategy } : {}),
			...(lockDir !== undefined ? { lockDir } : {}),
		});
	return new BackendRuntime({
		...runtimeOptions,
		fileSystem,
		host: runtimeOptions.host ?? createNodeBackendHostAdapter(),
	});
}

export interface NodeBackendHostController extends BackendHostController {
	materializeSessionDocument(input: MaterializeSessionDocumentInput): Promise<MaterializeSessionDocumentResult>;
	publishBackendSession(options: PublishBackendSessionOptions): Promise<PublishBackendSessionResponse>;
	resolveResourceDiskPath(
		input: ResolveBackendResourceDiskPathInput,
	): ReturnType<typeof resolveBackendResourceDiskPath>;
}

/** Create a unified Node host controller combining browser-safe and Node-only session helpers. */
export function createNodeBackendHostController(runtime: BackendRuntime): NodeBackendHostController {
	const base = createBackendHostController(runtime);
	return {
		...base,
		materializeSessionDocument: (input) => materializeSessionDocument(runtime, input),
		publishBackendSession: (options) => publishBackendSession(runtime, options),
		resolveResourceDiskPath: (input) => resolveBackendResourceDiskPath(runtime, input),
	};
}

export type {
	BackendFileStat,
	BackendFileSystem,
	BackendHostAdapter,
	BackendHostController,
	BackendMethodCallEvent,
	BackendResourceBytesBatchItem,
	BackendResourceBytesBatchSnapshot,
	BackendResourceDigestEntry,
	BackendResourceDigestsSnapshot,
	BackendRuntimeOptions,
	BackendSessionCheckpointSnapshot,
	BackendSessionDirtyPackageChange,
	BackendSessionDirtyResourceChange,
	BackendSessionDirtySummary,
	BackendSessionEvent,
	BackendSessionEventKind,
	BackendSessionLock,
	CheckpointDisabledError,
	CheckpointNotFoundError,
	CreateBackendSessionCheckpointInput,
	DiscardBackendSessionCheckpointInput,
	GetBackendSessionDirtySummaryInput,
	ListBackendResourceDigestsInput,
	ListBackendSessionCheckpointsInput,
	ReadResourceBytesBatchInput,
	RestoreBackendSessionCheckpointInput,
	RevertBackendSessionComponentInput,
	RevertBackendSessionInput,
	RevertComponentFailedError,
	RevertComponentFailureReason,
	SaveBackendSessionComponentsInput,
	SaveBackendSessionComponentsSnapshot,
	ScopedSaveFailedError,
	ScopedSaveFailureReason,
	SessionDirtyError,
} from './runtime.js';
export type {
	MaterializedSessionDocument,
	MaterializeSessionDocumentInput,
	MaterializeSessionDocumentResult,
	NodeBackendFileSystemOptions,
	NodeSessionLockStrategy,
	PublishBackendSessionFailedError,
	PublishBackendSessionOptions,
	PublishBackendSessionResponse,
	PublishBackendSessionResult,
	ResolveBackendResourceDiskPathInput,
	ResolvedBackendResourceDiskPath,
	SessionDocumentCaptureFailure,
};
export {
	BACKEND_SCOPED_SAVE_MAX_SELECTORS,
	BackendRuntime,
	createBackendHostController,
	createBackendSessionCheckpoint,
	discardBackendSessionCheckpoint,
	disposeBackendRuntime,
	getBackendSessionDirtySummary,
	listBackendResourceDigests,
	listBackendSessionCheckpoints,
	listBackendSessions,
	materializeSessionDocument,
	publishBackendSession,
	readBackendResourceBytesBatch,
	resolveBackendResourceDiskPath,
	restoreBackendSessionCheckpoint,
	revertBackendSession,
	revertBackendSessionComponent,
	saveBackendSessionComponents,
};

/** Resolve a CLI/SDK project input using the same rules as Node sessions. */
export function resolveNodeFairyPath(input: string): Promise<string> {
	return resolveFairyPath(createNodeBackendFileSystem(), input);
}
