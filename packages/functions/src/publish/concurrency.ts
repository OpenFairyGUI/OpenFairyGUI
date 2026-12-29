export type PublishProgressPhase = 'prepare' | 'decode' | 'pack' | 'encode' | 'binary' | 'codegen';

export interface PublishProgressEvent {
	phase: PublishProgressPhase;
	packageName?: string;
	completed: number;
	total: number;
}

export class PublishAbortedError extends Error {
	public readonly reason: unknown;

	public constructor(reason?: unknown) {
		const detail =
			reason instanceof Error
				? reason.message
				: typeof reason === 'string' && reason.trim()
					? reason.trim()
					: 'Publish aborted by AbortSignal.';
		super(detail, reason instanceof Error ? { cause: reason } : undefined);
		this.name = 'PublishAbortedError';
		this.reason = reason;
	}
}

export function throwIfPublishAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw new PublishAbortedError(signal.reason);
	}
}

export function findErrorInCauseChain<T>(error: unknown, predicate: (value: unknown) => value is T): T | null {
	const seen = new Set<unknown>();
	let current: unknown = error;
	while (current !== undefined && current !== null && !seen.has(current)) {
		seen.add(current);
		if (predicate(current)) return current;
		if (typeof current === 'object' && 'cause' in current) {
			current = (current as { cause?: unknown }).cause;
		} else {
			break;
		}
	}
	return null;
}

export function isPublishAbortedError(error: unknown, signal?: AbortSignal): boolean {
	if (signal?.aborted) return true;
	return (
		findErrorInCauseChain(
			error,
			(value): value is PublishAbortedError =>
				value instanceof PublishAbortedError || (value instanceof Error && value.name === 'AbortError'),
		) !== null
	);
}

export function normalizePublishConcurrency(value: number | undefined, defaultValue = 1, max = 8): number {
	if (value === undefined || !Number.isFinite(value)) return defaultValue;
	const truncated = Math.trunc(value);
	if (truncated <= 1) return 1;
	return Math.min(max, truncated);
}

export const DEFAULT_BROWSER_DECODE_MEMORY_BUDGET_BYTES = 64 * 1024 * 1024;

/**
 * Executes async publish tasks with bounded concurrency, optional decoded-byte
 * budget throttling, AbortSignal cancellation, and deterministic result ordering.
 */
export async function mapPublishWithConcurrency<T, R>(
	items: readonly T[],
	options: {
		concurrency?: number;
		signal?: AbortSignal;
		maxInFlightBytes?: number;
		estimateBytes?: (item: T) => number;
		onItemComplete?: (completed: number, total: number) => void;
	},
	worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
	throwIfPublishAborted(options.signal);
	const limit = normalizePublishConcurrency(options.concurrency);
	const results = new Array<R>(items.length);
	if (items.length === 0) return results;

	if (limit === 1 || items.length === 1) {
		for (let index = 0; index < items.length; index += 1) {
			throwIfPublishAborted(options.signal);
			results[index] = await worker(items[index]!, index);
			throwIfPublishAborted(options.signal);
			options.onItemComplete?.(index + 1, items.length);
		}
		return results;
	}

	const maxBytes = options.maxInFlightBytes ?? DEFAULT_BROWSER_DECODE_MEMORY_BUDGET_BYTES;
	let inFlightBytes = 0;
	let activeCount = 0;
	const budgetWaiters: Array<() => void> = [];
	const wakeWaiters = (): void => {
		while (budgetWaiters.length > 0) {
			budgetWaiters.shift()!();
		}
	};

	const acquireBudget = async (bytes: number, onAcquired: () => void): Promise<void> => {
		// Always allow at least one active task so a single large image never deadlocks.
		// Reserve both the active slot and its byte estimate synchronously before returning
		// so concurrently spawned workers cannot all observe activeCount === 0 and bypass maxBytes.
		while (options.estimateBytes && bytes > 0 && activeCount > 0 && inFlightBytes + bytes > maxBytes) {
			await new Promise<void>((resolve) => {
				budgetWaiters.push(resolve);
			});
			throwIfPublishAborted(options.signal);
		}
		activeCount += 1;
		if (options.estimateBytes && bytes > 0) {
			inFlightBytes += bytes;
		}
		onAcquired();
	};

	const releaseBudget = (bytes: number): void => {
		activeCount = Math.max(0, activeCount - 1);
		if (options.estimateBytes && bytes > 0) {
			inFlightBytes = Math.max(0, inFlightBytes - bytes);
		}
		wakeWaiters();
	};

	let nextIndex = 0;
	let completedCount = 0;
	let hasError = false;
	let earliestErrorIndex = Number.POSITIVE_INFINITY;
	let earliestError: unknown;
	const workerCount = Math.min(limit, items.length);

	const runWorker = async (): Promise<void> => {
		while (!hasError && !options.signal?.aborted) {
			const index = nextIndex;
			if (index >= items.length) return;
			nextIndex += 1;
			const item = items[index]!;
			const estimatedBytes = options.estimateBytes ? Math.max(0, options.estimateBytes(item)) : 0;
			let budgetAcquired = false;
			try {
				throwIfPublishAborted(options.signal);
				await acquireBudget(estimatedBytes, () => {
					budgetAcquired = true;
				});
				results[index] = await worker(item, index);
				completedCount += 1;
				if (!hasError && !options.signal?.aborted) {
					options.onItemComplete?.(completedCount, items.length);
				}
			} catch (error) {
				hasError = true;
				if (index < earliestErrorIndex) {
					earliestErrorIndex = index;
					earliestError = error;
				}
				return;
			} finally {
				if (budgetAcquired) {
					releaseBudget(estimatedBytes);
				}
			}
		}
	};

	options.signal?.addEventListener('abort', wakeWaiters, { once: true });
	try {
		await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
	} finally {
		options.signal?.removeEventListener('abort', wakeWaiters);
	}
	throwIfPublishAborted(options.signal);
	if (hasError) throw earliestError;
	return results;
}
