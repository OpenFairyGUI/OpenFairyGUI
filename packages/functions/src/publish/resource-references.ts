import {
	extractUiUrls,
	GearType,
	parseUiUrl,
	parseURL,
	type Component,
	type Document,
	type Gear,
	type Package,
} from '@openfairygui/core';
import type { HasOptionalFont } from '../shared-types.js';

interface ReferenceItem {
	icon?: string | null;
	selectedIcon?: string | null;
	url?: string | null;
	propertyOverrides?: Array<{ value: string }>;
}

interface ReferenceTransitionItem {
	getStartValue?(): unknown;
	getEndValue?(): unknown;
}

interface ReferenceTransition {
	listItems?(): ReferenceTransitionItem[];
}

interface ReferenceChild extends HasOptionalFont {
	getPackageId?(): string;
	getSrc?(): string;
	getUrl?(): string;
	getClearOnPublish?(): boolean;
	getInstanceSound?(): string;
	getDefaultItem?(): string;
	getIcon?(): string;
	getSelectedIcon?(): string;
	getDropdown?(): string;
	getSound?(): string;
	getText?(): string;
	getAutoClearText?(): boolean;
	getInstanceIcon?(): string;
	getInstanceSelectedIcon?(): string;
	getVtScrollBarRes?(): string;
	getHzScrollBarRes?(): string;
	getHeaderRes?(): string;
	getFooterRes?(): string;
	getInstanceComboItems?(): Array<{ icon: string | null }>;
	getInstanceAutoClearItems?(): boolean;
	getListItems?(): ReferenceItem[];
	getAutoClearItems?(): boolean;
	getPropertyOverrides?(): Array<{ value: string }>;
	listGears?(): Gear[];
}

interface ReferenceComponent {
	listChildren(): ReferenceChild[];
	getDesignImage?(): string;
	getHitTest?(): string;
	getAddedToStageSound?(): string;
	getRemovedFromStageSound?(): string;
	getDropdown?(): string;
	getHeaderRes?(): string;
	getFooterRes?(): string;
	getVtScrollBarRes?(): string;
	getHzScrollBarRes?(): string;
	getSound?(): string;
	getFont?(): string | string[] | null | undefined;
	listTransitions?(): ReferenceTransition[];
}

export interface PackageResourceReferences {
	localResourceIds: Set<string>;
	packageIds: Set<string>;
	/** All referenced resources across local and external packages as `${packageId}:${resourceId}`. */
	resourceKeys: Set<string>;
}

interface ComponentReferenceWalkOptions {
	includeClearedOnPublish?: boolean;
	includeExternalFonts?: boolean;
	includeDesignTime?: boolean;
}

export function resolveUiReference(
	url: string | null | undefined,
	doc?: Document,
): { packageId: string; resourceId: string } | null {
	if (!url) return null;
	const parsed = parseUiUrl(url);
	if (!parsed) return null;
	if (parsed.kind === 'named') {
		if (doc) {
			const root = doc.getRoot();
			const pkg =
				root.getPackageById(parsed.packageKey) ??
				root.listPackages().find((candidate) => candidate.getName() === parsed.packageKey);
			if (pkg) {
				const res =
					pkg.getResourceById(parsed.resourceKey) ??
					pkg.listResources().find((candidate) => candidate.getName() === parsed.resourceKey);
				return { packageId: pkg.getId(), resourceId: res ? res.getId() : parsed.resourceKey };
			}
		}
		return { packageId: parsed.packageKey, resourceId: parsed.resourceKey };
	}
	if (parsed.body.length > 8) {
		return { packageId: parsed.body.slice(0, 8), resourceId: parsed.body.slice(8) };
	}
	return null;
}

function addReference(
	target: PackageResourceReferences,
	ownerPackageId: string,
	packageId: string,
	resourceId: string,
): void {
	if (!packageId || !resourceId) return;
	target.resourceKeys.add(`${packageId}:${resourceId}`);
	if (packageId === ownerPackageId) target.localResourceIds.add(resourceId);
	else target.packageIds.add(packageId);
}

