import type {
	UamAssetResource,
	UamComponentInstanceComboItem,
	UamComponentModel,
	UamComponentProperties,
	UamComponentPropertyOverride,
	UamComponentResource,
	UamControllerModel,
	UamDimensions,
	UamDisplayNode,
	UamGearBinding,
	UamGraphProperties,
	UamGroupProperties,
	UamImageProperties,
	UamImageResourceProperties,
	UamLoaderProperties,
	UamMovieClipProperties,
	UamLoader3DProperties,
	UamLookGearBinding,
	UamPackage,
	UamPackageSettings,
	UamPlainTextProperties,
	UamProject,
	UamRelation,
	UamTextInputProperties,
	UamTreeProperties,
	UamValidationIssue,
} from './model.js';
import type { ProjectType } from '../constants.js';
import type { LabelInputSettings } from '../properties/g-component.js';
import type { ProjectSettings } from '../types/settings.js';
import type { UAM_SUPPORTED_TRANSACTION_SCOPE } from './model.js';
import type { UamComponentExtensionRegistryInput } from './component-extensions.js';

export type UamTransactionNoopPolicy = 'error' | 'ignore';

export interface UamTransactionOptions {
	/** Optional host-injected registry validating custom component extension IDs and built-in base types. */
	componentExtensions?: UamComponentExtensionRegistryInput;
	/**
	 * Controls how no-op / unchanged updates (`display_node_props_unchanged`, `project_settings_unchanged`,
	 * `package_settings_unchanged`, `resource_folder_atlas_unchanged`) are handled.
	 * Defaults to `'error'`.
	 */
	noopPolicy?: UamTransactionNoopPolicy;
}

export interface UamResourceSelector {
	packageId: string;
	resourceId: string;
}

export interface UamPackageSelector {
	packageId: string;
}

export interface UamResourceFolderSelector extends UamPackageSelector {
	branch?: string;
	path: string;
}

export interface UamComponentSelector {
	packageId: string;
	componentResourceId: string;
}

export interface UamDisplayNodeSelector extends UamComponentSelector {
	displayNodeId: string;
}

export interface UamControllerSelector extends UamComponentSelector {
	controllerName: string;
}

export interface UamTransitionSelector extends UamComponentSelector {
	transitionName: string;
}

export interface UamLookGearSelector extends UamDisplayNodeSelector {
	kind: 'look';
	controllerName: string;
}

export interface UamGearSelector extends UamDisplayNodeSelector {
	kind: UamGearBinding['kind'];
	controllerName: string;
}

export type UamComponentPropertiesUpdate = Partial<UamComponentProperties>;

/**
 * Partial or full component instance extension properties update.
 * When the target component node already has `instanceProperties` with the same `extensionType`,
 * only the provided fields are merged; when creating new instance properties or switching
 * `extensionType`, a complete extension snapshot is required.
 */
export type UamComponentInstancePropertiesUpdate =
	| {
			extensionType: 'Button';
			title?: string;
			selectedTitle?: string;
			icon?: string;
			selectedIcon?: string;
			titleColor?: string;
			titleFontSize?: number;
			controller?: string;
			page?: string;
			checked?: boolean;
			sound?: string;
			soundVolumeScale?: number;
	  }
	| {
			extensionType: 'Label';
			title?: string;
			icon?: string;
			titleColor?: string;
			titleFontSize?: number;
			inputSettings?: LabelInputSettings | null;
			sound?: string;
			soundVolumeScale?: number;
	  }
	| {
			extensionType: 'ComboBox';
			title?: string;
			icon?: string;
			titleColor?: string;
			popupDirection?: number;
			sound?: string;
			soundVolumeScale?: number;
			visibleItemCount?: number;
			selectionController?: string;
			autoClearItems?: boolean;
			items?: UamComponentInstanceComboItem[];
	  }
	| {
			extensionType: 'ProgressBar';
			value?: number;
			max?: number;
			min?: number;
			sound?: string;
			soundVolumeScale?: number;
	  }
	| {
			extensionType: 'Slider';
			value?: number;
			max?: number;
			min?: number;
	  }
	| {
			extensionType: 'ScrollBar';
	  };

