import {
	normalizeResourceFolderPath,
	resourceFolderName,
	resourceFolderParentPath,
} from '../../utils/resource-folder.js';
import type { UamComponentProperties, UamProject } from '../model.js';
import { createDefaultUamComponentProperties } from '../normalize.js';
import { applyComponentPropertiesUpdate } from '../property-updates.js';
import { planResourceReferenceRetarget } from '../resource-references.js';
import type {
	RetargetResourceReferencesOperation,
	SetComponentPropsOperation,
	SetListTreeViewOperation,
	UamTransactionNoopPolicy,
	UamTransactionOperation,
	UamTransactionSupportIssue,
} from '../transaction-contracts.js';
import { findComponentSpec, findPackageSpec, findProjectedResource } from '../transaction-shared.js';
import { COMPONENT_PROPERTY_KEYS, isValidUamComponentProperties } from '../validate.js';
import { validateDisplayPropsPayload } from './display.js';
import {
	validateComponentPayload,
	validateLifecycleInsertionIndex,
	validatePackagePayload,
} from './lifecycle-checks.js';
import {
	collectResourceFolderSubtree,
	findResourceFolderSubtreeCollision,
	folderBranch,
	folderContainsItems,
	folderParentExists,
	folderPathConflictsWithResource,
	isSafeResourceFolderPath,
	resourceFolderMaxAtlasIndexAt,
	validateResourceFolderAtlas,
	validateResourceFolderSelector,
} from './resource-folders.js';
import { validateAssetResourcePayload } from './resources.js';
import {
	pushSupportIssue,
	validateDisplayNodePayload,
	validateLifecycleComponentSelector,
	validateLifecyclePackageSelector,
	validateTouchedDisplayNodeKind,
} from './support.js';
import { describeValue, hasExactKeys, isIntegerBetween, isSafeBranchName, isSafePackageName } from './values.js';

const COMPONENT_PROPERTY_KEY_SET = new Set<string>(COMPONENT_PROPERTY_KEYS);

export function validateSetComponentPropsOperation(
	project: UamProject,
	operation: SetComponentPropsOperation,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
	projectedProperties?: UamComponentProperties,
): UamComponentProperties | undefined {
	const component = validateLifecycleComponentSelector(
		project,
		operation.selector,
		`${operationPath}.selector`,
		issues,
		operation.kind,
	);
	const keys = Object.keys(operation.props);
	if (
		keys.length === 0 ||
		keys.some((key) => key !== 'size' && key !== 'properties' && key !== 'customData' && key !== 'relations')
	) {
		pushSupportIssue(
			issues,
			'invalid_component_payload',
			`${operationPath}.props`,
			'setComponentProps.props must contain at least one of: size, properties, customData, relations.',
			{ operationKind: operation.kind },
		);
	}
	if (operation.props.size !== undefined) {
		const size = operation.props.size;
		if (
			!size ||
			typeof size !== 'object' ||
			Object.keys(size).length !== 2 ||
			!Number.isFinite(size.width) ||
			size.width < 0 ||
			!Number.isFinite(size.height) ||
			size.height < 0
		) {
			pushSupportIssue(
				issues,
				'invalid_component_payload',
				`${operationPath}.props.size`,
				'Component size must contain finite non-negative width and height values.',
				{ operationKind: operation.kind },
			);
		}
	}
	let nextProperties: UamComponentProperties | undefined;
	if (operation.props.properties !== undefined) {
		const patch = operation.props.properties;
		const definedEntries =
			patch && typeof patch === 'object' && !Array.isArray(patch)
				? Object.entries(patch).filter(([, value]) => value !== undefined)
				: [];
		if (definedEntries.length === 0 || definedEntries.some(([key]) => !COMPONENT_PROPERTY_KEY_SET.has(key))) {
			pushSupportIssue(
				issues,
				'invalid_component_payload',
				`${operationPath}.props.properties`,
				'Component properties must be a non-empty valid partial or complete property snapshot.',
				{ operationKind: operation.kind },
			);
		} else {
			const base =
				projectedProperties ?? component?.component.properties ?? createDefaultUamComponentProperties();
			const merged = applyComponentPropertiesUpdate(base, patch);
			if (!isValidUamComponentProperties(merged)) {
				pushSupportIssue(
					issues,
					'invalid_component_payload',
					`${operationPath}.props.properties`,
					'Component properties must produce a valid component property snapshot.',
					{ operationKind: operation.kind },
				);
			} else {
				nextProperties = merged;
			}
		}
	}
	if (operation.props.customData !== undefined && typeof operation.props.customData !== 'string') {
		pushSupportIssue(
			issues,
			'invalid_component_payload',
			`${operationPath}.props.customData`,
			'Component customData must be a string.',
			{ operationKind: operation.kind },
		);
	}
	if (operation.props.relations !== undefined) {
		const relations = operation.props.relations;
		const valid =
			Array.isArray(relations) &&
			relations.every(
				(entry) =>
					hasExactKeys(entry, ['targetNodeId', 'type', 'usePercent']) &&
					typeof entry.targetNodeId === 'string' &&
					entry.targetNodeId.length > 0 &&
					isIntegerBetween(entry.type, 0, 24) &&
					typeof entry.usePercent === 'boolean',
			);
		if (!valid) {
			pushSupportIssue(
				issues,
				'invalid_component_payload',
				`${operationPath}.props.relations`,
				'Component relations must be an array of { targetNodeId (non-empty), type (0..24), usePercent } entries.',
				{ operationKind: operation.kind },
			);
		}
	}
	return nextProperties;
}

