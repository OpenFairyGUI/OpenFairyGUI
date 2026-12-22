import type { UamDisplayNode, UamPackageSettings, UamProject } from './model.js';
import {
	resolveComponentExtensionRegistry,
	validateUamComponentExtensions,
	type UamComponentExtensionRegistry,
} from './component-extensions.js';
import { applyUamNativeOperations } from './transaction-uam-apply.js';
import { isValidUamComponentProperties } from './validate.js';
import {
	UamTransactionError,
	type UamTransactionOperation,
	type UamTransactionOptions,
	type UamTransactionSupportIssue,
} from './transaction-contracts.js';
import { findComponentSpec } from './transaction-shared.js';
import {
	pushSupportIssue,
	validateDisplayNodePayload,
	validateBaselineSupport,
	validateTouchedDisplayNodeKind,
	validateLifecyclePackageSelector,
	validateLifecycleComponentSelector,
} from './preflight/support.js';
import { validateBehaviorOperation } from './preflight/behaviors.js';
import { validateDisplayPropsPayload } from './preflight/display.js';
import { hasExactKeys, isIntegerBetween, stableJson } from './preflight/values.js';
import {
	validateProjectSettingsPayload,
	validatePackageSettingsPayload,
	canonicalPackageSettings,
	packageSettingsSnapshot,
	canonicalProjectSettings,
} from './preflight/settings.js';
import { validateResourceFolderSelector } from './preflight/resource-folders.js';
import { validateResourceOperation } from './preflight/resources.js';
import {
	validateLifecycleOperationPayloads,
	validateLifecycleBatchCompatibility,
	requiresSequentialDisplayProjection,
} from './preflight/lifecycle.js';
import {
	validateProjectedGroupState,
	validateProjectedInspectorState,
	validateProjectedState,
} from './preflight/projected-state.js';
import { validateOperationShapes } from './preflight/operation-shape.js';