export interface UamDisplayNodePropsUpdate {
	name?: string;
	position?: UamDisplayNode['position'];
	size?: UamDisplayNode['size'];
	locked?: boolean;
	aspect?: boolean;
	minSize?: UamDisplayNode['minSize'];
	maxSize?: UamDisplayNode['maxSize'];
	pivot?: NonNullable<UamDisplayNode['pivot']>;
	pivotAsAnchor?: boolean;
	scale?: UamDisplayNode['scale'];
	skew?: UamDisplayNode['skew'];
	visible?: boolean;
	touchable?: boolean;
	grayed?: boolean;
	alpha?: number;
	rotation?: number;
	tooltips?: string;
	blendMode?: UamDisplayNode['blendMode'];
	filter?: string;
	filterData?: string;
	customData?: string;
	group?: string;
	relations?: UamRelation[];
	text?: string;
	font?: string;
	fontSize?: number;
	color?: string;
	textProperties?: Partial<UamPlainTextProperties>;
	textInputProperties?: Partial<UamTextInputProperties>;
	imageProperties?: Partial<UamImageProperties>;
	movieClipProperties?: Partial<UamMovieClipProperties>;
	graphProperties?: Partial<UamGraphProperties>;
	groupProperties?: Partial<UamGroupProperties>;
	loaderProperties?: Partial<UamLoaderProperties>;
	listProperties?: Partial<UamTreeProperties>;
	loader3DProperties?: Partial<UamLoader3DProperties>;
	componentInstanceProperties?: UamComponentInstancePropertiesUpdate | null;
	propertyOverrides?: UamComponentPropertyOverride[];
	controllerOverrides?: string;
	pageController?: string;
}

type UamTransactionDisplayNodeKind = (typeof UAM_SUPPORTED_TRANSACTION_SCOPE.nodeKinds)[number];
type UamAttachableDisplayNode = Extract<UamDisplayNode, { kind: UamTransactionDisplayNodeKind }>;

interface UamTransactionOperationBase {
	opId?: string;
}

export interface UpdateProjectSettingsOperation extends UamTransactionOperationBase {
	kind: 'updateProjectSettings';
	settings: ProjectSettings;
}

/** Updates `.fairy` `projectType` metadata only; does not auto-migrate `Publish.json` or `codeType`. */
export interface SetProjectTypeOperation extends UamTransactionOperationBase {
	kind: 'setProjectType';
	projectType: ProjectType;
}

export interface UpdatePackageSettingsOperation extends UamTransactionOperationBase {
	kind: 'updatePackageSettings';
	selector: UamPackageSelector;
	settings: UamPackageSettings;
}

export interface RenameResourceOperation extends UamTransactionOperationBase {
	kind: 'renameResource';
	selector: UamResourceSelector;
	newName: string;
}

export interface MoveResourceOperation extends UamTransactionOperationBase {
	kind: 'moveResource';
	selector: UamResourceSelector;
	toPath: string;
}

/**
 * Moves a non-component asset resource to another package atomically, updating all cross-package-eligible
 * inbound references, preserving stale-file tracking on save, and promoting `exported` when cross-package
 * references remain. Fails closed on active branch overrides, same-package-only inbound references,
 * uninspected bitmap fonts, or same-package-only outbound dependencies.
 */
export interface MoveResourceToPackageOperation extends UamTransactionOperationBase {
	kind: 'moveResourceToPackage';
	selector: UamResourceSelector;
	toPackageId: string;
	/** Destination folder path in the target package (defaults to `'/'`). */
	toPath?: string;
	/** Insertion index in the target package's `resources` list. Omit to append. */
	toIndex?: number;
}

export interface SetResourceBranchOverrideDetachTarget {
	/** Destination folder path in the same branch (canonical path or `'/'`). Defaults to keeping the override's current path. */
	path?: string;
	/** New resource name or file name in the same branch. */
	newName?: string;
}

/**
 * Links or unlinks a branch override resource (`branchItemIds`) on a main-branch resource.
 *
 * FairyGUI XML projects derive `branchItemIds` from `(branch, kind, path, name)` across `package.xml` and
 * `package_branch.xml`: linking aligns the override resource's `(path, name)` to the main resource; unlinking
 * requires `detachTo`, `removeOverride: true`, or an already-absent override so the change survives save/reload.
 */
export interface SetResourceBranchOverrideOperation extends UamTransactionOperationBase {
	kind: 'setResourceBranchOverride';
	selector: UamResourceSelector;
	branch: string;
	overrideResourceId: string | null;
	/** When unlinking (`overrideResourceId: null`), move/rename the override resource so XML reload does not re-link it. */
	detachTo?: SetResourceBranchOverrideDetachTarget;
	/** When unlinking (`overrideResourceId: null`), delete the existing override resource (checked for references and hydrated bytes). */
	removeOverride?: boolean;
}

