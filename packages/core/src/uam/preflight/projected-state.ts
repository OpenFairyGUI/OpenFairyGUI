import { type UamPackage, type UamProject, UAM_SUPPORTED_TRANSACTION_SCOPE } from '../model.js';
import { normalizeUamProjectInternal } from '../normalize.js';
import { parseUamControllerOverrides } from '../property-rules/component-instance.js';
import { validateUamProject } from '../validate.js';
import {
	UamTransactionError,
	type UamDisplayNodeSelector,
	type UamTransactionOperation,
	type UamTransactionSupportIssue,
	type UamTransactionSupportIssueCode,
} from '../transaction-contracts.js';
import {
	findComponentSpec,
	findComponentSpecWithPath,
	findDisplayNodeSpec,
	findDisplayNodeSpecWithPath,
	isDisplayListRewriteOperation,
	isLifecycleOperation,
	isResourceLifecycleOperation,
	isUamNativeOperation,
} from '../transaction-shared.js';
import { applyUamNativeOperations } from '../transaction-uam-apply.js';
import { collectUiReferences, findUiResource } from '../ui-references.js';
import { pushSupportIssue } from './support.js';
import { describeValue } from './values.js';

interface ProjectedResourceReferenceIssue {
	key: string;
	path: string;
	message: string;
}

