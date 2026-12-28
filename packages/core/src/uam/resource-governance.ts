import { isBinaryFnt } from '../utils/fnt-parser.js';
import { normalizeResourceFolderPath, resourceFolderParentPath } from '../utils/resource-folder.js';
import type { UamAssetResource, UamPackage, UamProject, UamResource } from './model.js';
import { defaultAssetSourcePath } from './project-source-files.js';
import { walkInboundReferenceSites } from './resource-reference-walkers.js';
import type {
	MoveResourceToPackageOperation,
	SetResourceBranchOverrideOperation,
	UamTransactionNoopPolicy,
	UamTransactionSupportIssue,
} from './transaction-contracts.js';
import { findPackageSpec, findResourceSpec, renamedResourceFileName } from './transaction-shared.js';
import { primaryResourceFileName } from './preflight/resources.js';
import { pushSupportIssue } from './preflight/support.js';
import { describeValue, hasXmlFileExtension, isSafeResourceFileName, isSafeResourcePath } from './preflight/values.js';

const EXTERNAL_FONT_PATTERN = /\.(?:ttf|ttc|otf)$/i;
const FNT_CHAR_IMG_PATTERN = /\bimg=([^\s]+)/;

function setAssetPrimaryFileName(resource: UamAssetResource, fileName: string): void {
	if (resource.kind === 'image' || resource.kind === 'movieClip' || resource.kind === 'font') {
		resource.fileName = fileName;
		return;
	}
	resource.file = fileName;
}

function resourceNameFromFileName(fileName: string): string {
	const extensionIndex = fileName.lastIndexOf('.');
	return extensionIndex > 0 ? fileName.slice(0, extensionIndex) : fileName;
}

function primaryFileExtension(fileName: string): string {
	const extensionIndex = fileName.lastIndexOf('.');
	return extensionIndex > 0 ? fileName.slice(extensionIndex).toLowerCase() : '';
}

function pinAssetSourcePath(resource: UamAssetResource): void {
	if (resource.sourceBytes !== undefined && !resource.sourcePath) {
		resource.sourcePath = defaultAssetSourcePath(resource);
	}
}

export function resourceBranchMatchName(resource: UamResource): string {
	if (resource.kind === 'component') return resource.name;
	return primaryResourceFileName(resource) || resource.name;
}

function resourceOutputFileName(resource: UamResource): string {
	if (resource.kind === 'component') return `${resource.name}.xml`;
	return primaryResourceFileName(resource) || resource.name;
}

function resourceDisplayFileName(resource: UamResource): string {
	const normalizedDir = (resource.path || '/').replace(/^\/+/, '');
	const normalizedPrefix = normalizedDir && !normalizedDir.endsWith('/') ? `${normalizedDir}/` : normalizedDir;
	if (resource.kind === 'component') {
		const fileName = resource.name.endsWith('.xml') ? resource.name : `${resource.name}.xml`;
		return `${normalizedPrefix}${fileName}`;
	}
	return `${normalizedPrefix}${primaryResourceFileName(resource) || resource.name}`;
}

function branchMatchKey(branch: string, resource: UamResource): string {
	return `${branch}\0${resource.kind}\0${normalizeResourceFolderPath(resource.path)}\0${resourceBranchMatchName(resource)}`;
}

function ensureBranchInPackage(pkg: UamPackage, branch: string): number {
	const existing = pkg.branchNames.indexOf(branch);
	if (existing >= 0) return existing;
	pkg.branchNames.push(branch);
	return pkg.branchNames.length - 1;
}

function ensureAncestorFolders(pkg: UamPackage, branch: string, folderPath: string): void {
	const normalized = normalizeResourceFolderPath(folderPath);
	if (normalized === '/') return;
	const chain: string[] = [];
	let current = normalized;
	while (current !== '/') {
		chain.unshift(current);
		current = resourceFolderParentPath(current);
	}
	for (const candidate of chain) {
		if (!pkg.folders.some((folder) => folder.branch === branch && folder.path === candidate)) {
			pkg.folders.push({ branch, path: candidate, favorite: false, atlas: '' });
		}
	}
}

