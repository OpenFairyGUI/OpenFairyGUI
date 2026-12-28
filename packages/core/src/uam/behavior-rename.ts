import { ControllerActionType, TransitionActionType } from '../constants.js';
import type { UamComponentResource, UamDisplayNode, UamProject } from './model.js';
import { parseUamControllerOverrides } from './property-rules/component-instance.js';
import { resolveUiSelector } from './resource-reference-walkers.js';
import {
	UamTransactionError,
	type RenameControllerOperation,
	type RenameTransitionOperation,
	type UamComponentSelector,
	type UamResourceSelector,
	type UamTransactionNoopPolicy,
	type UamTransactionSupportIssue,
} from './transaction-contracts.js';
import { findComponentSpec, findPackageSpec, selectorDetails } from './transaction-shared.js';
import { pushSupportIssue, validateLifecycleComponentSelector } from './preflight/support.js';
import { describeValue } from './preflight/values.js';

function resolveComponentTargetOfNode(ownerPkgId: string, node: UamDisplayNode): UamComponentSelector | null {
	if (node.kind === 'component' && node.resource.resourceId) {
		return {
			packageId: node.resource.packageId || ownerPkgId,
			componentResourceId: node.resource.resourceId,
		};
	}
	if ('src' in node && 'packageId' in node && typeof node.src === 'string' && node.src) {
		return {
			packageId: node.packageId || ownerPkgId,
			componentResourceId: node.src,
		};
	}
	return null;
}

function sameComponentTarget(
	candidate: UamComponentSelector | UamResourceSelector | null | undefined,
	target: UamComponentSelector,
): boolean {
	if (!candidate) return false;
	const resourceId = 'componentResourceId' in candidate ? candidate.componentResourceId : candidate.resourceId;
	return candidate.packageId === target.packageId && resourceId === target.componentResourceId;
}

function resolveListSrcTarget(project: UamProject, ownerPkgId: string, src: string): UamResourceSelector | null {
	if (!src) return null;
	if (src.startsWith('ui://')) return resolveUiSelector(project, src);
	return { packageId: ownerPkgId, resourceId: src };
}

function loaderMayReferenceComponent(
	project: UamProject,
	loaderNode: Extract<UamDisplayNode, { kind: 'loader' }>,
	target: UamComponentSelector,
): boolean {
	if (!loaderNode.url) return true;
	if (sameComponentTarget(resolveUiSelector(project, loaderNode.url), target)) return true;
	for (const gear of loaderNode.gears) {
		if (gear.kind !== 'icon') continue;
		if (
			gear.defaultValue?.icon &&
			sameComponentTarget(resolveUiSelector(project, gear.defaultValue.icon), target)
		) {
			return true;
		}
		for (const state of gear.states) {
			if (state.value?.icon && sameComponentTarget(resolveUiSelector(project, state.value.icon), target)) {
				return true;
			}
		}
	}
	return false;
}

function rewriteControllerOverrideCsv(
	raw: string,
	oldName: string,
	newName: string,
): { changed: boolean; value: string; conflict: boolean } {
	const parsed = parseUamControllerOverrides(raw);
	if (!parsed.valid || parsed.pairs.length === 0) {
		return { changed: false, value: raw, conflict: false };
	}
	if (!parsed.pairs.some((pair) => pair.controllerName === oldName)) {
		return { changed: false, value: raw, conflict: false };
	}
	if (parsed.pairs.some((pair) => pair.controllerName === newName)) {
		return { changed: false, value: raw, conflict: true };
	}
	const rewritten = parsed.pairs
		.map((pair) => `${pair.controllerName === oldName ? newName : pair.controllerName},${pair.pageId}`)
		.join(',');
	return { changed: true, value: rewritten, conflict: false };
}