function collectProjectedResourceReferenceIssues(project: UamProject): ProjectedResourceReferenceIssue[] {
	const issues: ProjectedResourceReferenceIssue[] = [];
	const findResource = (packageId: string, resourceId: string) =>
		project.packages.find((pkg) => pkg.id === packageId)?.resources.find((resource) => resource.id === resourceId);
	const pushMissing = (
		key: string,
		path: string,
		packageId: string,
		resourceId: string,
		expectedKinds: readonly UamPackage['resources'][number]['kind'][],
	) => {
		const target = findResource(packageId, resourceId);
		if (target && expectedKinds.includes(target.kind)) return;
		issues.push({
			key,
			path,
			message: `Resource reference "${describeValue(packageId)}/${describeValue(resourceId)}" must target ${expectedKinds.join(' or ')}.`,
		});
	};
	const pushMissingUi = (
		key: string,
		path: string,
		value: unknown,
		expectedKinds: readonly UamPackage['resources'][number]['kind'][],
	) => {
		// Non-string values are reported by model validation.
		if (typeof value !== 'string' || !value.startsWith('ui://')) return;
		const target = findUiResource(project, value);
		if (target && expectedKinds.includes(target.kind)) return;
		issues.push({
			key,
			path,
			message: `Resource reference "${describeValue(value)}" must target ${expectedKinds.join(' or ')}.`,
		});
	};
	const componentKinds = ['component'] as const;
	const visualKinds = ['image', 'movieClip', 'component', 'spine', 'dragonBones'] as const;
	const binaryKinds = ['image', 'sound', 'misc', 'swf', 'font', 'movieClip', 'spine', 'dragonBones'] as const;
	const resourceKinds = UAM_SUPPORTED_TRANSACTION_SCOPE.resourceKinds;

	for (const pkg of project.packages) {
		for (const resource of pkg.resources) {
			if (resource.kind === 'font') {
				const textureId = describeValue(resource.font?.textureId ?? '');
				if (textureId) {
					pushMissing(
						`${describeValue(pkg.id)}/${describeValue(resource.id)}/font.textureId`,
						`packages.${describeValue(pkg.id)}.resources.${describeValue(resource.id)}.font.textureId`,
						pkg.id,
						textureId,
						['image'],
					);
				}
			}
			if (resource.kind === 'spine' || resource.kind === 'dragonBones') {
				const requireIds = Array.isArray(resource.skeleton?.requireIds)
					? resource.skeleton.requireIds.filter((value): value is string => typeof value === 'string')
					: [];
				for (const [requireIndex, requireId] of requireIds.entries()) {
					pushMissing(
						`${describeValue(pkg.id)}/${describeValue(resource.id)}/skeleton.requireIds/${describeValue(requireId)}`,
						`packages.${describeValue(pkg.id)}.resources.${describeValue(resource.id)}.skeleton.requireIds.${requireIndex}`,
						pkg.id,
						requireId,
						binaryKinds,
					);
				}
			}
			if (resource.kind !== 'component') continue;
			const componentPath = `packages.${describeValue(pkg.id)}.resources.${describeValue(resource.id)}.component`;
			const componentRefs = [
				['vtScrollBarRes', resource.component.properties.vtScrollBarRes],
				['hzScrollBarRes', resource.component.properties.hzScrollBarRes],
				['headerRes', resource.component.properties.headerRes],
				['footerRes', resource.component.properties.footerRes],
				['dropdown', resource.component.properties.dropdown],
			] as const;
			for (const [field, value] of componentRefs) {
				pushMissingUi(
					`${describeValue(pkg.id)}/${describeValue(resource.id)}/properties/${field}`,
					`${componentPath}.properties.${field}`,
					value,
					componentKinds,
				);
			}
			pushMissingUi(
				`${describeValue(pkg.id)}/${describeValue(resource.id)}/properties/sound`,
				`${componentPath}.properties.sound`,
				resource.component.properties.sound,
				['sound'],
			);
			pushMissingUi(
				`${describeValue(pkg.id)}/${describeValue(resource.id)}/properties/designImage`,
				`${componentPath}.properties.designImage`,
				resource.component.properties.designImage,
				['image'],
			);
			for (const field of ['showSound', 'hideSound'] as const) {
				pushMissingUi(
					`${describeValue(pkg.id)}/${describeValue(resource.id)}/properties/${field}`,
					`${componentPath}.properties.${field}`,
					resource.component.properties[field],
					['sound'],
				);
			}
			for (const node of resource.component.displayList) {
				const nodeKey = `${describeValue(pkg.id)}/${describeValue(resource.id)}/${describeValue(node.id)}`;
				const nodePath = `packages.${describeValue(pkg.id)}.resources.${describeValue(resource.id)}.component.displayList.${describeValue(node.id)}`;
				if (node.kind === 'image' && node.resource.resourceId) {
					pushMissing(
						`${nodeKey}/resource`,
						`${nodePath}.resource`,
						node.resource.packageId || pkg.id,
						node.resource.resourceId,
						['image'],
					);
				} else if (node.kind === 'movieClip' && node.resource.resourceId) {
					pushMissing(
						`${nodeKey}/resource`,
						`${nodePath}.resource`,
						node.resource.packageId || pkg.id,
						node.resource.resourceId,
						['movieClip'],
					);
				} else if (node.kind === 'component' && node.resource.resourceId) {
					pushMissing(
						`${nodeKey}/resource`,
						`${nodePath}.resource`,
						node.resource.packageId || pkg.id,
						node.resource.resourceId,
						componentKinds,
					);
				} else if ('packageId' in node && 'src' in node && node.src) {
					pushMissing(
						`${nodeKey}/src`,
						`${nodePath}.src`,
						node.packageId || pkg.id,
						node.src,
						componentKinds,
					);
				}
				if (node.kind === 'text' || node.kind === 'richText' || node.kind === 'textInput') {
					pushMissingUi(`${nodeKey}/font`, `${nodePath}.font`, node.font, ['font']);
					for (const [referenceIndex, reference] of collectUiReferences(node.text).entries()) {
						pushMissingUi(
							`${nodeKey}/text/${reference}`,
							`${nodePath}.text.${referenceIndex}`,
							reference,
							resourceKinds,
						);
					}
				}
				if (node.kind === 'loader' || node.kind === 'loader3D') {
					pushMissingUi(`${nodeKey}/url`, `${nodePath}.url`, node.url, visualKinds);
				}
				if (node.kind === 'list' || node.kind === 'tree') {
					const listRefs = [
						['defaultItem', node.defaultItem],
						['src', node.src],
						['vtScrollBarRes', node.vtScrollBarRes],
						['hzScrollBarRes', node.hzScrollBarRes],
						['headerRes', node.headerRes],
						['footerRes', node.footerRes],
					] as const;
					for (const [field, value] of listRefs) {
						pushMissingUi(`${nodeKey}/${field}`, `${nodePath}.${field}`, value, componentKinds);
					}
					for (const [itemIndex, item] of node.listItems.entries()) {
						pushMissingUi(
							`${nodeKey}/items/${itemIndex}/url`,
							`${nodePath}.listItems.${itemIndex}.url`,
							item.url ?? '',
							componentKinds,
						);
						pushMissingUi(
							`${nodeKey}/items/${itemIndex}/icon`,
							`${nodePath}.listItems.${itemIndex}.icon`,
							item.icon ?? '',
							visualKinds,
						);
						pushMissingUi(
							`${nodeKey}/items/${itemIndex}/selectedIcon`,
							`${nodePath}.listItems.${itemIndex}.selectedIcon`,
							item.selectedIcon ?? '',
							visualKinds,
						);
						for (const [overrideIndex, override] of (item.propertyOverrides ?? []).entries()) {
							if (override.propertyId === 1) {
								pushMissingUi(
									`${nodeKey}/items/${itemIndex}/propertyOverrides/${overrideIndex}`,
									`${nodePath}.listItems.${itemIndex}.propertyOverrides.${overrideIndex}.value`,
									override.value,
									visualKinds,
								);
							} else {
								for (const [referenceIndex, reference] of collectUiReferences(
									override.value,
								).entries()) {
									pushMissingUi(
										`${nodeKey}/items/${itemIndex}/propertyOverrides/${overrideIndex}/${reference}`,
										`${nodePath}.listItems.${itemIndex}.propertyOverrides.${overrideIndex}.value.${referenceIndex}`,
										reference,
										resourceKinds,
									);
								}
							}
						}
					}
				}
				if (node.kind === 'component') {
					for (const [overrideIndex, override] of (node.propertyOverrides ?? []).entries()) {
						if (override.propertyId === 1) {
							pushMissingUi(
								`${nodeKey}/propertyOverrides/${overrideIndex}`,
								`${nodePath}.propertyOverrides.${overrideIndex}.value`,
								override.value,
								visualKinds,
							);
						} else {
							for (const [referenceIndex, reference] of collectUiReferences(override.value).entries()) {
								pushMissingUi(
									`${nodeKey}/propertyOverrides/${overrideIndex}/${reference}`,
									`${nodePath}.propertyOverrides.${overrideIndex}.value.${referenceIndex}`,
									reference,
									resourceKinds,
								);
							}
						}
					}
				}
				if (node.kind === 'component' && node.instanceProperties) {
					const instance = node.instanceProperties;
					if ('icon' in instance) {
						pushMissingUi(
							`${nodeKey}/instance/icon`,
							`${nodePath}.instanceProperties.icon`,
							instance.icon,
							visualKinds,
						);
					}
					if (instance.extensionType === 'Button') {
						pushMissingUi(
							`${nodeKey}/instance/selectedIcon`,
							`${nodePath}.instanceProperties.selectedIcon`,
							instance.selectedIcon,
							visualKinds,
						);
					}
					if (
						instance.extensionType === 'Button' ||
						instance.extensionType === 'Label' ||
						instance.extensionType === 'ComboBox' ||
						instance.extensionType === 'ProgressBar'
					) {
						pushMissingUi(
							`${nodeKey}/instance/sound`,
							`${nodePath}.instanceProperties.sound`,
							instance.sound,
							['sound'],
						);
					}
					if (instance.extensionType === 'ComboBox') {
						for (const [itemIndex, item] of instance.items.entries()) {
							pushMissingUi(
								`${nodeKey}/instance/items/${itemIndex}/icon`,
								`${nodePath}.instanceProperties.items.${itemIndex}.icon`,
								item.icon ?? '',
								visualKinds,
							);
						}
					}
				}
				if ('icon' in node) {
					pushMissingUi(`${nodeKey}/icon`, `${nodePath}.icon`, node.icon, visualKinds);
				}
				if ('selectedIcon' in node) {
					pushMissingUi(
						`${nodeKey}/selectedIcon`,
						`${nodePath}.selectedIcon`,
						node.selectedIcon,
						visualKinds,
					);
				}
				if ('icons' in node) {
					for (const [iconIndex, icon] of node.icons.entries()) {
						pushMissingUi(
							`${nodeKey}/icons/${iconIndex}`,
							`${nodePath}.icons.${iconIndex}`,
							icon,
							visualKinds,
						);
					}
				}
				if ('sound' in node) {
					pushMissingUi(`${nodeKey}/sound`, `${nodePath}.sound`, node.sound, ['sound']);
				}
				for (const [gearIndex, gear] of node.gears.entries()) {
					for (const [referenceIndex, reference] of collectUiReferences(gear).entries()) {
						pushMissingUi(
							`${nodeKey}/gears/${gearIndex}/${reference}`,
							`${nodePath}.gears.${gearIndex}.${referenceIndex}`,
							reference,
							resourceKinds,
						);
					}
				}
			}
			for (const [transitionIndex, transition] of resource.component.transitions.entries()) {
				for (const [itemIndex, item] of transition.items.entries()) {
					for (const [field, value] of [
						['startValue', item.startValue],
						['endValue', item.endValue],
					] as const) {
						for (const [referenceIndex, reference] of collectUiReferences(value).entries()) {
							pushMissingUi(
								`${describeValue(pkg.id)}/${describeValue(resource.id)}/transitions/${transitionIndex}/${itemIndex}/${field}/${reference}`,
								`${componentPath}.transitions.${transitionIndex}.items.${itemIndex}.${field}.${referenceIndex}`,
								reference,
								resourceKinds,
							);
						}
					}
				}
			}
		}
	}
	return issues;
}

