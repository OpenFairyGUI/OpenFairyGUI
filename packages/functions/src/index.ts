export { inspect, type InspectReport, type InspectCategoryReport } from './inspect.js';
export {
	validateProject,
	type ValidateProjectOptions,
} from './validate.js';
export { prune, type PruneOptions } from './prune.js';
export { rename, type RenameOptions } from './rename.js';
export { atlas, type AtlasOptions } from './atlas.js';
export {
	publishCodeGeneration,
	AUTO_GENERATED_CODE_MARK,
	BUILTIN_CODEGEN_EMITTERS,
	CPP_RESERVED_KEYWORDS,
	createFguiTypescriptCodegenEmitter,
	resolveCodegenEmitter,
	type CodegenEmitContext,
	type CodegenEmitter,
	type CodegenOutputFile,
	type FguiTypescriptEmitterVariant,
	type PublishCodeGenerationOptions,
	type PublishCodeGenerationOverrides,
	type PublishCodeGenerationResult,
	type ResolvedPackageCodegenPlan,
	resolvePackageCodegenPlan,
	buildCodegenClasses,
	type CodegenClass,
	type CodegenMember,
	type CodegenReferencedComponent,
	encodeText,
	decodeText,
} from './codegen.js';

export type {
	MaybePromise,
	LoadedPlugin,
	OpenFairyGuiPluginConfig,
	Plugin,
	PluginFailureMode,
	PluginHookName,
	PluginManifest,
	PluginModule,
	PublishPluginSummary,
} from './plugins/types.js';
export type {
	AtlasRasterBackend,
	AtlasRasterCompositeInput,
	AtlasRasterInput,
	AtlasRasterMetadata,
	AtlasRasterPipeline,
	AtlasRasterResolvedBuffer,
	PublishFileSystem,
	PublishOutputFileSystem,
	PublishSourceFileSystem,
} from './publish/contracts.js';
export {
	restore,
	type RestoreFileSystem,
	type RestoreImageCropInput,
	type RestoreImageCropper,
	type RestoreImageExtractInput,
	type RestoreImageExtractor,
	type RestoreOptions,
	type RestoreResult,
} from './restore.js';
export {
	PUBLISH_TARGET_PROFILES,
	assertPublishableTargetProfile,
	getPublishTargetProfile,
	type PublishTargetProfile,
	type PublishTargetSupportTier,
} from './publish/target-profiles.js';
export {
	compileComponentPreview,
	type CompileComponentPreviewOptions,
	type CompileComponentPreviewResult,
	type CompileComponentPreviewSelector,
	type CompiledPreviewPackage,
	type PreviewNodeMappingEntry,
	type PreviewSourceBytesRequest,
} from './preview.js';
export {
	publish,
	resolvePublishOptions,
	type PublishOptions,
	type ResolvedPublishAtlasOptions,
	type ResolvedPublishOptions,
	type ResolvePublishOptionsOverrides,
} from './publish.js';
export {
	applyUamTransactionApp,
	applyUamTransactionAppAsync,
	type ApplyUamTransactionAppDiagnostic,
	type ApplyUamTransactionAppError,
	type ApplyUamTransactionAppInput,
	type ApplyUamTransactionAppResult,
} from './uam-transaction.js';
export { createTransform } from './utils.js';
export type {
	CliAtlasSettings,
	CliPublishSettings,
	ExtrasMap,
	HasOptionalFont,
	HasOptionalSrc,
	HasOptionalUrl,
	PublishDependency,
	RootProjectSettings,
	CliCodeGenerationSettings,
} from './shared-types.js';