export function validateRenameControllerOperation(
	project: UamProject,
	operation: RenameControllerOperation,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
	noopPolicy: UamTransactionNoopPolicy = 'error',
): void {
	const component = validateLifecycleComponentSelector(
		project,
		operation.selector,
		`${operationPath}.selector`,
		issues,
		operation.kind,
	);
	const oldName = operation.selector.controllerName;
	const newName = operation.newName;
	if (!newName || newName.trim() !== newName || newName.includes(',')) {
		pushSupportIssue(
			issues,
			'invalid_controller_payload',
			`${operationPath}.newName`,
			'renameController.newName must be a non-empty trimmed string without commas.',
			{ operationKind: operation.kind },
		);
	}
	if (!component) return;

	const matches = component.component.controllers.filter((controller) => controller.name === oldName);
	if (matches.length === 0) {
		pushSupportIssue(
			issues,
			'invalid_controller_payload',
			`${operationPath}.selector.controllerName`,
			`Controller "${describeValue(oldName)}" was not found in component "${describeValue(component.id)}".`,
			{ operationKind: operation.kind },
		);
		return;
	}
	if (matches.length > 1) {
		pushSupportIssue(
			issues,
			'invalid_controller_payload',
			`${operationPath}.selector.controllerName`,
			`Controller selector "${describeValue(oldName)}" is ambiguous in component "${describeValue(component.id)}".`,
			{ operationKind: operation.kind },
		);
		return;
	}
	if (newName === oldName) {
		if (noopPolicy !== 'ignore') {
			pushSupportIssue(
				issues,
				'invalid_controller_payload',
				`${operationPath}.newName`,
				'renameController.newName must differ from selector.controllerName.',
				{ operationKind: operation.kind },
			);
		}
		return;
	}
	if (component.component.controllers.some((controller) => controller.name === newName)) {
		pushSupportIssue(
			issues,
			'invalid_controller_payload',
			`${operationPath}.newName`,
			`Controller "${describeValue(newName)}" already exists in component "${describeValue(component.id)}".`,
			{ operationKind: operation.kind },
		);
		return;
	}

	// Verify external ChangePage actions and controllerOverrides can cascade unambiguously.
	for (const ownerPkg of project.packages) {
		for (const ownerResource of ownerPkg.resources) {
			if (ownerResource.kind !== 'component') continue;
			const nodesById = new Map(ownerResource.component.displayList.map((node) => [node.id, node]));
			for (const controller of ownerResource.component.controllers) {
				for (const action of controller.actions) {
					if (
						action.actionType !== ControllerActionType.ChangePage ||
						!action.targetNodeId ||
						action.controllerName !== oldName
					) {
						continue;
					}
					const targetNode = nodesById.get(action.targetNodeId);
					if (
						targetNode?.kind === 'loader' &&
						loaderMayReferenceComponent(project, targetNode, operation.selector)
					) {
						pushSupportIssue(
							issues,
							'invalid_controller_payload',
							`${operationPath}.selector.controllerName`,
							`Cannot unambiguously cascade renameController("${describeValue(oldName)}") because ChangePage action in component "${describeValue(ownerPkg.id)}/${describeValue(ownerResource.id)}" targets dynamic loader node "${describeValue(targetNode.id)}".`,
							{ operationKind: operation.kind },
						);
					}
				}
			}
			for (const node of ownerResource.component.displayList) {
				if (
					node.kind === 'component' &&
					node.controllerOverrides &&
					sameComponentTarget(resolveComponentTargetOfNode(ownerPkg.id, node), operation.selector)
				) {
					if (rewriteControllerOverrideCsv(node.controllerOverrides, oldName, newName).conflict) {
						pushSupportIssue(
							issues,
							'invalid_controller_payload',
							`${operationPath}.newName`,
							`Component instance "${describeValue(ownerPkg.id)}/${describeValue(ownerResource.id)}#${describeValue(node.id)}" already declares a controllerOverrides entry for "${describeValue(newName)}".`,
							{ operationKind: operation.kind },
						);
					}
				} else if (node.kind === 'list' || node.kind === 'tree') {
					const defaultItemTarget = node.defaultItem ? resolveUiSelector(project, node.defaultItem) : null;
					const srcTarget = resolveListSrcTarget(project, ownerPkg.id, node.src);
					const listTargetsComponent =
						sameComponentTarget(defaultItemTarget, operation.selector) ||
						(!defaultItemTarget && sameComponentTarget(srcTarget, operation.selector));
					if (
						node.controllerOverrides &&
						listTargetsComponent &&
						rewriteControllerOverrideCsv(node.controllerOverrides, oldName, newName).conflict
					) {
						pushSupportIssue(
							issues,
							'invalid_controller_payload',
							`${operationPath}.newName`,
							`List node "${describeValue(ownerPkg.id)}/${describeValue(ownerResource.id)}#${describeValue(node.id)}" already declares a controllerOverrides entry for "${describeValue(newName)}".`,
							{ operationKind: operation.kind },
						);
					}
					for (const item of node.listItems) {
						const itemTarget = item.url ? resolveUiSelector(project, item.url) : defaultItemTarget;
						if (
							item.controllers &&
							sameComponentTarget(itemTarget, operation.selector) &&
							rewriteControllerOverrideCsv(item.controllers, oldName, newName).conflict
						) {
							pushSupportIssue(
								issues,
								'invalid_controller_payload',
								`${operationPath}.newName`,
								`List item on "${describeValue(ownerPkg.id)}/${describeValue(ownerResource.id)}#${describeValue(node.id)}" already declares a controllers entry for "${describeValue(newName)}".`,
								{ operationKind: operation.kind },
							);
						}
					}
				}
			}
		}
	}
}

