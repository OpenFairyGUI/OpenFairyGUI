import {
	type Component,
	type Document,
	type Gear,
	GearType,
	type Package,
	type MovieClipResource,
	type ProjectType,
	type Transform,
	TransitionActionType,
} from '@openfairygui/core';
import type { AtlasRasterBackend } from './publish/contracts.js';
import { mapPublishWithConcurrency, throwIfPublishAborted, type PublishProgressEvent } from './publish/concurrency.js';
import {
	isComponentResource,
	isFontResource,
	isImageResource,
	isMovieClipResource,
	isSkeletonResource,
	getFontDependencyImageIds,
} from './publish/package-context.js';
import { collectPackageResourceReferences } from './publish/resource-references.js';
import type { HasOptionalSrc, HasOptionalUrl } from './shared-types.js';
import { createTransform } from './utils.js';
import {
	collectFontTexture,
	collectMovieClipFrames,
	createRetainedHandleBudget,
	prepareImageInput,
	type InputItem,
	type PackageResource,
} from './atlas/inputs.js';
import { emitAtlasInputs, sortResourcesByOrder } from './atlas/packing.js';
import type { PreparedJtaData } from './atlas/jta.js';

export interface AtlasOptions {
	/** Explicit resource selection and effective IDs for this transform. @internal */
	publishResources?: ReadonlyMap<PackageResource, string>;
	/**
	 * Limit atlas generation to specific package names.
	 * When omitted, all packages are processed.
	 */
	packages?: string[];

	/**
	 * Raster backend, injected by the host adapter.
	 * Required for actual image compositing and trimImage.
	 *
	 * ```ts
	 * import sharp from 'sharp';
	 * await doc.transform(atlas({ encoder: sharp }));
	 * ```
	 */
	encoder?: AtlasRasterBackend;

	/** Maximum atlas texture size (width and height). Default: 2048. */
	maxSize?: number;

	/** Whether to use the fast editor-compatible packing heuristics. Default: true. */
	fast?: boolean;

	/** Allow rotating sprites 90° for better packing. Default: true. */
	allowRotation?: boolean;

	/** Pixel padding between sprites. Default: 1. */
	padding?: number;

	/** Constrain atlas dimensions to powers of two. Default: false. */
	powerOfTwo?: boolean;
	/** Highest fixed atlas page index accepted from resource textureSetMode. Default: 10. */
	maxAtlasIndex?: number;
	multipleOfFour?: boolean;

	/** Force square atlas (width === height). Default: false. */
	square?: boolean;

	/** Allow spilling into multiple atlas pages. Default: true. */
	multiPage?: boolean;

	/**
	 * Trim transparent pixels from image edges before packing.
	 * Requires a raster backend. Stores offset/originalSize in Sprite nodes.
	 * Default: false.
	 */
	trimImage?: boolean;

	/**
	 * Base path for reading source images and package assets from disk.
	 */
	basePath?: string;

	/**
	 * Output directory for generated atlas PNGs.
	 * Required when encoder is provided.
	 */
	outputPath?: string;

	/**
	 * Require a complete raster artifact when there are packable inputs.
	 * This is used by publish() so a runtime package cannot contain atlas
	 * references without the matching PNG output.
	 * @internal
	 */
	strictOutput?: boolean;

	/**
	 * Optional mkdir function to ensure output directory exists.
	 * If not provided, the outputPath directory must already exist.
	 */
	mkdir?: (path: string) => Promise<void>;

	/** Host notification after an atlas file is successfully written. @internal */
	onFileWritten?: (path: string) => void;

	/**
	 * Optional raw file reader for reading .jta MovieClip files.
	 * Required for MovieClip frame atlas packing.
	 */
	readFileRaw?: (path: string) => Promise<Uint8Array>;

	/**
	 * MovieClip parse/decode results prepared by publish() before output begins.
	 * @internal
	 */
	preparedMovieClips?: ReadonlyMap<MovieClipResource, PreparedJtaData>;

	/**
	 * Keep original input order when MaxRects tie-break scores are equal.
	 * This is an internal publish detail used to mirror editor/CLI behavior.
	 */
	preserveInputOrderOnTie?: boolean;

