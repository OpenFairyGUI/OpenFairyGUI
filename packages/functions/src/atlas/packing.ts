import type { Document, ILogger, Package } from '@openfairygui/core';
import type { AtlasOptions } from '../atlas.js';
import { COMPAT_NODE_RECT_FLAGS, type CompatNodeRect, type CompatPage } from '../max-rects-compat.js';
import { MaxRectsPackerCompat } from '../max-rects-packer-compat.js';
import type { AtlasRasterBackend } from '../publish/contracts.js';
import { isPublishAbortedError, throwIfPublishAborted } from '../publish/concurrency.js';
import {
	extname,
	isFontResource,
	isImageResource,
	resolveImageFileName,
	resolveImagePath,
} from '../publish/package-context.js';
import { assertSafeOutputFileName, trimTrailingSlashes } from '../path-utils.js';
import { parseTextureSetMode, usesClockwiseAtlasRotation, type TextureSetMode } from '../utils.js';
import { getDirectAtlasController, type DirectAtlasSpriteDrawSpec } from './browser-fast-path.js';
import {
	getPublishedItemId,
	type InputItem,
	type PackageResource,
	type PackInputResource,
	type PagedAtlasGroup,
	type StandaloneAtlasGroup,
} from './inputs.js';

interface BranchAtlasGroup {
	branchName: string;
	branchOrdinal: number;
	inputs: InputItem[];
}