export interface SetResourceFavoriteOperation extends UamTransactionOperationBase {
	kind: 'setResourceFavorite';
	selector: UamResourceSelector;
	favorite: boolean;
}

export interface SetResourceFolderFavoriteOperation extends UamTransactionOperationBase {
	kind: 'setResourceFolderFavorite';
	selector: UamResourceFolderSelector;
	favorite: boolean;
}

export interface SetResourceFolderAtlasOperation extends UamTransactionOperationBase {
	kind: 'setResourceFolderAtlas';
	selector: UamResourceFolderSelector;
	/** Canonical atlas slot index; an empty string clears the folder override. */
	atlas: string;
}

export interface SetResourceExportedOperation extends UamTransactionOperationBase {
	kind: 'setResourceExported';
	selector: UamResourceSelector;
	exported: boolean;
}

export interface AddResourceFolderOperation extends UamTransactionOperationBase {
	kind: 'addResourceFolder';
	selector: UamPackageSelector;
	path: string;
	branch?: string;
	favorite?: boolean;
	/** Canonical atlas slot index; omitted or empty inherits the parent assignment. */
	atlas?: string;
}

export interface RenameResourceFolderOperation extends UamTransactionOperationBase {
	kind: 'renameResourceFolder';
	selector: UamResourceFolderSelector;
	newName: string;
}

export interface MoveResourceFolderOperation extends UamTransactionOperationBase {
	kind: 'moveResourceFolder';
	selector: UamResourceFolderSelector;
	toPath: string;
}

export interface RemoveResourceFolderOperation extends UamTransactionOperationBase {
	kind: 'removeResourceFolder';
	selector: UamResourceFolderSelector;
	/** When true, recursively deletes descendant folders and unreferenced resources in the same branch. Defaults to false. */
	recursive?: boolean;
}

export type UamImageResourcePropsUpdate = Partial<UamImageResourceProperties>;

export interface SetImageResourcePropsOperation extends UamTransactionOperationBase {
	kind: 'setImageResourceProps';
	selector: UamResourceSelector;
	props: UamImageResourcePropsUpdate;
}

export interface UamMovieClipResourcePropsUpdate {
	/** Canonical atlas slot index, "alone", "alone_npot", "alone_mof", or empty string for default inheritance. */
	textureSetMode?: string;
	smoothing?: boolean;
}

export interface SetMovieClipResourcePropsOperation extends UamTransactionOperationBase {
	kind: 'setMovieClipResourceProps';
	selector: UamResourceSelector;
	props: UamMovieClipResourcePropsUpdate;
}

export type UamFontRenderMode = '' | 'smooth' | 'smooth_hinted' | 'raster_hinted' | 'sdfaa';

export interface UamFontResourcePropsUpdate {
	/** Same-package ImageResource ID for bitmap fonts (.fnt); empty string clears the texture binding. */
	textureId?: string;
	/** Engine font render mode for external TTF/TTC/OTF fonts; empty string clears the override. */
	renderMode?: UamFontRenderMode;
	/** Sample point size for external TTF/TTC/OTF fonts (non-negative integer; 0 clears the override). */
	samplePointSize?: number;
}

export interface SetFontResourcePropsOperation extends UamTransactionOperationBase {
	kind: 'setFontResourceProps';
	selector: UamResourceSelector;
	props: UamFontResourcePropsUpdate;
}

export interface UamSkeletonResourcePropsUpdate {
	/** Skeleton bounding dimensions in pixels (finite non-negative numbers). */
	dimensions?: UamDimensions;
	/** Skeleton anchor X coordinate (finite number). */
	anchorX?: number;
	/** Skeleton anchor Y coordinate (finite number). */
	anchorY?: number;
	/** Same-package binary resource IDs required by this skeleton (for example, atlas and texture files). */
	requireIds?: string[];
	/** Atlas file names associated with this skeleton. */
	atlasNames?: string[];
}

export interface SetSkeletonResourcePropsOperation extends UamTransactionOperationBase {
	kind: 'setSkeletonResourceProps';
	selector: UamResourceSelector;
	props: UamSkeletonResourcePropsUpdate;
}

