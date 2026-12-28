import { isBinaryFnt } from '../utils/fnt-parser.js';
import { buildURL, parseUiUrl } from '../utils/id-utils.js';
import type {
	UamComponentResource,
	UamDisplayNode,
	UamFontResource,
	UamPackage,
	UamProject,
	UamResource,
	UamSkeletonResource,
} from './model.js';
import { defaultAssetSourcePath } from './project-source-files.js';
import type {
	UamInvalidResourceReference,
	UamResourceReferenceKind,
	UamResourceReferenceLocation,
} from './resource-references.js';
import type { UamResourceSelector } from './transaction-contracts.js';

export interface WalkedReferenceSite {
	location: UamResourceReferenceLocation;
	rewrite?: (next: { packageId: string; resourceId: string; displayFileName: string }) => void;
}

export interface UiUrlMatchSpan {
	url: string;
	start: number;
	end: number;
}

const UI_URL_PATTERN = /ui:\/\/[^\s"'<>()[\]{}]+/giu;
const EXTERNAL_FONT_PATTERN = /\.(?:ttf|ttc|otf)$/i;
const FNT_CHAR_IMG_PATTERN = /\bimg=([^\s]+)/g;

export function findResource(
	project: UamProject,
	selector: UamResourceSelector,
): { pkg: UamPackage; resource: UamResource } | null {
	const pkg = project.packages.find((candidate) => candidate.id === selector.packageId);
	if (!pkg) return null;
	const resource = pkg.resources.find((candidate) => candidate.id === selector.resourceId);
	return resource ? { pkg, resource } : null;
}

export function resolveUiSelector(
	project: UamProject,
	url: string,
	fallbackTarget?: { packageId: string; resourceId: string; name?: string },
): UamResourceSelector | null {
	const parsed = parseUiUrl(url);
	if (!parsed) return null;
	if (parsed.kind === 'named') {
		const pkg = project.packages.find(
			(candidate) => candidate.id === parsed.packageKey || candidate.name === parsed.packageKey,
		);
		if (!pkg) return null;
		const resource = pkg.resources.find(
			(candidate) =>
				candidate.id === parsed.resourceKey ||
				candidate.name === parsed.resourceKey ||
				candidate.name.replace(/\.[^.]+$/, '') === parsed.resourceKey,
		);
		if (resource) return { packageId: pkg.id, resourceId: resource.id };
		if (
			fallbackTarget &&
			fallbackTarget.packageId === pkg.id &&
			(fallbackTarget.resourceId === parsed.resourceKey ||
				(fallbackTarget.name !== undefined &&
					(fallbackTarget.name === parsed.resourceKey ||
						fallbackTarget.name.replace(/\.[^.]+$/, '') === parsed.resourceKey)))
		) {
			return { packageId: pkg.id, resourceId: fallbackTarget.resourceId };
		}
		return null;
	}
	const pkg = [...project.packages]
		.sort((left, right) => right.id.length - left.id.length)
		.find((candidate) => parsed.body.startsWith(candidate.id));
	if (!pkg) return null;
	const resourceId = parsed.body.slice(pkg.id.length);
	return resourceId ? { packageId: pkg.id, resourceId } : null;
}

export function extractUiUrlSpans(text: string): UiUrlMatchSpan[] {
	if (!text || !text.includes('ui://')) return [];
	const spans: UiUrlMatchSpan[] = [];
	for (const match of text.matchAll(UI_URL_PATTERN)) {
		if (match.index === undefined) continue;
		spans.push({ url: match[0], start: match.index, end: match.index + match[0].length });
	}
	return spans;
}

export function sameSelector(left: UamResourceSelector, right: UamResourceSelector): boolean {
	return left.packageId === right.packageId && left.resourceId === right.resourceId;
}

export function compareLocations(left: UamResourceReferenceLocation, right: UamResourceReferenceLocation): number {
	return (
		left.path.localeCompare(right.path) ||
		left.kind.localeCompare(right.kind) ||
		left.rawValue.localeCompare(right.rawValue)
	);
}

export function compareInvalidReferences(
	left: UamInvalidResourceReference,
	right: UamInvalidResourceReference,
): number {
	return (
		left.path.localeCompare(right.path) ||
		left.kind.localeCompare(right.kind) ||
		left.rawValue.localeCompare(right.rawValue)
	);
}

const COMPONENT_KINDS: readonly UamResource['kind'][] = ['component'];
const IMAGE_KINDS: readonly UamResource['kind'][] = ['image'];
const SOUND_KINDS: readonly UamResource['kind'][] = ['sound'];
const FONT_KINDS: readonly UamResource['kind'][] = ['font'];
const VISUAL_KINDS: readonly UamResource['kind'][] = ['image', 'movieClip', 'component', 'spine', 'dragonBones'];
const BINARY_KINDS: readonly UamResource['kind'][] = [
	'image',
	'sound',
	'misc',
	'swf',
	'font',
	'movieClip',
	'spine',
	'dragonBones',
];
const ALL_RESOURCE_KINDS: readonly UamResource['kind'][] = [...BINARY_KINDS, 'component'];

interface ReferenceOwnerContext {
	resourceId?: string;
	nodeId?: string;
}

interface ReferenceWalkContext {
	project: UamProject;
	target: UamResourceSelector | null;
	targetIsImage: boolean;
	sites: WalkedReferenceSite[];
	invalidUrls: UamInvalidResourceReference[];
	uninspectedBitmapFonts: UamResourceSelector[];
	pushDirectResourceSite(site: WalkedReferenceSite): void;
	pushExactUiSite(
		path: string,
		kind: UamResourceReferenceKind,
		ownerPackageId: string,
		allowedKinds: readonly UamResource['kind'][],
		getValue: () => string | null | undefined,
		setValue: (nextUrl: string) => void,
		owner?: ReferenceOwnerContext,
	): void;
	pushEmbeddedUiSites(
		basePath: string,
		kind: UamResourceReferenceKind,
		ownerPackageId: string,
		allowedKinds: readonly UamResource['kind'][],
		getValue: () => string | null | undefined,
		setValue: (nextText: string) => void,
		owner?: ReferenceOwnerContext,
	): void;
}

function buildProjectResourceIndex(project: UamProject): Map<string, UamResource> {
	const map = new Map<string, UamResource>();
	for (const pkg of project.packages) {
		for (const resource of pkg.resources) {
			map.set(`${pkg.id}\0${resource.id}`, resource);
		}
	}
	return map;
}

function createReferenceWalkContext(
	project: UamProject,
	target: UamResourceSelector | null,
	options?: { targetKindHint?: UamResource['kind']; targetNameHint?: string },
): ReferenceWalkContext {
	const sites: WalkedReferenceSite[] = [];
	const invalidUrls: UamInvalidResourceReference[] = [];
	const uninspectedBitmapFonts: UamResourceSelector[] = [];
	const resourceIndex = target === null ? buildProjectResourceIndex(project) : null;
	const targetEntry = target ? findResource(project, target) : null;
	const targetIsImage = target === null || (targetEntry?.resource.kind ?? options?.targetKindHint) === 'image';
	const fallbackTarget =
		target && options?.targetNameHint !== undefined
			? { packageId: target.packageId, resourceId: target.resourceId, name: options.targetNameHint }
			: undefined;

	const pushDirectResourceSite: ReferenceWalkContext['pushDirectResourceSite'] = (site) => {
		const candidate = site.location.target;
		if (target !== null) {
			if (sameSelector(candidate, target)) sites.push(site);
			return;
		}
		if (resourceIndex!.has(`${candidate.packageId}\0${candidate.resourceId}`)) {
			sites.push(site);
			return;
		}
		invalidUrls.push({
			path: site.location.path,
			kind: site.location.kind,
			ownerPackageId: site.location.ownerPackageId,
			...(site.location.ownerResourceId ? { ownerResourceId: site.location.ownerResourceId } : {}),
			...(site.location.ownerNodeId ? { ownerNodeId: site.location.ownerNodeId } : {}),
			rawValue: site.location.rawValue,
			target: { ...candidate },
			reason: 'missing_resource',
		});
	};

	const pushExactUiSite: ReferenceWalkContext['pushExactUiSite'] = (
		path,
		kind,
		ownerPackageId,
		allowedKinds,
		getValue,
		setValue,
		owner,
	) => {
		const raw = getValue();
		if (typeof raw !== 'string' || !raw.startsWith('ui://')) return;
		const resolved = resolveUiSelector(project, raw, fallbackTarget);
		if (!resolved) {
			if (target === null) {
				invalidUrls.push({
					path,
					kind,
					ownerPackageId,
					...(owner?.resourceId ? { ownerResourceId: owner.resourceId } : {}),
					...(owner?.nodeId ? { ownerNodeId: owner.nodeId } : {}),
					rawValue: raw,
					reason: 'unresolvable_url',
				});
			}
			return;
		}
		if (target !== null) {
			if (!sameSelector(resolved, target)) return;
		} else if (!resourceIndex!.has(`${resolved.packageId}\0${resolved.resourceId}`)) {
			invalidUrls.push({
				path,
				kind,
				ownerPackageId,
				...(owner?.resourceId ? { ownerResourceId: owner.resourceId } : {}),
				...(owner?.nodeId ? { ownerNodeId: owner.nodeId } : {}),
				rawValue: raw,
				target: { ...resolved },
				reason: 'missing_resource',
			});
			return;
		}
		sites.push({
			location: {
				path,
				kind,
				ownerPackageId,
				...(owner?.resourceId ? { ownerResourceId: owner.resourceId } : {}),
				...(owner?.nodeId ? { ownerNodeId: owner.nodeId } : {}),
				target: { ...resolved },
				samePackageOnly: false,
				allowedKinds,
				rawValue: raw,
				retargetable: true,
			},
			rewrite: (next) => {
				setValue(buildURL(next.packageId, next.resourceId));
			},
		});
	};

	const pushEmbeddedUiSites: ReferenceWalkContext['pushEmbeddedUiSites'] = (
		basePath,
		kind,
		ownerPackageId,
		allowedKinds,
		getValue,
		setValue,
		owner,
	) => {
		const raw = getValue();
		if (typeof raw !== 'string' || !raw.includes('ui://')) return;
		const spans = extractUiUrlSpans(raw);
		const matchedSpans: Array<{ index: number; span: UiUrlMatchSpan; resolved: UamResourceSelector }> = [];
		for (const [index, span] of spans.entries()) {
			const resolved = resolveUiSelector(project, span.url, fallbackTarget);
			if (!resolved) {
				if (target === null) {
					invalidUrls.push({
						path: `${basePath}[${index}]`,
						kind,
						ownerPackageId,
						...(owner?.resourceId ? { ownerResourceId: owner.resourceId } : {}),
						...(owner?.nodeId ? { ownerNodeId: owner.nodeId } : {}),
						rawValue: span.url,
						reason: 'unresolvable_url',
					});
				}
				continue;
			}
			if (target !== null) {
				if (sameSelector(resolved, target)) {
					matchedSpans.push({ index, span, resolved });
				}
			} else if (resourceIndex!.has(`${resolved.packageId}\0${resolved.resourceId}`)) {
				matchedSpans.push({ index, span, resolved });
			} else {
				invalidUrls.push({
					path: `${basePath}[${index}]`,
					kind,
					ownerPackageId,
					...(owner?.resourceId ? { ownerResourceId: owner.resourceId } : {}),
					...(owner?.nodeId ? { ownerNodeId: owner.nodeId } : {}),
					rawValue: span.url,
					target: { ...resolved },
					reason: 'missing_resource',
				});
			}
		}
		if (matchedSpans.length === 0) return;

		// Track selected occurrence indices across a batch apply so multi-URL strings rewrite right-to-left safely.
		const pendingIndices = new Set<number>();
		let scheduledFlush = false;
		const flush = (nextUrl: string) => {
			if (!scheduledFlush || pendingIndices.size === 0) return;
			scheduledFlush = false;
			let updated = getValue() ?? raw;
			const currentSpans = extractUiUrlSpans(updated);
			const ordered = [...pendingIndices].sort((left, right) => right - left);
			pendingIndices.clear();
			for (const spanIndex of ordered) {
				const span = currentSpans[spanIndex];
				if (!span) continue;
				updated = `${updated.slice(0, span.start)}${nextUrl}${updated.slice(span.end)}`;
			}
			setValue(updated);
		};

		for (const entry of matchedSpans) {
			sites.push({
				location: {
					path: `${basePath}[${entry.index}]`,
					kind,
					ownerPackageId,
					...(owner?.resourceId ? { ownerResourceId: owner.resourceId } : {}),
					...(owner?.nodeId ? { ownerNodeId: owner.nodeId } : {}),
					target: { ...entry.resolved },
					samePackageOnly: false,
					allowedKinds,
					rawValue: entry.span.url,
					retargetable: true,
				},
				rewrite: (next) => {
					pendingIndices.add(entry.index);
					scheduledFlush = true;
					// Flush immediately when only one span is being rewritten, or re-evaluate via currentSpans.
					flush(buildURL(next.packageId, next.resourceId));
				},
			});
		}
	};

	return {
		project,
		target,
		targetIsImage,
		sites,
		invalidUrls,
		uninspectedBitmapFonts,
		pushDirectResourceSite,
		pushExactUiSite,
		pushEmbeddedUiSites,
	};
}

function walkProjectCommonSettingSites(ctx: ReferenceWalkContext): void {
	const common = ctx.project.settings.common;
	if (!common) return;
	ctx.pushExactUiSite(
		'settings.common.font',
		'projectCommonSetting',
		'',
		FONT_KINDS,
		() => common.font,
		(nextUrl) => {
			common.font = nextUrl;
		},
	);
	if (Array.isArray(common.fontScheme)) {
		const fontScheme = common.fontScheme;
		for (const [schemeIndex] of fontScheme.entries()) {
			ctx.pushEmbeddedUiSites(
				`settings.common.fontScheme[${schemeIndex}]`,
				'projectCommonSetting',
				'',
				FONT_KINDS,
				() => fontScheme[schemeIndex] ?? '',
				(nextText) => {
					fontScheme[schemeIndex] = nextText;
				},
			);
		}
	}
	ctx.pushExactUiSite(
		'settings.common.buttonClickSound',
		'projectCommonSetting',
		'',
		SOUND_KINDS,
		() => common.buttonClickSound,
		(nextUrl) => {
			common.buttonClickSound = nextUrl;
		},
	);
	ctx.pushExactUiSite(
		'settings.common.tipsRes',
		'projectCommonSetting',
		'',
		COMPONENT_KINDS,
		() => common.tipsRes,
		(nextUrl) => {
			common.tipsRes = nextUrl;
		},
	);
	if (common.scrollBars) {
		const scrollBars = common.scrollBars;
		ctx.pushExactUiSite(
			'settings.common.scrollBars.horizontal',
			'projectCommonSetting',
			'',
			COMPONENT_KINDS,
			() => scrollBars.horizontal,
			(nextUrl) => {
				scrollBars.horizontal = nextUrl;
			},
		);
		ctx.pushExactUiSite(
			'settings.common.scrollBars.vertical',
			'projectCommonSetting',
			'',
			COMPONENT_KINDS,
			() => scrollBars.vertical,
			(nextUrl) => {
				scrollBars.vertical = nextUrl;
			},
		);
	}
}

function walkPackageExcludedResourceSites(ctx: ReferenceWalkContext, pkg: UamPackage): void {
	if (!pkg.publish?.excludedResourceIds?.length) return;
	if (ctx.target && pkg.id !== ctx.target.packageId) return;
	const excluded = pkg.publish.excludedResourceIds;
	for (const [index, excludedId] of excluded.entries()) {
		if (!excludedId) continue;
		ctx.pushDirectResourceSite({
			location: {
				path: `packages.${pkg.id}.publish.excludedResourceIds[${index}]`,
				kind: 'packageExcludedResource',
				ownerPackageId: pkg.id,
				target: { packageId: pkg.id, resourceId: excludedId },
				samePackageOnly: true,
				allowedKinds: ALL_RESOURCE_KINDS,
				rawValue: excludedId,
				retargetable: true,
			},
			rewrite: (next) => {
				excluded[index] = next.resourceId;
				// Deduplicate in place while preserving order.
				const seen = new Set<string>();
				for (let cursor = 0; cursor < excluded.length; ) {
					const item = excluded[cursor]!;
					if (seen.has(item)) excluded.splice(cursor, 1);
					else {
						seen.add(item);
						cursor += 1;
					}
				}
			},
		});
	}
}

function walkFontResourceSites(
	ctx: ReferenceWalkContext,
	pkg: UamPackage,
	resource: UamFontResource,
	resourcePath: string,
): void {
	const textureId = typeof resource.font?.textureId === 'string' ? resource.font.textureId : '';
	if (textureId && (!ctx.target || pkg.id === ctx.target.packageId)) {
		ctx.pushDirectResourceSite({
			location: {
				path: `${resourcePath}.font.textureId`,
				kind: 'fontTexture',
				ownerPackageId: pkg.id,
				ownerResourceId: resource.id,
				target: { packageId: pkg.id, resourceId: textureId },
				samePackageOnly: true,
				allowedKinds: IMAGE_KINDS,
				rawValue: textureId,
				retargetable: true,
			},
			rewrite: (next) => {
				resource.font.textureId = next.resourceId;
			},
		});
	}
	const fileName = resource.fileName || resource.name;
	if (EXTERNAL_FONT_PATTERN.test(fileName)) return;
	if (ctx.target && (pkg.id !== ctx.target.packageId || !ctx.targetIsImage)) return;
	if (resource.sourceBytes instanceof Uint8Array) {
		if (isBinaryFnt(resource.sourceBytes)) return;
		const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(resource.sourceBytes);
		const lines = text.split(/\r?\n/);
		for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
			const line = lines[lineIndex]!;
			const trimmed = line.replace(/^\ufeff/, '').trimStart();
			if (!trimmed.startsWith('char ')) continue;
			for (const match of line.matchAll(FNT_CHAR_IMG_PATTERN)) {
				const imgId = match[1];
				if (!imgId) continue;
				const expectedTargetId = imgId;
				ctx.pushDirectResourceSite({
					location: {
						path: `${resourcePath}.sourceBytes.line[${lineIndex}].img`,
						kind: 'bitmapFontGlyph',
						ownerPackageId: pkg.id,
						ownerResourceId: resource.id,
						target: { packageId: pkg.id, resourceId: imgId },
						samePackageOnly: true,
						allowedKinds: IMAGE_KINDS,
						rawValue: imgId,
						retargetable: true,
					},
					rewrite: (next) => {
						if (!(resource.sourceBytes instanceof Uint8Array)) return;
						if (!resource.sourcePath) resource.sourcePath = defaultAssetSourcePath(resource);
						const currentText = new TextDecoder('utf-8', { ignoreBOM: true }).decode(resource.sourceBytes);
						const parts = currentText.split(/(\r?\n)/);
						const partIndex = lineIndex * 2;
						const currentLine = parts[partIndex];
						if (typeof currentLine !== 'string') return;
						parts[partIndex] = currentLine.replace(FNT_CHAR_IMG_PATTERN, (token, currentImgId: string) =>
							currentImgId === expectedTargetId ? `img=${next.resourceId}` : token,
						);
						resource.sourceBytes = new TextEncoder().encode(parts.join(''));
					},
				});
			}
		}
	} else {
		ctx.uninspectedBitmapFonts.push({ packageId: pkg.id, resourceId: resource.id });
	}
}