type BranchLifecycleOp = Extract<UamTransactionOperation, { kind: 'addBranch' | 'renameBranch' | 'removeBranch' }>;
type PackageComponentLifecycleOp = Extract<
	UamTransactionOperation,
	{ kind: 'addPackage' | 'renamePackage' | 'removePackage' | 'addComponent' | 'removeComponent' | 'moveComponent' }
>;
type ResourceAssetLifecycleOp = Extract<UamTransactionOperation, { kind: 'addResource' | 'removeResource' }>;
type ResourceFolderLifecycleOp = Extract<
	UamTransactionOperation,
	{
		kind:
			| 'addResourceFolder'
			| 'renameResourceFolder'
			| 'moveResourceFolder'
			| 'removeResourceFolder'
			| 'setResourceFolderFavorite'
			| 'setResourceFolderAtlas';
	}
>;
type DisplayLifecycleOp = Extract<
	UamTransactionOperation,
	{ kind: 'attachDisplayNode' | 'detachDisplayNode' | 'moveDisplayNode' | 'setDisplayNodeProps' }
>;

export function validateBranchLifecycleOperation(
	projected: UamProject,
	operation: BranchLifecycleOp,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
): void {
	switch (operation.kind) {
		case 'addBranch':
			if (!isSafeBranchName(operation.branch)) {
				pushSupportIssue(
					issues,
					'invalid_branch_name',
					`${operationPath}.branch`,
					'Branch must be a safe non-reserved output path segment.',
					{ operationKind: operation.kind },
				);
			}
			if (projected.branches.includes(operation.branch)) {
				pushSupportIssue(
					issues,
					'duplicate_branch_name',
					`${operationPath}.branch`,
					`Branch "${describeValue(operation.branch)}" already exists.`,
					{ operationKind: operation.kind },
				);
			}
			break;
		case 'renameBranch': {
			const branchName = operation.selector.branch;
			if (!projected.branches.includes(branchName)) {
				pushSupportIssue(
					issues,
					'invalid_branch_selector',
					`${operationPath}.selector.branch`,
					`Branch "${describeValue(branchName)}" was not found.`,
					{ operationKind: operation.kind },
				);
			}
			if (!isSafeBranchName(operation.newName)) {
				pushSupportIssue(
					issues,
					'invalid_branch_name',
					`${operationPath}.newName`,
					'Branch must be a safe non-reserved output path segment.',
					{ operationKind: operation.kind },
				);
			}
			if (projected.branches.includes(operation.newName)) {
				pushSupportIssue(
					issues,
					'duplicate_branch_name',
					`${operationPath}.newName`,
					`Branch "${describeValue(operation.newName)}" already exists.`,
					{ operationKind: operation.kind },
				);
			}
			break;
		}
		case 'removeBranch': {
			const branchName = operation.selector.branch;
			if (!projected.branches.includes(branchName)) {
				pushSupportIssue(
					issues,
					'invalid_branch_selector',
					`${operationPath}.selector.branch`,
					`Branch "${describeValue(branchName)}" was not found.`,
					{ operationKind: operation.kind },
				);
			}
			break;
		}
	}
}

