import { isValidProjectType } from '../../project-types.js';
import { validateRenameControllerOperation, validateRenameTransitionOperation } from '../behavior-rename.js';
import type { UamProject } from '../model.js';
import { normalizeUamProjectInternal } from '../normalize.js';
import { applyDisplayNodePropsUpdate } from '../property-updates.js';
import {
	findCurrentBranchOverride,
	validateMoveResourceToPackageOperation,
	validateSetResourceBranchOverrideOperation,
} from '../resource-governance.js';
import { applyResourceReferenceRetarget } from '../resource-references.js';
import type {
	UamTransactionNoopPolicy,
	UamTransactionOperation,
	UamTransactionSupportIssue,
} from '../transaction-contracts.js';
import {
	findDisplayNodeSpec,
	findPackageSpec,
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
import { validateBehaviorOperation } from './behaviors.js';
import {
	collectRemoveBranchMappedResources,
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
	validateSetComponentPropsOperation,
	validateSetListTreeViewOperation,
} from './lifecycle-validators.js';
import { collectResourceFolderSubtree, findResourceFolder, folderBranch } from './resource-folders.js';
import { validateResourceOperation } from './resources.js';
import {
	canonicalPackageSettings,
	canonicalProjectSettings,
	packageSettingsSnapshot,
	validatePackageSettingsPayload,
	validateProjectSettingsPayload,
} from './settings.js';
import { validateLifecyclePackageSelector, pushSupportIssue } from './support.js';
import { stableJson } from './values.js';

function isProjectedLifecycleOperation(operation: UamTransactionOperation): boolean {
	return (
		isLifecycleOperation(operation) ||
		isResourceLifecycleOperation(operation) ||
		isResourceFolderLifecycleOperation(operation) ||
		isDisplayListRewriteOperation(operation) ||
		operation.kind === 'setProjectType' ||
		operation.kind === 'setDisplayNodeProps' ||
		operation.kind === 'setListTreeView' ||
		operation.kind === 'renameController' ||
		operation.kind === 'renameTransition' ||
		operation.kind === 'moveResourceToPackage' ||
		operation.kind === 'setResourceBranchOverride' ||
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
	noopPolicy: UamTransactionNoopPolicy = 'error',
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
				noopPolicy,
			);
			return;
		case 'attachDisplayNode':
		case 'detachDisplayNode':
		case 'moveDisplayNode':
		case 'setDisplayNodeProps':
			validateDisplayListLifecycleOperation(projected, operation, operationPath, issues, noopPolicy);
			return;
		case 'setProjectType': {
			if (!isValidProjectType(operation.projectType)) {
				pushSupportIssue(
					issues,
					'invalid_project_settings',
					`${operationPath}.projectType`,
					`Unknown projectType "${String(operation.projectType)}".`,
					{ operationKind: operation.kind },
				);
			} else if (operation.projectType === projected.projectType && noopPolicy !== 'ignore') {
				pushSupportIssue(
					issues,
					'project_settings_unchanged',
					`${operationPath}.projectType`,
					'setProjectType must change project.projectType.',
					{ operationKind: operation.kind },
				);
			}
			return;
		}
		case 'setListTreeView':
			validateSetListTreeViewOperation(projected, operation, operationPath, issues, noopPolicy);
			return;
		case 'renameController':
			validateRenameControllerOperation(projected, operation, operationPath, issues, noopPolicy);
			return;
		case 'renameTransition':
			validateRenameTransitionOperation(projected, operation, operationPath, issues, noopPolicy);
			return;
		case 'moveResourceToPackage':
			validateMoveResourceToPackageOperation(projected, operation, operationPath, issues);
			return;
		case 'setResourceBranchOverride':
			validateSetResourceBranchOverrideOperation(projected, operation, operationPath, issues, noopPolicy);
			return;
		case 'retargetResourceReferences':
			validateRetargetResourceReferencesOperation(projected, operation, operationPath, issues);
			return;
	}
}