export function applyRenameController(project: UamProject, operation: RenameControllerOperation): void {
	const component = requireTargetComponent(project, operation.selector);
	const oldName = operation.selector.controllerName;
	const newName = operation.newName;
	const matches: number[] = [];
	for (const [index, controller] of component.component.controllers.entries()) {
		if (controller.name === oldName) matches.push(index);
	}
	if (matches.length === 0) {
		throw new Error(
			`Controller "${oldName}" was not found in component "${operation.selector.componentResourceId}".`,
		);
	}
	if (matches.length > 1) {
		throw new UamTransactionError(
			`Controller selector "${oldName}" is ambiguous in component "${operation.selector.componentResourceId}".`,
			{
				code: 'selector_ambiguity',
				selector: selectorDetails(operation.selector as unknown as Record<string, unknown>),
			},
		);
	}
	if (newName === oldName) return;
	if (component.component.controllers.some((controller) => controller.name === newName)) {
		throw new Error(
			`Controller "${newName}" already exists in component "${operation.selector.componentResourceId}".`,
		);
	}

	// 1. Rename controller definition.
	component.component.controllers[matches[0]!]!.name = newName;

	// 2. Cascade same-component references.
	if (component.component.properties.pageController === oldName) {
		component.component.properties.pageController = newName;
	}
	if (component.component.properties.selectionController === oldName) {
		component.component.properties.selectionController = newName;
	}
	for (const controller of component.component.controllers) {
		for (const action of controller.actions) {
			if (
				action.actionType === ControllerActionType.ChangePage &&
				!action.targetNodeId &&
				action.controllerName === oldName
			) {
				action.controllerName = newName;
			}
		}
	}
	for (const node of component.component.displayList) {
		for (const gear of node.gears) {
			if (gear.controllerName === oldName) gear.controllerName = newName;
		}
		if ('pageController' in node && node.pageController === oldName) {
			node.pageController = newName;
		}
		if ('selectionController' in node && node.selectionController === oldName) {
			node.selectionController = newName;
		}
		if (node.kind === 'button' && node.controller === oldName) {
			node.controller = newName;
		}
		if (node.kind === 'component' && node.instanceProperties) {
			if (node.instanceProperties.extensionType === 'Button' && node.instanceProperties.controller === oldName) {
				node.instanceProperties.controller = newName;
			}
			if (
				node.instanceProperties.extensionType === 'ComboBox' &&
				node.instanceProperties.selectionController === oldName
			) {
				node.instanceProperties.selectionController = newName;
			}
		}
	}

	// 3. Cascade cross-component references across all components.
	for (const ownerPkg of project.packages) {
		for (const ownerResource of ownerPkg.resources) {
			if (ownerResource.kind !== 'component') continue;
			const nodesById = new Map(ownerResource.component.displayList.map((node) => [node.id, node]));
			for (const node of ownerResource.component.displayList) {
				if (
					node.kind === 'component' &&
					node.controllerOverrides &&
					sameComponentTarget(resolveComponentTargetOfNode(ownerPkg.id, node), operation.selector)
				) {
					const rewritten = rewriteControllerOverrideCsv(node.controllerOverrides, oldName, newName);
					if (rewritten.changed) node.controllerOverrides = rewritten.value;
				} else if (node.kind === 'list' || node.kind === 'tree') {
					const defaultItemTarget = node.defaultItem ? resolveUiSelector(project, node.defaultItem) : null;
					const srcTarget = resolveListSrcTarget(project, ownerPkg.id, node.src);
					const listTargetsComponent =
						sameComponentTarget(defaultItemTarget, operation.selector) ||
						(!defaultItemTarget && sameComponentTarget(srcTarget, operation.selector));
					if (node.controllerOverrides && listTargetsComponent) {
						const rewritten = rewriteControllerOverrideCsv(node.controllerOverrides, oldName, newName);
						if (rewritten.changed) node.controllerOverrides = rewritten.value;
					}
					for (const item of node.listItems) {
						const itemTarget = item.url ? resolveUiSelector(project, item.url) : defaultItemTarget;
						if (item.controllers && sameComponentTarget(itemTarget, operation.selector)) {
							const rewritten = rewriteControllerOverrideCsv(item.controllers, oldName, newName);
							if (rewritten.changed) item.controllers = rewritten.value;
						}
					}
				}
			}
			for (const controller of ownerResource.component.controllers) {
				for (const action of controller.actions) {
					if (
						action.actionType !== ControllerActionType.ChangePage ||
						!action.targetNodeId ||
						action.controllerName !== oldName
					) {
						continue;
					}
					const targetNode = nodesById.get(action.targetNodeId);
					if (
						targetNode &&
						sameComponentTarget(resolveComponentTargetOfNode(ownerPkg.id, targetNode), operation.selector)
					) {
						action.controllerName = newName;
					}
				}
			}
		}
	}
}

