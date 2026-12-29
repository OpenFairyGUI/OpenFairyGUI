import type { Document } from '@openfairygui/core';
import {
	type FileSystem,
	type ProjectBranchDirectory,
	type ProjectComponentWriteSelector,
	type ProjectIncrementalWritePlan,
	type ProjectSourceFile,
	ProjectWriter,
} from '@openfairygui/core/project-io';
import type { BackendMessage } from '../contracts.js';
import type { BackendFileSystem } from '../runtime.js';
import { ProjectWriteTransactionError } from '../runtime/contracts.js';
import { assertProjectPathContained } from '../path-policy.js';

function createWriterFileSystem(
	fileSystem: BackendFileSystem,
	projectRoot: string,
	writtenPaths: string[],
	deletedPaths: string[],
	committedPaths: string[],
	failedPaths: string[],
): FileSystem {
	const contained = async <T>(targetPath: string, operation: () => Promise<T>): Promise<T> => {
		await assertProjectPathContained(fileSystem, projectRoot, targetPath);
		return operation();
	};
	async function trackMutation<T>(
		targetPath: string,
		kind: 'write' | 'unlink' | 'rmdir',
		operation: () => Promise<T>,
	): Promise<T> {
		try {
			const result = await contained(targetPath, operation);
			committedPaths.push(targetPath);
			if (kind === 'write') writtenPaths.push(targetPath);
			else if (kind === 'unlink') deletedPaths.push(targetPath);
			return result;
		} catch (error) {
			failedPaths.push(targetPath);
			throw error;
		}
	}

	return {
		resolvePath: (path) => contained(path, () => fileSystem.resolvePath(path)),
		readFile: (path) => contained(path, () => fileSystem.readFile(path)),
		readFileRaw: (path) => contained(path, () => fileSystem.readFileRaw(path)),
		writeFile: (path, content) =>
			trackMutation(path, 'write', async () => {
				await fileSystem.mkdir(fileSystem.dirname(path), { recursive: true });
				await fileSystem.writeFile(path, content);
			}),
		writeFileRaw: (path, data) =>
			trackMutation(path, 'write', async () => {
				await fileSystem.mkdir(fileSystem.dirname(path), { recursive: true });
				await fileSystem.writeFileRaw(path, data);
			}),
		mkdir: (path) => contained(path, () => fileSystem.mkdir(path, { recursive: true })),
		readdir: (path) => contained(path, () => fileSystem.readdir(path)),
		async exists(path): Promise<boolean> {
			await assertProjectPathContained(fileSystem, projectRoot, path);
			if (
				'exists' in fileSystem &&
				typeof (fileSystem as { exists?: (p: string) => Promise<boolean> }).exists === 'function'
			) {
				return (fileSystem as { exists: (p: string) => Promise<boolean> }).exists(path);
			}
			try {
				await fileSystem.stat(path);
				return true;
			} catch (error) {
				const code =
					typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
				const name = error instanceof Error ? error.name : undefined;
				if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'NotFoundError' || name === 'NotFoundError') {
					return false;
				}
				throw error;
			}
		},
		join: (...paths) => fileSystem.join(...paths),
		dirname: (path) => fileSystem.dirname(path),
		unlink: (path) => trackMutation(path, 'unlink', () => fileSystem.unlink(path)),
		rmdir: (path) => trackMutation(path, 'rmdir', () => fileSystem.rmdir(path)),
	};
}

export async function writeSessionProject(input: {
	fileSystem: BackendFileSystem;
	document: Document;
	fairyPath: string;
	staleSourceFiles: ProjectSourceFile[];
	staleResourceFolders: import('@openfairygui/core/project-io').ProjectResourceFolder[];
	staleBranchDirectories: ProjectBranchDirectory[];
	incremental?: ProjectIncrementalWritePlan;
	writtenPaths: string[];
	deletedPaths?: string[];
	committedPaths?: string[];
	failedPaths: string[];
}): Promise<BackendMessage[]> {
	const projectRoot = input.fileSystem.dirname(input.fairyPath);
	const deletedPaths = input.deletedPaths ?? [];
	const committedPaths = input.committedPaths ?? [];
	const write = async (fileSystem: BackendFileSystem): Promise<void> => {
		const writer = new ProjectWriter(
			createWriterFileSystem(
				fileSystem,
				projectRoot,
				input.writtenPaths,
				deletedPaths,
				committedPaths,
				input.failedPaths,
			),
		);
		await writer.write(input.document, input.fairyPath, {
			staleSourceFiles: input.staleSourceFiles,
			staleResourceFolders: input.staleResourceFolders,
			staleBranchDirectories: input.staleBranchDirectories,
			...(input.incremental ? { incremental: input.incremental } : {}),
		});
	};

	if (!input.fileSystem.runProjectWriteTransaction) {
		await write(input.fileSystem);
		return [];
	}
	try {
		const result = await input.fileSystem.runProjectWriteTransaction(projectRoot, write);
		return (result.retainedBackupPaths ?? []).map((backupPath) => ({
			code: 'save_backup_retained',
			message: `The project was saved, but the previous project copy could not be removed: ${backupPath}`,
		}));
	} catch (error) {
		if (ProjectWriteTransactionError.is(error) && !error.diskMayBePartiallyUpdated) {
			input.writtenPaths.length = 0;
			deletedPaths.length = 0;
			committedPaths.length = 0;
		}
		throw error;
	}
}