export function validatePackageAndComponentLifecycleOperation(
	projected: UamProject,
	operation: PackageComponentLifecycleOp,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
): void {
	switch (operation.kind) {
		case 'addPackage': {
			validatePackagePayload(projected, operation.package, `${operationPath}.package`, issues, operation.kind);
			if (findPackageSpec(projected, operation.package.id)) {
				pushSupportIssue(
					issues,
					'duplicate_package_id',
					`${operationPath}.package.id`,
					`Package id "${describeValue(operation.package.id)}" already exists.`,
					{ operationKind: operation.kind },
				);
			}
			if (projected.packages.some((pkg) => pkg.name === operation.package.name)) {
				pushSupportIssue(
					issues,
					'duplicate_package_name',
					`${operationPath}.package.name`,
					`Package name "${describeValue(operation.package.name)}" already exists.`,
					{ operationKind: operation.kind },
				);
			}
			validateLifecycleInsertionIndex(
				operation.atIndex,
				projected.packages.length,
				`${operationPath}.atIndex`,
				'invalid_package_index',
				issues,
				operation.kind,
			);
			break;
		}
		case 'renamePackage': {
			const pkg = validateLifecyclePackageSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			if (!isSafePackageName(operation.newName)) {
				pushSupportIssue(
					issues,
					'invalid_package_payload',
					`${operationPath}.newName`,
					'Package name must be a safe output path segment.',
					{ operationKind: operation.kind },
				);
			}
			if (
				pkg &&
				projected.packages.some((candidate) => candidate !== pkg && candidate.name === operation.newName)
			) {
				pushSupportIssue(
					issues,
					'duplicate_package_name',
					`${operationPath}.newName`,
					`Package name "${describeValue(operation.newName)}" already exists.`,
					{ operationKind: operation.kind },
				);
			}
			break;
		}
		case 'removePackage':
			validateLifecyclePackageSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			break;
		case 'addComponent': {
			const pkg = validateLifecyclePackageSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			if (pkg) {
				validateComponentPayload(
					projected,
					pkg,
					operation.component,
					`${operationPath}.component`,
					issues,
					operation.kind,
				);
				if (pkg.resources.some((resource) => resource.id === operation.component.id)) {
					pushSupportIssue(
						issues,
						'duplicate_component_id',
						`${operationPath}.component.id`,
						`Resource id "${describeValue(operation.component.id)}" already exists in package "${describeValue(pkg.id)}".`,
						{ operationKind: operation.kind },
					);
				}
				validateLifecycleInsertionIndex(
					operation.atIndex,
					pkg.resources.length,
					`${operationPath}.atIndex`,
					'invalid_component_index',
					issues,
					operation.kind,
				);
			}
			break;
		}
		case 'removeComponent':
			validateLifecycleComponentSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			break;
		case 'moveComponent': {
			const component = validateLifecycleComponentSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			const target = findPackageSpec(projected, operation.toPackageId);
			if (!target) {
				pushSupportIssue(
					issues,
					'invalid_package_selector',
					`${operationPath}.toPackageId`,
					`Package "${describeValue(operation.toPackageId)}" was not found.`,
					{ operationKind: operation.kind },
				);
			}
			if (operation.selector.packageId === operation.toPackageId) {
				pushSupportIssue(
					issues,
					'invalid_component_move',
					`${operationPath}.toPackageId`,
					'moveComponent requires a different destination package.',
					{ operationKind: operation.kind },
				);
			}
			if (component && target) {
				if (target.resources.some((resource) => resource.id === component.id)) {
					pushSupportIssue(
						issues,
						'duplicate_component_id',
						`${operationPath}.selector.componentResourceId`,
						`Resource id "${describeValue(component.id)}" already exists in package "${describeValue(target.id)}".`,
						{ operationKind: operation.kind },
					);
				}
				validateLifecycleInsertionIndex(
					operation.toIndex,
					target.resources.length,
					`${operationPath}.toIndex`,
					'invalid_component_index',
					issues,
					operation.kind,
				);
			}
			break;
		}
	}
}

