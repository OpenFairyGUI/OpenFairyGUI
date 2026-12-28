import { GComponent } from '../properties/g-component.js';
import { formatFairyProjectType } from '../project-types.js';
import { assertLabelInputXmlSupported } from './display-object-xml-instance-writer.js';
import { ProjectIOError } from './errors.js';
import type { Document } from '../document.js';
import type { Component } from '../properties/component.js';
import type { ImageResource } from '../properties/image-resource.js';
import type { Package, PackageResourceFolder } from '../properties/package.js';
import { resourceFolderName, resourceFolderParentPath } from '../utils/resource-folder.js';
import { renderXmlAttrs } from '../utils/xml-utils.js';
import { writeComponent } from './component-xml-writer.js';
import { assertDisplayObjectGearXmlValues } from './display-object-xml-behaviors-writer.js';
import { mapWithBoundedConcurrency, normalizeIoConcurrency } from './bounded-concurrency.js';
import type { FileSystem } from './file-system.js';
import type {
	ProjectBranchDirectory,
	ProjectComponentWriteSelector,
	ProjectImageWriteHints,
	ProjectIncrementalWritePlan,
	ProjectResourceFolder,
	ProjectSettingKey,
	ProjectSourceFile,
	ProjectWriteOptions,
} from './project-io-contracts.js';
import { PROJECT_XML_PROTOCOL, writeXmlAttr } from './project-xml-protocol.js';
import { formatProjectInt32List, normalizeProjectInt32 } from './project-xml-writer-utils.js';

export type {
	ProjectBranchDirectory,
	ProjectComponentWriteSelector,
	ProjectImageWriteHints,
	ProjectIncrementalWritePlan,
	ProjectResourceFolder,
	ProjectSettingKey,
	ProjectSourceFile,
	ProjectWriteOptions,
} from './project-io-contracts.js';

type PackageResource = ReturnType<Package['listResources']>[number];

interface BranchOutputPlan {
	branch: string;
	directory: string;
	descriptorPath: string;
	folders: Array<{ folder: PackageResourceFolder; relativePath: string; targetPath: string }>;
	resources: Array<{ resource: PackageResource; relativePath: string; targetPath: string }>;
	orderedResources: PackageResource[];
}

interface PackageOutputPlan {
	package: Package;
	branches: BranchOutputPlan[];
}

type WritableResource = PackageResource & {
	getId?(): string;
	getPath?(): string;
	getBranch?(): string;
	getBranchItemIds?(): string[];
	getExported?(): boolean;
	getFavorite?(): boolean;
};

type WritableImageResource = WritableResource & {
	getFileName?(): string;
	getWidth?(): number;
	getHeight?(): number;
	getTextureSetMode?(): string;
	getQualityOption?(): string;
	getQuality?(): number;
	getScaleOption?(): number;
	getScale9Grid?(): [number, number, number, number] | null;
	getTileGridIndice?(): number;
	getSmoothing?(): boolean;
	getDuplicatePadding?(): boolean;
	getDisableTrim?(): boolean;
};

type WritableFontResource = WritableResource & {
	getFileName?(): string;
	getTextureId?(): string;
	getRenderMode?(): string;
	getSamplePointSize?(): number;
};

type WritableMovieClipResource = WritableResource & {
	getFileName?(): string;
	getTextureSetMode?(): string;
	getSmoothing?(): boolean;
};

type WritableFileResource = WritableResource & {
	getFile?(): string;
};

type WritableSourceDataResource = WritableResource & {
	getSourceData?(): {
		getData(): Uint8Array | null;
	} | null;
};

type WritableSkeletonResource = WritableFileResource & {
	getWidth?(): number;
	getHeight?(): number;
	getRequireIds?(): string[];
	getAtlasNames?(): string[];
	getAnchorX?(): number;
	getAnchorY?(): number;
};

type WritableComponent = Component & {
	getPath?(): string;
};

const imageWriteHints = new WeakMap<ImageResource, ProjectImageWriteHints>();

function compareResourceIdSequence(a: string, b: string): number {
	const left = a.toLowerCase();
	const right = b.toLowerCase();
	if (left.length !== right.length) return left.length - right.length;
	return left.localeCompare(right);
}

export class ProjectWriter {
	private readonly _fs: FileSystem;

	/** Replaces hints for every subsequent write of this image, including another Writer instance. */
	static setImageWriteHints(resource: ImageResource, hints: ProjectImageWriteHints): void {
		if (
			hints.packageOrder &&
			(typeof hints.packageOrder.afterId !== 'string' || !Number.isFinite(hints.packageOrder.weight))
		) {
			throw new TypeError('Image package order requires a string afterId and finite weight.');
		}
		if (hints.omitPackageSize === true || hints.packageOrder)
			imageWriteHints.set(resource, {
				omitPackageSize: hints.omitPackageSize,
				packageOrder: hints.packageOrder && { ...hints.packageOrder },
			});
		else imageWriteHints.delete(resource);
	}

	constructor(fs: FileSystem) {
		this._fs = fs;
	}

	async writeIncremental(
		doc: Document,
		projectPath: string,
		incremental: ProjectIncrementalWritePlan,
		options: Omit<ProjectWriteOptions, 'incremental'> = {},
	): Promise<void> {
		return this.write(doc, projectPath, { ...options, incremental });
	}

