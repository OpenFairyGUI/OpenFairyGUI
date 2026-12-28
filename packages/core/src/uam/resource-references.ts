import type { UamProject, UamResource } from './model.js';
import {
	compareLocations,
	findResource,
	walkInboundReferenceSites,
	walkProjectReferenceSites,
} from './resource-reference-walkers.js';
import type { RetargetResourceReferencesOperation, UamResourceSelector } from './transaction-contracts.js';

export type UamResourceReferenceKind =
	| 'displayNodeResource'
	| 'displayNodeSrc'
	| 'displayNodeUrl'
	| 'displayNodeFont'
	| 'displayNodeText'
	| 'displayNodeListField'
	| 'displayNodeListItemField'
	| 'displayNodePropertyOverride'
	| 'displayNodeListItemPropertyOverride'
	| 'displayNodeInstanceProperty'
	| 'displayNodeInstanceComboItemIcon'
	| 'displayNodeDirectField'
	| 'displayNodeIcons'
	| 'gear'
	| 'transitionItem'
	| 'componentProperty'
	| 'componentHitTest'
	| 'fontTexture'
	| 'skeletonRequire'
	| 'packageExcludedResource'
	| 'projectCommonSetting'
	| 'bitmapFontGlyph'
	| 'branchOverride';

export interface UamResourceReferenceLocation {
	/** Deterministic canonical path identifying this reference slot (also accepted by `retargetResourceReferences.paths`). */
	path: string;
	kind: UamResourceReferenceKind;
	ownerPackageId: string;
	ownerResourceId?: string;
	ownerNodeId?: string;
	target: UamResourceSelector;
	samePackageOnly: boolean;
	allowedKinds: readonly UamResource['kind'][];
	rawValue: string;
	retargetable: boolean;
	unsupportedReason?: string;
}

export interface UamInboundResourceReferencesResult {
	target: UamResourceSelector;
	references: UamResourceReferenceLocation[];
	/** Same-package bitmap fonts whose `.fnt` sourceBytes were not hydrated, preventing glyph `img=` inspection. */
	uninspectedBitmapFonts: UamResourceSelector[];
}

export interface UamInvalidResourceReference {
	path: string;
	kind: UamResourceReferenceKind;
	ownerPackageId: string;
	ownerResourceId?: string;
	ownerNodeId?: string;
	rawValue: string;
	target?: UamResourceSelector;
	reason: 'unresolvable_url' | 'missing_resource';
}

export interface UamProjectResourceReferencesResult {
	references: UamResourceReferenceLocation[];
	invalidUrls: UamInvalidResourceReference[];
	uninspectedBitmapFonts: UamResourceSelector[];
}

export interface UamResourceReferenceRetargetPlan {
	from: UamResourceSelector;
	to: UamResourceSelector;
	references: UamResourceReferenceLocation[];
	missingPaths: string[];
	uninspectedBitmapFonts: UamResourceSelector[];
}

function resourceDisplayFileName(resource: UamResource): string {
	const normalizedDir = (resource.path || '/').replace(/^\/+/, '');
	const normalizedPrefix = normalizedDir && !normalizedDir.endsWith('/') ? `${normalizedDir}/` : normalizedDir;
	if (resource.kind === 'component') {
		const fileName = resource.name.endsWith('.xml') ? resource.name : `${resource.name}.xml`;
		return `${normalizedPrefix}${fileName}`;
	}
	const rawFile =
		('fileName' in resource ? resource.fileName : undefined) ??
		('file' in resource ? resource.file : undefined) ??
		resource.name;
	return `${normalizedPrefix}${rawFile}`;
}

function cloneLocation(location: UamResourceReferenceLocation): UamResourceReferenceLocation {
	return {
		...location,
		target: { ...location.target },
		allowedKinds: [...location.allowedKinds],
	};
}

/** Collect every persisted inbound reference to `selector` in deterministic path order. */
export function collectInboundResourceReferences(
	project: UamProject,
	selector: UamResourceSelector,
): UamInboundResourceReferencesResult {
	const { sites, uninspectedBitmapFonts } = walkInboundReferenceSites(project, selector);
	return {
		target: { packageId: selector.packageId, resourceId: selector.resourceId },
		references: sites.map((site) => cloneLocation(site.location)),
		uninspectedBitmapFonts,
	};
}