export function validateResourceAssetLifecycleOperation(
	projected: UamProject,
	operation: ResourceAssetLifecycleOp,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
): void {
	if (operation.kind === 'addResource') {
		const pkg = validateLifecyclePackageSelector(
			projected,
			operation.selector,
			`${operationPath}.selector`,
			issues,
			operation.kind,
		);
		if (pkg) {
			validateAssetResourcePayload(
				projected,
				[operation],
				0,
				operation.selector,
				operation.resource,
				operationPath,
				issues,
				operation.kind,
			);
			validateLifecycleInsertionIndex(
				operation.atIndex === undefined ? pkg.resources.length : operation.atIndex,
				pkg.resources.length,
				`${operationPath}.atIndex`,
				'invalid_resource_index',
				issues,
				operation.kind,
			);
		}
		return;
	}
	const resource = findProjectedResource(projected, [operation], 0, operation.selector);
	if (!resource || resource.kind === 'component') {
		pushSupportIssue(
			issues,
			'invalid_resource_selector',
			`${operationPath}.selector.resourceId`,
			`Binary resource "${describeValue(operation.selector.resourceId)}" was not found in package "${describeValue(operation.selector.packageId)}".`,
			{ operationKind: operation.kind },
		);
	}
}

export function validateResourceFolderLifecycleOperation(
	projected: UamProject,
	operations: UamTransactionOperation[],
	operationIndex: number,
	operation: ResourceFolderLifecycleOp,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
	noopPolicy: UamTransactionNoopPolicy = 'error',
): void {
	switch (operation.kind) {
		case 'addResourceFolder': {
			const pkg = validateLifecyclePackageSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			const branch = operation.branch ?? '';
			if (!isSafeResourceFolderPath(operation.path)) {
				pushSupportIssue(
					issues,
					'invalid_resource_folder_path',
					`${operationPath}.path`,
					'Resource folder path must be canonical, non-root, and traversal-free.',
					{ operationKind: operation.kind },
				);
			}
			if (branch && (!isSafePackageName(branch) || !projected.branches.includes(branch))) {
				pushSupportIssue(
					issues,
					'invalid_resource_folder_path',
					`${operationPath}.branch`,
					`Resource folder branch "${describeValue(branch)}" is not defined by the project.`,
					{ operationKind: operation.kind },
				);
			}
			validateResourceFolderAtlas(
				operation.atlas === undefined ? '' : operation.atlas,
				pkg ? resourceFolderMaxAtlasIndexAt(pkg, operations, operationIndex) : 10,
				`${operationPath}.atlas`,
				issues,
				operation.kind,
			);
			if (pkg && isSafeResourceFolderPath(operation.path)) {
				if (!folderParentExists(pkg, branch, operation.path)) {
					pushSupportIssue(
						issues,
						'invalid_resource_folder_path',
						`${operationPath}.path`,
						`Parent folder "${describeValue(resourceFolderParentPath(operation.path))}" does not exist.`,
						{ operationKind: operation.kind },
					);
				}
				if (
					pkg.folders.some((folder) => folder.branch === branch && folder.path === operation.path) ||
					folderPathConflictsWithResource(pkg, branch, operation.path)
				) {
					pushSupportIssue(
						issues,
						'resource_folder_conflict',
						`${operationPath}.path`,
						`Resource folder path "${describeValue(operation.path)}" already exists or conflicts with a resource.`,
						{ operationKind: operation.kind },
					);
				}
			}
			break;
		}
		case 'renameResourceFolder': {
			const found = validateResourceFolderSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			if (!isSafePackageName(operation.newName)) {
				pushSupportIssue(
					issues,
					'invalid_resource_folder_path',
					`${operationPath}.newName`,
					'renameResourceFolder.newName must be a safe folder name.',
					{ operationKind: operation.kind },
				);
			}
			if (found) {
				const branch = folderBranch(operation.selector);
				const { resources } = collectResourceFolderSubtree(found.pkg, branch, found.folder.path);
				for (const resource of resources) {
					if (resource.kind !== 'component' && !(resource.sourceBytes instanceof Uint8Array)) {
						pushSupportIssue(
							issues,
							'unavailable_resource_source_bytes',
							`${operationPath}.selector`,
							`Cannot rename folder "${describeValue(found.folder.path)}" because binary resource "${describeValue(found.pkg.id)}/${describeValue(resource.id)}" has no hydrated primary source bytes.`,
							{ operationKind: operation.kind, resourceKind: resource.kind },
						);
					}
				}
				if (isSafePackageName(operation.newName)) {
					const destination = normalizeResourceFolderPath(
						`${resourceFolderParentPath(found.folder.path)}/${operation.newName}`,
					);
					const collision =
						destination === found.folder.path
							? destination
							: findResourceFolderSubtreeCollision(found.pkg, branch, found.folder.path, destination);
					if (collision) {
						pushSupportIssue(
							issues,
							'resource_folder_conflict',
							`${operationPath}.newName`,
							`Resource folder path "${describeValue(collision)}" already exists or conflicts with another folder, resource, or package descriptor.`,
							{ operationKind: operation.kind },
						);
					}
				}
			}
			break;
		}
		case 'moveResourceFolder': {
			const found = validateResourceFolderSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			const branch = folderBranch(operation.selector);
			if (!isSafeResourceFolderPath(operation.toPath, true)) {
				pushSupportIssue(
					issues,
					'invalid_resource_folder_path',
					`${operationPath}.toPath`,
					'moveResourceFolder.toPath must be a canonical folder path or root.',
					{ operationKind: operation.kind },
				);
			}
			if (found && isSafeResourceFolderPath(operation.toPath, true)) {
				if (
					operation.toPath !== '/' &&
					!found.pkg.folders.some((folder) => folder.branch === branch && folder.path === operation.toPath)
				) {
					pushSupportIssue(
						issues,
						'invalid_resource_folder_path',
						`${operationPath}.toPath`,
						`Destination parent folder "${describeValue(operation.toPath)}" does not exist.`,
						{ operationKind: operation.kind },
					);
				}
				if (operation.toPath.toLowerCase().startsWith(found.folder.path.toLowerCase())) {
					pushSupportIssue(
						issues,
						'invalid_resource_folder_path',
						`${operationPath}.toPath`,
						'A resource folder cannot be moved into itself or one of its descendants.',
						{ operationKind: operation.kind },
					);
				}
				const { resources } = collectResourceFolderSubtree(found.pkg, branch, found.folder.path);
				for (const resource of resources) {
					if (resource.kind !== 'component' && !(resource.sourceBytes instanceof Uint8Array)) {
						pushSupportIssue(
							issues,
							'unavailable_resource_source_bytes',
							`${operationPath}.selector`,
							`Cannot move folder "${describeValue(found.folder.path)}" because binary resource "${describeValue(found.pkg.id)}/${describeValue(resource.id)}" has no hydrated primary source bytes.`,
							{ operationKind: operation.kind, resourceKind: resource.kind },
						);
					}
				}
				const destination = normalizeResourceFolderPath(
					`${operation.toPath}/${resourceFolderName(found.folder.path)}`,
				);
				const collision =
					destination === found.folder.path
						? destination
						: findResourceFolderSubtreeCollision(found.pkg, branch, found.folder.path, destination);
				if (collision) {
					pushSupportIssue(
						issues,
						'resource_folder_conflict',
						`${operationPath}.toPath`,
						`Resource folder path "${describeValue(collision)}" already exists or conflicts with another folder, resource, or package descriptor.`,
						{ operationKind: operation.kind },
					);
				}
			}
			break;
		}
		case 'removeResourceFolder': {
			const found = validateResourceFolderSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			if (found) {
				const branch = folderBranch(operation.selector);
				if (!operation.recursive) {
					if (folderContainsItems(found.pkg, branch, found.folder.path)) {
						pushSupportIssue(
							issues,
							'resource_folder_not_empty',
							`${operationPath}.selector`,
							'removeResourceFolder only supports empty folders unless recursive is true.',
							{ operationKind: operation.kind },
						);
					}
				} else {
					const { resources } = collectResourceFolderSubtree(found.pkg, branch, found.folder.path);
					for (const resource of resources) {
						if (resource.kind !== 'component' && !(resource.sourceBytes instanceof Uint8Array)) {
							pushSupportIssue(
								issues,
								'unavailable_resource_source_bytes',
								`${operationPath}.selector`,
								`Cannot recursively remove folder "${describeValue(found.folder.path)}" because binary resource "${describeValue(found.pkg.id)}/${describeValue(resource.id)}" has no hydrated primary source bytes.`,
								{ operationKind: operation.kind, resourceKind: resource.kind },
							);
						}
					}
				}
			}
			break;
		}
		case 'setResourceFolderFavorite':
			validateResourceFolderSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			break;
		case 'setResourceFolderAtlas': {
			const found = validateResourceFolderSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			const validAtlas = validateResourceFolderAtlas(
				operation.atlas,
				found ? resourceFolderMaxAtlasIndexAt(found.pkg, operations, operationIndex) : 10,
				`${operationPath}.atlas`,
				issues,
				operation.kind,
			);
			if (found && validAtlas && found.folder.atlas === operation.atlas && noopPolicy !== 'ignore') {
				pushSupportIssue(
					issues,
					'resource_folder_atlas_unchanged',
					`${operationPath}.atlas`,
					'setResourceFolderAtlas must change the selected folder atlas.',
					{ operationKind: operation.kind },
				);
			}
			break;
		}
	}
}