	async write(doc: Document, projectPath: string, options: ProjectWriteOptions = {}): Promise<void> {
		const fs = this._fs;
		const root = doc.getRoot();
		const basePath = fs.dirname(projectPath);
		const incremental = options.incremental;
		const currentSourceFilePaths = new Set<string>();
		const currentResourceFolderPaths = new Set<string>();
		const currentBranchDirectoryPaths = new Set<string>();
		const staleSourceFilePaths = new Set(
			(options.staleSourceFiles ?? []).map((source) => this._projectSourceFilePath(basePath, source)),
		);
		const staleBranchDirectoryPaths = new Set(
			(options.staleBranchDirectories ?? []).map((directory) =>
				this._projectBranchDirectoryPath(basePath, directory),
			),
		);
		if (staleBranchDirectoryPaths.size > 0 && !fs.rmdir) {
			throw new ProjectIOError('Project branch cleanup requires a FileSystem.rmdir() implementation.');
		}
		const packagePlans = root.listPackages().map((pkg) => this._buildPackageOutputPlan(pkg, basePath));
		for (const plan of packagePlans) {
			this._assertPackageOutputTargets(plan);
			const pkg = plan.package;
			for (const component of pkg.listComponents()) {
				for (const child of component.listChildren()) {
					assertDisplayObjectGearXmlValues(child);
					if (child instanceof GComponent)
						assertLabelInputXmlSupported(child.getInstanceLabelInputSettings());
				}
			}
		}
		for (const branchName of root.listBranches()) {
			this._assertSafePathSegment(branchName, 'branch name');
			currentBranchDirectoryPaths.add(fs.join(basePath, `assets_${branchName}`));
		}
		// Always register full project live paths so stale cleanups never remove untouched active files/folders.
		for (const plan of packagePlans) {
			const [main, ...branches] = plan.branches;
			currentSourceFilePaths.add(main.descriptorPath);
			this._collectBranchCurrentPaths(main, currentSourceFilePaths, currentResourceFolderPaths);
			for (const branch of branches) {
				currentBranchDirectoryPaths.add(branch.directory);
				currentSourceFilePaths.add(branch.descriptorPath);
				this._collectBranchCurrentPaths(branch, currentSourceFilePaths, currentResourceFolderPaths);
			}
		}

		const settings = root.getSettings?.() ?? {};
		const settingsPath = fs.join(basePath, 'settings');
		const dirtySettingKeys = incremental ? new Set<ProjectSettingKey>(incremental.dirtySettings ?? []) : null;
		const staleOptionalSettings: string[] = [];
		for (const [fileName, key] of [
			['CustomProperties.json', 'customProperties'],
			['i18n.json', 'i18n'],
		] as const) {
			if (dirtySettingKeys && !dirtySettingKeys.has(key)) continue;
			const filePath = fs.join(settingsPath, fileName);
			if (settings[key] === undefined && (await fs.exists(filePath))) staleOptionalSettings.push(filePath);
		}
		if (staleOptionalSettings.length > 0 && !fs.unlink) {
			throw new ProjectIOError('Project settings cleanup requires a FileSystem.unlink() implementation.');
		}

		// 1. Write .fairy file
		if (!incremental || incremental.writeProjectFile === true) {
			const fairyXml =
				`<?xml version="1.0" encoding="utf-8"?>\n` +
				`<projectDescription${renderXmlAttrs({
					id: root.getProjectId(),
					type: this._projectTypeName(root.getProjectType()),
					version: root.getVersion() || '3.0',
				})}/>\n`;
			await fs.writeFile(projectPath, fairyXml);
		}

		// 2. Write settings
		const settingFiles: ReadonlyArray<readonly [string, ProjectSettingKey]> = [
			['Publish.json', 'publish'],
			['Common.json', 'common'],
			['Adaptation.json', 'adaptation'],
			['CustomProperties.json', 'customProperties'],
			['i18n.json', 'i18n'],
		];
		const settingsToWrite = settingFiles.filter(
			([, key]) => (!dirtySettingKeys || dirtySettingKeys.has(key)) && Boolean(settings[key]),
		);
		if (!incremental || settingsToWrite.length > 0) {
			await fs.mkdir(settingsPath);
			for (const [fileName, key] of settingsToWrite) {
				await fs.writeFile(fs.join(settingsPath, fileName), JSON.stringify(settings[key], null, '\t'));
			}
		}
		for (const filePath of staleOptionalSettings) await fs.unlink!(filePath);

		// 3. Write packages
		const assetsPath = fs.join(basePath, 'assets');
		if (!incremental) {
			await fs.mkdir(assetsPath);
			for (const branchName of root.listBranches()) {
				await fs.mkdir(fs.join(basePath, `assets_${branchName}`));
			}
		} else {
			for (const branchName of incremental.dirtyRootBranches ?? []) {
				this._assertSafePathSegment(branchName, 'branch name');
				await fs.mkdir(fs.join(basePath, `assets_${branchName}`));
			}
		}
		const concurrency = normalizeIoConcurrency(options.concurrency);
		for (const plan of packagePlans) {
			await this._writePackage(plan, concurrency, incremental);
		}

		await this._removeStaleSourceFiles(currentSourceFilePaths, staleSourceFilePaths);
		await this._removeStaleResourceFolders(
			currentResourceFolderPaths,
			new Set(
				(options.staleResourceFolders ?? []).map((folder) => this._projectResourceFolderPath(basePath, folder)),
			),
		);
		await this._removeStaleBranchDirectories(currentBranchDirectoryPaths, staleBranchDirectoryPaths);
	}

