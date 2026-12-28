import { isValidProjectType } from '../project-types.js';
import { applyRenameController, applyRenameTransition } from './behavior-rename.js';
import {
	applyComponentPropertiesUpdate,
	applyDisplayNodePropsUpdate,
	applyImageResourcePropsUpdate,
} from './property-updates.js';
import {
	applyMoveResourceToPackage,
	applySetResourceBranchOverride,
	packageHasBranchData,
	syncPackageBranchItemIds,
} from './resource-governance.js';
import { applyResourceReferenceRetarget } from './resource-references.js';
import type {
	UamAssetResource,
	UamComponentResource,
	UamDisplayNode,
	UamListNode,
	UamPackage,
	UamProject,
	UamTreeNode,
} from './model.js';
import { deriveFontMetadataFromFnt } from '../utils/fnt-parser.js';
import { probeRasterImageDimensions, rasterImageFormatFromFileName } from '../utils/image-info.js';
import { normalizeResourceFolderPath, resourceFolderName, resourceFolderParentPath } from '../utils/resource-folder.js';
import { deriveMovieClipModelFromJta } from '../utils/jta-parser.js';
import { normalizeUamProject, normalizeUamProjectInternal } from './normalize.js';
import { collectResourceFolderSubtree, remapResourceFolderSubtreePath } from './preflight/resource-folders.js';
import { defaultAssetSourcePath } from './project-source-files.js';
import {
	UamTransactionError,
	type UamControllerSelector,
	type UamGearSelector,
	type UamTransactionOperation,
	type UamTransitionSelector,
} from './transaction-contracts.js';
import {
	asTransactionError,
	findComponentSpec,
	findComponentSpecWithPath,
	findDisplayNodeSpecWithPath,
	findPackageSpec,
	findResourceSpecWithPath,
	isDisplayListRewriteOperation,
	isLifecycleOperation,
	isResourceLifecycleOperation,
	isUamNativeOperation,
	renamedResourceFileName,
	selectorDetails,
	type UamDisplayListRewriteOperation,
	type UamLifecycleOperation,
	type UamResourceLifecycleOperation,
	type UamResourceFolderLifecycleOperation,
	withDefaultOwnPackageRef,
} from './transaction-shared.js';

function clonePackageSnapshot(project: UamProject, pkg: UamPackage): UamPackage {
	const cloned = normalizeUamProject({ ...project, packages: [pkg] }).packages[0]!;
	for (const resource of cloned.resources) {
		if (resource.kind !== 'component') {
			canonicalizeMovieClipSnapshot(resource);
			canonicalizeFontSnapshot(resource);
		}
	}
	return cloned;
}

function canonicalizeFontSnapshot(resource: UamAssetResource): UamAssetResource {
	if (resource.kind !== 'font' || !(resource.sourceBytes instanceof Uint8Array)) return resource;
	const fileName = assetPrimaryFileName(resource) || resource.name;
	if (/\.(?:ttf|ttc|otf)$/i.test(fileName)) return resource;
	const derived = deriveFontMetadataFromFnt(resource.sourceBytes);
	const hasFntDirectives =
		derived.ttf ||
		derived.tint ||
		derived.autoScale ||
		derived.hasChannel ||
		derived.fontSize > 0 ||
		derived.xAdvance !== 0 ||
		derived.lineHeight > 0;
	if (!hasFntDirectives && resource.font.fontSize > 0) {
		return resource;
	}
	resource.font = {
		...resource.font,
		ttf: derived.ttf,
		tint: derived.tint,
		autoScale: derived.autoScale,
		hasChannel: derived.hasChannel,
		fontSize: derived.fontSize,
		xAdvance: derived.xAdvance,
		lineHeight: derived.lineHeight,
	};
	return resource;
}

function canonicalizeMovieClipSnapshot(resource: UamAssetResource): UamAssetResource {
	if (resource.kind !== 'movieClip' || !(resource.sourceBytes instanceof Uint8Array)) return resource;
	const derived = deriveMovieClipModelFromJta(resource.sourceBytes);
	resource.dimensions = { ...derived.dimensions };
	resource.movieClip = {
		interval: derived.interval,
		repeatDelay: derived.repeatDelay,
		swing: derived.swing,
		smoothing: resource.movieClip.smoothing,
		frames: derived.frames.map(({ textureIndex: _textureIndex, ...frame }) => ({ ...frame, spriteId: '' })),
	};
	return resource;
}

function cloneComponentSnapshot(
	project: UamProject,
	pkg: UamPackage,
	component: UamComponentResource,
): UamComponentResource {
	const resource = normalizeUamProject({
		...project,
		packages: [{ ...pkg, resources: [component] }],
	}).packages[0]?.resources[0];
	if (!resource || resource.kind !== 'component') {
		throw new Error('Expected a component lifecycle payload.');
	}
	return resource;
}

