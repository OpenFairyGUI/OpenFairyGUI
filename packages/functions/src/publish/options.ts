import type { Document, ProjectType, UamComponentExtensionRegistryInput } from '@openfairygui/core';
import type { AtlasOptions } from '../atlas.js';
import type { PublishCodeGenerationOverrides, PublishCodeGenerationResult } from '../codegen-settings.js';
import type { LoadedPlugin } from '../plugins/types.js';
import type { CliPublishSettings, RootProjectSettings } from '../shared-types.js';
import type { AtlasRasterBackend, PublishFileSystem } from './contracts.js';
import type { PublishProgressEvent } from './concurrency.js';
import {
	assertPublishableTargetProfile,
	getPublishTargetProfile,
	type PublishTargetProfile,
} from './target-profiles.js';

export interface PublishOptions {
	/**
	 * Output directory override for published files (.fui + atlas PNGs).
	 * When omitted, publish uses package-level or project-level publish paths.
	 */
	output?: string;

	/**
	 * Compress the binary data with zlib raw deflate. Default: false.
	 */
	compressed?: boolean;

	/**
	 * File extension for the binary output. Default: 'fui'.
	 * Unity projects typically use 'bytes'.
	 */
	fileExtension?: string;

	/**
	 * Override the `Publish.json` `includeHighResolution` bitmask (`0..7`: 1=2x, 2=3x, 4=4x).
	 * When omitted, publish uses `Publish.json`'s `includeHighResolution` (default `0`).
	 */
	includeHighResolution?: number;

	/**
	 * Raster backend for atlas image compositing.
	 * Required when a filesystem-backed publish has packable resources.
	 * Without a filesystem, publish remains an explicit layout-only transform.
	 */
	encoder?: AtlasRasterBackend;

	/**
	 * Base path for reading source images (project assets root).
	 * Required when encoder is provided.
	 */
	basePath?: string;

	/**
	 * Atlas packing options.
	 */
	atlas?: Omit<AtlasOptions, 'encoder' | 'basePath' | 'outputPath' | 'publishResources'>;

	/**
	 * Filter which packages to publish by name. If not set, all packages are published.
	 */
	packages?: string[];

	/**
	 * FileSystem abstraction for writing output files.
	 * Required for actual file output. Calling publish with a resolved output
	 * directory but no filesystem is rejected; omit output entirely for a
	 * layout-only transform.
	 */
	fs?: PublishFileSystem;

	/**
	 * Active branch name used when branchProcessing is "主干合并活跃分支".
	 * Empty or omitted means publishing the main branch.
	 */
	branch?: string;

	/**
	 * Publish hooks supplied by the host adapter.
	 *
	 * Node adapters load project plugins. Browser adapters pass an empty list.
	 */
	plugins?: LoadedPlugin[];

	/**
	 * Run generic code generation after runtime artifacts. Default: true.
	 * Pass an object to enable code generation with explicit non-destructive overrides.
	 */
	codeGeneration?: boolean | PublishCodeGenerationOverrides;

	/**
	 * Optional dedicated filesystem used exclusively for code generation output
	 * (for example, to enforce explicit staging-directory containment).
	 */
	codeGenerationFs?: PublishFileSystem;

	/**
	 * Optional callback receiving the structured result of `publishCodeGeneration()`.
	 */
	onCodeGenerationResult?: (result: PublishCodeGenerationResult) => void;

	/**
	 * Optional target project type override for this publish run.
	 * When omitted, publish uses the Document root's persisted projectType without mutating it.
	 */
	targetProjectType?: ProjectType;

	/**
	 * Optional host-injected custom component extension registry validated before emitting artifacts.
	 */
	componentExtensions?: UamComponentExtensionRegistryInput;

	/**
	 * Optional bounded concurrency (1..8) for sprite/JTA preprocessing. Defaults to 1.
	 */
	concurrency?: number;

	/**
	 * Optional abort signal checked at package, sprite, atlas, binary, and codegen boundaries.
	 */
	signal?: AbortSignal;

	/**
	 * Optional monotonic progress callback across publish phases.
	 */
	onProgress?: (event: PublishProgressEvent) => void;
}

export interface ResolvedPublishAtlasOptions
	extends Pick<
		AtlasOptions,
		| 'maxSize'
		| 'fast'
		| 'allowRotation'
		| 'padding'
		| 'powerOfTwo'
		| 'maxAtlasIndex'
		| 'multipleOfFour'
		| 'square'
		| 'multiPage'
		| 'trimImage'
		| 'extractAlpha'
	> {}

export interface ResolvePublishOptionsOverrides {
	/** Select a target profile between direct overrides and persisted project settings. */
	targetProjectType?: number;
	compressed?: boolean;
	fileExtension?: string;
	includeHighResolution?: number;
	packages?: string[];
	atlas?: Partial<ResolvedPublishAtlasOptions>;
}

export interface ResolvedPublishOptions {
	compressed: boolean;
	fileExtension: string;
	includeHighResolution: number;
	packages?: string[];
	atlas: ResolvedPublishAtlasOptions;
}

