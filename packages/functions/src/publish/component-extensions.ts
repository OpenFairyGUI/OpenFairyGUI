import {
	PropertyType,
	resolveComponentExtensionRegistry,
	type Component,
	type Document,
	type GComponent,
	type Package,
	type UamBuiltinComponentExtensionType,
	type UamComponentExtensionRegistry,
	type UamComponentExtensionRegistryInput,
	type UamComponentExtensionValidationIssue,
} from '@openfairygui/core';
import { collectPackageResourceReferences } from './resource-references.js';

const DERIVED_CHILD_EXTENSION_TYPE: Partial<Record<string, UamBuiltinComponentExtensionType>> = {
	[PropertyType.G_BUTTON]: 'Button',
	[PropertyType.G_LABEL]: 'Label',
	[PropertyType.G_COMBO_BOX]: 'ComboBox',
	[PropertyType.G_PROGRESS_BAR]: 'ProgressBar',
	[PropertyType.G_SLIDER]: 'Slider',
	[PropertyType.G_SCROLL_BAR]: 'ScrollBar',
};

interface ValidateDocumentComponentExtensionsOptions {
	includeBranches?: boolean;
	activeBranch?: string;
}

function collectTransitivePackageClosure(
	doc: Document,
	selectedPackages: readonly Package[],
	options: ValidateDocumentComponentExtensionsOptions,
): Package[] {
	const allPackages = doc.getRoot().listPackages();
	const pkgById = new Map<string, Package>();
	const pkgOrder = new Map<Package, number>();
	for (const [index, pkg] of allPackages.entries()) {
		pkgById.set(pkg.getId(), pkg);
		pkgOrder.set(pkg, index);
	}

	const visited = new Set<Package>();
	const queue: Package[] = [];
	const enqueue = (pkg: Package | undefined): void => {
		if (!pkg || visited.has(pkg)) return;
		visited.add(pkg);
		queue.push(pkg);
	};

	for (const pkg of selectedPackages) enqueue(pkg);

	while (queue.length > 0) {
		const pkg = queue.shift()!;
		const refs = collectPackageResourceReferences(pkg, doc, {
			includeBranches: options.includeBranches,
			activeBranch: options.activeBranch,
		});
		for (const depPackageId of refs.packageIds) {
			enqueue(pkgById.get(depPackageId));
		}
		// Also inspect direct displayList cross-package children on every component (including non-exported roots).
		for (const component of pkg.listComponents()) {
			for (const child of component.listChildren()) {
				const childPackageId = (child as { getPackageId?(): string }).getPackageId?.() ?? '';
				if (childPackageId && childPackageId !== pkg.getId()) {
					enqueue(pkgById.get(childPackageId));
				}
			}
		}
	}

	return [...visited].sort((left, right) => (pkgOrder.get(left) ?? 0) - (pkgOrder.get(right) ?? 0));
}