function walkSkeletonResourceSites(
	ctx: ReferenceWalkContext,
	pkg: UamPackage,
	resource: UamSkeletonResource,
	resourcePath: string,
): void {
	if (!Array.isArray(resource.skeleton?.requireIds)) return;
	if (ctx.target && pkg.id !== ctx.target.packageId) return;
	const requireIds = resource.skeleton.requireIds;
	for (const [index, requireId] of requireIds.entries()) {
		if (!requireId) continue;
		ctx.pushDirectResourceSite({
			location: {
				path: `${resourcePath}.skeleton.requireIds[${index}]`,
				kind: 'skeletonRequire',
				ownerPackageId: pkg.id,
				ownerResourceId: resource.id,
				target: { packageId: pkg.id, resourceId: requireId },
				samePackageOnly: true,
				allowedKinds: BINARY_KINDS,
				rawValue: requireId,
				retargetable: true,
			},
			rewrite: (next) => {
				requireIds[index] = next.resourceId;
			},
		});
	}
}

function walkComponentPropertySites(
	ctx: ReferenceWalkContext,
	pkg: UamPackage,
	resource: UamComponentResource,
	componentPath: string,
	owner: ReferenceOwnerContext,
): void {
	const props = resource.component.properties;
	for (const [field, allowedKinds] of [
		['vtScrollBarRes', COMPONENT_KINDS],
		['hzScrollBarRes', COMPONENT_KINDS],
		['headerRes', COMPONENT_KINDS],
		['footerRes', COMPONENT_KINDS],
		['dropdown', COMPONENT_KINDS],
		['sound', SOUND_KINDS],
		['showSound', SOUND_KINDS],
		['hideSound', SOUND_KINDS],
		['designImage', IMAGE_KINDS],
	] as const) {
		ctx.pushExactUiSite(
			`${componentPath}.properties.${field}`,
			'componentProperty',
			pkg.id,
			allowedKinds,
			() => props[field],
			(nextUrl) => {
				props[field] = nextUrl;
			},
			owner,
		);
	}

	// External pixel hitTest resource mode: "<imageId>,<offsetX>,<offsetY>" (single-segment hitTest is a child ID).
	if (props.hitTest && props.hitTest.includes(',') && (!ctx.target || pkg.id === ctx.target.packageId)) {
		const parts = props.hitTest.split(',');
		if (parts[0]) {
			ctx.pushDirectResourceSite({
				location: {
					path: `${componentPath}.properties.hitTest`,
					kind: 'componentHitTest',
					ownerPackageId: pkg.id,
					ownerResourceId: resource.id,
					target: { packageId: pkg.id, resourceId: parts[0] },
					samePackageOnly: true,
					allowedKinds: IMAGE_KINDS,
					rawValue: props.hitTest,
					retargetable: true,
				},
				rewrite: (next) => {
					const currentParts = props.hitTest.split(',');
					currentParts[0] = next.resourceId;
					props.hitTest = currentParts.join(',');
				},
			});
		}
	}
}