export interface RetargetResourceReferencesOperation extends UamTransactionOperationBase {
	kind: 'retargetResourceReferences';
	from: UamResourceSelector;
	to: UamResourceSelector;
	/** Optional exact reference paths restricting retargeting to a deterministic subset (enables exact Undo inversion). */
	paths?: string[];
	/** Optional guard rejecting stale scans when the matched retargetable reference count differs. */
	expectedReferenceCount?: number;
}

export interface AddResourceOperation extends UamTransactionOperationBase {
	kind: 'addResource';
	selector: UamPackageSelector;
	resource: UamAssetResource;
	/** Stable package-resource insertion index. Omit to append. */
	atIndex?: number;
}

export interface AddBranchOperation extends UamTransactionOperationBase {
	kind: 'addBranch';
	branch: string;
}

export interface RenameBranchOperation extends UamTransactionOperationBase {
	kind: 'renameBranch';
	selector: { branch: string };
	newName: string;
}

export interface RemoveBranchOperation extends UamTransactionOperationBase {
	kind: 'removeBranch';
	selector: { branch: string };
}

/** Adds a complete package snapshot at a stable package-list position. */
export interface AddPackageOperation extends UamTransactionOperationBase {
	kind: 'addPackage';
	package: UamPackage;
	atIndex: number;
}

export interface RenamePackageOperation extends UamTransactionOperationBase {
	kind: 'renamePackage';
	selector: UamPackageSelector;
	newName: string;
}

export interface RemovePackageOperation extends UamTransactionOperationBase {
	kind: 'removePackage';
	selector: UamPackageSelector;
}

/** Adds a complete component snapshot, including its initial display list. */
export interface AddComponentOperation extends UamTransactionOperationBase {
	kind: 'addComponent';
	selector: UamPackageSelector;
	component: UamComponentResource;
	atIndex: number;
}

export interface RemoveComponentOperation extends UamTransactionOperationBase {
	kind: 'removeComponent';
	selector: UamComponentSelector;
}

export interface MoveComponentOperation extends UamTransactionOperationBase {
	kind: 'moveComponent';
	selector: UamComponentSelector;
	toPackageId: string;
	toIndex: number;
}

export interface ReplaceResourceBytesOperation extends UamTransactionOperationBase {
	kind: 'replaceResourceBytes';
	selector: UamResourceSelector;
	sourceBytes: Uint8Array;
	/**
	 * Optional replacement primary file name for image resources when migrating formats
	 * (PNG <-> JPEG), atomically updating `fileName`, `name`, `dimensions`, and stale-file tracking.
	 */
	fileName?: string;
}

export interface RemoveResourceOperation extends UamTransactionOperationBase {
	kind: 'removeResource';
	selector: UamResourceSelector;
}

export interface SetDisplayNodePropsOperation extends UamTransactionOperationBase {
	kind: 'setDisplayNodeProps';
	selector: UamDisplayNodeSelector;
	props: UamDisplayNodePropsUpdate;
}

/** Converts a `list` display node to `tree` (or vice versa) in place while preserving node identity, relations, gears, and transition targets. */
export interface SetListTreeViewOperation extends UamTransactionOperationBase {
	kind: 'setListTreeView';
	selector: UamDisplayNodeSelector;
	treeView: boolean;
	/** Tree indentation in pixels (finite non-negative number). Only valid when `treeView` is `true` (defaults to `15`, or preserves current `indent` on an existing tree). */
	indent?: number;
	/** Tree click-to-expand mode (`0`, `1`, or `2`). Only valid when `treeView` is `true` (defaults to `0`, or preserves current `clickToExpand` on an existing tree). */
	clickToExpand?: number;
}

export interface SetComponentPropsOperation extends UamTransactionOperationBase {
	kind: 'setComponentProps';
	selector: UamComponentSelector;
	props: {
		size?: UamComponentModel['size'];
		properties?: UamComponentPropertiesUpdate;
		customData?: string;
		relations?: UamRelation[];
	};
}

export interface AttachDisplayNodeOperation extends UamTransactionOperationBase {
	kind: 'attachDisplayNode';
	selector: UamComponentSelector;
	atIndex: number;
	node: UamAttachableDisplayNode;
}

export interface DetachDisplayNodeOperation extends UamTransactionOperationBase {
	kind: 'detachDisplayNode';
	selector: UamDisplayNodeSelector;
}