export function validateRenameTransitionOperation(
	project: UamProject,
	operation: RenameTransitionOperation,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
	noopPolicy: UamTransactionNoopPolicy = 'error',
): void {
	const component = validateLifecycleComponentSelector(
		project,
		operation.selector,
		`${operationPath}.selector`,
		issues,
		operation.kind,
	);
	const oldName = operation.selector.transitionName;
	const newName = operation.newName;
	if (!newName || newName.trim() !== newName) {
		pushSupportIssue(
			issues,
			'invalid_transition_payload',
			`${operationPath}.newName`,
			'renameTransition.newName must be a non-empty trimmed string.',
			{ operationKind: operation.kind },
		);
	}
	if (!component) return;

	const matches = component.component.transitions.filter((transition) => transition.name === oldName);
	if (matches.length === 0) {
		pushSupportIssue(
			issues,
			'invalid_transition_payload',
			`${operationPath}.selector.transitionName`,
			`Transition "${describeValue(oldName)}" was not found in component "${describeValue(component.id)}".`,
			{ operationKind: operation.kind },
		);
		return;
	}
	if (matches.length > 1) {
		pushSupportIssue(
			issues,
			'invalid_transition_payload',
			`${operationPath}.selector.transitionName`,
			`Transition selector "${describeValue(oldName)}" is ambiguous in component "${describeValue(component.id)}".`,
			{ operationKind: operation.kind },
		);
		return;
	}
	if (newName === oldName) {
		if (noopPolicy !== 'ignore') {
			pushSupportIssue(
				issues,
				'invalid_transition_payload',
				`${operationPath}.newName`,
				'renameTransition.newName must differ from selector.transitionName.',
				{ operationKind: operation.kind },
			);
		}
		return;
	}
	if (component.component.transitions.some((transition) => transition.name === newName)) {
		pushSupportIssue(
			issues,
			'invalid_transition_payload',
			`${operationPath}.newName`,
			`Transition "${describeValue(newName)}" already exists in component "${describeValue(component.id)}".`,
			{ operationKind: operation.kind },
		);
		return;
	}

	// Verify external TransitionActionType.Transition items can cascade unambiguously.
	for (const ownerPkg of project.packages) {
		for (const ownerResource of ownerPkg.resources) {
			if (ownerResource.kind !== 'component') continue;
			const nodesById = new Map(ownerResource.component.displayList.map((node) => [node.id, node]));
			for (const transition of ownerResource.component.transitions) {
				for (const item of transition.items) {
					if (
						item.actionType !== TransitionActionType.Transition ||
						!item.targetNodeId ||
						item.startValue[0] !== oldName
					) {
						continue;
					}
					const targetNode = nodesById.get(item.targetNodeId);
					if (
						targetNode?.kind === 'loader' &&
						loaderMayReferenceComponent(project, targetNode, operation.selector)
					) {
						pushSupportIssue(
							issues,
							'invalid_transition_payload',
							`${operationPath}.selector.transitionName`,
							`Cannot unambiguously cascade renameTransition("${describeValue(oldName)}") because Transition action item in component "${describeValue(ownerPkg.id)}/${describeValue(ownerResource.id)}" targets dynamic loader node "${describeValue(targetNode.id)}".`,
							{ operationKind: operation.kind },
						);
					}
				}
			}
		}
	}
}