function validateNonLifecycleOperationAgainstProjected(
	projected: UamProject,
	operations: UamTransactionOperation[],
	operationIndex: number,
	operation: UamTransactionOperation,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
	noopPolicy: UamTransactionNoopPolicy,
): void {
	switch (operation.kind) {
		case 'updateProjectSettings': {
			const issueCount = issues.length;
			validateProjectSettingsPayload(operation.settings, `${operationPath}.settings`, issues, operation.kind);
			if (issues.length === issueCount) {
				const nextSettings = canonicalProjectSettings(operation.settings);
				const currentSettings = canonicalProjectSettings(projected.settings);
				if (noopPolicy !== 'ignore' && stableJson(nextSettings) === stableJson(currentSettings)) {
					pushSupportIssue(
						issues,
						'project_settings_unchanged',
						`${operationPath}.settings`,
						'updateProjectSettings must change the complete settings snapshot.',
						{ operationKind: operation.kind },
					);
				}
			}
			return;
		}
		case 'updatePackageSettings': {
			const pkg = validateLifecyclePackageSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			const valid = validatePackageSettingsPayload(
				operation.settings,
				`${operationPath}.settings`,
				issues,
				operation.kind,
			);
			if (pkg && valid) {
				const current = packageSettingsSnapshot(pkg);
				const next = canonicalPackageSettings(operation.settings);
				if (noopPolicy !== 'ignore' && stableJson(next) === stableJson(current)) {
					pushSupportIssue(
						issues,
						'package_settings_unchanged',
						`${operationPath}.settings`,
						'updatePackageSettings must change the complete settings snapshot.',
						{ operationKind: operation.kind },
					);
				}
			}
			return;
		}
		case 'setComponentProps':
			validateSetComponentPropsOperation(projected, operation, operationPath, issues);
			return;
		case 'renameResource':
		case 'moveResource':
		case 'setResourceFavorite':
		case 'setResourceExported':
		case 'setImageResourceProps':
		case 'setMovieClipResourceProps':
		case 'setFontResourceProps':
		case 'setSkeletonResourceProps':
		case 'replaceResourceBytes':
			validateResourceOperation(projected, operations.slice(operationIndex), 0, operation, operationPath, issues);
			return;
		case 'addController':
		case 'updateController':
		case 'removeController':
		case 'addTransition':
		case 'updateTransition':
		case 'removeTransition':
		case 'addLookGear':
		case 'updateLookGear':
		case 'removeLookGear':
		case 'addGear':
		case 'updateGear':
		case 'removeGear':
			validateBehaviorOperation(projected, operations.slice(operationIndex), 0, operation, operationPath, issues);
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
	} else if (
		operation.kind === 'setProjectType' ||
		operation.kind === 'setListTreeView' ||
		operation.kind === 'renameController' ||
		operation.kind === 'renameTransition' ||
		operation.kind === 'moveResourceToPackage' ||
		operation.kind === 'setResourceBranchOverride'
	) {
		applyUamNativeOperation(projected, operation);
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
	noopPolicy: UamTransactionNoopPolicy = 'error',
): void {
	const projected = normalizeUamProjectInternal(project, { cloneBytes: false });
	const referenceChecks: UamLifecycleReferenceCheck[] = [];
	const initialIssueCount = issues.length;
	const hasLifecycle = operations.some(isLifecycleOperation);
	const needsNonLifecycleReplay = operations.some(
		(operation) =>
			operation.kind === 'retargetResourceReferences' ||
			operation.kind === 'renameController' ||
			operation.kind === 'renameTransition' ||
			operation.kind === 'setListTreeView' ||
			operation.kind === 'moveResourceToPackage' ||
			operation.kind === 'setResourceBranchOverride' ||
			(operation.kind === 'removeResourceFolder' && operation.recursive === true),
	);
	for (const [operationIndex, operation] of operations.entries()) {
		const operationPath = `operations[${operationIndex}]`;
		if (!isProjectedLifecycleOperation(operation)) {
			if (hasLifecycle) {
				const issueCount = issues.length;
				validateNonLifecycleOperationAgainstProjected(
					projected,
					operations,
					operationIndex,
					operation,
					operationPath,
					issues,
					noopPolicy,
				);
				if (issues.length === issueCount) {
					try {
						applyUamNativeOperation(projected, operation);
					} catch {
						// Domain payload or selector errors are validated in projected-state checks.
					}
				}
			} else if (needsNonLifecycleReplay) {
				try {
					applyUamNativeOperation(projected, operation);
				} catch {
					// Domain payload errors are already reported by validateOperationPayloads.
				}
			}
			continue;
		}
		const issueCount = issues.length;
		validateProjectedOperation(projected, operations, operationIndex, operation, operationPath, issues, noopPolicy);
		if (issues.length !== issueCount) continue;
		const removeBranchMappedResources =
			operation.kind === 'removeBranch'
				? collectRemoveBranchMappedResources(projected, operation.selector.branch)
				: undefined;
		const removedFolderResources =
			operation.kind === 'removeResourceFolder' && operation.recursive
				? (() => {
						const found = findResourceFolder(projected, operation.selector);
						if (!found) return undefined;
						return collectResourceFolderSubtree(
							found.pkg,
							folderBranch(operation.selector),
							found.folder.path,
						).resources.map((resource) => ({
							id: resource.id,
							name: resource.name,
							kind: resource.kind,
						}));
					})()
				: operation.kind === 'setResourceBranchOverride' &&
						operation.overrideResourceId === null &&
						operation.removeOverride === true
					? (() => {
							const pkg = findPackageSpec(projected, operation.selector.packageId);
							const main = pkg?.resources.find(
								(resource) => resource.id === operation.selector.resourceId,
							);
							if (!pkg || !main) return undefined;
							const existing = findCurrentBranchOverride(pkg, main, operation.branch);
							return existing
								? [{ id: existing.id, name: existing.name, kind: existing.kind }]
								: undefined;
						})()
					: undefined;
		applyProjectedOperation(projected, operation);
		recordLifecycleReferenceCheck(
			projected,
			operation,
			operationPath,
			referenceChecks,
			removeBranchMappedResources,
			removedFolderResources,
		);
	}
	if (issues.length === initialIssueCount) {
		validateLifecycleReferenceChecks(projected, referenceChecks, issues);
	}
}

export function validateLifecycleBatchCompatibility(
	_operations: UamTransactionOperation[],
	_issues: UamTransactionSupportIssue[],
): boolean {
	return true;
}

export function requiresSequentialDisplayProjection(operations: UamTransactionOperation[]): boolean {
	const hasDisplayListRewrite = operations.some(isDisplayListRewriteOperation);
	return (
		operations.some((operation) => operation.kind === 'setDisplayNodeProps') ||
		operations.some((operation) => operation.kind === 'setProjectType') ||
		operations.some((operation) => operation.kind === 'setListTreeView') ||
		operations.some((operation) => operation.kind === 'renameController') ||
		operations.some((operation) => operation.kind === 'renameTransition') ||
		operations.some((operation) => operation.kind === 'moveResourceToPackage') ||
		operations.some((operation) => operation.kind === 'setResourceBranchOverride') ||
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