	/**
	 * Internal publish detail used by Unity binary output:
	 * allow single untrimmed PNG image packages to bypass the packer and
	 * write atlas0 directly, matching the reference CLI behavior.
	 */
	directSingleImageOutput?: boolean;

	/**
	 * Internal publish detail used by the direct-image-output path.
	 * When extractAlpha is enabled, the direct output shortcut must be disabled.
	 */
	extractAlpha?: boolean;

	/**
	 * When branchProcessing keeps branch resources, publish branch images into
	 * separate atlas pages/files per branch instead of mixing them with main.
	 */
	separatedAtlasForBranch?: boolean;

	/** Optional target project type override for this transform (defaults to Document root projectType). */
	projectType?: ProjectType;

	/** Optional bounded concurrency (1..8) for sprite decoding/trimming. Defaults to 1. */
	concurrency?: number;

	/** Optional abort signal checked across sprite decode and atlas page boundaries. */
	signal?: AbortSignal;

	/** Optional progress callback for decode, pack, and encode phases. */
	onProgress?: (event: PublishProgressEvent) => void;

	/** Optional per-package retained decoded RGBA handle byte budget (defaults to 64 MiB). @internal */
	retainedHandleBudgetBytes?: number;
}

const ATLAS_DEFAULTS: Required<
	Omit<
		AtlasOptions,
		| 'publishResources'
		| 'packages'
		| 'encoder'
		| 'basePath'
		| 'outputPath'
		| 'mkdir'
		| 'readFileRaw'
		| 'preparedMovieClips'
		| 'onFileWritten'
		| 'projectType'
		| 'concurrency'
		| 'signal'
		| 'onProgress'
		| 'retainedHandleBudgetBytes'
	>
> = {
	maxSize: 2048,
	fast: true,
	allowRotation: true,
	padding: 1,
	powerOfTwo: false,
	maxAtlasIndex: 10,
	multipleOfFour: false,
	square: false,
	multiPage: true,
	trimImage: false,
	preserveInputOrderOnTie: false,
	directSingleImageOutput: false,
	extractAlpha: false,
	separatedAtlasForBranch: false,
	strictOutput: false,
};

interface AtlasReferenceItem {
	icon?: string | null;
	selectedIcon?: string | null;
	url?: string | null;
	propertyOverrides?: Array<{ value: string }>;
}

interface TransitionItemWithAtlasRefs {
	getActionType?(): number;
	getStartValue?(): unknown;
	getEndValue?(): unknown;
}

interface TransitionWithAtlasRefs {
	listItems?(): TransitionItemWithAtlasRefs[];
}

interface ChildWithReferenceUrls extends HasOptionalSrc, HasOptionalUrl {
	getClearOnPublish?(): boolean;
	getDefaultItem?(): string;
	getIcon?(): string;
	getSelectedIcon?(): string;
	getDropdown?(): string;
	getSound?(): string;
	getText?(): string;
	getAutoClearText?(): boolean;
	getFont?(): string;
	getInstanceIcon?(): string;
	getInstanceSelectedIcon?(): string;
	getVtScrollBarRes?(): string;
	getHzScrollBarRes?(): string;
	getHeaderRes?(): string;
	getFooterRes?(): string;
	getInstanceComboItems?(): Array<{ icon: string | null }>;
	getInstanceAutoClearItems?(): boolean;
	getListItems?(): AtlasReferenceItem[];
	getAutoClearItems?(): boolean;
	getPropertyOverrides?(): Array<{ value: string }>;
	listGears?(): Gear[];
}

function getSelectedSkeletonDependencyImageIds(
	resources: PackageResource[],
	selectedResources?: ReadonlyMap<PackageResource, string>,
): Set<string> {
	const imageIds = new Set<string>();
	const resourcesById = new Map<string, PackageResource>();
	for (const resource of resources) {
		resourcesById.set(resource.getId(), resource);
		const effectiveId = selectedResources?.get(resource);
		if (effectiveId && !resourcesById.has(effectiveId)) {
			resourcesById.set(effectiveId, resource);
		}
	}
	for (const resource of resources) {
		if (!isSkeletonResource(resource)) continue;
		for (const requiredId of resource.getRequireIds()) {
			if (!requiredId) continue;
			const required = resourcesById.get(requiredId);
			if (required && isImageResource(required)) imageIds.add(required.getId());
		}
	}
	return imageIds;
}