function collectTouchedGroupPaths(project: UamProject, operations: UamTransactionOperation[]): Set<string> {
	const paths = new Set<string>();
	for (const operation of operations) {
		if (operation.kind !== 'setDisplayNodeProps' || operation.props.group === undefined) continue;
		const found = findDisplayNodeSpecWithPath(project, operation.selector);
		if (found) paths.add(`${found.path}.group`);
	}
	return paths;
}

function collectTouchedPageControllerPaths(project: UamProject, operations: UamTransactionOperation[]): Set<string> {
	const paths = new Set<string>();
	for (const operation of operations) {
		if (operation.kind !== 'setDisplayNodeProps' || operation.props.pageController === undefined) continue;
		const found = findDisplayNodeSpecWithPath(project, operation.selector);
		if (found) paths.add(`${found.path}.pageController`);
	}
	return paths;
}

function collectTouchedComponentRelationPrefixes(
	project: UamProject,
	operations: UamTransactionOperation[],
): Set<string> {
	const prefixes = new Set<string>();
	for (const operation of operations) {
		if (operation.kind !== 'setComponentProps' || operation.props.relations === undefined) continue;
		const found = findComponentSpecWithPath(project, operation.selector);
		if (found) prefixes.add(`${found.path}.component.relations[`);
	}
	return prefixes;
}

