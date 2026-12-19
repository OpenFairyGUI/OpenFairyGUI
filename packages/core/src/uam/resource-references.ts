import { buildURL, parseUiUrl } from '../utils/id-utils.js';
import type { UamPackage, UamProject, UamResource } from './model.js';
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
	| 'bitmapFontGlyph';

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

export interface UamResourceReferenceRetargetPlan {
	from: UamResourceSelector;
	to: UamResourceSelector;
	references: UamResourceReferenceLocation[];
	missingPaths: string[];
	uninspectedBitmapFonts: UamResourceSelector[];
}

interface WalkedReferenceSite {
	location: UamResourceReferenceLocation;
	rewrite?: (next: { packageId: string; resourceId: string; displayFileName: string }) => void;
}

interface UiUrlMatchSpan {
	url: string;
	start: number;
	end: number;
}

const UI_URL_PATTERN = /ui:\/\/[^\s"'<>()[\]{}]+/giu;
const EXTERNAL_FONT_PATTERN = /\.(?:ttf|ttc|otf)$/i;
const FNT_CHAR_IMG_PATTERN = /\bimg=([^\s]+)/g;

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

function findResource(
	project: UamProject,
	selector: UamResourceSelector,
): { pkg: UamPackage; resource: UamResource } | null {
	const pkg = project.packages.find((candidate) => candidate.id === selector.packageId);
	if (!pkg) return null;
	const resource = pkg.resources.find((candidate) => candidate.id === selector.resourceId);
	return resource ? { pkg, resource } : null;
}

function resolveUiSelector(project: UamProject, url: string): UamResourceSelector | null {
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
		return resource ? { packageId: pkg.id, resourceId: resource.id } : null;
	}
	const pkg = [...project.packages]
		.sort((left, right) => right.id.length - left.id.length)
		.find((candidate) => parsed.body.startsWith(candidate.id));
	if (!pkg) return null;
	const resourceId = parsed.body.slice(pkg.id.length);
	return resourceId ? { packageId: pkg.id, resourceId } : null;
}

function resourceDisplayFileName(resource: UamResource): string {
	const normalizedDir = (resource.path || '/').replace(/^\/+/, '');
	const normalizedPrefix = normalizedDir && !normalizedDir.endsWith('/') ? `${normalizedDir}/` : normalizedDir;
	if (resource.kind === 'component') {
		const fileName = resource.name.endsWith('.xml') ? resource.name : `${resource.name}.xml`;
		return `${normalizedPrefix}${fileName}`;
	}
	const rawFile = resource.fileName ?? ('file' in resource ? resource.file : undefined) ?? resource.name;
	return `${normalizedPrefix}${rawFile}`;
}

function extractUiUrlSpans(text: string): UiUrlMatchSpan[] {
	if (!text || !text.includes('ui://')) return [];
	const spans: UiUrlMatchSpan[] = [];
	for (const match of text.matchAll(UI_URL_PATTERN)) {
		if (match.index === undefined) continue;
		spans.push({ url: match[0], start: match.index, end: match.index + match[0].length });
	}
	return spans;
}

function sameSelector(left: UamResourceSelector, right: UamResourceSelector): boolean {
	return left.packageId === right.packageId && left.resourceId === right.resourceId;
}

function compareLocations(left: UamResourceReferenceLocation, right: UamResourceReferenceLocation): number {
	return (
		left.path.localeCompare(right.path) ||
		left.kind.localeCompare(right.kind) ||
		left.rawValue.localeCompare(right.rawValue)
	);
}