function findOutputTargetCollision(
	pkg: UamPackage,
	branch: string,
	targetFolderPath: string,
	fileName: string,
	excludeResource?: UamResource,
): string | null {
	const normalizedFolder = normalizeResourceFolderPath(targetFolderPath);
	const descriptor = branch ? 'package_branch.xml' : 'package.xml';
	const branchLower = branch.toLowerCase();
	const targetPath = `${normalizedFolder.slice(1)}${fileName}`;
	const targetKey = targetPath.toLowerCase();
	if (targetKey === descriptor) return `/${targetPath}`;

	// Also ensure any required ancestor directories do not collide with existing resources or descriptor.
	const ancestorKeys = new Set<string>();
	let cursor = normalizedFolder;
	while (cursor !== '/') {
		const dirTarget = cursor.replace(/^\/+|\/+$/g, '');
		if (dirTarget.toLowerCase() === descriptor) return cursor;
		ancestorKeys.add(dirTarget.toLowerCase());
		cursor = resourceFolderParentPath(cursor);
	}

	for (const folder of pkg.folders) {
		if (folder.branch.toLowerCase() !== branchLower) continue;
		const folderKey = folder.path.replace(/^\/+|\/+$/g, '').toLowerCase();
		if (folderKey === targetKey) return folder.path;
	}
	for (const resource of pkg.resources) {
		if (resource === excludeResource) continue;
		if (resource.branch.toLowerCase() !== branchLower) continue;
		const resTarget = `${normalizeResourceFolderPath(resource.path).slice(1)}${resourceOutputFileName(resource)}`;
		const resKey = resTarget.toLowerCase();
		if (resKey === targetKey || ancestorKeys.has(resKey)) return `/${resTarget}`;
	}
	return null;
}

/**
 * Synchronizes `pkg.branchNames` and every main-branch resource's `branchItemIds` from the
 * protocol-authoritative `(branch, kind, path, name)` match used by `ProjectReader.linkPackageBranchItems()`.
 */
export function syncPackageBranchItemIds(pkg: UamPackage): void {
	for (const resource of pkg.resources) {
		if (resource.branch && !pkg.branchNames.includes(resource.branch)) {
			pkg.branchNames.push(resource.branch);
		}
	}
	if (pkg.branchNames.length === 0) {
		for (const resource of pkg.resources) {
			if (!resource.branch && resource.branchItemIds.length > 0) {
				resource.branchItemIds = [];
			}
		}
		return;
	}
	const variants = new Map<string, string>();
	for (const resource of pkg.resources) {
		if (!resource.branch) continue;
		variants.set(branchMatchKey(resource.branch, resource), resource.id);
	}
	for (const resource of pkg.resources) {
		if (resource.branch) continue;
		const derived = pkg.branchNames.map((branchName) => variants.get(branchMatchKey(branchName, resource)) ?? '');
		if (derived.some(Boolean)) {
			resource.branchItemIds = derived;
		} else if (resource.branchItemIds.some(Boolean)) {
			resource.branchItemIds = resource.branchItemIds.length === derived.length ? derived : [];
		}
	}
}

export function packageHasBranchData(pkg: UamPackage): boolean {
	return (
		pkg.branchNames.length > 0 ||
		pkg.resources.some((resource) => resource.branch !== '' || resource.branchItemIds.some(Boolean))
	);
}

export function findCurrentBranchOverride(pkg: UamPackage, main: UamResource, branch: string): UamResource | null {
	const matchKey = branchMatchKey(branch, main);
	const byMatch = pkg.resources.find(
		(candidate) => candidate.branch === branch && branchMatchKey(branch, candidate) === matchKey,
	);
	if (byMatch) return byMatch;
	const slotIndex = pkg.branchNames.indexOf(branch);
	const mappedId = slotIndex >= 0 ? main.branchItemIds[slotIndex] : '';
	if (!mappedId) return null;
	return pkg.resources.find((candidate) => candidate.id === mappedId && candidate.branch === branch) ?? null;
}