async function resolveEditorCompatibleResourceOrder(
	pkg: Package,
	allResources: PackageResource[],
): Promise<PackageResource[]> {
	const pkgId = pkg.getId();
	const resourceMap = new Map(allResources.map((resource) => [resource.getId(), resource]));
	const ordered: PackageResource[] = [];
	const added = new Set<string>();
	const componentStack: Component[] = [];

	async function addResource(resource: PackageResource | undefined): Promise<void> {
		if (!resource) return;
		const resourceId = resource.getId();
		if (!resourceId || added.has(resourceId)) return;
		added.add(resourceId);
		ordered.push(resource);
		if (isFontResource(resource)) {
			for (const imageId of getFontDependencyImageIds(resource)) await addResource(resourceMap.get(imageId));
		}
		if (isComponentResource(resource)) {
			componentStack.push(resource);
		}
	}

	async function addResourceByLocalUiUrl(value: string | null | undefined): Promise<void> {
		if (!value || typeof value !== 'string' || !value.startsWith('ui://')) return;
		const normalized = value.slice(5).split(',')[0] ?? '';
		if (!normalized) return;
		let resourceId = '';
		const slashIndex = normalized.indexOf('/');
		if (slashIndex >= 0) {
			const packageToken = normalized.slice(0, slashIndex);
			if (packageToken !== pkgId) return;
			resourceId = normalized.slice(slashIndex + 1);
		} else if (normalized.length > 8) {
			const packageToken = normalized.slice(0, 8);
			if (packageToken !== pkgId) return;
			resourceId = normalized.slice(8);
		}
		if (!resourceId) return;
		await addResource(resourceMap.get(resourceId));
	}

	async function addGearIconResources(gear: Gear): Promise<void> {
		if (gear.getGearType() !== GearType.Icon) return;
		for (const value of Object.values(gear.getPageValues())) {
			await addResourceByLocalUiUrl(value);
		}
		const defaultValue = gear.getDefaultValue?.();
		if (typeof defaultValue === 'string') {
			await addResourceByLocalUiUrl(defaultValue);
		}
	}

	for (const resource of allResources) {
		if (resource.getExported()) await addResource(resource);
	}

	while (componentStack.length > 0) {
		const component = componentStack.pop();
		if (!component) continue;
		for (const child of component.listChildren()) {
			const refChild = child as ChildWithReferenceUrls;
			await addResource(resourceMap.get(refChild.getSrc?.() ?? ''));
			for (const ref of [
				refChild.getClearOnPublish?.() ? undefined : refChild.getUrl?.(),
				refChild.getDefaultItem?.(),
				refChild.getIcon?.(),
				refChild.getSelectedIcon?.(),
				refChild.getFont?.(),
				refChild.getDropdown?.(),
				refChild.getVtScrollBarRes?.(),
				refChild.getHzScrollBarRes?.(),
				refChild.getHeaderRes?.(),
				refChild.getFooterRes?.(),
				refChild.getSound?.(),
				refChild.getInstanceIcon?.(),
				refChild.getInstanceSelectedIcon?.(),
			]) {
				await addResourceByLocalUiUrl(ref);
			}
			for (const item of refChild.getInstanceAutoClearItems?.()
				? []
				: (refChild.getInstanceComboItems?.() ?? [])) {
				await addResourceByLocalUiUrl(item.icon ?? undefined);
			}
			for (const item of refChild.getAutoClearItems?.() ? [] : (refChild.getListItems?.() ?? [])) {
				await addResourceByLocalUiUrl(item.icon ?? undefined);
				await addResourceByLocalUiUrl(item.selectedIcon ?? undefined);
				await addResourceByLocalUiUrl(item.url ?? undefined);
				for (const property of item.propertyOverrides ?? []) {
					await addResourceByLocalUiUrl(property.value);
				}
			}
			for (const property of refChild.getPropertyOverrides?.() ?? []) {
				await addResourceByLocalUiUrl(property.value);
			}
			for (const gear of refChild.listGears?.() ?? []) {
				await addGearIconResources(gear);
			}
		}
		for (const ref of [
			(component as Component & ChildWithReferenceUrls).getDropdown?.(),
			(component as Component & ChildWithReferenceUrls).getVtScrollBarRes?.(),
			(component as Component & ChildWithReferenceUrls).getHzScrollBarRes?.(),
			(component as Component & ChildWithReferenceUrls).getHeaderRes?.(),
			(component as Component & ChildWithReferenceUrls).getFooterRes?.(),
			(component as Component & ChildWithReferenceUrls).getSound?.(),
		]) {
			await addResourceByLocalUiUrl(ref);
		}
		for (const transition of (
			component as Component & { listTransitions?(): TransitionWithAtlasRefs[] }
		).listTransitions?.() ?? []) {
			for (const item of transition.listItems?.() ?? []) {
				const actionType = item.getActionType?.();
				if (actionType !== TransitionActionType.Sound && actionType !== TransitionActionType.Icon) continue;
				for (const value of [item.getStartValue?.(), item.getEndValue?.()]) {
					if (Array.isArray(value)) {
						for (const entry of value) {
							if (typeof entry === 'string') await addResourceByLocalUiUrl(entry);
						}
					} else if (typeof value === 'string') {
						await addResourceByLocalUiUrl(value);
					}
				}
			}
		}
	}

	for (const resource of allResources) {
		await addResource(resource);
	}

	return ordered;
}

