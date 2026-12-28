import type { UamPackage, UamProject } from '../model.js';
import { normalizeResourceFolderPath, resourceFolderParentPath } from '../../utils/resource-folder.js';
import type {
	UamResourceFolderSelector,
	UamTransactionOperation,
	UamTransactionSupportIssue,
} from '../transaction-contracts.js';
import { findPackageSpec } from '../transaction-shared.js';
import { pushSupportIssue } from './support.js';
import { isPlainRecord, isIntegerBetween, isSafePackageName, describeValue } from './values.js';
import { primaryResourceFileName } from './resources.js';

export function isSafeResourceFolderPath(value: string, allowRoot = false): boolean {
	if (!value || value !== normalizeResourceFolderPath(value)) return false;
	if (value === '/') return allowRoot;
	return value.split('/').filter(Boolean).every(isSafePackageName);
}

export function folderBranch(selector: UamResourceFolderSelector): string {
	return selector.branch ?? '';
}

export function findResourceFolder(project: UamProject, selector: UamResourceFolderSelector) {
	const pkg = findPackageSpec(project, selector.packageId);
	const branch = folderBranch(selector);
	const folder = pkg?.folders.find((candidate) => candidate.branch === branch && candidate.path === selector.path);
	return pkg && folder ? { pkg, folder } : null;
}

export function folderContainsItems(pkg: UamPackage, branch: string, path: string): boolean {
	return (
		pkg.folders.some(
			(folder) => folder.branch === branch && folder.path !== path && folder.path.startsWith(path),
		) ||
		pkg.resources.some(
			(resource) => resource.branch === branch && normalizeResourceFolderPath(resource.path).startsWith(path),
		)
	);
}

export function collectResourceFolderSubtree(pkg: UamPackage, branch: string, rootPath: string) {
	const folders = pkg.folders.filter(
		(folder) => folder.branch === branch && (folder.path === rootPath || folder.path.startsWith(rootPath)),
	);
	const resources = pkg.resources.filter(
		(resource) => resource.branch === branch && normalizeResourceFolderPath(resource.path).startsWith(rootPath),
	);
	return { folders, resources };
}

export function remapResourceFolderSubtreePath(path: string, sourceRoot: string, targetRoot: string): string {
	const normalized = normalizeResourceFolderPath(path);
	if (!normalized.startsWith(sourceRoot)) return normalized;
	return normalizeResourceFolderPath(`${targetRoot}${normalized.slice(sourceRoot.length)}`);
}

function resourceOutputTargetForPath(resource: UamPackage['resources'][number], folderPath: string): string {
	const fileName =
		resource.kind === 'component' ? `${describeValue(resource.name)}.xml` : primaryResourceFileName(resource);
	return normalizeResourceFolderPath(`${folderPath}/${fileName}`).slice(1, -1);
}

/**
 * Checks case-insensitive collisions across every remapped descendant folder and resource output path
 * against sibling/outside folders, outside resources, and the package descriptor file.
 */
export function findResourceFolderSubtreeCollision(
	pkg: UamPackage,
	branch: string,
	sourceRoot: string,
	targetRoot: string,
): string | null {
	const { folders: movingFolders, resources: movingResources } = collectResourceFolderSubtree(
		pkg,
		branch,
		sourceRoot,
	);
	const movingFolderSet = new Set(movingFolders);
	const movingResourceSet = new Set(movingResources);
	const branchLower = branch.toLowerCase();
	const descriptor = branch ? 'package_branch.xml' : 'package.xml';

	const outsideOutputs = new Set<string>();
	for (const folder of pkg.folders) {
		if (movingFolderSet.has(folder)) continue;
		if (folder.branch.toLowerCase() !== branchLower) continue;
		outsideOutputs.add(folder.path.replace(/^\/+|\/+$/g, '').toLowerCase());
	}
	for (const resource of pkg.resources) {
		if (movingResourceSet.has(resource)) continue;
		if (resource.branch.toLowerCase() !== branchLower) continue;
		outsideOutputs.add(
			resourceOutputTargetForPath(resource, normalizeResourceFolderPath(resource.path)).toLowerCase(),
		);
	}

	const remappedOutputs = new Set<string>();
	for (const folder of movingFolders) {
		const nextPath = remapResourceFolderSubtreePath(folder.path, sourceRoot, targetRoot);
		const target = nextPath.replace(/^\/+|\/+$/g, '');
		const key = target.toLowerCase();
		if (key === descriptor || outsideOutputs.has(key) || remappedOutputs.has(key)) {
			return nextPath;
		}
		remappedOutputs.add(key);
	}
	for (const resource of movingResources) {
		const nextPath = remapResourceFolderSubtreePath(resource.path, sourceRoot, targetRoot);
		const target = resourceOutputTargetForPath(resource, nextPath);
		const key = target.toLowerCase();
		if (key === descriptor || outsideOutputs.has(key) || remappedOutputs.has(key)) {
			return `/${target}`;
		}
		remappedOutputs.add(key);
	}
	return null;
}