function walkDisplayNodeSourceSites(
	ctx: ReferenceWalkContext,
	pkg: UamPackage,
	resource: UamComponentResource,
	node: UamDisplayNode,
	nodePath: string,
	nodeOwner: ReferenceOwnerContext,
): void {
	if ((node.kind === 'image' || node.kind === 'movieClip' || node.kind === 'component') && node.resource.resourceId) {
		const resolvedPackageId = node.resource.packageId || pkg.id;
		ctx.pushDirectResourceSite({
			location: {
				path: `${nodePath}.resource`,
				kind: 'displayNodeResource',
				ownerPackageId: pkg.id,
				ownerResourceId: resource.id,
				ownerNodeId: node.id,
				target: { packageId: resolvedPackageId, resourceId: node.resource.resourceId },
				samePackageOnly: false,
				allowedKinds: [node.kind],
				rawValue: `${resolvedPackageId}/${node.resource.resourceId}`,
				retargetable: true,
			},
			rewrite: (next) => {
				node.resource.resourceId = next.resourceId;
				node.resource.packageId = next.packageId === pkg.id ? '' : next.packageId;
				if ('fileName' in node && node.fileName) {
					node.fileName = next.displayFileName;
				}
			},
		});
		return;
	}
	if (!('src' in node) || typeof node.src !== 'string' || !node.src) return;
	if (node.src.startsWith('ui://')) {
		ctx.pushExactUiSite(
			`${nodePath}.src`,
			'displayNodeSrc',
			pkg.id,
			COMPONENT_KINDS,
			() => node.src,
			(nextUrl) => {
				node.src = nextUrl;
			},
			nodeOwner,
		);
		return;
	}
	const resolvedPackageId = ('packageId' in node && node.packageId) || pkg.id;
	ctx.pushDirectResourceSite({
		location: {
			path: `${nodePath}.src`,
			kind: 'displayNodeSrc',
			ownerPackageId: pkg.id,
			ownerResourceId: resource.id,
			ownerNodeId: node.id,
			target: { packageId: resolvedPackageId, resourceId: node.src },
			samePackageOnly: false,
			allowedKinds: COMPONENT_KINDS,
			rawValue: `${resolvedPackageId}/${node.src}`,
			retargetable: true,
		},
		rewrite: (next) => {
			node.src = next.resourceId;
			if ('packageId' in node) {
				node.packageId = next.packageId === pkg.id ? '' : next.packageId;
			}
			if ('fileName' in node && node.fileName) {
				node.fileName = next.displayFileName;
			}
		},
	});
}