/**
 * Packs image resources into texture atlases.
 *
 * This transform performs MaxRects bin-packing on all ImageResource items
 * within each package, creating Atlas and Sprite property nodes. When an
 * a raster backend is provided, it also composites the actual PNG files.
 *
 * When `trimImage` is enabled and encoder is available, transparent pixels
 * at image edges are trimmed before packing. The trimmed offset and original
 * dimensions are stored in the Sprite nodes for runtime reconstruction.
 *
 * ```ts
 * import sharp from 'sharp';
 * await doc.transform(atlas({
 *   encoder: sharp,
 *   maxSize: 2048,
 *   trimImage: true,
 *   basePath: './assets/',
 *   outputPath: './dist/',
 * }));
 * ```
 */
export function atlas(_options: AtlasOptions = {}): Transform {
	const options = { ...ATLAS_DEFAULTS, ..._options };

	return createTransform('atlas', async (doc: Document): Promise<void> => {
		const root = doc.getRoot();
		const logger = doc.getLogger();
		const encoder = options.encoder;
		const doTrim = options.trimImage && !!encoder && !!options.basePath;
		const packageFilter = options.packages ? new Set(options.packages) : null;

		for (const pkg of root.listPackages()) {
			if (packageFilter && !packageFilter.has(pkg.getName())) continue;
			// Only strict output treats an empty publish selection as explicit.
			const selectedResources = options.publishResources;
			const hasPublishSelection =
				selectedResources !== undefined && (options.strictOutput || selectedResources.size > 0);
			const allResources = hasPublishSelection
				? pkg.listResources().filter((resource) => selectedResources!.has(resource))
				: pkg.listResources();
			for (const font of allResources.filter(isFontResource)) await collectFontTexture(doc, font, pkg, options);
			const skeletonDependencyImageIds = getSelectedSkeletonDependencyImageIds(allResources, selectedResources);
			// Process resources in declaration order (matching editor behavior)
			const orderedResources = await resolveEditorCompatibleResourceOrder(pkg, allResources);
			const resourceOrder = new Map(orderedResources.map((resource, index) => [resource.getId(), index]));
			const inputOrder = new Map(allResources.map((resource, index) => [resource.getId(), index]));
			const orderedAllResources = sortResourcesByOrder(allResources, resourceOrder, inputOrder);

			// Collect packable items in declaration order
			const inputs: InputItem[] = [];

			// Build set of referenced resource IDs (editor only packs referenced images)
			const referencedIds = collectPackageResourceReferences(pkg).localResourceIds;
			for (const res of orderedAllResources) {
				if (isSkeletonResource(res) && referencedIds.has(res.getId())) {
					for (const requiredId of res.getRequireIds()) {
						if (requiredId) referencedIds.add(requiredId);
					}
				}
				// Font texture references and glyph image references
				if (isFontResource(res)) {
					for (const imageId of getFontDependencyImageIds(res)) referencedIds.add(imageId);
				}
			}

			const packableEntries: PackageResource[] = [];
			for (const res of orderedAllResources) {
				if (isImageResource(res)) {
					// Pack referenced images, plus explicitly exported standalone images.
					const resId = res.getId();
					if (skeletonDependencyImageIds.has(resId)) continue;
					if (
						!selectedResources?.size &&
						!res.getExported() &&
						referencedIds.size > 0 &&
						!referencedIds.has(resId)
					)
						continue;
					packableEntries.push(res);
				} else if (isMovieClipResource(res)) {
					const resId = res.getId();
					if (
						!selectedResources?.size &&
						!res.getExported() &&
						referencedIds.size > 0 &&
						!referencedIds.has(resId)
					)
						continue;
					packableEntries.push(res);
				}
			}

			const retainedBudget = createRetainedHandleBudget(options.retainedHandleBudgetBytes);
			type PreparedEntry =
				| {
						kind: 'image';
						resource: ReturnType<Document['createImageResource']>;
						prepared: Awaited<ReturnType<typeof prepareImageInput>>;
				  }
				| { kind: 'movieClip'; resource: MovieClipResource };

			const preparedEntries: PreparedEntry[] = await mapPublishWithConcurrency(
				packableEntries,
				{
					concurrency: options.concurrency,
					signal: options.signal,
					estimateBytes: (res) => {
						if (!isImageResource(res)) return 0;
						const w = res.getWidth() || 256;
						const h = res.getHeight() || 256;
						return Math.max(4096, w * h * 4);
					},
					onItemComplete: (completed, total) => {
						options.onProgress?.({
							phase: 'decode',
							packageName: pkg.getName(),
							completed,
							total,
						});
					},
				},
				async (res): Promise<PreparedEntry> => {
					throwIfPublishAborted(options.signal);
					if (isImageResource(res)) {
						const prepared = await prepareImageInput(
							res,
							pkg,
							encoder,
							options,
							doTrim,
							logger,
							retainedBudget,
						);
						return { kind: 'image', resource: res, prepared };
					}
					return { kind: 'movieClip', resource: res as MovieClipResource };
				},
			);

			// Commit collected items in deterministic original declaration order.
			try {
				for (const entry of preparedEntries) {
					throwIfPublishAborted(options.signal);
					if (entry.kind === 'image') {
						if (!entry.prepared) continue;
						if (entry.prepared.resolvedSize) {
							entry.resource.setWidth(entry.prepared.resolvedSize.width);
							entry.resource.setHeight(entry.prepared.resolvedSize.height);
						}
						inputs.push(entry.prepared.item);
					} else {
						await collectMovieClipFrames(doc, entry.resource, pkg, inputs, encoder, options, logger);
					}
				}
			} catch (error) {
				for (const entry of preparedEntries) {
					if (entry.kind === 'image') entry.prepared?.item.directHandle?.dispose();
				}
				for (const item of inputs) item.directHandle?.dispose();
				throw error;
			}

			if (inputs.length > 0 && options.strictOutput && (!encoder || !options.basePath || !options.outputPath)) {
				throw new Error(
					`atlas: Package "${pkg.getName()}" requires encoder, basePath, and outputPath for complete raster output.`,
				);
			}
			const previousAtlases = pkg.listAtlases();
			try {
				await emitAtlasInputs({ doc, pkg, allResources, inputs, options, encoder, logger });
			} catch (error) {
				for (const atlas of pkg.listAtlases().filter((item) => !previousAtlases.includes(item))) {
					for (const sprite of atlas.listSprites()) sprite.dispose();
					atlas.dispose();
				}
				throw error;
			}
			for (const atlas of previousAtlases) {
				for (const sprite of atlas.listSprites()) sprite.dispose();
				atlas.dispose();
			}
		}
	});
}
