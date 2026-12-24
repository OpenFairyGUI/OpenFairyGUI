export type ProjectManifestFileRole = 'project' | 'settings' | 'package' | 'asset' | 'branch';

export interface ProjectManifestGeneratorInfo {
	name: string;
	version: string;
}

export interface ProjectManifestProjectInfo {
	id: string;
	type: string;
	version: string;
	branches?: string[];
}

export interface ProjectManifestPackageSummary {
	id: string;
	name: string;
	publishName?: string;
	componentCount: number;
	resourceCount: number;
}

export interface ProjectManifestTotals {
	fileCount: number;
	totalBytes: number;
}

export interface ProjectManifestFileObject {
	path: string;
	bytes?: number;
	sha256?: string;
	url?: string;
	role?: ProjectManifestFileRole;
}

export type ProjectManifestFileEntry = string | ProjectManifestFileObject;

export interface ProjectManifestV1 {
	schemaVersion: 1;
	generator?: ProjectManifestGeneratorInfo;
	name?: string;
	fairyPath: string;
	baseUrl?: string;
	project?: ProjectManifestProjectInfo;
	packages?: ProjectManifestPackageSummary[];
	totals?: ProjectManifestTotals;
	files: ProjectManifestFileEntry[];
}

export interface ProjectManifestValidationIssue {
	path: string;
	code:
		| 'invalid_manifest'
		| 'unsupported_schema_version'
		| 'invalid_field'
		| 'unsafe_path'
		| 'path_collision'
		| 'missing_fairy_file'
		| 'totals_mismatch';
	message: string;
}

const MANIFEST_TOP_LEVEL_KEYS = new Set([
	'schemaVersion',
	'generator',
	'name',
	'fairyPath',
	'baseUrl',
	'project',
	'packages',
	'totals',
	'files',
]);

