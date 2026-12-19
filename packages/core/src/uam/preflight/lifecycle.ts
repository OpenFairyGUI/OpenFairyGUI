import type { UamProject } from '../model.js';
import { normalizeUamProjectInternal } from '../normalize.js';
import { applyDisplayNodePropsUpdate } from '../property-updates.js';
import { applyResourceReferenceRetarget } from '../resource-references.js';
import type { UamTransactionOperation, UamTransactionSupportIssue } from '../transaction-contracts.js';
import {
	findDisplayNodeSpec,
	isDisplayListRewriteOperation,
	isLifecycleOperation,
	isResourceFolderLifecycleOperation,
	isResourceLifecycleOperation,
} from '../transaction-shared.js';
import {
	applyUamDisplayListRewriteOperation,
	applyUamLifecycleOperation,
	applyUamNativeOperation,
	applyUamResourceFolderLifecycleOperation,
	applyUamResourceLifecycleOperation,
} from '../transaction-uam-apply.js';
import {
	recordLifecycleReferenceCheck,
	type UamLifecycleReferenceCheck,
	validateLifecycleReferenceChecks,
} from './lifecycle-checks.js';
import {
	validateBranchLifecycleOperation,
	validateDisplayListLifecycleOperation,
	validatePackageAndComponentLifecycleOperation,
	validateResourceAssetLifecycleOperation,
	validateResourceFolderLifecycleOperation,
	validateRetargetResourceReferencesOperation,
} from './lifecycle-validators.js';
import { findResourceFolder } from './resource-folders.js';
import { pushSupportIssue } from './support.js';
import { describeValue } from './values.js';

function isProjectedLifecycleOperation(operation: UamTransactionOperation): boolean {
	return (
		isLifecycleOperation(operation) ||
		isResourceLifecycleOperation(operation) ||
		isResourceFolderLifecycleOperation(operation) ||
		isDisplayListRewriteOperation(operation) ||
		operation.kind === 'setDisplayNodeProps' ||
		operation.kind === 'setResourceFolderFavorite' ||
		operation.kind === 'setResourceFolderAtlas' ||
		operation.kind === 'retargetResourceReferences'
	);
}

function validateProjectedOperation(
	projected: UamProject,
	operations: UamTransactionOperation[],
	operationIndex: number,
	operation: UamTransactionOperation,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
): void {
	switch (operation.kind) {
		case 'addBranch':
		case 'renameBranch':
		case 'removeBranch':
			validateBranchLifecycleOperation(projected, operation, operationPath, issues);
			return;
		case 'addPackage':
		case 'renamePackage':
		case 'removePackage':
		case 'addComponent':
		case 'removeComponent':
		case 'moveComponent':
			validatePackageAndComponentLifecycleOperation(projected, operation, operationPath, issues);
			return;
		case 'addResource':
		case 'removeResource':
			validateResourceAssetLifecycleOperation(projected, operation, operationPath, issues);
			return;
		case 'addResourceFolder':
		case 'renameResourceFolder':
		case 'moveResourceFolder':
		case 'removeResourceFolder':
		case 'setResourceFolderFavorite':
		case 'setResourceFolderAtlas':
			validateResourceFolderLifecycleOperation(
				projected,
				operations,
				operationIndex,
				operation,
				operationPath,
				issues,
			);
			return;
		case 'attachDisplayNode':
		case 'detachDisplayNode':
		case 'moveDisplayNode':
		case 'setDisplayNodeProps':
			validateDisplayListLifecycleOperation(projected, operation, operationPath, issues);
			return;
		case 'retargetResourceReferences':
			validateRetargetResourceReferencesOperation(projected, operation, operationPath, issues);
			return;
	}
}