	/**
	 * Write only the selected component XML files using the exact same package output planning,
	 * branch path resolution, target-collision checks, and XML assertions as `write()`.
	 * Does not modify `.fairy`, `settings/*.json`, `package.xml`, `package_branch.xml`, or binary assets.
	 */
	async writeComponents(
		doc: Document,
		projectPath: string,
		selectors: readonly ProjectComponentWriteSelector[],
	): Promise<string[]> {
		const fs = this._fs;
		if (!Array.isArray(selectors) || selectors.length === 0) {
			throw new ProjectIOError('ProjectWriter.writeComponents requires at least one component selector.');
		}
		const basePath = fs.dirname(projectPath);
		const packages = doc.getRoot().listPackages();
		const plansByPackageId = new Map<string, PackageOutputPlan>();
		const seenKeys = new Set<string>();
		const targets: Array<{
			component: Component;
			directory: string;
			relativePath: string;
			targetPath: string;
		}> = [];

		for (const selector of selectors) {
			if (
				!selector ||
				typeof selector.packageId !== 'string' ||
				!selector.packageId ||
				typeof selector.componentResourceId !== 'string' ||
				!selector.componentResourceId
			) {
				throw new ProjectIOError(
					'ProjectWriter.writeComponents requires non-empty packageId and componentResourceId strings.',
				);
			}
			const key = `${selector.packageId}\0${selector.componentResourceId}`;
			if (seenKeys.has(key)) {
				throw new ProjectIOError(
					`Duplicate component selector "${selector.packageId}/${selector.componentResourceId}".`,
				);
			}
			seenKeys.add(key);

			let plan = plansByPackageId.get(selector.packageId);
			if (!plan) {
				const matchedPackages = packages.filter((pkg) => pkg.getId() === selector.packageId);
				if (matchedPackages.length !== 1) {
					throw new ProjectIOError(
						matchedPackages.length > 1
							? `Package "${selector.packageId}" is ambiguous.`
							: `Package "${selector.packageId}" was not found.`,
					);
				}
				plan = this._buildPackageOutputPlan(matchedPackages[0]!, basePath);
				this._assertPackageOutputTargets(plan);
				plansByPackageId.set(selector.packageId, plan);
			}

			const matchedComponents: Array<{
				component: Component;
				directory: string;
				relativePath: string;
				targetPath: string;
			}> = [];
			for (const branch of plan.branches) {
				for (const entry of branch.resources) {
					if (
						entry.resource.propertyType === 'Component' &&
						entry.resource.getId() === selector.componentResourceId
					) {
						matchedComponents.push({
							component: entry.resource,
							directory: branch.directory,
							relativePath: entry.relativePath,
							targetPath: entry.targetPath,
						});
					}
				}
			}
			if (matchedComponents.length !== 1) {
				throw new ProjectIOError(
					matchedComponents.length > 1
						? `Component "${selector.packageId}/${selector.componentResourceId}" is ambiguous.`
						: `Component "${selector.packageId}/${selector.componentResourceId}" was not found.`,
				);
			}
			const resolved = matchedComponents[0]!;
			for (const child of resolved.component.listChildren()) {
				assertDisplayObjectGearXmlValues(child);
				if (child instanceof GComponent) {
					assertLabelInputXmlSupported(child.getInstanceLabelInputSettings());
				}
			}
			targets.push(resolved);
		}

		const writtenPaths: string[] = [];
		for (const target of targets) {
			await writeComponent(fs, target.component, target.directory, target.relativePath);
			writtenPaths.push(target.targetPath);
		}
		return writtenPaths;
	}

	private _collectBranchCurrentPaths(
		plan: BranchOutputPlan,
		currentSourceFilePaths: Set<string>,
		currentResourceFolderPaths: Set<string>,
	): void {
		for (const { targetPath } of plan.folders) {
			currentResourceFolderPaths.add(targetPath);
		}
		for (const { targetPath } of plan.resources) {
			if (targetPath) currentSourceFilePaths.add(targetPath);
		}
	}