export async function emitAtlasInputs(input: {
	doc: Document;
	pkg: Package;
	allResources: PackageResource[];
	inputs: InputItem[];
	options: AtlasOptions;
	encoder: AtlasRasterBackend | undefined;
	logger: ILogger;
}): Promise<void> {
	const { doc, pkg, allResources, inputs, options, encoder, logger } = input;
	const clockwiseRotation = usesClockwiseAtlasRotation(options.projectType ?? doc.getRoot().getProjectType());
	let totalPageCount = 0;
	let usedDirectOutput = false;
	try {
		throwIfPublishAborted(options.signal);
		const { autoInputs, fixedPageGroups, standaloneGroups, reservedPageIndexes } = groupStandaloneInputs(
			doc,
			pkg,
			inputs,
			options,
		);
		const branchGroups = buildBranchAtlasGroups(doc, autoInputs, options);
		const branchPageOffsets = new Map<number, number>();
		const usedAtlasIndices = new Set<number>();
		for (const group of fixedPageGroups) {
			usedAtlasIndices.add(resolveAtlasIndex(group.branchOrdinal, group.pageIndex));
		}

		const allocateOverflowAtlasIndex = (start: number): number => {
			let candidate = start;
			while (usedAtlasIndices.has(candidate)) candidate += 1;
			usedAtlasIndices.add(candidate);
			return candidate;
		};

		// Pre-plan all atlas pages synchronously so pack progress finishes cleanly and
		// encode progress reports strictly monotonic completed/total across every atlas page.
		type PlannedAtlasTask =
			| {
					kind: 'direct';
					input: InputItem;
					branchName: string;
					branchOrdinal: number;
			  }
			| {
					kind: 'paged';
					inputs: InputItem[];
					pages: CompatPage[];
					allocations: Array<{ atlasIndex: number; atlasName: string; fileName: string }>;
			  }
			| {
					kind: 'standalone';
					group: StandaloneAtlasGroup;
					pages: CompatPage[];
					atlasIndexStart: number;
			  };

		const plannedTasks: PlannedAtlasTask[] = [];
		let plannedTotalPages = 0;

		for (const group of branchGroups) {
			const directOutput =
				fixedPageGroups.length === 0 && standaloneGroups.length === 0
					? resolveDirectImageOutput(group.inputs, options)
					: null;
			if (directOutput) {
				usedAtlasIndices.add(resolveAtlasIndex(group.branchOrdinal, 0));
				usedDirectOutput = true;
				plannedTasks.push({
					kind: 'direct',
					input: directOutput,
					branchName: group.branchName,
					branchOrdinal: group.branchOrdinal,
				});
				plannedTotalPages += 1;
				continue;
			}
			if (group.inputs.length === 0) continue;
			const pages = packAtlasPages(group.inputs, options, false);
			assertPackedInputCoverage(pages, group.inputs.length, `package "${pkg.getName()}"`);
			let nextAutoPageIndex = branchPageOffsets.get(group.branchOrdinal) ?? 0;
			const allocations = pages.map(() => {
				while (group.branchOrdinal === 0 && reservedPageIndexes.has(nextAutoPageIndex)) {
					nextAutoPageIndex += 1;
				}
				const pageIndex = nextAutoPageIndex;
				nextAutoPageIndex += 1;
				const atlasIndex = resolveAtlasIndex(group.branchOrdinal, pageIndex);
				usedAtlasIndices.add(atlasIndex);
				return {
					atlasIndex,
					atlasName: `atlas${atlasIndex}`,
					fileName: resolveAtlasOutputFileName(pkg, pageIndex, group.branchName),
				};
			});
			branchPageOffsets.set(group.branchOrdinal, nextAutoPageIndex);
			plannedTasks.push({ kind: 'paged', inputs: group.inputs, pages, allocations });
			plannedTotalPages += pages.length;
		}

		let nextOverflowIndex = 100;
		for (const group of fixedPageGroups) {
			if (group.inputs.length === 0) continue;
			const pages = packAtlasPages(group.inputs, options, false);
			assertPackedInputCoverage(pages, group.inputs.length, `package "${pkg.getName()}"`);
			const allocations = pages.map((_, pageOffset) => {
				if (pageOffset === 0) {
					const atlasIndex = resolveAtlasIndex(group.branchOrdinal, group.pageIndex);
					usedAtlasIndices.add(atlasIndex);
					return {
						atlasIndex,
						atlasName: `atlas${atlasIndex}`,
						fileName: resolveAtlasOutputFileName(pkg, group.pageIndex, group.branchName),
					};
				}
				const atlasIndex = allocateOverflowAtlasIndex(nextOverflowIndex);
				nextOverflowIndex = atlasIndex + 1;
				return {
					atlasIndex,
					atlasName: `atlas${atlasIndex}`,
					fileName: resolveAtlasOverflowFileName(pkg, group.pageIndex, pageOffset, group.branchName),
				};
			});
			plannedTasks.push({ kind: 'paged', inputs: group.inputs, pages, allocations });
			plannedTotalPages += pages.length;
		}

		const standalonePageOffsets = new Map(branchPageOffsets);
		for (const group of fixedPageGroups) {
			const nextPageIndex = group.pageIndex + 1;
			const current = standalonePageOffsets.get(group.branchOrdinal) ?? 0;
			if (nextPageIndex > current) standalonePageOffsets.set(group.branchOrdinal, nextPageIndex);
		}

		for (const group of standaloneGroups) {
			if (group.inputs.length === 0) continue;
			const pages = packAtlasPages(
				group.inputs,
				options,
				true,
				group.sizeMode === 'npot'
					? { powerOfTwo: false, multipleOfFour: false, square: false }
					: group.sizeMode === 'multipleOf4'
						? { powerOfTwo: false, multipleOfFour: true, square: false }
						: undefined,
			);
			assertPackedInputCoverage(pages, group.inputs.length, `standalone texture in package "${pkg.getName()}"`);
			const atlasIndexStart = standalonePageOffsets.get(group.branchOrdinal) ?? 0;
			standalonePageOffsets.set(group.branchOrdinal, atlasIndexStart + pages.length);
			plannedTasks.push({ kind: 'standalone', group, pages, atlasIndexStart });
			plannedTotalPages += pages.length;
		}

		options.onProgress?.({
			phase: 'pack',
			packageName: pkg.getName(),
			completed: 1,
			total: 1,
		});

		let encodedPages = 0;
		const reportEncodedPage = () => {
			encodedPages += 1;
			options.onProgress?.({
				phase: 'encode',
				packageName: pkg.getName(),
				completed: encodedPages,
				total: plannedTotalPages,
			});
		};

		for (const task of plannedTasks) {
			throwIfPublishAborted(options.signal);
			if (task.kind === 'direct') {
				await emitDirectImageOutput(
					doc,
					pkg,
					allResources,
					task.input,
					encoder,
					options,
					logger,
					task.branchName,
					task.branchOrdinal,
				);
				totalPageCount += 1;
				reportEncodedPage();
			} else if (task.kind === 'paged') {
				for (let pageOffset = 0; pageOffset < task.pages.length; pageOffset += 1) {
					throwIfPublishAborted(options.signal);
					const page = task.pages[pageOffset]!;
					const allocated = task.allocations[pageOffset]!;
					const atlasNode = doc.createAtlas(allocated.atlasName);
					atlasNode.setIndex(allocated.atlasIndex);
					atlasNode.setFile(allocated.fileName);
					atlasNode.setWidth(page.width);
					atlasNode.setHeight(page.height);
					pkg.addAtlas(atlasNode);

					attachSpritesToAtlas(
						doc,
						pkg,
						allResources,
						task.inputs,
						page.outputRects,
						atlasNode,
						clockwiseRotation,
						options.publishResources,
					);
					await writeAtlasPageImage(
						pkg,
						task.inputs,
						page,
						atlasNode.getFile(),
						encoder,
						options,
						logger,
						clockwiseRotation,
					);
					totalPageCount += 1;
					reportEncodedPage();
				}
			} else {
				const { group, pages, atlasIndexStart } = task;
				const publishedResourceId = getPublishedItemId(group.resource, options.publishResources);
				for (let pageOffset = 0; pageOffset < pages.length; pageOffset += 1) {
					throwIfPublishAborted(options.signal);
					const page = pages[pageOffset]!;
					const baseFileName = resolveStandaloneAtlasOutputFileName(
						pkg,
						group.resource,
						group.branchName,
						options,
					);
					const atlasFileName =
						pages.length <= 1 ? baseFileName : insertFileNameSuffix(baseFileName, `_${pageOffset}`);
					const atlasIndex = atlasIndexStart + pageOffset;
					const atlasId =
						pageOffset === 0
							? `atlas_${publishedResourceId}`
							: `atlas_${publishedResourceId}_${pageOffset}`;
					const atlasNode = doc.createAtlas(atlasId);
					atlasNode.setIndex(resolveAtlasIndex(group.branchOrdinal, atlasIndex));
					atlasNode.setFile(atlasFileName);
					const standaloneSize = resolveStandaloneAtlasSize(page.width, page.height, group.sizeMode, options);
					atlasNode.setWidth(standaloneSize.width);
					atlasNode.setHeight(standaloneSize.height);
					pkg.addAtlas(atlasNode);

					attachSpritesToAtlas(
						doc,
						pkg,
						allResources,
						group.inputs,
						page.outputRects,
						atlasNode,
						clockwiseRotation,
						options.publishResources,
					);
					await writeAtlasPageImage(
						pkg,
						group.inputs,
						{ ...page, width: standaloneSize.width, height: standaloneSize.height },
						atlasFileName,
						encoder,
						options,
						logger,
						clockwiseRotation,
					);
					totalPageCount += 1;
					reportEncodedPage();
				}
			}
		}

		if (usedDirectOutput) {
			logger.info(`atlas: Direct output for single image package "${pkg.getName()}".`);
		}
		logger.info(
			`atlas: Packed ${inputs.length} images into ${totalPageCount} atlas(es) for package "${pkg.getName()}".`,
		);
	} finally {
		for (const item of inputs) {
			item.directHandle?.dispose();
			item.directHandle = undefined;
		}
	}
}