function cloneAssetSnapshot(project: UamProject, pkg: UamPackage, resource: UamAssetResource): UamAssetResource {
	const cloned = normalizeUamProject({
		...project,
		packages: [{ ...pkg, resources: [resource] }],
	}).packages[0]?.resources[0];
	if (!cloned || cloned.kind === 'component') throw new Error('Expected a binary resource lifecycle payload.');
	return canonicalizeFontSnapshot(canonicalizeMovieClipSnapshot(cloned));
}

function requirePackageSpec(project: UamProject, packageId: string): UamPackage {
	const pkg = findPackageSpec(project, packageId);
	if (!pkg) throw new Error(`Package "${packageId}" was not found.`);
	return pkg;
}

function assertInsertionIndex(index: number, length: number, label: string): void {
	if (!Number.isInteger(index) || index < 0 || index > length) {
		throw new Error(`${label} ${index} is out of bounds.`);
	}
}

export function applyUamLifecycleOperation(project: UamProject, operation: UamLifecycleOperation): void {
	switch (operation.kind) {
		case 'addBranch':
			project.branches = [...project.branches, operation.branch].sort((left, right) => left.localeCompare(right));
			return;
		case 'renameBranch': {
			const previousName = operation.selector.branch;
			project.branches = project.branches
				.map((branch) => (branch === previousName ? operation.newName : branch))
				.sort((left, right) => left.localeCompare(right));
			for (const pkg of project.packages) {
				pkg.branchNames = pkg.branchNames.map((branch) =>
					branch === previousName ? operation.newName : branch,
				);
				for (const folder of pkg.folders) if (folder.branch === previousName) folder.branch = operation.newName;
				for (const resource of pkg.resources)
					if (resource.branch === previousName) resource.branch = operation.newName;
			}
			return;
		}
		case 'removeBranch': {
			const branchName = operation.selector.branch;
			project.branches = project.branches.filter((branch) => branch !== branchName);
			for (const pkg of project.packages) {
				const slotIndex = pkg.branchNames.indexOf(branchName);
				if (slotIndex < 0) continue;
				pkg.branchNames.splice(slotIndex, 1);
				for (const resource of pkg.resources) resource.branchItemIds.splice(slotIndex, 1);
			}
			return;
		}
		case 'addPackage': {
			if (findPackageSpec(project, operation.package.id)) {
				throw new Error(`Package id "${operation.package.id}" already exists.`);
			}
			if (project.packages.some((pkg) => pkg.name === operation.package.name)) {
				throw new Error(`Package name "${operation.package.name}" already exists.`);
			}
			assertInsertionIndex(operation.atIndex, project.packages.length, 'addPackage.atIndex');
			project.packages.splice(operation.atIndex, 0, clonePackageSnapshot(project, operation.package));
			return;
		}
		case 'renamePackage': {
			const pkg = requirePackageSpec(project, operation.selector.packageId);
			if (project.packages.some((candidate) => candidate !== pkg && candidate.name === operation.newName)) {
				throw new Error(`Package name "${operation.newName}" already exists.`);
			}
			pkg.name = operation.newName;
			return;
		}
		case 'removePackage': {
			const index = project.packages.findIndex((pkg) => pkg.id === operation.selector.packageId);
			if (index < 0) throw new Error(`Package "${operation.selector.packageId}" was not found.`);
			project.packages.splice(index, 1);
			return;
		}
		case 'addComponent': {
			const pkg = requirePackageSpec(project, operation.selector.packageId);
			if (pkg.resources.some((resource) => resource.id === operation.component.id)) {
				throw new Error(`Resource id "${operation.component.id}" already exists in package "${pkg.id}".`);
			}
			assertInsertionIndex(operation.atIndex, pkg.resources.length, 'addComponent.atIndex');
			pkg.resources.splice(operation.atIndex, 0, cloneComponentSnapshot(project, pkg, operation.component));
			if (packageHasBranchData(pkg)) syncPackageBranchItemIds(pkg);
			return;
		}
		case 'removeComponent': {
			const pkg = requirePackageSpec(project, operation.selector.packageId);
			const index = pkg.resources.findIndex((resource) => resource.id === operation.selector.componentResourceId);
			if (index < 0 || pkg.resources[index]?.kind !== 'component') {
				throw new Error(
					`Component "${operation.selector.componentResourceId}" was not found in package "${pkg.id}".`,
				);
			}
			pkg.resources.splice(index, 1);
			if (packageHasBranchData(pkg)) syncPackageBranchItemIds(pkg);
			return;
		}
		case 'moveComponent': {
			const source = requirePackageSpec(project, operation.selector.packageId);
			const target = requirePackageSpec(project, operation.toPackageId);
			if (source === target) throw new Error('moveComponent requires a different destination package.');
			const sourceIndex = source.resources.findIndex(
				(resource) => resource.id === operation.selector.componentResourceId,
			);
			const component = source.resources[sourceIndex];
			if (!component || component.kind !== 'component') {
				throw new Error(
					`Component "${operation.selector.componentResourceId}" was not found in package "${source.id}".`,
				);
			}
			if (target.resources.some((resource) => resource.id === component.id)) {
				throw new Error(`Resource id "${component.id}" already exists in package "${target.id}".`);
			}
			assertInsertionIndex(operation.toIndex, target.resources.length, 'moveComponent.toIndex');
			source.resources.splice(sourceIndex, 1);
			target.resources.splice(operation.toIndex, 0, component);
			if (packageHasBranchData(source)) syncPackageBranchItemIds(source);
			if (packageHasBranchData(target)) syncPackageBranchItemIds(target);
			return;
		}
	}
}