export function validateSetResourceBranchOverrideOperation(
	projected: UamProject,
	operation: SetResourceBranchOverrideOperation,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
	noopPolicy: UamTransactionNoopPolicy = 'error',
): void {
	const pkg = findPackageSpec(projected, operation.selector.packageId);
	if (!pkg) {
		pushSupportIssue(
			issues,
			'invalid_package_selector',
			`${operationPath}.selector.packageId`,
			`Package "${describeValue(operation.selector.packageId)}" was not found.`,
			{ operationKind: operation.kind },
		);
		return;
	}
	const main = pkg.resources.find((resource) => resource.id === operation.selector.resourceId);
	if (!main) {
		pushSupportIssue(
			issues,
			'invalid_resource_selector',
			`${operationPath}.selector.resourceId`,
			`Resource "${describeValue(operation.selector.packageId)}/${describeValue(operation.selector.resourceId)}" was not found.`,
			{ operationKind: operation.kind },
		);
		return;
	}
	if (main.branch) {
		pushSupportIssue(
			issues,
			'invalid_resource_selector',
			`${operationPath}.selector.resourceId`,
			'setResourceBranchOverride.selector must target a main-branch resource.',
			{ operationKind: operation.kind, resourceKind: main.kind },
		);
	}
	if (!operation.branch || !projected.branches.includes(operation.branch)) {
		pushSupportIssue(
			issues,
			'invalid_branch_selector',
			`${operationPath}.branch`,
			`Branch "${describeValue(operation.branch)}" is not defined by the project.`,
			{ operationKind: operation.kind, resourceKind: main.kind },
		);
		return;
	}

	// LINK mode
	if (operation.overrideResourceId !== null) {
		if (operation.detachTo !== undefined) {
			pushSupportIssue(
				issues,
				'invalid_resource_payload',
				`${operationPath}.detachTo`,
				'setResourceBranchOverride.detachTo is only valid when overrideResourceId is null.',
				{ operationKind: operation.kind, resourceKind: main.kind },
			);
		}
		if (operation.removeOverride !== undefined) {
			pushSupportIssue(
				issues,
				'invalid_resource_payload',
				`${operationPath}.removeOverride`,
				'setResourceBranchOverride.removeOverride is only valid when overrideResourceId is null.',
				{ operationKind: operation.kind, resourceKind: main.kind },
			);
		}
		if (!operation.overrideResourceId) {
			pushSupportIssue(
				issues,
				'invalid_resource_selector',
				`${operationPath}.overrideResourceId`,
				'setResourceBranchOverride.overrideResourceId must be a non-empty resource id or null.',
				{ operationKind: operation.kind, resourceKind: main.kind },
			);
			return;
		}
		const override = pkg.resources.find((resource) => resource.id === operation.overrideResourceId);
		if (!override) {
			pushSupportIssue(
				issues,
				'invalid_resource_selector',
				`${operationPath}.overrideResourceId`,
				`Override resource "${describeValue(operation.overrideResourceId)}" was not found in package "${describeValue(pkg.id)}".`,
				{ operationKind: operation.kind, resourceKind: main.kind },
			);
			return;
		}
		if (override.id === main.id) {
			pushSupportIssue(
				issues,
				'invalid_resource_selector',
				`${operationPath}.overrideResourceId`,
				'A resource cannot be linked as its own branch override.',
				{ operationKind: operation.kind, resourceKind: main.kind },
			);
			return;
		}
		if (override.branch !== operation.branch) {
			pushSupportIssue(
				issues,
				'invalid_resource_payload',
				`${operationPath}.overrideResourceId`,
				`Override resource "${describeValue(override.id)}" belongs to branch "${describeValue(override.branch)}", expected "${describeValue(operation.branch)}".`,
				{ operationKind: operation.kind, resourceKind: override.kind },
			);
			return;
		}
		if (override.kind !== main.kind) {
			pushSupportIssue(
				issues,
				'invalid_resource_payload',
				`${operationPath}.overrideResourceId`,
				`Override resource kind "${describeValue(override.kind)}" must match main resource kind "${describeValue(main.kind)}".`,
				{ operationKind: operation.kind, resourceKind: override.kind },
			);
			return;
		}
		if (override.kind !== 'component') {
			const mainExtension = primaryFileExtension(resourceBranchMatchName(main));
			const overrideExtension = primaryFileExtension(resourceBranchMatchName(override));
			if (overrideExtension !== mainExtension) {
				pushSupportIssue(
					issues,
					'invalid_resource_payload',
					`${operationPath}.overrideResourceId`,
					`Override resource "${describeValue(override.id)}" file extension "${overrideExtension || '(none)'}" must match main resource "${describeValue(main.id)}" file extension "${mainExtension || '(none)'}".`,
					{ operationKind: operation.kind, resourceKind: override.kind },
				);
				return;
			}
		}

		const mainPath = normalizeResourceFolderPath(main.path);
		const mainMatchName = resourceBranchMatchName(main);
		const alreadyAligned =
			normalizeResourceFolderPath(override.path) === mainPath &&
			resourceBranchMatchName(override) === mainMatchName;
		if (alreadyAligned) {
			const slotIndex = pkg.branchNames.indexOf(operation.branch);
			if (slotIndex >= 0 && main.branchItemIds[slotIndex] === override.id) {
				if (noopPolicy !== 'ignore') {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						operationPath,
						`Override resource "${describeValue(override.id)}" is already linked to main resource "${describeValue(main.id)}" in branch "${describeValue(operation.branch)}".`,
						{ operationKind: operation.kind, resourceKind: override.kind },
					);
				}
			}
			return;
		}
		if (!alreadyAligned) {
			// Prevent silently detaching an override that is already linked to a different main resource.
			const otherMain = pkg.resources.find(
				(candidate) =>
					!candidate.branch &&
					candidate.id !== main.id &&
					branchMatchKey(operation.branch, candidate) === branchMatchKey(operation.branch, override),
			);
			if (otherMain) {
				pushSupportIssue(
					issues,
					'branch_referenced',
					`${operationPath}.overrideResourceId`,
					`Override resource "${describeValue(override.id)}" is already linked to main resource "${describeValue(otherMain.id)}".`,
					{ operationKind: operation.kind, resourceKind: override.kind },
				);
				return;
			}
			if (override.kind !== 'component' && !(override.sourceBytes instanceof Uint8Array)) {
				pushSupportIssue(
					issues,
					'unavailable_resource_source_bytes',
					`${operationPath}.overrideResourceId`,
					`Override resource "${describeValue(pkg.id)}/${describeValue(override.id)}" has no hydrated primary source bytes required to align its path/name.`,
					{ operationKind: operation.kind, resourceKind: override.kind },
				);
				return;
			}
			const collision = findOutputTargetCollision(
				pkg,
				operation.branch,
				mainPath,
				resourceOutputFileName(main),
				override,
			);
			if (collision) {
				pushSupportIssue(
					issues,
					'resource_folder_conflict',
					`${operationPath}.overrideResourceId`,
					`Aligning override resource "${describeValue(override.id)}" to "${describeValue(mainPath)}${describeValue(resourceOutputFileName(main))}" in branch "${describeValue(operation.branch)}" conflicts with "${describeValue(collision)}".`,
					{ operationKind: operation.kind, resourceKind: override.kind },
				);
			}
		}
		return;
	}

	// UNLINK mode (overrideResourceId === null)
	if (operation.detachTo !== undefined && operation.removeOverride === true) {
		pushSupportIssue(
			issues,
			'invalid_resource_payload',
			operationPath,
			'setResourceBranchOverride cannot combine detachTo with removeOverride: true.',
			{ operationKind: operation.kind, resourceKind: main.kind },
		);
		return;
	}
	const existing = findCurrentBranchOverride(pkg, main, operation.branch);
	if (!existing) {
		if (operation.detachTo !== undefined) {
			pushSupportIssue(
				issues,
				'invalid_resource_selector',
				`${operationPath}.detachTo`,
				`No override resource exists in branch "${describeValue(operation.branch)}" for "${describeValue(main.id)}" to detach.`,
				{ operationKind: operation.kind, resourceKind: main.kind },
			);
			return;
		}
		const slotIndex = pkg.branchNames.indexOf(operation.branch);
		const hasStaleSlot = slotIndex >= 0 && Boolean(main.branchItemIds[slotIndex]);
		if (!hasStaleSlot && noopPolicy !== 'ignore') {
			pushSupportIssue(
				issues,
				'invalid_resource_payload',
				operationPath,
				`Main resource "${describeValue(main.id)}" has no override linked in branch "${describeValue(operation.branch)}".`,
				{ operationKind: operation.kind, resourceKind: main.kind },
			);
		}
		return;
	}

	if (operation.removeOverride === true) {
		if (existing.kind !== 'component' && !(existing.sourceBytes instanceof Uint8Array)) {
			pushSupportIssue(
				issues,
				'unavailable_resource_source_bytes',
				`${operationPath}.removeOverride`,
				`Cannot remove override resource "${describeValue(pkg.id)}/${describeValue(existing.id)}" without hydrated primary source bytes.`,
				{ operationKind: operation.kind, resourceKind: existing.kind },
			);
		}
		return;
	}

	if (operation.detachTo !== undefined) {
		const detach = operation.detachTo;
		if (detach.path === undefined && detach.newName === undefined) {
			pushSupportIssue(
				issues,
				'invalid_resource_payload',
				`${operationPath}.detachTo`,
				'setResourceBranchOverride.detachTo must specify path and/or newName.',
				{ operationKind: operation.kind, resourceKind: existing.kind },
			);
			return;
		}
		if (detach.path !== undefined && !isSafeResourcePath(detach.path)) {
			pushSupportIssue(
				issues,
				'invalid_resource_path',
				`${operationPath}.detachTo.path`,
				'setResourceBranchOverride.detachTo.path must be a safe package-relative folder path.',
				{ operationKind: operation.kind, resourceKind: existing.kind },
			);
			return;
		}
		if (detach.newName !== undefined && !isSafeResourceFileName(detach.newName)) {
			pushSupportIssue(
				issues,
				'invalid_resource_name',
				`${operationPath}.detachTo.newName`,
				'setResourceBranchOverride.detachTo.newName must be a safe resource or file name.',
				{ operationKind: operation.kind, resourceKind: existing.kind },
			);
			return;
		}
		if (detach.newName !== undefined && existing.kind === 'component' && hasXmlFileExtension(detach.newName)) {
			pushSupportIssue(
				issues,
				'invalid_resource_name',
				`${operationPath}.detachTo.newName`,
				`Component logical name "${describeValue(detach.newName)}" must not end with ".xml" (".xml" is appended automatically on save).`,
				{ operationKind: operation.kind, resourceKind: 'component' },
			);
			return;
		}
		const nextPath =
			detach.path !== undefined
				? normalizeResourceFolderPath(detach.path)
				: normalizeResourceFolderPath(existing.path);
		const nextMatchName =
			detach.newName !== undefined
				? existing.kind === 'component'
					? detach.newName
					: renamedResourceFileName(primaryResourceFileName(existing), detach.newName)
				: resourceBranchMatchName(existing);
		const nextFileName = existing.kind === 'component' ? `${nextMatchName}.xml` : nextMatchName;
		if (nextPath === normalizeResourceFolderPath(main.path) && nextMatchName === resourceBranchMatchName(main)) {
			pushSupportIssue(
				issues,
				'invalid_resource_payload',
				`${operationPath}.detachTo`,
				'setResourceBranchOverride.detachTo must move or rename the override away from the main resource path/name.',
				{ operationKind: operation.kind, resourceKind: existing.kind },
			);
			return;
		}
		if (existing.kind !== 'component' && !(existing.sourceBytes instanceof Uint8Array)) {
			pushSupportIssue(
				issues,
				'unavailable_resource_source_bytes',
				`${operationPath}.detachTo`,
				`Cannot detach override resource "${describeValue(pkg.id)}/${describeValue(existing.id)}" without hydrated primary source bytes.`,
				{ operationKind: operation.kind, resourceKind: existing.kind },
			);
			return;
		}
		const collision = findOutputTargetCollision(pkg, operation.branch, nextPath, nextFileName, existing);
		if (collision) {
			pushSupportIssue(
				issues,
				'resource_folder_conflict',
				`${operationPath}.detachTo`,
				`Detaching override resource "${describeValue(existing.id)}" to "${describeValue(nextPath)}${describeValue(nextFileName)}" in branch "${describeValue(operation.branch)}" conflicts with "${describeValue(collision)}".`,
				{ operationKind: operation.kind, resourceKind: existing.kind },
			);
		}
		// Ensure detach target does not accidentally match a DIFFERENT main resource!
		const collidingMain = pkg.resources.find(
			(candidate) =>
				!candidate.branch &&
				candidate.kind === existing.kind &&
				normalizeResourceFolderPath(candidate.path) === nextPath &&
				resourceBranchMatchName(candidate) === nextMatchName,
		);
		if (collidingMain) {
			pushSupportIssue(
				issues,
				'resource_folder_conflict',
				`${operationPath}.detachTo`,
				`Detaching override resource "${describeValue(existing.id)}" to "${describeValue(nextPath)}${describeValue(nextMatchName)}" would bind it to main resource "${describeValue(collidingMain.id)}".`,
				{ operationKind: operation.kind, resourceKind: existing.kind },
			);
		}
		return;
	}

	// Unlinking without removeOverride or detachTo while an aligned override still sits on disk cannot survive XML reload.
	pushSupportIssue(
		issues,
		'invalid_resource_payload',
		operationPath,
		`Cannot unlink branch override "${describeValue(existing.id)}" without detachTo or removeOverride: true because FairyGUI XML derives branchItemIds from matching (branch, kind, path, name).`,
		{ operationKind: operation.kind, resourceKind: existing.kind },
	);
}