export function validateDisplayListLifecycleOperation(
	projected: UamProject,
	operation: DisplayLifecycleOp,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
	noopPolicy: UamTransactionNoopPolicy = 'error',
): void {
	switch (operation.kind) {
		case 'attachDisplayNode': {
			const component = validateLifecycleComponentSelector(
				projected,
				operation.selector,
				`${operationPath}.selector`,
				issues,
				operation.kind,
			);
			if (!Number.isInteger(operation.atIndex) || operation.atIndex < 0) {
				pushSupportIssue(
					issues,
					'invalid_attach_index',
					`${operationPath}.atIndex`,
					'attachDisplayNode.atIndex must be a non-negative integer.',
					{ operationKind: operation.kind },
				);
			}
			validateDisplayNodePayload(operation.node, operation.selector.packageId, `${operationPath}.node`, issues, {
				operationKind: operation.kind,
			});
			if (component && Number.isInteger(operation.atIndex) && operation.atIndex >= 0) {
				if (component.component.displayList.some((node) => node.id === operation.node.id)) {
					pushSupportIssue(
						issues,
						'invalid_display_node_selector',
						`${operationPath}.node.id`,
						`Component "${describeValue(component.id)}" already contains display node id "${describeValue(operation.node.id)}".`,
						{ operationKind: operation.kind },
					);
				} else if (operation.atIndex > component.component.displayList.length) {
					pushSupportIssue(
						issues,
						'invalid_attach_index',
						`${operationPath}.atIndex`,
						`attachDisplayNode.atIndex must be between 0 and ${component.component.displayList.length}.`,
						{ operationKind: operation.kind },
					);
				}
			}
			break;
		}
		case 'detachDisplayNode':
			validateTouchedDisplayNodeKind(
				projected,
				operation.selector,
				`${operationPath}.selector.displayNodeId`,
				issues,
				operation.kind,
			);
			break;
		case 'moveDisplayNode': {
			validateTouchedDisplayNodeKind(
				projected,
				operation.selector,
				`${operationPath}.selector.displayNodeId`,
				issues,
				operation.kind,
			);
			if (!Number.isInteger(operation.toIndex) || operation.toIndex < 0) {
				pushSupportIssue(
					issues,
					'invalid_attach_index',
					`${operationPath}.toIndex`,
					'moveDisplayNode.toIndex must be a non-negative integer.',
					{ operationKind: operation.kind },
				);
			} else {
				const component = findComponentSpec(projected, operation.selector);
				if (component && operation.toIndex >= component.component.displayList.length) {
					pushSupportIssue(
						issues,
						'invalid_attach_index',
						`${operationPath}.toIndex`,
						`moveDisplayNode.toIndex must be between 0 and ${Math.max(0, component.component.displayList.length - 1)}.`,
						{ operationKind: operation.kind },
					);
				}
			}
			break;
		}
		case 'setDisplayNodeProps':
			validateTouchedDisplayNodeKind(
				projected,
				operation.selector,
				`${operationPath}.selector.displayNodeId`,
				issues,
				operation.kind,
			);
			validateDisplayPropsPayload(operation, projected, operationPath, issues, undefined, noopPolicy);
			break;
	}
}