interface TouchedPropertyOverrideReferenceScopes {
	componentPropertyOverridePrefixes: Set<string>;
	listItemPropertyOverrideNodeKeys: Set<string>;
}

function collectTouchedPropertyOverrideReferenceScopes(
	operations: UamTransactionOperation[],
): TouchedPropertyOverrideReferenceScopes {
	const componentPropertyOverridePrefixes = new Set<string>();
	const listItemPropertyOverrideNodeKeys = new Set<string>();
	const addNodeScopes = (packageId: string, componentResourceId: string, displayNodeId: string) => {
		const nodeKey = `${describeValue(packageId)}/${describeValue(componentResourceId)}/${describeValue(displayNodeId)}`;
		componentPropertyOverridePrefixes.add(`${nodeKey}/propertyOverrides/`);
		listItemPropertyOverrideNodeKeys.add(nodeKey);
	};
	for (const operation of operations) {
		if (operation.kind === 'setDisplayNodeProps') {
			const nodeKey = `${describeValue(operation.selector.packageId)}/${describeValue(operation.selector.componentResourceId)}/${describeValue(operation.selector.displayNodeId)}`;
			if (operation.props.propertyOverrides !== undefined) {
				componentPropertyOverridePrefixes.add(`${nodeKey}/propertyOverrides/`);
			}
			if (operation.props.listProperties !== undefined) {
				listItemPropertyOverrideNodeKeys.add(nodeKey);
			}
		} else if (operation.kind === 'attachDisplayNode') {
			addNodeScopes(operation.selector.packageId, operation.selector.componentResourceId, operation.node.id);
		} else if (operation.kind === 'addComponent') {
			for (const node of operation.component.component.displayList) {
				addNodeScopes(operation.selector.packageId, operation.component.id, node.id);
			}
		} else if (operation.kind === 'addPackage') {
			for (const resource of operation.package.resources) {
				if (resource.kind !== 'component') continue;
				for (const node of resource.component.displayList) {
					addNodeScopes(operation.package.id, resource.id, node.id);
				}
			}
		}
	}
	return { componentPropertyOverridePrefixes, listItemPropertyOverrideNodeKeys };
}

