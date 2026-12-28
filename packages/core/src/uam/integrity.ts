import { sortProjectDiagnostics } from '../validation.js';
import {
	resolveComponentExtensionRegistry,
	type UamBuiltinComponentExtensionType,
	type UamComponentExtensionRegistryInput,
	validateUamComponentExtensions,
} from './component-extensions.js';
import type {
	UamComponentPropertyOverride,
	UamComponentResource,
	UamPackage,
	UamProject,
	UamValidationIssue,
} from './model.js';
import { parseUamControllerOverrides } from './property-rules/component-instance.js';
import { validateUamReferences } from './reference-validation.js';
import { collectUiReferences, findUiResource } from './ui-references.js';
import { validateUamProject } from './validate.js';

export interface ValidateUamProjectIntegrityOptions {
	/** Optional host-injected registry validating custom component extension IDs and built-in base types. */
	componentExtensions?: UamComponentExtensionRegistryInput;
}

const DERIVED_NODE_EXTENSION_TYPE: Partial<Record<string, UamBuiltinComponentExtensionType>> = {
	button: 'Button',
	label: 'Label',
	comboBox: 'ComboBox',
	progressBar: 'ProgressBar',
	slider: 'Slider',
	scrollBar: 'ScrollBar',
};

function findUiComponent(project: UamProject, value: string): UamComponentResource | null {
	if (!value || !value.startsWith('ui://')) return null;
	const target = findUiResource(project, value);
	return target && target.kind === 'component' ? target : null;
}

function validateCommonSettingsReferences(project: UamProject, issues: UamValidationIssue[]): void {
	const common = project.settings.common;
	if (!common) return;
	const checkExactUi = (
		path: string,
		value: unknown,
		expectedKinds: readonly UamPackage['resources'][number]['kind'][],
	): void => {
		if (typeof value !== 'string' || !value.startsWith('ui://')) return;
		const target = findUiResource(project, value);
		if (target && expectedKinds.includes(target.kind)) return;
		issues.push({
			severity: 'error',
			code: 'dangling_resource_reference',
			path,
			message: `Resource reference "${value}" must target ${expectedKinds.join(' or ')}.`,
		});
	};

	checkExactUi('settings.common.font', common.font, ['font']);
	if (Array.isArray(common.fontScheme)) {
		for (const [schemeIndex, entry] of common.fontScheme.entries()) {
			if (typeof entry !== 'string') continue;
			for (const [refIndex, reference] of collectUiReferences(entry).entries()) {
				checkExactUi(`settings.common.fontScheme[${schemeIndex}][${refIndex}]`, reference, ['font']);
			}
		}
	}
	checkExactUi('settings.common.buttonClickSound', common.buttonClickSound, ['sound']);
	checkExactUi('settings.common.tipsRes', common.tipsRes, ['component']);
	if (common.scrollBars) {
		checkExactUi('settings.common.scrollBars.horizontal', common.scrollBars.horizontal, ['component']);
		checkExactUi('settings.common.scrollBars.vertical', common.scrollBars.vertical, ['component']);
	}
}

function validateControllerOverrideString(
	raw: string,
	targetComponent: UamComponentResource,
	path: string,
	owner: { packageId: string; resourceId: string; nodeId: string },
	issues: UamValidationIssue[],
): void {
	if (!raw) return;
	const parsed = parseUamControllerOverrides(raw);
	if (!parsed.valid) return;
	for (const { controllerName, pageId } of parsed.pairs) {
		const controller = targetComponent.component.controllers.find((candidate) => candidate.name === controllerName);
		if (!controller) {
			issues.push({
				severity: 'error',
				code: 'dangling_resource_reference',
				path,
				message: `Unknown controller "${controllerName}" on referenced component "${targetComponent.id}".`,
				...owner,
			});
			continue;
		}
		if (!controller.pages.some((page) => page.id === pageId)) {
			issues.push({
				severity: 'error',
				code: 'dangling_resource_reference',
				path,
				message: `Unknown page id "${pageId}" for controller "${controllerName}" on referenced component "${targetComponent.id}".`,
				...owner,
			});
		}
	}
}