function walkListNodeSites(
	ctx: ReferenceWalkContext,
	pkg: UamPackage,
	node: Extract<UamDisplayNode, { kind: 'list' | 'tree' }>,
	nodePath: string,
	nodeOwner: ReferenceOwnerContext,
): void {
	for (const field of ['defaultItem', 'vtScrollBarRes', 'hzScrollBarRes', 'headerRes', 'footerRes'] as const) {
		ctx.pushExactUiSite(
			`${nodePath}.${field}`,
			'displayNodeListField',
			pkg.id,
			COMPONENT_KINDS,
			() => node[field],
			(nextUrl) => {
				node[field] = nextUrl;
			},
			nodeOwner,
		);
	}
	for (const [itemIndex, item] of node.listItems.entries()) {
		for (const [field, allowedKinds] of [
			['url', COMPONENT_KINDS],
			['icon', VISUAL_KINDS],
			['selectedIcon', VISUAL_KINDS],
		] as const) {
			ctx.pushExactUiSite(
				`${nodePath}.listItems[${itemIndex}].${field}`,
				'displayNodeListItemField',
				pkg.id,
				allowedKinds,
				() => item[field],
				(nextUrl) => {
					item[field] = nextUrl;
				},
				nodeOwner,
			);
		}
		for (const field of ['title', 'selectedTitle'] as const) {
			if (typeof item[field] !== 'string' || !item[field]) continue;
			ctx.pushEmbeddedUiSites(
				`${nodePath}.listItems[${itemIndex}].${field}`,
				'displayNodeListItemField',
				pkg.id,
				ALL_RESOURCE_KINDS,
				() => item[field] ?? '',
				(nextText) => {
					item[field] = nextText;
				},
				nodeOwner,
			);
		}
		for (const [overrideIndex, override] of (item.propertyOverrides ?? []).entries()) {
			const overridePath = `${nodePath}.listItems[${itemIndex}].propertyOverrides[${overrideIndex}].value`;
			if (override.propertyId === 1) {
				ctx.pushExactUiSite(
					overridePath,
					'displayNodeListItemPropertyOverride',
					pkg.id,
					VISUAL_KINDS,
					() => override.value,
					(nextUrl) => {
						override.value = nextUrl;
					},
					nodeOwner,
				);
			} else {
				ctx.pushEmbeddedUiSites(
					overridePath,
					'displayNodeListItemPropertyOverride',
					pkg.id,
					ALL_RESOURCE_KINDS,
					() => override.value,
					(nextText) => {
						override.value = nextText;
					},
					nodeOwner,
				);
			}
		}
	}
}