export function validateDocumentComponentExtensions(
	doc: Document,
	selectedPackages: readonly Package[],
	input: UamComponentExtensionRegistryInput,
	options: ValidateDocumentComponentExtensionsOptions = {},
): {
	registry?: UamComponentExtensionRegistry;
	issues: UamComponentExtensionValidationIssue[];
} {
	const resolved = resolveComponentExtensionRegistry(input);
	if (resolved.issues.length > 0 || !resolved.registry) {
		return { issues: resolved.issues };
	}
	const registry = resolved.registry;
	const allPackages = doc.getRoot().listPackages();
	const pkgIndexById = new Map<string, number>();
	const componentMetaByKey = new Map<string, { customExtensionId: string; extensionType: string }>();

	for (const [pkgIndex, pkg] of allPackages.entries()) {
		pkgIndexById.set(pkg.getId(), pkgIndex);
		for (const resource of pkg.listResources()) {
			if (resource.propertyType !== PropertyType.COMPONENT) continue;
			const component = resource as Component;
			componentMetaByKey.set(`${pkg.getId()}\u0000${component.getId()}`, {
				customExtensionId: component.getCustomExtensionId?.() ?? '',
				extensionType: component.getExtensionType?.() ?? '',
			});
		}
	}

	const closure = collectTransitivePackageClosure(doc, selectedPackages, options);
	const issues: UamComponentExtensionValidationIssue[] = [];

	// 1. Validate component roots across selected packages and their transitive dependency packages.
	for (const pkg of closure) {
		const pkgIndex = pkgIndexById.get(pkg.getId()) ?? 0;
		for (const [resIndex, resource] of pkg.listResources().entries()) {
			if (resource.propertyType !== PropertyType.COMPONENT) continue;
			const component = resource as Component;
			const customExtensionId = component.getCustomExtensionId?.() ?? '';
			if (!customExtensionId) continue;
			const registered = registry.get(customExtensionId);
			if (!registered) {
				issues.push({
					code: 'unknown_component_extension',
					path: `packages[${pkgIndex}].resources[${resIndex}].component.properties.customExtensionId`,
					message: `Component "${pkg.getName()}/${component.getName()}" references unregistered custom extension "${customExtensionId}".`,
					extensionId: customExtensionId,
					packageId: pkg.getId(),
					resourceId: component.getId(),
				});
				continue;
			}
			const extensionType = component.getExtensionType?.() ?? '';
			if (extensionType !== registered.baseExtensionType) {
				issues.push({
					code: 'component_extension_base_mismatch',
					path: `packages[${pkgIndex}].resources[${resIndex}].component.properties.extensionType`,
					message: `Component "${pkg.getName()}/${component.getName()}" with custom extension "${customExtensionId}" must use base extensionType "${registered.baseExtensionType}", found "${extensionType}".`,
					extensionId: customExtensionId,
					packageId: pkg.getId(),
					resourceId: component.getId(),
				});
			}
		}
	}

	// 2. Validate component instance base types across the same transitive closure.
	for (const pkg of closure) {
		const pkgIndex = pkgIndexById.get(pkg.getId()) ?? 0;
		for (const [resIndex, resource] of pkg.listResources().entries()) {
			if (resource.propertyType !== PropertyType.COMPONENT) continue;
			const component = resource as Component;
			for (const [nodeIndex, child] of component.listChildren().entries()) {
				let targetPackageId = '';
				let targetResourceId = '';
				let instanceExtensionType = '';
				let issuePath = '';
				if (child.propertyType === PropertyType.G_COMPONENT) {
					const compChild = child as GComponent;
					instanceExtensionType = compChild.getInstanceExtType?.() ?? '';
					if (!instanceExtensionType) continue;
					targetPackageId = compChild.getPackageId?.() || pkg.getId();
					targetResourceId = compChild.getSrc?.() ?? '';
					issuePath = `packages[${pkgIndex}].resources[${resIndex}].component.displayList[${nodeIndex}].instanceProperties`;
				} else if (child.propertyType in DERIVED_CHILD_EXTENSION_TYPE) {
					const derivedChild = child as { getPackageId?(): string; getSrc?(): string };
					targetResourceId = derivedChild.getSrc?.() ?? '';
					if (!targetResourceId) continue;
					targetPackageId = derivedChild.getPackageId?.() || pkg.getId();
					instanceExtensionType = DERIVED_CHILD_EXTENSION_TYPE[child.propertyType]!;
					issuePath = `packages[${pkgIndex}].resources[${resIndex}].component.displayList[${nodeIndex}].kind`;
				} else {
					continue;
				}
				const targetMeta = componentMetaByKey.get(`${targetPackageId}\u0000${targetResourceId}`);
				if (!targetMeta?.customExtensionId) continue;
				const registered = registry.get(targetMeta.customExtensionId);
				if (!registered) continue;
				if (instanceExtensionType !== registered.baseExtensionType) {
					issues.push({
						code: 'component_extension_base_mismatch',
						path: issuePath,
						message: `Component instance "${child.getId()}" in "${pkg.getName()}/${component.getName()}" targets custom extension "${targetMeta.customExtensionId}" whose base extensionType is "${registered.baseExtensionType}", not "${instanceExtensionType}".`,
						extensionId: targetMeta.customExtensionId,
						packageId: pkg.getId(),
						resourceId: component.getId(),
						nodeId: child.getId(),
					});
				}
			}
		}
	}

	return { registry, issues };
}
