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
	 * Maximum concurrent asynchronous file writes per branch (clamped to `1..16`; defaults to `1`).
	 * Unique parent directories are pre-created serially before concurrent file writes.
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