function walkComponentInstanceSites(
	ctx: ReferenceWalkContext,
	pkg: UamPackage,
	node: Extract<UamDisplayNode, { kind: 'component' }>,
	nodePath: string,
	nodeOwner: ReferenceOwnerContext,
): void {
	for (const [overrideIndex, override] of (node.propertyOverrides ?? []).entries()) {
		const overridePath = `${nodePath}.propertyOverrides[${overrideIndex}].value`;
		if (override.propertyId === 1) {
			ctx.pushExactUiSite(
				overridePath,
				'displayNodePropertyOverride',
				pkg.id,
				VISUAL_KINDS,
				() => override.value,
				(nextUrl) => {
					override.value = nextUrl;
				},
				nodeOwner,
			);
		} else {
			ctx.pushEmbeddedUiSites(
				overridePath,
				'displayNodePropertyOverride',
				pkg.id,
				ALL_RESOURCE_KINDS,
				() => override.value,
				(nextText) => {
					override.value = nextText;
				},
				nodeOwner,
			);
		}
	}
	const instance = node.instanceProperties;
	if (!instance) return;
	if ('title' in instance) {
		ctx.pushEmbeddedUiSites(
			`${nodePath}.instanceProperties.title`,
			'displayNodeInstanceProperty',
			pkg.id,
			ALL_RESOURCE_KINDS,
			() => instance.title,
			(nextText) => {
				instance.title = nextText;
			},
			nodeOwner,
		);
	}
	if ('icon' in instance) {
		ctx.pushExactUiSite(
			`${nodePath}.instanceProperties.icon`,
			'displayNodeInstanceProperty',
			pkg.id,
			VISUAL_KINDS,
			() => instance.icon,
			(nextUrl) => {
				instance.icon = nextUrl;
			},
			nodeOwner,
		);
	}
	if (instance.extensionType === 'Button') {
		ctx.pushEmbeddedUiSites(
			`${nodePath}.instanceProperties.selectedTitle`,
			'displayNodeInstanceProperty',
			pkg.id,
			ALL_RESOURCE_KINDS,
			() => instance.selectedTitle,
			(nextText) => {
				instance.selectedTitle = nextText;
			},
			nodeOwner,
		);
		ctx.pushExactUiSite(
			`${nodePath}.instanceProperties.selectedIcon`,
			'displayNodeInstanceProperty',
			pkg.id,
			VISUAL_KINDS,
			() => instance.selectedIcon,
			(nextUrl) => {
				instance.selectedIcon = nextUrl;
			},
			nodeOwner,
		);
	}
	if (
		instance.extensionType === 'Button' ||
		instance.extensionType === 'Label' ||
		instance.extensionType === 'ComboBox' ||
		instance.extensionType === 'ProgressBar'
	) {
		ctx.pushExactUiSite(
			`${nodePath}.instanceProperties.sound`,
			'displayNodeInstanceProperty',
			pkg.id,
			SOUND_KINDS,
			() => instance.sound,
			(nextUrl) => {
				instance.sound = nextUrl;
			},
			nodeOwner,
		);
	}
	if (instance.extensionType === 'ComboBox') {
		for (const [itemIndex, item] of instance.items.entries()) {
			if (typeof item.title === 'string' && item.title) {
				ctx.pushEmbeddedUiSites(
					`${nodePath}.instanceProperties.items[${itemIndex}].title`,
					'displayNodeInstanceProperty',
					pkg.id,
					ALL_RESOURCE_KINDS,
					() => item.title ?? '',
					(nextText) => {
						item.title = nextText;
					},
					nodeOwner,
				);
			}
			ctx.pushExactUiSite(
				`${nodePath}.instanceProperties.items[${itemIndex}].icon`,
				'displayNodeInstanceComboItemIcon',
				pkg.id,
				VISUAL_KINDS,
				() => item.icon,
				(nextUrl) => {
					item.icon = nextUrl;
				},
				nodeOwner,
			);
		}
	}
}