const FILE_OBJECT_KEYS = new Set(['path', 'bytes', 'sha256', 'url', 'role']);
const FILE_ROLES = new Set<ProjectManifestFileRole>(['project', 'settings', 'package', 'asset', 'branch']);
const SHA256_RE = /^[0-9a-f]{64}$/;
const WINDOWS_DRIVE_RE = /^[A-Za-z]:/;
const UNSAFE_SCHEME_RE = /^(?:javascript|data|vbscript|file):/i;
const URL_CREDENTIALS_RE = /^[a-zA-Z][a-zA-Z\d+.-]*:\/\/[^/?#]*@/;
const RELATIVE_CREDENTIALS_RE = /^[^/?#:]+:[^/?#@]*@/;

function hasControlChar(value: string): boolean {
	for (let index = 0; index < value.length; index += 1) {
		const code = value.charCodeAt(index);
		if (code <= 0x1f || code === 0x7f) return true;
	}
	return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate a relative POSIX path inside a ProjectManifest.
 * Permits FairyGUI high-resolution `@2x`/`@3x`/`@4x` filenames while rejecting traversal, absolute roots,
 * backslashes, drive prefixes, and control characters.
 */
export function isSafeManifestRelativePath(relativePath: string): boolean {
	if (typeof relativePath !== 'string' || relativePath.length === 0) return false;
	if (relativePath.startsWith('/') || relativePath.endsWith('/')) return false;
	if (relativePath.includes('\\') || hasControlChar(relativePath)) return false;
	if (WINDOWS_DRIVE_RE.test(relativePath)) return false;
	const segments = relativePath.split('/');
	for (const segment of segments) {
		if (segment.length === 0 || segment === '.' || segment === '..') return false;
	}
	return true;
}

/**
 * Validate a manifest `baseUrl` or per-file `url` override.
 * Rejects control characters, dangerous URI schemes, and embedded credentials (`user:pass@`).
 */
export function isSafeManifestBaseUrl(url: string): boolean {
	if (typeof url !== 'string' || url.length === 0) return false;
	if (hasControlChar(url) || url.includes('\\')) return false;
	if (UNSAFE_SCHEME_RE.test(url.trim())) return false;
	if (URL_CREDENTIALS_RE.test(url) || RELATIVE_CREDENTIALS_RE.test(url)) return false;
	if (url.startsWith('//') && url.slice(2).split(/[/?#]/, 1)[0]?.includes('@')) return false;
	return true;
}

export function validateProjectManifest(input: unknown): ProjectManifestValidationIssue[] {
	const issues: ProjectManifestValidationIssue[] = [];
	const push = (path: string, code: ProjectManifestValidationIssue['code'], message: string) => {
		issues.push({ path, code, message });
	};

	if (!isPlainObject(input)) {
		push('', 'invalid_manifest', 'Project manifest must be a JSON object.');
		return issues;
	}

	for (const key of Object.keys(input)) {
		if (!MANIFEST_TOP_LEVEL_KEYS.has(key)) {
			push(key, 'invalid_field', `Unknown manifest property "${key}".`);
		}
	}

	if (input.schemaVersion !== 1) {
		push('schemaVersion', 'unsupported_schema_version', 'Project manifest schemaVersion must be 1.');
	}

	if (input.generator !== undefined) {
		if (!isPlainObject(input.generator)) {
			push('generator', 'invalid_field', 'Manifest generator must be an object.');
		} else {
			for (const key of Object.keys(input.generator)) {
				if (key !== 'name' && key !== 'version') {
					push(`generator.${key}`, 'invalid_field', `Unknown generator property "${key}".`);
				}
			}
			if (typeof input.generator.name !== 'string' || input.generator.name.length === 0) {
				push('generator.name', 'invalid_field', 'Manifest generator.name must be a non-empty string.');
			}
			if (typeof input.generator.version !== 'string' || input.generator.version.length === 0) {
				push('generator.version', 'invalid_field', 'Manifest generator.version must be a non-empty string.');
			}
		}
	}

	if (input.name !== undefined && (typeof input.name !== 'string' || input.name.length === 0)) {
		push('name', 'invalid_field', 'Manifest name must be a non-empty string.');
	}

	const fairyPath = typeof input.fairyPath === 'string' ? input.fairyPath : '';
	if (!fairyPath || !isSafeManifestRelativePath(fairyPath) || !fairyPath.toLowerCase().endsWith('.fairy')) {
		push('fairyPath', 'unsafe_path', 'Manifest fairyPath must be a safe relative POSIX path ending with ".fairy".');
	}

	if (input.baseUrl !== undefined && (typeof input.baseUrl !== 'string' || !isSafeManifestBaseUrl(input.baseUrl))) {
		push('baseUrl', 'invalid_field', 'Manifest baseUrl must be a safe URL or relative path without credentials.');
	}

	if (input.project !== undefined) {
		if (!isPlainObject(input.project)) {
			push('project', 'invalid_field', 'Manifest project metadata must be an object.');
		} else {
			for (const key of Object.keys(input.project)) {
				if (!['id', 'type', 'version', 'branches'].includes(key)) {
					push(`project.${key}`, 'invalid_field', `Unknown project property "${key}".`);
				}
			}
			for (const field of ['id', 'type', 'version'] as const) {
				if (typeof input.project[field] !== 'string') {
					push(`project.${field}`, 'invalid_field', `Manifest project.${field} must be a string.`);
				}
			}
			if (input.project.branches !== undefined) {
				if (!Array.isArray(input.project.branches)) {
					push('project.branches', 'invalid_field', 'Manifest project.branches must be an array.');
				} else {
					const seenBranches = new Set<string>();
					for (const [index, branch] of input.project.branches.entries()) {
						if (typeof branch !== 'string' || branch.length === 0) {
							push(
								`project.branches[${index}]`,
								'invalid_field',
								'Branch name must be a non-empty string.',
							);
						} else if (seenBranches.has(branch)) {
							push(`project.branches[${index}]`, 'invalid_field', `Duplicate branch name "${branch}".`);
						} else {
							seenBranches.add(branch);
						}
					}
				}
			}
		}
	}

	if (input.packages !== undefined) {
		if (!Array.isArray(input.packages)) {
			push('packages', 'invalid_field', 'Manifest packages must be an array.');
		} else {
			for (const [index, pkg] of input.packages.entries()) {
				const pkgPath = `packages[${index}]`;
				if (!isPlainObject(pkg)) {
					push(pkgPath, 'invalid_field', 'Package summary must be an object.');
					continue;
				}
				for (const key of Object.keys(pkg)) {
					if (!['id', 'name', 'publishName', 'componentCount', 'resourceCount'].includes(key)) {
						push(`${pkgPath}.${key}`, 'invalid_field', `Unknown package summary property "${key}".`);
					}
				}
				if (typeof pkg.id !== 'string' || pkg.id.length === 0) {
					push(`${pkgPath}.id`, 'invalid_field', 'Package summary id must be a non-empty string.');
				}
				if (typeof pkg.name !== 'string' || pkg.name.length === 0) {
					push(`${pkgPath}.name`, 'invalid_field', 'Package summary name must be a non-empty string.');
				}
				if (pkg.publishName !== undefined && typeof pkg.publishName !== 'string') {
					push(`${pkgPath}.publishName`, 'invalid_field', 'Package summary publishName must be a string.');
				}
				for (const countField of ['componentCount', 'resourceCount'] as const) {
					if (
						typeof pkg[countField] !== 'number' ||
						!Number.isInteger(pkg[countField]) ||
						pkg[countField] < 0
					) {
						push(
							`${pkgPath}.${countField}`,
							'invalid_field',
							`Package summary ${countField} must be a non-negative integer.`,
						);
					}
				}
			}
		}
	}

	let computedTotalBytes = 0;
	let allEntriesHaveBytes = true;
	let foundFairyPath = false;

	if (!Array.isArray(input.files) || input.files.length === 0) {
		push('files', 'invalid_field', 'Manifest files must be a non-empty array.');
	} else {
		const seenLowerPaths = new Map<string, string>();
		for (const [index, entry] of input.files.entries()) {
			const entryPath = `files[${index}]`;
			let relPath = '';
			if (typeof entry === 'string') {
				relPath = entry;
				allEntriesHaveBytes = false;
			} else if (isPlainObject(entry)) {
				for (const key of Object.keys(entry)) {
					if (!FILE_OBJECT_KEYS.has(key)) {
						push(`${entryPath}.${key}`, 'invalid_field', `Unknown file entry property "${key}".`);
					}
				}
				relPath = typeof entry.path === 'string' ? entry.path : '';
				if (entry.bytes !== undefined) {
					if (typeof entry.bytes !== 'number' || !Number.isInteger(entry.bytes) || entry.bytes < 0) {
						push(`${entryPath}.bytes`, 'invalid_field', 'File entry bytes must be a non-negative integer.');
					} else {
						computedTotalBytes += entry.bytes;
					}
				} else {
					allEntriesHaveBytes = false;
				}
				if (entry.sha256 !== undefined && (typeof entry.sha256 !== 'string' || !SHA256_RE.test(entry.sha256))) {
					push(
						`${entryPath}.sha256`,
						'invalid_field',
						'File entry sha256 must be a 64-character lowercase hex digest.',
					);
				}
				if (entry.url !== undefined && (typeof entry.url !== 'string' || !isSafeManifestBaseUrl(entry.url))) {
					push(
						`${entryPath}.url`,
						'invalid_field',
						'File entry url must be a safe URL or relative path without credentials.',
					);
				}
				if (
					entry.role !== undefined &&
					(typeof entry.role !== 'string' || !FILE_ROLES.has(entry.role as ProjectManifestFileRole))
				) {
					push(`${entryPath}.role`, 'invalid_field', `Unsupported file role "${String(entry.role)}".`);
				}
			} else {
				push(entryPath, 'invalid_field', 'Manifest file entry must be a relative path string or object.');
				allEntriesHaveBytes = false;
				continue;
			}

			if (!isSafeManifestRelativePath(relPath)) {
				push(
					typeof entry === 'string' ? entryPath : `${entryPath}.path`,
					'unsafe_path',
					`Unsafe manifest file path "${relPath}".`,
				);
				continue;
			}

			const lower = relPath.toLowerCase();
			const existing = seenLowerPaths.get(lower);
			if (existing !== undefined) {
				push(
					typeof entry === 'string' ? entryPath : `${entryPath}.path`,
					'path_collision',
					existing === relPath
						? `Duplicate manifest file path "${relPath}".`
						: `Case-insensitive manifest path collision between "${existing}" and "${relPath}".`,
				);
			} else {
				seenLowerPaths.set(lower, relPath);
			}
			if (relPath === fairyPath) foundFairyPath = true;
		}
		if (fairyPath && isSafeManifestRelativePath(fairyPath) && !foundFairyPath) {
			push('fairyPath', 'missing_fairy_file', `Manifest fairyPath "${fairyPath}" must appear in files[].`);
		}
	}

	if (input.totals !== undefined) {
		if (!isPlainObject(input.totals)) {
			push('totals', 'invalid_field', 'Manifest totals must be an object.');
		} else {
			for (const key of Object.keys(input.totals)) {
				if (key !== 'fileCount' && key !== 'totalBytes') {
					push(`totals.${key}`, 'invalid_field', `Unknown totals property "${key}".`);
				}
			}
			const { fileCount, totalBytes } = input.totals;
			if (typeof fileCount !== 'number' || !Number.isInteger(fileCount) || fileCount < 1) {
				push('totals.fileCount', 'invalid_field', 'Manifest totals.fileCount must be a positive integer.');
			} else if (Array.isArray(input.files) && fileCount !== input.files.length) {
				push(
					'totals.fileCount',
					'totals_mismatch',
					`Manifest totals.fileCount (${fileCount}) does not match files.length (${input.files.length}).`,
				);
			}
			if (typeof totalBytes !== 'number' || !Number.isInteger(totalBytes) || totalBytes < 0) {
				push(
					'totals.totalBytes',
					'invalid_field',
					'Manifest totals.totalBytes must be a non-negative integer.',
				);
			} else if (allEntriesHaveBytes && Array.isArray(input.files) && totalBytes !== computedTotalBytes) {
				push(
					'totals.totalBytes',
					'totals_mismatch',
					`Manifest totals.totalBytes (${totalBytes}) does not match summed file bytes (${computedTotalBytes}).`,
				);
			}
		}
	}

	return issues;
}

/**
 * Parse and validate a canonical `ProjectManifestV1` JSON string or plain object.
 * Returns a detached normalized copy; throws on invalid or unsafe manifests.
 */
export function parseProjectManifest(input: string | unknown): ProjectManifestV1 {
	const raw = typeof input === 'string' ? (JSON.parse(input.replace(/^\uFEFF/, '')) as unknown) : input;
	const issues = validateProjectManifest(raw);
	if (issues.length > 0) {
		throw new Error(
			`Invalid project manifest:\n${issues.map((issue) => `- ${issue.path || '(root)'}: ${issue.message}`).join('\n')}`,
		);
	}
	const manifest = structuredClone(raw as ProjectManifestV1);
	if (manifest.baseUrl === undefined) {
		manifest.baseUrl = './';
	}
	return manifest;
}