function validateOperationPayloads(
	project: UamProject,
	operations: UamTransactionOperation[],
	issues: UamTransactionSupportIssue[],
): void {
	const usesSequentialDisplayProjection = requiresSequentialDisplayProjection(operations);
	let projectedSettings = canonicalProjectSettings(project.settings);
	const projectedPackageSettings = new Map<string, UamPackageSettings>();
	const projectedDisplayNodes = new Map<string, UamDisplayNode>();
	for (const [operationIndex, operation] of operations.entries()) {
		const operationPath = `operations[${operationIndex}]`;
		switch (operation.kind) {
			case 'updateProjectSettings': {
				const issueCount = issues.length;
				validateProjectSettingsPayload(operation.settings, `${operationPath}.settings`, issues, operation.kind);
				if (issues.length === issueCount) {
					const nextSettings = canonicalProjectSettings(operation.settings);
					if (stableJson(nextSettings) === stableJson(projectedSettings)) {
						pushSupportIssue(
							issues,
							'project_settings_unchanged',
							`${operationPath}.settings`,
							'updateProjectSettings must change the complete settings snapshot.',
							{ operationKind: operation.kind },
						);
					} else {
						projectedSettings = nextSettings;
					}
				}
				break;
			}
			case 'updatePackageSettings': {
				const pkg = validateLifecyclePackageSelector(
					project,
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
					const current = projectedPackageSettings.get(pkg.id) ?? packageSettingsSnapshot(pkg);
					const next = canonicalPackageSettings(operation.settings);
					if (stableJson(next) === stableJson(current)) {
						pushSupportIssue(
							issues,
							'package_settings_unchanged',
							`${operationPath}.settings`,
							'updatePackageSettings must change the complete settings snapshot.',
							{ operationKind: operation.kind },
						);
					} else {
						projectedPackageSettings.set(pkg.id, next);
					}
				}
				break;
			}
			case 'renameResource':
			case 'moveResource':
			case 'setResourceFavorite':
			case 'setResourceExported':
			case 'setImageResourceProps':
			case 'setMovieClipResourceProps':
			case 'setFontResourceProps':
			case 'addResource':
			case 'replaceResourceBytes':
			case 'removeResource':
				validateResourceOperation(project, operations, operationIndex, operation, operationPath, issues);
				break;
			case 'setResourceFolderFavorite':
				if (!usesSequentialDisplayProjection) {
					validateResourceFolderSelector(
						project,
						operation.selector,
						`${operationPath}.selector`,
						issues,
						operation.kind,
					);
				}
				break;
			case 'setResourceFolderAtlas':
			case 'retargetResourceReferences':
				break;
			case 'addResourceFolder':
			case 'renameResourceFolder':
			case 'moveResourceFolder':
			case 'removeResourceFolder':
				break;
			case 'setComponentProps': {
				validateLifecycleComponentSelector(
					project,
					operation.selector,
					`${operationPath}.selector`,
					issues,
					operation.kind,
				);
				const keys = Object.keys(operation.props);
				if (
					keys.length === 0 ||
					keys.some(
						(key) => key !== 'size' && key !== 'properties' && key !== 'customData' && key !== 'relations',
					)
				) {
					pushSupportIssue(
						issues,
						'invalid_component_payload',
						`${operationPath}.props`,
						'setComponentProps.props must contain at least one of: size, properties, customData, relations.',
						{ operationKind: operation.kind },
					);
				}
				if (operation.props.size !== undefined) {
					const size = operation.props.size;
					if (
						!size ||
						typeof size !== 'object' ||
						Object.keys(size).length !== 2 ||
						!Number.isFinite(size.width) ||
						size.width < 0 ||
						!Number.isFinite(size.height) ||
						size.height < 0
					) {
						pushSupportIssue(
							issues,
							'invalid_component_payload',
							`${operationPath}.props.size`,
							'Component size must contain finite non-negative width and height values.',
							{ operationKind: operation.kind },
						);
					}
				}
				if (
					operation.props.properties !== undefined &&
					!isValidUamComponentProperties(operation.props.properties)
				) {
					pushSupportIssue(
						issues,
						'invalid_component_payload',
						`${operationPath}.props.properties`,
						'Component properties must be a complete valid property snapshot.',
						{ operationKind: operation.kind },
					);
				}
				if (operation.props.customData !== undefined && typeof operation.props.customData !== 'string') {
					pushSupportIssue(
						issues,
						'invalid_component_payload',
						`${operationPath}.props.customData`,
						'Component customData must be a string.',
						{ operationKind: operation.kind },
					);
				}
				if (operation.props.relations !== undefined) {
					const relations = operation.props.relations;
					const valid =
						Array.isArray(relations) &&
						relations.every(
							(entry) =>
								hasExactKeys(entry, ['targetNodeId', 'type', 'usePercent']) &&
								typeof entry.targetNodeId === 'string' &&
								entry.targetNodeId.length > 0 &&
								isIntegerBetween(entry.type, 0, 24) &&
								typeof entry.usePercent === 'boolean',
						);
					if (!valid) {
						pushSupportIssue(
							issues,
							'invalid_component_payload',
							`${operationPath}.props.relations`,
							'Component relations must be an array of { targetNodeId (non-empty), type (0..24), usePercent } entries.',
							{ operationKind: operation.kind },
						);
					}
				}
				break;
			}
			case 'setDisplayNodeProps': {
				if (usesSequentialDisplayProjection) break;
				validateTouchedDisplayNodeKind(
					project,
					operation.selector,
					`${operationPath}.selector.displayNodeId`,
					issues,
					operation.kind,
				);
				const nodeKey = `${operation.selector.packageId}\u0000${operation.selector.componentResourceId}\u0000${operation.selector.displayNodeId}`;
				const previousNode = projectedDisplayNodes.get(nodeKey);
				const nextNode = validateDisplayPropsPayload(
					operation,
					project,
					operationPath,
					issues,
					previousNode !== undefined ? previousNode : undefined,
				);
				if (nextNode) projectedDisplayNodes.set(nodeKey, nextNode);
				break;
			}
			case 'attachDisplayNode':
				if (usesSequentialDisplayProjection) break;
				if (!Number.isInteger(operation.atIndex) || operation.atIndex < 0) {
					pushSupportIssue(
						issues,
						'invalid_attach_index',
						`${operationPath}.atIndex`,
						'attachDisplayNode.atIndex must be a non-negative integer.',
						{ operationKind: operation.kind },
					);
				}
				validateDisplayNodePayload(
					operation.node,
					operation.selector.packageId,
					`${operationPath}.node`,
					issues,
					{
						operationKind: operation.kind,
					},
				);
				break;
			case 'detachDisplayNode':
				if (usesSequentialDisplayProjection) break;
				validateTouchedDisplayNodeKind(
					project,
					operation.selector,
					`${operationPath}.selector.displayNodeId`,
					issues,
					operation.kind,
				);
				break;
			case 'moveDisplayNode':
				if (usesSequentialDisplayProjection) break;
				validateTouchedDisplayNodeKind(
					project,
					operation.selector,
					`${operationPath}.selector.displayNodeId`,
					issues,
					operation.kind,
				);
				if (!Number.isInteger(operation.toIndex) || operation.toIndex < 0) {
					pushSupportIssue(
						issues,
						'invalid_attach_index',
						`${operationPath}.toIndex`,
						'moveDisplayNode.toIndex must be a non-negative integer.',
						{ operationKind: operation.kind },
					);
				} else {
					const component = findComponentSpec(project, operation.selector);
					if (component && operation.toIndex >= component.component.displayList.length) {
						pushSupportIssue(
							issues,
							'invalid_attach_index',
							`${operationPath}.toIndex`,
							`moveDisplayNode.toIndex must be between 0 and ${Math.max(0, component.component.displayList.length - 1)}.`,
							{ operationKind: operation.kind },
						);
					}
				}
				break;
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
				validateBehaviorOperation(project, operations, operationIndex, operation, operationPath, issues);
				break;
			case 'addBranch':
			case 'renameBranch':
			case 'removeBranch':
			case 'addPackage':
			case 'renamePackage':
			case 'removePackage':
			case 'addComponent':
			case 'removeComponent':
			case 'moveComponent':
				break;
		}
	}
}

