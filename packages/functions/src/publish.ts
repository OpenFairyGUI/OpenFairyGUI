import { BinaryWriter } from '@openfairygui/core/project-io';
import type {
	BinaryWriterOptions,
	Document,
	FileSystem,
	MovieClipResource,
	Package,
	ProjectType,
	Transform,
} from '@openfairygui/core';
import { atlas } from './atlas.js';
import { collectFontTexture, prepareMovieClipResource } from './atlas/inputs.js';
import type { PreparedJtaData } from './atlas/jta.js';
import { publishCodeGeneration, resolveProjectBasePath } from './codegen.js';
import {
	assertSafeOutputFileName,
	dirname,
	expandPathVariables,
	isAbsolutePathLike,
	trimTrailingSlashes,
} from './path-utils.js';
import { formatPluginError, type LoadedPlugin, shouldAbortPluginFailure } from './plugins/types.js';
import { validateLoadedPluginEntry } from './plugins/validation.js';
import { validateDocumentComponentExtensions } from './publish/component-extensions.js';
import type { PublishFileSystem } from './publish/contracts.js';
import { mapPublishWithConcurrency, throwIfPublishAborted } from './publish/concurrency.js';
import {
	preparePackagePublishContext,
	type PackagePublishContext,
	isFontResource,
	isMovieClipResource,
} from './publish/package-context.js';
import { exportPackageExternalResources, exportPackageSounds } from './publish/external-resources.js';
import {
	resolvePublishAtlasRuntimeOptions,
	resolvePublishFileName,
	resolvePublishOptions,
	type PublishOptions,
	type ResolvedPublishAtlasOptions,
	type ResolvedPublishOptions,
} from './publish/options.js';
import { collectPackageResourceReferences } from './publish/resource-references.js';
import { assertPublishableTargetProfile, getPublishTargetProfile } from './publish/target-profiles.js';
import type { CliPublishSettings, RootProjectSettings } from './shared-types.js';
import { createTransform } from './utils.js';

export * from './publish/options.js';

interface ResolvedProjectPublishConfig extends ResolvedPublishOptions {
	projectType: ProjectType;
	includeBranches: boolean;
	activeBranch: string;
	includeHighResolution: number;
	separatedAtlasForBranch: boolean;
	globalOutputPath: string;
	globalBranchOutputPath: string;
}

interface ResolvedPackagePublishPlan {
	context: PackagePublishContext;
	pkg: Package;
	projectType: ProjectType;
	outputDir?: string;
	publishName: string;
	fileName: string;
	compressed: boolean;
	fileExtension: string;
	includeBranches: boolean;
	activeBranch: string;
	includeHighResolution: number;
	separatedAtlasForBranch: boolean;
	atlas: ResolvedPublishAtlasOptions;
}

function resolveValidPlugins(plugins: LoadedPlugin[], logger: ReturnType<Document['getLogger']>): LoadedPlugin[] {
	const validated: LoadedPlugin[] = [];
	for (const plugin of plugins) {
		try {
			validated.push(validateLoadedPluginEntry(plugin));
		} catch (error) {
			const name =
				plugin && typeof plugin === 'object' && typeof plugin.name === 'string' ? plugin.name : '<unknown>';
			const message = `publish: Failed to validate plugin "${name}": ${formatPluginError(error)}`;
			if (!plugin || typeof plugin !== 'object' || shouldAbortPluginFailure(plugin)) {
				throw new Error(message, { cause: error });
			}
			logger.warn(message);
		}
	}
	return validated;
}

async function runPublishPluginHook(
	plugins: LoadedPlugin[],
	hook: 'onPublishStart' | 'onPublishEnd',
	doc: Document,
	options: PublishOptions,
): Promise<void> {
	const logger = doc.getLogger();
	const hookOptions: Readonly<PublishOptions> = Object.freeze({
		...options,
		plugins: Object.freeze([...plugins]) as LoadedPlugin[],
	});
	for (const plugin of plugins) {
		const fn = plugin.plugin[hook];
		if (typeof fn !== 'function') continue;
		try {
			await fn(doc, hookOptions);
		} catch (error) {
			const message = `publish: Plugin "${plugin.name}" ${hook} failed: ${formatPluginError(error)}`;
			if (shouldAbortPluginFailure(plugin)) throw new Error(message, { cause: error });
			logger.warn(message);
		}
	}
}

