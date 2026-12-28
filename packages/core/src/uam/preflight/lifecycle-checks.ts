import { deriveMovieClipModelFromJta } from '../../utils/jta-parser.js';
import type { UamComponentResource, UamDisplayNode, UamPackage, UamProject, UamResource } from '../model.js';
import { normalizeUamProjectInternal } from '../normalize.js';
import { walkInboundReferenceSites } from '../resource-reference-walkers.js';
import type { UamTransactionOperation, UamTransactionSupportIssue } from '../transaction-contracts.js';
import { findComponentSpec, findPackageSpec, findResourceSpec } from '../transaction-shared.js';
import { validateUamProject } from '../validate.js';
import { validatePackageSettingsPayload } from './settings.js';
import { pushSupportIssue, validateOperationDisplayNodeOverrides, validateSupportedDisplayNode } from './support.js';
import { describeValue, isSafePackageName } from './values.js';

export type UamLifecycleReferenceCheck =
	| {
			kind: 'removeBranch';
			branch: string;
			mappedResources: UamPackage['resources'][number][];
			path: string;
			operationKind: 'removeBranch';
	  }
	| {
			kind: 'removePackage';
			packageId: string;
			path: string;
			operationKind: 'removePackage';
	  }
	| {
			kind: 'removeComponent';
			packageId: string;
			componentId: string;
			path: string;
			operationKind: 'removeComponent';
	  }
	| {
			kind: 'moveComponent';
			component: UamComponentResource;
			sourcePackageId: string;
			path: string;
			operationKind: 'moveComponent';
	  }
	| {
			kind: 'attachDisplayNode';
			node: UamDisplayNode;
			ownerPackageId: string;
			path: string;
			operationKind: 'attachDisplayNode';
	  }
	| {
			kind: 'removeResourceFolder';
			packageId: string;
			removedResources: Array<{ id: string; name: string; kind: UamResource['kind'] }>;
			path: string;
			operationKind: 'removeResourceFolder' | 'setResourceBranchOverride';
	  };

/** Normalizes and validates a snapshot payload in isolation; the shape gate has already checked its structure. */
function validateSnapshotModel(project: UamProject): {
	project: UamProject;
	issues: ReturnType<typeof validateUamProject>;
} {
	const normalized = normalizeUamProjectInternal(project, { cloneBytes: false });
	return { project: normalized, issues: validateUamProject(normalized) };
}

export function validatePackagePayload(
	project: UamProject,
	pkg: UamPackage,
	path: string,
	issues: UamTransactionSupportIssue[],
	operationKind: UamTransactionOperation['kind'],
): void {
	const issueCount = issues.length;
	if (typeof pkg.id !== 'string' || !pkg.id) {
		pushSupportIssue(issues, 'invalid_package_payload', `${path}.id`, 'Package id must be a non-empty string.', {
			operationKind,
		});
	}
	if (!isSafePackageName(pkg.name)) {
		pushSupportIssue(
			issues,
			'invalid_package_payload',
			`${path}.name`,
			'Package name must be a safe output path segment.',
			{ operationKind },
		);
	}
	validatePackageSettingsPayload(
		{
			compressPNG: pkg.compressPNG,
			jpegQuality: pkg.jpegQuality,
			publish: pkg.publish,
		},
		path,
		issues,
		operationKind,
	);
	// The model snapshot is only read once its identity and settings are well formed.
	if (issues.length > issueCount) return;
	const snapshot = validateSnapshotModel({ ...project, packages: [pkg] });

	for (const issue of snapshot.issues) {
		const suffix = issue.path.startsWith('packages[0]') ? issue.path.slice('packages[0]'.length) : `.${issue.path}`;
		pushSupportIssue(issues, 'invalid_package_payload', `${path}${suffix}`, issue.message, { operationKind });
	}

	// Normalization preserves resource order; primary bytes are checked on the caller's own values.
	for (const [resourceIndex, resource] of snapshot.project.packages[0]!.resources.entries()) {
		const resourcePath = `${path}.resources[${resourceIndex}]`;
		const sourceBytes =
			resource.kind === 'component' ? undefined : (pkg.resources[resourceIndex] as typeof resource).sourceBytes;
		if (resource.kind !== 'component' && !(sourceBytes instanceof Uint8Array)) {
			pushSupportIssue(
				issues,
				'unavailable_resource_source_bytes',
				`${resourcePath}.sourceBytes`,
				'Added package assets must provide primary source bytes.',
				{ operationKind, resourceKind: resource.kind },
			);
		}
		if (resource.kind === 'movieClip' && sourceBytes instanceof Uint8Array) {
			try {
				deriveMovieClipModelFromJta(sourceBytes);
			} catch (error) {
				pushSupportIssue(
					issues,
					'invalid_movie_clip_jta',
					`${resourcePath}.sourceBytes`,
					`MovieClip source bytes must contain a valid JTA payload: ${error instanceof Error ? error.message : String(error)}`,
					{ operationKind, resourceKind: resource.kind },
				);
			}
		}
		if (resource.kind !== 'component') continue;
		for (const [nodeIndex, node] of resource.component.displayList.entries()) {
			const nodePath = `${resourcePath}.component.displayList[${nodeIndex}]`;
			validateSupportedDisplayNode(node, pkg.id, nodePath, issues, {
				operationKind,
			});
			validateOperationDisplayNodeOverrides(node, nodePath, issues, {
				operationKind,
			});
		}
	}
}