function requireComponentSpec(
	project: UamProject,
	selector: { packageId: string; componentResourceId: string },
): UamComponentResource {
	const found = findResourceSpecWithPath(project, {
		packageId: selector.packageId,
		resourceId: selector.componentResourceId,
	});
	if (!found) {
		if (!findPackageSpec(project, selector.packageId)) {
			throw new Error(`Package "${selector.packageId}" was not found.`);
		}
		throw new Error(`Resource "${selector.componentResourceId}" was not found in package "${selector.packageId}".`);
	}
	if (found.resource.kind !== 'component') {
		throw new Error(`Resource "${selector.componentResourceId}" is not a component.`);
	}
	return found.resource;
}

function requireDisplayNodeSpec(
	project: UamProject,
	selector: { packageId: string; componentResourceId: string; displayNodeId: string },
): { component: UamComponentResource; node: UamDisplayNode } {
	const component = requireComponentSpec(project, selector);
	const node = component.component.displayList.find((candidate) => candidate.id === selector.displayNodeId);
	if (!node) {
		throw new Error(
			`Display node "${selector.displayNodeId}" was not found in component "${selector.componentResourceId}".`,
		);
	}
	return { component, node };
}

function resolveUniqueControllerIndex(component: UamComponentResource, selector: UamControllerSelector): number {
	const matches: number[] = [];
	for (const [index, controller] of component.component.controllers.entries()) {
		if (controller.name === selector.controllerName) matches.push(index);
	}
	if (matches.length === 0) {
		throw new Error(
			`Controller "${selector.controllerName}" was not found in component "${selector.componentResourceId}".`,
		);
	}
	if (matches.length > 1) {
		throw new UamTransactionError(
			`Controller selector "${selector.controllerName}" is ambiguous in component "${selector.componentResourceId}".`,
			{
				code: 'selector_ambiguity',
				selector: selectorDetails(selector as unknown as Record<string, unknown>),
			},
		);
	}
	return matches[0]!;
}

function resolveUniqueTransitionIndex(component: UamComponentResource, selector: UamTransitionSelector): number {
	const matches: number[] = [];
	for (const [index, transition] of component.component.transitions.entries()) {
		if (transition.name === selector.transitionName) matches.push(index);
	}
	if (matches.length === 0) {
		throw new Error(
			`Transition "${selector.transitionName}" was not found in component "${selector.componentResourceId}".`,
		);
	}
	if (matches.length > 1) {
		throw new UamTransactionError(
			`Transition selector "${selector.transitionName}" is ambiguous in component "${selector.componentResourceId}".`,
			{
				code: 'selector_ambiguity',
				selector: selectorDetails(selector as unknown as Record<string, unknown>),
			},
		);
	}
	return matches[0]!;
}

function hasControllerGear(node: UamDisplayNode, selector: Pick<UamGearSelector, 'kind' | 'controllerName'>): boolean {
	return node.gears.some((gear) => gear.kind === selector.kind && gear.controllerName === selector.controllerName);
}

function resolveUniqueGearIndex(node: UamDisplayNode, selector: UamGearSelector): number {
	const matches: number[] = [];
	for (const [index, gear] of node.gears.entries()) {
		if (gear.kind === selector.kind && gear.controllerName === selector.controllerName) {
			matches.push(index);
		}
	}
	if (matches.length === 0) {
		throw new Error(
			`${selector.kind} gear for controller "${selector.controllerName}" was not found on node "${selector.displayNodeId}".`,
		);
	}
	if (matches.length > 1) {
		throw new UamTransactionError(
			`${selector.kind} gear selector is ambiguous on node "${selector.displayNodeId}" for controller "${selector.controllerName}".`,
			{
				code: 'selector_ambiguity',
				selector: selectorDetails(selector as unknown as Record<string, unknown>),
			},
		);
	}
	return matches[0]!;
}

function assetPrimaryFileName(resource: UamAssetResource): string {
	return (
		('fileName' in resource ? resource.fileName : undefined) ??
		('file' in resource ? resource.file : undefined) ??
		''
	);
}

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

function pinAssetSourcePath(resource: UamAssetResource): void {
	if (resource.sourceBytes !== undefined && !resource.sourcePath) {
		resource.sourcePath = defaultAssetSourcePath(resource);
	}
}