const MAX_INCLUDE_HIGH_RESOLUTION_MASK = 7;

function assertValidIncludeHighResolution(value: number): number {
	if (!Number.isInteger(value) || value < 0 || value > MAX_INCLUDE_HIGH_RESOLUTION_MASK) {
		throw new Error(
			`publish: includeHighResolution must be an integer bitmask between 0 and ${MAX_INCLUDE_HIGH_RESOLUTION_MASK} (received ${String(value)}).`,
		);
	}
	return value;
}

function resolveDefaultPublishFileExtension(
	profile: PublishTargetProfile,
	publishSettings: CliPublishSettings,
	explicitTargetOverride: boolean,
): string {
	if (!profile.binary.allowCustomExtension) {
		return profile.binary.defaultExtension;
	}
	if (explicitTargetOverride) {
		return profile.binary.defaultExtension;
	}
	return publishSettings.fileExtension || profile.binary.defaultExtension;
}

export interface PublishAtlasRuntimeOptions {
	preserveInputOrderOnTie: boolean;
	directSingleImageOutput: boolean;
}

export function resolvePublishAtlasRuntimeOptions(target: number | string): PublishAtlasRuntimeOptions {
	if (typeof target === 'number') {
		const profile = getPublishTargetProfile(target);
		return {
			preserveInputOrderOnTie: profile.atlas.preserveInputOrderOnTie,
			directSingleImageOutput: profile.atlas.directSingleImageOutput,
		};
	}
	return {
		preserveInputOrderOnTie: target === 'fui',
		directSingleImageOutput: target === 'bytes',
	};
}

export function resolvePublishFileName(publishName: string, fileExtension: string, projectType?: number): string {
	const suffix =
		projectType !== undefined
			? (() => {
					const profile = getPublishTargetProfile(projectType);
					return profile.binary.packageFileSuffix && fileExtension === profile.binary.defaultExtension
						? profile.binary.packageFileSuffix
						: '';
				})()
			: fileExtension === 'bytes'
				? '_fui'
				: '';
	return `${publishName}${suffix}.${fileExtension}`;
}

/**
 * Resolve publish defaults from the document's project settings.
 *
 * This keeps the editor-aligned publish rules reusable across environments,
 * while callers still provide environment-specific concerns such as fs/encoder/basePath.
 */
export function resolvePublishOptions(
	doc: Document,
	overrides: ResolvePublishOptionsOverrides = {},
): ResolvedPublishOptions {
	const root = doc.getRoot();
	const settings = (root.getSettings?.() ?? {}) as RootProjectSettings;
	const publishSettings: CliPublishSettings = settings.publish ?? {};
	const atlasSetting = publishSettings.atlasSetting ?? {};
	const projectType = overrides.targetProjectType ?? root.getProjectType();
	const profile = assertPublishableTargetProfile(projectType);

	const fileExtension =
		overrides.fileExtension ??
		resolveDefaultPublishFileExtension(profile, publishSettings, overrides.targetProjectType !== undefined);

	const runtimeRejectsCompression = profile.binary.compression === 'forbidden';
	if (runtimeRejectsCompression && overrides.compressed === true) {
		throw new Error('publish: The selected target runtime does not support compressed package data.');
	}
	const compressed = runtimeRejectsCompression
		? false
		: (overrides.compressed ?? publishSettings.compressDesc ?? false);
	const includeHighResolution =
		overrides.includeHighResolution !== undefined
			? assertValidIncludeHighResolution(overrides.includeHighResolution)
			: (publishSettings.includeHighResolution ?? 0);

	const atlasOptions: ResolvedPublishAtlasOptions = {
		maxSize: overrides.atlas?.maxSize ?? atlasSetting.maxSize ?? 2048,
		fast: overrides.atlas?.fast ?? atlasSetting.fast ?? true,
		allowRotation: !profile.atlas.allowRotation
			? false
			: (overrides.atlas?.allowRotation ?? atlasSetting.allowRotation ?? false),
		padding: overrides.atlas?.padding ?? atlasSetting.padding ?? 2,
		powerOfTwo: overrides.atlas?.powerOfTwo ?? atlasSetting.sizeOption === 'pot',
		maxAtlasIndex: overrides.atlas?.maxAtlasIndex ?? 10,
		multipleOfFour: overrides.atlas?.multipleOfFour ?? atlasSetting.sizeOption === 'mof',
		square: overrides.atlas?.square ?? atlasSetting.forceSquare ?? false,
		multiPage: overrides.atlas?.multiPage ?? atlasSetting.paging ?? true,
		trimImage: overrides.atlas?.trimImage ?? atlasSetting.trimImage ?? false,
		extractAlpha:
			profile.atlas.supportsExtractAlpha && (overrides.atlas?.extractAlpha ?? atlasSetting.extractAlpha ?? false),
	};

	return {
		compressed,
		fileExtension,
		includeHighResolution,
		packages: overrides.packages,
		atlas: atlasOptions,
	};
}
