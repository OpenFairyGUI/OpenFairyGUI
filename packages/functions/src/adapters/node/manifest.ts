import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
	formatFairyProjectType,
	isSafeManifestBaseUrl,
	isSafeManifestRelativePath,
	validateProjectManifest,
	type ProjectDiagnostic,
	type ProjectManifestFileObject,
	type ProjectManifestFileRole,
	type ProjectManifestGeneratorInfo,
	type ProjectManifestPackageSummary,
	type ProjectManifestV1,
	type ProjectValidationReport,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { validateProjectNode } from './validate.js';

export type ProjectManifestErrorCode =
	| 'manifest_invalid_argument'
	| 'manifest_project_not_found'
	| 'manifest_multiple_projects'
	| 'manifest_unsafe_path'
	| 'manifest_symlink_rejected'
	| 'manifest_path_collision'
	| 'manifest_validation_failed'
	| 'manifest_incomplete_assets'
	| 'manifest_output_write_failed';

export class ProjectManifestError extends Error {
	public readonly code: ProjectManifestErrorCode;

	public constructor(code: ProjectManifestErrorCode, message: string) {
		super(message);
		this.name = 'ProjectManifestError';
		this.code = code;
	}
}

export interface GenerateProjectManifestNodeOptions {
	/**
	 * Destination path for `manifest.json`.
	 * - Omit (`undefined`) to default to `<project-root>/manifest.json` when `!dryRun`.
	 * - Pass `null` (or `dryRun: true`) to skip writing to disk.
	 */
	outputPath?: string | null;
	/** Relative base URL written to `manifest.baseUrl` (default: `"./"`). */
	baseUrl?: string;
	/** Override `manifest.name` (defaults to `.fairy` filename stem). */
	name?: string;
	/** Compute lowercase SHA-256 digests for every file (default: `true`). */
	hash?: boolean;
	/** Treat incomplete project validation as a failure rather than writing (default: `false`). */
	strict?: boolean;
	/** Compute manifest and validation without writing any file (default: `false`). */
	dryRun?: boolean;
	/** Omit `manifest.generator` for CLI-version-independent deterministic output (default: `false`). */
	omitGenerator?: boolean;
	/** Optional generator metadata when `omitGenerator` is false. */
	generator?: ProjectManifestGeneratorInfo;
}

export interface ProjectManifestValidationSummary {
	ran: true;
	status: ProjectValidationReport['status'];
	errorCount: number;
	warningCount: number;
	diagnostics: ProjectDiagnostic[];
}

export interface GenerateProjectManifestNodeResult {
	outputPath: string | null;
	written: boolean;
	dryRun: boolean;
	fairyPath: string;
	fileCount: number;
	totalBytes: number;
	hashed: boolean;
	packages: ProjectManifestPackageSummary[];
	validation: ProjectManifestValidationSummary;
	manifest: ProjectManifestV1;
}

const EXCLUDED_DIR_NAMES = new Set(['.git', '.svn', '.hg', '.objs', 'node_modules', '__MACOSX', 'local']);
const EXCLUDED_FILE_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

