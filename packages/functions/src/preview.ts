import {
	deriveMovieClipModel,
	extractUiUrls,
	materializeUamProject,
	parseFntSource,
	parseJta,
	probeRasterImage,
	type BinaryPackageEncodingContext,
	type Document,
	type FontResource,
	type Package,
	type ProjectType,
	type UamProject,
} from '@openfairygui/core';
import { BinaryWriter } from '@openfairygui/core/project-io';
import { assertSafeOutputFileName } from './path-utils.js';
import { resolvePublishFileName } from './publish/options.js';
import {
	extname,
	getFontDependencyImageIds,
	isComponentResource,
	isFontResource,
	isImageResource,
	isMiscResource,
	isMovieClipResource,
	isSkeletonResource,
	isSoundResource,
	isSwfResource,
	resolveImageFileName,
	resolvePublishedSkeletonDependencyMiscFileName,
} from './publish/package-context.js';
import {
	collectComponentReferences,
	resolveUiReference,
	type PackageResourceReferences,
} from './publish/resource-references.js';
import { assertPublishableTargetProfile } from './publish/target-profiles.js';
import type { RootProjectSettings } from './shared-types.js';

export interface CompileComponentPreviewSelector {
	packageId: string;
	componentResourceId: string;
}

export interface PreviewSourceBytesRequest {
	packageId: string;
	packageName: string;
	resourceId: string;
	branch: string;
	path: string;
	fileName: string;
	kind: string;
}

export interface CompileComponentPreviewOptions {
	/** Target component to compile along with its transitive dependency closure. */
	selector: CompileComponentPreviewSelector;
	/** Target runtime project type (defaults to the project's configured `projectType`). */
	targetProjectType?: ProjectType;
	/** Compress `.fui` data sections with zlib raw deflate (default: `false` for fast preview). */
	compressed?: boolean;
	/** Optional active branch name (empty string = main branch). */
	branch?: string;
	/** Include all branches in compiled `.fui` output instead of merging the active branch (default: `false`). */
	includeBranches?: boolean;
	/**
	 * Include referenced global `settings.common` UI resources (default scrollbars, font, tipsRes, buttonClickSound)
	 * in the dependency closure (default: `true`).
	 */
	includeGlobalCommonResources?: boolean;
	/**
	 * Ensure the target component is marked `exported: true` in the compiled preview `.fui` so runtimes can call
	 * `UIPackage.createObject(packageName, componentName)` even for non-exported sub-components (default: `true`).
	 */
	forceExportTarget?: boolean;
	/**
	 * Optional source-bytes resolver used when compiling directly from a `Document` or when a `UamProject`
	 * asset lacks embedded `sourceBytes`.
	 */
	readSourceBytes?: (
		request: PreviewSourceBytesRequest,
	) => Uint8Array | null | undefined | Promise<Uint8Array | null | undefined>;
	/**
	 * Optional host-supplied SVG rasterizer (returning PNG bytes) for previewing `.svg` images without Sharp.
	 */
	svgRasterizer?: (svgBytes: Uint8Array, size: { width: number; height: number }) => Uint8Array | Promise<Uint8Array>;
}

export interface CompiledPreviewPackage {
	packageId: string;
	packageName: string;
	publishName: string;
	fileName: string;
	fuiBytes: Uint8Array;
	/** Runtime sidecar buffers keyed by exact published filename (e.g. `Main_atlas_img001.png`, `Main_snd001.wav`). */
	resources: Map<string, Uint8Array>;
	includedResourceIds: string[];
	dependencyPackageIds: string[];
}

export interface PreviewNodeMappingEntry {
	packageId: string;
	componentResourceId: string;
	displayNodeId: string;
	displayNodeName: string;
	kind: string;
	childIndex: number;
}

export interface CompileComponentPreviewResult {
	target: {
		packageId: string;
		packageName: string;
		componentResourceId: string;
		componentName: string;
		uiUrl: string;
	};
	/** Dependency-first topologically sorted packages ready for sequential `UIPackage.addPackage()`. */
	packages: CompiledPreviewPackage[];
	/** Stable display-node ID/name/index map across all compiled components for interactive picking & inspection. */
	nodeMap: PreviewNodeMappingEntry[];
	warnings: string[];
	durationMs: number;
}

type PackageResource = ReturnType<Package['listResources']>[number];

function isUamProjectInput(source: UamProject | Document): source is UamProject {
	return (
		typeof source === 'object' &&
		source !== null &&
		'packages' in source &&
		Array.isArray((source as UamProject).packages)
	);
}