function buildBranchAtlasGroups(doc: Document, inputs: InputItem[], options: AtlasOptions): BranchAtlasGroup[] {
	if (!options.separatedAtlasForBranch) {
		return [{ branchName: '', branchOrdinal: 0, inputs }];
	}

	const discoveredBranchNames = [
		...new Set(inputs.map((input) => getInputBranchName(input)).filter((branchName) => !!branchName)),
	];
	if (discoveredBranchNames.length === 0) {
		return [{ branchName: '', branchOrdinal: 0, inputs }];
	}

	const orderedBranchNames = doc
		.getRoot()
		.listBranches()
		.filter((branchName) => discoveredBranchNames.includes(branchName));
	for (const branchName of discoveredBranchNames) {
		if (!orderedBranchNames.includes(branchName)) orderedBranchNames.push(branchName);
	}

	const groups = new Map<string, InputItem[]>();
	groups.set('', []);
	for (const branchName of orderedBranchNames) {
		groups.set(branchName, []);
	}

	for (const input of inputs) {
		const branchName = getInputBranchName(input);
		const key = groups.has(branchName) ? branchName : '';
		groups.get(key)!.push(input);
	}

	const orderedKeys = [''];
	for (const branchName of orderedBranchNames) {
		if ((groups.get(branchName)?.length ?? 0) > 0) orderedKeys.push(branchName);
	}

	return orderedKeys
		.filter((branchName) => (groups.get(branchName)?.length ?? 0) > 0)
		.map((branchName, index) => ({
			branchName,
			branchOrdinal: index,
			inputs: groups.get(branchName) ?? [],
		}));
}

function packAtlasPages(
	inputs: InputItem[],
	options: AtlasOptions,
	forceSinglePage: boolean,
	sizeOverrides?: {
		powerOfTwo: boolean;
		multipleOfFour: boolean;
		square: boolean;
	},
): CompatPage[] {
	const hasDuplicatePadding = inputs.some((input) => {
		return isImageResource(input.resource) && input.resource.getDuplicatePadding?.() === true;
	});
	const packer = new MaxRectsPackerCompat({
		pot: sizeOverrides?.powerOfTwo ?? options.powerOfTwo,
		mof: sizeOverrides?.multipleOfFour ?? options.multipleOfFour,
		padding: options.padding,
		rotation: options.allowRotation,
		minWidth: 16,
		minHeight: 16,
		maxWidth: options.maxSize,
		maxHeight: options.maxSize,
		square: sizeOverrides?.square ?? options.square,
		fast: options.fast,
		edgePadding: false,
		duplicatePadding: hasDuplicatePadding,
		multiPage: forceSinglePage ? false : options.multiPage,
		preserveInputOrderOnTie: options.preserveInputOrderOnTie,
	});
	return packer.pack(inputs.map((input, index) => inputToCompatRect(input, index))) ?? [];
}

function assertPackedInputCoverage(
	pages: Array<{ outputRects: Array<{ index: number }> }>,
	inputCount: number,
	label: string,
): void {
	const packedIndexes = new Set<number>();
	for (const page of pages) {
		for (const outputRect of page.outputRects) packedIndexes.add(outputRect.index);
	}
	const hasEveryInput = Array.from({ length: inputCount }, (_, index) => packedIndexes.has(index)).every(Boolean);
	if (packedIndexes.size !== inputCount || !hasEveryInput) {
		throw new Error(`atlas: Could not pack every input for ${label}.`);
	}
}