function validatePropertyOverrideTargets(
	overrides: readonly UamComponentPropertyOverride[] | undefined,
	targetComponent: UamComponentResource,
	pathPrefix: string,
	owner: { packageId: string; resourceId: string; nodeId: string },
	issues: UamValidationIssue[],
): void {
	if (!overrides?.length) return;
	const customPropKeys = new Set(
		targetComponent.component.properties.customProperties.map(
			(property) => `${property.target}\0${property.propertyId}`,
		),
	);
	const childTargets = new Set<string>();
	for (const child of targetComponent.component.displayList) {
		if (child.id) childTargets.add(child.id);
		if (child.name) childTargets.add(child.name);
	}
	for (const [overrideIndex, override] of overrides.entries()) {
		if (customPropKeys.has(`${override.target}\0${override.propertyId}`) || childTargets.has(override.target)) {
			continue;
		}
		issues.push({
			severity: 'error',
			code: 'dangling_resource_reference',
			path: `${pathPrefix}[${overrideIndex}].target`,
			message: `Unknown property override target "${override.target}" (propertyId ${override.propertyId}) on referenced component "${targetComponent.id}".`,
			...owner,
		});
	}
}

/**
 * Validate cross-resource and cross-component integrity invariants beyond `validateUamProject`:
 * - Standard resource/component references (`validateUamReferences`)
 * - Project `settings.common` UI references
 * - Component external pixel `hitTest` image references
 * - Cross-component `controllerOverrides` and list item `controllers` targets
 * - Cross-component `propertyOverrides` targets against target component children & `customProperties`
 * - Built-in `extensionType` compatibility between instances and target components
 * - Registered custom `componentExtensions` (when provided)
 */
export function validateUamCrossComponentIntegrity(
	project: UamProject,
	options: ValidateUamProjectIntegrityOptions = {},
): UamValidationIssue[] {
	const issues: UamValidationIssue[] = [...validateUamReferences(project)];
	validateCommonSettingsReferences(project, issues);

	const resourceByKey = new Map<string, UamPackage['resources'][number]>();
	const componentByKey = new Map<string, UamComponentResource>();
	for (const pkg of project.packages) {
		for (const resource of pkg.resources) {
			const key = `${pkg.id}\0${resource.id}`;
			resourceByKey.set(key, resource);
			if (resource.kind === 'component') componentByKey.set(key, resource);
		}
	}

	for (const [packageIndex, pkg] of project.packages.entries()) {
		for (const [resourceIndex, resource] of pkg.resources.entries()) {
			if (resource.kind !== 'component') continue;
			const componentPath = `packages[${packageIndex}].resources[${resourceIndex}].component`;
			const owner = { packageId: pkg.id, resourceId: resource.id };

			// External pixel hitTest resource mode: "<imageId>,<offsetX>,<offsetY>"
			const hitTest = resource.component.properties.hitTest;
			if (hitTest && hitTest.includes(',')) {
				const imageId = hitTest.split(',')[0] ?? '';
				if (imageId) {
					const target = resourceByKey.get(`${pkg.id}\0${imageId}`);
					if (!target || target.kind !== 'image') {
						issues.push({
							severity: 'error',
							code: 'dangling_resource_reference',
							path: `${componentPath}.properties.hitTest`,
							message: `Component pixel hitTest reference "${pkg.id}/${imageId}" must target image.`,
							...owner,
						});
					}
				}
			}

			for (const [nodeIndex, node] of resource.component.displayList.entries()) {
				const nodePath = `${componentPath}.displayList[${nodeIndex}]`;
				const nodeOwner = { ...owner, nodeId: node.id };

				if (node.kind === 'component' && node.resource.resourceId) {
					const targetComponent = componentByKey.get(
						`${node.resource.packageId || pkg.id}\0${node.resource.resourceId}`,
					);
					if (targetComponent) {
						if (node.controllerOverrides) {
							validateControllerOverrideString(
								node.controllerOverrides,
								targetComponent,
								`${nodePath}.controllerOverrides`,
								nodeOwner,
								issues,
							);
						}
						validatePropertyOverrideTargets(
							node.propertyOverrides,
							targetComponent,
							`${nodePath}.propertyOverrides`,
							nodeOwner,
							issues,
						);
						if (
							node.instanceProperties &&
							targetComponent.component.properties.extensionType !== node.instanceProperties.extensionType
						) {
							issues.push({
								severity: 'error',
								code: 'component_extension_base_mismatch',
								path: `${nodePath}.instanceProperties`,
								message: `Component instance "${node.id}" expects extensionType "${node.instanceProperties.extensionType}", but target component "${targetComponent.id}" has extensionType "${targetComponent.component.properties.extensionType}".`,
								...nodeOwner,
							});
						}
					}
				} else if (node.kind in DERIVED_NODE_EXTENSION_TYPE && 'src' in node && node.src) {
					const targetComponent = componentByKey.get(
						`${('packageId' in node && node.packageId) || pkg.id}\0${node.src}`,
					);
					const expectedExtensionType = DERIVED_NODE_EXTENSION_TYPE[node.kind]!;
					if (
						targetComponent &&
						targetComponent.component.properties.extensionType !== expectedExtensionType
					) {
						issues.push({
							severity: 'error',
							code: 'component_extension_base_mismatch',
							path: `${nodePath}.kind`,
							message: `Component instance "${node.id}" expects extensionType "${expectedExtensionType}", but target component "${targetComponent.id}" has extensionType "${targetComponent.component.properties.extensionType}".`,
							...nodeOwner,
						});
					}
				}

				if (node.kind === 'list' || node.kind === 'tree') {
					const defaultItemComponent = findUiComponent(project, node.defaultItem);
					if (node.controllerOverrides && defaultItemComponent) {
						validateControllerOverrideString(
							node.controllerOverrides,
							defaultItemComponent,
							`${nodePath}.controllerOverrides`,
							nodeOwner,
							issues,
						);
					}
					for (const [itemIndex, item] of node.listItems.entries()) {
						const itemComponent = item.url ? findUiComponent(project, item.url) : defaultItemComponent;
						if (!itemComponent) continue;
						if (item.controllers) {
							validateControllerOverrideString(
								item.controllers,
								itemComponent,
								`${nodePath}.listItems[${itemIndex}].controllers`,
								nodeOwner,
								issues,
							);
						}
						validatePropertyOverrideTargets(
							item.propertyOverrides,
							itemComponent,
							`${nodePath}.listItems[${itemIndex}].propertyOverrides`,
							nodeOwner,
							issues,
						);
					}
				}
			}
		}
	}

	if (options.componentExtensions !== undefined) {
		const resolved = resolveComponentExtensionRegistry(options.componentExtensions);
		const extensionIssues =
			resolved.issues.length > 0
				? resolved.issues
				: resolved.registry
					? validateUamComponentExtensions(project, resolved.registry)
					: [];
		for (const issue of extensionIssues) {
			issues.push({
				severity: 'error',
				code: issue.code,
				path: issue.path,
				message: issue.message,
				...(issue.packageId ? { packageId: issue.packageId } : {}),
				...(issue.resourceId ? { resourceId: issue.resourceId } : {}),
				...(issue.nodeId ? { nodeId: issue.nodeId } : {}),
			});
		}
	}

	return sortProjectDiagnostics(issues);
}