	private async _writePackage(
		plan: PackageOutputPlan,
		concurrency = 1,
		incremental?: ProjectIncrementalWritePlan,
	): Promise<void> {
		const fs = this._fs;
		const pkg = plan.package;
		const pkgId = pkg.getId();
		const dirtyDescriptors = incremental ? new Set(incremental.dirtyPackageDescriptors?.[pkgId] ?? []) : null;
		const dirtyFolders = incremental
			? new Set(
					(incremental.dirtyResourceFolders?.[pkgId] ?? []).map(
						(folder) => `${folder.branch}\0${folder.path}`,
					),
				)
			: null;
		const dirtyResources = incremental ? new Set(incremental.dirtyResources?.[pkgId] ?? []) : null;
		const [main, ...branches] = plan.branches;

		const shouldWriteMainDescriptor = !dirtyDescriptors || dirtyDescriptors.has('');
		const mainFoldersToCreate = dirtyFolders
			? main.folders.filter(({ folder }) => dirtyFolders.has(`\0${folder.path}`))
			: main.folders;
		const mainResourcesToWrite = dirtyResources
			? main.resources.filter(({ resource }) => dirtyResources.has(resource.getId()))
			: main.resources;

		if (shouldWriteMainDescriptor || mainFoldersToCreate.length > 0 || mainResourcesToWrite.length > 0) {
			await fs.mkdir(main.directory);
		}
		if (shouldWriteMainDescriptor) {
			const publishName = pkg.getPublishName() || pkg.getName();
			const publishPath = pkg.getPublishPath();
			const publishBranchPath = pkg.getPublishBranchPath();
			const publishPackageCount = pkg.getPublishPackageCount();
			const genCode = pkg.getGenCode();
			const codePath = pkg.getCodePath();
			const packageDescriptionAttrs: Record<string, unknown> = {};
			writeXmlAttr(packageDescriptionAttrs, PROJECT_XML_PROTOCOL.packageDescription.attrs.id, pkg.getId());
			const packageBranchNames = pkg.listBranchNames();
			writeXmlAttr(
				packageDescriptionAttrs,
				PROJECT_XML_PROTOCOL.packageDescription.attrs.branchNames,
				packageBranchNames.length > 0 ? JSON.stringify(packageBranchNames) : undefined,
			);
			if (
				pkg.listResources().some((resource) => (resource as WritableResource).getFavorite?.()) ||
				pkg.listResourceFolders().some((folder) => folder.favorite)
			) {
				writeXmlAttr(
					packageDescriptionAttrs,
					PROJECT_XML_PROTOCOL.packageDescription.attrs.hasFavorites,
					'true',
				);
			}
			const compressPNG = pkg.getCompressPNG();
			if (compressPNG !== null) {
				writeXmlAttr(
					packageDescriptionAttrs,
					PROJECT_XML_PROTOCOL.packageDescription.attrs.compressPNG,
					compressPNG ? 'true' : 'false',
				);
			}
			const jpegQuality = pkg.getJpegQuality();
			if (jpegQuality !== null) {
				writeXmlAttr(
					packageDescriptionAttrs,
					PROJECT_XML_PROTOCOL.packageDescription.attrs.jpegQuality,
					String(jpegQuality),
				);
			}
			const publishAttrs: Record<string, unknown> = {};
			writeXmlAttr(publishAttrs, PROJECT_XML_PROTOCOL.packagePublish.attrs.name, publishName);
			writeXmlAttr(publishAttrs, PROJECT_XML_PROTOCOL.packagePublish.attrs.path, publishPath || undefined);
			writeXmlAttr(
				publishAttrs,
				PROJECT_XML_PROTOCOL.packagePublish.attrs.branchPath,
				publishBranchPath || undefined,
			);
			writeXmlAttr(
				publishAttrs,
				PROJECT_XML_PROTOCOL.packagePublish.attrs.packageCount,
				publishPackageCount > 0 ? publishPackageCount : undefined,
			);
			writeXmlAttr(publishAttrs, PROJECT_XML_PROTOCOL.packagePublish.attrs.genCode, genCode ? 'true' : undefined);
			writeXmlAttr(publishAttrs, PROJECT_XML_PROTOCOL.packagePublish.attrs.codePath, codePath || undefined);
			const sourceAtlasSettings = pkg.getSourceAtlasSettings();
			if (!sourceAtlasSettings.useGlobal) {
				writeXmlAttr(
					publishAttrs,
					PROJECT_XML_PROTOCOL.packagePublish.attrs.maxAtlasSize,
					String(sourceAtlasSettings.maxSize),
				);
				writeXmlAttr(
					publishAttrs,
					PROJECT_XML_PROTOCOL.packagePublish.attrs.sizeOption,
					sourceAtlasSettings.sizeOption,
				);
				writeXmlAttr(
					publishAttrs,
					PROJECT_XML_PROTOCOL.packagePublish.attrs.square,
					sourceAtlasSettings.forceSquare ? 'true' : 'false',
				);
				writeXmlAttr(
					publishAttrs,
					PROJECT_XML_PROTOCOL.packagePublish.attrs.rotation,
					sourceAtlasSettings.allowRotation ? 'true' : 'false',
				);
				writeXmlAttr(
					publishAttrs,
					PROJECT_XML_PROTOCOL.packagePublish.attrs.multiPage,
					sourceAtlasSettings.paging ? 'true' : 'false',
				);
			}
			writeXmlAttr(
				publishAttrs,
				PROJECT_XML_PROTOCOL.packagePublish.attrs.extractAlpha,
				sourceAtlasSettings.extractAlpha ? 'true' : undefined,
			);
			writeXmlAttr(
				publishAttrs,
				PROJECT_XML_PROTOCOL.packagePublish.attrs.maxAtlasIndex,
				sourceAtlasSettings.maxIndex === 10 ? undefined : String(sourceAtlasSettings.maxIndex),
			);
			writeXmlAttr(
				publishAttrs,
				PROJECT_XML_PROTOCOL.packagePublish.attrs.excluded,
				sourceAtlasSettings.excludedResourceIds.length > 0
					? sourceAtlasSettings.excludedResourceIds.join(',')
					: undefined,
			);
			const publishAtlases = [...sourceAtlasSettings.atlases]
				.sort((left, right) => left.index - right.index)
				.map((atlas) => {
					const attrs: Record<string, unknown> = {};
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packagePublishAtlas.attrs.name, atlas.name || undefined);
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packagePublishAtlas.attrs.index, String(atlas.index));
					writeXmlAttr(
						attrs,
						PROJECT_XML_PROTOCOL.packagePublishAtlas.attrs.compression,
						atlas.compression ? 'true' : undefined,
					);
					return attrs;
				});
			if (publishAtlases.length > 0) {
				publishAttrs.atlas = publishAtlases;
			}
			await fs.writeFile(
				main.descriptorPath,
				this._renderPackageDescriptionXml(
					packageDescriptionAttrs,
					main.folders.map(({ folder }) => folder),
					main.orderedResources,
					publishAttrs,
				),
			);
		}
		if (mainFoldersToCreate.length > 0 || mainResourcesToWrite.length > 0) {
			await this._writeBranchContents(main, mainFoldersToCreate, mainResourcesToWrite, concurrency);
		}
		for (const branch of branches) {
			const shouldWriteBranchDescriptor = !dirtyDescriptors || dirtyDescriptors.has(branch.branch);
			const branchFoldersToCreate = dirtyFolders
				? branch.folders.filter(({ folder }) => dirtyFolders.has(`${branch.branch}\0${folder.path}`))
				: branch.folders;
			const branchResourcesToWrite = dirtyResources
				? branch.resources.filter(({ resource }) => dirtyResources.has(resource.getId()))
				: branch.resources;
			if (
				!shouldWriteBranchDescriptor &&
				branchFoldersToCreate.length === 0 &&
				branchResourcesToWrite.length === 0
			) {
				continue;
			}
			await fs.mkdir(branch.directory);
			if (shouldWriteBranchDescriptor) {
				await fs.writeFile(
					branch.descriptorPath,
					this._renderBranchDescriptionXml(
						branch.folders.map(({ folder }) => folder),
						branch.orderedResources,
					),
				);
			}
			if (branchFoldersToCreate.length > 0 || branchResourcesToWrite.length > 0) {
				await this._writeBranchContents(branch, branchFoldersToCreate, branchResourcesToWrite, concurrency);
			}
		}
	}

	private async _writeBranchContents(
		plan: BranchOutputPlan,
		foldersToCreate: BranchOutputPlan['folders'],
		resourcesToWrite: BranchOutputPlan['resources'],
		concurrency = 1,
	): Promise<void> {
		const fs = this._fs;
		for (const { targetPath } of foldersToCreate) {
			await fs.mkdir(targetPath);
		}
		const componentItems: Array<{ resource: Component; relativePath: string; targetPath: string }> = [];
		const binaryItems: Array<{ data: Uint8Array; targetPath: string }> = [];
		for (const { resource, relativePath, targetPath } of resourcesToWrite) {
			if (resource.propertyType === 'Component') {
				componentItems.push({ resource, relativePath, targetPath });
				continue;
			}
			if (!targetPath) continue;
			const data = (resource as WritableSourceDataResource).getSourceData?.()?.getData();
			if (!data) continue;
			binaryItems.push({ data, targetPath });
		}

		if (concurrency <= 1) {
			for (const { resource, relativePath } of componentItems) {
				await writeComponent(fs, resource, plan.directory, relativePath);
			}
			for (const { data, targetPath } of binaryItems) {
				await fs.mkdir(fs.dirname(targetPath));
				await fs.writeFileRaw(targetPath, new Uint8Array(data));
			}
			return;
		}

		// Pre-create all unique parent directories serially so concurrent file writes never race on mkdir.
		const parentDirs = new Set<string>();
		for (const { targetPath } of componentItems) parentDirs.add(fs.dirname(targetPath));
		for (const { targetPath } of binaryItems) parentDirs.add(fs.dirname(targetPath));
		for (const dir of parentDirs) {
			await fs.mkdir(dir);
		}

		await mapWithBoundedConcurrency(componentItems, concurrency, async ({ resource, relativePath }) => {
			await writeComponent(fs, resource, plan.directory, relativePath, { skipMkdir: true });
		});
		await mapWithBoundedConcurrency(binaryItems, concurrency, async ({ data, targetPath }) => {
			await fs.writeFileRaw(targetPath, new Uint8Array(data));
		});
	}

	private async _stalePaths(currentPaths: Set<string>, stalePaths: Set<string>): Promise<string[]> {
		const fs = this._fs;
		const identity = async (path: string): Promise<string> =>
			fs.resolvePath && (await fs.exists(path)) ? fs.resolvePath(path) : path;
		const current = new Set(await Promise.all([...currentPaths].map(identity)));
		const candidates: string[] = [];
		for (const path of stalePaths) {
			if (!current.has(await identity(path))) candidates.push(path);
		}
		return candidates;
	}

	private async _removeStaleSourceFiles(
		currentSourceFilePaths: Set<string>,
		staleSourceFilePaths: Set<string>,
	): Promise<void> {
		const fs = this._fs;
		const candidates = await this._stalePaths(currentSourceFilePaths, staleSourceFilePaths);
		if (candidates.length === 0) return;
		if (!fs.unlink) {
			throw new ProjectIOError('Project source cleanup requires a FileSystem.unlink() implementation.');
		}
		for (const filePath of candidates) {
			if (!(await fs.exists(filePath))) continue;
			await fs.unlink(filePath);
		}
	}

	private async _removeStaleResourceFolders(
		currentResourceFolderPaths: Set<string>,
		staleResourceFolderPaths: Set<string>,
	): Promise<void> {
		const candidates = (await this._stalePaths(currentResourceFolderPaths, staleResourceFolderPaths)).sort(
			(left, right) => right.length - left.length,
		);
		if (candidates.length === 0) return;
		if (!this._fs.rmdir) {
			throw new ProjectIOError('Project resource folder cleanup requires a FileSystem.rmdir() implementation.');
		}
		for (const folderPath of candidates) {
			if (!(await this._fs.exists(folderPath))) continue;
			await this._fs.rmdir(folderPath);
		}
	}

	private async _removeStaleBranchDirectories(
		currentBranchDirectoryPaths: Set<string>,
		staleBranchDirectoryPaths: Set<string>,
	): Promise<void> {
		const candidates = (await this._stalePaths(currentBranchDirectoryPaths, staleBranchDirectoryPaths)).sort(
			(left, right) => right.length - left.length,
		);
		for (const directoryPath of candidates) {
			if (!(await this._fs.exists(directoryPath))) continue;
			await this._fs.rmdir!(directoryPath);
		}
	}

	private _buildPackageOutputPlan(pkg: Package, basePath: string): PackageOutputPlan {
		this._assertSafePathSegment(pkg.getName(), 'package name');
		const resourcesByBranch = new Map<string, PackageResource[]>();
		const foldersByBranch = new Map<string, PackageResourceFolder[]>();
		for (const resource of pkg.listResources()) {
			const branchName = (resource as WritableResource).getBranch?.() ?? '';
			const bucket = resourcesByBranch.get(branchName) ?? [];
			bucket.push(resource);
			resourcesByBranch.set(branchName, bucket);
		}
		for (const folder of pkg.listResourceFolders()) {
			const bucket = foldersByBranch.get(folder.branch) ?? [];
			bucket.push(folder);
			foldersByBranch.set(folder.branch, bucket);
		}

		const branches: BranchOutputPlan[] = [];
		for (const branch of new Set([
			'',
			...pkg.listBranchNames(),
			...resourcesByBranch.keys(),
			...foldersByBranch.keys(),
		])) {
			if (branch) this._assertSafePathSegment(branch, 'branch name');
			const directory = this._fs.join(basePath, branch ? 'assets_' + branch : 'assets', pkg.getName());
			const resources = resourcesByBranch.get(branch) ?? [];
			branches.push({
				branch,
				directory,
				descriptorPath: this._fs.join(directory, branch ? 'package_branch.xml' : 'package.xml'),
				orderedResources: this._orderedPackageResources(resources, pkg.getPreserveResourceOrder()),
				folders: (foldersByBranch.get(branch) ?? []).map((folder) => {
					const relativePath = this._normalizeSourceRelativePath(folder.path);
					return { folder, relativePath, targetPath: this._fs.join(directory, relativePath) };
				}),
				resources: resources.map((resource) => {
					const relativePath =
						resource.propertyType === 'Component'
							? this._componentSourceRelativePath(resource)
							: this._resourceSourceRelativePath(
									resource as WritableResource,
									this._resourceFileName(resource as WritableResource),
								);
					return {
						resource,
						relativePath,
						targetPath: relativePath ? this._fs.join(directory, relativePath) : '',
					};
				}),
			});
		}
		return { package: pkg, branches };
	}

	private _assertPackageOutputTargets(plan: PackageOutputPlan): void {
		const pkg = plan.package;
		for (const branch of plan.branches) {
			const targets = new Map<string, string>([[branch.descriptorPath, 'package descriptor']]);
			for (const { folder, relativePath: target, targetPath } of branch.folders) {
				if (!target)
					throw new ProjectIOError(
						`Package "${pkg.getName()}" cannot declare the resource root as a folder.`,
					);
				const previous = targets.get(targetPath);
				if (previous)
					throw new ProjectIOError(
						`Package "${pkg.getName()}" output "${target}" conflicts with ${previous}.`,
					);
				targets.set(targetPath, `resource folder "${folder.path}"`);
			}
			for (const { resource, relativePath: target, targetPath } of branch.resources) {
				if (!target) continue;
				const previous = targets.get(targetPath);
				if (previous)
					throw new ProjectIOError(
						`Package "${pkg.getName()}" output "${target}" conflicts with ${previous}.`,
					);
				targets.set(targetPath, `resource "${resource.getId() ?? resource.getName()}"`);
			}
		}
	}

	private _projectSourceFilePath(basePath: string, source: ProjectSourceFile): string {
		this._assertSafePathSegment(source.packageName, 'stale source package name');
		if (source.branch) this._assertSafePathSegment(source.branch, 'stale source branch name');
		this._assertSafePathSegment(source.fileName, 'stale source file name');
		const relativePath = this._normalizeSourceRelativePath(
			[source.path, source.fileName].filter(Boolean).join('/'),
		);
		const assetRoot = source.branch ? `assets_${source.branch}` : 'assets';
		return this._fs.join(basePath, assetRoot, source.packageName, relativePath);
	}

	private _projectResourceFolderPath(basePath: string, folder: ProjectResourceFolder): string {
		this._assertSafePathSegment(folder.packageName, 'resource folder package name');
		if (folder.branch) this._assertSafePathSegment(folder.branch, 'resource folder branch name');
		const relativePath = this._normalizeSourceRelativePath(folder.path);
		const assetRoot = folder.branch ? `assets_${folder.branch}` : 'assets';
		return this._fs.join(basePath, assetRoot, folder.packageName, relativePath);
	}

	private _projectBranchDirectoryPath(basePath: string, directory: ProjectBranchDirectory): string {
		this._assertSafePathSegment(directory.branch, 'stale branch name');
		const branchRoot = this._fs.join(basePath, `assets_${directory.branch}`);
		if (!directory.packageName) return branchRoot;
		this._assertSafePathSegment(directory.packageName, 'stale branch package name');
		return this._fs.join(branchRoot, directory.packageName);
	}

	private _resourceSourceRelativePath(resource: WritableResource, fileName: string): string {
		if (!fileName) return '';
		this._assertSafePathSegment(fileName, 'resource file name');
		const resourcePath = resource.getPath?.() ?? '/';
		const normalizedPath = resourcePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
		return this._normalizeSourceRelativePath([normalizedPath, fileName].filter(Boolean).join('/'));
	}

	private _componentSourceRelativePath(component: Component): string {
		const typedComponent = component as WritableComponent;
		const name = component.getName();
		this._assertSafePathSegment(name, 'component name');
		const componentPath = typedComponent.getPath?.() ?? '/';
		return this._normalizeSourceRelativePath([componentPath, `${name}.xml`].filter(Boolean).join('/'));
	}

	private _assertSafePathSegment(value: string, label: string): void {
		if (
			!value ||
			value.trim() !== value ||
			value === '.' ||
			value === '..' ||
			/[\\/:]/.test(value) ||
			/[. ]$/.test(value) ||
			/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(value)
		) {
			throw new ProjectIOError(`Invalid ${label} "${value}".`);
		}
	}

	private _normalizeSourceRelativePath(value: string): string {
		const segments = value.replace(/\\/g, '/').split('/').filter(Boolean);
		if (segments.some((segment) => segment === '.' || segment === '..' || segment.includes(':'))) {
			throw new ProjectIOError(`Invalid project source path "${value}".`);
		}
		return segments.join('/');
	}

	private _renderPackageDescriptionXml(
		packageDescriptionAttrs: Record<string, unknown>,
		folders: PackageResourceFolder[],
		resources: PackageResource[],
		publishAttrs: Record<string, unknown>,
	): string {
		const publishNodeAttrs = Object.fromEntries(Object.entries(publishAttrs).filter(([key]) => key !== 'atlas'));
		const lines = [
			'<?xml version="1.0" encoding="utf-8"?>',
			`<packageDescription${renderXmlAttrs(packageDescriptionAttrs)}>`,
			'  <resources>',
			...this._renderPackageResourceFolderLines(folders, '    '),
			...this._renderPackageResourceLines(resources, '    '),
			'  </resources>',
			`  <publish${renderXmlAttrs(publishNodeAttrs)}>`,
		];
		const publishAtlases = Array.isArray(publishAttrs.atlas)
			? (publishAttrs.atlas as Record<string, unknown>[])
			: [];
		for (const atlasAttrs of publishAtlases) {
			lines.push(`    <atlas${renderXmlAttrs(atlasAttrs)}/>`);
		}
		lines.push('  </publish>');
		lines.push('</packageDescription>');
		return `${lines.join('\n')}\n`;
	}

	private _renderBranchDescriptionXml(folders: PackageResourceFolder[], resources: PackageResource[]): string {
		const lines = [
			'<?xml version="1.0" encoding="utf-8"?>',
			'<branchDescription>',
			'  <resources>',
			...this._renderPackageResourceFolderLines(folders, '    '),
			...this._renderPackageResourceLines(resources, '    '),
			'  </resources>',
			'</branchDescription>',
		];
		return `${lines.join('\n')}\n`;
	}

	private _renderPackageResourceFolderLines(folders: PackageResourceFolder[], indent: string): string[] {
		return [...folders]
			.filter((folder) => folder.favorite || folder.atlas)
			.sort((left, right) => left.path.localeCompare(right.path))
			.map((folder) => {
				const attrs: Record<string, unknown> = {};
				const id = folder.branch ? `/:${folder.branch}${folder.path}` : folder.path;
				writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageResourceFolder.attrs.id, id);
				writeXmlAttr(
					attrs,
					PROJECT_XML_PROTOCOL.packageResourceFolder.attrs.name,
					resourceFolderName(folder.path),
				);
				writeXmlAttr(
					attrs,
					PROJECT_XML_PROTOCOL.packageResourceFolder.attrs.path,
					resourceFolderParentPath(folder.path),
				);
				if (folder.favorite)
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageResourceFolder.attrs.favorite, 'true');
				if (folder.atlas)
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageResourceFolder.attrs.atlas, folder.atlas);
				return `${indent}<folder${renderXmlAttrs(attrs)}/>`;
			});
	}

	private _renderPackageResourceLines(resources: PackageResource[], indent: string): string[] {
		return resources
			.map((resource) => {
				const serialized = this._serializePackageResourceEntry(resource);
				if (!serialized) return null;
				return `${indent}<${serialized.tagName}${renderXmlAttrs(serialized.attrs)}/>`;
			})
			.filter((line): line is string => !!line);
	}

	private _orderedPackageResources(resources: PackageResource[], preserveResourceOrder: boolean): PackageResource[] {
		const original = preserveResourceOrder
			? [...resources]
			: [...resources].sort((a, b) =>
					compareResourceIdSequence(
						(a as WritableResource).getId?.() ?? '',
						(b as WritableResource).getId?.() ?? '',
					),
				);
		const orderOf = (resource: PackageResource) =>
			resource.propertyType === 'ImageResource' ? imageWriteHints.get(resource)?.packageOrder : undefined;
		const anchors = new Set(original.filter((resource) => !orderOf(resource)).map((resource) => resource.getId()));
		const resourcesAfter = new Map<string, Array<{ resource: PackageResource; weight: number }>>();
		const trailing: Array<{ resource: PackageResource; weight: number }> = [];

		for (const resource of original) {
			const order = orderOf(resource);
			if (!order) continue;
			const { afterId, weight } = order;
			if (afterId) {
				if (!anchors.has(afterId))
					throw new ProjectIOError(
						`Invalid image package order anchor "${afterId}" for "${resource.getId()}".`,
					);
				const bucket = resourcesAfter.get(afterId) ?? [];
				bucket.push({ resource, weight });
				resourcesAfter.set(afterId, bucket);
				continue;
			}
			trailing.push({ resource, weight });
		}

		const result: PackageResource[] = [];
		for (const resource of original) {
			if (orderOf(resource)) continue;
			result.push(resource);
			const id = (resource as WritableResource).getId?.() ?? '';
			const bucket = resourcesAfter.get(id) ?? [];
			bucket.sort(
				(a, b) =>
					a.weight - b.weight ||
					compareResourceIdSequence(
						(a.resource as WritableResource).getId?.() ?? '',
						(b.resource as WritableResource).getId?.() ?? '',
					),
			);
			for (const entry of bucket) {
				result.push(entry.resource);
			}
		}

		trailing.sort(
			(a, b) =>
				a.weight - b.weight ||
				compareResourceIdSequence(
					(a.resource as WritableResource).getId?.() ?? '',
					(b.resource as WritableResource).getId?.() ?? '',
				),
		);
		for (const entry of trailing) {
			result.push(entry.resource);
		}

		return result;
	}

	private _serializePackageResourceEntry(
		resource: PackageResource,
	): { tagName: string; attrs: Record<string, unknown> } | null {
		const serialized = this._serializePackageResources([resource]);
		const [tagName, entries] = Object.entries(serialized)[0] ?? [];
		if (!tagName || !entries || entries.length === 0) return null;
		return { tagName, attrs: entries[0] as Record<string, unknown> };
	}

	private _serializePackageResources(packageResources: PackageResource[]): Record<string, unknown[]> {
		const resources: Record<string, unknown[]> = {};

		for (const res of packageResources) {
			const tagName = this._resourceTag(res.propertyType as string);
			if (!tagName) continue;

			const typedRes = res as WritableResource;
			const attrs: Record<string, unknown> = {};
			writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageResource.attrs.id, typedRes.getId?.() ?? '');
			writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageResource.attrs.name, this._resourceFileName(res));
			writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageResource.attrs.path, typedRes.getPath?.() ?? '/');
			if (typedRes.getExported?.())
				writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageResource.attrs.exported, 'true');
			if (typedRes.getFavorite?.())
				writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageResource.attrs.favorite, 'true');

			// Image-specific
			if (res.propertyType === 'ImageResource') {
				const imgRes = res as WritableImageResource;
				const textureSetMode = imgRes.getTextureSetMode?.() ?? '';
				if (textureSetMode && textureSetMode !== 'default')
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageImageResource.attrs.atlas, textureSetMode);
				const scaleOpt = imgRes.getScaleOption?.() ?? 0;
				if (scaleOpt === 1) {
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageImageResource.attrs.scale, '9grid');
					const g = imgRes.getScale9Grid?.();
					if (g)
						writeXmlAttr(
							attrs,
							PROJECT_XML_PROTOCOL.packageImageResource.attrs.scale9grid,
							formatProjectInt32List(g, 'image scale9grid'),
						);
				} else if (scaleOpt === 2) {
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageImageResource.attrs.scale, 'tile');
				}
				if (imageWriteHints.get(res)?.omitPackageSize !== true) {
					const width = normalizeProjectInt32(imgRes.getWidth?.() ?? 0, 'image width');
					if (width !== 0)
						writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageImageResource.attrs.width, String(width));
					const height = normalizeProjectInt32(imgRes.getHeight?.() ?? 0, 'image height');
					if (height !== 0)
						writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageImageResource.attrs.height, String(height));
				}
				const gridTile = normalizeProjectInt32(imgRes.getTileGridIndice?.() ?? 0, 'image tileGridIndice');
				if (gridTile !== 0)
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageImageResource.attrs.gridTile, String(gridTile));
				const qualityOption = imgRes.getQualityOption?.() ?? '';
				if (qualityOption && qualityOption !== 'default')
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageImageResource.attrs.qualityOption, qualityOption);
				if (qualityOption === 'custom') {
					writeXmlAttr(
						attrs,
						PROJECT_XML_PROTOCOL.packageImageResource.attrs.quality,
						String(normalizeProjectInt32(imgRes.getQuality?.() ?? 80, 'image quality')),
					);
				}
				if (imgRes.getDuplicatePadding?.())
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageImageResource.attrs.duplicatePadding, 'true');
				if (imgRes.getDisableTrim?.())
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageImageResource.attrs.disableTrim, 'true');
				if (imgRes.getSmoothing?.() === false)
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageImageResource.attrs.smoothing, 'false');
			}

			// Font-specific: texture reference
			if (res.propertyType === 'FontResource') {
				const fontRes = res as WritableFontResource;
				const texture = fontRes.getTextureId?.() ?? '';
				if (texture) writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageFontResource.attrs.texture, texture);
				const renderMode = fontRes.getRenderMode?.() ?? '';
				if (renderMode)
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageFontResource.attrs.renderMode, renderMode);
				const samplePointSize = normalizeProjectInt32(
					fontRes.getSamplePointSize?.() ?? 0,
					'font samplePointSize',
				);
				if (samplePointSize !== 0)
					writeXmlAttr(
						attrs,
						PROJECT_XML_PROTOCOL.packageFontResource.attrs.samplePointSize,
						String(samplePointSize),
					);
			}

			if (res.propertyType === 'MovieClipResource') {
				const movieClipRes = res as WritableMovieClipResource;
				const textureSetMode = movieClipRes.getTextureSetMode?.() ?? '';
				if (textureSetMode && textureSetMode !== 'default')
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageMovieClipResource.attrs.atlas, textureSetMode);
				if (movieClipRes.getSmoothing?.() === false)
					writeXmlAttr(attrs, PROJECT_XML_PROTOCOL.packageMovieClipResource.attrs.smoothing, 'false');
			}

			if (res.propertyType === 'SpineResource' || res.propertyType === 'DragonBonesResource') {
				const skeletonRes = res as WritableSkeletonResource;
				writeXmlAttr(
					attrs,
					PROJECT_XML_PROTOCOL.packageSkeletonResource.attrs.width,
					String(skeletonRes.getWidth?.() ?? 0),
				);
				writeXmlAttr(
					attrs,
					PROJECT_XML_PROTOCOL.packageSkeletonResource.attrs.height,
					String(skeletonRes.getHeight?.() ?? 0),
				);
				writeXmlAttr(
					attrs,
					PROJECT_XML_PROTOCOL.packageSkeletonResource.attrs.require,
					(skeletonRes.getRequireIds?.() ?? []).join(',') || undefined,
				);
				writeXmlAttr(
					attrs,
					PROJECT_XML_PROTOCOL.packageSkeletonResource.attrs.atlasNames,
					(skeletonRes.getAtlasNames?.() ?? []).join(','),
				);
				writeXmlAttr(
					attrs,
					PROJECT_XML_PROTOCOL.packageSkeletonResource.attrs.anchor,
					`${skeletonRes.getAnchorX?.() ?? 0},${skeletonRes.getAnchorY?.() ?? 0}`,
				);
			}

			if (!resources[tagName]) resources[tagName] = [];
			(resources[tagName] as Record<string, unknown>[]).push(attrs);
		}

		return resources;
	}

	private _resourceTag(propertyType: string): string | null {
		const map: Record<string, string> = {
			ImageResource: 'image',
			Component: 'component',
			MiscResource: 'misc',
			SoundResource: 'sound',
			FontResource: 'font',
			MovieClipResource: 'movieclip',
			SwfResource: 'swf',
			SpineResource: 'spine',
			DragonBonesResource: 'dragonbones',
		};
		return map[propertyType] ?? null;
	}

	private _resourceFileName(res: WritableResource): string {
		const name = res.getName?.() ?? '';
		const type = res.propertyType as string;
		if (type === 'Component') return name + '.xml';
		if (type === 'ImageResource') {
			const fileName = (res as WritableImageResource).getFileName?.() ?? '';
			if (fileName) return fileName;
		}
		if (
			type === 'SoundResource' ||
			type === 'MiscResource' ||
			type === 'SwfResource' ||
			type === 'SpineResource' ||
			type === 'DragonBonesResource'
		) {
			const fileName = (res as WritableFileResource).getFile?.() ?? '';
			if (fileName) return fileName;
		}
		if (type === 'FontResource') {
			const fileName = (res as WritableFontResource).getFileName?.() ?? '';
			if (fileName) return fileName;
		}
		if (type === 'MovieClipResource') {
			const fileName = (res as WritableMovieClipResource).getFileName?.() ?? '';
			if (fileName) return fileName;
			return `${name}.jta`;
		}
		// For other types the name usually includes the extension already (stored from original)
		return name;
	}

	private _projectTypeName(type: number): string {
		const name = formatFairyProjectType(type);
		if (name === undefined) throw new ProjectIOError(`Unsupported project type "${type}".`);
		return name;
	}
}