export function applyUamDisplayListRewriteOperation(
	project: UamProject,
	operation: UamDisplayListRewriteOperation,
	options?: { validateAttachedGears?: boolean },
): void {
	switch (operation.kind) {
		case 'attachDisplayNode': {
			const component = findComponentSpec(project, operation.selector);
			if (!component) {
				throw new Error(
					`Component "${operation.selector.componentResourceId}" was not found in package "${operation.selector.packageId}".`,
				);
			}
			if (component.component.displayList.some((node) => node.id === operation.node.id)) {
				throw new Error(
					`attachDisplayNode target component "${component.id}" already contains node id "${operation.node.id}".`,
				);
			}
			assertInsertionIndex(
				operation.atIndex,
				component.component.displayList.length,
				'attachDisplayNode.atIndex',
			);
			const attachedNode = structuredClone(
				withDefaultOwnPackageRef(operation.selector.packageId, operation.node),
			);
			if (options?.validateAttachedGears && attachedNode.gears.length > 0) {
				const seen = new Set<string>();
				for (const gear of attachedNode.gears) {
					const gearSelector: UamGearSelector = {
						packageId: operation.selector.packageId,
						componentResourceId: operation.selector.componentResourceId,
						displayNodeId: attachedNode.id,
						kind: gear.kind,
						controllerName: gear.controllerName,
					};
					const key = `${gear.kind}\0${gear.controllerName}`;
					if (seen.has(key)) {
						throw new UamTransactionError(
							`${gearSelector.kind} gear for controller "${gearSelector.controllerName}" already exists on node "${gearSelector.displayNodeId}".`,
							{
								code: 'selector_ambiguity',
								selector: selectorDetails(gearSelector as unknown as Record<string, unknown>),
							},
						);
					}
					seen.add(key);
					resolveUniqueControllerIndex(component, {
						packageId: gearSelector.packageId,
						componentResourceId: gearSelector.componentResourceId,
						controllerName: gearSelector.controllerName,
					});
				}
			}
			component.component.displayList.splice(operation.atIndex, 0, attachedNode);
			return;
		}
		case 'detachDisplayNode': {
			const found = findDisplayNodeSpecWithPath(project, operation.selector);
			if (!found) {
				throw new Error(
					`Display node "${operation.selector.displayNodeId}" was not found in component "${operation.selector.componentResourceId}".`,
				);
			}
			const nodeIndex = found.component.component.displayList.indexOf(found.node);
			found.component.component.displayList.splice(nodeIndex, 1);
			return;
		}
		case 'moveDisplayNode': {
			const found = findDisplayNodeSpecWithPath(project, operation.selector);
			if (!found) {
				throw new Error(
					`Display node "${operation.selector.displayNodeId}" was not found in component "${operation.selector.componentResourceId}".`,
				);
			}
			const list = found.component.component.displayList;
			if (!Number.isInteger(operation.toIndex) || operation.toIndex < 0 || operation.toIndex >= list.length) {
				throw new Error(`moveDisplayNode.toIndex ${operation.toIndex} is out of bounds.`);
			}
			const fromIndex = list.indexOf(found.node);
			if (fromIndex !== operation.toIndex) {
				list.splice(fromIndex, 1);
				list.splice(operation.toIndex, 0, found.node);
			}
			return;
		}
	}
}

export function applyUamResourceLifecycleOperation(
	project: UamProject,
	operation: UamResourceLifecycleOperation,
): void {
	const pkg = requirePackageSpec(project, operation.selector.packageId);
	switch (operation.kind) {
		case 'addResource':
			if (pkg.resources.some((resource) => resource.id === operation.resource.id)) {
				throw new Error(`Resource id "${operation.resource.id}" already exists in package "${pkg.id}".`);
			}
			assertInsertionIndex(
				operation.atIndex === undefined ? pkg.resources.length : operation.atIndex,
				pkg.resources.length,
				'addResource.atIndex',
			);
			pkg.resources.splice(
				operation.atIndex === undefined ? pkg.resources.length : operation.atIndex,
				0,
				cloneAssetSnapshot(project, pkg, operation.resource),
			);
			if (packageHasBranchData(pkg)) syncPackageBranchItemIds(pkg);
			return;
		case 'removeResource': {
			const resourceIndex = pkg.resources.findIndex((resource) => resource.id === operation.selector.resourceId);
			const resource = pkg.resources[resourceIndex];
			if (!resource || resource.kind === 'component') {
				throw new Error(
					`Binary resource "${operation.selector.resourceId}" was not found in package "${pkg.id}".`,
				);
			}
			pkg.resources.splice(resourceIndex, 1);
			if (packageHasBranchData(pkg)) syncPackageBranchItemIds(pkg);
		}
	}
}