function attachSpritesToAtlas(
	doc: Document,
	pkg: Package,
	allResources: PackageResource[],
	inputs: InputItem[],
	outputRects: Array<{ index: number; x: number; y: number; width: number; height: number; rotated: boolean }>,
	atlasNode: ReturnType<Document['createAtlas']>,
	clockwiseRotation: boolean,
	publishResources?: AtlasOptions['publishResources'],
): void {
	for (const packedRect of outputRects) {
		const input = inputs[packedRect.index];
		if (!input) continue;
		const packedSize = resolvePackedRectSize(
			input,
			packedRect.width,
			packedRect.height,
			packedRect.rotated,
			clockwiseRotation,
		);
		const sprite = doc.createSprite();
		sprite.setItemId(input.id);
		sprite.setRectX(packedRect.x);
		sprite.setRectY(packedRect.y);
		sprite.setRectWidth(packedSize.width);
		sprite.setRectHeight(packedSize.height);
		sprite.setRotated(packedRect.rotated);
		sprite.setOffsetX(input.offsetX);
		sprite.setOffsetY(input.offsetY);
		sprite.setOriginalWidth(input.originalWidth);
		sprite.setOriginalHeight(input.originalHeight);
		sprite.setAtlas(atlasNode);
		atlasNode.addSprite(sprite);
	}

	for (const resource of allResources) {
		if (!isFontResource(resource) || resource.isExternalFont()) continue;
		const textureId = resource.getTextureId();
		if (!textureId) continue;
		const fontId = getPublishedItemId(resource, publishResources);
		const textureResource = pkg.getResourceById(textureId);
		const effectiveTextureId =
			textureResource && publishResources
				? getPublishedItemId(textureResource as PackInputResource, publishResources)
				: textureId;
		const imageSprite = outputRects.find((result) => inputs[result.index]?.id === effectiveTextureId);
		if (!imageSprite) continue;
		const imageInput = inputs[imageSprite.index];
		const fontPackedSize = imageInput
			? resolvePackedRectSize(
					imageInput,
					imageSprite.width,
					imageSprite.height,
					imageSprite.rotated,
					clockwiseRotation,
				)
			: { width: imageSprite.width, height: imageSprite.height };
		const fontSprite = doc.createSprite();
		fontSprite.setItemId(fontId);
		fontSprite.setRectX(imageSprite.x);
		fontSprite.setRectY(imageSprite.y);
		fontSprite.setRectWidth(fontPackedSize.width);
		fontSprite.setRectHeight(fontPackedSize.height);
		fontSprite.setRotated(imageSprite.rotated);
		if (imageInput) {
			fontSprite.setOffsetX(imageInput.offsetX);
			fontSprite.setOffsetY(imageInput.offsetY);
			fontSprite.setOriginalWidth(imageInput.originalWidth);
			fontSprite.setOriginalHeight(imageInput.originalHeight);
		}
		fontSprite.setAtlas(atlasNode);
		atlasNode.addSprite(fontSprite);
	}
}