export interface MoveDisplayNodeOperation extends UamTransactionOperationBase {
	kind: 'moveDisplayNode';
	selector: UamDisplayNodeSelector;
	toIndex: number;
}

export interface AddControllerOperation extends UamTransactionOperationBase {
	kind: 'addController';
	selector: UamControllerSelector;
	controller: UamControllerModel;
}

export interface UpdateControllerOperation extends UamTransactionOperationBase {
	kind: 'updateController';
	selector: UamControllerSelector;
	controller: UamControllerModel;
}

export interface RemoveControllerOperation extends UamTransactionOperationBase {
	kind: 'removeController';
	selector: UamControllerSelector;
}

export interface RenameControllerOperation extends UamTransactionOperationBase {
	kind: 'renameController';
	selector: UamControllerSelector;
	newName: string;
}

export interface AddTransitionOperation extends UamTransactionOperationBase {
	kind: 'addTransition';
	selector: UamTransitionSelector;
	transition: UamComponentModel['transitions'][number];
}

export interface UpdateTransitionOperation extends UamTransactionOperationBase {
	kind: 'updateTransition';
	selector: UamTransitionSelector;
	transition: UamComponentModel['transitions'][number];
}

export interface RemoveTransitionOperation extends UamTransactionOperationBase {
	kind: 'removeTransition';
	selector: UamTransitionSelector;
}

export interface RenameTransitionOperation extends UamTransactionOperationBase {
	kind: 'renameTransition';
	selector: UamTransitionSelector;
	newName: string;
}

export interface AddLookGearOperation extends UamTransactionOperationBase {
	kind: 'addLookGear';
	selector: UamLookGearSelector;
	gear: UamLookGearBinding;
}

export interface UpdateLookGearOperation extends UamTransactionOperationBase {
	kind: 'updateLookGear';
	selector: UamLookGearSelector;
	gear: UamLookGearBinding;
}

export interface RemoveLookGearOperation extends UamTransactionOperationBase {
	kind: 'removeLookGear';
	selector: UamLookGearSelector;
}

export interface AddGearOperation extends UamTransactionOperationBase {
	kind: 'addGear';
	selector: UamGearSelector;
	gear: UamGearBinding;
}

export interface UpdateGearOperation extends UamTransactionOperationBase {
	kind: 'updateGear';
	selector: UamGearSelector;
	gear: UamGearBinding;
}

export interface RemoveGearOperation extends UamTransactionOperationBase {
	kind: 'removeGear';
	selector: UamGearSelector;
}

export type UamTransactionOperation =
	| UpdateProjectSettingsOperation
	| SetProjectTypeOperation
	| UpdatePackageSettingsOperation
	| RenameResourceOperation
	| MoveResourceOperation
	| MoveResourceToPackageOperation
	| SetResourceBranchOverrideOperation
	| SetResourceFavoriteOperation
	| SetResourceFolderFavoriteOperation
	| SetResourceFolderAtlasOperation
	| SetResourceExportedOperation
	| AddResourceFolderOperation
	| RenameResourceFolderOperation
	| MoveResourceFolderOperation
	| RemoveResourceFolderOperation
	| SetImageResourcePropsOperation
	| SetMovieClipResourcePropsOperation
	| SetFontResourcePropsOperation
	| SetSkeletonResourcePropsOperation
	| RetargetResourceReferencesOperation
	| AddResourceOperation
	| AddBranchOperation
	| RenameBranchOperation
	| RemoveBranchOperation
	| AddPackageOperation
	| RenamePackageOperation
	| RemovePackageOperation
	| AddComponentOperation
	| RemoveComponentOperation
	| MoveComponentOperation
	| ReplaceResourceBytesOperation
	| RemoveResourceOperation
	| SetComponentPropsOperation
	| SetDisplayNodePropsOperation
	| SetListTreeViewOperation
	| AttachDisplayNodeOperation
	| DetachDisplayNodeOperation
	| MoveDisplayNodeOperation
	| AddControllerOperation
	| UpdateControllerOperation
	| RemoveControllerOperation
	| RenameControllerOperation
	| AddTransitionOperation
	| UpdateTransitionOperation
	| RemoveTransitionOperation
	| RenameTransitionOperation
	| AddLookGearOperation
	| UpdateLookGearOperation
	| RemoveLookGearOperation
	| AddGearOperation
	| UpdateGearOperation
	| RemoveGearOperation;