function addUiReference(
	target: PackageResourceReferences,
	ownerPackageId: string,
	value: string | null | undefined,
	doc?: Document,
): void {
	const resolved = resolveUiReference(value, doc);
	if (resolved) addReference(target, ownerPackageId, resolved.packageId, resolved.resourceId);
}

function addTextReferences(
	target: PackageResourceReferences,
	ownerPackageId: string,
	value: string | null | undefined,
	doc?: Document,
): void {
	if (!value) return;
	for (const url of extractUiUrls(value)) {
		addUiReference(target, ownerPackageId, url, doc);
	}
}

function addUnknownReferences(
	target: PackageResourceReferences,
	ownerPackageId: string,
	value: unknown,
	doc?: Document,
): void {
	if (Array.isArray(value)) {
		for (const entry of value) addUnknownReferences(target, ownerPackageId, entry, doc);
		return;
	}
	if (typeof value === 'string') {
		addUiReference(target, ownerPackageId, value, doc);
		addTextReferences(target, ownerPackageId, value, doc);
	}
}

function addFontReferences(
	target: PackageResourceReferences,
	ownerPackageId: string,
	value: string | string[] | null | undefined,
	doc?: Document,
	includeExternalFonts = false,
): void {
	for (const entry of Array.isArray(value) ? value : [value]) {
		if (!includeExternalFonts) {
			const reference = entry ? parseURL(entry) : null;
			const resource =
				reference && doc?.getRoot().getPackageById(reference.packageId)?.getResourceById(reference.resourceId);
			if (resource?.propertyType === 'FontResource' && resource.isExternalFont()) continue;
		}
		addUiReference(target, ownerPackageId, entry, doc);
	}
}