async function writeAtlasPageImage(
	pkg: Package,
	inputs: InputItem[],
	page: {
		width: number;
		height: number;
		outputRects: Array<{ index: number; x: number; y: number; width: number; height: number; rotated: boolean }>;
	},
	atlasFileName: string,
	encoder: AtlasRasterBackend | undefined,
	options: AtlasOptions,
	logger: ILogger,
	clockwiseRotation: boolean,
): Promise<void> {
	throwIfPublishAborted(options.signal);
	if (!encoder || !options.outputPath) return;
	if (options.mkdir) {
		await options.mkdir(options.outputPath);
	}

	const outputRoot = trimTrailingSlashes(options.outputPath);
	const safeAtlasFileName = assertSafeOutputFileName(atlasFileName, 'atlas filename');
	const outputFile = `${outputRoot}/${safeAtlasFileName}`;
	const alphaFile = options.extractAlpha
		? `${outputRoot}/${assertSafeOutputFileName(insertFileNameSuffix(safeAtlasFileName, '!a'), 'alpha atlas filename')}`
		: undefined;

	const direct = getDirectAtlasController(encoder);
	if (direct) {
		const sprites: DirectAtlasSpriteDrawSpec[] = [];
		for (const packedRect of page.outputRects) {
			const input = inputs[packedRect.index];
			if (!input) continue;
			if (packedRect.width <= 0 || packedRect.height <= 0 || input.width <= 0 || input.height <= 0) continue;
			let source: DirectAtlasSpriteDrawSpec['source'];
			let resizeSvgTo: DirectAtlasSpriteDrawSpec['resizeSvgTo'];
			let cropRect: DirectAtlasSpriteDrawSpec['cropRect'];
			if (input.directHandle) {
				source = input.directHandle;
			} else if (input.trimBuffer) {
				if (input.trimBuffer.length === 0) continue;
				source = input.trimBuffer;
			} else if (input.rasterizedBuffer) {
				source = input.rasterizedBuffer;
			} else {
				if (!isImageResource(input.resource)) {
					const message = `atlas: Non-image input "${input.id}" is missing inline buffer.`;
					if (options.strictOutput) throw new Error(message);
					logger.warn(`${message} Skipping compositing.`);
					continue;
				}
				source = resolveImagePath(input.resource, pkg, options.basePath!);
				resizeSvgTo = input.resizeSvgTo;
				if (
					input.offsetX !== 0 ||
					input.offsetY !== 0 ||
					input.width !== input.originalWidth ||
					input.height !== input.originalHeight
				) {
					cropRect = { x: input.offsetX, y: input.offsetY, width: input.width, height: input.height };
				}
			}
			const duplicatePadding = isImageResource(input.resource) && input.resource.getDuplicatePadding?.() === true;
			sprites.push({
				source,
				x: packedRect.x,
				y: packedRect.y,
				width: packedRect.width,
				height: packedRect.height,
				rotated: packedRect.rotated,
				clockwiseRotation,
				duplicatePadding,
				resizeSvgTo,
				cropRect,
			});
		}

		await direct.composeAtlasPage({
			width: page.width,
			height: page.height,
			sprites,
			outputFile,
			alphaOutputFile: alphaFile,
			signal: options.signal,
		});
		options.onFileWritten?.(outputFile);
		if (alphaFile) options.onFileWritten?.(alphaFile);
		logger.info(
			`atlas: Generated ${safeAtlasFileName} (${page.width}x${page.height}, ${page.outputRects.length} sprites)`,
		);
		return;
	}

	const compositeInputs: Array<{ input: Uint8Array; left: number; top: number }> = [];
	for (const packedRect of page.outputRects) {
		throwIfPublishAborted(options.signal);
		const input = inputs[packedRect.index];
		if (!input) continue;
		if (packedRect.width <= 0 || packedRect.height <= 0 || input.width <= 0 || input.height <= 0) continue;
		try {
			let imageBuffer: Uint8Array;
			if (input.trimBuffer) {
				imageBuffer = input.trimBuffer;
				if (imageBuffer.length === 0) continue;
			} else if (input.rasterizedBuffer) {
				imageBuffer = input.rasterizedBuffer;
			} else {
				if (!isImageResource(input.resource)) {
					const message = `atlas: Non-image input "${input.id}" is missing inline buffer.`;
					if (options.strictOutput) throw new Error(message);
					logger.warn(`${message} Skipping compositing.`);
					continue;
				}
				const filePath = resolveImagePath(input.resource, pkg, options.basePath!);
				imageBuffer = await encoder(filePath).toBuffer();
			}
			if (packedRect.rotated) {
				imageBuffer = await encoder(imageBuffer)
					.rotate(clockwiseRotation ? 90 : 270)
					.toBuffer();
			}
			compositeInputs.push({
				input: imageBuffer,
				left: packedRect.x,
				top: packedRect.y,
			});
			const duplicatePaddingEnabled =
				isImageResource(input.resource) && input.resource.getDuplicatePadding?.() === true;
			if (duplicatePaddingEnabled && packedRect.width > 0 && packedRect.height > 0) {
				const w = packedRect.width;
				const h = packedRect.height;
				const hasTop = packedRect.y > 0;
				const hasBottom = packedRect.y + h < page.height;
				const hasLeft = packedRect.x > 0;
				const hasRight = packedRect.x + w < page.width;
				const padTasks: Array<Promise<{ input: Uint8Array; left: number; top: number }>> = [];
				const extractPad = (
					region: { left: number; top: number; width: number; height: number },
					left: number,
					top: number,
				) =>
					encoder(imageBuffer)
						.extract(region)
						.png()
						.toBuffer()
						.then((buf) => ({ input: buf, left, top }));
				if (hasTop) {
					padTasks.push(extractPad({ left: 0, top: 0, width: w, height: 1 }, packedRect.x, packedRect.y - 1));
				}
				if (hasBottom) {
					padTasks.push(
						extractPad({ left: 0, top: h - 1, width: w, height: 1 }, packedRect.x, packedRect.y + h),
					);
				}
				if (hasLeft) {
					padTasks.push(extractPad({ left: 0, top: 0, width: 1, height: h }, packedRect.x - 1, packedRect.y));
				}
				if (hasRight) {
					padTasks.push(
						extractPad({ left: w - 1, top: 0, width: 1, height: h }, packedRect.x + w, packedRect.y),
					);
				}
				if (hasTop && hasLeft) {
					padTasks.push(
						extractPad({ left: 0, top: 0, width: 1, height: 1 }, packedRect.x - 1, packedRect.y - 1),
					);
				}
				if (hasTop && hasRight) {
					padTasks.push(
						extractPad({ left: w - 1, top: 0, width: 1, height: 1 }, packedRect.x + w, packedRect.y - 1),
					);
				}
				if (hasBottom && hasLeft) {
					padTasks.push(
						extractPad({ left: 0, top: h - 1, width: 1, height: 1 }, packedRect.x - 1, packedRect.y + h),
					);
				}
				if (hasBottom && hasRight) {
					padTasks.push(
						extractPad(
							{ left: w - 1, top: h - 1, width: 1, height: 1 },
							packedRect.x + w,
							packedRect.y + h,
						),
					);
				}
				compositeInputs.push(...(await Promise.all(padTasks)));
			}
		} catch (error) {
			if (isPublishAbortedError(error, options.signal)) throw error;
			const detail = error instanceof Error ? error.message : String(error);
			const message = `atlas: Could not read image "${input.id}" for compositing: ${detail}`;
			if (options.strictOutput) throw new Error(message, { cause: error });
			logger.warn(message);
		}
	}

	const atlasPipeline = encoder({
		create: {
			width: page.width,
			height: page.height,
			channels: 4 as const,
			background: { r: 0, g: 0, b: 0, alpha: 0 },
		},
	}).composite(compositeInputs);
	if (options.extractAlpha && alphaFile) {
		const atlasBuffer = await atlasPipeline.png().toBuffer();
		await encoder(atlasBuffer).removeAlpha().png().toFile(outputFile);
		options.onFileWritten?.(outputFile);
		const alphaBuffer = await encoder(atlasBuffer).extractChannel('alpha').png().toBuffer();
		await encoder(alphaBuffer).joinChannel([alphaBuffer, alphaBuffer]).png().toFile(alphaFile);
		options.onFileWritten?.(alphaFile);
	} else {
		await atlasPipeline.toFile(outputFile);
		options.onFileWritten?.(outputFile);
	}

	logger.info(
		`atlas: Generated ${safeAtlasFileName} (${page.width}x${page.height}, ${page.outputRects.length} sprites)`,
	);
}