function walkDisplayNodeDirectFieldSites(
	ctx: ReferenceWalkContext,
	pkg: UamPackage,
	node: UamDisplayNode,
	nodePath: string,
	nodeOwner: ReferenceOwnerContext,
): void {
	if (node.tooltips) {
		ctx.pushEmbeddedUiSites(
			`${nodePath}.tooltips`,
			'displayNodeDirectField',
			pkg.id,
			ALL_RESOURCE_KINDS,
			() => node.tooltips,
			(nextText) => {
				node.tooltips = nextText;
			},
			nodeOwner,
		);
	}
	if ('title' in node) {
		ctx.pushEmbeddedUiSites(
			`${nodePath}.title`,
			'displayNodeDirectField',
			pkg.id,
			ALL_RESOURCE_KINDS,
			() => node.title,
			(nextText) => {
				node.title = nextText;
			},
			nodeOwner,
		);
	}
	if ('selectedTitle' in node) {
		ctx.pushEmbeddedUiSites(
			`${nodePath}.selectedTitle`,
			'displayNodeDirectField',
			pkg.id,
			ALL_RESOURCE_KINDS,
			() => node.selectedTitle,
			(nextText) => {
				node.selectedTitle = nextText;
			},
			nodeOwner,
		);
	}
	if ('icon' in node) {
		ctx.pushExactUiSite(
			`${nodePath}.icon`,
			'displayNodeDirectField',
			pkg.id,
			VISUAL_KINDS,
			() => node.icon,
			(nextUrl) => {
				node.icon = nextUrl;
			},
			nodeOwner,
		);
	}
	if ('selectedIcon' in node) {
		ctx.pushExactUiSite(
			`${nodePath}.selectedIcon`,
			'displayNodeDirectField',
			pkg.id,
			VISUAL_KINDS,
			() => node.selectedIcon,
			(nextUrl) => {
				node.selectedIcon = nextUrl;
			},
			nodeOwner,
		);
	}
	if ('icons' in node) {
		for (const [iconIndex, iconValue] of node.icons.entries()) {
			ctx.pushExactUiSite(
				`${nodePath}.icons[${iconIndex}]`,
				'displayNodeIcons',
				pkg.id,
				VISUAL_KINDS,
				() => iconValue,
				(nextUrl) => {
					node.icons[iconIndex] = nextUrl;
				},
				nodeOwner,
			);
		}
	}
	if ('sound' in node) {
		ctx.pushExactUiSite(
			`${nodePath}.sound`,
			'displayNodeDirectField',
			pkg.id,
			SOUND_KINDS,
			() => node.sound,
			(nextUrl) => {
				node.sound = nextUrl;
			},
			nodeOwner,
		);
	}
}