export function applySetResourceBranchOverride(
	project: UamProject,
	operation: SetResourceBranchOverrideOperation,
): void {
	const pkg = findPackageSpec(project, operation.selector.packageId);
	if (!pkg) throw new Error(`Package "${operation.selector.packageId}" was not found.`);
	const main = pkg.resources.find((resource) => resource.id === operation.selector.resourceId);
	if (!main) {
		throw new Error(
			`Resource "${operation.selector.resourceId}" was not found in package "${operation.selector.packageId}".`,
		);
	}
	if (main.branch) {
		throw new Error('setResourceBranchOverride.selector must target a main-branch resource.');
	}

	if (operation.overrideResourceId !== null) {
		const override = pkg.resources.find((resource) => resource.id === operation.overrideResourceId);
		if (!override) {
			throw new Error(
				`Override resource "${operation.overrideResourceId}" was not found in package "${pkg.id}".`,
			);
		}
		ensureBranchInPackage(pkg, operation.branch);
		const targetPath = normalizeResourceFolderPath(main.path);
		const targetMatchName = resourceBranchMatchName(main);
		const needsMoveOrRename =
			normalizeResourceFolderPath(override.path) !== targetPath ||
			resourceBranchMatchName(override) !== targetMatchName;
		if (needsMoveOrRename) {
			if (override.kind !== 'component') {
				pinAssetSourcePath(override);
				setAssetPrimaryFileName(override, targetMatchName);
				override.name = resourceNameFromFileName(targetMatchName);
			} else {
				override.name = main.name;
			}
			override.path = targetPath;
			ensureAncestorFolders(pkg, operation.branch, targetPath);
		}
		syncPackageBranchItemIds(pkg);
		return;
	}

	const existing = findCurrentBranchOverride(pkg, main, operation.branch);
	if (!existing) {
		const slotIndex = pkg.branchNames.indexOf(operation.branch);
		if (slotIndex >= 0 && slotIndex < main.branchItemIds.length) {
			main.branchItemIds[slotIndex] = '';
		}
		return;
	}
	if (operation.removeOverride) {
		const index = pkg.resources.indexOf(existing);
		if (index >= 0) pkg.resources.splice(index, 1);
		syncPackageBranchItemIds(pkg);
		return;
	}
	if (operation.detachTo) {
		const nextPath =
			operation.detachTo.path !== undefined
				? normalizeResourceFolderPath(operation.detachTo.path)
				: normalizeResourceFolderPath(existing.path);
		if (existing.kind !== 'component') {
			pinAssetSourcePath(existing);
			if (operation.detachTo.newName !== undefined) {
				const nextFile = renamedResourceFileName(primaryResourceFileName(existing), operation.detachTo.newName);
				setAssetPrimaryFileName(existing, nextFile);
				existing.name = resourceNameFromFileName(nextFile);
			}
		} else if (operation.detachTo.newName !== undefined) {
			existing.name = operation.detachTo.newName;
		}
		existing.path = nextPath;
		ensureAncestorFolders(pkg, operation.branch, nextPath);
		syncPackageBranchItemIds(pkg);
	}
}