export function validateSetListTreeViewOperation(
	projected: UamProject,
	operation: SetListTreeViewOperation,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
	noopPolicy: UamTransactionNoopPolicy = 'error',
): void {
	const found = validateTouchedDisplayNodeKind(
		projected,
		operation.selector,
		`${operationPath}.selector.displayNodeId`,
		issues,
		operation.kind,
	);
	if (!operation.treeView) {
		if (operation.indent !== undefined) {
			pushSupportIssue(
				issues,
				'invalid_display_node_payload',
				`${operationPath}.indent`,
				'setListTreeView.indent is only valid when treeView is true.',
				{ operationKind: operation.kind, nodeKind: found?.node.kind, field: 'indent' },
			);
		}
		if (operation.clickToExpand !== undefined) {
			pushSupportIssue(
				issues,
				'invalid_display_node_payload',
				`${operationPath}.clickToExpand`,
				'setListTreeView.clickToExpand is only valid when treeView is true.',
				{ operationKind: operation.kind, nodeKind: found?.node.kind, field: 'clickToExpand' },
			);
		}
	} else {
		if (operation.indent !== undefined && (!Number.isFinite(operation.indent) || operation.indent < 0)) {
			pushSupportIssue(
				issues,
				'invalid_display_node_payload',
				`${operationPath}.indent`,
				'setListTreeView.indent must be a finite non-negative number.',
				{ operationKind: operation.kind, nodeKind: found?.node.kind, field: 'indent' },
			);
		}
		if (operation.clickToExpand !== undefined && !isIntegerBetween(operation.clickToExpand, 0, 2)) {
			pushSupportIssue(
				issues,
				'invalid_display_node_payload',
				`${operationPath}.clickToExpand`,
				'setListTreeView.clickToExpand must be an integer between 0 and 2.',
				{ operationKind: operation.kind, nodeKind: found?.node.kind, field: 'clickToExpand' },
			);
		}
	}
	if (!found) return;
	if (found.node.kind !== 'list' && found.node.kind !== 'tree') {
		pushSupportIssue(
			issues,
			'unsupported_display_node_mutation',
			`${operationPath}.selector.displayNodeId`,
			`setListTreeView only supports list or tree display nodes, not "${describeValue(found.node.kind)}".`,
			{ operationKind: operation.kind, nodeKind: found.node.kind },
		);
		return;
	}
	if (operation.treeView && found.node.kind === 'tree') {
		const nextIndent = operation.indent ?? found.node.indent;
		const nextClickToExpand = operation.clickToExpand ?? found.node.clickToExpand;
		if (nextIndent === found.node.indent && nextClickToExpand === found.node.clickToExpand) {
			if (noopPolicy !== 'ignore') {
				pushSupportIssue(
					issues,
					'display_node_props_unchanged',
					operationPath,
					'setListTreeView must change the target node kind or tree properties.',
					{ operationKind: operation.kind, nodeKind: found.node.kind },
				);
			}
		}
	} else if (!operation.treeView && found.node.kind === 'list') {
		if (noopPolicy !== 'ignore') {
			pushSupportIssue(
				issues,
				'display_node_props_unchanged',
				operationPath,
				'setListTreeView must change the target node kind.',
				{ operationKind: operation.kind, nodeKind: found.node.kind },
			);
		}
	}
}