function collectTouchedComponentExtensionOwners(operations: UamTransactionOperation[]): Set<string> {
	const owners = new Set<string>();
	for (const operation of operations) {
		switch (operation.kind) {
			case 'setComponentProps':
				owners.add(`${operation.selector.packageId}\u0000${operation.selector.componentResourceId}`);
				break;
			case 'addComponent':
				owners.add(`${operation.selector.packageId}\u0000${operation.component.id}`);
				break;
			case 'addPackage':
				for (const resource of operation.package.resources) {
					if (resource.kind === 'component') owners.add(`${operation.package.id}\u0000${resource.id}`);
				}
				break;
			case 'setDisplayNodeProps':
				if (operation.props.componentInstanceProperties !== undefined) {
					owners.add(
						`${operation.selector.packageId}\u0000${operation.selector.componentResourceId}\u0000${operation.selector.displayNodeId}`,
					);
				}
				break;
			case 'attachDisplayNode':
				owners.add(
					`${operation.selector.packageId}\u0000${operation.selector.componentResourceId}\u0000${operation.node.id}`,
				);
				break;
			case 'moveComponent':
				owners.add(`${operation.toPackageId}\u0000${operation.selector.componentResourceId}`);
				break;
		}
	}
	return owners;
}

function componentExtensionIssueKey(issue: {
	code: string;
	packageId?: string;
	resourceId?: string;
	nodeId?: string;
	extensionId?: string;
}): string {
	return `${issue.code}\0${issue.packageId ?? ''}\0${issue.resourceId ?? ''}\0${issue.nodeId ?? ''}\0${issue.extensionId ?? ''}`;
}

export function collectTransactionComponentExtensionIssues(
	baseline: UamProject,
	result: UamProject,
	operations: UamTransactionOperation[],
	registry: UamComponentExtensionRegistry,
): UamTransactionSupportIssue[] {
	const issues: UamTransactionSupportIssue[] = [];
	const baselineIssueKeys = new Set(
		validateUamComponentExtensions(baseline, registry).map(componentExtensionIssueKey),
	);
	const touchedOwners = collectTouchedComponentExtensionOwners(operations);
	for (const issue of validateUamComponentExtensions(result, registry)) {
		const ownerKey = issue.nodeId
			? `${issue.packageId ?? ''}\u0000${issue.resourceId ?? ''}\u0000${issue.nodeId}`
			: `${issue.packageId ?? ''}\u0000${issue.resourceId ?? ''}`;
		if (baselineIssueKeys.has(componentExtensionIssueKey(issue)) && !touchedOwners.has(ownerKey)) continue;
		pushSupportIssue(issues, issue.code, issue.path, issue.message);
	}
	return issues;
}