function walkDisplayNodeGearSites(
	ctx: ReferenceWalkContext,
	pkg: UamPackage,
	node: UamDisplayNode,
	nodePath: string,
	nodeOwner: ReferenceOwnerContext,
): void {
	for (const [gearIndex, gear] of node.gears.entries()) {
		if (gear.kind === 'text') {
			if (gear.defaultValue) {
				const defaultValue = gear.defaultValue;
				ctx.pushEmbeddedUiSites(
					`${nodePath}.gears[${gearIndex}].defaultValue.text`,
					'gear',
					pkg.id,
					ALL_RESOURCE_KINDS,
					() => defaultValue.text,
					(nextText) => {
						defaultValue.text = nextText;
					},
					nodeOwner,
				);
			}
			for (const [stateIndex, state] of gear.states.entries()) {
				if (!state.value) continue;
				const stateValue = state.value;
				ctx.pushEmbeddedUiSites(
					`${nodePath}.gears[${gearIndex}].states[${stateIndex}].value.text`,
					'gear',
					pkg.id,
					ALL_RESOURCE_KINDS,
					() => stateValue.text,
					(nextText) => {
						stateValue.text = nextText;
					},
					nodeOwner,
				);
			}
		} else if (gear.kind === 'icon') {
			if (gear.defaultValue) {
				const defaultValue = gear.defaultValue;
				ctx.pushEmbeddedUiSites(
					`${nodePath}.gears[${gearIndex}].defaultValue.icon`,
					'gear',
					pkg.id,
					ALL_RESOURCE_KINDS,
					() => defaultValue.icon,
					(nextText) => {
						defaultValue.icon = nextText;
					},
					nodeOwner,
				);
			}
			for (const [stateIndex, state] of gear.states.entries()) {
				if (!state.value) continue;
				const stateValue = state.value;
				ctx.pushEmbeddedUiSites(
					`${nodePath}.gears[${gearIndex}].states[${stateIndex}].value.icon`,
					'gear',
					pkg.id,
					ALL_RESOURCE_KINDS,
					() => stateValue.icon,
					(nextText) => {
						stateValue.icon = nextText;
					},
					nodeOwner,
				);
			}
		}
	}
}

function walkComponentDisplayListSites(
	ctx: ReferenceWalkContext,
	pkg: UamPackage,
	resource: UamComponentResource,
	componentPath: string,
): void {
	for (const node of resource.component.displayList) {
		const nodePath = `${componentPath}.displayList.${node.id}`;
		const nodeOwner = { resourceId: resource.id, nodeId: node.id };

		walkDisplayNodeSourceSites(ctx, pkg, resource, node, nodePath, nodeOwner);

		if (node.kind === 'text' || node.kind === 'richText' || node.kind === 'textInput') {
			ctx.pushExactUiSite(
				`${nodePath}.font`,
				'displayNodeFont',
				pkg.id,
				FONT_KINDS,
				() => node.font,
				(nextUrl) => {
					node.font = nextUrl;
				},
				nodeOwner,
			);
			ctx.pushEmbeddedUiSites(
				`${nodePath}.text`,
				'displayNodeText',
				pkg.id,
				ALL_RESOURCE_KINDS,
				() => node.text,
				(nextText) => {
					node.text = nextText;
				},
				nodeOwner,
			);
		}

		if (node.kind === 'loader' || node.kind === 'loader3D') {
			ctx.pushExactUiSite(
				`${nodePath}.url`,
				'displayNodeUrl',
				pkg.id,
				VISUAL_KINDS,
				() => node.url,
				(nextUrl) => {
					node.url = nextUrl;
				},
				nodeOwner,
			);
		}

		if (node.kind === 'list' || node.kind === 'tree') {
			walkListNodeSites(ctx, pkg, node, nodePath, nodeOwner);
		}

		if (node.kind === 'component') {
			walkComponentInstanceSites(ctx, pkg, node, nodePath, nodeOwner);
		}

		walkDisplayNodeDirectFieldSites(ctx, pkg, node, nodePath, nodeOwner);
		walkDisplayNodeGearSites(ctx, pkg, node, nodePath, nodeOwner);
	}
}