function applyProjectedOperation(projected: UamProject, operation: UamTransactionOperation): void {
	if (isLifecycleOperation(operation)) {
		applyUamLifecycleOperation(projected, operation);
	} else if (isResourceLifecycleOperation(operation)) {
		applyUamResourceLifecycleOperation(projected, operation);
	} else if (isResourceFolderLifecycleOperation(operation)) {
		applyUamResourceFolderLifecycleOperation(projected, operation);
	} else if (operation.kind === 'setDisplayNodeProps') {
		applyDisplayNodePropsUpdate(findDisplayNodeSpec(projected, operation.selector)!, operation.props);
	} else if (operation.kind === 'setResourceFolderFavorite') {
		findResourceFolder(projected, operation.selector)!.folder.favorite = operation.favorite;
	} else if (operation.kind === 'setResourceFolderAtlas') {
		findResourceFolder(projected, operation.selector)!.folder.atlas = operation.atlas;
	} else if (operation.kind === 'retargetResourceReferences') {
		applyResourceReferenceRetarget(projected, operation);
	} else if (isDisplayListRewriteOperation(operation)) {
		applyUamDisplayListRewriteOperation(projected, operation);
	}
}

export function validateLifecycleOperationPayloads(
	project: UamProject,
	operations: UamTransactionOperation[],
	issues: UamTransactionSupportIssue[],
): void {
	const projected = normalizeUamProjectInternal(project, { cloneBytes: false });
	const referenceChecks: UamLifecycleReferenceCheck[] = [];
	const initialIssueCount = issues.length;
	const hasRetarget = operations.some((operation) => operation.kind === 'retargetResourceReferences');
	for (const [operationIndex, operation] of operations.entries()) {
		if (!isProjectedLifecycleOperation(operation)) {
			if (hasRetarget) {
				try {
					applyUamNativeOperation(projected, operation);
				} catch {
					// Domain payload errors are already reported by validateOperationPayloads.
				}
			}
			continue;
		}
		const operationPath = `operations[${operationIndex}]`;
		const issueCount = issues.length;
		validateProjectedOperation(projected, operations, operationIndex, operation, operationPath, issues);
		if (issues.length !== issueCount) continue;
		applyProjectedOperation(projected, operation);
		recordLifecycleReferenceCheck(projected, operation, operationPath, referenceChecks);
	}
	if (issues.length === initialIssueCount) {
		validateLifecycleReferenceChecks(projected, referenceChecks, issues);
	}
}

export function validateLifecycleBatchCompatibility(
	operations: UamTransactionOperation[],
	issues: UamTransactionSupportIssue[],
): boolean {
	if (!operations.some(isLifecycleOperation)) return true;
	const nonLifecycleIndex = operations.findIndex(
		(operation) =>
			!isLifecycleOperation(operation) &&
			!isResourceLifecycleOperation(operation) &&
			!isResourceFolderLifecycleOperation(operation) &&
			!isDisplayListRewriteOperation(operation) &&
			operation.kind !== 'setDisplayNodeProps' &&
			operation.kind !== 'retargetResourceReferences',
	);
	if (nonLifecycleIndex < 0) return true;
	const operation = operations[nonLifecycleIndex]!;
	pushSupportIssue(
		issues,
		'unsupported_operation_batch',
		`operations[${nonLifecycleIndex}].kind`,
		`Lifecycle operations may only be batched with resource lifecycle operations, display-list rewrites, or display-node property updates; "${describeValue(operation.kind)}" must be committed separately.`,
		{ operationKind: operation.kind },
	);
	return false;
}

export function requiresSequentialDisplayProjection(operations: UamTransactionOperation[]): boolean {
	const hasDisplayListRewrite = operations.some(isDisplayListRewriteOperation);
	return (
		operations.some((operation) => operation.kind === 'setDisplayNodeProps') ||
		operations.some(isLifecycleOperation) ||
		operations.some(isResourceLifecycleOperation) ||
		operations.some(isResourceFolderLifecycleOperation) ||
		operations.some((operation) => operation.kind === 'setResourceFolderAtlas') ||
		operations.some((operation) => operation.kind === 'retargetResourceReferences') ||
		(hasDisplayListRewrite &&
			(operations.some(isResourceLifecycleOperation) ||
				operations.some((operation) => operation.kind === 'setDisplayNodeProps')))
	);
}