export interface PlannedComponentXmlWrite {
	targetPath: string;
	content: string;
}

export class ScopedSaveStorageSyncError extends Error {
	public constructor(message: string) {
		super(message);
		this.name = 'ScopedSaveStorageSyncError';
	}
}

export class ScopedSaveWriteError extends Error {
	public constructor(
		message: string,
		public readonly committedPaths: string[],
		public readonly failedPaths: string[],
		public readonly diskMayBePartiallyUpdated: boolean,
	) {
		super(message);
		this.name = 'ScopedSaveWriteError';
	}
}

function createComponentCaptureFileSystem(
	hostFileSystem: Pick<BackendFileSystem, 'join' | 'dirname'>,
	captured: Map<string, string>,
): FileSystem {
	return {
		async readFile(filePath: string): Promise<string> {
			const content = captured.get(filePath);
			if (content === undefined) throw new Error(`Captured file not found: ${filePath}`);
			return content;
		},
		async readFileRaw(): Promise<Uint8Array> {
			throw new Error('Unexpected binary read during component XML capture.');
		},
		async writeFile(filePath: string, content: string): Promise<void> {
			captured.set(filePath, content);
		},
		async writeFileRaw(): Promise<void> {
			throw new Error('Unexpected binary write during component XML capture.');
		},
		async mkdir(): Promise<void> {
			// No-op in memory capture.
		},
		async readdir(): Promise<string[]> {
			return [];
		},
		async exists(filePath: string): Promise<boolean> {
			return captured.has(filePath);
		},
		join: (...paths: string[]) => hostFileSystem.join(...paths),
		dirname: (filePath: string) => hostFileSystem.dirname(filePath),
	};
}

/**
 * Render only the selected component XML payloads into memory using `ProjectWriter.writeComponents()`
 * so all path planning, collision checks, and XML assertions run before touching storage.
 */
export async function renderSessionComponentsXml(input: {
	fileSystem: Pick<BackendFileSystem, 'join' | 'dirname'>;
	document: Document;
	fairyPath: string;
	selectors: readonly ProjectComponentWriteSelector[];
}): Promise<PlannedComponentXmlWrite[]> {
	const captured = new Map<string, string>();
	const writer = new ProjectWriter(createComponentCaptureFileSystem(input.fileSystem, captured));
	const targetPaths = await writer.writeComponents(input.document, input.fairyPath, input.selectors);
	return targetPaths.map((targetPath) => {
		const content = captured.get(targetPath);
		if (content === undefined) {
			throw new Error(`ProjectWriter.writeComponents did not produce content for ${targetPath}.`);
		}
		return { targetPath, content };
	});
}

async function assertExistingRegularFile(
	fileSystem: BackendFileSystem,
	filePath: string,
	label: string,
): Promise<void> {
	let stat;
	try {
		stat = await fileSystem.stat(filePath);
	} catch (error) {
		const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
		const name = error instanceof Error ? error.name : undefined;
		if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'NotFoundError' || name === 'NotFoundError') {
			throw new ScopedSaveStorageSyncError(
				`Expected existing ${label} at "${filePath}" on storage; run saveSession to synchronize full project state.`,
			);
		}
		throw error;
	}
	if (!stat.isFile()) {
		throw new ScopedSaveStorageSyncError(`Expected ${label} at "${filePath}" to be a regular file.`);
	}
}

/**
 * Write only pre-rendered component XML files directly to bound storage after verifying
 * project containment, symlink safety, and on-disk baseline file presence.
 * On multi-file write failure, attempts to restore previously modified XML files from pre-write snapshots.
 */
export async function writeSessionComponents(input: {
	fileSystem: BackendFileSystem;
	projectRoot: string;
	fairyPath: string;
	plannedWrites: readonly PlannedComponentXmlWrite[];
}): Promise<string[]> {
	const { fileSystem, projectRoot, fairyPath, plannedWrites } = input;
	await fileSystem.validateProjectRoot?.(projectRoot);
	await assertProjectPathContained(fileSystem, projectRoot, fairyPath);
	for (const entry of plannedWrites) {
		await assertProjectPathContained(fileSystem, projectRoot, entry.targetPath);
	}
	await assertExistingRegularFile(fileSystem, fairyPath, 'project file');

	const previousContents = new Map<string, string>();
	for (const entry of plannedWrites) {
		await assertExistingRegularFile(fileSystem, entry.targetPath, 'component XML file');
		previousContents.set(entry.targetPath, await fileSystem.readFile(entry.targetPath));
	}

	const writtenPaths: string[] = [];
	for (const entry of plannedWrites) {
		try {
			await fileSystem.writeFile(entry.targetPath, entry.content);
			writtenPaths.push(entry.targetPath);
		} catch (error) {
			const unrecoveredPaths: string[] = [];
			for (const committedPath of [...writtenPaths].reverse()) {
				const previous = previousContents.get(committedPath);
				if (previous === undefined) {
					unrecoveredPaths.push(committedPath);
					continue;
				}
				try {
					await fileSystem.writeFile(committedPath, previous);
				} catch {
					unrecoveredPaths.push(committedPath);
				}
			}
			const message = error instanceof Error ? error.message : String(error);
			throw new ScopedSaveWriteError(message, unrecoveredPaths, [entry.targetPath], true);
		}
	}
	return writtenPaths;
}