export type UamTransactionSupportIssueCode =
	| 'unsupported_operation'
	| 'invalid_operation_payload'
	| 'invalid_project_settings'
	| 'project_settings_unchanged'
	| 'invalid_package_settings'
	| 'package_settings_unchanged'
	| 'unsupported_resource_kind'
	| 'unsupported_display_node_kind'
	| 'unsupported_cross_package_image_ref'
	| 'unsupported_gear_kind'
	| 'duplicate_look_gear_controller'
	| 'duplicate_transition_name'
	| 'unsupported_resource_mutation'
	| 'unsupported_display_node_mutation'
	| 'unsupported_text_field_target'
	| 'unsupported_display_node_field'
	| 'invalid_display_node_payload'
	| 'display_node_props_unchanged'
	| 'invalid_resource_name'
	| 'invalid_resource_path'
	| 'invalid_resource_folder_selector'
	| 'invalid_resource_folder_path'
	| 'invalid_resource_folder_atlas'
	| 'resource_folder_atlas_unchanged'
	| 'resource_folder_conflict'
	| 'resource_folder_not_empty'
	| 'invalid_attach_index'
	| 'invalid_controller_payload'
	| 'invalid_transition_payload'
	| 'invalid_look_gear_selector'
	| 'invalid_look_gear_payload'
	| 'duplicate_look_gear_state_page'
	| 'duplicate_gear_controller'
	| 'invalid_gear_selector'
	| 'invalid_gear_payload'
	| 'duplicate_gear_state_page'
	| 'invalid_resource_payload'
	| 'projection_failed'
	| 'invalid_resource_bytes'
	| 'invalid_movie_clip_jta'
	| 'invalid_resource_selector'
	| 'invalid_resource_index'
	| 'invalid_resource_reference'
	| 'invalid_display_node_selector'
	| 'invalid_branch_name'
	| 'invalid_branch_selector'
	| 'duplicate_branch_name'
	| 'branch_not_empty'
	| 'branch_referenced'
	| 'duplicate_resource_id'
	| 'unavailable_resource_source_bytes'
	| 'invalid_package_selector'
	| 'invalid_package_payload'
	| 'duplicate_package_id'
	| 'duplicate_package_name'
	| 'invalid_package_index'
	| 'invalid_component_selector'
	| 'invalid_component_reference'
	| 'invalid_group_reference'
	| 'invalid_component_payload'
	| 'duplicate_component_id'
	| 'invalid_component_index'
	| 'invalid_component_move'
	| 'package_referenced'
	| 'component_referenced'
	| 'component_has_package_dependencies'
	| 'invalid_component_extension_registry'
	| 'unknown_component_extension'
	| 'component_extension_base_mismatch'
	| 'unsupported_operation_batch';

export interface UamTransactionSupportIssue {
	code: UamTransactionSupportIssueCode;
	path: string;
	message: string;
	operationIndex?: number;
	operationId?: string;
	operationKind?: UamTransactionOperation['kind'];
	nodeKind?: UamDisplayNode['kind'];
	resourceKind?: UamProject['packages'][number]['resources'][number]['kind'];
	gearKind?: UamDisplayNode['gears'][number]['kind'];
	field?: string;
}

export type UamTransactionErrorCode =
	| 'invalid_uam'
	| 'transaction_unsupported'
	| 'selector_ambiguity'
	| 'execution_failure';

export class UamTransactionError extends Error {
	public readonly code: UamTransactionErrorCode;
	public readonly opIndex?: number;
	public readonly opId?: string;
	public readonly opKind?: UamTransactionOperation['kind'];
	public readonly selector?: Record<string, unknown>;
	public readonly issues?: UamValidationIssue[] | UamTransactionSupportIssue[];

	public constructor(
		message: string,
		options: {
			code: UamTransactionErrorCode;
			opIndex?: number;
			opId?: string;
			opKind?: UamTransactionOperation['kind'];
			selector?: Record<string, unknown>;
			issues?: UamValidationIssue[] | UamTransactionSupportIssue[];
			cause?: unknown;
		},
	) {
		super(message, { cause: options.cause });
		this.name = 'UamTransactionError';
		this.code = options.code;
		this.opIndex = options.opIndex;
		this.opId = options.opId;
		this.opKind = options.opKind;
		this.selector = options.selector;
		this.issues = options.issues;
	}
}