export function applyUamResourceFolderLifecycleOperation(
	project: UamProject,
	operation: UamResourceFolderLifecycleOperation,
): void {
	const pkg = requirePackageSpec(project, operation.selector.packageId);
	if (operation.kind === 'addResourceFolder') {
		pkg.folders.push({
			branch: operation.branch ?? '',
			path: normalizeResourceFolderPath(operation.path),
			favorite: operation.favorite ?? false,
			atlas: operation.atlas ?? '',
		});
		return;
	}

	const branch = operation.selector.branch ?? '';
	const folderIndex = pkg.folders.findIndex(
		(folder) => folder.branch === branch && folder.path === operation.selector.path,
	);
	const folder = pkg.folders[folderIndex];
	if (!folder) {
		throw new Error(`Resource folder "${branch}:${operation.selector.path}" was not found in package "${pkg.id}".`);
	}

	switch (operation.kind) {
		case 'renameResourceFolder': {
			const sourceRoot = folder.path;
			const targetRoot = normalizeResourceFolderPath(
				`${resourceFolderParentPath(sourceRoot)}/${operation.newName}`,
			);
			const { folders, resources } = collectResourceFolderSubtree(pkg, branch, sourceRoot);
			for (const entry of folders) {
				entry.path = remapResourceFolderSubtreePath(entry.path, sourceRoot, targetRoot);
			}
			for (const resource of resources) {
				if (resource.kind !== 'component') pinAssetSourcePath(resource);
				resource.path = remapResourceFolderSubtreePath(resource.path, sourceRoot, targetRoot);
			}
			if (packageHasBranchData(pkg)) syncPackageBranchItemIds(pkg);
			return;
		}
		case 'moveResourceFolder': {
			const sourceRoot = folder.path;
			const targetRoot = normalizeResourceFolderPath(`${operation.toPath}/${resourceFolderName(sourceRoot)}`);
			const { folders, resources } = collectResourceFolderSubtree(pkg, branch, sourceRoot);
			for (const entry of folders) {
				entry.path = remapResourceFolderSubtreePath(entry.path, sourceRoot, targetRoot);
			}
			for (const resource of resources) {
				if (resource.kind !== 'component') pinAssetSourcePath(resource);
				resource.path = remapResourceFolderSubtreePath(resource.path, sourceRoot, targetRoot);
			}
			if (packageHasBranchData(pkg)) syncPackageBranchItemIds(pkg);
			return;
		}
		case 'removeResourceFolder': {
			if (!operation.recursive) {
				pkg.folders.splice(folderIndex, 1);
				return;
			}
			const { folders, resources } = collectResourceFolderSubtree(pkg, branch, folder.path);
			const removedFolders = new Set(folders);
			const removedResources = new Set(resources);
			pkg.folders = pkg.folders.filter((entry) => !removedFolders.has(entry));
			pkg.resources = pkg.resources.filter((entry) => !removedResources.has(entry));
			if (packageHasBranchData(pkg)) syncPackageBranchItemIds(pkg);
		}
	}
}

export function canApplyOperationsInUam(operations: UamTransactionOperation[]): boolean {
	return (
		operations.every(isUamNativeOperation) &&
		(!operations.some(isDisplayListRewriteOperation) ||
			operations.some(isLifecycleOperation) ||
			operations.some(isResourceLifecycleOperation))
	);
}