function compareCodePoint(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

async function assertNoSymlink(filePath: string): Promise<import('node:fs').Stats> {
	const stat = await fs.lstat(filePath);
	if (stat.isSymbolicLink()) {
		throw new ProjectManifestError(
			'manifest_symlink_rejected',
			`Symbolic links are not permitted in FairyGUI projects: ${filePath}`,
		);
	}
	return stat;
}

async function resolveProjectRootAndFairy(
	inputPath: string,
): Promise<{ projectRoot: string; fairyAbsPath: string; fairyFileName: string }> {
	const absInput = path.resolve(inputPath);
	let stat: import('node:fs').Stats;
	try {
		stat = await assertNoSymlink(absInput);
	} catch (error) {
		if (error instanceof ProjectManifestError) throw error;
		throw new ProjectManifestError(
			'manifest_project_not_found',
			`Project path does not exist or is unreadable: ${absInput}`,
		);
	}

	if (stat.isFile()) {
		if (!absInput.toLowerCase().endsWith('.fairy')) {
			throw new ProjectManifestError(
				'manifest_project_not_found',
				`Expected a .fairy file or project directory, got: ${absInput}`,
			);
		}
		return {
			projectRoot: path.dirname(absInput),
			fairyAbsPath: absInput,
			fairyFileName: path.basename(absInput),
		};
	}

	if (!stat.isDirectory()) {
		throw new ProjectManifestError(
			'manifest_project_not_found',
			`Expected a .fairy file or project directory, got: ${absInput}`,
		);
	}

	const entries = await fs.readdir(absInput, { withFileTypes: true });
	const fairyEntries: string[] = [];
	for (const entry of entries) {
		if (!entry.name.toLowerCase().endsWith('.fairy')) continue;
		const fullPath = path.join(absInput, entry.name);
		const entryStat = await assertNoSymlink(fullPath);
		if (entryStat.isFile()) fairyEntries.push(entry.name);
	}
	fairyEntries.sort(compareCodePoint);

	if (fairyEntries.length === 0) {
		throw new ProjectManifestError(
			'manifest_project_not_found',
			`No .fairy project file found in directory: ${absInput}`,
		);
	}
	if (fairyEntries.length > 1) {
		throw new ProjectManifestError(
			'manifest_multiple_projects',
			`Multiple .fairy files found in "${absInput}" (${fairyEntries.join(', ')}); pass an explicit .fairy path.`,
		);
	}

	return {
		projectRoot: absInput,
		fairyAbsPath: path.join(absInput, fairyEntries[0]!),
		fairyFileName: fairyEntries[0]!,
	};
}

function isSafeBranchDirName(dirName: string): boolean {
	if (!dirName.startsWith('assets_')) return false;
	const branch = dirName.slice('assets_'.length);
	return branch.length > 0 && !branch.includes('/') && !branch.includes('\\') && branch !== '.' && branch !== '..';
}

async function collectFilesRecursively(
	projectRoot: string,
	dirAbsPath: string,
	roleForFile: (relativePosixPath: string) => ProjectManifestFileRole,
	excludeAbsPathLower: string | null,
	hashEnabled: boolean,
	seenLowerPaths: Map<string, string>,
	out: ProjectManifestFileObject[],
): Promise<void> {
	await assertNoSymlink(dirAbsPath);
	const entries = await fs.readdir(dirAbsPath, { withFileTypes: true });
	entries.sort((left, right) => compareCodePoint(left.name, right.name));

	for (const entry of entries) {
		const absPath = path.join(dirAbsPath, entry.name);
		const stat = await assertNoSymlink(absPath);
		if (stat.isDirectory()) {
			if (EXCLUDED_DIR_NAMES.has(entry.name)) continue;
			await collectFilesRecursively(
				projectRoot,
				absPath,
				roleForFile,
				excludeAbsPathLower,
				hashEnabled,
				seenLowerPaths,
				out,
			);
			continue;
		}
		if (!stat.isFile()) continue;
		if (EXCLUDED_FILE_NAMES.has(entry.name)) continue;
		if (excludeAbsPathLower && absPath.toLowerCase() === excludeAbsPathLower) continue;

		const relPosix = path.relative(projectRoot, absPath).split(path.sep).join('/');
		if (!isSafeManifestRelativePath(relPosix)) {
			throw new ProjectManifestError('manifest_unsafe_path', `Unsafe project relative path: "${relPosix}".`);
		}
		const lower = relPosix.toLowerCase();
		const existing = seenLowerPaths.get(lower);
		if (existing !== undefined) {
			throw new ProjectManifestError(
				'manifest_path_collision',
				`Case-insensitive path collision between "${existing}" and "${relPosix}".`,
			);
		}
		seenLowerPaths.set(lower, relPosix);

		const bytes = await fs.readFile(absPath);
		const record: ProjectManifestFileObject = {
			path: relPosix,
			bytes: bytes.byteLength,
			role: roleForFile(relPosix),
		};
		if (hashEnabled) {
			record.sha256 = createHash('sha256').update(bytes).digest('hex');
		}
		out.push(record);
	}
}

async function writeAtomicJsonFile(outputPath: string, content: string): Promise<void> {
	const absOutput = path.resolve(outputPath);
	const parentDir = path.dirname(absOutput);
	try {
		await fs.mkdir(parentDir, { recursive: true });
		await assertNoSymlink(parentDir);
		try {
			await assertNoSymlink(absOutput);
		} catch (error) {
			if (error instanceof ProjectManifestError) throw error;
			const code = (error as NodeJS.ErrnoException | null)?.code;
			if (code !== 'ENOENT') throw error;
		}
		const tempPath = path.join(parentDir, `.${path.basename(absOutput)}.${randomUUID()}.tmp`);
		try {
			await fs.writeFile(tempPath, content, 'utf8');
			await fs.rename(tempPath, absOutput);
		} catch (writeError) {
			await fs.rm(tempPath, { force: true }).catch(() => undefined);
			throw writeError;
		}
	} catch (error) {
		if (error instanceof ProjectManifestError) throw error;
		throw new ProjectManifestError(
			'manifest_output_write_failed',
			`Failed to write manifest to "${absOutput}": ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

/**
 * Generate a canonical, semantically scoped `ProjectManifestV1` for a local FairyGUI project.
 * Enforces the repository-wide no-symlink policy, detects case-insensitive path collisions,
 * validates the project read-only, and writes atomically when permitted.
 */
export async function generateProjectManifestNode(
	projectPath: string,
	options: GenerateProjectManifestNodeOptions = {},
): Promise<GenerateProjectManifestNodeResult> {
	const baseUrl = options.baseUrl ?? './';
	if (!isSafeManifestBaseUrl(baseUrl)) {
		throw new ProjectManifestError(
			'manifest_invalid_argument',
			`Invalid --base-url "${baseUrl}": must be a safe URL or relative path without embedded credentials.`,
		);
	}
	if (options.name !== undefined && options.name.trim().length === 0) {
		throw new ProjectManifestError('manifest_invalid_argument', 'Manifest --name must be a non-empty string.');
	}

	const hashEnabled = options.hash ?? true;
	const dryRun = options.dryRun ?? false;
	const strict = options.strict ?? false;
	const omitGenerator = options.omitGenerator ?? false;

	const { projectRoot, fairyAbsPath, fairyFileName } = await resolveProjectRootAndFairy(projectPath);
	const resolvedOutputPath =
		options.outputPath === null
			? null
			: options.outputPath !== undefined
				? path.resolve(options.outputPath)
				: path.join(projectRoot, 'manifest.json');
	const excludeOutputLower = resolvedOutputPath ? resolvedOutputPath.toLowerCase() : null;

	const validationReport = await validateProjectNode(fairyAbsPath);
	const errorCount = validationReport.diagnostics.filter((d) => d.severity === 'error').length;
	const warningCount = validationReport.diagnostics.filter((d) => d.severity === 'warning').length;
	const validation: ProjectManifestValidationSummary = {
		ran: true,
		status: validationReport.status,
		errorCount,
		warningCount,
		diagnostics: validationReport.diagnostics,
	};

	const read = await new NodeIO().readProjectDetailed(fairyAbsPath, { hydrateResourceBytes: false });
	const doc = read.document;
	const root = doc?.getRoot();

	const projectName = options.name?.trim() || path.basename(fairyFileName, path.extname(fairyFileName));
	const declaredBranches = root ? [...root.listBranches()].sort(compareCodePoint) : [];

	const packages: ProjectManifestPackageSummary[] = doc
		? root!
				.listPackages()
				.map((pkg) => {
					const resources = pkg.listResources();
					const componentCount = resources.filter((r) => r.propertyType === 'Component').length;
					const publishName = pkg.getPublishName();
					return {
						id: pkg.getId(),
						name: pkg.getName(),
						...(publishName ? { publishName } : {}),
						componentCount,
						resourceCount: resources.length,
					};
				})
				.sort((left, right) => compareCodePoint(left.name, right.name) || compareCodePoint(left.id, right.id))
		: [];

	const seenLowerPaths = new Map<string, string>();
	const files: ProjectManifestFileObject[] = [];

	// 1. Active .fairy project file
	const fairyBytes = await fs.readFile(fairyAbsPath);
	seenLowerPaths.set(fairyFileName.toLowerCase(), fairyFileName);
	const fairyEntry: ProjectManifestFileObject = {
		path: fairyFileName,
		bytes: fairyBytes.byteLength,
		role: 'project',
	};
	if (hashEnabled) {
		fairyEntry.sha256 = createHash('sha256').update(fairyBytes).digest('hex');
	}
	files.push(fairyEntry);

	// 2. Semantic project subtrees: settings/, assets/, assets_<branch>/
	const rootEntries = await fs.readdir(projectRoot, { withFileTypes: true });
	rootEntries.sort((left, right) => compareCodePoint(left.name, right.name));
	const branchDirSet = new Set(declaredBranches.map((branch) => `assets_${branch}`));

	for (const entry of rootEntries) {
		const isSettings = entry.name === 'settings';
		const isAssets = entry.name === 'assets';
		const isBranchDir = branchDirSet.has(entry.name) || isSafeBranchDirName(entry.name);
		if (!isSettings && !isAssets && !isBranchDir) continue;
		const subAbs = path.join(projectRoot, entry.name);
		const stat = await assertNoSymlink(subAbs);
		if (!stat.isDirectory()) continue;
		await collectFilesRecursively(
			projectRoot,
			subAbs,
			(relPosix) => {
				if (isSettings) return 'settings';
				if (isBranchDir) return 'branch';
				return path.posix.basename(relPosix) === 'package.xml' ? 'package' : 'asset';
			},
			excludeOutputLower,
			hashEnabled,
			seenLowerPaths,
			files,
		);
	}

	files.sort((left, right) => compareCodePoint(left.path, right.path));
	const totalBytes = files.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0);

	const manifest: ProjectManifestV1 = {
		schemaVersion: 1,
		...(!omitGenerator && options.generator ? { generator: options.generator } : {}),
		name: projectName,
		fairyPath: fairyFileName,
		baseUrl,
		...(root
			? {
					project: {
						id: root.getProjectId(),
						type: formatFairyProjectType(root.getProjectType()) ?? '',
						version: root.getVersion(),
						...(declaredBranches.length > 0 ? { branches: declaredBranches } : {}),
					},
				}
			: {}),
		...(packages.length > 0 ? { packages } : {}),
		totals: {
			fileCount: files.length,
			totalBytes,
		},
		files,
	};

	const manifestIssues = validateProjectManifest(manifest);
	if (manifestIssues.length > 0) {
		throw new ProjectManifestError(
			'manifest_unsafe_path',
			`Generated manifest failed canonical schema validation: ${manifestIssues[0]!.message}`,
		);
	}

	const canWrite =
		!dryRun &&
		resolvedOutputPath !== null &&
		validation.status !== 'invalid' &&
		!(strict && validation.status === 'incomplete');

	if (canWrite) {
		await writeAtomicJsonFile(resolvedOutputPath, `${JSON.stringify(manifest, null, 2)}\n`);
	}

	return {
		outputPath: resolvedOutputPath,
		written: canWrite,
		dryRun,
		fairyPath: fairyFileName,
		fileCount: files.length,
		totalBytes,
		hashed: hashEnabled,
		packages,
		validation,
		manifest,
	};
}