export function validateRetargetResourceReferencesOperation(
	projected: UamProject,
	operation: RetargetResourceReferencesOperation,
	operationPath: string,
	issues: UamTransactionSupportIssue[],
): void {
	const issueCount = issues.length;
	const fromResource = findProjectedResource(projected, [], 0, operation.from);
	const toResource = findProjectedResource(projected, [], 0, operation.to);
	if (!fromResource) {
		pushSupportIssue(
			issues,
			'invalid_resource_selector',
			`${operationPath}.from.resourceId`,
			`Source resource "${describeValue(operation.from.packageId)}/${describeValue(operation.from.resourceId)}" was not found.`,
			{ operationKind: operation.kind },
		);
	}
	if (!toResource) {
		pushSupportIssue(
			issues,
			'invalid_resource_selector',
			`${operationPath}.to.resourceId`,
			`Target resource "${describeValue(operation.to.packageId)}/${describeValue(operation.to.resourceId)}" was not found.`,
			{ operationKind: operation.kind },
		);
	}
	if (operation.from.packageId === operation.to.packageId && operation.from.resourceId === operation.to.resourceId) {
		pushSupportIssue(
			issues,
			'invalid_resource_selector',
			`${operationPath}.to.resourceId`,
			'retargetResourceReferences requires distinct source and target resources.',
			{ operationKind: operation.kind },
		);
	}
	if (fromResource && toResource) {
		if (fromResource.kind !== toResource.kind) {
			pushSupportIssue(
				issues,
				'invalid_resource_payload',
				`${operationPath}.to`,
				`retargetResourceReferences requires matching resource kinds ("${fromResource.kind}" vs "${toResource.kind}").`,
				{ operationKind: operation.kind, resourceKind: fromResource.kind },
			);
		}
		if (fromResource.branch !== toResource.branch) {
			pushSupportIssue(
				issues,
				'unsupported_resource_mutation',
				`${operationPath}.to`,
				`retargetResourceReferences does not support retargeting across resource branches ("${fromResource.branch}" vs "${toResource.branch}").`,
				{ operationKind: operation.kind, resourceKind: fromResource.kind },
			);
		}
	}
	if (operation.paths !== undefined) {
		if (operation.paths.length === 0) {
			pushSupportIssue(
				issues,
				'invalid_resource_payload',
				`${operationPath}.paths`,
				'retargetResourceReferences.paths must not be empty when provided.',
				{ operationKind: operation.kind },
			);
		} else {
			const seen = new Set<string>();
			for (const [pathIndex, entry] of operation.paths.entries()) {
				if (!entry || seen.has(entry)) {
					pushSupportIssue(
						issues,
						'invalid_resource_payload',
						`${operationPath}.paths[${pathIndex}]`,
						entry
							? `Duplicate retarget reference path "${describeValue(entry)}".`
							: 'Retarget reference path must be a non-empty string.',
						{ operationKind: operation.kind },
					);
				}
				seen.add(entry);
			}
		}
	}
	if (
		operation.expectedReferenceCount !== undefined &&
		(!Number.isInteger(operation.expectedReferenceCount) || operation.expectedReferenceCount < 0)
	) {
		pushSupportIssue(
			issues,
			'invalid_resource_payload',
			`${operationPath}.expectedReferenceCount`,
			'retargetResourceReferences.expectedReferenceCount must be a non-negative integer.',
			{ operationKind: operation.kind },
		);
	}
	if (issues.length !== issueCount || !fromResource || !toResource) return;

	const plan = planResourceReferenceRetarget(projected, {
		from: operation.from,
		to: operation.to,
		paths: operation.paths,
	});
	if (!operation.paths && fromResource.kind === 'image' && plan.uninspectedBitmapFonts.length > 0) {
		const firstFont = plan.uninspectedBitmapFonts[0]!;
		pushSupportIssue(
			issues,
			'unavailable_resource_source_bytes',
			`${operationPath}.from`,
			`Cannot safely retarget image "${operation.from.packageId}/${operation.from.resourceId}" because bitmap font "${firstFont.packageId}/${firstFont.resourceId}" has no hydrated .fnt sourceBytes to check glyph references.`,
			{ operationKind: operation.kind, resourceKind: fromResource.kind },
		);
	}
	for (const missingPath of plan.missingPaths) {
		pushSupportIssue(
			issues,
			'invalid_resource_reference',
			`${operationPath}.paths`,
			`Reference path "${describeValue(missingPath)}" does not match an inbound reference to "${operation.from.packageId}/${operation.from.resourceId}".`,
			{ operationKind: operation.kind, resourceKind: fromResource.kind },
		);
	}
	for (const reference of plan.references) {
		if (!reference.retargetable) {
			pushSupportIssue(
				issues,
				'unsupported_resource_mutation',
				reference.path,
				reference.unsupportedReason ?? `Reference at "${reference.path}" cannot be retargeted.`,
				{ operationKind: operation.kind, resourceKind: fromResource.kind },
			);
			continue;
		}
		if (!reference.allowedKinds.includes(toResource.kind)) {
			pushSupportIssue(
				issues,
				'invalid_resource_reference',
				reference.path,
				`Reference at "${reference.path}" does not accept target resource kind "${toResource.kind}".`,
				{ operationKind: operation.kind, resourceKind: toResource.kind },
			);
		}
		if (reference.samePackageOnly && operation.to.packageId !== reference.ownerPackageId) {
			pushSupportIssue(
				issues,
				'invalid_resource_reference',
				reference.path,
				`Reference at "${reference.path}" requires a same-package resource in "${reference.ownerPackageId}", not "${operation.to.packageId}".`,
				{ operationKind: operation.kind, resourceKind: toResource.kind },
			);
		}
	}
	if (operation.expectedReferenceCount !== undefined && plan.references.length !== operation.expectedReferenceCount) {
		pushSupportIssue(
			issues,
			'invalid_resource_payload',
			`${operationPath}.expectedReferenceCount`,
			`Expected ${operation.expectedReferenceCount} inbound reference(s) to "${operation.from.packageId}/${operation.from.resourceId}", found ${plan.references.length}.`,
			{ operationKind: operation.kind, resourceKind: fromResource.kind },
		);
	}
}