function joinPathSegments(left: string, right: string): string {
	const normalizedLeft = trimTrailingSlashes(left);
	const normalizedRight = right.replace(/^[/\\]+/, '');
	if (!normalizedLeft) return normalizedRight;
	if (!normalizedRight) return normalizedLeft;
	const separator = normalizedLeft.includes('\\') ? '\\' : '/';
	return `${normalizedLeft}${separator}${normalizedRight}`;
}

function createUnsupportedFsOperation(name: keyof FileSystem) {
	return async (): Promise<never> => {
		throw new Error(`publish: FileSystem.${name}() is not available in the publish writer adapter.`);
	};
}

function toBinaryWriterFileSystem(fs: PublishFileSystem): FileSystem {
	return {
		readFile: createUnsupportedFsOperation('readFile'),
		readFileRaw: createUnsupportedFsOperation('readFileRaw'),
		writeFile: createUnsupportedFsOperation('writeFile'),
		writeFileRaw: fs.writeFileRaw,
		mkdir: fs.mkdir,
		readdir: createUnsupportedFsOperation('readdir'),
		exists: createUnsupportedFsOperation('exists'),
		join: fs.join,
		dirname,
	};
}

function selectPublishPackages(packages: Package[], requested?: string[]): Package[] {
	if (!requested?.length) return packages;
	const names = new Set(requested);
	const unknown = [...names].filter((name) => !packages.some((pkg) => pkg.getName() === name));
	if (unknown.length > 0) throw new Error(`publish: Unknown package names: ${unknown.join(', ')}`);
	return packages.filter((pkg) => names.has(pkg.getName()));
}

/**
 * Publishes a FairyGUI project.
 *
 * Orchestrates:
 * 1. Atlas packing (MaxRects layout + optional raster compositing)
 * 2. Per-package .fui binary serialization
 * 3. File writing to the output directory
 *
 * This is the capability-injected core. Standard hosts should use
 * `publishNode()` or `publishBrowser()` through their dedicated entries.
 *
 * ```ts
 * import { NodeIO } from '@openfairygui/core/node';
 * import { publishNode } from '@openfairygui/functions/node';
 * const doc = await new NodeIO().readProject('./project.fairy');
 *
 * await publishNode({
 *   document: doc,
 *   output: './release/',
 *   compressed: true,
 *   assetsPath: './assets/',
 *   fileExtension: 'bytes',
 * });
 * ```
 */