export function validateComponentPayload(
	project: UamProject,
	pkg: UamPackage,
	component: UamComponentResource,
	path: string,
	issues: UamTransactionSupportIssue[],
	operationKind: UamTransactionOperation['kind'],
): void {
	const branchNames =
		component.branch && project.branches.includes(component.branch) && !pkg.branchNames.includes(component.branch)
			? [...pkg.branchNames, component.branch]
			: pkg.branchNames;
	const snapshot = validateSnapshotModel({
		...project,
		packages: [{ ...pkg, branchNames, resources: [component] }],
	});
	if (typeof component.id !== 'string' || !component.id) {
		pushSupportIssue(
			issues,
			'invalid_component_payload',
			`${path}.id`,
			'Component id must be a non-empty string.',
			{ operationKind },
		);
	}
	for (const issue of snapshot.issues) {
		const prefix = 'packages[0].resources[0]';
		const suffix = issue.path.startsWith(prefix) ? issue.path.slice(prefix.length) : `.${issue.path}`;
		pushSupportIssue(issues, 'invalid_component_payload', `${path}${suffix}`, issue.message, { operationKind });
	}
	const normalized = snapshot.project.packages[0]!.resources[0] as UamComponentResource;
	for (const [nodeIndex, node] of normalized.component.displayList.entries()) {
		const nodePath = `${path}.component.displayList[${nodeIndex}]`;
		validateSupportedDisplayNode(node, pkg.id, nodePath, issues, {
			operationKind,
		});
		validateOperationDisplayNodeOverrides(node, nodePath, issues, {
			operationKind,
		});
	}
}

export function validateLifecycleInsertionIndex(
	index: number,
	maximum: number,
	path: string,
	code: 'invalid_package_index' | 'invalid_component_index' | 'invalid_resource_index',
	issues: UamTransactionSupportIssue[],
	operationKind: UamTransactionOperation['kind'],
): void {
	if (Number.isInteger(index) && index >= 0 && index <= maximum) return;
	pushSupportIssue(issues, code, path, `Insertion index must be an integer between 0 and ${maximum}.`, {
		operationKind,
	});
}

function nodeReferencesPackage(node: UamDisplayNode, ownerPackageId: string, packageId: string): boolean {
	const resourceNode = node as UamDisplayNode & { resource?: { packageId?: string; resourceId?: string } };
	if (resourceNode.resource?.resourceId && (resourceNode.resource.packageId || ownerPackageId) === packageId) {
		return true;
	}
	const derivedNode = node as UamDisplayNode & { packageId?: string; src?: string };
	return !!derivedNode.src && (derivedNode.packageId || ownerPackageId) === packageId;
}

