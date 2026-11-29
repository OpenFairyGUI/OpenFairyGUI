import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BackendSessionLock } from './runtime/contracts.js';

const PROCESS_START_TIME = Math.trunc(Date.now() - process.uptime() * 1000);
/** A creator writes metadata right after creating the lock; an unwritten lock this old was left by a crash. */
const UNWRITTEN_LOCK_STALE_MS = 30_000;
const BRIEF_WRITE_WINDOW_MS = 500;
const PID_REUSE_TOLERANCE_MS = 2_000;
const MAX_ACQUIRE_ATTEMPTS = 6;

const inProcessQueues = new Map<string, Promise<void>>();

function serializeInProcess<T>(lockKey: string, action: () => Promise<T>): Promise<T> {
	const previous = inProcessQueues.get(lockKey) ?? Promise.resolve();
	const next = previous.catch(() => undefined).then(action);
	const settled = next.then(
		() => undefined,
		() => undefined,
	);
	inProcessQueues.set(lockKey, settled);
	void settled.then(() => {
		if (inProcessQueues.get(lockKey) === settled) inProcessQueues.delete(lockKey);
	});
	return next;
}

interface NodeLockMetadata {
	schemaVersion: 2 | 3;
	pid: number;
	processStartTime: number;
	hostname: string;
	token: string;
	createdAt?: string;
	host?: Record<string, unknown>;
}

/** Windows reports sharing violations and delete-pending files (scanners, concurrent unlinks) with these codes. */
function isTransientWindowsLockError(error: unknown): boolean {
	const code = (error as NodeJS.ErrnoException | null)?.code;
	return process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '');
}

async function retryLockIo<T>(operation: () => Promise<T>): Promise<T> {
	for (let attempt = 0; ; attempt++) {
		try {
			return await operation();
		} catch (error) {
			if (attempt >= 7 || !isTransientWindowsLockError(error)) throw error;
			await new Promise((resolve) => setTimeout(resolve, 10 * 2 ** attempt));
		}
	}
}

function parseLockMetadata(content: string): NodeLockMetadata | null {
	try {
		const value = JSON.parse(content) as Partial<NodeLockMetadata>;
		if (
			(value.schemaVersion !== 2 && value.schemaVersion !== 3) ||
			!Number.isSafeInteger(value.pid) ||
			value.pid! <= 0 ||
			!Number.isFinite(value.processStartTime) ||
			typeof value.hostname !== 'string' ||
			typeof value.token !== 'string' ||
			!/^[a-zA-Z0-9_-]+$/.test(value.token)
		)
			return null;
		return value as NodeLockMetadata;
	} catch {
		return null;
	}
}

function isUnwrittenLock(content: string): boolean {
	if (!content.trim()) return true;
	try {
		JSON.parse(content);
		return false;
	} catch {
		return true;
	}
}

function isProcessAlive(metadata: NodeLockMetadata): boolean {
	if (metadata.hostname !== os.hostname()) return true;
	try {
		process.kill(metadata.pid, 0);
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== 'ESRCH';
	}
	if (metadata.pid === process.pid) {
		return Math.abs(metadata.processStartTime - PROCESS_START_TIME) <= PID_REUSE_TOLERANCE_MS;
	}
	return true;
}

async function readLockFile(filePath: string): Promise<{ content: string; modifiedAt: number } | null> {
	try {
		const [content, stat] = await Promise.all([
			retryLockIo(() => fs.readFile(filePath, 'utf-8')),
			retryLockIo(() => fs.stat(filePath)),
		]);
		return { content, modifiedAt: stat.mtimeMs };
	} catch {
		return null;
	}
}

async function isLockEntryStale(filePath: string): Promise<boolean> {
	let before = await readLockFile(filePath);
	if (!before) return false;
	if (isUnwrittenLock(before.content) && Date.now() - before.modifiedAt < BRIEF_WRITE_WINDOW_MS) {
		await new Promise((resolve) => setTimeout(resolve, 25));
		before = (await readLockFile(filePath)) ?? before;
	}
	const metadata = parseLockMetadata(before.content);
	return metadata
		? !isProcessAlive(metadata)
		: isUnwrittenLock(before.content) && Date.now() - before.modifiedAt > UNWRITTEN_LOCK_STALE_MS;
}

/**
 * Serialize stale-lock recovery across processes with an ephemeral `O_EXCL` guard file
 * so a slow contender can never rename/unlink a newer owner's freshly created lock.
 */
