import type { Document } from '../document.js';
import type { ProjectDiagnostic } from '../validation.js';

export interface ProjectReadOptions {
	/**
	 * Load primary source bytes for image, sound, misc, font, movie-clip,
	 * Spine, and DragonBones resources. Disabled by default to keep normal
	 * inspection reads lightweight.
	 */
	hydrateResourceBytes?: boolean;
	/**
	 * Probe raster image files via `fs.readFileRaw()` to populate missing
	 * `<image>` width/height when `package.xml` omits `size`.
	 * Defaults to `true` for backward compatibility; set to `false` for
	 * XML/metadata-only reads with zero binary asset I/O.
	 * Skipped automatically for packages already hydrated by `hydrateResourceBytes: true`
	 * because binary hydration probes raster dimensions from the loaded bytes.
	 */
	hydrateImageSizes?: boolean;
	/**
	 * Optional package name or ID filter restricting `hydrateResourceBytes`
	 * binary loading to matching packages (including their branch variants).
	 * Other packages still read `package.xml`, `package_branch.xml`, and
	 * component XMLs so cross-package references remain intact.
	 */
	hydratePackages?: readonly string[];
	/**
	 * Maximum concurrent asynchronous filesystem reads (clamped to `1..16`; defaults to `1`).
	 * Preserves deterministic Document graph and diagnostic ordering.
	 */
	concurrency?: number;
	/**
	 * Optional abort signal checked at directory, package, component, and hydration boundaries.
	 * When aborted, both `read()` and `readDetailed()` reject with `signal.reason`.
	 */
	signal?: AbortSignal;
	/**
	 * Optional predicate that identifies fatal host/policy FileSystem errors (such as budget
	 * limits or path-allowlist denials). Matching errors immediately abort and reject from both
	 * `read()` and `readDetailed()` instead of being downgraded to non-fatal diagnostics.
	 */
	shouldAbortOnError?: (error: unknown) => boolean;
}

export interface ProjectReadResult {
	document: Document | null;
	diagnostics: ProjectDiagnostic[];
	complete: boolean;
}

/** In-memory serialization hints attached to an image's identity, not project protocol fields. */
export interface ProjectImageWriteHints {
	/** Omit inferred dimensions from package.xml while retaining them on the image resource. */
	omitPackageSize?: boolean;
	/**
	 * Insert after an unhinted resource in the same package/branch; an empty afterId appends.
	 * Images sharing an anchor sort by finite weight, then resource ID.
	 */
	packageOrder?: { afterId: string; weight: number };
}

export type ProjectSettingKey = 'publish' | 'common' | 'adaptation' | 'customProperties' | 'i18n';

/**
 * Explicit dirty-file filter for incremental project persistence.
 * When passed via `ProjectWriteOptions.incremental` (or `ProjectWriter.writeIncremental()`),
 * full package output planning, target collision checks, XML assertions, and stale-path
 * protection still run over the entire `Document`, while storage writes are restricted to
 * the selected dirty files and folders.
 */
export interface ProjectIncrementalWritePlan {
	/** Write the root `.fairy` descriptor file. */
	writeProjectFile?: boolean;
	/** Settings keys whose JSON files should be written (or unlinked when undefined for optional settings). */
	dirtySettings?: readonly ProjectSettingKey[];
	/** Newly added root `assets_<branch>` directories to create. */
	dirtyRootBranches?: readonly string[];
	/**
	 * Dirty package descriptor branches keyed by package ID.
	 * Use `''` for main `package.xml` and a non-empty branch name for `package_branch.xml`.
	 */
	dirtyPackageDescriptors?: Readonly<Record<string, readonly string[]>>;
	/** Dirty resource folders to create (`mkdir`), keyed by package ID. */
	dirtyResourceFolders?: Readonly<Record<string, readonly { branch: string; path: string }[]>>;
	/** Dirty resource IDs per package ID whose component XML or binary asset should be written. */
	dirtyResources?: Readonly<Record<string, readonly string[]>>;
}

export interface ProjectWriteOptions {
	/**
	 * Previous package-controlled files to remove only after every new project file
	 * has been written successfully. Paths are package-relative by construction;
	 * arbitrary filesystem paths are deliberately not accepted.
	 */
	staleSourceFiles?: readonly ProjectSourceFile[];
	/** Empty resource directories to remove after replacement files are written. */
	staleResourceFolders?: readonly ProjectResourceFolder[];
	/** Removed package-branch and root-branch directories to remove after their controlled contents. */
	staleBranchDirectories?: readonly ProjectBranchDirectory[];
	/**
	 * Optional incremental dirty-file filter. Preserves full planning, collision checks,
	 * XML assertions, and stale-path protection while writing only dirty entries.
	 */
	incremental?: ProjectIncrementalWritePlan;
	/**
	 * Maximum concurrent file writes within a package/branch after parent directories exist
	 * (clamped to `1..16`; defaults to `1`).
	 */
	concurrency?: number;
}

/** Identifies one package-controlled file without exposing a filesystem path. */
export interface ProjectSourceFile {
	packageName: string;
	branch: string;
	path: string;
	fileName: string;
}

/** Identifies one package-controlled resource directory. */
export interface ProjectResourceFolder {
	packageName: string;
	branch: string;
	path: string;
}

/** Identifies either a root branch directory or one package directory below it. */
export interface ProjectBranchDirectory {
	branch: string;
	packageName?: string;
}

/** Identifies one component XML resource to write via `ProjectWriter.writeComponents()`. */
export interface ProjectComponentWriteSelector {
	packageId: string;
	componentResourceId: string;
}