/**
 * Collect the complete project-wide resource reference graph, broken/unresolvable resource
 * references, and uninspected bitmap fonts in a single deterministic traversal.
 *
 * Includes non-retargetable `kind: 'branchOverride'` edges for `resource.branchItemIds`
 * so reachability / unused-asset analyzers treat branch overrides as reachable from their main
 * resource (while `collectInboundResourceReferences()` excludes them because branch overrides are
 * managed via `setResourceBranchOverride` rather than `retargetResourceReferences`).
 */
export function collectProjectResourceReferences(project: UamProject): UamProjectResourceReferencesResult {
	const { sites, invalidUrls, uninspectedBitmapFonts } = walkProjectReferenceSites(project);
	return {
		references: sites.map((site) => cloneLocation(site.location)),
		invalidUrls: invalidUrls.map((entry) => ({
			...entry,
			...(entry.target ? { target: { ...entry.target } } : {}),
		})),
		uninspectedBitmapFonts: uninspectedBitmapFonts.map((entry) => ({ ...entry })),
	};
}

/** Plan a deterministic resource-reference retarget (and optional path-filtered Undo subset) without mutating `project`. */
export function planResourceReferenceRetarget(
	project: UamProject,
	input: {
		from: UamResourceSelector;
		to: UamResourceSelector;
		paths?: readonly string[];
	},
): UamResourceReferenceRetargetPlan {
	const { sites, uninspectedBitmapFonts } = walkInboundReferenceSites(project, input.from);
	if (!input.paths) {
		return {
			from: { packageId: input.from.packageId, resourceId: input.from.resourceId },
			to: { packageId: input.to.packageId, resourceId: input.to.resourceId },
			references: sites.map((site) => cloneLocation(site.location)),
			missingPaths: [],
			uninspectedBitmapFonts,
		};
	}
	const siteByPath = new Map(sites.map((site) => [site.location.path, site.location]));
	const selected: UamResourceReferenceLocation[] = [];
	const missingPaths: string[] = [];
	for (const requestedPath of input.paths) {
		const matched = siteByPath.get(requestedPath);
		if (matched) selected.push(cloneLocation(matched));
		else missingPaths.push(requestedPath);
	}
	selected.sort(compareLocations);
	return {
		from: { packageId: input.from.packageId, resourceId: input.from.resourceId },
		to: { packageId: input.to.packageId, resourceId: input.to.resourceId },
		references: selected,
		missingPaths,
		uninspectedBitmapFonts,
	};
}

/** Mutates `project` in place to retarget the selected inbound references from `operation.from` to `operation.to`. */
export function applyResourceReferenceRetarget(
	project: UamProject,
	operation: RetargetResourceReferencesOperation,
): UamResourceReferenceLocation[] {
	const targetEntry = findResource(project, operation.to);
	if (!targetEntry) {
		throw new Error(`Target resource "${operation.to.packageId}/${operation.to.resourceId}" was not found.`);
	}
	const { sites } = walkInboundReferenceSites(project, operation.from);
	const allowedPathSet = operation.paths ? new Set(operation.paths) : null;
	const matchedSites = allowedPathSet ? sites.filter((site) => allowedPathSet.has(site.location.path)) : sites;
	const next = {
		packageId: targetEntry.pkg.id,
		resourceId: targetEntry.resource.id,
		displayFileName: resourceDisplayFileName(targetEntry.resource),
	};
	// Rewrite from highest index to lowest so multi-URL strings stay offset-stable.
	for (let index = matchedSites.length - 1; index >= 0; index -= 1) {
		const site = matchedSites[index]!;
		if (!site.location.retargetable || !site.rewrite) {
			throw new Error(
				site.location.unsupportedReason ?? `Reference at "${site.location.path}" cannot be retargeted.`,
			);
		}
		site.rewrite(next);
	}
	return matchedSites.map((site) => site.location);
}