export function folderPathConflictsWithResource(pkg: UamPackage, branch: string, path: string): boolean {
	const folderTarget = path.replace(/^\/+|\/+$/g, '').toLowerCase();
	const branchLower = branch.toLowerCase();
	return pkg.resources.some((resource) => {
		if (resource.branch.toLowerCase() !== branchLower) return false;
		return (
			resourceOutputTargetForPath(resource, normalizeResourceFolderPath(resource.path)).toLowerCase() ===
			folderTarget
		);
	});
}

export function folderParentExists(pkg: UamPackage, branch: string, path: string): boolean {
	const parentPath = resourceFolderParentPath(path);
	return parentPath === '/' || pkg.folders.some((folder) => folder.branch === branch && folder.path === parentPath);
}

export function validateResourceFolderSelector(
	project: UamProject,
	selector: UamResourceFolderSelector,
	path: string,
	issues: UamTransactionSupportIssue[],
	operationKind: UamTransactionOperation['kind'],
) {
	if (!isSafeResourceFolderPath(selector.path)) {
		pushSupportIssue(
			issues,
			'invalid_resource_folder_selector',
			`${path}.path`,
			'Resource folder selector path must be canonical, non-root, and traversal-free.',
			{ operationKind },
		);
		return null;
	}
	const found = findResourceFolder(project, selector);
	if (!found) {
		pushSupportIssue(
			issues,
			'invalid_resource_folder_selector',
			path,
			`Resource folder "${folderBranch(selector)}:${selector.path}" was not found in package "${describeValue(selector.packageId)}".`,
			{ operationKind },
		);
	}
	return found;
}

export function resourceFolderMaxAtlasIndexAt(
	pkg: UamPackage,
	operations: UamTransactionOperation[],
	operationIndex: number,
): number {
	let maxAtlasIndex = pkg.publish?.maxAtlasIndex ?? 10;
	for (let index = 0; index < operationIndex; index += 1) {
		const operation = operations[index]!;
		if (operation.kind !== 'updatePackageSettings' || operation.selector.packageId !== pkg.id) continue;
		const settings = operation.settings as unknown;
		if (!isPlainRecord(settings) || !isPlainRecord(settings.publish)) continue;
		if (isIntegerBetween(settings.publish.maxAtlasIndex, 0, 255)) {
			maxAtlasIndex = settings.publish.maxAtlasIndex;
		}
	}
	return maxAtlasIndex;
}

export function isCanonicalAtlasAssignment(atlas: unknown, maxAtlasIndex: number): atlas is string {
	return (
		typeof atlas === 'string' &&
		(atlas === '' ||
			atlas === 'alone' ||
			atlas === 'alone_npot' ||
			atlas === 'alone_mof' ||
			(/^(0|[1-9]\d*)$/.test(atlas) && Number(atlas) <= maxAtlasIndex))
	);
}

export function validateResourceFolderAtlas(
	atlas: unknown,
	maxAtlasIndex: number,
	path: string,
	issues: UamTransactionSupportIssue[],
	operationKind: UamTransactionOperation['kind'],
): atlas is string {
	if (isCanonicalAtlasAssignment(atlas, maxAtlasIndex)) return true;
	pushSupportIssue(
		issues,
		'invalid_resource_folder_atlas',
		path,
		`Resource folder atlas must be empty, "alone", "alone_npot", "alone_mof", or a canonical slot index from 0 to ${maxAtlasIndex}.`,
		{ operationKind },
	);
	return false;
}