function runTransactionSupportChecks(
	project: UamProject,
	operations: UamTransactionOperation[] | undefined,
	baselineNormalized: boolean,
	options?: UamTransactionOptions,
): { issues: UamTransactionSupportIssue[]; projected?: UamProject } {
	const issues: UamTransactionSupportIssue[] = [];
	let registry: ReturnType<typeof resolveComponentExtensionRegistry>['registry'];
	if (options?.componentExtensions !== undefined) {
		const resolved = resolveComponentExtensionRegistry(options.componentExtensions);
		if (resolved.issues.length > 0) {
			for (const issue of resolved.issues) {
				pushSupportIssue(issues, issue.code, issue.path, issue.message);
			}
			return { issues };
		}
		registry = resolved.registry;
	}
	if (operations === undefined) {
		validateBaselineSupport(project, issues);
		if (registry) {
			for (const issue of validateUamComponentExtensions(project, registry)) {
				pushSupportIssue(issues, issue.code, issue.path, issue.message);
			}
		}
		return { issues };
	}
	if (!validateOperationShapes(operations, issues)) return { issues };
	const lifecycleOnly = validateLifecycleBatchCompatibility(operations, issues);
	validateOperationPayloads(project, operations, issues);
	if (lifecycleOnly && requiresSequentialDisplayProjection(operations)) {
		validateLifecycleOperationPayloads(project, operations, issues);
	}
	validateProjectedGroupState(project, operations, issues, { baselineNormalized });
	validateProjectedInspectorState(project, operations, issues);
	const projected = validateProjectedState(project, operations, issues, { baselineNormalized });
	if (registry && issues.length === 0) {
		let extensionTarget = projected;
		if (!extensionTarget) {
			try {
				extensionTarget = applyUamNativeOperations(project, operations, {
					cloneBytes: false,
					validateAttachedGears: true,
				});
			} catch (error) {
				pushSupportIssue(
					issues,
					'projection_failed',
					'operations',
					`Cannot project transaction for component extension validation: ${error instanceof Error ? error.message : String(error)}`,
					error instanceof UamTransactionError
						? { operationIndex: error.opIndex, operationId: error.opId, operationKind: error.opKind }
						: {},
				);
			}
		}
		if (extensionTarget) {
			issues.push(...collectTransactionComponentExtensionIssues(project, extensionTarget, operations, registry));
		}
	}
	return { issues, projected };
}

export function validateTransactionSupport(
	project: UamProject,
	operations?: UamTransactionOperation[],
	options?: UamTransactionOptions,
): UamTransactionSupportIssue[] {
	return runTransactionSupportChecks(project, operations, false, options).issues;
}

function transactionUnsupportedError(issues: UamTransactionSupportIssue[]): UamTransactionError {
	return new UamTransactionError(
		`Phase A transaction support check failed:\n${issues.map((issue) => `- ${issue.path}: ${issue.message}`).join('\n')}`,
		{
			code: 'transaction_unsupported',
			opIndex: issues[0].operationIndex,
			opId: issues[0].operationId,
			opKind: issues[0].operationKind,
			issues,
		},
	);
}

export function assertTransactionOperationShapes(operations: unknown): asserts operations is UamTransactionOperation[] {
	const issues: UamTransactionSupportIssue[] = [];
	if (!validateOperationShapes(operations, issues)) throw transactionUnsupportedError(issues);
}

export function assertTransactionSupported(
	project: UamProject,
	operations?: UamTransactionOperation[],
	options?: UamTransactionOptions,
): void {
	const issues = validateTransactionSupport(project, operations, options);
	if (issues.length > 0) throw transactionUnsupportedError(issues);
}

export function assertNormalizedTransactionSupportedAndProject(
	baseline: UamProject,
	operations: UamTransactionOperation[],
	options?: UamTransactionOptions,
): UamProject | undefined {
	const { issues, projected } = runTransactionSupportChecks(baseline, operations, true, options);
	if (issues.length > 0) throw transactionUnsupportedError(issues);
	return projected;
}
