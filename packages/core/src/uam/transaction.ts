import { clearBrowserRasterValidation, prepareBrowserRasterValidation } from '../utils/image-info.js';
import type { UamProject } from './model.js';
import { normalizeUamProject } from './normalize.js';
import {
	UamTransactionError,
	type UamTransactionOperation,
	type UamTransactionOptions,
} from './transaction-contracts.js';
import { resolveComponentExtensionRegistry } from './component-extensions.js';
import {
	assertNormalizedTransactionSupportedAndProject,
	assertTransactionOperationShapes,
	collectTransactionComponentExtensionIssues,
} from './transaction-preflight.js';
import { asTransactionError, findProjectedResource } from './transaction-shared.js';
import { applyUamNativeOperations, canApplyOperationsInUam } from './transaction-uam-apply.js';
import { validateUamProject } from './validate.js';

export * from './transaction-contracts.js';
export {
	assertTransactionSupported,
	validateTransactionSupport,
} from './transaction-preflight.js';

export class UamTransaction {
	private readonly baseline: UamProject;
	private readonly options?: UamTransactionOptions;
	private readonly operations: UamTransactionOperation[] = [];

	public constructor(project: UamProject, options?: UamTransactionOptions) {
		this.baseline = normalizeUamProject(project);
		this.options = options;
	}

	public add(operation: UamTransactionOperation): this {
		this.operations.push(operation);
		return this;
	}

	public addAll(operations: UamTransactionOperation[]): this {
		for (const operation of operations) this.add(operation);
		return this;
	}

	public listOperations(): UamTransactionOperation[] {
		return [...this.operations];
	}

	public commit(): UamProject {
		return applyUamTransaction(this.baseline, this.operations, this.options);
	}
}

export function createUamTransaction(project: UamProject, options?: UamTransactionOptions): UamTransaction {
	return new UamTransaction(project, options);
}

/** Transactions only fail with UamTransactionError; an unexpected exception is an execution failure, not a crash. */
function asExecutionFailure(error: unknown): UamTransactionError {
	return error instanceof UamTransactionError ? error : asTransactionError(error, { code: 'execution_failure' });
}

function applyNormalizedUamTransaction(
	baseline: UamProject,
	operations: UamTransactionOperation[],
	options?: UamTransactionOptions,
): UamProject {
	try {
		return applyCheckedUamTransaction(baseline, operations, options);
	} catch (error) {
		throw asExecutionFailure(error);
	}
}

function applyCheckedUamTransaction(
	baseline: UamProject,
	operations: UamTransactionOperation[],
	options?: UamTransactionOptions,
): UamProject {
	const projected = assertNormalizedTransactionSupportedAndProject(baseline, operations, options);
	if (canApplyOperationsInUam(operations)) {
		return projected ?? applyUamNativeOperations(baseline, operations, { cloneBytes: false });
	}

	const baselineIssues = validateUamProject(baseline);
	if (baselineIssues.length > 0) {
		throw new UamTransactionError(
			`UAM validation failed before transaction:\n${baselineIssues.map((issue) => `- ${issue.path}: ${issue.message}`).join('\n')}`,
			{
				code: 'invalid_uam',
				issues: baselineIssues,
			},
		);
	}

	const result = applyUamNativeOperations(baseline, operations, {
		cloneBytes: false,
		validateAttachedGears: true,
	});
	const resultIssues = validateUamProject(result);
	if (resultIssues.length > 0) {
		throw new UamTransactionError(
			`Transaction produced invalid UAM:\n${resultIssues.map((issue) => `- ${issue.path}: ${issue.message}`).join('\n')}`,
			{
				code: 'execution_failure',
				issues: resultIssues,
			},
		);
	}
	if (options?.componentExtensions !== undefined) {
		const resolved = resolveComponentExtensionRegistry(options.componentExtensions);
		const extensionIssues = resolved.registry
			? collectTransactionComponentExtensionIssues(baseline, result, operations, resolved.registry)
			: [];
		if (extensionIssues.length > 0) {
			throw new UamTransactionError(
				`Phase A transaction support check failed:\n${extensionIssues.map((issue) => `- ${issue.path}: ${issue.message}`).join('\n')}`,
				{
					code: 'transaction_unsupported',
					issues: extensionIssues,
				},
			);
		}
	}

	return result;
}

export function applyUamTransaction(
	project: UamProject,
	operations: UamTransactionOperation[],
	options?: UamTransactionOptions,
): UamProject {
	let baseline: UamProject;
	try {
		baseline = normalizeUamProject(project);
	} catch (error) {
		throw asExecutionFailure(error);
	}
	return applyNormalizedUamTransaction(baseline, operations, options);
}

export async function applyUamTransactionAsync(
	project: UamProject,
	operations: UamTransactionOperation[],
	options?: UamTransactionOptions,
): Promise<UamProject> {
	// Byte preparation reads operations before Phase A, so it needs the contract envelope first.
	try {
		assertTransactionOperationShapes(operations);
	} catch (error) {
		throw asExecutionFailure(error);
	}
	if (typeof Worker !== 'function' || !operations.some((operation) => operation.kind === 'replaceResourceBytes'))
		return applyUamTransaction(project, operations, options);
	let safeProject: UamProject;
	try {
		safeProject = normalizeUamProject(project);
	} catch (error) {
		throw asExecutionFailure(error);
	}
	let safeOperations: UamTransactionOperation[];
	let imageBytes: Uint8Array[];
	try {
		safeOperations = structuredClone(operations);
		imageBytes = safeOperations.flatMap((operation, operationIndex) => {
			if (operation.kind !== 'replaceResourceBytes' || !(operation.sourceBytes instanceof Uint8Array)) return [];
			if (
				findProjectedResource(safeProject, safeOperations, operationIndex, operation.selector)?.kind !== 'image'
			)
				return [];
			if (typeof SharedArrayBuffer !== 'undefined' && operation.sourceBytes.buffer instanceof SharedArrayBuffer) {
				operation.sourceBytes = new Uint8Array(operation.sourceBytes);
			}
			return [operation.sourceBytes];
		});
	} catch (error) {
		throw asExecutionFailure(error);
	}
	for (const bytes of imageBytes) await prepareBrowserRasterValidation(bytes);
	try {
		return applyNormalizedUamTransaction(safeProject, safeOperations, options);
	} finally {
		for (const bytes of imageBytes) clearBrowserRasterValidation(bytes);
	}
}
