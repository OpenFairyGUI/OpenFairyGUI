import { extractUiUrls, type Document, type Package, type Transform } from '@openfairygui/core';
import { collectPackageResourceReferences, resolveUiReference } from './publish/resource-references.js';
import type { RootProjectSettings } from './shared-types.js';
import { createTransform } from './utils.js';

export interface PruneOptions {
	/** Remove components with no children (only if also unreferenced and unexported). Default: false. */
	emptyComponents?: boolean;
	/** Remove unreferenced resources (images, sounds, fonts, movieclips, etc. not referenced anywhere). Default: true. */
	unusedResources?: boolean;
}

const PRUNE_DEFAULTS: Required<PruneOptions> = {
	emptyComponents: false,
	unusedResources: true,
};

type PackageResource = ReturnType<Package['listResources']>[number];

interface PruneResourceShape {
	propertyType: string;
	getId(): string;
	getName(): string;
	getPath?(): string;
	getBranch?(): string;
	getExported?(): boolean;
	getTextureId?(): string;
	listGlyphs?(): Array<{ getImg?(): string }>;
	getRequireIds?(): string[];
	getFileName?(): string;
	getFile?(): string;
	dispose(): void;
}

function refKey(packageId: string, resourceId: string): string {
	return `${packageId}:${resourceId}`;
}

function addUiUrlToSet(doc: Document, target: Set<string>, value: unknown): void {
	if (Array.isArray(value)) {
		for (const item of value) addUiUrlToSet(doc, target, item);
		return;
	}
	if (typeof value !== 'string' || !value.includes('ui://')) return;
	const direct = resolveUiReference(value, doc);
	if (direct) target.add(refKey(direct.packageId, direct.resourceId));
	for (const url of extractUiUrls(value)) {
		const resolved = resolveUiReference(url, doc);
		if (resolved) target.add(refKey(resolved.packageId, resolved.resourceId));
	}
}

function collectAllReferencedResources(doc: Document): Set<string> {
	const root = doc.getRoot();
	const referenced = new Set<string>();

	// 1. Project-level common settings references (scrollbars, tooltips, default fonts, etc.)
	const settings = (root.getSettings?.() ?? {}) as RootProjectSettings;
	if (settings.common && typeof settings.common === 'object') {
		for (const value of Object.values(settings.common)) {
			addUiUrlToSet(doc, referenced, value);
		}
	}

	// 2. All component references across all packages (local, cross-package, named ui://, gears, transitions, design-time, etc.)
	for (const pkg of root.listPackages()) {
		const pkgRefs = collectPackageResourceReferences(pkg, doc, {
			exportedOnly: false,
			includeBranches: true,
			includeClearedOnPublish: true,
			includeExternalFonts: true,
			includeDesignTime: true,
			includeExcludedComponents: true,
		});
		for (const key of pkgRefs.resourceKeys) {
			referenced.add(key);
		}
	}

	// 3. Transitive resource-to-resource dependencies (Font texture/glyphs, Spine/DragonBones requireIds, high-res & branch variants)
	let changed = true;
	while (changed) {
		changed = false;
		for (const pkg of root.listPackages()) {
			const pkgId = pkg.getId();
			const resources = pkg.listResources() as unknown as PruneResourceShape[];
			const liveVariantKeys = new Set<string>();
			for (const res of resources) {
				const id = res.getId();
				const isLive = Boolean(res.getExported?.()) || referenced.has(refKey(pkgId, id));
				if (!isLive) continue;
				const baseName = (res.getFileName?.() ?? res.getFile?.() ?? res.getName()).replace(
					/@[234]x(?=\.[^.]+$)/iu,
					'',
				);
				liveVariantKeys.add(`${res.propertyType}|${res.getPath?.() ?? ''}|${baseName}`);
				liveVariantKeys.add(`${res.propertyType}|${res.getPath?.() ?? ''}|${res.getName()}`);

				if (res.propertyType === 'FontResource') {
					const textureId = res.getTextureId?.();
					if (textureId && !referenced.has(refKey(pkgId, textureId))) {
						referenced.add(refKey(pkgId, textureId));
						changed = true;
					}
					for (const glyph of res.listGlyphs?.() ?? []) {
						const imgId = glyph.getImg?.();
						if (imgId && !referenced.has(refKey(pkgId, imgId))) {
							referenced.add(refKey(pkgId, imgId));
							changed = true;
						}
					}
				}
				for (const reqId of res.getRequireIds?.() ?? []) {
					if (reqId && !referenced.has(refKey(pkgId, reqId))) {
						referenced.add(refKey(pkgId, reqId));
						changed = true;
					}
				}
			}
			// Retain branch overrides and @2x/@3x/@4x variants of any live resource.
			for (const res of resources) {
				const id = res.getId();
				if (referenced.has(refKey(pkgId, id))) continue;
				const rawFile = res.getFileName?.() ?? res.getFile?.() ?? res.getName();
				const stripped = rawFile.replace(/@[234]x(?=\.[^.]+$)/iu, '');
				const keyByFile = `${res.propertyType}|${res.getPath?.() ?? ''}|${stripped}`;
				const keyByName = `${res.propertyType}|${res.getPath?.() ?? ''}|${res.getName()}`;
				if (
					(Boolean(res.getBranch?.()) || stripped !== rawFile) &&
					(liveVariantKeys.has(keyByFile) || liveVariantKeys.has(keyByName))
				) {
					referenced.add(refKey(pkgId, id));
					changed = true;
				}
			}
		}
	}

	return referenced;
}

/**
 * Removes unreferenced resources from the project.
 *
 * By default, removes non-component resources that are not exported and not
 * referenced by any component, gear, transition, font, skeleton, or project setting.
 *
 * ```ts
 * await doc.transform(prune());
 * await doc.transform(prune({ emptyComponents: true }));
 * ```
 */
export function prune(_options: PruneOptions = {}): Transform {
	const options = { ...PRUNE_DEFAULTS, ..._options };

	return createTransform('prune', (doc: Document): void => {
		const root = doc.getRoot();
		const logger = doc.getLogger();
		let pruned = 0;

		if (options.emptyComponents) {
			let removedInPass = true;
			while (removedInPass) {
				removedInPass = false;
				const referenced = collectAllReferencedResources(doc);
				for (const pkg of root.listPackages()) {
					const pkgId = pkg.getId();
					for (const comp of [...pkg.listComponents()]) {
						const compId = comp.getId();
						if (
							comp.listChildren().length === 0 &&
							!comp.getExported() &&
							!referenced.has(refKey(pkgId, compId))
						) {
							comp.dispose();
							pruned++;
							removedInPass = true;
						}
					}
				}
			}
		}

		if (options.unusedResources) {
			const referenced = collectAllReferencedResources(doc);
			for (const pkg of root.listPackages()) {
				const pkgId = pkg.getId();
				for (const res of [...pkg.listResources()] as Array<PackageResource & PruneResourceShape>) {
					if (res.propertyType === 'Component') continue;
					const resId = res.getId();
					if (resId && !referenced.has(refKey(pkgId, resId)) && !res.getExported?.()) {
						res.dispose();
						pruned++;
					}
				}
			}
		}

		logger.info(`prune: Removed ${pruned} unused resource(s).`);
	});
}