function inputToCompatRect(input: InputItem, index: number): CompatNodeRect {
	const duplicatePadding = isImageResource(input.resource) && input.resource.getDuplicatePadding?.() === true;
	return {
		x: 0,
		y: 0,
		width: input.width,
		height: input.height,
		rotated: false,
		index,
		subIndex: -1,
		flags: duplicatePadding ? COMPAT_NODE_RECT_FLAGS.DUPLICATE_PADDING : 0,
		score1: 0,
		score2: 0,
		sourceKind: input.sourceKind,
	};
}

function resolvePackedRectSize(
	input: InputItem,
	width: number,
	height: number,
	rectRotated: boolean,
	clockwiseRotation: boolean,
): { width: number; height: number } {
	if (!rectRotated) return { width, height };
	if (clockwiseRotation) {
		return {
			width: input.width,
			height: input.height,
		};
	}
	return {
		width: input.height,
		height: input.width,
	};
}

function resolveDirectImageOutput(inputs: InputItem[], options: AtlasOptions): InputItem | null {
	if (!options.directSingleImageOutput || options.extractAlpha) return null;
	if (inputs.length !== 1) return null;
	const [input] = inputs;
	if (!input || input.sourceKind !== 'image' || !isImageResource(input.resource)) return null;
	if (input.resource.getDuplicatePadding?.() === true) return null;
	if (input.width !== input.originalWidth || input.height !== input.originalHeight) return null;
	const fileName = resolveImageFileName(input.resource).toLowerCase();
	if (!fileName.endsWith('.png')) return null;
	return input;
}

function resolveDirectOutputAtlasSize(
	width: number,
	height: number,
	options: AtlasOptions,
): { width: number; height: number } {
	let resolvedWidth = width;
	let resolvedHeight = height;
	if (options.square) {
		const side = Math.max(resolvedWidth, resolvedHeight);
		resolvedWidth = side;
		resolvedHeight = side;
	}
	if (options.powerOfTwo) {
		resolvedWidth = nextPow2(resolvedWidth);
		resolvedHeight = nextPow2(resolvedHeight);
	} else if (options.multipleOfFour) {
		resolvedWidth = roundUpToMultiple(resolvedWidth, 4);
		resolvedHeight = roundUpToMultiple(resolvedHeight, 4);
	}
	return { width: resolvedWidth, height: resolvedHeight };
}

async function emitDirectImageOutput(
	doc: Document,
	pkg: Package,
	allResources: PackageResource[],
	input: InputItem,
	encoder: AtlasRasterBackend | undefined,
	options: AtlasOptions,
	logger: ILogger,
	branchName: string = '',
	branchOrdinal: number = 0,
): Promise<void> {
	const atlasFileName = assertSafeOutputFileName(
		resolveAtlasOutputFileName(pkg, 0, branchName),
		'direct-output atlas filename',
	);
	const atlasSize = resolveDirectOutputAtlasSize(input.originalWidth, input.originalHeight, options);
	const atlasNode = doc.createAtlas(`atlas${resolveAtlasIndex(branchOrdinal, 0)}`);
	atlasNode.setIndex(resolveAtlasIndex(branchOrdinal, 0));
	atlasNode.setFile(atlasFileName);
	atlasNode.setWidth(atlasSize.width);
	atlasNode.setHeight(atlasSize.height);
	pkg.addAtlas(atlasNode);

	attachSpritesToAtlas(
		doc,
		pkg,
		allResources,
		[input],
		[
			{
				index: 0,
				x: 0,
				y: 0,
				width: input.originalWidth,
				height: input.originalHeight,
				rotated: false,
			},
		],
		atlasNode,
		false,
		options.publishResources,
	);

	if (!encoder || !options.outputPath || !isImageResource(input.resource) || !options.basePath) return;
	if (options.mkdir) {
		await options.mkdir(options.outputPath);
	}

	const outputFile = `${trimTrailingSlashes(options.outputPath)}/${atlasFileName}`;
	const filePath = resolveImagePath(input.resource, pkg, options.basePath);

	try {
		throwIfPublishAborted(options.signal);
		const direct = getDirectAtlasController(encoder);
		if (direct) {
			await direct.writeDirectSingleImage({
				filePath,
				handle: input.directHandle,
				resizeSvgTo: input.resizeSvgTo,
				sourceWidth: input.originalWidth,
				sourceHeight: input.originalHeight,
				atlasWidth: atlasSize.width,
				atlasHeight: atlasSize.height,
				outputFile,
				signal: options.signal,
			});
		} else if (atlasSize.width === input.originalWidth && atlasSize.height === input.originalHeight) {
			await encoder(filePath).png().toFile(outputFile);
		} else {
			const imageBuffer = await encoder(filePath).png().toBuffer();
			await encoder({
				create: {
					width: atlasSize.width,
					height: atlasSize.height,
					channels: 4 as const,
					background: { r: 0, g: 0, b: 0, alpha: 0 },
				},
			})
				.composite([{ input: imageBuffer, left: 0, top: 0 }])
				.png()
				.toFile(outputFile);
		}
		options.onFileWritten?.(outputFile);
	} catch (error) {
		if (isPublishAbortedError(error, options.signal)) throw error;
		const detail = error instanceof Error ? error.message : String(error);
		const message = `atlas: Could not write direct-output atlas "${atlasFileName}": ${detail}`;
		if (options.strictOutput) throw new Error(message, { cause: error });
		logger.warn(message);
	}
}