export function applyRenameTransition(project: UamProject, operation: RenameTransitionOperation): void {
	const component = requireTargetComponent(project, operation.selector);
	const oldName = operation.selector.transitionName;
	const newName = operation.newName;
	const matches: number[] = [];
	for (const [index, transition] of component.component.transitions.entries()) {
		if (transition.name === oldName) matches.push(index);
	}
	if (matches.length === 0) {
		throw new Error(
			`Transition "${oldName}" was not found in component "${operation.selector.componentResourceId}".`,
		);
	}
	if (matches.length > 1) {
		throw new UamTransactionError(
			`Transition selector "${oldName}" is ambiguous in component "${operation.selector.componentResourceId}".`,
			{
				code: 'selector_ambiguity',
				selector: selectorDetails(operation.selector as unknown as Record<string, unknown>),
			},
		);
	}
	if (newName === oldName) return;
	if (component.component.transitions.some((transition) => transition.name === newName)) {
		throw new Error(
			`Transition "${newName}" already exists in component "${operation.selector.componentResourceId}".`,
		);
	}

	// 1. Rename transition definition.
	component.component.transitions[matches[0]!]!.name = newName;

	// 2. Cascade same-component PlayTransition controller actions and same-component Transition items.
	for (const controller of component.component.controllers) {
		for (const action of controller.actions) {
			if (action.actionType === ControllerActionType.PlayTransition && action.transitionName === oldName) {
				action.transitionName = newName;
			}
		}
	}
	for (const transition of component.component.transitions) {
		for (const item of transition.items) {
			if (
				item.actionType === TransitionActionType.Transition &&
				!item.targetNodeId &&
				item.startValue[0] === oldName
			) {
				item.startValue = [newName, ...item.startValue.slice(1)];
			}
		}
	}

	// 3. Cascade cross-component Transition items targeting instances of this component.
	for (const ownerPkg of project.packages) {
		for (const ownerResource of ownerPkg.resources) {
			if (ownerResource.kind !== 'component') continue;
			const nodesById = new Map(ownerResource.component.displayList.map((node) => [node.id, node]));
			for (const transition of ownerResource.component.transitions) {
				for (const item of transition.items) {
					if (
						item.actionType !== TransitionActionType.Transition ||
						!item.targetNodeId ||
						item.startValue[0] !== oldName
					) {
						continue;
					}
					const targetNode = nodesById.get(item.targetNodeId);
					if (
						targetNode &&
						sameComponentTarget(resolveComponentTargetOfNode(ownerPkg.id, targetNode), operation.selector)
					) {
						item.startValue = [newName, ...item.startValue.slice(1)];
					}
				}
			}
		}
	}
}

function requireTargetComponent(project: UamProject, selector: UamComponentSelector): UamComponentResource {
	const component = findComponentSpec(project, selector);
	if (component) return component;
	if (!findPackageSpec(project, selector.packageId)) {
		throw new Error(`Package "${selector.packageId}" was not found.`);
	}
	throw new Error(`Component "${selector.componentResourceId}" was not found in package "${selector.packageId}".`);
}