export function publish(options: PublishOptions): Transform {
	return createTransform('publish', async (doc: Document): Promise<void> => {
		const resolveConfiguredOutputPath = (value?: string, projectBasePath?: string): string | undefined => {
			const trimmed = value?.trim();
			if (!trimmed) return undefined;
			if (isAbsolutePathLike(trimmed) || !projectBasePath) {
				return trimTrailingSlashes(trimmed);
			}
			return trimTrailingSlashes(
				options.fs ? options.fs.join(projectBasePath, trimmed) : joinPathSegments(projectBasePath, trimmed),
			);
		};

		const resolveProjectPublishConfig = (): ResolvedProjectPublishConfig => {
			const settings = (doc.getRoot().getSettings?.() ?? {}) as RootProjectSettings;
			const publishSettings: CliPublishSettings = settings.publish ?? {};
			const profile = assertPublishableTargetProfile(options.targetProjectType ?? doc.getRoot().getProjectType());
			const resolved = resolvePublishOptions(doc, {
				targetProjectType: options.targetProjectType,
				compressed: options.compressed,
				fileExtension: options.fileExtension,
				includeHighResolution: options.includeHighResolution,
				packages: options.packages,
				atlas: options.atlas,
			});
			const branchProcessing = publishSettings.branchProcessing ?? 0;
			const includeBranches = branchProcessing === 0;

			return {
				...resolved,
				projectType: profile.projectType,
				includeBranches,
				activeBranch: includeBranches ? '' : (options.branch ?? ''),
				includeHighResolution: resolved.includeHighResolution,
				separatedAtlasForBranch: includeBranches && publishSettings.seperatedAtlasForBranch === true,
				globalOutputPath: publishSettings.path?.trim() ?? '',
				globalBranchOutputPath: publishSettings.branchPath?.trim() ?? '',
			};
		};

		const resolvePackagePublishPlan = (
			pkg: Package,
			config: ResolvedProjectPublishConfig,
			projectBasePath?: string,
		): Omit<ResolvedPackagePublishPlan, 'context'> => {
			const publishName = assertSafeOutputFileName(pkg.getPublishName() || pkg.getName(), 'package publish name');
			if (config.activeBranch) {
				assertSafeOutputFileName(config.activeBranch, 'publish branch name');
			}
			const customProperties = doc.getRoot().getSettings().customProperties ?? {};
			let outputDir: string | undefined;

			if (options.output) {
				outputDir = trimTrailingSlashes(options.output);
			} else {
				const isActiveBranchPublish = !config.includeBranches && Boolean(config.activeBranch);
				const candidates: Array<string | undefined> = [];
				if (isActiveBranchPublish) {
					candidates.push(pkg.getPublishBranchPath(), config.globalBranchOutputPath);
				}
				candidates.push(pkg.getPublishPath(), config.globalOutputPath);

				for (const candidate of candidates) {
					const rawCandidate = candidate?.trim() ?? '';
					if (!rawCandidate) continue;
					const hasBranchVar = rawCandidate.includes('{branch_name}');
					const expanded = expandPathVariables(rawCandidate, {
						...customProperties,
						publish_file_name: publishName,
						branch_name: isActiveBranchPublish ? config.activeBranch : '',
					});
					const resolved = resolveConfiguredOutputPath(expanded, projectBasePath);
					if (!resolved) continue;
					outputDir =
						isActiveBranchPublish && !hasBranchVar
							? trimTrailingSlashes(
									options.fs
										? options.fs.join(resolved, config.activeBranch)
										: joinPathSegments(resolved, config.activeBranch),
								)
							: resolved;
					break;
				}
			}
			const sourceAtlas = pkg.getSourceAtlasSettings();
			const usePackageAtlas = !sourceAtlas.useGlobal;
			const profile = getPublishTargetProfile(config.projectType);
			const atlas: ResolvedPublishAtlasOptions = {
				...config.atlas,
				maxSize: options.atlas?.maxSize ?? (usePackageAtlas ? sourceAtlas.maxSize : config.atlas.maxSize),
				allowRotation: !profile.atlas.allowRotation
					? false
					: (options.atlas?.allowRotation ??
						(usePackageAtlas ? sourceAtlas.allowRotation : config.atlas.allowRotation)),
				powerOfTwo:
					options.atlas?.powerOfTwo ??
					(usePackageAtlas ? sourceAtlas.sizeOption === 'pot' : config.atlas.powerOfTwo),
				maxAtlasIndex: options.atlas?.maxAtlasIndex ?? sourceAtlas.maxIndex,
				multipleOfFour:
					options.atlas?.multipleOfFour ??
					(usePackageAtlas ? sourceAtlas.sizeOption === 'mof' : config.atlas.multipleOfFour),
				square: options.atlas?.square ?? (usePackageAtlas ? sourceAtlas.forceSquare : config.atlas.square),
				multiPage: options.atlas?.multiPage ?? (usePackageAtlas ? sourceAtlas.paging : config.atlas.multiPage),
				extractAlpha:
					profile.atlas.supportsExtractAlpha &&
					(options.atlas?.extractAlpha ??
						(usePackageAtlas || sourceAtlas.extractAlpha
							? sourceAtlas.extractAlpha
							: config.atlas.extractAlpha)),
			};

			return {
				pkg,
				projectType: config.projectType,
				outputDir,
				publishName,
				fileName: resolvePublishFileName(publishName, config.fileExtension, config.projectType),
				compressed: config.compressed,
				fileExtension: config.fileExtension,
				includeBranches: config.includeBranches,
				activeBranch: config.activeBranch,
				includeHighResolution: config.includeHighResolution,
				separatedAtlasForBranch: config.separatedAtlasForBranch,
				atlas,
			};
		};

		const createNoopPublishFs = (): PublishFileSystem => ({
			async writeFileRaw(): Promise<void> {
				// No-op for layout-only publish flows.
			},
			async mkdir(): Promise<void> {
				// No-op for layout-only publish flows.
			},
			join(...paths: string[]): string {
				return paths.join('/');
			},
		});

		const publishPackage = async (
			plan: ResolvedPackagePublishPlan,
			writerFs: FileSystem,
			packageIndex: number,
			preparedMovieClips?: ReadonlyMap<MovieClipResource, PreparedJtaData>,
		) => {
			throwIfPublishAborted(options.signal);
			if (options.fs && !plan.outputDir) {
				throw new Error(
					'publish: no output directory resolved. Provide --output, or configure global publish.path / package publishPath.',
				);
			}

			if (options.fs) {
				await options.fs.mkdir(plan.outputDir!);
				throwIfPublishAborted(options.signal);
				await exportPackageSounds(
					plan.pkg,
					plan.context,
					plan.outputDir!,
					options.basePath,
					options.fs,
					options.atlas?.readFileRaw ?? options.fs.readFileRaw,
				);
				throwIfPublishAborted(options.signal);
				await exportPackageExternalResources(
					plan.pkg,
					plan.context,
					plan.outputDir!,
					options.basePath,
					options.fs,
					options.atlas?.readFileRaw ?? options.fs.readFileRaw,
					plan.projectType,
				);
			}

			throwIfPublishAborted(options.signal);
			const atlasRuntimeOptions = resolvePublishAtlasRuntimeOptions(plan.projectType);
			await atlas({
				...plan.atlas,
				projectType: plan.projectType,
				separatedAtlasForBranch: plan.separatedAtlasForBranch,
				encoder: options.encoder,
				basePath: options.basePath,
				outputPath: options.fs ? plan.outputDir : undefined,
				mkdir: options.fs ? options.fs.mkdir : undefined,
				onFileWritten: options.atlas?.onFileWritten,
				readFileRaw: options.atlas?.readFileRaw ?? options.fs?.readFileRaw,
				strictOutput: options.fs !== undefined,
				preparedMovieClips,
				concurrency: options.concurrency,
				signal: options.signal,
				onProgress: options.onProgress,
				publishResources: new Map(
					plan.pkg
						.listResources()
						.filter((resource) => plan.context.publishedResourceIds.has(resource.getId()))
						.map((resource) => [
							resource,
							plan.context.effectiveResourceIds.get(resource.getId()) ?? resource.getId(),
						]),
				),
				packages: [plan.pkg.getName()],
				...atlasRuntimeOptions,
			})(doc);

			if (!options.fs) return;
			throwIfPublishAborted(options.signal);

			const safeFileName = assertSafeOutputFileName(plan.fileName, 'published package binary filename');
			const filePath = options.fs.join(plan.outputDir!, safeFileName);
			const bwOptions: BinaryWriterOptions = {
				compressed: plan.compressed,
				packageIndex,
				packageContext: plan.context,
				projectType: plan.projectType,
			};

			const bw = new BinaryWriter(writerFs);
			await bw.write(doc, filePath, bwOptions);

			logger.info(`publish: Written ${plan.fileName}`);
		};

		const root = doc.getRoot();
		const logger = doc.getLogger();
		const projectBasePath = resolveProjectBasePath(options.basePath) || doc.getProjectDir?.() || '';

		// Reject invalid requests before validating or invoking hooks, then include any hook changes in the plan.
		selectPublishPackages(root.listPackages(), resolveProjectPublishConfig().packages);
		const plugins = resolveValidPlugins(options.plugins ?? [], logger);
		await runPublishPluginHook(plugins, 'onPublishStart', doc, options);
		const resolved = resolveProjectPublishConfig();
		const allPackages = selectPublishPackages(root.listPackages(), resolved.packages);

		if (allPackages.length === 0) {
			logger.warn('publish: No packages to publish.');
			await runPublishPluginHook(plugins, 'onPublishEnd', doc, options);
			return;
		}

		let componentExtensions: ReturnType<typeof validateDocumentComponentExtensions>['registry'];
		if (options.componentExtensions !== undefined) {
			const validated = validateDocumentComponentExtensions(doc, allPackages, options.componentExtensions, {
				includeBranches: resolved.includeBranches,
				activeBranch: resolved.activeBranch,
			});
			if (validated.issues.length > 0) {
				const first = validated.issues[0]!;
				throw new Error(
					first.code === 'invalid_component_extension_registry'
						? `publish: Invalid component extension registry (${first.code}): ${first.message}`
						: `publish: ${first.message}`,
				);
			}
			componentExtensions = validated.registry!;
		}

		const allDocPackages = root.listPackages();
		// Build a pkgId→name map for dependency resolution
		const pkgMap = new Map<string, Package>();
		for (const p of allDocPackages) {
			pkgMap.set(p.getId(), p);
		}

		const contexts = new Map<Package, PackagePublishContext>();
		for (let pkgIdx = 0; pkgIdx < allPackages.length; pkgIdx += 1) {
			throwIfPublishAborted(options.signal);
			const pkg = allPackages[pkgIdx]!;
			// Font image dependencies must be known before selecting resources and merging branches.
			for (const font of pkg.listResources().filter(isFontResource)) {
				throwIfPublishAborted(options.signal);
				await collectFontTexture(doc, font, pkg, {
					basePath: options.basePath,
					readFileRaw: options.atlas?.readFileRaw ?? options.fs?.readFileRaw,
				});
			}
			// Compute dependency list and selected publish artifacts before atlas packing,
			// so merged-branch publishes can pack the overridden resources with main IDs.
			_computeDependencies(doc, pkg, pkgMap, {
				includeBranches: resolved.includeBranches,
				activeBranch: resolved.activeBranch,
			});
			contexts.set(
				pkg,
				await preparePackagePublishContext(pkg, options.basePath, options.encoder, {
					doc,
					projectType: resolved.projectType,
					includeBranches: resolved.includeBranches,
					activeBranch: resolved.activeBranch,
					includeHighResolution: resolved.includeHighResolution,
					concurrency: options.concurrency,
					signal: options.signal,
				}),
			);
			options.onProgress?.({
				phase: 'prepare',
				packageName: pkg.getName(),
				completed: pkgIdx + 1,
				total: allPackages.length,
			});
		}

		const plans: ResolvedPackagePublishPlan[] = allPackages.map((pkg) => ({
			...resolvePackagePublishPlan(pkg, resolved, projectBasePath),
			context: contexts.get(pkg)!,
		}));

		if (!options.fs) {
			const outputPlan = plans.find((plan) => !!plan.outputDir);
			if (outputPlan) {
				throw new Error(
					`publish: Output for package "${outputPlan.pkg.getName()}" requires a filesystem. ` +
						'Omit output and publish paths to run a layout-only transform.',
				);
			}
			logger.info(
				`publish: Layout computed for ${allPackages.length} package(s); no output directory was requested.`,
			);
			const noopWriterFs = toBinaryWriterFileSystem(createNoopPublishFs());
			for (const plan of plans) {
				await publishPackage(plan, noopWriterFs, allDocPackages.indexOf(plan.pkg));
			}
			await runPublishPluginHook(plugins, 'onPublishEnd', doc, options);
			return;
		}

		const unresolvedPlan = plans.find((plan) => !plan.outputDir);
		if (unresolvedPlan) {
			throw new Error(
				`publish: no output directory resolved for package "${unresolvedPlan.pkg.getName()}". ` +
					'Provide --output, or configure global publish.path / package publishPath.',
			);
		}

		// publishPackage starts with mkdir and loose-resource writes. Preflight the complete
		// selected MovieClip set first so a failure in a later package leaves zero output.
		const publishedMovieClips = plans.flatMap(({ pkg, context }) => {
			const { publishedResourceIds } = context;
			return pkg
				.listResources()
				.filter((resource): resource is MovieClipResource => {
					return publishedResourceIds.has(resource.getId()) && isMovieClipResource(resource);
				})
				.map((resource) => ({ pkg, resource }));
		});
		const preparedMovieClips = new Map<MovieClipResource, PreparedJtaData>();
		if (publishedMovieClips.length > 0) {
			if (!options.encoder) {
				throw new Error('publish: MovieClip output requires an encoder.');
			}
			if (!options.basePath) {
				throw new Error('publish: MovieClip output requires basePath.');
			}
			const readFileRaw = options.atlas?.readFileRaw ?? options.fs.readFileRaw;
			if (!readFileRaw) {
				throw new Error('publish: MovieClip output requires readFileRaw.');
			}

			const preparedList = await mapPublishWithConcurrency(
				publishedMovieClips,
				{ concurrency: options.concurrency, signal: options.signal },
				async ({ pkg, resource }) => ({
					resource,
					data: await prepareMovieClipResource(
						resource,
						pkg,
						options.encoder,
						options.basePath!,
						readFileRaw,
						options.signal,
					),
				}),
			);
			for (const { resource, data } of preparedList) {
				preparedMovieClips.set(resource, data);
			}
		}

		const writerFs = toBinaryWriterFileSystem(options.fs);

		for (let planIdx = 0; planIdx < plans.length; planIdx += 1) {
			throwIfPublishAborted(options.signal);
			const plan = plans[planIdx]!;
			const pkgIndex = allDocPackages.indexOf(plan.pkg);
			await publishPackage(plan, writerFs, pkgIndex, preparedMovieClips);
			options.onProgress?.({
				phase: 'binary',
				packageName: plan.pkg.getName(),
				completed: planIdx + 1,
				total: plans.length,
			});
		}

		if (options.codeGeneration !== false) {
			throwIfPublishAborted(options.signal);
			const codegenOverrides =
				typeof options.codeGeneration === 'object' && options.codeGeneration !== null
					? options.codeGeneration
					: undefined;
			const codegenResult = await publishCodeGeneration(doc, {
				basePath: options.basePath,
				fs: options.codeGenerationFs ?? options.fs,
				packages: allPackages,
				plugins,
				projectType: resolved.projectType,
				...(componentExtensions ? { componentExtensions } : {}),
				...(codegenOverrides ? { overrides: codegenOverrides } : {}),
			});
			options.onCodeGenerationResult?.(codegenResult);
		}

		const publishedTargets = [
			...new Set(plans.map((plan) => plan.outputDir).filter((value): value is string => Boolean(value))),
		];
		logger.info(
			publishedTargets.length > 0
				? `publish: Published ${allPackages.length} package(s) to ${publishedTargets.join(', ')}`
				: `publish: Published ${allPackages.length} package(s)`,
		);
		await runPublishPluginHook(plugins, 'onPublishEnd', doc, options);
	});
}