export function applyUamNativeOperation(
	project: UamProject,
	operation: UamTransactionOperation,
	options?: { validateAttachedGears?: boolean },
): void {
	switch (operation.kind) {
		case 'updateProjectSettings':
			project.settings = structuredClone(operation.settings);
			return;
		case 'setProjectType': {
			if (!isValidProjectType(operation.projectType)) {
				throw new Error(`Invalid projectType "${String(operation.projectType)}".`);
			}
			project.projectType = operation.projectType;
			return;
		}
		case 'updatePackageSettings': {
			const pkg = requirePackageSpec(project, operation.selector.packageId);
			pkg.compressPNG = operation.settings.compressPNG;
			pkg.jpegQuality = operation.settings.jpegQuality;
			pkg.publish = structuredClone(operation.settings.publish);
			return;
		}
		case 'renameResource': {
			const found = findResourceSpecWithPath(project, operation.selector);
			if (!found) {
				throw new Error(
					`Resource "${operation.selector.resourceId}" was not found in package "${operation.selector.packageId}".`,
				);
			}
			if (found.resource.kind === 'component') {
				found.resource.name = operation.newName;
				if (packageHasBranchData(found.pkg)) syncPackageBranchItemIds(found.pkg);
				return;
			}
			pinAssetSourcePath(found.resource);
			const fileName = renamedResourceFileName(assetPrimaryFileName(found.resource), operation.newName);
			if (!fileName) {
				throw new Error(`Resource "${found.resource.name}" does not define a primary source file.`);
			}
			setAssetPrimaryFileName(found.resource, fileName);
			found.resource.name = resourceNameFromFileName(fileName);
			if (packageHasBranchData(found.pkg)) syncPackageBranchItemIds(found.pkg);
			return;
		}
		case 'moveResource': {
			const found = findResourceSpecWithPath(project, operation.selector);
			if (!found) {
				throw new Error(
					`Resource "${operation.selector.resourceId}" was not found in package "${operation.selector.packageId}".`,
				);
			}
			if (found.resource.kind !== 'component') pinAssetSourcePath(found.resource);
			found.resource.path = operation.toPath;
			if (packageHasBranchData(found.pkg)) syncPackageBranchItemIds(found.pkg);
			return;
		}
		case 'moveResourceToPackage':
			applyMoveResourceToPackage(project, operation);
			return;
		case 'setResourceBranchOverride':
			applySetResourceBranchOverride(project, operation);
			return;
		case 'replaceResourceBytes': {
			const found = findResourceSpecWithPath(project, operation.selector);
			if (!found) {
				throw new Error(
					`Resource "${operation.selector.resourceId}" was not found in package "${operation.selector.packageId}".`,
				);
			}
			if (found.resource.kind === 'component') {
				throw new Error('Expected a binary package resource.');
			}
			const resource = found.resource;
			let imageInfo: ReturnType<typeof probeRasterImageDimensions> = null;
			if (resource.kind === 'image') {
				const targetFileName = operation.fileName ?? assetPrimaryFileName(resource);
				const expectedFormat = rasterImageFormatFromFileName(targetFileName);
				imageInfo = probeRasterImageDimensions(operation.sourceBytes);
				if (!expectedFormat) {
					throw new Error(`Image resource "${resource.name}" uses an unsupported source format.`);
				}
				if (!imageInfo || imageInfo.format !== expectedFormat) {
					throw new Error(`Image replacement bytes do not match source file "${targetFileName}".`);
				}
			} else if (resource.kind === 'movieClip') {
				deriveMovieClipModelFromJta(operation.sourceBytes);
			}
			if (resource.sourceBytes === undefined && !resource.sourcePath) {
				throw new Error(`Resource "${resource.name}" has no hydrated primary source bytes.`);
			}
			if (resource.kind === 'image' && operation.fileName !== undefined) {
				pinAssetSourcePath(resource);
				setAssetPrimaryFileName(resource, operation.fileName);
				resource.name = resourceNameFromFileName(operation.fileName);
			} else {
				resource.sourcePath = resource.sourcePath || defaultAssetSourcePath(resource);
			}
			resource.sourceBytes = new Uint8Array(operation.sourceBytes);
			if (resource.kind === 'image' && imageInfo) {
				resource.dimensions = { width: imageInfo.width, height: imageInfo.height };
			} else if (resource.kind === 'movieClip') {
				canonicalizeMovieClipSnapshot(resource);
			} else if (resource.kind === 'font') {
				canonicalizeFontSnapshot(resource);
			}
			return;
		}
		case 'setComponentProps': {
			const found = findComponentSpecWithPath(project, operation.selector);
			if (!found) {
				throw new Error(
					`Component "${operation.selector.componentResourceId}" was not found in package "${operation.selector.packageId}".`,
				);
			}
			if (operation.props.size !== undefined) {
				found.resource.component.size = { ...operation.props.size };
			}
			if (operation.props.properties !== undefined) {
				found.resource.component.properties = applyComponentPropertiesUpdate(
					found.resource.component.properties,
					operation.props.properties,
				);
			}
			if (operation.props.customData !== undefined) {
				found.resource.component.customData = operation.props.customData;
			}
			if (operation.props.relations !== undefined) {
				if (operation.props.relations.length === 0) {
					delete found.resource.component.relations;
				} else {
					found.resource.component.relations = operation.props.relations.map((relation) => ({
						targetNodeId: relation.targetNodeId,
						type: relation.type,
						usePercent: relation.usePercent,
					}));
				}
			}
			return;
		}
		case 'setResourceFavorite': {
			const found = findResourceSpecWithPath(project, operation.selector);
			if (!found) {
				throw new Error(
					`Resource "${operation.selector.resourceId}" was not found in package "${operation.selector.packageId}".`,
				);
			}
			found.resource.favorite = operation.favorite;
			return;
		}
		case 'setResourceFolderFavorite': {
			const pkg = requirePackageSpec(project, operation.selector.packageId);
			const branch = operation.selector.branch ?? '';
			const folder = pkg.folders.find(
				(candidate) => candidate.branch === branch && candidate.path === operation.selector.path,
			);
			if (!folder) {
				throw new Error(
					`Resource folder "${branch}:${operation.selector.path}" was not found in package "${pkg.id}".`,
				);
			}
			folder.favorite = operation.favorite;
			return;
		}
		case 'setResourceFolderAtlas': {
			const pkg = requirePackageSpec(project, operation.selector.packageId);
			const branch = operation.selector.branch ?? '';
			const folder = pkg.folders.find(
				(candidate) => candidate.branch === branch && candidate.path === operation.selector.path,
			);
			if (!folder) {
				throw new Error(
					`Resource folder "${branch}:${operation.selector.path}" was not found in package "${pkg.id}".`,
				);
			}
			folder.atlas = operation.atlas;
			return;
		}
		case 'setResourceExported': {
			const found = findResourceSpecWithPath(project, operation.selector);
			if (!found) {
				throw new Error(
					`Resource "${operation.selector.resourceId}" was not found in package "${operation.selector.packageId}".`,
				);
			}
			found.resource.exported = operation.exported;
			return;
		}
		case 'setImageResourceProps': {
			const found = findResourceSpecWithPath(project, operation.selector);
			if (!found || found.resource.kind !== 'image') {
				throw new Error(
					`Image resource "${operation.selector.resourceId}" was not found in package "${operation.selector.packageId}".`,
				);
			}
			found.resource.image = applyImageResourcePropsUpdate(found.resource.image, operation.props);
			return;
		}
		case 'setMovieClipResourceProps': {
			const found = findResourceSpecWithPath(project, operation.selector);
			if (!found || found.resource.kind !== 'movieClip') {
				throw new Error(
					`MovieClip resource "${operation.selector.resourceId}" was not found in package "${operation.selector.packageId}".`,
				);
			}
			if (operation.props.textureSetMode !== undefined) {
				if (operation.props.textureSetMode) {
					found.resource.movieClip.textureSetMode = operation.props.textureSetMode;
				} else {
					delete found.resource.movieClip.textureSetMode;
				}
			}
			if (operation.props.smoothing !== undefined) {
				found.resource.movieClip.smoothing = operation.props.smoothing;
			}
			return;
		}
		case 'setFontResourceProps': {
			const found = findResourceSpecWithPath(project, operation.selector);
			if (!found || found.resource.kind !== 'font') {
				throw new Error(
					`Font resource "${operation.selector.resourceId}" was not found in package "${operation.selector.packageId}".`,
				);
			}
			if (operation.props.textureId !== undefined) found.resource.font.textureId = operation.props.textureId;
			if (operation.props.renderMode !== undefined) found.resource.font.renderMode = operation.props.renderMode;
			if (operation.props.samplePointSize !== undefined)
				found.resource.font.samplePointSize = operation.props.samplePointSize;
			return;
		}
		case 'setSkeletonResourceProps': {
			const found = findResourceSpecWithPath(project, operation.selector);
			if (!found || (found.resource.kind !== 'spine' && found.resource.kind !== 'dragonBones')) {
				throw new Error(
					`Skeleton resource "${operation.selector.resourceId}" was not found in package "${operation.selector.packageId}".`,
				);
			}
			if (operation.props.dimensions !== undefined) {
				found.resource.dimensions = { ...operation.props.dimensions };
			}
			if (operation.props.anchorX !== undefined) found.resource.skeleton.anchorX = operation.props.anchorX;
			if (operation.props.anchorY !== undefined) found.resource.skeleton.anchorY = operation.props.anchorY;
			if (operation.props.requireIds !== undefined)
				found.resource.skeleton.requireIds = [...operation.props.requireIds];
			if (operation.props.atlasNames !== undefined)
				found.resource.skeleton.atlasNames = [...operation.props.atlasNames];
			return;
		}
		case 'retargetResourceReferences': {
			applyResourceReferenceRetarget(project, operation);
			return;
		}
		case 'setDisplayNodeProps': {
			const found = findDisplayNodeSpecWithPath(project, operation.selector);
			if (!found) {
				throw new Error(
					`Display node "${operation.selector.displayNodeId}" was not found in component "${operation.selector.componentResourceId}".`,
				);
			}
			applyDisplayNodePropsUpdate(found.node, operation.props);
			return;
		}
		case 'setListTreeView': {
			const { component, node } = requireDisplayNodeSpec(project, operation.selector);
			if (node.kind !== 'list' && node.kind !== 'tree') {
				throw new Error(`Display node "${operation.selector.displayNodeId}" is not a list or tree node.`);
			}
			const nodeIndex = component.component.displayList.indexOf(node);
			if (operation.treeView) {
				if (node.kind === 'tree') {
					node.treeView = true;
					if (operation.indent !== undefined) node.indent = operation.indent;
					if (operation.clickToExpand !== undefined) node.clickToExpand = operation.clickToExpand;
				} else {
					const { kind: _kind, ...rest } = node;
					const treeNode: UamTreeNode = {
						...rest,
						kind: 'tree',
						treeView: true,
						indent: operation.indent ?? 15,
						clickToExpand: operation.clickToExpand ?? 0,
						listItems: node.listItems.map((item) => ({
							...item,
							isFolder: item.isFolder ?? false,
						})),
					};
					component.component.displayList[nodeIndex] = treeNode;
				}
			} else if (node.kind === 'tree') {
				const {
					kind: _kind,
					treeView: _treeView,
					indent: _indent,
					clickToExpand: _clickToExpand,
					...rest
				} = node;
				const listNode: UamListNode = {
					...rest,
					kind: 'list',
					listItems: node.listItems.map((item) => ({
						...item,
						level: 0,
						isFolder: null,
					})),
				};
				component.component.displayList[nodeIndex] = listNode;
			}
			return;
		}
		case 'addResource':
		case 'removeResource':
			applyUamResourceLifecycleOperation(project, operation);
			return;
		case 'addResourceFolder':
		case 'renameResourceFolder':
		case 'moveResourceFolder':
		case 'removeResourceFolder':
			applyUamResourceFolderLifecycleOperation(project, operation);
			return;
		case 'addBranch':
		case 'renameBranch':
		case 'removeBranch':
		case 'addPackage':
		case 'renamePackage':
		case 'removePackage':
		case 'addComponent':
		case 'removeComponent':
		case 'moveComponent':
			applyUamLifecycleOperation(project, operation);
			return;
		case 'addController': {
			const component = requireComponentSpec(project, operation.selector);
			if (component.component.controllers.some((c) => c.name === operation.selector.controllerName)) {
				throw new Error(
					`Controller "${operation.selector.controllerName}" already exists in component "${operation.selector.componentResourceId}".`,
				);
			}
			component.component.controllers.push(structuredClone(operation.controller));
			return;
		}
		case 'updateController': {
			const component = requireComponentSpec(project, operation.selector);
			const index = resolveUniqueControllerIndex(component, operation.selector);
			component.component.controllers[index] = structuredClone(operation.controller);
			return;
		}
		case 'removeController': {
			const component = requireComponentSpec(project, operation.selector);
			const index = resolveUniqueControllerIndex(component, operation.selector);
			component.component.controllers.splice(index, 1);
			return;
		}
		case 'renameController':
			applyRenameController(project, operation);
			return;
		case 'addTransition': {
			const component = requireComponentSpec(project, operation.selector);
			if (component.component.transitions.some((t) => t.name === operation.selector.transitionName)) {
				throw new Error(
					`Transition "${operation.selector.transitionName}" already exists in component "${operation.selector.componentResourceId}".`,
				);
			}
			component.component.transitions.push(structuredClone(operation.transition));
			return;
		}
		case 'updateTransition': {
			const component = requireComponentSpec(project, operation.selector);
			const index = resolveUniqueTransitionIndex(component, operation.selector);
			component.component.transitions[index] = structuredClone(operation.transition);
			return;
		}
		case 'removeTransition': {
			const component = requireComponentSpec(project, operation.selector);
			const index = resolveUniqueTransitionIndex(component, operation.selector);
			component.component.transitions.splice(index, 1);
			return;
		}
		case 'renameTransition':
			applyRenameTransition(project, operation);
			return;
		case 'addLookGear':
		case 'addGear': {
			const { component, node } = requireDisplayNodeSpec(project, operation.selector);
			if (hasControllerGear(node, operation.selector)) {
				throw new UamTransactionError(
					`${operation.selector.kind} gear for controller "${operation.selector.controllerName}" already exists on node "${operation.selector.displayNodeId}".`,
					{
						code: 'selector_ambiguity',
						selector: selectorDetails(operation.selector as unknown as Record<string, unknown>),
					},
				);
			}
			resolveUniqueControllerIndex(component, {
				packageId: operation.selector.packageId,
				componentResourceId: operation.selector.componentResourceId,
				controllerName: operation.selector.controllerName,
			});
			node.gears.push(structuredClone(operation.gear));
			return;
		}
		case 'updateLookGear':
		case 'updateGear': {
			const { component, node } = requireDisplayNodeSpec(project, operation.selector);
			const index = resolveUniqueGearIndex(node, operation.selector);
			resolveUniqueControllerIndex(component, {
				packageId: operation.selector.packageId,
				componentResourceId: operation.selector.componentResourceId,
				controllerName: operation.selector.controllerName,
			});
			node.gears.splice(index, 1);
			node.gears.push(structuredClone(operation.gear));
			return;
		}
		case 'removeLookGear':
		case 'removeGear': {
			const { node } = requireDisplayNodeSpec(project, operation.selector);
			const index = resolveUniqueGearIndex(node, operation.selector);
			node.gears.splice(index, 1);
			return;
		}
		case 'attachDisplayNode':
		case 'detachDisplayNode':
		case 'moveDisplayNode':
			applyUamDisplayListRewriteOperation(project, operation, options);
			return;
		default:
			throw new Error(
				`UAM-native transaction path does not support operation "${(operation as { kind: string }).kind}".`,
			);
	}
}

export function applyUamNativeOperations(
	project: UamProject,
	operations: UamTransactionOperation[],
	options?: { cloneBytes?: boolean; validateAttachedGears?: boolean },
): UamProject {
	const result = normalizeUamProjectInternal(project, { cloneBytes: options?.cloneBytes ?? true });
	for (const [opIndex, operation] of operations.entries()) {
		try {
			applyUamNativeOperation(result, operation, options);
		} catch (error) {
			throw asTransactionError(error, {
				code: error instanceof UamTransactionError ? error.code : 'execution_failure',
				opIndex,
				opId: operation.opId,
				opKind: operation.kind,
				selector:
					'selector' in operation
						? selectorDetails(operation.selector as unknown as Record<string, unknown>)
						: undefined,
			});
		}
	}
	return normalizeUamProjectInternal(result, { cloneBytes: false });
}