function walkComponentTransitionSites(
	ctx: ReferenceWalkContext,
	pkg: UamPackage,
	resource: UamComponentResource,
	componentPath: string,
	owner: ReferenceOwnerContext,
): void {
	for (const [transitionIndex, transition] of resource.component.transitions.entries()) {
		for (const [itemIndex, item] of transition.items.entries()) {
			for (const field of ['startValue', 'endValue'] as const) {
				const values = item[field];
				if (!Array.isArray(values)) continue;
				for (const [valueIndex, entry] of values.entries()) {
					if (typeof entry !== 'string') continue;
					ctx.pushEmbeddedUiSites(
						`${componentPath}.transitions[${transitionIndex}].items[${itemIndex}].${field}[${valueIndex}]`,
						'transitionItem',
						pkg.id,
						ALL_RESOURCE_KINDS,
						() => (typeof values[valueIndex] === 'string' ? (values[valueIndex] as string) : ''),
						(nextText) => {
							values[valueIndex] = nextText;
						},
						owner,
					);
				}
			}
		}
	}
}

function walkResourceBranchOverrideSites(
	ctx: ReferenceWalkContext,
	pkg: UamPackage,
	resource: UamResource,
	resourcePath: string,
): void {
	if (ctx.target !== null) return;
	if (resource.branch !== '' || !Array.isArray(resource.branchItemIds) || resource.branchItemIds.length === 0) {
		return;
	}
	for (const [index, overrideId] of resource.branchItemIds.entries()) {
		if (!overrideId) continue;
		ctx.pushDirectResourceSite({
			location: {
				path: `${resourcePath}.branchItemIds[${index}]`,
				kind: 'branchOverride',
				ownerPackageId: pkg.id,
				ownerResourceId: resource.id,
				target: { packageId: pkg.id, resourceId: overrideId },
				samePackageOnly: true,
				allowedKinds: [resource.kind],
				rawValue: overrideId,
				retargetable: false,
				unsupportedReason:
					'Branch override mappings are managed via setResourceBranchOverride rather than retargetResourceReferences.',
			},
		});
	}
}

function runReferenceWalk(ctx: ReferenceWalkContext): void {
	walkProjectCommonSettingSites(ctx);

	for (const pkg of ctx.project.packages) {
		walkPackageExcludedResourceSites(ctx, pkg);
		for (const resource of pkg.resources) {
			const resourcePath = `packages.${pkg.id}.resources.${resource.id}`;
			walkResourceBranchOverrideSites(ctx, pkg, resource, resourcePath);
			if (resource.kind === 'font') {
				walkFontResourceSites(ctx, pkg, resource, resourcePath);
			} else if (resource.kind === 'spine' || resource.kind === 'dragonBones') {
				walkSkeletonResourceSites(ctx, pkg, resource, resourcePath);
			} else if (resource.kind === 'component') {
				const componentPath = `${resourcePath}.component`;
				const owner = { resourceId: resource.id };
				walkComponentPropertySites(ctx, pkg, resource, componentPath, owner);
				walkComponentDisplayListSites(ctx, pkg, resource, componentPath);
				walkComponentTransitionSites(ctx, pkg, resource, componentPath, owner);
			}
		}
	}

	ctx.sites.sort((left, right) => compareLocations(left.location, right.location));
	ctx.invalidUrls.sort(compareInvalidReferences);
	ctx.uninspectedBitmapFonts.sort(
		(left, right) =>
			left.packageId.localeCompare(right.packageId) || left.resourceId.localeCompare(right.resourceId),
	);
}

export function walkInboundReferenceSites(
	project: UamProject,
	target: UamResourceSelector,
	options?: { targetKindHint?: UamResource['kind']; targetNameHint?: string },
): { sites: WalkedReferenceSite[]; uninspectedBitmapFonts: UamResourceSelector[] } {
	const ctx = createReferenceWalkContext(project, target, options);
	runReferenceWalk(ctx);
	return { sites: ctx.sites, uninspectedBitmapFonts: ctx.uninspectedBitmapFonts };
}

export function walkProjectReferenceSites(project: UamProject): {
	sites: WalkedReferenceSite[];
	invalidUrls: UamInvalidResourceReference[];
	uninspectedBitmapFonts: UamResourceSelector[];
} {
	const ctx = createReferenceWalkContext(project, null);
	runReferenceWalk(ctx);
	return {
		sites: ctx.sites,
		invalidUrls: ctx.invalidUrls,
		uninspectedBitmapFonts: ctx.uninspectedBitmapFonts,
	};
}
