import type { Document } from '../document.js';
import type { Package } from '../properties/package.js';
import { deriveFontMetadataFromFnt, isBinaryFnt } from '../utils/fnt-parser.js';
import { probeRasterImageDimensions } from '../utils/image-info.js';
import { applyDerivedMovieClipModel, deriveMovieClipModelFromJta } from '../utils/jta-parser.js';
import { mapWithBoundedConcurrency, normalizeIoConcurrency } from './bounded-concurrency.js';
import type { FileSystem } from './file-system.js';
import type { ProjectReadOptions } from './project-io-contracts.js';
import { checkProjectReadAbort, rethrowIfProjectReadAborted } from './project-reader-discovery.js';
import type { ReaderContext } from './reader-context.js';

export interface HydratedResourceBytesEntry {
	resource: ReturnType<Package['listResources']>[number];
	sourcePath: string;
	filePath: string;
	outcome: { kind: 'missing' } | { kind: 'ok'; data: Uint8Array } | { kind: 'unreadable'; error: unknown };
}

export interface HydratedImageSizeEntry {
	image: ReturnType<Document['createImageResource']>;
	size: { width: number; height: number } | null;
}

export async function prefetchPackageImageSizes(
	fs: FileSystem,
	resources: Array<ReturnType<Package['listResources']>[number]>,
	packageDir: string,
	readOptions?: ProjectReadOptions,
): Promise<HydratedImageSizeEntry[]> {
	const candidates: Array<{ image: ReturnType<Document['createImageResource']>; filePath: string }> = [];
	for (const resource of resources) {
		if (resource.propertyType !== 'ImageResource') continue;
		const image = resource as ReturnType<Document['createImageResource']>;
		if ((image.getWidth?.() ?? 0) > 0 && (image.getHeight?.() ?? 0) > 0) continue;
		const fileName = image.getFileName?.() ?? '';
		if (!fileName) continue;
		const resourcePath = image.getPath?.() ?? '/';
		const sourcePath = _packageRelativeSourcePath(resourcePath, fileName);
		if (!sourcePath) continue;
		const filePath = fs.join(packageDir, sourcePath.replace(/^\/+/, ''));
		candidates.push({ image, filePath });
	}
	const concurrency = normalizeIoConcurrency(readOptions?.concurrency);
	const entries = await mapWithBoundedConcurrency(
		candidates,
		concurrency,
		async ({ image, filePath }): Promise<HydratedImageSizeEntry> => {
			checkProjectReadAbort(readOptions);
			if (!(await fs.exists(filePath))) return { image, size: null };
			checkProjectReadAbort(readOptions);
			try {
				const size = probeRasterImageDimensions(await fs.readFileRaw(filePath));
				return { image, size: size ?? null };
			} catch (error) {
				rethrowIfProjectReadAborted(error, readOptions);
				// Ignore unreadable image files and keep XML-provided values only.
				return { image, size: null };
			}
		},
		() => Boolean(readOptions?.signal?.aborted),
	);
	checkProjectReadAbort(readOptions);
	return entries;
}

export function applyHydratedImageSizes(entries: readonly HydratedImageSizeEntry[]): void {
	for (const { image, size } of entries) {
		if (!size) continue;
		if ((image.getWidth?.() ?? 0) === 0) image.setWidth?.(size.width);
		if ((image.getHeight?.() ?? 0) === 0) image.setHeight?.(size.height);
	}
}

export async function hydratePackageImageSizes(
	fs: FileSystem,
	resources: Array<ReturnType<Package['listResources']>[number]>,
	packageDir: string,
	readOptions?: ProjectReadOptions,
): Promise<void> {
	const entries = await prefetchPackageImageSizes(fs, resources, packageDir, readOptions);
	applyHydratedImageSizes(entries);
}

export async function prefetchPackageResourceBytes(
	fs: FileSystem,
	resources: Array<ReturnType<Package['listResources']>[number]>,
	packageDir: string,
	readOptions?: ProjectReadOptions,
): Promise<HydratedResourceBytesEntry[]> {
	const candidates: Array<{
		resource: ReturnType<Package['listResources']>[number];
		sourcePath: string;
		filePath: string;
	}> = [];
	for (const resource of resources) {
		const fileName = _primaryResourceFileName(resource);
		if (!fileName) continue;
		const resourcePath = (resource as { getPath?(): string }).getPath?.() ?? '/';
		const sourcePath = _packageRelativeSourcePath(resourcePath, fileName);
		if (!sourcePath) continue;
		const filePath = fs.join(packageDir, sourcePath.replace(/^\/+/, ''));
		candidates.push({ resource, sourcePath, filePath });
	}
	const concurrency = normalizeIoConcurrency(readOptions?.concurrency);
	const entries = await mapWithBoundedConcurrency(
		candidates,
		concurrency,
		async ({ resource, sourcePath, filePath }): Promise<HydratedResourceBytesEntry> => {
			checkProjectReadAbort(readOptions);
			if (!(await fs.exists(filePath))) {
				return { resource, sourcePath, filePath, outcome: { kind: 'missing' } };
			}
			checkProjectReadAbort(readOptions);
			try {
				const data = new Uint8Array(await fs.readFileRaw(filePath));
				return { resource, sourcePath, filePath, outcome: { kind: 'ok', data } };
			} catch (error) {
				rethrowIfProjectReadAborted(error, readOptions);
				return { resource, sourcePath, filePath, outcome: { kind: 'unreadable', error } };
			}
		},
		() => Boolean(readOptions?.signal?.aborted),
	);
	checkProjectReadAbort(readOptions);
	return entries;
}