export function collectComponentReferences(
	target: PackageResourceReferences,
	ownerPackageId: string,
	component: Component,
	doc?: Document,
	walkOptions: ComponentReferenceWalkOptions = {},
): void {
	const includeCleared = walkOptions.includeClearedOnPublish ?? false;
	const includeExternalFonts = walkOptions.includeExternalFonts ?? false;
	const includeDesignTime = walkOptions.includeDesignTime ?? false;
	const referenceComponent = component as unknown as ReferenceComponent;

	if (includeDesignTime) {
		addUiReference(target, ownerPackageId, referenceComponent.getDesignImage?.(), doc);
		const hitTest = referenceComponent.getHitTest?.();
		if (hitTest) {
			const hitId = hitTest.split(',')[0]?.trim();
			if (hitId) addReference(target, ownerPackageId, ownerPackageId, hitId);
		}
	}

	for (const child of referenceComponent.listChildren()) {
		const sourceId = child.getSrc?.();
		const sourcePackageId = child.getPackageId?.()?.trim();
		if (sourceId) {
			if (sourceId.startsWith('ui://')) addUiReference(target, ownerPackageId, sourceId, doc);
			else {
				target.localResourceIds.add(sourceId);
				target.resourceKeys.add(`${sourcePackageId || ownerPackageId}:${sourceId}`);
			}
		}
		if (sourcePackageId && sourcePackageId !== ownerPackageId) target.packageIds.add(sourcePackageId);

		addFontReferences(target, ownerPackageId, child.getFont?.(), doc, includeExternalFonts);
		if (includeCleared || !child.getAutoClearText?.()) {
			addTextReferences(target, ownerPackageId, child.getText?.(), doc);
		}
		for (const reference of [
			!includeCleared && child.getClearOnPublish?.() ? undefined : child.getUrl?.(),
			child.getDefaultItem?.(),
			child.getIcon?.(),
			child.getSelectedIcon?.(),
			child.getDropdown?.(),
			child.getSound?.(),
			child.getInstanceSound?.(),
			child.getInstanceIcon?.(),
			child.getInstanceSelectedIcon?.(),
			child.getVtScrollBarRes?.(),
			child.getHzScrollBarRes?.(),
			child.getHeaderRes?.(),
			child.getFooterRes?.(),
		]) {
			addUiReference(target, ownerPackageId, reference, doc);
		}
		for (const item of !includeCleared && child.getInstanceAutoClearItems?.()
			? []
			: (child.getInstanceComboItems?.() ?? [])) {
			addUiReference(target, ownerPackageId, item.icon, doc);
		}
		for (const item of !includeCleared && child.getAutoClearItems?.() ? [] : (child.getListItems?.() ?? [])) {
			addUiReference(target, ownerPackageId, item.icon, doc);
			addUiReference(target, ownerPackageId, item.selectedIcon, doc);
			addUiReference(target, ownerPackageId, item.url, doc);
			addUnknownReferences(
				target,
				ownerPackageId,
				item.propertyOverrides?.map((property) => property.value),
				doc,
			);
		}
		addUnknownReferences(
			target,
			ownerPackageId,
			child.getPropertyOverrides?.().map((property) => property.value),
			doc,
		);
		for (const gear of child.listGears?.() ?? []) {
			if (includeCleared) {
				addUnknownReferences(target, ownerPackageId, gear.getValues?.(), doc);
				addUnknownReferences(target, ownerPackageId, Object.values(gear.getPageValues?.() ?? {}), doc);
			} else {
				const values =
					gear.getGearType() === GearType.Text || gear.getGearType() === GearType.Icon
						? Object.values(gear.getPageValues())
						: gear.getValues();
				addUnknownReferences(target, ownerPackageId, values, doc);
			}
			addUnknownReferences(target, ownerPackageId, gear.getDefaultValue?.(), doc);
		}
	}

	addFontReferences(target, ownerPackageId, referenceComponent.getFont?.(), doc, includeExternalFonts);
	for (const reference of [
		referenceComponent.getAddedToStageSound?.(),
		referenceComponent.getRemovedFromStageSound?.(),
		referenceComponent.getDropdown?.(),
		referenceComponent.getHeaderRes?.(),
		referenceComponent.getFooterRes?.(),
		referenceComponent.getVtScrollBarRes?.(),
		referenceComponent.getHzScrollBarRes?.(),
		referenceComponent.getSound?.(),
	]) {
		addUiReference(target, ownerPackageId, reference, doc);
	}
	for (const transition of referenceComponent.listTransitions?.() ?? []) {
		for (const item of transition.listItems?.() ?? []) {
			addUnknownReferences(target, ownerPackageId, item.getStartValue?.(), doc);
			addUnknownReferences(target, ownerPackageId, item.getEndValue?.(), doc);
		}
	}
}

export interface CollectPackageResourceReferencesOptions extends ComponentReferenceWalkOptions {
	/**
	 * When true, perform transitive reachability traversal starting only from
	 * exported resources (matching FairyGUI Editor publish reachability).
	 */
	exportedOnly?: boolean;
	/** Whether all branches are kept in the published package (branchProcessing === 0). */
	includeBranches?: boolean;
	/** Active branch name when includeBranches is false. */
	activeBranch?: string;
	/** When true, also traverse components marked as excluded from publish atlases (e.g. for prune). */
	includeExcludedComponents?: boolean;
}

function buildBranchVariantKey(resource: { propertyType: string; getPath(): string; getName(): string }): string {
	return `${resource.propertyType}|${resource.getPath() ?? ''}|${resource.getName() ?? ''}`;
}

function getResourceBranch(resource: ReturnType<Package['listResources']>[number]): string {
	return (resource as { getBranch?(): string }).getBranch?.() ?? '';
}

/**
 * Enumerates package-local resource IDs and external package IDs referenced by
 * component content. Callers retain policy decisions such as atlas selection
 * and dependency ordering.
 */