function resolveResourceFileName(resource: PackageResource): string {
	if (isImageResource(resource)) return resolveImageFileName(resource);
	if (isMovieClipResource(resource)) {
		return (
			resource.getFileName() ||
			(/\.jta$/i.test(resource.getName()) ? resource.getName() : `${resource.getName()}.jta`)
		);
	}
	if (isFontResource(resource)) {
		return (
			resource.getFileName() ||
			(/\.fnt$/i.test(resource.getName()) ? resource.getName() : `${resource.getName()}.fnt`)
		);
	}
	if (
		isSoundResource(resource) ||
		isMiscResource(resource) ||
		isSwfResource(resource) ||
		isSkeletonResource(resource)
	) {
		return resource.getFile();
	}
	return resource.getName();
}

function getResourceBranch(resource: PackageResource): string {
	return (resource as { getBranch?(): string }).getBranch?.() ?? '';
}

function buildBranchKey(resource: { propertyType: string; getPath(): string; getName(): string }): string {
	return `${resource.propertyType}|${resource.getPath() ?? ''}|${resource.getName() ?? ''}`;
}

function isSvgResource(fileName: string, bytes: Uint8Array): boolean {
	if (/\.svg$/i.test(fileName)) return true;
	const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 256)).trimStart();
	return head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'));
}

function resolvePublishedExternalFileName(resource: PackageResource, effectiveId: string, projectType: number): string {
	const profile = assertPublishableTargetProfile(projectType);
	if (isMiscResource(resource)) {
		const base = `${effectiveId}${extname(resource.getFile())}`;
		return profile.externalResources.appendTxtToAtlas && base.toLowerCase().endsWith('.atlas')
			? `${base}.txt`
			: base;
	}
	if (isSwfResource(resource)) {
		return `${effectiveId}${extname(resource.getFile()) || '.swf'}`;
	}
	if (isSkeletonResource(resource)) {
		const raw = resource.getFile();
		if (
			profile.externalResources.appendBytesToSpineSkel &&
			resource.propertyType === 'SpineResource' &&
			raw.toLowerCase().endsWith('.skel')
		) {
			return `${raw}.bytes`;
		}
		return raw;
	}
	return resolveResourceFileName(resource);
}

function sortPackagesTopologically(
	packageIds: readonly string[],
	depsByPackage: ReadonlyMap<string, ReadonlySet<string>>,
	orderByPackage: ReadonlyMap<string, number>,
): string[] {
	const included = new Set(packageIds);
	const orderedIds = [...packageIds].sort(
		(left, right) => (orderByPackage.get(left) ?? 0) - (orderByPackage.get(right) ?? 0),
	);
	const result: string[] = [];
	const state = new Map<string, 'visiting' | 'visited'>();

	const visit = (pkgId: string): void => {
		const current = state.get(pkgId);
		if (current === 'visited' || current === 'visiting') return;
		state.set(pkgId, 'visiting');
		const deps = [...(depsByPackage.get(pkgId) ?? [])]
			.filter((depId) => depId !== pkgId && included.has(depId))
			.sort((left, right) => (orderByPackage.get(left) ?? 0) - (orderByPackage.get(right) ?? 0));
		for (const depId of deps) {
			visit(depId);
		}
		state.set(pkgId, 'visited');
		result.push(pkgId);
	};

	for (const pkgId of orderedIds) {
		visit(pkgId);
	}
	return result;
}

/**
 * Compile a single component and its exact transitive dependency closure into pure in-memory `.fui`
 * package bytes and 1:1 un-repacked raw asset buffers (zero Sharp, zero disk I/O, browser-safe).
 */