export function applyHydratedResourceBytes(
	ctx: ReaderContext,
	entries: readonly HydratedResourceBytesEntry[],
	packageId: string,
): void {
	const doc = ctx.document;
	for (const { resource, sourcePath, filePath, outcome } of entries) {
		if (outcome.kind === 'missing') {
			ctx.addDiagnostic({
				severity: 'error',
				code: 'missing_source',
				path: `packages.${packageId}.resources.${resource.getId()}`,
				message: `Declared source file is missing: ${sourcePath}`,
				packageId,
				resourceId: resource.getId(),
				sourcePath: filePath,
			});
			continue;
		}
		if (outcome.kind === 'unreadable') {
			const error = outcome.error;
			ctx.addDiagnostic({
				severity: 'error',
				code: 'unreadable_source',
				path: `packages.${packageId}.resources.${resource.getId()}`,
				message: `Declared source file cannot be read: ${error instanceof Error ? error.message : String(error)}`,
				packageId,
				resourceId: resource.getId(),
				sourcePath: filePath,
			});
			continue;
		}
		const { data } = outcome;
		const fileName = _primaryResourceFileName(resource);
		const buffer = doc.createBuffer().setURI(sourcePath).setData(data);
		_asSourceDataResource(resource).setSourceData(buffer);
		if (resource.propertyType === 'ImageResource') {
			const size = probeRasterImageDimensions(data);
			if (size) {
				const image = resource as ReturnType<Document['createImageResource']>;
				image.setWidth(size.width).setHeight(size.height);
			}
		} else if (resource.propertyType === 'FontResource' && !/\.(?:ttf|ttc|otf)$/i.test(fileName)) {
			try {
				const derived = deriveFontMetadataFromFnt(data);
				const font = resource as ReturnType<Document['createFontResource']>;
				font.setTtf(derived.ttf)
					.setTint(derived.tint)
					.setAutoScale(derived.autoScale)
					.setHasChannel(derived.hasChannel)
					.setFontSize(derived.fontSize)
					.setXAdvance(derived.xAdvance)
					.setLineHeight(derived.lineHeight);
			} catch (error) {
				if (isBinaryFnt(data)) {
					ctx.addDiagnostic({
						severity: 'error',
						code: 'corrupt_source',
						path: `packages.${packageId}.resources.${resource.getId()}`,
						message: `Bitmap font source is invalid: ${error instanceof Error ? error.message : String(error)}`,
						packageId,
						resourceId: resource.getId(),
						sourcePath: filePath,
					});
				}
			}
		} else if (resource.propertyType === 'MovieClipResource') {
			try {
				applyDerivedMovieClipModel(
					doc,
					resource as ReturnType<Document['createMovieClipResource']>,
					deriveMovieClipModelFromJta(data),
				);
			} catch (error) {
				// Preserve source bytes and XML-owned fields when a legacy or corrupt JTA cannot be derived.
				ctx.addDiagnostic({
					severity: 'error',
					code: 'corrupt_source',
					path: `packages.${packageId}.resources.${resource.getId()}`,
					message: `MovieClip source is invalid: ${error instanceof Error ? error.message : String(error)}`,
					packageId,
					resourceId: resource.getId(),
					sourcePath: filePath,
				});
			}
		}
	}
}

export async function hydratePackageResourceBytes(
	fs: FileSystem,
	ctx: ReaderContext,
	resources: Array<ReturnType<Package['listResources']>[number]>,
	packageDir: string,
	packageId: string,
	readOptions?: ProjectReadOptions,
): Promise<void> {
	const entries = await prefetchPackageResourceBytes(fs, resources, packageDir, readOptions);
	applyHydratedResourceBytes(ctx, entries, packageId);
}

function _primaryResourceFileName(resource: ReturnType<Package['listResources']>[number]): string {
	switch (resource.propertyType) {
		case 'ImageResource':
		case 'FontResource':
		case 'MovieClipResource':
			return (resource as { getFileName(): string }).getFileName();
		case 'SoundResource':
		case 'MiscResource':
		case 'SwfResource':
		case 'SpineResource':
		case 'DragonBonesResource':
			return (resource as { getFile(): string }).getFile();
		default:
			return '';
	}
}

export function resolveSafePackageRelativePath(resourcePath: string, fileName: string): string | null {
	if (!fileName || /[\\/:\0]/.test(fileName) || fileName === '.' || fileName === '..') return null;
	if (resourcePath.includes('\0')) return null;
	const segments = resourcePath.replace(/\\/g, '/').split('/').filter(Boolean);
	if (segments.some((segment) => segment === '.' || segment === '..' || segment.includes(':'))) return null;
	return `/${[...segments, fileName].join('/')}`;
}

function _packageRelativeSourcePath(resourcePath: string, fileName: string): string | null {
	return resolveSafePackageRelativePath(resourcePath, fileName);
}

function _asSourceDataResource(resource: ReturnType<Package['listResources']>[number]): {
	setSourceData(buffer: ReturnType<Document['createBuffer']>): unknown;
} {
	return resource as unknown as {
		setSourceData(buffer: ReturnType<Document['createBuffer']>): unknown;
	};
}