function matchesTouchedPropertyOverrideKey(key: string, scopes: TouchedPropertyOverrideReferenceScopes): boolean {
	for (const prefix of scopes.componentPropertyOverridePrefixes) {
		if (key.startsWith(prefix)) return true;
	}
	for (const nodeKey of scopes.listItemPropertyOverrideNodeKeys) {
		if (key.startsWith(`${nodeKey}/items/`) && key.includes('/propertyOverrides/')) return true;
	}
	return false;
}

function collectTouchedFontTextureKeys(operations: UamTransactionOperation[]): Set<string> {
	const keys = new Set<string>();
	for (const operation of operations) {
		if (operation.kind !== 'setFontResourceProps' || operation.props.textureId === undefined) continue;
		keys.add(
			`${describeValue(operation.selector.packageId)}/${describeValue(operation.selector.resourceId)}/font.textureId`,
		);
	}
	return keys;
}

function collectTouchedSkeletonRequirePrefixes(operations: UamTransactionOperation[]): Set<string> {
	const prefixes = new Set<string>();
	for (const operation of operations) {
		if (operation.kind !== 'setSkeletonResourceProps' || operation.props.requireIds === undefined) continue;
		prefixes.add(
			`${describeValue(operation.selector.packageId)}/${describeValue(operation.selector.resourceId)}/skeleton.requireIds/`,
		);
	}
	return prefixes;
}

function mapProjectedValidationCode(path: string): UamTransactionSupportIssueCode {
	if (path.endsWith('.group')) return 'invalid_group_reference';
	if (/\.component\.relations\[\d+\]$/.test(path)) return 'invalid_component_payload';
	if (/\.displayList\[\d+\]\.pageController$/.test(path)) return 'invalid_display_node_payload';
	return 'invalid_resource_payload';
}