export async function compileComponentPreview(
	source: UamProject | Document,
	options: CompileComponentPreviewOptions,
): Promise<CompileComponentPreviewResult> {
	const startedAt = Date.now();
	const embeddedBytes = new Map<string, Uint8Array>();
	let doc: Document;
	let ownsDocument = false;

	if (isUamProjectInput(source)) {
		for (const pkg of source.packages) {
			for (const res of pkg.resources) {
				if (res.kind !== 'component' && res.sourceBytes instanceof Uint8Array) {
					embeddedBytes.set(`${pkg.id}:${res.id}`, res.sourceBytes);
				}
			}
		}
		doc = materializeUamProject(source);
		ownsDocument = true;
	} else {
		doc = source;
	}

	const root = doc.getRoot();
	const allPackages = root.listPackages();
	const pkgById = new Map<string, Package>();
	const pkgIndexById = new Map<string, number>();
	for (const [index, pkg] of allPackages.entries()) {
		pkgById.set(pkg.getId(), pkg);
		pkgIndexById.set(pkg.getId(), index);
	}

	const targetPkg = pkgById.get(options.selector.packageId);
	if (!targetPkg) {
		throw new Error(`preview: Package "${options.selector.packageId}" was not found.`);
	}
	const targetResource = targetPkg.getResourceById(options.selector.componentResourceId);
	if (!targetResource || !isComponentResource(targetResource)) {
		throw new Error(
			`preview: Component "${options.selector.componentResourceId}" was not found in package "${options.selector.packageId}".`,
		);
	}

	const projectType = options.targetProjectType ?? root.getProjectType();
	const profile = assertPublishableTargetProfile(projectType);
	const compressed = options.compressed ?? false;
	if (compressed && profile.binary.compression === 'forbidden') {
		throw new Error('preview: Target project type does not support compressed .fui descriptors.');
	}
	const includeBranches = options.includeBranches ?? false;
	const activeBranch = includeBranches ? '' : (options.branch ?? '');
	const includeGlobalCommon = options.includeGlobalCommonResources ?? true;
	const forceExportTarget = options.forceExportTarget ?? true;
	const warnings: string[] = [];

	const readBytesFor = async (pkg: Package, resource: PackageResource): Promise<Uint8Array | null> => {
		const embedded = embeddedBytes.get(`${pkg.getId()}:${resource.getId()}`);
		if (embedded) return embedded;
		if (options.readSourceBytes) {
			const loaded = await options.readSourceBytes({
				packageId: pkg.getId(),
				packageName: pkg.getName(),
				resourceId: resource.getId(),
				branch: getResourceBranch(resource),
				path: resource.getPath() || '/',
				fileName: resolveResourceFileName(resource),
				kind: resource.propertyType,
			});
			if (loaded instanceof Uint8Array) return loaded;
		}
		return null;
	};

	// Precompute branch lookup tables per package for active-branch override resolution.
	const branchTables = new Map<
		string,
		{
			byId: Map<string, PackageResource>;
			mainByKey: Map<string, PackageResource>;
			activeBranchByKey: Map<string, PackageResource>;
			variantsByKey: Map<string, PackageResource[]>;
		}
	>();
	for (const pkg of allPackages) {
		const byId = new Map<string, PackageResource>();
		const mainByKey = new Map<string, PackageResource>();
		const activeBranchByKey = new Map<string, PackageResource>();
		const variantsByKey = new Map<string, PackageResource[]>();
		for (const res of pkg.listResources()) {
			byId.set(res.getId(), res);
			const branch = getResourceBranch(res);
			const key = buildBranchKey(res);
			if (!branch) {
				mainByKey.set(key, res);
			} else {
				const list = variantsByKey.get(key) ?? [];
				list.push(res);
				variantsByKey.set(key, list);
				if (branch === activeBranch) activeBranchByKey.set(key, res);
			}
		}
		branchTables.set(pkg.getId(), { byId, mainByKey, activeBranchByKey, variantsByKey });
	}

	const includedByPackage = new Map<string, Set<string>>();
	const effectiveIdsByPackage = new Map<string, Map<string, string>>();
	const skeletonImageDepIdsByPackage = new Map<string, Set<string>>();
	const skeletonMiscDepIdsByPackage = new Map<string, Set<string>>();
	const packageDeps = new Map<string, Set<string>>();
	const visitedKeys = new Set<string>();
	const queue: Array<{ packageId: string; resourceId: string; asSkeletonSidecar?: boolean }> = [];

	const ensureSet = (map: Map<string, Set<string>>, key: string): Set<string> => {
		let set = map.get(key);
		if (!set) {
			set = new Set<string>();
			map.set(key, set);
		}
		return set;
	};

	const ensureEffectiveMap = (pkgId: string): Map<string, string> => {
		let map = effectiveIdsByPackage.get(pkgId);
		if (!map) {
			map = new Map<string, string>();
			effectiveIdsByPackage.set(pkgId, map);
		}
		return map;
	};

	const enqueue = (packageId: string, resourceId: string, asSkeletonSidecar = false): void => {
		if (!packageId || !resourceId) return;
		const table = branchTables.get(packageId);
		if (!table) return;
		const rawResource = table.byId.get(resourceId);
		if (!rawResource) return;

		let resolvedResource = rawResource;
		let effectiveId = rawResource.getId();
		if (!includeBranches) {
			const branch = getResourceBranch(rawResource);
			const key = buildBranchKey(rawResource);
			if (!branch && activeBranch) {
				const override = table.activeBranchByKey.get(key);
				if (override) {
					resolvedResource = override;
					effectiveId = rawResource.getId();
				}
			} else if (branch) {
				if (branch !== activeBranch) return;
				const main = table.mainByKey.get(key);
				effectiveId = main?.getId() ?? rawResource.getId();
			}
		}

		const resolvedId = resolvedResource.getId();
		if (asSkeletonSidecar) {
			if (isImageResource(resolvedResource)) {
				ensureSet(skeletonImageDepIdsByPackage, packageId).add(resolvedId);
			} else if (isMiscResource(resolvedResource)) {
				ensureSet(skeletonMiscDepIdsByPackage, packageId).add(resolvedId);
			}
		}

		const visitKey = `${packageId}:${resolvedId}`;
		if (visitedKeys.has(visitKey)) return;
		visitedKeys.add(visitKey);

		if (!asSkeletonSidecar) {
			ensureSet(includedByPackage, packageId).add(resolvedId);
			ensureEffectiveMap(packageId).set(resolvedId, effectiveId);
		}
		queue.push({ packageId, resourceId: resolvedId, asSkeletonSidecar });

		if (includeBranches && !getResourceBranch(resolvedResource)) {
			for (const variant of table.variantsByKey.get(buildBranchKey(resolvedResource)) ?? []) {
				enqueue(packageId, variant.getId(), asSkeletonSidecar);
			}
		}
	};

	const enqueueUiUrl = (value: string | null | undefined, fromPackageId?: string): void => {
		const resolved = resolveUiReference(value, doc);
		if (!resolved) return;
		if (fromPackageId && resolved.packageId !== fromPackageId) {
			ensureSet(packageDeps, fromPackageId).add(resolved.packageId);
		}
		enqueue(resolved.packageId, resolved.resourceId);
	};

	// Seed target component
	enqueue(targetPkg.getId(), targetResource.getId());

	// Optionally seed global common settings resources (scrollbars, font, tipsRes, buttonClickSound)
	if (includeGlobalCommon) {
		const settings = (root.getSettings?.() ?? {}) as RootProjectSettings & {
			common?: {
				font?: string;
				fontScheme?: string[];
				buttonClickSound?: string;
				tipsRes?: string;
				scrollBars?: { horizontal?: string; vertical?: string };
			};
		};
		const common = settings.common;
		if (common) {
			enqueueUiUrl(common.font, targetPkg.getId());
			enqueueUiUrl(common.buttonClickSound, targetPkg.getId());
			enqueueUiUrl(common.tipsRes, targetPkg.getId());
			enqueueUiUrl(common.scrollBars?.horizontal, targetPkg.getId());
			enqueueUiUrl(common.scrollBars?.vertical, targetPkg.getId());
			if (Array.isArray(common.fontScheme)) {
				for (const entry of common.fontScheme) {
					if (typeof entry !== 'string') continue;
					for (const url of extractUiUrls(entry)) enqueueUiUrl(url, targetPkg.getId());
				}
			}
		}
	}

	// Track mutations to restore if caller supplied a Document directly.
	const fontGlyphSnapshots = new Map<FontResource, ReturnType<FontResource['listGlyphs']>>();

	// BFS transitive dependency closure
	while (queue.length > 0) {
		const item = queue.shift()!;
		const pkg = pkgById.get(item.packageId);
		const res = branchTables.get(item.packageId)?.byId.get(item.resourceId);
		if (!pkg || !res) continue;

		if (isComponentResource(res)) {
			const refs: PackageResourceReferences = {
				localResourceIds: new Set<string>(),
				packageIds: new Set<string>(),
				resourceKeys: new Set<string>(),
			};
			collectComponentReferences(refs, pkg.getId(), res, doc, {
				includeClearedOnPublish: false,
				includeExternalFonts: false,
				includeDesignTime: false,
			});
			for (const depPkgId of refs.packageIds) {
				if (pkgById.has(depPkgId) && depPkgId !== pkg.getId()) {
					ensureSet(packageDeps, pkg.getId()).add(depPkgId);
				}
			}
			for (const refKey of refs.resourceKeys) {
				const sep = refKey.indexOf(':');
				if (sep <= 0) continue;
				const refPkgId = refKey.slice(0, sep);
				const refResId = refKey.slice(sep + 1);
				if (refPkgId !== pkg.getId() && pkgById.has(refPkgId)) {
					ensureSet(packageDeps, pkg.getId()).add(refPkgId);
				}
				enqueue(refPkgId, refResId);
			}
			continue;
		}

		if (isFontResource(res) && !res.isExternalFont()) {
			const fntBytes = await readBytesFor(pkg, res);
			if (fntBytes) {
				try {
					const parsed = parseFntSource(fntBytes);
					if (!ownsDocument && !fontGlyphSnapshots.has(res)) {
						fontGlyphSnapshots.set(res, [...res.listGlyphs()]);
					}
					for (const glyph of res.listGlyphs()) {
						res.removeGlyph(glyph);
						if (ownsDocument) glyph.dispose();
					}
					res.setTtf(parsed.hasFace)
						.setTint(parsed.colored)
						.setAutoScale(parsed.resizable)
						.setHasChannel(parsed.hasChannel)
						.setFontSize(parsed.fontSize)
						.setXAdvance(parsed.xadvance)
						.setLineHeight(parsed.lineHeight);
					for (const g of parsed.glyphs) {
						const glyph = doc.createFontGlyph(`${res.getId()}_${g.charId}`);
						glyph
							.setCharId(g.charId)
							.setChar(g.charId > 0 ? String.fromCodePoint(g.charId) : '')
							.setImg(g.img ?? '')
							.setX(g.x)
							.setY(g.y)
							.setXOffset(g.xoffset)
							.setYOffset(g.yoffset)
							.setWidth(g.width)
							.setHeight(g.height)
							.setAdvance(g.xadvance)
							.setLineHeight(parsed.lineHeight)
							.setChannel(g.channel);
						res.addGlyph(glyph);
					}
				} catch (error) {
					warnings.push(
						`Font "${res.getId()}" in package "${pkg.getName()}" could not parse .fnt source: ${error instanceof Error ? error.message : String(error)}`,
					);
				}
			}
			for (const imgId of getFontDependencyImageIds(res)) {
				enqueue(pkg.getId(), imgId);
			}
			continue;
		}

		if (isSkeletonResource(res)) {
			for (const reqId of res.getRequireIds()) {
				enqueue(pkg.getId(), reqId, true);
			}
		}
	}

	const touchedPackageIds = [
		...new Set([
			...includedByPackage.keys(),
			...skeletonImageDepIdsByPackage.keys(),
			...skeletonMiscDepIdsByPackage.keys(),
		]),
	];
	const sortedPackageIds = sortPackagesTopologically(touchedPackageIds, packageDeps, pkgIndexById);

	const compiledPackages: CompiledPreviewPackage[] = [];
	const nodeMap: PreviewNodeMappingEntry[] = [];
	const writer = new BinaryWriter();

	// Save & restore caller Document state when compiling a caller-owned Document directly.
	const savedState: Array<() => void> = [];
	try {
		if (forceExportTarget && !targetResource.getExported()) {
			const prevExported = targetResource.getExported();
			targetResource.setExported(true);
			if (!ownsDocument) {
				savedState.push(() => {
					targetResource.setExported(prevExported);
				});
			}
		}

		for (const pkgId of sortedPackageIds) {
			const pkg = pkgById.get(pkgId)!;
			const publishedIds = includedByPackage.get(pkgId) ?? new Set<string>();
			const effectiveIds = effectiveIdsByPackage.get(pkgId) ?? new Map<string, string>();
			const skeletonImageDeps = skeletonImageDepIdsByPackage.get(pkgId) ?? new Set<string>();
			const skeletonMiscDeps = skeletonMiscDepIdsByPackage.get(pkgId) ?? new Set<string>();
			const deps = [...(packageDeps.get(pkgId) ?? [])].filter(
				(depId) => depId !== pkgId && sortedPackageIds.includes(depId),
			);
			const publishName = assertSafeOutputFileName(pkg.getPublishName() || pkg.getName(), 'package publish name');
			const fileName = resolvePublishFileName(publishName, profile.binary.defaultExtension, projectType);
			const resourcesMap = new Map<string, Uint8Array>();

			// Save existing atlases & dependencies if caller owns Document
			const prevAtlases = [...pkg.listAtlases()];
			const prevDeps = [...pkg.listDependencies()];
			const tempAtlases: ReturnType<Document['createAtlas']>[] = [];
			const tempSprites: ReturnType<Document['createSprite']>[] = [];

			for (const existingAtlas of prevAtlases) pkg.removeAtlas(existingAtlas);
			for (const existingDep of prevDeps) pkg.removeDependency(existingDep);
			for (const depId of deps) {
				const depPkg = pkgById.get(depId);
				if (depPkg) pkg.addDependency(depPkg);
			}

			if (!ownsDocument) {
				savedState.push(() => {
					for (const a of [...pkg.listAtlases()]) pkg.removeAtlas(a);
					for (const a of prevAtlases) pkg.addAtlas(a);
					for (const d of [...pkg.listDependencies()]) pkg.removeDependency(d);
					for (const d of prevDeps) pkg.addDependency(d);
					for (const s of tempSprites) s.dispose();
					for (const a of tempAtlases) a.dispose();
				});
			}

			let nextAtlasIndex = 0;
			const imageAtlasById = new Map<
				string,
				{ atlas: ReturnType<Document['createAtlas']>; width: number; height: number }
			>();
			const publishedFiles = new Map<string, string>();
			const pkgResources = pkg.listResources();

			// 1. Standalone 1:1 image atlases (zero Sharp!)
			for (const res of pkgResources) {
				const resId = res.getId();
				if (!publishedIds.has(resId) || !isImageResource(res)) continue;
				const pubId = effectiveIds.get(resId) ?? resId;
				const rawBytes = await readBytesFor(pkg, res);
				if (!rawBytes) {
					warnings.push(`Image "${resId}" in package "${pkg.getName()}" has no hydrated source bytes.`);
					continue;
				}

				const rawFileName = resolveImageFileName(res);
				let outBytes = rawBytes;
				let ext = '.png';
				let width = res.getWidth();
				let height = res.getHeight();

				if (isSvgResource(rawFileName, rawBytes)) {
					if (!options.svgRasterizer) {
						warnings.push(
							`SVG image "${resId}" in package "${pkg.getName()}" skipped in zero-Sharp preview mode (provide options.svgRasterizer to rasterize SVG).`,
						);
						continue;
					}
					const rasterWidth = Math.max(1, Math.round(width || 64));
					const rasterHeight = Math.max(1, Math.round(height || 64));
					outBytes = await options.svgRasterizer(rawBytes, { width: rasterWidth, height: rasterHeight });
					const probed = probeRasterImage(outBytes);
					if (probed) {
						width = probed.width;
						height = probed.height;
						ext = probed.format === 'jpeg' ? '.jpg' : '.png';
					} else {
						width = rasterWidth;
						height = rasterHeight;
					}
				} else {
					const probed = probeRasterImage(rawBytes);
					if (!probed) {
						warnings.push(
							`Image "${resId}" in package "${pkg.getName()}" is not a recognized PNG or JPEG raster image.`,
						);
						continue;
					}
					width = probed.width;
					height = probed.height;
					ext = probed.format === 'jpeg' ? '.jpg' : '.png';
				}

				const atlasId = `atlas_${pubId}`;
				const runtimeAtlasFile = `${publishName}_${atlasId}${ext}`;
				const atlasNode = doc
					.createAtlas(atlasId)
					.setIndex(nextAtlasIndex++)
					.setFile(runtimeAtlasFile)
					.setWidth(width)
					.setHeight(height);
				const spriteNode = doc
					.createSprite(pubId)
					.setItemId(pubId)
					.setRectX(0)
					.setRectY(0)
					.setRectWidth(width)
					.setRectHeight(height)
					.setRotated(false)
					.setOffsetX(0)
					.setOffsetY(0)
					.setOriginalWidth(width)
					.setOriginalHeight(height);
				atlasNode.addSprite(spriteNode);
				pkg.addAtlas(atlasNode);
				tempAtlases.push(atlasNode);
				tempSprites.push(spriteNode);
				resourcesMap.set(runtimeAtlasFile, outBytes);
				imageAtlasById.set(resId, { atlas: atlasNode, width, height });
			}

			// 2. BitmapFont atlas-sheet sprite binding (runtime looks up _sprites[fontItem.id] when ttf === true)
			for (const res of pkgResources) {
				const resId = res.getId();
				if (!publishedIds.has(resId) || !isFontResource(res) || res.isExternalFont()) continue;
				const textureId = res.getTextureId();
				if (!textureId) continue;
				const pubFontId = effectiveIds.get(resId) ?? resId;
				const sharedAtlas = imageAtlasById.get(textureId);
				if (!sharedAtlas) continue;
				const fontSprite = doc
					.createSprite(pubFontId)
					.setItemId(pubFontId)
					.setRectX(0)
					.setRectY(0)
					.setRectWidth(sharedAtlas.width)
					.setRectHeight(sharedAtlas.height)
					.setRotated(false)
					.setOffsetX(0)
					.setOffsetY(0)
					.setOriginalWidth(sharedAtlas.width)
					.setOriginalHeight(sharedAtlas.height);
				sharedAtlas.atlas.addSprite(fontSprite);
				tempSprites.push(fontSprite);
			}

			// 3. MovieClip (.jta) 1:1 frame texture atlases (zero Sharp!)
			for (const res of pkgResources) {
				const resId = res.getId();
				if (!publishedIds.has(resId) || !isMovieClipResource(res)) continue;
				const mcPubId = effectiveIds.get(resId) ?? resId;
				const jtaBytes = await readBytesFor(pkg, res);
				if (!jtaBytes) {
					warnings.push(`MovieClip "${resId}" in package "${pkg.getName()}" has no hydrated .jta bytes.`);
					continue;
				}
				try {
					const jta = parseJta(jtaBytes);
					const derived = deriveMovieClipModel(jta);
					const prevFrames = [...res.listFrames()];
					const prevInterval = res.getInterval();
					const prevSwing = res.getSwing();
					const prevRepeatDelay = res.getRepeatDelay();

					for (const frame of prevFrames) {
						res.removeFrame(frame);
						if (ownsDocument) frame.dispose();
					}
					res.setInterval(derived.interval).setSwing(derived.swing).setRepeatDelay(derived.repeatDelay);

					const spriteIdByTextureIndex = new Map<number, string>();
					const tempFrames: ReturnType<Document['createMovieFrame']>[] = [];
					for (const [frameIndex, frame] of derived.frames.entries()) {
						let spriteId = '';
						if (frame.textureIndex >= 0 && frame.textureIndex < jta.textures.length) {
							const existing = spriteIdByTextureIndex.get(frame.textureIndex);
							if (existing) {
								spriteId = existing;
							} else {
								const texBytes = jta.textures[frame.textureIndex]!.raw;
								const probed = probeRasterImage(texBytes);
								if (probed && probed.width > 0 && probed.height > 0) {
									spriteId = `${mcPubId}_${frameIndex}`;
									spriteIdByTextureIndex.set(frame.textureIndex, spriteId);
									const ext = probed.format === 'jpeg' ? '.jpg' : '.png';
									const atlasId = `atlas_${spriteId}`;
									const runtimeAtlasFile = `${publishName}_${atlasId}${ext}`;
									const atlasNode = doc
										.createAtlas(atlasId)
										.setIndex(nextAtlasIndex++)
										.setFile(runtimeAtlasFile)
										.setWidth(probed.width)
										.setHeight(probed.height);
									const spriteNode = doc
										.createSprite(spriteId)
										.setItemId(spriteId)
										.setRectX(0)
										.setRectY(0)
										.setRectWidth(probed.width)
										.setRectHeight(probed.height)
										.setRotated(false)
										.setOffsetX(0)
										.setOffsetY(0)
										.setOriginalWidth(probed.width)
										.setOriginalHeight(probed.height);
									atlasNode.addSprite(spriteNode);
									pkg.addAtlas(atlasNode);
									tempAtlases.push(atlasNode);
									tempSprites.push(spriteNode);
									resourcesMap.set(runtimeAtlasFile, texBytes);
								}
							}
						}
						const frameNode = doc
							.createMovieFrame(`${mcPubId}_f${frameIndex}`)
							.setRectX(frame.rectX)
							.setRectY(frame.rectY)
							.setRectWidth(frame.rectWidth)
							.setRectHeight(frame.rectHeight)
							.setAddDelay(frame.addDelay)
							.setSpriteId(spriteId);
						res.addFrame(frameNode);
						tempFrames.push(frameNode);
					}

					if (!ownsDocument) {
						savedState.push(() => {
							for (const f of [...res.listFrames()]) res.removeFrame(f);
							for (const f of tempFrames) f.dispose();
							for (const f of prevFrames) res.addFrame(f);
							res.setInterval(prevInterval).setSwing(prevSwing).setRepeatDelay(prevRepeatDelay);
						});
					}
				} catch (error) {
					warnings.push(
						`MovieClip "${resId}" in package "${pkg.getName()}" failed to parse .jta: ${error instanceof Error ? error.message : String(error)}`,
					);
				}
			}

			// 4. Sounds, Misc, SWF, Spine/DragonBones and skeleton sidecar files
			for (const res of pkgResources) {
				const resId = res.getId();
				const effectiveId = effectiveIds.get(resId) ?? resId;
				const isPub = publishedIds.has(resId);
				if (isPub && isSoundResource(res)) {
					const bytes = await readBytesFor(pkg, res);
					if (bytes) {
						const targetName = assertSafeOutputFileName(
							`${publishName}_${effectiveId}${extname(res.getFile() || '')}`,
							'preview sound filename',
						);
						resourcesMap.set(targetName, bytes);
					} else {
						warnings.push(`Sound "${resId}" in package "${pkg.getName()}" has no hydrated source bytes.`);
					}
				}
				if (isPub && (isMiscResource(res) || isSwfResource(res) || isSkeletonResource(res))) {
					const pubFile = resolvePublishedExternalFileName(res, effectiveId, projectType);
					publishedFiles.set(resId, pubFile);
					const bytes = await readBytesFor(pkg, res);
					if (bytes) {
						const targetName =
							isMiscResource(res) || isSwfResource(res) ? `${publishName}_${pubFile}` : pubFile;
						resourcesMap.set(assertSafeOutputFileName(targetName, 'preview external filename'), bytes);
					} else {
						warnings.push(
							`External resource "${resId}" in package "${pkg.getName()}" has no hydrated source bytes.`,
						);
					}
				}
				if (skeletonImageDeps.has(resId) && isImageResource(res)) {
					const bytes = await readBytesFor(pkg, res);
					if (bytes) {
						resourcesMap.set(
							assertSafeOutputFileName(resolveImageFileName(res), 'skeleton image filename'),
							bytes,
						);
					}
				}
				if (skeletonMiscDeps.has(resId) && isMiscResource(res)) {
					const bytes = await readBytesFor(pkg, res);
					if (bytes) {
						const targetName = resolvePublishedSkeletonDependencyMiscFileName(res, projectType);
						resourcesMap.set(assertSafeOutputFileName(targetName, 'skeleton misc filename'), bytes);
					}
				}
			}

			// 5. Collect stable display-node mapping for all included components
			for (const res of pkgResources) {
				const resId = res.getId();
				if (!publishedIds.has(resId) || !isComponentResource(res)) continue;
				for (const [childIndex, child] of res.listChildren().entries()) {
					nodeMap.push({
						packageId: pkgId,
						componentResourceId: effectiveIds.get(resId) ?? resId,
						displayNodeId: child.getId(),
						displayNodeName: child.getName(),
						kind: child.propertyType,
						childIndex,
					});
				}
			}

			// 6. Encode single package `.fui` directly into memory via BinaryWriter.encode()
			const packageContext: BinaryPackageEncodingContext = {
				publishedResourceIds: publishedIds,
				effectiveResourceIds: effectiveIds,
				publishedFiles,
				includeBranches,
			};
			const fuiBytes = writer.encode(doc, {
				compressed,
				packageIndex: pkgIndexById.get(pkgId)!,
				packageContext,
				projectType,
			});

			compiledPackages.push({
				packageId: pkgId,
				packageName: pkg.getName(),
				publishName,
				fileName,
				fuiBytes,
				resources: resourcesMap,
				includedResourceIds: [...publishedIds].sort(),
				dependencyPackageIds: deps,
			});
		}
	} finally {
		for (let i = savedState.length - 1; i >= 0; i -= 1) {
			savedState[i]!();
		}
		if (!ownsDocument) {
			for (const [fontRes, prevGlyphs] of fontGlyphSnapshots.entries()) {
				for (const g of [...fontRes.listGlyphs()]) {
					fontRes.removeGlyph(g);
					g.dispose();
				}
				for (const g of prevGlyphs) fontRes.addGlyph(g);
			}
		}
	}

	return {
		target: {
			packageId: targetPkg.getId(),
			packageName: targetPkg.getName(),
			componentResourceId: targetResource.getId(),
			componentName: targetResource.getName(),
			uiUrl: `ui://${targetPkg.getId()}${targetResource.getId()}`,
		},
		packages: compiledPackages,
		nodeMap,
		warnings,
		durationMs: Math.max(0, Date.now() - startedAt),
	};
}