function getInputBranchName(input: InputItem): string {
	return (input.resource as { getBranch?(): string }).getBranch?.() ?? '';
}

function resolveAtlasIndex(branchOrdinal: number, pageIndex: number): number {
	if (branchOrdinal <= 0) return pageIndex;
	return branchOrdinal * 100 + pageIndex;
}

function resolveAtlasOutputFileName(pkg: Package, pageIndex: number, branchName: string): string {
	const suffix = branchName ? `_${branchName}` : '';
	return `${pkg.getPublishName() || pkg.getName()}_atlas${pageIndex}${suffix}.png`;
}

function resolveAtlasOverflowFileName(
	pkg: Package,
	pageIndex: number,
	overflowIndex: number,
	branchName: string,
): string {
	const suffix = branchName ? `_${branchName}` : '';
	return `${pkg.getPublishName() || pkg.getName()}_atlas${pageIndex}_${overflowIndex}${suffix}.png`;
}

function resolveStandaloneAtlasOutputFileName(
	pkg: Package,
	resource: PackInputResource,
	branchName: string,
	options: AtlasOptions,
): string {
	const baseName = `${pkg.getPublishName() || pkg.getName()}_atlas_${getPublishedItemId(resource, options.publishResources)}`;
	const suffix = branchName ? `_${branchName}` : '';
	if (isImageResource(resource) && !options.extractAlpha) {
		const rawExt = extname(resolveImageFileName(resource)).toLowerCase();
		const ext = rawExt === '.jpg' || rawExt === '.jpeg' || rawExt === '.png' ? rawExt : '.png';
		return `${baseName}${suffix}${ext}`;
	}
	return `${baseName}${suffix}.png`;
}

function resolveStandaloneAtlasSize(
	width: number,
	height: number,
	sizeMode: StandaloneAtlasGroup['sizeMode'],
	options: AtlasOptions,
): { width: number; height: number } {
	if (sizeMode === 'npot') {
		return { width, height };
	}
	if (sizeMode === 'multipleOf4') {
		return {
			width: roundUpToMultiple(width, 4),
			height: roundUpToMultiple(height, 4),
		};
	}
	return resolveDirectOutputAtlasSize(width, height, options);
}

function insertFileNameSuffix(fileName: string, suffix: string): string {
	const extension = extname(fileName);
	if (!extension) return `${fileName}${suffix}`;
	return `${fileName.slice(0, -extension.length)}${suffix}${extension}`;
}

function nextPow2(value: number): number {
	if (value <= 1) return 1;
	return 2 ** Math.ceil(Math.log2(value));
}

function roundUpToMultiple(value: number, base: number): number {
	if (value <= 0) return 0;
	return Math.ceil(value / base) * base;
}

export function sortResourcesByOrder(
	resources: PackageResource[],
	orderMap: Map<string, number>,
	inputOrderMap: Map<string, number>,
): PackageResource[] {
	const ordered = [...resources];
	ordered.sort((left, right) => {
		const leftId = left.getId();
		const rightId = right.getId();
		const leftOrder =
			leftId && orderMap.has(leftId)
				? (orderMap.get(leftId) ?? Number.MAX_SAFE_INTEGER)
				: Number.MAX_SAFE_INTEGER;
		const rightOrder =
			rightId && orderMap.has(rightId)
				? (orderMap.get(rightId) ?? Number.MAX_SAFE_INTEGER)
				: Number.MAX_SAFE_INTEGER;
		if (leftOrder !== rightOrder) return leftOrder - rightOrder;
		const leftInputOrder =
			leftId && inputOrderMap.has(leftId)
				? (inputOrderMap.get(leftId) ?? Number.MAX_SAFE_INTEGER)
				: Number.MAX_SAFE_INTEGER;
		const rightInputOrder =
			rightId && inputOrderMap.has(rightId)
				? (inputOrderMap.get(rightId) ?? Number.MAX_SAFE_INTEGER)
				: Number.MAX_SAFE_INTEGER;
		if (leftInputOrder !== rightInputOrder) return leftInputOrder - rightInputOrder;
		return (leftId ?? '').localeCompare(rightId ?? '');
	});
	return ordered;
}

