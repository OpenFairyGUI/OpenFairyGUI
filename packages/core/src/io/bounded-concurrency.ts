export function normalizeIoConcurrency(value: number | undefined, defaultValue = 1, max = 16): number {
	if (value === undefined || !Number.isFinite(value)) return defaultValue;
	const truncated = Math.trunc(value);
	if (truncated <= 1) return 1;
	return Math.min(max, truncated);
}

/**
 * Runs an async worker over `items` with bounded concurrency while preserving
 * result index order and deterministic earliest-index error reporting.
 * Always waits for all started in-flight workers to settle before rejecting.
 */
export async function mapWithBoundedConcurrency<T, R>(
	items: readonly T[],
	concurrency: number,
	worker: (item: T, index: number) => Promise<R>,
	shouldStop?: () => boolean,
): Promise<R[]> {
	const limit = normalizeIoConcurrency(concurrency);
	const results = new Array<R>(items.length);
	if (items.length === 0) return results;
	if (limit === 1 || items.length === 1) {
		for (let index = 0; index < items.length; index += 1) {
			if (shouldStop?.()) break;
			results[index] = await worker(items[index]!, index);
		}
		return results;
	}

	let nextIndex = 0;
	let hasError = false;
	let earliestErrorIndex = Number.POSITIVE_INFINITY;
	let earliestError: unknown;
	const workerCount = Math.min(limit, items.length);

	const runWorker = async (): Promise<void> => {
		while (!hasError && !shouldStop?.()) {
			const index = nextIndex;
			if (index >= items.length) return;
			nextIndex += 1;
			try {
				results[index] = await worker(items[index]!, index);
			} catch (error) {
				hasError = true;
				if (index < earliestErrorIndex) {
					earliestErrorIndex = index;
					earliestError = error;
				}
				return;
			}
		}
	};

	await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
	if (hasError) throw earliestError;
	return results;
}