function validateProjectedControllerOverrides(
	projected: UamProject,
	operations: UamTransactionOperation[],
	issues: UamTransactionSupportIssue[],
): void {
	const touched = new Map<
		string,
		{
			selector: UamDisplayNodeSelector;
			issuePath: string;
			operationKind: UamTransactionOperation['kind'];
		}
	>();
	const record = (
		selector: UamDisplayNodeSelector,
		issuePath: string,
		operationKind: UamTransactionOperation['kind'],
	) => {
		const key = `${selector.packageId}\0${selector.componentResourceId}\0${selector.displayNodeId}`;
		touched.set(key, { selector, issuePath, operationKind });
	};
	for (const [operationIndex, operation] of operations.entries()) {
		if (operation.kind === 'setDisplayNodeProps' && operation.props.controllerOverrides !== undefined) {
			record(operation.selector, `operations[${operationIndex}].props.controllerOverrides`, operation.kind);
		} else if (
			operation.kind === 'attachDisplayNode' &&
			operation.node.kind === 'component' &&
			operation.node.controllerOverrides !== undefined
		) {
			record(
				{
					packageId: operation.selector.packageId,
					componentResourceId: operation.selector.componentResourceId,
					displayNodeId: operation.node.id,
				},
				`operations[${operationIndex}].node.controllerOverrides`,
				operation.kind,
			);
		} else if (operation.kind === 'addComponent') {
			for (const [nodeIndex, node] of operation.component.component.displayList.entries()) {
				if (node.kind === 'component' && node.controllerOverrides !== undefined) {
					record(
						{
							packageId: operation.selector.packageId,
							componentResourceId: operation.component.id,
							displayNodeId: node.id,
						},
						`operations[${operationIndex}].component.component.displayList[${nodeIndex}].controllerOverrides`,
						operation.kind,
					);
				}
			}
		} else if (operation.kind === 'addPackage') {
			for (const [resourceIndex, resource] of operation.package.resources.entries()) {
				if (resource.kind !== 'component') continue;
				for (const [nodeIndex, node] of resource.component.displayList.entries()) {
					if (node.kind === 'component' && node.controllerOverrides !== undefined) {
						record(
							{
								packageId: operation.package.id,
								componentResourceId: resource.id,
								displayNodeId: node.id,
							},
							`operations[${operationIndex}].package.resources[${resourceIndex}].component.displayList[${nodeIndex}].controllerOverrides`,
							operation.kind,
						);
					}
				}
			}
		}
	}
	for (const { selector, issuePath, operationKind } of touched.values()) {
		const node = findDisplayNodeSpec(projected, selector);
		if (!node || node.kind !== 'component' || !node.controllerOverrides) continue;
		const targetComponent = findComponentSpec(projected, {
			packageId: node.resource.packageId || selector.packageId,
			componentResourceId: node.resource.resourceId,
		});
		if (!targetComponent) continue;
		const parsed = parseUamControllerOverrides(node.controllerOverrides);
		if (!parsed.valid) continue;
		for (const { controllerName, pageId } of parsed.pairs) {
			const controller = targetComponent.component.controllers.find(
				(candidate) => candidate.name === controllerName,
			);
			if (!controller) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					issuePath,
					`Unknown controller "${describeValue(controllerName)}" on referenced component "${describeValue(targetComponent.id)}".`,
					{ operationKind, nodeKind: 'component', field: 'controllerOverrides' },
				);
				continue;
			}
			if (!controller.pages.some((page) => page.id === pageId)) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					issuePath,
					`Unknown page id "${describeValue(pageId)}" for controller "${describeValue(controllerName)}" on referenced component "${describeValue(targetComponent.id)}".`,
					{ operationKind, nodeKind: 'component', field: 'controllerOverrides' },
				);
			}
		}
	}
}