async function recoverStaleLock(filePath: string): Promise<boolean> {
	if (!(await isLockEntryStale(filePath))) return false;
	const guardPath = `${filePath}.recover`;
	let guardHandle: fs.FileHandle | null = null;
	try {
		guardHandle = await retryLockIo(() =>
			fs.open(guardPath, fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY, 0o600),
		);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === 'EEXIST') {
			const stat = await fs.stat(guardPath).catch(() => null);
			if (stat && Date.now() - stat.mtimeMs > UNWRITTEN_LOCK_STALE_MS) {
				await fs.unlink(guardPath).catch(() => undefined);
			} else {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}
			// Another contender is handling or just finished recovery; retry acquisition only if lock is absent/stale.
			return !(await readLockFile(filePath)) || (await isLockEntryStale(filePath));
		}
		return false;
	}
	try {
		if (!(await isLockEntryStale(filePath))) return false;
		await retryLockIo(() => fs.unlink(filePath)).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== 'ENOENT') throw error;
		});
		return true;
	} finally {
		await guardHandle.close().catch(() => undefined);
		await retryLockIo(() => fs.unlink(guardPath)).catch(() => undefined);
	}
}

async function isHeldByLiveForeignOwner(filePath: string, token: string): Promise<boolean> {
	const current = await readLockFile(filePath);
	const metadata = current ? parseLockMetadata(current.content) : null;
	return !!metadata && metadata.token !== token && isProcessAlive(metadata);
}

async function createExclusiveLockFile(filePath: string, owner: NodeLockMetadata): Promise<void> {
	const payload = JSON.stringify(owner);
	await retryLockIo(async () => {
		const handle = await fs.open(filePath, fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY, 0o600);
		try {
			await handle.writeFile(payload, 'utf8');
		} catch (error) {
			await handle.close().catch(() => undefined);
			await fs.unlink(filePath).catch(() => undefined);
			throw error;
		}
		await handle.close();
	});
}

export async function acquireNodeSessionLock(filePath: string): Promise<BackendSessionLock> {
	const lockKey = path.resolve(filePath);
	return serializeInProcess(lockKey, async () => {
		const owner: NodeLockMetadata = {
			schemaVersion: 3,
			pid: process.pid,
			processStartTime: PROCESS_START_TIME,
			hostname: os.hostname(),
			token: randomUUID(),
			createdAt: new Date().toISOString(),
		};

		for (let attempt = 0; ; attempt++) {
			try {
				await createExclusiveLockFile(filePath, owner);
				break;
			} catch (error) {
				const code = (error as NodeJS.ErrnoException).code;
				if (isTransientWindowsLockError(error) && (await isHeldByLiveForeignOwner(filePath, owner.token))) {
					throw Object.assign(new Error(`Session lock is held by another process: ${filePath}`), {
						code: 'EEXIST',
						cause: error,
					});
				}
				if (code !== 'EEXIST' || attempt + 1 >= MAX_ACQUIRE_ATTEMPTS || !(await recoverStaleLock(filePath))) {
					throw error;
				}
			}
		}

		let released = false;
		const assertOwner = async (): Promise<NodeLockMetadata> => {
			const current = parseLockMetadata(await retryLockIo(() => fs.readFile(filePath, 'utf8')));
			if (!current || current.token !== owner.token) {
				throw new Error('Cannot release session lock: invalid or changed ownership metadata');
			}
			return current;
		};

		return {
			async writeMetadata(content): Promise<void> {
				await serializeInProcess(lockKey, async () => {
					const current = await assertOwner();
					let supplied: Record<string, unknown> = {};
					try {
						const value: unknown = JSON.parse(content);
						if (value && typeof value === 'object' && !Array.isArray(value)) {
							supplied = value as Record<string, unknown>;
						}
					} catch {
						/* Optional host metadata never changes ownership. */
					}
					const next: NodeLockMetadata = {
						...current,
						pid: owner.pid,
						processStartTime: owner.processStartTime,
						hostname: owner.hostname,
						token: owner.token,
						host: supplied,
					};
					const tempPath = `${filePath}.host-${owner.token}-${randomUUID()}`;
					try {
						await retryLockIo(() => fs.writeFile(tempPath, JSON.stringify(next), { flag: 'wx' }));
						await assertOwner();
						await retryLockIo(() => fs.rename(tempPath, filePath));
					} catch (error) {
						await fs.unlink(tempPath).catch(() => undefined);
						throw error;
					}
				});
			},
			async release(): Promise<void> {
				await serializeInProcess(lockKey, async () => {
					if (released) return;
					try {
						await assertOwner();
						await retryLockIo(() => fs.unlink(filePath));
					} catch (error) {
						if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
					}
					released = true;
				});
			},
		};
	});
}