function getComponentReference(
	node: UamDisplayNode,
	ownerPackageId: string,
): { packageId: string; componentId: string } | null {
	if (node.kind === 'component') {
		return {
			packageId: node.resource.packageId || ownerPackageId,
			componentId: node.resource.resourceId,
		};
	}
	const derivedNode = node as UamDisplayNode & { packageId?: string; src?: string };
	if (!derivedNode.src) return null;
	return {
		packageId: derivedNode.packageId || ownerPackageId,
		componentId: derivedNode.src,
	};
}

function nodeReferencesComponent(
	node: UamDisplayNode,
	ownerPackageId: string,
	packageId: string,
	componentId: string,
): boolean {
	const reference = getComponentReference(node, ownerPackageId);
	return reference?.packageId === packageId && reference.componentId === componentId;
}

function findExternalPackageReference(project: UamProject, packageId: string): string | null {
	for (const [packageIndex, pkg] of project.packages.entries()) {
		if (pkg.id === packageId) continue;
		for (const [resourceIndex, resource] of pkg.resources.entries()) {
			if (resource.kind !== 'component') continue;
			for (const [nodeIndex, node] of resource.component.displayList.entries()) {
				if (nodeReferencesPackage(node, pkg.id, packageId)) {
					return `packages[${packageIndex}].resources[${resourceIndex}].component.displayList[${nodeIndex}]`;
				}
			}
		}
	}
	return null;
}

function findExternalComponentReference(project: UamProject, packageId: string, componentId: string): string | null {
	for (const [packageIndex, pkg] of project.packages.entries()) {
		for (const [resourceIndex, resource] of pkg.resources.entries()) {
			if (resource.kind !== 'component') continue;
			if (pkg.id === packageId && resource.id === componentId) continue;
			for (const [nodeIndex, node] of resource.component.displayList.entries()) {
				if (nodeReferencesComponent(node, pkg.id, packageId, componentId)) {
					return `packages[${packageIndex}].resources[${resourceIndex}].component.displayList[${nodeIndex}]`;
				}
			}
		}
	}
	return null;
}

function findComponentPackageDependency(
	component: UamComponentResource,
	ownerPackageId: string,
	dependencyPackageId: string,
	path: string,
): string | null {
	for (const [nodeIndex, node] of component.component.displayList.entries()) {
		if (nodeReferencesPackage(node, ownerPackageId, dependencyPackageId)) {
			return `${path}.component.displayList[${nodeIndex}]`;
		}
	}
	return null;
}

function findComponentPackageByIdentity(project: UamProject, component: UamComponentResource): UamPackage | null {
	return project.packages.find((pkg) => pkg.resources.some((resource) => resource === component)) ?? null;
}

function projectContainsDisplayNode(project: UamProject, target: UamDisplayNode): boolean {
	return project.packages.some((pkg) =>
		pkg.resources.some(
			(resource) => resource.kind === 'component' && resource.component.displayList.includes(target),
		),
	);
}

export function collectRemoveBranchMappedResources(
	projected: UamProject,
	branch: string,
): UamPackage['resources'][number][] {
	const mapped: UamPackage['resources'][number][] = [];
	for (const pkg of projected.packages) {
		const slotIndex = pkg.branchNames.indexOf(branch);
		if (slotIndex < 0) continue;
		for (const resource of pkg.resources) {
			if (resource.branchItemIds[slotIndex]) mapped.push(resource);
		}
	}
	return mapped;
}