function walkInboundReferenceSites(
	project: UamProject,
	target: UamResourceSelector,
): { sites: WalkedReferenceSite[]; uninspectedBitmapFonts: UamResourceSelector[] } {
	const sites: WalkedReferenceSite[] = [];
	const uninspectedBitmapFonts: UamResourceSelector[] = [];
	const targetEntry = findResource(project, target);
	const targetIsImage = targetEntry?.resource.kind === 'image';

	const pushExactUiSite = (
		path: string,
		kind: UamResourceReferenceKind,
		ownerPackageId: string,
		allowedKinds: readonly UamResource['kind'][],
		getValue: () => string | null | undefined,
		setValue: (nextUrl: string) => void,
		owner?: { resourceId?: string; nodeId?: string },
	) => {
		const raw = getValue();
		if (typeof raw !== 'string' || !raw.startsWith('ui://')) return;
		const resolved = resolveUiSelector(project, raw);
		if (!resolved || !sameSelector(resolved, target)) return;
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

	const pushEmbeddedUiSites = (
		basePath: string,
		kind: UamResourceReferenceKind,
		ownerPackageId: string,
		allowedKinds: readonly UamResource['kind'][],
		getValue: () => string | null | undefined,
		setValue: (nextText: string) => void,
		owner?: { resourceId?: string; nodeId?: string },
	) => {
		const raw = getValue();
		if (typeof raw !== 'string' || !raw.includes('ui://')) return;
		const spans = extractUiUrlSpans(raw);
		const matchedSpans: Array<{ index: number; span: UiUrlMatchSpan; resolved: UamResourceSelector }> = [];
		for (const [index, span] of spans.entries()) {
			const resolved = resolveUiSelector(project, span.url);
			if (resolved && sameSelector(resolved, target)) {
				matchedSpans.push({ index, span, resolved });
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

	// 1. Project-level common settings.
	const common = project.settings.common;
	if (common) {
		pushExactUiSite(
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
				pushEmbeddedUiSites(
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
		pushExactUiSite(
			'settings.common.buttonClickSound',
			'projectCommonSetting',
			'',
			SOUND_KINDS,
			() => common.buttonClickSound,
			(nextUrl) => {
				common.buttonClickSound = nextUrl;
			},
		);
		pushExactUiSite(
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
			pushExactUiSite(
				'settings.common.scrollBars.horizontal',
				'projectCommonSetting',
				'',
				COMPONENT_KINDS,
				() => scrollBars.horizontal,
				(nextUrl) => {
					scrollBars.horizontal = nextUrl;
				},
			);
			pushExactUiSite(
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

	// 2. Package-level and resource-level references.
	for (const pkg of project.packages) {
		if (pkg.publish?.excludedResourceIds?.length && pkg.id === target.packageId) {
			const excluded = pkg.publish.excludedResourceIds;
			for (const [index, excludedId] of excluded.entries()) {
				if (excludedId !== target.resourceId) continue;
				sites.push({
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

		for (const resource of pkg.resources) {
			const resourcePath = `packages.${pkg.id}.resources.${resource.id}`;
			const owner = { resourceId: resource.id };

			if (resource.kind === 'font') {
				const textureId = typeof resource.metadata?.textureId === 'string' ? resource.metadata.textureId : '';
				if (textureId && pkg.id === target.packageId && textureId === target.resourceId) {
					sites.push({
						location: {
							path: `${resourcePath}.metadata.textureId`,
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
							resource.metadata = { ...(resource.metadata ?? {}), textureId: next.resourceId };
						},
					});
				}
				const fileName = resource.fileName || resource.name;
				if (pkg.id === target.packageId && targetIsImage && !EXTERNAL_FONT_PATTERN.test(fileName)) {
					if (resource.sourceBytes instanceof Uint8Array) {
						const text = new TextDecoder().decode(resource.sourceBytes);
						let glyphMatchIndex = 0;
						for (const line of text.split(/\r?\n/)) {
							if (!line.trimStart().startsWith('char ')) continue;
							for (const match of line.matchAll(FNT_CHAR_IMG_PATTERN)) {
								const imgId = match[1];
								if (imgId !== target.resourceId) continue;
								sites.push({
									location: {
										path: `${resourcePath}.sourceBytes.glyph[${glyphMatchIndex}].img`,
										kind: 'bitmapFontGlyph',
										ownerPackageId: pkg.id,
										ownerResourceId: resource.id,
										target: { packageId: pkg.id, resourceId: imgId },
										samePackageOnly: true,
										allowedKinds: IMAGE_KINDS,
										rawValue: imgId,
										retargetable: false,
										unsupportedReason:
											'Bitmap font .fnt glyph image references live inside primary sourceBytes and cannot be rewritten in UAM.',
									},
								});
								glyphMatchIndex += 1;
							}
						}
					} else {
						uninspectedBitmapFonts.push({ packageId: pkg.id, resourceId: resource.id });
					}
				}
				continue;
			}

			if (resource.kind === 'spine' || resource.kind === 'dragonBones') {
				if (pkg.id === target.packageId && Array.isArray(resource.metadata?.requireIds)) {
					const requireIds = resource.metadata.requireIds;
					for (const [index, requireId] of requireIds.entries()) {
						if (requireId !== target.resourceId) continue;
						sites.push({
							location: {
								path: `${resourcePath}.metadata.requireIds[${index}]`,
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
				continue;
			}

			if (resource.kind !== 'component') continue;

			const componentPath = `${resourcePath}.component`;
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
				pushExactUiSite(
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
			if (props.hitTest && props.hitTest.includes(',') && pkg.id === target.packageId) {
				const parts = props.hitTest.split(',');
				if (parts[0] === target.resourceId) {
					sites.push({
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

			for (const node of resource.component.displayList) {
				const nodePath = `${componentPath}.displayList.${node.id}`;
				const nodeOwner = { resourceId: resource.id, nodeId: node.id };

				if (
					(node.kind === 'image' || node.kind === 'movieClip' || node.kind === 'component') &&
					node.resource.resourceId
				) {
					const resolvedPackageId = node.resource.packageId || pkg.id;
					if (resolvedPackageId === target.packageId && node.resource.resourceId === target.resourceId) {
						sites.push({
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
					}
				} else if ('src' in node && typeof node.src === 'string' && node.src) {
					if (node.src.startsWith('ui://')) {
						pushExactUiSite(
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
					} else {
						const resolvedPackageId = ('packageId' in node && node.packageId) || pkg.id;
						if (resolvedPackageId === target.packageId && node.src === target.resourceId) {
							sites.push({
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
					}
				}

				if (node.kind === 'text' || node.kind === 'richText' || node.kind === 'textInput') {
					pushExactUiSite(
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
					pushEmbeddedUiSites(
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
					pushExactUiSite(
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
					for (const field of [
						'defaultItem',
						'vtScrollBarRes',
						'hzScrollBarRes',
						'headerRes',
						'footerRes',
					] as const) {
						pushExactUiSite(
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
							pushExactUiSite(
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
							pushEmbeddedUiSites(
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
							pushEmbeddedUiSites(
								`${nodePath}.listItems[${itemIndex}].propertyOverrides[${overrideIndex}].value`,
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

				if (node.kind === 'component') {
					for (const [overrideIndex, override] of (node.propertyOverrides ?? []).entries()) {
						pushEmbeddedUiSites(
							`${nodePath}.propertyOverrides[${overrideIndex}].value`,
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
					if (node.instanceProperties) {
						const instance = node.instanceProperties;
						if ('title' in instance) {
							pushEmbeddedUiSites(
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
							pushExactUiSite(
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
							pushEmbeddedUiSites(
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
							pushExactUiSite(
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
							pushExactUiSite(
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
									pushEmbeddedUiSites(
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
								pushExactUiSite(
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
				}

				if (node.tooltips) {
					pushEmbeddedUiSites(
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
					pushEmbeddedUiSites(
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
					pushEmbeddedUiSites(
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
					pushExactUiSite(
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
					pushExactUiSite(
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
						pushExactUiSite(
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
					pushExactUiSite(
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

				for (const [gearIndex, gear] of node.gears.entries()) {
					if (gear.kind === 'text') {
						if (gear.defaultValue) {
							const defaultValue = gear.defaultValue;
							pushEmbeddedUiSites(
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
							pushEmbeddedUiSites(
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
							pushEmbeddedUiSites(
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
							pushEmbeddedUiSites(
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

			for (const [transitionIndex, transition] of resource.component.transitions.entries()) {
				for (const [itemIndex, item] of transition.items.entries()) {
					for (const field of ['startValue', 'endValue'] as const) {
						const values = item[field];
						if (!Array.isArray(values)) continue;
						for (const [valueIndex, entry] of values.entries()) {
							if (typeof entry !== 'string') continue;
							pushEmbeddedUiSites(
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
	}

	sites.sort((left, right) => compareLocations(left.location, right.location));
	uninspectedBitmapFonts.sort(
		(left, right) =>
			left.packageId.localeCompare(right.packageId) || left.resourceId.localeCompare(right.resourceId),
	);
	return { sites, uninspectedBitmapFonts };
}

/** Collect every persisted inbound reference to `selector` in deterministic path order. */
export function collectInboundResourceReferences(
	project: UamProject,
	selector: UamResourceSelector,
): UamInboundResourceReferencesResult {
	const { sites, uninspectedBitmapFonts } = walkInboundReferenceSites(project, selector);
	return {
		target: { packageId: selector.packageId, resourceId: selector.resourceId },
		references: sites.map((site) => ({
			...site.location,
			target: { ...site.location.target },
			allowedKinds: [...site.location.allowedKinds],
		})),
		uninspectedBitmapFonts,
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
			references: sites.map((site) => ({
				...site.location,
				target: { ...site.location.target },
				allowedKinds: [...site.location.allowedKinds],
			})),
			missingPaths: [],
			uninspectedBitmapFonts,
		};
	}
	const siteByPath = new Map(sites.map((site) => [site.location.path, site.location]));
	const selected: UamResourceReferenceLocation[] = [];
	const missingPaths: string[] = [];
	for (const requestedPath of input.paths) {
		const matched = siteByPath.get(requestedPath);
		if (matched) {
			selected.push({
				...matched,
				target: { ...matched.target },
				allowedKinds: [...matched.allowedKinds],
			});
		} else {
			missingPaths.push(requestedPath);
		}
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
