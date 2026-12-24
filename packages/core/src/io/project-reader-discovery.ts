import type { ProjectDiagnostic } from '../validation.js';
import type { FileSystem } from './file-system.js';
import type { ProjectReadOptions } from './project-io-contracts.js';

export function checkProjectReadAbort(options?: ProjectReadOptions): void {
	options?.signal?.throwIfAborted();
}

export function rethrowIfProjectReadAborted(error: unknown, options?: ProjectReadOptions): void {
	if (options?.signal?.aborted) {
		options.signal.throwIfAborted();
	}
	if (options?.shouldAbortOnError?.(error)) {
		throw error;
	}
}

type DirectoryProbe =
	| { kind: 'directory'; entries: string[] }
	| { kind: 'failure'; error: unknown; notDirectory: boolean; missing: boolean };

/** Probe results retain the original error; callers decide whether absence or a file is acceptable. */
export async function probeProjectDirectory(
	fs: Pick<FileSystem, 'readdir'>,
	path: string,
	readOptions?: ProjectReadOptions,
): Promise<DirectoryProbe> {
	checkProjectReadAbort(readOptions);
	try {
		return { kind: 'directory', entries: await fs.readdir(path) };
	} catch (error) {
		rethrowIfProjectReadAborted(error, readOptions);
		const failure = error as { code?: string; name?: string } | null;
		return {
			kind: 'failure',
			error,
			notDirectory: failure?.code === 'ENOTDIR' || failure?.name === 'TypeMismatchError',
			missing: failure?.code === 'ENOENT' || failure?.name === 'NotFoundError',
		};
	}
}

export async function readProjectDirectory(
	fs: Pick<FileSystem, 'readdir'>,
	path: string,
	options: {
		diagnostics?: ProjectDiagnostic[];
		optional?: boolean;
		probe?: boolean;
		readOptions?: ProjectReadOptions;
	} = {},
): Promise<string[] | null> {
	const result = await probeProjectDirectory(fs, path, options.readOptions);
	if (result.kind === 'directory') return result.entries;
	if (options.probe && result.notDirectory) return null;
	if (options.optional && result.missing) return [];
	const { error } = result;
	if (!options.diagnostics) throw error;
	options.diagnostics.push({
		severity: 'error',
		code: 'unreadable_source',
		path: 'packages',
		message: `Failed to enumerate project directory: ${error instanceof Error ? error.message : String(error)}`,
		sourcePath: path,
	});
	return null;
}

export async function readProjectSubdirectory(
	fs: Pick<FileSystem, 'readdir' | 'stat'>,
	path: string,
	diagnostics?: ProjectDiagnostic[],
	readOptions?: ProjectReadOptions,
): Promise<string[] | null> {
	checkProjectReadAbort(readOptions);
	if (fs.stat && !(await fs.stat(path)).isDirectory()) return null;
	return readProjectDirectory(fs, path, { diagnostics, probe: !fs.stat, readOptions });
}