export function recordLifecycleReferenceCheck(
	projected: UamProject,
	operation: UamTransactionOperation,
	operationPath: string,
	referenceChecks: UamLifecycleReferenceCheck[],
	removeBranchMappedResources?: UamPackage['resources'][number][],
	removedFolderResources?: Array<{ id: string; name: string; kind: UamResource['kind'] }>,
): void {
	switch (operation.kind) {
		case 'removeBranch':
			referenceChecks.push({
				kind: 'removeBranch',
				branch: operation.selector.branch,
				mappedResources: removeBranchMappedResources ?? [],
				path: `${operationPath}.selector.branch`,
				operationKind: operation.kind,
			});
			break;
		case 'removePackage':
			referenceChecks.push({
				kind: 'removePackage',
				packageId: operation.selector.packageId,
				path: `${operationPath}.selector`,
				operationKind: operation.kind,
			});
			break;
		case 'removeComponent':
			referenceChecks.push({
				kind: 'removeComponent',
				packageId: operation.selector.packageId,
				componentId: operation.selector.componentResourceId,
				path: `${operationPath}.selector`,
				operationKind: operation.kind,
			});
			break;
		case 'moveComponent': {
			const component = findComponentSpec(projected, {
				packageId: operation.toPackageId,
				componentResourceId: operation.selector.componentResourceId,
			});
			if (component) {
				referenceChecks.push({
					kind: 'moveComponent',
					component,
					sourcePackageId: operation.selector.packageId,
					path: `${operationPath}.selector`,
					operationKind: operation.kind,
				});
			}
			break;
		}
		case 'attachDisplayNode': {
			const component = findComponentSpec(projected, operation.selector);
			const node = component?.component.displayList.find((candidate) => candidate.id === operation.node.id);
			if (node) {
				referenceChecks.push({
					kind: 'attachDisplayNode',
					node,
					ownerPackageId: operation.selector.packageId,
					path: `${operationPath}.node`,
					operationKind: operation.kind,
				});
			}
			break;
		}
		case 'removeResourceFolder': {
			if (operation.recursive && removedFolderResources && removedFolderResources.length > 0) {
				referenceChecks.push({
					kind: 'removeResourceFolder',
					packageId: operation.selector.packageId,
					removedResources: removedFolderResources,
					path: `${operationPath}.selector`,
					operationKind: operation.kind,
				});
			}
			break;
		}
		case 'setResourceBranchOverride': {
			if (
				operation.overrideResourceId === null &&
				operation.removeOverride === true &&
				removedFolderResources &&
				removedFolderResources.length > 0
			) {
				referenceChecks.push({
					kind: 'removeResourceFolder',
					packageId: operation.selector.packageId,
					removedResources: removedFolderResources,
					path: `${operationPath}.removeOverride`,
					operationKind: operation.kind,
				});
			}
			break;
		}
	}
}