function normalizeIndexedPath(project: UamProject, value: string): string {
	return value.replace(
		/packages\[(\d+)\](?:\.resources\[(\d+)\](?:\.component\.displayList\[(\d+)\])?)?/g,
		(match, pkgIdxStr: string, resIdxStr?: string, nodeIdxStr?: string) => {
			const pkg = project.packages[Number(pkgIdxStr)];
			if (!pkg) return match;
			let result = `packages[${pkg.id}]`;
			if (resIdxStr === undefined) return result;
			const resource = pkg.resources[Number(resIdxStr)];
			if (!resource) return `${result}.resources[${resIdxStr}]`;
			result += `.resources[${resource.id}]`;
			if (nodeIdxStr === undefined) return result;
			const node = resource.kind === 'component' ? resource.component.displayList[Number(nodeIdxStr)] : undefined;
			return node
				? `${result}.component.displayList[${node.id}]`
				: `${result}.component.displayList[${nodeIdxStr}]`;
		},
	);
}

function stableIssueKey(project: UamProject, issue: UamValidationIssue): string {
	return [issue.code, normalizeIndexedPath(project, issue.path), normalizeIndexedPath(project, issue.message)].join(
		'\0',
	);
}

/**
 * Return structural and cross-component integrity issues present in `projected` that were not already present
 * in `baseline`, keyed by stable entity IDs rather than mutable array indices.
 */
export function diffUamProjectIntegrityIssues(
	baseline: UamProject,
	projected: UamProject,
	options: ValidateUamProjectIntegrityOptions = {},
): UamValidationIssue[] {
	const baselineKeys = new Set(
		[...validateUamProject(baseline), ...validateUamCrossComponentIntegrity(baseline, options)].map((issue) =>
			stableIssueKey(baseline, issue),
		),
	);
	const seenProjected = new Set<string>();
	const newlyIntroduced: UamValidationIssue[] = [];
	for (const issue of [...validateUamProject(projected), ...validateUamCrossComponentIntegrity(projected, options)]) {
		const key = stableIssueKey(projected, issue);
		if (baselineKeys.has(key) || seenProjected.has(key)) continue;
		seenProjected.add(key);
		newlyIntroduced.push(issue);
	}
	return sortProjectDiagnostics(newlyIntroduced);
}