export function validateProjectedState(
	project: UamProject,
	operations: UamTransactionOperation[],
	issues: UamTransactionSupportIssue[],
	options?: { baselineNormalized?: boolean },
): UamProject | undefined {
	if (issues.length > 0 || !operations.every(isUamNativeOperation)) return undefined;
	const initialIssueCount = issues.length;
	let projected: UamProject;
	try {
		projected = applyUamNativeOperations(project, operations, { cloneBytes: false });
	} catch (error) {
		pushSupportIssue(
			issues,
			'projection_failed',
			'operations',
			`Cannot project transaction: ${error instanceof Error ? error.message : String(error)}`,
			error instanceof UamTransactionError
				? { operationIndex: error.opIndex, operationId: error.opId, operationKind: error.opKind }
				: {},
		);
		return undefined;
	}
	const normalizedBaseline = options?.baselineNormalized
		? project
		: normalizeUamProjectInternal(project, { cloneBytes: false });
	const baselineValidationIssues = new Set(
		validateUamProject(normalizedBaseline).map((issue) => `${issue.path}\0${issue.message}`),
	);
	const touchedGroupPaths = collectTouchedGroupPaths(projected, operations);
	const touchedPageControllerPaths = collectTouchedPageControllerPaths(projected, operations);
	const touchedComponentRelationPrefixes = collectTouchedComponentRelationPrefixes(projected, operations);
	for (const issue of validateUamProject(projected)) {
		const isTouched =
			touchedGroupPaths.has(issue.path) ||
			touchedPageControllerPaths.has(issue.path) ||
			[...touchedComponentRelationPrefixes].some((prefix) => issue.path.startsWith(prefix));
		if (baselineValidationIssues.has(`${issue.path}\0${issue.message}`) && !isTouched) continue;
		pushSupportIssue(issues, mapProjectedValidationCode(issue.path), issue.path, issue.message);
	}
	validateProjectedControllerOverrides(projected, operations, issues);
	const hasFullReferenceCheckTrigger =
		operations.some(isLifecycleOperation) ||
		operations.some(isResourceLifecycleOperation) ||
		operations.some(isDisplayListRewriteOperation) ||
		operations.some(
			(operation) =>
				operation.kind === 'setDisplayNodeProps' &&
				(operation.props.componentInstanceProperties !== undefined ||
					operation.props.propertyOverrides !== undefined),
		) ||
		operations.some(
			(operation) => operation.kind === 'setComponentProps' && operation.props.properties !== undefined,
		) ||
		operations.some(
			(operation) => operation.kind === 'setFontResourceProps' && operation.props.textureId !== undefined,
		) ||
		operations.some(
			(operation) => operation.kind === 'setSkeletonResourceProps' && operation.props.requireIds !== undefined,
		) ||
		operations.some((operation) => operation.kind === 'removeResourceFolder' && operation.recursive === true) ||
		operations.some((operation) => operation.kind === 'moveResourceToPackage') ||
		operations.some((operation) => operation.kind === 'setResourceBranchOverride') ||
		operations.some((operation) => operation.kind === 'retargetResourceReferences');
	const touchedPropertyOverrideScopes = collectTouchedPropertyOverrideReferenceScopes(operations);
	if (hasFullReferenceCheckTrigger) {
		const baselineReferenceKeys = new Set(
			collectProjectedResourceReferenceIssues(normalizedBaseline).map((issue) => issue.key),
		);
		const touchedFontTextureKeys = collectTouchedFontTextureKeys(operations);
		const touchedSkeletonRequirePrefixes = collectTouchedSkeletonRequirePrefixes(operations);
		for (const issue of collectProjectedResourceReferenceIssues(projected)) {
			const isTouched =
				touchedFontTextureKeys.has(issue.key) ||
				[...touchedSkeletonRequirePrefixes].some((prefix) => issue.key.startsWith(prefix)) ||
				matchesTouchedPropertyOverrideKey(issue.key, touchedPropertyOverrideScopes);
			if (baselineReferenceKeys.has(issue.key) && !isTouched) continue;
			pushSupportIssue(issues, 'invalid_resource_reference', issue.path, issue.message);
		}
	} else if (touchedPropertyOverrideScopes.listItemPropertyOverrideNodeKeys.size > 0) {
		for (const issue of collectProjectedResourceReferenceIssues(projected)) {
			if (!matchesTouchedPropertyOverrideKey(issue.key, touchedPropertyOverrideScopes)) continue;
			pushSupportIssue(issues, 'invalid_resource_reference', issue.path, issue.message);
		}
	}
	return issues.length === initialIssueCount ? projected : undefined;
}