export function validateLifecycleReferenceChecks(
	project: UamProject,
	checks: UamLifecycleReferenceCheck[],
	issues: UamTransactionSupportIssue[],
): void {
	for (const check of checks) {
		switch (check.kind) {
			case 'removeBranch': {
				if (
					!project.branches.includes(check.branch) &&
					project.packages.some(
						(pkg) =>
							pkg.folders.some((folder) => folder.branch === check.branch) ||
							pkg.resources.some((resource) => resource.branch === check.branch),
					)
				) {
					pushSupportIssue(
						issues,
						'branch_not_empty',
						check.path,
						`Branch "${describeValue(check.branch)}" still contains resources or folders.`,
						{ operationKind: check.operationKind },
					);
				}
				const hasSurvivingMappedResource = check.mappedResources.some((resource) =>
					project.packages.some((pkg) => pkg.resources.includes(resource)),
				);
				if (
					hasSurvivingMappedResource ||
					(!project.branches.includes(check.branch) &&
						project.packages.some((pkg) => {
							const slotIndex = pkg.branchNames.indexOf(check.branch);
							return (
								slotIndex >= 0 && pkg.resources.some((resource) => !!resource.branchItemIds[slotIndex])
							);
						}))
				) {
					pushSupportIssue(
						issues,
						'branch_referenced',
						check.path,
						`Branch "${describeValue(check.branch)}" still has mapped variant ids.`,
						{ operationKind: check.operationKind },
					);
				}
				break;
			}
			case 'removePackage': {
				if (findPackageSpec(project, check.packageId)) break;
				const referencePath = findExternalPackageReference(project, check.packageId);
				if (referencePath) {
					pushSupportIssue(
						issues,
						'package_referenced',
						check.path,
						`Package "${describeValue(check.packageId)}" is still referenced by ${referencePath}.`,
						{ operationKind: check.operationKind },
					);
				}
				break;
			}
			case 'removeComponent': {
				if (
					findComponentSpec(project, {
						packageId: check.packageId,
						componentResourceId: check.componentId,
					})
				)
					break;
				const referencePath = findExternalComponentReference(project, check.packageId, check.componentId);
				if (referencePath) {
					pushSupportIssue(
						issues,
						'component_referenced',
						check.path,
						`Component "${describeValue(check.componentId)}" is still referenced by ${referencePath}.`,
						{ operationKind: check.operationKind },
					);
				}
				break;
			}
			case 'moveComponent': {
				const finalPackage = findComponentPackageByIdentity(project, check.component);
				if (!finalPackage || finalPackage.id === check.sourcePackageId) break;
				const referencePath = findExternalComponentReference(
					project,
					check.sourcePackageId,
					check.component.id,
				);
				if (referencePath) {
					pushSupportIssue(
						issues,
						'component_referenced',
						check.path,
						`Component "${describeValue(check.component.id)}" is still referenced by ${referencePath}.`,
						{ operationKind: check.operationKind },
					);
				}
				const dependencyPath = findComponentPackageDependency(
					check.component,
					finalPackage.id,
					check.sourcePackageId,
					check.path,
				);
				if (dependencyPath) {
					pushSupportIssue(
						issues,
						'component_has_package_dependencies',
						dependencyPath,
						`Component "${describeValue(check.component.id)}" still resolves display resources from package "${describeValue(check.sourcePackageId)}".`,
						{ operationKind: check.operationKind },
					);
				}
				break;
			}
			case 'attachDisplayNode': {
				if (!projectContainsDisplayNode(project, check.node)) break;
				const reference = getComponentReference(check.node, check.ownerPackageId);
				if (
					!reference ||
					findComponentSpec(project, {
						packageId: reference.packageId,
						componentResourceId: reference.componentId,
					})
				)
					break;
				const referencePath =
					check.node.kind === 'component' ? `${check.path}.resource.resourceId` : `${check.path}.src`;
				pushSupportIssue(
					issues,
					'invalid_component_reference',
					referencePath,
					`Display node "${describeValue(check.node.id)}" references missing component "${describeValue(reference.packageId)}/${describeValue(reference.componentId)}".`,
					{ operationKind: check.operationKind },
				);
				break;
			}
			case 'removeResourceFolder': {
				const pkg = findPackageSpec(project, check.packageId);
				for (const removed of check.removedResources) {
					if (findResourceSpec(project, { packageId: check.packageId, resourceId: removed.id })) continue;
					const { sites, uninspectedBitmapFonts } = walkInboundReferenceSites(
						project,
						{ packageId: check.packageId, resourceId: removed.id },
						{ targetKindHint: removed.kind, targetNameHint: removed.name },
					);
					if (removed.kind === 'image' && uninspectedBitmapFonts.length > 0) {
						const firstFont = uninspectedBitmapFonts[0]!;
						pushSupportIssue(
							issues,
							'unavailable_resource_source_bytes',
							check.path,
							`Cannot recursively remove image "${describeValue(check.packageId)}/${describeValue(removed.id)}" because bitmap font "${describeValue(firstFont.packageId)}/${describeValue(firstFont.resourceId)}" has no hydrated .fnt sourceBytes to check glyph references.`,
							{ operationKind: check.operationKind, resourceKind: removed.kind },
						);
					}
					if (sites.length > 0) {
						const firstSite = sites[0]!;
						if (removed.kind === 'component') {
							pushSupportIssue(
								issues,
								'component_referenced',
								check.path,
								`Component "${describeValue(removed.id)}" inside folder is still referenced by ${firstSite.location.path}.`,
								{ operationKind: check.operationKind, resourceKind: removed.kind },
							);
						} else {
							pushSupportIssue(
								issues,
								'invalid_resource_reference',
								check.path,
								`Resource "${describeValue(check.packageId)}/${describeValue(removed.id)}" inside folder is still referenced by ${firstSite.location.path}.`,
								{ operationKind: check.operationKind, resourceKind: removed.kind },
							);
						}
					}
					if (pkg?.resources.some((candidate) => candidate.branchItemIds.includes(removed.id))) {
						pushSupportIssue(
							issues,
							'branch_referenced',
							check.path,
							`Resource "${describeValue(check.packageId)}/${describeValue(removed.id)}" inside folder is still mapped by a surviving resource's branchItemIds.`,
							{ operationKind: check.operationKind, resourceKind: removed.kind },
						);
					}
				}
				break;
			}
		}
	}
}