export function validateMoveResourceToPackageOperation(
	projected: UamProject,
	operation: MoveResourceToPackageOperation,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
): void {
	const sourcePkg = findPackageSpec(projected, operation.selector.packageId);
	if (!sourcePkg) {
		pushSupportIssue(
			issues,
			'invalid_package_selector',
			`${operationPath}.selector.packageId`,
			`Package "${describeValue(operation.selector.packageId)}" was not found.`,
			{ operationKind: operation.kind },
		);
	}
	const targetPkg = findPackageSpec(projected, operation.toPackageId);
	if (!targetPkg) {
		pushSupportIssue(
			issues,
			'invalid_package_selector',
			`${operationPath}.toPackageId`,
			`Target package "${describeValue(operation.toPackageId)}" was not found.`,
			{ operationKind: operation.kind },
		);
	}
	if (operation.selector.packageId === operation.toPackageId) {
		pushSupportIssue(
			issues,
			'invalid_resource_payload',
			`${operationPath}.toPackageId`,
			'moveResourceToPackage requires a different destination package.',
			{ operationKind: operation.kind },
		);
	}
	const rawToPath = operation.toPath ?? '/';
	if (!isSafeResourcePath(rawToPath)) {
		pushSupportIssue(
			issues,
			'invalid_resource_path',
			`${operationPath}.toPath`,
			'moveResourceToPackage.toPath must be a safe package-relative folder path.',
			{ operationKind: operation.kind },
		);
	}
	if (targetPkg && operation.toIndex !== undefined) {
		if (
			!Number.isInteger(operation.toIndex) ||
			operation.toIndex < 0 ||
			operation.toIndex > targetPkg.resources.length
		) {
			pushSupportIssue(
				issues,
				'invalid_resource_index',
				`${operationPath}.toIndex`,
				`Insertion index must be an integer between 0 and ${targetPkg.resources.length}.`,
				{ operationKind: operation.kind },
			);
		}
	}
	const resource = findResourceSpec(projected, operation.selector);
	if (!resource) {
		if (sourcePkg) {
			pushSupportIssue(
				issues,
				'invalid_resource_selector',
				`${operationPath}.selector.resourceId`,
				`Resource "${describeValue(operation.selector.packageId)}/${describeValue(operation.selector.resourceId)}" was not found.`,
				{ operationKind: operation.kind },
			);
		}
		return;
	}
	if (resource.kind === 'component') {
		pushSupportIssue(
			issues,
			'unsupported_resource_mutation',
			`${operationPath}.selector.resourceId`,
			'moveResourceToPackage only supports non-component asset resources; use moveComponent for components.',
			{ operationKind: operation.kind, resourceKind: resource.kind },
		);
		return;
	}
	if (!(resource.sourceBytes instanceof Uint8Array)) {
		pushSupportIssue(
			issues,
			'unavailable_resource_source_bytes',
			`${operationPath}.selector.resourceId`,
			`Resource "${describeValue(operation.selector.packageId)}/${describeValue(resource.id)}" has no hydrated primary source bytes.`,
			{ operationKind: operation.kind, resourceKind: resource.kind },
		);
	}
	if (resource.branch) {
		pushSupportIssue(
			issues,
			'unsupported_resource_mutation',
			`${operationPath}.selector.resourceId`,
			'Branch variant resources cannot be moved across packages independently.',
			{ operationKind: operation.kind, resourceKind: resource.kind },
		);
	}
	if (resource.branchItemIds.some(Boolean)) {
		pushSupportIssue(
			issues,
			'branch_referenced',
			`${operationPath}.selector.resourceId`,
			`Resource "${describeValue(operation.selector.packageId)}/${describeValue(resource.id)}" has active branch overrides and cannot be moved across packages.`,
			{ operationKind: operation.kind, resourceKind: resource.kind },
		);
	}
	if (targetPkg && sourcePkg && targetPkg !== sourcePkg) {
		if (targetPkg.resources.some((candidate) => candidate.id === resource.id)) {
			pushSupportIssue(
				issues,
				'duplicate_resource_id',
				`${operationPath}.selector.resourceId`,
				`Resource id "${describeValue(resource.id)}" already exists in package "${describeValue(targetPkg.id)}".`,
				{ operationKind: operation.kind, resourceKind: resource.kind },
			);
		}
		if (isSafeResourcePath(rawToPath)) {
			const collision = findOutputTargetCollision(targetPkg, '', rawToPath, resourceOutputFileName(resource));
			if (collision) {
				pushSupportIssue(
					issues,
					'invalid_resource_path',
					`${operationPath}.toPath`,
					`Moving resource "${describeValue(resource.id)}" to "${describeValue(normalizeResourceFolderPath(rawToPath))}${describeValue(resourceOutputFileName(resource))}" in package "${describeValue(targetPkg.id)}" conflicts with "${describeValue(collision)}".`,
					{ operationKind: operation.kind, resourceKind: resource.kind },
				);
			}
		}
	}

	// Outbound same-package-only dependencies fail closed.
	if (resource.kind === 'font') {
		if (resource.font.textureId) {
			pushSupportIssue(
				issues,
				'invalid_resource_reference',
				`${operationPath}.selector.resourceId`,
				`Bitmap font "${describeValue(resource.id)}" depends on same-package texture "${describeValue(resource.font.textureId)}" and cannot be moved across packages alone.`,
				{ operationKind: operation.kind, resourceKind: resource.kind },
			);
		}
		const fileName = resource.fileName || resource.name;
		if (!EXTERNAL_FONT_PATTERN.test(fileName) && resource.sourceBytes instanceof Uint8Array) {
			if (isBinaryFnt(resource.sourceBytes)) {
				pushSupportIssue(
					issues,
					'unsupported_resource_mutation',
					`${operationPath}.selector.resourceId`,
					`Binary BMFont "${describeValue(resource.id)}" cannot be safely moved across packages.`,
					{ operationKind: operation.kind, resourceKind: resource.kind },
				);
			} else {
				const text = new TextDecoder().decode(resource.sourceBytes);
				const hasGlyphImg = text.split(/\r?\n/).some(
					(line) =>
						line
							.replace(/^\ufeff/, '')
							.trimStart()
							.startsWith('char ') && FNT_CHAR_IMG_PATTERN.test(line),
				);
				if (hasGlyphImg) {
					pushSupportIssue(
						issues,
						'invalid_resource_reference',
						`${operationPath}.selector.resourceId`,
						`Bitmap font "${describeValue(resource.id)}" references same-package glyph images in its .fnt file and cannot be moved across packages alone.`,
						{ operationKind: operation.kind, resourceKind: resource.kind },
					);
				}
			}
		}
	} else if (resource.kind === 'spine' || resource.kind === 'dragonBones') {
		if (resource.skeleton.requireIds.length > 0) {
			pushSupportIssue(
				issues,
				'invalid_resource_reference',
				`${operationPath}.selector.resourceId`,
				`Skeleton resource "${describeValue(resource.id)}" depends on same-package requireIds and cannot be moved across packages alone.`,
				{ operationKind: operation.kind, resourceKind: resource.kind },
			);
		}
	}

	// Inbound references must either be cross-package-capable or belong to the destination package.
	const { sites, uninspectedBitmapFonts } = walkInboundReferenceSites(projected, operation.selector);
	if (resource.kind === 'image' && uninspectedBitmapFonts.length > 0) {
		const firstFont = uninspectedBitmapFonts[0]!;
		pushSupportIssue(
			issues,
			'unavailable_resource_source_bytes',
			`${operationPath}.selector`,
			`Cannot move image "${describeValue(operation.selector.packageId)}/${describeValue(resource.id)}" because bitmap font "${describeValue(firstFont.packageId)}/${describeValue(firstFont.resourceId)}" has no hydrated .fnt sourceBytes to check glyph references.`,
			{ operationKind: operation.kind, resourceKind: resource.kind },
		);
	}
	for (const site of sites) {
		if (!site.location.retargetable || !site.rewrite) {
			pushSupportIssue(
				issues,
				'unsupported_resource_mutation',
				site.location.path,
				site.location.unsupportedReason ??
					`Reference at "${site.location.path}" cannot be updated for moveResourceToPackage.`,
				{ operationKind: operation.kind, resourceKind: resource.kind },
			);
			continue;
		}
		if (site.location.samePackageOnly && site.location.ownerPackageId !== operation.toPackageId) {
			pushSupportIssue(
				issues,
				'invalid_resource_reference',
				site.location.path,
				`Reference at "${site.location.path}" (${site.location.kind}) requires a same-package resource in "${describeValue(site.location.ownerPackageId)}" and blocks moving "${describeValue(resource.id)}" to "${describeValue(operation.toPackageId)}".`,
				{ operationKind: operation.kind, resourceKind: resource.kind },
			);
		}
	}
}