/**
 * Collect cross-package resource dependencies referenced by published resources in a package.
 * @internal
 */
function _computeDependencies(
	doc: Document,
	pkg: Package,
	pkgMap: Map<string, Package>,
	branchOptions: { includeBranches: boolean; activeBranch: string },
): void {
	const referencedPkgIds = collectPackageResourceReferences(pkg, doc, {
		exportedOnly: true,
		includeBranches: branchOptions.includeBranches,
		activeBranch: branchOptions.activeBranch,
	}).packageIds;
	const packageOrder = new Map(
		doc
			.getRoot()
			.listPackages()
			.map((entry, index) => [entry.getId(), index] as const),
	);
	for (const dep of pkg.listDependencies()) {
		pkg.removeDependency(dep);
	}

	if (referencedPkgIds.size > 0) {
		const sortedIds = [...referencedPkgIds].sort((a, b) => {
			const orderA = packageOrder.get(a) ?? Number.MAX_SAFE_INTEGER;
			const orderB = packageOrder.get(b) ?? Number.MAX_SAFE_INTEGER;
			if (orderA !== orderB) return orderA - orderB;
			return a.localeCompare(b);
		});
		for (const refId of sortedIds) {
			const depPkg = pkgMap.get(refId);
			if (depPkg) {
				pkg.addDependency(depPkg);
			}
		}
	}
}