function normalizeFolderPath(rawPath: string | undefined): string {
	const trimmed = (rawPath ?? '').trim().replace(/\\/g, '/');
	if (!trimmed || trimmed === '/') return '/';
	const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
	return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

function buildFolderAtlasMap(pkg: Package): Map<string, string> {
	const map = new Map<string, string>();
	for (const folder of pkg.listResourceFolders?.() ?? []) {
		const atlas = folder.atlas?.trim() ?? '';
		if (!atlas || atlas === 'default') continue;
		const key = `${folder.branch ?? ''}\u0000${normalizeFolderPath(folder.path)}`;
		map.set(key, atlas);
	}
	return map;
}

function getResourceTextureSetMode(
	resource: PackInputResource,
	folderAtlasMap: ReadonlyMap<string, string>,
	maxAtlasIndex: number,
): TextureSetMode {
	const ownMode = resource.getTextureSetMode?.()?.trim() ?? '';
	if (ownMode && ownMode !== 'default') {
		return parseTextureSetMode(ownMode, maxAtlasIndex);
	}
	if (folderAtlasMap.size > 0) {
		const branchName = (resource as { getBranch?(): string }).getBranch?.() ?? '';
		let currentPath = normalizeFolderPath(resource.getPath?.());
		while (currentPath !== '/') {
			const branchAtlas = branchName ? folderAtlasMap.get(`${branchName}\u0000${currentPath}`) : undefined;
			if (branchAtlas) return parseTextureSetMode(branchAtlas, maxAtlasIndex);
			const mainAtlas = folderAtlasMap.get(`\u0000${currentPath}`);
			if (mainAtlas) return parseTextureSetMode(mainAtlas, maxAtlasIndex);
			const parentSlash = currentPath.lastIndexOf('/', currentPath.length - 2);
			currentPath = parentSlash <= 0 ? '/' : currentPath.slice(0, parentSlash + 1);
		}
	}
	return parseTextureSetMode(ownMode, maxAtlasIndex);
}

function groupStandaloneInputs(
	doc: Document,
	pkg: Package,
	inputs: InputItem[],
	options: AtlasOptions,
): {
	autoInputs: InputItem[];
	fixedPageGroups: PagedAtlasGroup[];
	standaloneGroups: StandaloneAtlasGroup[];
	reservedPageIndexes: Set<number>;
} {
	const autoInputs: InputItem[] = [];
	const fixedInputsByPage = new Map<string, PagedAtlasGroup>();
	const standaloneGroups = new Map<string, StandaloneAtlasGroup>();
	const reservedPageIndexes = new Set<number>();
	const folderAtlasMap = buildFolderAtlasMap(pkg);
	const discoveredBranchNames = [
		...new Set(inputs.map((input) => getInputBranchName(input)).filter((branchName) => !!branchName)),
	];
	const orderedBranchNames = doc
		.getRoot()
		.listBranches()
		.filter((branchName) => discoveredBranchNames.includes(branchName));
	for (const branchName of discoveredBranchNames) {
		if (!orderedBranchNames.includes(branchName)) orderedBranchNames.push(branchName);
	}
	const branchOrdinalByName = new Map<string, number>();
	branchOrdinalByName.set('', 0);
	if (options.separatedAtlasForBranch) {
		let ordinal = 1;
		for (const branchName of orderedBranchNames) {
			branchOrdinalByName.set(branchName, ordinal++);
		}
	} else {
		for (const branchName of orderedBranchNames) {
			branchOrdinalByName.set(branchName, 0);
		}
	}

	for (const input of inputs) {
		const rawBranchName = getInputBranchName(input);
		const branchName = options.separatedAtlasForBranch ? rawBranchName : '';
		const branchOrdinal = branchOrdinalByName.get(rawBranchName) ?? 0;
		const mode = getResourceTextureSetMode(input.resource, folderAtlasMap, options.maxAtlasIndex ?? 10);
		if (mode.kind === 'standalone') {
			const resourceId = getPublishedItemId(input.resource, options.publishResources);
			const key = `${branchName}\u0000${resourceId}`;
			const existing = standaloneGroups.get(key);
			if (existing) {
				existing.inputs.push(input);
			} else {
				standaloneGroups.set(key, {
					resource: input.resource,
					branchName,
					branchOrdinal,
					sizeMode: mode.sizeMode,
					inputs: [input],
				});
			}
			continue;
		}
		if (mode.kind === 'page') {
			if (branchOrdinal === 0) reservedPageIndexes.add(mode.pageIndex);
			const key = `${branchName}\u0000${mode.pageIndex}`;
			const existing = fixedInputsByPage.get(key);
			if (existing) {
				existing.inputs.push(input);
			} else {
				fixedInputsByPage.set(key, {
					pageIndex: mode.pageIndex,
					branchName,
					branchOrdinal,
					inputs: [input],
				});
			}
			continue;
		}
		autoInputs.push(input);
	}

	return {
		autoInputs,
		fixedPageGroups: [...fixedInputsByPage.values()].sort(
			(left, right) => left.branchOrdinal - right.branchOrdinal || left.pageIndex - right.pageIndex,
		),
		standaloneGroups: [...standaloneGroups.values()].sort(
			(left, right) =>
				left.branchOrdinal - right.branchOrdinal ||
				getPublishedItemId(left.resource, options.publishResources).localeCompare(
					getPublishedItemId(right.resource, options.publishResources),
				),
		),
		reservedPageIndexes,
	};
}