export function applyMoveResourceToPackage(project: UamProject, operation: MoveResourceToPackageOperation): void {
	const sourcePkg = findPackageSpec(project, operation.selector.packageId);
	if (!sourcePkg) throw new Error(`Package "${operation.selector.packageId}" was not found.`);
	const targetPkg = findPackageSpec(project, operation.toPackageId);
	if (!targetPkg) throw new Error(`Target package "${operation.toPackageId}" was not found.`);
	if (sourcePkg === targetPkg) {
		throw new Error('moveResourceToPackage requires a different destination package.');
	}
	const sourceIndex = sourcePkg.resources.findIndex((candidate) => candidate.id === operation.selector.resourceId);
	const resource = sourcePkg.resources[sourceIndex];
	if (!resource || resource.kind === 'component') {
		throw new Error(
			`Binary resource "${operation.selector.resourceId}" was not found in package "${sourcePkg.id}".`,
		);
	}
	if (targetPkg.resources.some((candidate) => candidate.id === resource.id)) {
		throw new Error(`Resource id "${resource.id}" already exists in package "${targetPkg.id}".`);
	}
	const insertAt = operation.toIndex === undefined ? targetPkg.resources.length : operation.toIndex;
	if (!Number.isInteger(insertAt) || insertAt < 0 || insertAt > targetPkg.resources.length) {
		throw new Error(`moveResourceToPackage.toIndex ${insertAt} is out of bounds.`);
	}

	const { sites } = walkInboundReferenceSites(project, operation.selector);
	const normalizedToPath = normalizeResourceFolderPath(operation.toPath ?? '/');

	sourcePkg.resources.splice(sourceIndex, 1);
	resource.path = normalizedToPath;
	resource.sourcePath = defaultAssetSourcePath(resource);
	resource.branchItemIds = targetPkg.branchNames.map(() => '');
	ensureAncestorFolders(targetPkg, '', normalizedToPath);
	targetPkg.resources.splice(insertAt, 0, resource);

	const next = {
		packageId: targetPkg.id,
		resourceId: resource.id,
		displayFileName: resourceDisplayFileName(resource),
	};
	let hasCrossPackageReference = false;
	for (let index = sites.length - 1; index >= 0; index -= 1) {
		const site = sites[index]!;
		if (!site.location.retargetable || !site.rewrite) {
			throw new Error(
				site.location.unsupportedReason ?? `Reference at "${site.location.path}" cannot be rewritten.`,
			);
		}
		site.rewrite(next);
		if (site.location.ownerPackageId !== targetPkg.id) {
			hasCrossPackageReference = true;
		}
	}
	if (hasCrossPackageReference) {
		resource.exported = true;
	}
}