export function collectPackageResourceReferences(
	pkg: Package,
	doc?: Document,
	options: CollectPackageResourceReferencesOptions = {},
): PackageResourceReferences {
	const references: PackageResourceReferences = {
		localResourceIds: new Set<string>(),
		packageIds: new Set<string>(),
		resourceKeys: new Set<string>(),
	};
	const excludedResourceIds = options.includeExcludedComponents
		? new Set<string>()
		: new Set(pkg.getSourceAtlasSettings().excludedResourceIds);
	const resources = pkg.listResources();

	if (!options.exportedOnly) {
		for (const resource of resources) {
			if (resource.propertyType === 'Component' && !excludedResourceIds.has(resource.getId())) {
				collectComponentReferences(references, pkg.getId(), resource, doc, options);
			}
		}
		return references;
	}

	const includeBranches = options.includeBranches ?? true;
	const activeBranch = includeBranches ? '' : (options.activeBranch ?? '');
	const resourcesById = new Map(resources.map((resource) => [resource.getId(), resource] as const));
	const branchVariantsByKey = new Map<string, Array<ReturnType<Package['listResources']>[number]>>();
	const activeBranchOverrideByKey = new Map<string, ReturnType<Package['listResources']>[number]>();

	for (const resource of resources) {
		const id = resource.getId();
		if (!id || excludedResourceIds.has(id)) continue;
		const branchName = getResourceBranch(resource);
		if (!branchName) continue;
		const key = buildBranchVariantKey(resource);
		const variants = branchVariantsByKey.get(key) ?? [];
		variants.push(resource);
		branchVariantsByKey.set(key, variants);
		if (!includeBranches && activeBranch && branchName === activeBranch) {
			activeBranchOverrideByKey.set(key, resource);
		}
	}

	const queue: Component[] = [];
	const visitedComponentIds = new Set<string>();

	const enqueueComponent = (component: Component): void => {
		const componentId = component.getId();
		if (!componentId || excludedResourceIds.has(componentId)) return;
		const branchName = getResourceBranch(component);
		if (!includeBranches) {
			if (branchName && branchName !== activeBranch) return;
			if (!branchName && activeBranch) {
				const override = activeBranchOverrideByKey.get(buildBranchVariantKey(component));
				if (override && override.propertyType === 'Component') {
					enqueueComponent(override);
					return;
				}
			}
			if (visitedComponentIds.has(componentId)) return;
			visitedComponentIds.add(componentId);
			queue.push(component);
			return;
		}

		if (visitedComponentIds.has(componentId)) return;
		visitedComponentIds.add(componentId);
		queue.push(component);
		if (!branchName) {
			for (const variant of branchVariantsByKey.get(buildBranchVariantKey(component)) ?? []) {
				if (variant.propertyType === 'Component') enqueueComponent(variant);
			}
		}
	};

	for (const resource of resources) {
		if (resource.propertyType !== 'Component') continue;
		const resourceId = resource.getId();
		if (!resourceId || excludedResourceIds.has(resourceId)) continue;
		if (!resource.getExported()) continue;
		enqueueComponent(resource);
	}

	while (queue.length > 0) {
		const component = queue.pop()!;
		const stepRefs: PackageResourceReferences = {
			localResourceIds: new Set<string>(),
			packageIds: new Set<string>(),
			resourceKeys: new Set<string>(),
		};
		collectComponentReferences(stepRefs, pkg.getId(), component, doc, options);
		for (const pkgId of stepRefs.packageIds) references.packageIds.add(pkgId);
		for (const key of stepRefs.resourceKeys) references.resourceKeys.add(key);
		for (const localId of stepRefs.localResourceIds) {
			references.localResourceIds.add(localId);
			const target = resourcesById.get(localId);
			if (target?.propertyType === 'Component') {
				enqueueComponent(target);
			}
		}
	}

	return references;
}