export function validateProjectedInspectorState(
	project: UamProject,
	operations: UamTransactionOperation[],
	issues: UamTransactionSupportIssue[],
): void {
	if (issues.length > 0 || operations.every(isUamNativeOperation)) return;
	const hasInspectorTarget = operations.some(
		(operation) =>
			(operation.kind === 'setComponentProps' && operation.props.relations !== undefined) ||
			(operation.kind === 'setDisplayNodeProps' &&
				(operation.props.pageController !== undefined ||
					operation.props.controllerOverrides !== undefined ||
					operation.props.propertyOverrides !== undefined ||
					operation.props.listProperties !== undefined)) ||
			operation.kind === 'attachDisplayNode' ||
			operation.kind === 'addComponent' ||
			operation.kind === 'addPackage',
	);
	if (!hasInspectorTarget) return;
	let projected: UamProject;
	try {
		projected = applyUamNativeOperations(project, operations, { cloneBytes: false });
	} catch (error) {
		pushSupportIssue(
			issues,
			'projection_failed',
			'operations',
			`Cannot project transaction: ${error instanceof Error ? error.message : String(error)}`,
			error instanceof UamTransactionError
				? { operationIndex: error.opIndex, operationId: error.opId, operationKind: error.opKind }
				: {},
		);
		return;
	}
	const touchedPageControllerPaths = collectTouchedPageControllerPaths(projected, operations);
	const touchedComponentRelationPrefixes = collectTouchedComponentRelationPrefixes(projected, operations);
	for (const issue of validateUamProject(projected)) {
		if (touchedPageControllerPaths.has(issue.path)) {
			pushSupportIssue(issues, 'invalid_display_node_payload', issue.path, issue.message);
		} else if ([...touchedComponentRelationPrefixes].some((prefix) => issue.path.startsWith(prefix))) {
			pushSupportIssue(issues, 'invalid_component_payload', issue.path, issue.message);
		}
	}
	validateProjectedControllerOverrides(projected, operations, issues);
	const touchedPropertyOverrideScopes = collectTouchedPropertyOverrideReferenceScopes(operations);
	if (
		touchedPropertyOverrideScopes.componentPropertyOverridePrefixes.size > 0 ||
		touchedPropertyOverrideScopes.listItemPropertyOverrideNodeKeys.size > 0
	) {
		for (const issue of collectProjectedResourceReferenceIssues(projected)) {
			if (matchesTouchedPropertyOverrideKey(issue.key, touchedPropertyOverrideScopes)) {
				pushSupportIssue(issues, 'invalid_resource_reference', issue.path, issue.message);
			}
		}
	}
}

export function validateProjectedGroupState(
	project: UamProject,
	operations: UamTransactionOperation[],
	issues: UamTransactionSupportIssue[],
	options?: { baselineNormalized?: boolean },
): void {
	if (issues.length > 0 || operations.every(isUamNativeOperation)) return;
	const relevantOperations = operations.filter(
		(operation) =>
			isLifecycleOperation(operation) ||
			isDisplayListRewriteOperation(operation) ||
			(operation.kind === 'setDisplayNodeProps' && operation.props.group !== undefined),
	);
	let projected: UamProject;
	try {
		projected =
			relevantOperations.length === 0
				? options?.baselineNormalized
					? project
					: normalizeUamProjectInternal(project, { cloneBytes: false })
				: applyUamNativeOperations(project, relevantOperations, { cloneBytes: false });
	} catch (error) {
		pushSupportIssue(
			issues,
			'projection_failed',
			'operations',
			`Cannot project transaction: ${error instanceof Error ? error.message : String(error)}`,
			error instanceof UamTransactionError
				? {
						operationIndex:
							error.opIndex === undefined
								? undefined
								: operations.indexOf(relevantOperations[error.opIndex]),
						operationId: error.opId,
						operationKind: error.opKind,
					}
				: {},
		);
		return;
	}
	for (const issue of validateUamProject(projected)) {
		if (!issue.path.endsWith('.group')) continue;
		pushSupportIssue(issues, 'invalid_group_reference', issue.path, issue.message);
	}
}
