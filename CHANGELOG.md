# Changelog

[中文](./CHANGELOG_CN.md)

## Unreleased

## v0.17.x

### v0.17.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.17.0))

Browser workspace I/O and publish performance overhaul, incremental session persistence with write/delete path reporting, and UAM `GearText`/`GearIcon` missing-default linting (`BACKEND_CONTRACT_VERSION = 6.0.0`, Capability Schema `23`, 52 UAM operations, 111 diagnostic codes): resolves issues [#230](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/230)–[#236](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/236)—introducing zero-binary-probe `ProjectReader` metadata reads (`hydrateImageSizes: false`), package-scoped binary hydration (`hydratePackages`) and bounded concurrent I/O across `ProjectReader` / `ProjectWriter`, incremental dirty-file `saveSession()` persistence exposing `writtenPaths` / `deletedPaths`, a zero-intermediate-PNG in-memory `OffscreenCanvas` atlas pipeline for `publishBrowser()` with bounded concurrency, monotonic `onProgress`, `AbortSignal` (`publish_aborted`), and Dedicated Web Worker execution, plus a high-confidence `craft_gear_text_icon_missing_default` lint warning.

Features:

- core, backend ([#230](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/230)): Add the high-confidence non-blocking UAM craft lint rule `gear-text-icon-missing-default` (`craft_gear_text_icon_missing_default`, expanding the diagnostic catalog from 110 to 111 codes) warning when `GearText` or `GearIcon` omits `defaultValue` on uncovered controller pages for Block-6 nodes (`text`/`richText`/`textInput` respecting `!autoClearText`, `button`/`label`/`comboBox` including `items[0]` fallback, and `Button`/`Label`/`ComboBox` `component` instances including `!autoClearItems` + `items[0].title`), while keeping `BinaryWriter` faithful to the official FairyGUI Editor binary publisher (`hasDefault = false`).
- core ([#231](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/231)): Add `ProjectReadOptions.hydrateImageSizes?: boolean` (default `true`) so XML/metadata-only `ProjectReader.read()` and `readDetailed()` calls perform zero `fs.readFileRaw()` binary reads, and skip duplicate image size probing when `hydrateResourceBytes: true` already probes dimensions from loaded bytes.
- core ([#234](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/234)): Add package-scoped binary hydration (`ProjectReadOptions.hydratePackages?: readonly string[]`, matching package name or ID including branch variants) and opt-in bounded concurrent I/O (`concurrency?: number`, clamped to `1..16`, default `1`) across `ProjectReader` (concurrent prefetch with deterministic in-order commit and `AbortSignal`/`shouldAbortOnError` fail-fast) and `ProjectWriter` (serial parent-directory pre-creation before bounded concurrent file writes).
- backend, core ([#232](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/232)): Add incremental dirty-file persistence to `PersistenceService.saveSession()` via `ProjectWriter.writeIncremental()` / `ProjectIncrementalWritePlan` and `cleanBaselineProject` diffing on storage-synced sessions, rewriting only modified `.fairy`, settings, package/branch descriptors, component XMLs, and binary assets while keeping full live-path validation and stale file/folder/branch cleanup (`force: true`, unsynced sessions, and `materializeSession()` continue to perform full writes).
- backend ([#236](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/236)): Expose `SaveSessionSnapshot` (`writtenPaths: string[]`, `deletedPaths: string[]`) on `BackendRuntime.saveSession()` success results (and optional `deletedPaths?: string[]` on `MaterializeSessionSnapshot`) in the same adapter storage path format as `saveComponents()` and `materializeSession()`, recording file writes (`writeFile`/`writeFileRaw`) in `writtenPaths`, file deletions (`unlink`, excluding `rmdir` directories) in `deletedPaths`, and empty arrays on no-op saves.
- functions ([#233](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/233), [#235](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/235)): Eliminate intermediate PNG encode/decode round-trips in `publishBrowser()` via an internal in-memory `OffscreenCanvas` raster fast path (single-decode probe/trim, direct `drawImage` 90° CW / 270° CCW rotation and 1px `duplicatePadding`, single-pass `extractAlpha`, zero-reencode JTA frame validation and `pixelHitTest` extraction, `64 MiB` handle budget, and explicit canvas disposal), and add bounded concurrency (`concurrency`, `1..8`), monotonic `onProgress` (`prepare`/`decode`/`pack`/`encode`/`binary`/`codegen`), `AbortSignal` cancellation returning `{ success: false, files, diagnostics }` with `publish_aborted` without rolling back completed prior packages, Dedicated Web Worker execution, and structured `decode_capability_unavailable` diagnostics (`BrowserDecodeCapabilityError`).

Other:

- Release & contracts: Bump all six published packages (`core`, `functions`, `backend`, `cli`, `mcp`, `preview-kit`) and `examples/package.json` to `0.17.0`, regenerate Core/Backend contract snapshots and bundled offline documentation (`BACKEND_CONTRACT_VERSION = 6.0.0`, Capability Schema `23`, 52 UAM operations, 111 diagnostic codes), and update bilingual binary format, validation, contract, and publish settings documentation.

## v0.16.x

### v0.16.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.16.0))

Multi-document editor workflows, expanded UAM authoring & governance, browser codegen, preview mask clipping, and MCP/Core host ergonomics (`BACKEND_CONTRACT_VERSION = 6.0.0`, Capability Schema `23`, 52 UAM operations): resolves issues [#220](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/220)–[#228](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/228) and [#219](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/219)—introducing component-scoped revert and atomic component-scoped save, 6 new formal UAM operations (controller/transition renames, List↔Tree conversion, project-type updates, XML-aligned branch override governance, and cross-package asset moves), paginated reference queries, controlled built-in code generation in `publishBrowser()`, ancestor mask/scrollRect clipping in `@openfairygui/preview-kit`, controlled MCP `afterCall` hooks and reusable zero-monkey-patch client-metadata stripping helpers, pure in-memory `.fui`/audio/BMFont/project-reference Core utilities, and critical fixes for `openSession()` baseline drift and integer truncation parity.

Features:

- backend, core ([#220](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/220)): Add component-scoped revert (`revertBackendSessionComponent`, `hostController.revertComponent`) and atomic component-scoped save (`saveBackendSessionComponents`, `hostController.saveComponents`) for multi-document editors, featuring `storageBaselineSynced` gating, staged XML write/rollback, `unsaved_dependency` and cross-component integrity checks, `allowRemoveAdded` guards, and automatic `syncPackageBranchItemIds` synchronization when reverting main or branch components.
- core, backend, mcp ([#221](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/221)): Add four formal UAM authoring operations (`renameController`, `renameTransition`, `setListTreeView`, `setProjectType`), support non-empty `moveResourceFolder`, `renameResourceFolder`, and `removeResourceFolder({ recursive: true })` subtree lifecycle operations, and enable cross-package image references by removing the legacy `unsupported_cross_package_image_ref` restriction.
- core, backend, mcp ([#222](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/222)): Add XML-aligned branch override governance (`setResourceBranchOverride`, automatic `syncPackageBranchItemIds`, case-insensitive primary file extension compatibility checks, and `noopPolicy` handling), cross-package asset moves (`moveResourceToPackage`) with automatic reference rewriting and `exported` promotion, immutable line-indexed text `.fnt` glyph `img=` retargeting, and revision-pinned cursor pagination on `queryResourceReferences` (bumping `BACKEND_CAPABILITY_SCHEMA_VERSION` from `22` to `23` while keeping `BACKEND_CONTRACT_VERSION = 6.0.0`).
- functions ([#223](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/223)): Support controlled built-in code generation inside browser-safe `publishBrowser()` (`codeGeneration` options with virtual-FS path containment), returning structured `PublishCodeGenerationResult` alongside generated artifacts.
- preview-kit ([#219](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/219), [#226](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/226)): Add ancestor mask and `scrollRect` clipping (`clipToAncestors`) to bounds computation and hit-testing, including component `obj.mask` fallback and `reversedMask` handling.
- core ([#227](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/227)): Export pure in-memory `.fui` decoding and header probing (`BinaryReader.decode()`, `decodeBinaryPackage()`, `probeBinaryPackageHeader()`), reject component logical names ending in `.xml` across UAM validation and mutations, extend `formatFnt()`, `parseFnt()`, and `parseFntBinary()` with BMFont atlas header metrics (`spacing`, `base`, `scaleW`, `scaleH`, `pagesCount`), add single-pass `collectProjectResourceReferences()` with non-retargetable `branchOverride` edges, and export browser-safe `probeAudioBytes()` for WAV, OGG Vorbis/Opus, and ID3 or zero-padded raw MP3 payloads.
- mcp ([#228](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/228)): Add optional `OpenFairyGuiMcpToolPolicy.afterCall` hooks (accepting `void` / `Promise<void>` or `{ appendContent }` appended to `content[1+]` with cloned-context protection, error isolation, and `maxResponseBytes` enforcement; relaxing `beforeCall` and `failureSchema` to optional), and export reusable zero-monkey-patch client-metadata stripping helpers (`stripClientMetadataArgs`, `wrapToolInputSchemaWithClientMetadataStripping`, `registerToolWithClientMetadataStripping`) supporting both `z.ZodObject` and `z.ZodRawShape` with single-pass `beforeValidate` execution.

Fixes:

- core, backend ([#224](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/224)): Eliminate key/shape drift between `liftDocumentToUamProject()` and `normalizeUamProjectInternal()` (`resource.packageId`, `listItems[].controllers`, and `sound`/`misc`/`swf` optional fields) and normalize lifted projects in `openSession()` and `revertSession()` after `evaluateUamFidelity()`, eliminating false-positive `getSessionDirtySummary()` diffs and restoring accurate no-op and `dirty === false` clearing on file-backed projects.
- core, functions ([#225](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/225)): Align integer truncation across `BinaryWriter`, `ProjectWriter`, and publish encoders via shared `formatProjectInt32` / `truncateInt32` helpers so negative fractional coordinates and integer attributes serialize consistently across XML and binary `.fui` outputs.

Other:

- Release, contracts & roadmap ([#219](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/219)): Bump all six published packages (`core`, `functions`, `backend`, `cli`, `mcp`, `preview-kit`) and `examples/package.json` to `0.16.0`, regenerate Core/Backend contract snapshots and bundled offline documentation (`BACKEND_CONTRACT_VERSION = 6.0.0`, Capability Schema `23`, 52 UAM operations), and rewrite `ROADMAP.md` / `ROADMAP_EN.md` as a scope- and milestone-driven guide reflecting `v0.16.0`.

## v0.15.x

### v0.15.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.15.0))

Framework-agnostic preview utilities package and hardened publish plugin system (`BACKEND_CONTRACT_VERSION = 6.0.0`, Capability Schema `22`): introduces the sixth published package `@openfairygui/preview-kit` (zero-DOM bounds, hit-testing, canvas manipulation math, Gear preview evaluation, and timeline path / Transition evaluation), overhauls the Node publish plugin protocol with explicit `"openfairygui"` manifest opt-in for safe FairyGUI Editor coexistence, deterministic ordering, preflight-first loading, reload-safe `jiti` execution, structured plugin reporting, and CLI/codegen reliability fixes.

Breaking changes:

- functions: Require an explicit `"openfairygui": true | { publishPlugin?, required?, failureMode? }` opt-in marker in publish plugin `package.json` manifests (unmarked directories—including official FairyGUI Editor `main.lua` and `main.js` plugins—are now skipped silently), reject mixed `export default` + conflicting named plugin exports and non-object module exports, strictly validate `required`/`failureMode` types and `main` file containment, and remove the unimplemented `CodeWriter` / `ICodeWriterConfig` public type exports. Migration: add `"openfairygui": true` to OpenFairyGUI publish plugin `package.json` files, export hooks via either a default object or named exports, and remove any imports of `CodeWriter` / `ICodeWriterConfig`.
- backend: Reject `allowProjectPlugins: true` explicitly with `publish_failed` in `publishBackendSession()` when publishing pure in-memory sessions rather than probing a virtual plugins directory.

Features:

- preview-kit: Add the new zero-DOM, zero-dependency `@openfairygui/preview-kit` package shared across FairyGUI visual previewers and editors—providing `pivotAsAnchor`-aware bounds, visibility checks, `scrollRect`-clipped `globalToLocal` hit-testing, and stage root layout (`bounds.ts`), canvas drag/snap/resize/align/rotate/pivot/polygon/marquee/nudge math (`canvas-interaction.ts`), UAM Controller and Gear visual override evaluation (`gear-preview.ts`), and `GPath`/custom-ease timeline codecs plus frame-accurate Transition evaluation (`timeline-path.ts`, `transition-preview.ts`).
- functions, backend, cli: Export read-only `discoverPublishPlugins()`, `loadPublishPlugins()`, and `loadPublishPluginsWithReport()` from `@openfairygui/functions/node`, add structured `PublishNodeResult.plugins` audit summaries across `publishNode()`, `publishBackendSession()`, and `ofgui publish --json`, allow `async` `CodegenEmitter.renderPackage()`, and preserve original plugin failures on `error.cause`.
- docs ([#217](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/217)): Recommend [FairyGUI Maker](https://github.com/OpenFairyGUI/FairyGUI-Maker) across bilingual documentation, website pages, and roadmaps.

Fixes:

- functions: Sort discovered plugin directories deterministically by directory name; defer project plugin module loading until after `encoder`, target-profile, `--packages`, and `output` preflight checks; disable `jiti` runtime `moduleCache` and `interopDefault` proxy mangling so long-lived hosts observe edits without state leaks; replace `new Function` dynamic imports in Node adapters with static `node:*` imports; pass shallow-frozen `options` to `onPublishStart`/`onPublishEnd`; filter `genCode` by `pkg.getGenCode()`, isolate failed `warn` `genCode` write tracking, and validate emitter string outputs, case-colliding duplicate filenames, and `cleanupExtensions` prior to cleanup.
- cli: Forward only explicitly supplied CLI flags from `ofgui publish` to `publishNode()` so `onPublishStart` mutations to `Document` publish settings and per-package `useGlobal: false` atlas settings are no longer shadowed.

Other:

- Release, contracts & roadmap: Bump all six published packages (`core`, `functions`, `backend`, `cli`, `mcp`, `preview-kit`) and `examples/package.json` to `0.15.0`, regenerate Core/Backend contract snapshots and bundled offline documentation (`BACKEND_CONTRACT_VERSION = 6.0.0`, Capability Schema `22`), wire `@openfairygui/preview-kit` into release/packaging workflows (`pack:check`, `release.yml`, TypeDoc, `impact-map.json`), synchronize bilingual publish-plugins, architecture, and packages guides, and advance deferred items in `ROADMAP.md` / `ROADMAP_EN.md` to `v0.16.0`.

## v0.14.x

### v0.14.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.14.0))

Host-ergonomics, typed resource contract, preview compilation, and manifest release (`BACKEND_CONTRACT_VERSION = 6.0.0`, Capability Schema `22`): resolves all 11 issues ([#204](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/204)–[#214](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/214), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215))—introducing strongly typed `UamFontResource` and `UamSkeletonResource` models with `setSkeletonResourceProps` and PNG↔JPEG replacement ([#205](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/205)), partial component property patches and `noopPolicy` ([#206](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/206)), commit-boundary referential integrity checks ([#211](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/211)), `ProjectReader` `AbortSignal` propagation ([#212](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/212)), JTA/fnt/sidecar/`strings.xml` codecs ([#210](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/210)), opt-in UI craft linting ([#213](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/213)), canonical `ProjectManifestV1` and `ofgui manifest` ([#204](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/204)), non-destructive codegen overrides ([#208](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/208)), browser-safe in-memory single-component `.fui` preview compilation ([#214](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/214)), unified `createBackendHostController` / `onMethodCall` host helpers ([#207](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/207), [#209](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/209)), and MCP pre-validation metadata stripping and tuple-free schema guards ([#209](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/209)).

Breaking changes:

- core, backend, mcp ([#205](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/205), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)): Replace untyped `metadata` on `font`, `spine`, and `dragonBones` resources with strongly typed `UamFontResource` (`font: UamFontResourceProperties`) and `UamSkeletonResource` (`UamSpineResource | UamDragonBonesResource` with `dimensions` and `skeleton: UamSkeletonResourceProperties`), narrow `UamGenericAssetResource` to `'sound' | 'misc' | 'swf'`, project `font` and `skeleton` directly on `BACKEND_RESOURCE_QUERY_FIELDS` / `BackendResourceSnapshot`, and bump `BACKEND_CONTRACT_VERSION` from `5.0.0` to `6.0.0` alongside `BACKEND_CAPABILITY_SCHEMA_VERSION` from `21` to `22` (46 UAM operations, 18 Backend methods, 19 MCP tools, 20 CLI commands, 110 diagnostic codes). Migration: update consumers reading or constructing `font` / `spine` / `dragonBones` UAM resources to use `resource.font` / `resource.skeleton` (+ `resource.dimensions`) instead of `resource.metadata`, and update pinned contract/capability version checks to `6.0.0` / `22`.

Features:

- core, backend, mcp ([#205](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/205), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)): Add `setSkeletonResourceProps` (46th formal UAM operation), automatic `.fnt` hydration/normalization derivation, and `replaceResourceBytes.fileName` support for PNG↔JPEG image format migration.
- core, functions, backend, mcp ([#206](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/206), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)): Relax `setComponentProps.props.properties` and `componentInstanceProperties` to accept partial patches, and add `noopPolicy: 'error' | 'ignore'` across Core, Functions, Backend, and MCP (preserving existing `dirty` state and leaving `revision` unchanged when an entire batch is a no-op under `'ignore'`).
- core ([#210](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/210), [#212](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/212), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)): Propagate `AbortSignal` and `shouldAbortOnError` fail-fast control through `ProjectReader` and I/O loaders; export `encodeJta()`, the shared `.fnt` text and BMF v3 binary parser/formatter, official `TranslationHelper`-aligned `strings.xml` helpers (`extractTranslationStrings`, `parseStringsXml`, `serializeStringsXml`), and Spine/DragonBones sidecar parsers (`parseSpineAtlas`, `parseSpineJson`, `probeSpineSkelVersion`, `parseDragonBonesTexJson`).
- core, functions, cli ([#213](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/213), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)): Add opt-in `lintUamProject()` with four registered UI craft warning codes (`craft_css_stretch_trap`, `craft_relation_cycle`, `craft_button_scale_pivot_zero`, `craft_scaled_node_pivot_zero`), dangling-relation name-vs-id hints, `validateProject({ includeCraftWarnings })`, `validateProjectNode({ includeCraftWarnings })`, and `ofgui validate --craft` (expanding the diagnostic catalog from 106 to 110 codes).
- core, functions, cli ([#204](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/204), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)): Add browser-safe `ProjectManifestV1` (`parseProjectManifest`, `validateProjectManifest`, permitting `@2x`/`@3x`/`@4x` asset variants), `generateProjectManifestNode` (semantic scoping, repo-wide no-symlink enforcement, case-collision detection, atomic write), and `ofgui manifest` (20th CLI command with `cli/manifest` schema, exit codes aligned with `validate`, and `snake_case` error codes).
- functions, cli ([#208](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/208), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)): Add non-destructive `PublishCodeGenerationOverrides`, structured `PublishCodeGenerationResult` (`{ emitterId?, packages, files, deletedFiles }`), `codeGenerationFs` path/symlink containment, single-snapshot codegen reporting on `publishNode()` / `publishBackendSession()`, and refactored `ofgui codegen`.
- core, functions, backend ([#214](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/214), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)): Add pure in-memory `BinaryWriter.encode()`, browser-safe zero-Sharp single-component transitive dependency-closure preview compiler `compileComponentPreview()` (1:1 raw image/JTA sprites, BitmapFont `font.id` sprite binding, UBB and `settings.common` closure, topological package sort, `nodeMap`), and `compileBackendSessionComponentPreview()` (`allowDirty: true` default).
- backend ([#207](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/207), [#209](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/209), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)): Consolidate host query and preview helpers under browser-safe `createBackendHostController(runtime)` (`getDirtySummary`, `WeakMap`-cached async SHA-256 `getResourceDigests`, `readResourceBytesBatch`, `compileComponentPreview`), Node `createNodeBackendHostController(runtime)` (`resolveResourceDiskPath`), and `BackendRuntimeOptions.onMethodCall`, keeping `keyof BackendRuntime` strictly 1:1 with the 18 formal MCP methods.
- mcp ([#209](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/209), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)): Add `stripClientMetadataKeys`, `beforeValidate`, monotonic `toolPolicies.requiredFields` narrowing, and a CI guard enforcing tuple-free (`!Array.isArray(items)`) `tools/list` JSON Schemas.

Fixes:

- core, backend ([#211](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/211), [#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)): Enforce commit-boundary referential integrity across multi-operation transactions—preserving `removeBranch` pre-apply `mappedResources`, permitting same-batch re-add and mixed lifecycle batches, and validating `[removeController, removeGear / removeLookGear]` at commit boundary while preserving execution-stage error semantics for missing or dangling controllers.

Other:

- Release, contracts & roadmap: Bump all five published packages and `examples/package.json` to `0.14.0`, regenerate Core/Backend contract snapshots and bundled offline documentation for `BACKEND_CONTRACT_VERSION = 6.0.0` / Capability Schema `22`, synchronize bilingual architecture, validation, publish-settings, contracts, diagnostics, and getting-started guides, and update `ROADMAP.md` / `ROADMAP_EN.md` to advance deferred items to `v0.15.0`.

## v0.13.x

### v0.13.1 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.13.1))

Multi-engine publishing and codegen expansion, partial UAM property patches, and host integration ergonomics (`BACKEND_CONTRACT_VERSION = 5.0.0`, Capability Schema `21`): centralizes metadata and declarative publish target profiles across all 18 official `ProjectType` values, elevates CocosCreator, ThreeJS, Egret, Cocos2dx, and Unreal to Tier 1 verified support with pluggable TS/C++ codegen emitters ([#200](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/200)), and resolves six Backend, MCP, and UAM ergonomics issues—user-local default Node session locks ([#193](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/193)), bounded JSON MCP text mirroring ([#194](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/194)), configurable session read limits and package-scoped reads ([#195](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/195)), in-process host session enumeration/events/revert/checkpoints ([#196](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/196)), partial UAM property updates ([#197](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/197)), and Node session `Document` materialization and memory-overlay publish bridges ([#198](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/198), [#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)).

Features:

- core, functions, cli ([#200](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/200)): Add `PROJECT_TYPE_DESCRIPTORS` and `PUBLISH_TARGET_PROFILES` as the single source of truth for all 18 official `ProjectType` values and publish rules, expand Tier 1 verified support to CocosCreator, ThreeJS, Egret, Cocos2dx, and Unreal, extend `publishBrowser()` to `layabox`, `cocoscreator`, `unity`, `threejs`, and `egret`, and align clockwise/counter-clockwise atlas sprite rotation across `BinaryReader` and `BinaryWriter`.
- functions ([#200](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/200)): Introduce the pluggable `CodegenEmitter` contract shared by built-in targets and `Plugin.codegenEmitters`, adding shared TypeScript emitter variants (Layabox, CocosCreator, Egret, ThreeJS) and built-in C++ codegen emitters (Cocos2dx, Unreal, `CPP_RESERVED_KEYWORDS`) with unified package planning, identifier normalization, and idempotent cleanup.
- core, backend, mcp ([#197](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/197), [#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)): Relax all 9 `setDisplayNodeProps` sub-property blocks (`textProperties`, `textInputProperties`, `imageProperties`, `movieClipProperties`, `graphProperties`, `groupProperties`, `loaderProperties`, `listProperties`, `loader3DProperties`) and `setImageResourceProps.props` to accept partial patches; preflight and apply merge against current or prior projected state in the same batch before enforcing full cross-field invariants, while rejecting empty patches and keys unsupported by the target node kind.
- backend, mcp ([#195](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/195), [#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)): Add configurable `sessionReadLimits` (`modelMaxBytes`, `modelMaxDepth`, `modelMaxNodes`, `resourceMaxBytes`) on `BackendRuntimeOptions` (reflected in `getCapabilities()`, bumping Capability Schema to `21` while keeping `BACKEND_CONTRACT_VERSION = 5.0.0`) and optional `packageId` filtering on `readSessionState`.
- backend ([#196](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/196), [#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)): Add standalone `WeakMap`-backed host session helpers without altering `BackendRuntime`'s formal 18-method surface: `listBackendSessions` (without resetting idle expiry timers), `BackendRuntimeOptions.onSessionEvent` (error-isolated lifecycle observer), `revertBackendSession` (reloads disk state in place while preserving `sessionId` and the held lock and advancing `revision` monotonically), and bounded in-session checkpoints (`createBackendSessionCheckpoint`, `listBackendSessionCheckpoints`, `restoreBackendSessionCheckpoint`, `discardBackendSessionCheckpoint`) sharing immutable `sourceBytes` references without copying binaries.
- functions, backend ([#198](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/198), [#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)): Add optional `resolveSourceBytes` in-memory source-byte overlay to `publishNode()` in `@openfairygui/functions/node`, and export `materializeSessionDocument` and `publishBackendSession` from `@openfairygui/backend/node` (keeping `@openfairygui/backend` root browser-safe) to atomically capture revision-pinned sessions and publish unsaved edits, added/replaced assets, or pure in-memory sessions with safe defaults (`allowDirty: false`, `allowProjectPlugins: false`, `codeGeneration: false`).

Fixes:

- backend ([#193](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/193), [#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)): Move `@openfairygui/backend/node`'s default exclusive session lock files into an OS-appropriate per-user local lock directory (`lockStrategy: 'user-local'`, hashed by canonical project path) to keep project parent directories clean and support read-only parents and cloud-synced folders, while retaining `lockStrategy: 'beside-project'`, `lockDir`, and `OPENFAIRYGUI_LOCK_DIR` overrides.
- mcp ([#194](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/194), [#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)): Default `@openfairygui/mcp` `textContentMode` to `'json'`, mirroring bounded JSON of `backendResult` into `content[].text` (default `256 KiB`, redacting declared base64 fields >256 chars and string leaves >16,384 chars in text only while leaving `structuredContent.backendResult` untouched, and supporting `'summary'` and `'placeholder'` modes) so text-only MCP clients receive actionable tool output.

Other:

- Reference fixtures & docs ([#200](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/200)): Register five additional pinned official reference submodules (`FairyGUI-cocos2dx`, `FairyGUI-cocoscreator`, `FairyGUI-egret`, `FairyGUI-threejs`, `FairyGUI-unreal-example`; 8 total) across `.gitmodules`, `references.json`, `AGENTS.md`, and bilingual development guides, and update bilingual `editor-publish-settings.md` and `publish-plugins.md`.
- Release, contracts & roadmap: Bump all five published packages and `examples/package.json` to `0.13.1`, regenerate Core/Backend contract snapshots and bundled offline documentation for `BACKEND_CONTRACT_VERSION = 5.0.0` / Capability Schema `21`, update installed consumer smoke scripts (`scripts/consumer/{runtime,agent-eval}.mjs`), and update `ROADMAP.md` / `ROADMAP_EN.md` to remove the shipped codegen expansion item and carry deferred items forward to `v0.14.0`.

## v0.12.x

### v0.12.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.12.0))

Inspector transaction contract completion and publish fidelity release (`BACKEND_CONTRACT_VERSION = 5.0.0`, Capability Schema `20`): completes typed UAM Inspector authoring for TextInput, component overrides/pageController, root relations, and RichText `vars`/`faceDilate` ([#187](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/187), [#189](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/189)), adds unified fail-closed SVG inline `style` sanitization, publish-time `includeHighResolution` overrides, and 4-corner `duplicatePadding` ([#188](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/188), [#190](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/190)), fixes nested ordinary group reparenting on binary publish ([#186](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/186)), and lands repository hygiene refactoring plus build-time technical SEO and `llms.txt` for `fairygui.dev` ([#185](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/185), [#191](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/191)).

Breaking changes:

- core, backend, mcp ([#187](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/187), [#189](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/189)): Promote `templateVarsEnabled` and `faceDilate` onto `UamTextProperties` (used by `UamRichTextNode`, enforced by `isValidUamTextProperties` exact-key checks) and bump `BACKEND_CONTRACT_VERSION` from `4.0.0` to `5.0.0` alongside `BACKEND_CAPABILITY_SCHEMA_VERSION` from `19` to `20`. Migration: callers constructing or validating `UamRichTextNode.textProperties` against the `0.11.0` contract shape must supply `templateVarsEnabled` and `faceDilate` (or read/update via `setDisplayNodeProps`) and update pinned contract/capability version checks to `5.0.0` / `20`.

Features:

- core, backend ([#187](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/187), [#189](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/189)): Add `UamTextInputProperties` and `setDisplayNodeProps.props.textInputProperties` (`maxLength`/`keyboardType` `int32` bounds), `setDisplayNodeProps.props.propertyOverrides` (with `(target, propertyId)` uniqueness and exact visual-kind URL checks for `propertyId === 1`), `controllerOverrides` (strict CSV token validation plus projected target controller/page checks across `setDisplayNodeProps`, `attachDisplayNode`, `addComponent`, and `addPackage`), `pageController` across component and derived controls, `setComponentProps.props.relations` / `customData`, `BackendComponentSnapshot.relations` on `queryEntity({ kind: 'component' })`, and `<richtext>` `vars`/`faceDilate` XML round-tripping in `PROJECT_XML_PROTOCOL.richText.attrs`.
- functions, cli ([#188](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/188), [#190](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/190)): Add publish-time `includeHighResolution` integer bitmask overrides (`0..7`: `1=2x`, `2=3x`, `4=4x`) on `PublishOptions`, `resolvePublishOptions()`, `publish()`, `publishNode()`, and `publishBrowser()`, plus mutually exclusive CLI flags `--include-high-resolution <mask>` and `--no-high-resolution` on `ofgui publish` (exiting with code `2` on conflicts or out-of-range masks).

Fixes:

- core, functions ([#188](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/188), [#190](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/190)): Unify Node, Browser, and Core SVG sanitization in `validateSafeSvgSource()`, stripping standard W3C SVG 1.0/1.1 public DOCTYPEs and empty `<style type="text/css"></style>` blocks and replacing unconditional inline `style` rejection with a fail-closed 20-property static SVG presentation allowlist (allowing local `url(#id)` while continuing to block scripts, comments, escapes, `@` rules, `!important`, external URLs, and non-empty `<style>` elements).
- functions ([#188](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/188), [#190](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/190)): Extend `writeAtlasPageImage()` to replicate all four corner pixels when `duplicatePadding` is enabled, keeping Sharp and browser Canvas atlas compositing consistent.
- core ([#186](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/186)): Reparent children and nested groups referencing stripped ordinary (`advanced !== true`) groups recursively to the nearest `advanced="true"` ancestor group during binary publish via `createRuntimeGroupIndexResolver()`.

Other:

- Docs & website SEO ([#191](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/191)): Centralize bilingual VitePress technical SEO metadata in `docs/.vitepress/seo.ts` without modifying repository Markdown prose, adding base-aware `canonical`, `zh-CN`/`en`/`x-default` `hreflang`, OpenGraph/Twitter tags, JSON-LD structured data, `lastUpdated` + `sitemap.xml` (`fetch-depth: 0` in `deploy-docs.yml`), `docs/public/robots.txt` (excluding `/api/`), build-time `llms.txt` generation, and coverage drift guards.
- Workspace, refactoring & docs hygiene ([#185](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/185)): Re-export `UamComponentExtension*` types from `@openfairygui/backend`, decompose Core lifecycle preflight and resource-reference walkers into focused modules (`lifecycle-checks.ts`, `lifecycle-validators.ts`, `resource-reference-walkers.ts`), split browser-safe integration tests, promote `noExplicitAny` to error in `packages/*/src/**`, anchor `/release/` and `/restore/` in `.gitignore`, polish package READMEs and pure-ESM documentation, and extend `scripts/check-guidance.mjs` heading/anchor/liveness checks.
- Release, contracts & roadmap: Bump all five published packages and `examples/package.json` to `0.12.0`, regenerate Core/Backend contract snapshots and bundled offline documentation for `BACKEND_CONTRACT_VERSION = 5.0.0` / Capability Schema `20`, and carry deferred roadmap items forward to `v0.13.0` in `ROADMAP.md` / `ROADMAP_EN.md`.

## v0.11.x

### v0.11.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.11.0))

Non-breaking editor-host authoring capabilities (`BACKEND_CONTRACT_VERSION = 4.0.0`, Capability Schema `19`): without breaking public APIs or existing contracts, adds typed MovieClip/Font resource-property transactions and a structured read-only font projection ([#183](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/183)), a host-safe data-only custom component extension registry ([#81](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/81)), and project-wide inbound resource reference queries with atomic retarget transactions ([#80](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/80)), expanding the formal contract to 45 UAM operations, 18 Backend methods, 19 MCP tools, and 106 diagnostic codes.

Features:

- core, backend ([#183](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/183)): Add `setMovieClipResourceProps` (updating only XML-owned `textureSetMode` and `smoothing` without rewriting `.jta` bytes, validated against `0..maxAtlasIndex` and canonical atlas modes) and `setFontResourceProps` (same-package `textureId` for bitmap fonts; `renderMode` and `samplePointSize` for external engine fonts); project structured `font: { textureId, renderMode, samplePointSize }` on `queryEntity` / `queryEntities` while keeping existing `setImageResourceProps` validation unchanged.
- core, functions, backend, mcp ([#81](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/81)): Add the browser-safe, data-only `createComponentExtensionRegistry` (`{ id, displayName, baseExtensionType }`) and three formal diagnostic codes (`invalid_component_extension_registry`, `unknown_component_extension`, `component_extension_base_mismatch`), wired through Core transactions, `validateProject`, `applyUamTransactionApp*`, `publish` / `publishBrowser`, `BackendRuntimeOptions.componentExtensions` (advertised read-only under `capabilities.authoring.componentExtensions`), and `CreateOpenFairyGuiMcpServerOptions.componentExtensions`; code generation emits `customExtensionId` as the component superclass while preserving built-in base default-member filtering, binary publish encodes only the built-in `extention` code and strips `customExtention`, and omitting the registry preserves existing behavior.
- core, backend, mcp ([#80](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/80)): Add shared inbound reference walking/planning (`collectInboundResourceReferences` / `planResourceReferenceRetarget`), sequentially projected `retargetResourceReferences` transactions (supporting atomic `[retargetResourceReferences, removeResource/removeComponent]` duplicate merges and exact positional Undo via deterministic `paths`), and read-only `queryResourceReferences` / `openfairygui_backend_query_resource_references` (default limit 500, max 2000, bounded by `read.resourceReferences`); covers project/package/font/skeleton/component properties (comma-mode `hitTest` only), displayList fields, multi-URL UBB text, property overrides, instance properties, structured `text`/`icon` gears, and transitions while failing closed on `.fnt` glyph `img=`, unhydrated `.fnt`, and cross-package retargets of same-package-only slots.

Other:

- Docs, contracts, and tests: Bump Capability Schema to `19` (`BACKEND_CONTRACT_VERSION` stays `4.0.0`, non-breaking); update bilingual `editor-publish-settings.md`, `guide/contracts.md`, bundled `workflow.md`, and `ROADMAP.md` / `ROADMAP_EN.md`; keep dual selector fields (`from` / `to`) in Core's envelope table in `scripts/contracts/payload-schema.mjs`; regenerate contract snapshots and diagnostic tables (45 operations / 18 Backend methods / 19 MCP tools / 106 diagnostic codes; `tools/list` payload `312,497 B`); and add end-to-end regression tests for MovieClip/Font properties, custom component extensions, and reference retargeting.

## v0.10.x

### v0.10.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.10.0))

Stage B contract-slimming and architectural-simplification release (`BACKEND_CONTRACT_VERSION = 4.0.0`, Capability Schema `18`): converges all packages on pure ESM (Node 22+), replaces the file lock without spawning OS process probes, retires idle `CacheService`/`EventService`, omits redundant `capabilities` from session snapshots, standardizes wire binary inputs and outputs on `base64`, and cuts `tools/list` payload size by ~70% while keeping full server-side schema enforcement.

Breaking changes:

- workspace, build: Drop dual `.cjs` / `.d.cts` builds and `require` export conditions across all packages, converging on pure-ESM distribution built for Node 22+ native ESM and single-graph `require(esm)` (retaining the `ofgui` and `ofgui-mcp` launchers).
- backend: Replace the on-disk Lamport bakery lock with an `O_CREAT | O_EXCL` exclusive lock file, eliminating `.coordination/` directories and Windows cold-start `powershell.exe` / `ps` OS probes (using `kill(pid, 0)` liveness checks and `processStartTime` matching for same-PID reuse).
- backend, mcp: Retire `CacheService` and `EventService` (removing `getEvents`, `getCacheSnapshot`, `refreshCache`, `event_cursor_invalid`, `openfairygui://backend/cache/{sessionId}`, and `runtime.events` / `runtime.cache`), bumping `BACKEND_CONTRACT_VERSION` to `4.0.0` and Capability Schema to `18` (17 Backend methods / 18 MCP tools / 103 diagnostic codes).
- backend, mcp: Stop returning or deep-cloning full `capabilities` on `BackendSessionSnapshot` and `toSessionSnapshot` (call `getCapabilities` instead).
- backend, mcp: Retire JSON integer-array byte inputs in favor of strict `base64` across both wire inputs and outputs (8 MiB aggregate decoded budget, rejecting integer arrays and unaligned base64), using linear `length % 4 === 0` + `^[A-Za-z0-9+/]*={0,2}$` validation to avoid V8 regex stack overflows on large payloads; emit compact per-tool `tools/list` output envelopes preserving declared error codes and host `policy.failureSchema` (`tools/list` `1,031,108 B → 306,741 B`, `outputSchema` `750,291 B → 14,179 B`) while keeping full server-side runtime output validation.

Other:

- Docs, contracts, and roadmap: Complete bilingual alignment across `docs/en/architecture-overview.md`, `contracts.md` footers, and `project-validation.md` lock probe notes alongside `packages/{backend,mcp}/README.md`, `docs/guide/task-recipes.md`, `packages/mcp/AGENTS.md`, and `ROADMAP.md` / `ROADMAP_EN.md` (carrying deferred evaluation/feasibility items to `v0.11.0`), and regenerate `CONTRACT_SNAPSHOT` (`489,709 B → 364,219 B`, `952 → 674` `$defs`) and bundled docs.

### v0.10.0-rc.1 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.10.0-rc.1))

Stage B contract-slimming and architectural-simplification release candidate (`BACKEND_CONTRACT_VERSION = 4.0.0`, Capability Schema `18`, npm `next` dist-tag): published ahead of merging `main` so external hosts can validate pure-ESM convergence, lightweight locking, subsystem retirement, `base64` binary wire inputs, and compact `tools/list` output envelopes.

Breaking changes:

- workspace, build: Drop dual `.cjs` / `.d.cts` builds and `require` export conditions across all packages, converging on pure-ESM distribution built for Node 22+ native ESM and single-graph `require(esm)` (retaining the `ofgui` and `ofgui-mcp` launchers).
- backend: Replace the on-disk Lamport bakery lock with an `O_CREAT | O_EXCL` exclusive lock file, eliminating permanent `.coordination/` directories and Windows cold-start `powershell.exe` / `ps` spawns.
- backend, mcp: Retire `CacheService` and `EventService` (removing `getEvents`, `getCacheSnapshot`, `refreshCache`, `event_cursor_invalid`, `openfairygui://backend/cache/{sessionId}`, and `runtime.events` / `runtime.cache`), bumping `BACKEND_CONTRACT_VERSION` to `4.0.0` and Capability Schema to `18` (17 Backend methods / 18 MCP tools / 103 diagnostic codes).
- backend, mcp: Stop returning or deep-cloning full `capabilities` on `BackendSessionSnapshot` and `toSessionSnapshot` (call `getCapabilities` instead).
- backend, mcp: Retire JSON integer-array byte inputs in favor of strict `base64` across both wire inputs and outputs (8 MiB aggregate decoded budget, rejecting integer arrays and unaligned base64), using linear `length % 4 === 0` + `^[A-Za-z0-9+/]*={0,2}$` validation to avoid V8 regex stack overflows on 5–8 MiB payloads; emit compact per-tool `tools/list` output envelopes preserving declared error codes and host `policy.failureSchema` (`tools/list` `1,031,108 B → 306,741 B`, `outputSchema` `750,291 B → 14,179 B`) while keeping full server-side runtime output validation.

Other:

- Docs, contracts, and roadmap: Synchronize bilingual `contracts.md`, `docs/architecture-overview.md`, `packages/{backend,mcp}/README.md`, `docs/guide/task-recipes.md`, `packages/mcp/AGENTS.md`, and `ROADMAP.md` / `ROADMAP_EN.md`, and regenerate `CONTRACT_SNAPSHOT` (`489,709 B → 364,219 B`, `952 → 674` `$defs`) and bundled docs.

## v0.9.x

### v0.9.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.9.0))

Non-breaking performance optimizations, UAM transaction engine unification, and Agent/CLI read-write enhancements: without breaking public APIs or bumping `BACKEND_CONTRACT_VERSION` (`3.0.0`), eliminate redundant transaction byte cloning and unify all operations into `transaction-uam-apply`, consolidate `ui://` reference walkers, externalize Core bundle dependencies, and optimize MCP/CLI/docs paths; add display-node `name`/`relations` edits and `moveDisplayNode` (42 operations), cross-component `searchDisplayNodes` and batch `queryEntities` (20 methods, capability schema 17), CLI `prune`/`rename`/`codegen`, and `ofgui tx apply` stdin (`--ops -`) with default revision 0.

Features:

- core: Add `name` and `relations` (validated `0..24`) support to `setDisplayNodeProps` and introduce `moveDisplayNode` for component z-order updates, expanding formal UAM operations to 42 without breaking changes.
- backend, mcp: Add cross-component / package-scoped `searchDisplayNodes` and batched `queryEntities` (1..50 targets with inline per-target `not_found`/`ambiguous` results), exposed via `openfairygui_backend_search_display_nodes` and `openfairygui_backend_query_entities` (20 Backend methods / 21 MCP tools total); bump capability schema version to 17 (`BACKEND_CONTRACT_VERSION` stays `3.0.0`, non-breaking).
- cli: Add `ofgui prune` (`--dry-run`, `--json`), `ofgui rename` (`--package`, `--resource`, `--to`, `--no-update-references`, `--dry-run`, `--json`), and `ofgui codegen` (`--output`, `--project-type`, `--json`), bringing CLI commands to 19; enhance `ofgui tx apply` to accept `--ops -` from stdin and default `--expected-revision` to `0`.

Other:

- core, backend: Add internal `normalizeUamProjectInternal(..., { cloneBytes: false })` (still detaching `SharedArrayBuffer`) and reuse normalized baseline/projected state across preflight, apply, and `authoring-service` to eliminate 7–8 redundant full-project byte clones per transaction; migrate the remaining 14 resource/controller/transition/gear operations into `transaction-uam-apply` and delete `transaction-document-apply.ts`.
- core, functions: Add and export `ParsedUiUrl`, `parseUiUrl`, and `extractUiUrls` in `@openfairygui/core`, extract shared `packages/core/src/uam/ui-references.ts` to deduplicate validation/preflight walkers, and extend `packages/functions/src/publish/resource-references.ts` for shared reuse by `prune`.
- core, backend, cli, mcp: Externalize `jpeg-js`/`pako` from `@openfairygui/core` main entries (keeping bundling only in the worker) with an isolated `interop` chunk to prevent CJS cycles; cache draft-07 wire schemas per `ZodObject` in MCP while skipping redundant input validation and non-byte deep clones/serialization; lazily cache Backend doc search corpus, expose lightweight `getInstalledContractToolBytePaths` for CLI, and deduplicate CLI command registration.
- Development, docs, and roadmap: Extend `.github/workflows/release.yml` npm dist-tag verification from 2 to 6 minutes with `--prefer-online`; regenerate bilingual contracts, `getting-started`, and README product facts; record `v0.10.0` breaking contract-slimming and architectural simplification plans in `ROADMAP.md` and `ROADMAP_EN.md` (`BACKEND_CONTRACT_VERSION 4.0.0`, pure ESM, lightweight file lock).

## v0.8.x

### v0.8.1 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.8.1))

Security hardening and repository-wide quality fixes: close SVG entity/CSS bypasses, component path traversal, and `.fairy` symlink sandbox escapes; fix Core XML/binary I/O and component instance extension round-trips; overhaul `prune`/`rename`, atlas packing, codegen, and restore edge cases; fix Backend locking and session disposal, CLI argument validation, and direct execution of `packages/mcp/dist/stdio.mjs`.

Bug Fixes:

- core: Harden SVG validation by decoding XML character references, predefined entities, and CSS backslash escapes while rejecting custom entities and invalid code points; validate `<component>` package-relative paths to block path traversal with `unsafe_path` diagnostics; fix `GComboBox`/`GProgressBar`/`GSlider` instance extension XML round-trip loss, `Property.equals`/`copy` null and nested array handling, `WriteBuffer(0)`/`ByteBuffer`/`BinaryReader` bounds, `Gear.customEasePath` and `RelationType.Size` XML round-trips, multiline/tab XML attribute escaping, and `WebIO` OPFS path normalization.
- functions: Enforce Sharp `limitInputPixels` bounds and SVG XXE/SSRF validation in Node publishing (while preserving standard W3C SVG 1.1 icons), verify plugin entrypoints via `realpath`, and add `PublishNodeOptions.allowProjectPlugins`; harden code generation with single-pass template rendering, full string escaping, and `packageName`/`classNamePrefix`/output filename validation; rewrite `prune` (package-scoped full reference graph and fixed-point empty-component cleanup) and `rename` (collision checks, extension preservation, and named `ui://` reference updates); fix `MaxRectsPackerCompat` single-page, edge-padding, and `0x0` trim handling, BMFont parsing, web validation error classification, and restore glyph preservation and skeleton atlas lookup.
- backend: Re-verify `allowedProjectRoots` against both canonical project root and `.fairy` paths after `resolveCanonicalProjectRoot` to close symlink sandbox escapes, and reject dangling symlinks (`ELOOP`); fix `/`, `.`, UNC, and `\\?\` path normalization and containment; complete `materializeUamProject` before emitting `save.started` and preserve `dirty` state when materializing to an external `FileSystem`; cache Windows process-identity probes and recover stale corrupt locks, export standalone `disposeBackendRuntime(runtime)` to release active session locks, and fix event cursor boundaries and redundant deep clones in diagnostic/doc queries.
- cli: Reject empty/whitespace path and query arguments and invalid `--project-type`/`--packages` values with exit code `2` (`invalid_arguments`); add `--no-compressed` and `--json` stdout isolation to `publish`; release session locks on `SIGINT`/`SIGTERM` in `tx` and `backend-capabilities` with file-size and error-code hardening; scope JSON-mode stdout interception and fix package version fallback lookup.
- mcp: Split `tsdown` entries so direct execution of `packages/mcp/dist/stdio.mjs` runs normally over stdio; dispose owned sessions and locks on `server.close()` and stdio termination signals; enforce strict input schemas, sanitized host errors, and `contractDigest` metadata on `openfairygui_docs_read`/`openfairygui_host_publish`; safely decode resource URI template variables (`InvalidParams` on malformed percent-encoding) with a 16 MiB transport budget; complete non-destructive/idempotent tool annotations.

Other:

- Documentation and contracts: Synchronize bundled `workflow.md`, bilingual `contracts.md`, `cli`/`mcp` READMEs, VitePress English sidebar `Project Validation`, and 11-task evaluation docs (adding `compound-edit`); fix `scripts/contracts/` transport schema cloning and base64 read-emitter options, and regenerate contract/doc snapshots.
- Development and CI: Fix Windows direct execution of `scripts/repo-doctor.mjs` `pnpm` detection, include `contracts:check` and all repo test suites in `check:fast`, refine `docs/published-project-restore-limitations.md` mapping in `agent/impact-map.json`, and harden `clean.mjs`, `check-guidance.mjs`, `prepare-release.mjs`, and `release.yml` (dist-tag retries and `SHA256SUMS` release upload).
- Build, dependencies, and tests: Remove dead `packages/cli/bin/cli.js` and unused `jiti` dependency from `@openfairygui/cli`, build `@openfairygui/core` `image-validation-worker` as ESM-only, exclude `packages/core/src/uam/generated/**` from c8 coverage, re-enable `noFallthroughSwitchClause` in `biome.json` with zero lint warnings, and add 19 regression tests across all five packages.

### v0.8.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.8.0))

Fidelity diagnostics and protocol alignment: bounded UAM fidelity failure reports and corpus measurement (`full` share 4/4 / 100.0% across pinned public fixtures), budgeted in-component `queryDisplayNodes` filtering (capability schema 16, non-breaking), `ImageResource.disableTrim`, project XML / V1–V7 binary / publish & restore protocol alignment, and single-trunk release tooling.

Bug Fixes:

- core: Emit canonical `<loader3D>` display-list tags when writing project XML for FairyGUI Desktop compatibility, normalize tag casing across reader paths so both `<loader3D>` and legacy `<loader3d>` remain readable, and synchronize the bilingual XML protocol documentation.
- core: Formally model, validate, normalize, and round-trip `MovieClipResource` `atlas` texture-set mode (`textureSetMode`) and component-derived node `fileName` hints (`button`, `label`, `comboBox`, `progressBar`, `slider`, `scrollBar`) through UAM, preventing valid projects with those attributes from being falsely marked `uamFidelity: 'unsupported'`.
- core: Align project XML reading and writing with FairyGUI Desktop Editor protocols (canonical `"true"`/`"false"` booleans, `fillAmount` percentage normalization, graph shape names and single-value margin shorthands, root `<component>` `<relation>` and `customExtention`, and `<loader>`/`<loader3D>` `group` membership) and synchronize bilingual XML docs and generated contracts.
- core: Align binary package encoding and decoding with the FairyGUI V1–V7 runtime wire protocol across package items, component children, behaviors, gears, transitions, and ComboBox properties, synchronizing bilingual binary-format docs and generated contracts.
- core, functions, cli: Align publish, atlas, branch, and restore protocols (target-specific atlas rotation direction, folder `folder@atlas` inheritance, `duplicatePadding` border extrusion, fixed-page `multiPage`/branch sharing, standalone `atlas_<itemId>` naming, merged-branch aliases, skeleton dependency override exports and path templates, plus restore handling for rotated atlases, `!a.png` alpha recombination, and `fileExtension` inference) and synchronize bilingual publish/restore documentation.

Features:

- backend, workspace: Expose bounded `uamFidelityReport` diagnostics on session snapshots and `readSessionState`, and attach `error.fidelityReport` plus `meta.diagnostics` on `uam_fidelity_unsupported` save/materialization failures (reporting failure reason, paths, line numbers, and bounded excerpts); add `pnpm fidelity:measure` to measure corpus `full` fidelity ratios (4/4 / 100.0% across pinned public fixtures) and output a frequency-ranked difference inventory.
- backend, mcp: Add the budgeted in-component display-node filter query `queryDisplayNodes` (MCP tool `openfairygui_backend_query_display_nodes`) supporting modeled filters (`kind`, `name`/`nameContains`, `text`/`textContains`, `title`/`titleContains`, `group`, `resourceId`, `url`, `visible`, `locked`, `touchable`, `hasGears`, `hasRelations`), candidate limits (default 50, max 200), and 256 KiB response budgets while keeping exact `displayNodeId` commit requirements; expose it in the evaluation editing host to reduce tool calls on `edit-display-node`-style tasks. Capability schema version is now 16 (`BACKEND_CONTRACT_VERSION` remains `3.0.0`, non-breaking).
- core, functions: Add formal `ImageResource.disableTrim` modeling across project XML, UAM, and atlas packing (skipping transparent trimming to preserve original dimensions even when `trimImage=true`), synchronizing bilingual docs and generated contracts.

Other:

- core, functions: Clean up remaining internal transient `extras` markers and obsolete helpers across `core` and `functions` (removing `_fontSpriteAlias`, `_fileName` fallbacks, `_restoreAsLooseImage`, and unused internal `extras` plumbing) in favor of formal properties and module-internal `WeakSet` tracking, and expand corpus fidelity and MCP diagnostics regression tests.
- Development and CI: Ubuntu / Node 22 runs the full check once under the coverage gate instead of repeating the tests; `check:ci` also runs the contract drift check through `docs:check`. Build options live only in each package's tsdown config, removing the deprecated `external` flag and watch-mode drift. Remove duplicate root scripts, the unused MCP package-level test setup and redundant `tsx` declarations; the AVA inactivity timeout is 60s.
- Development and CI: Migrate repository workflows, guidance and check defaults from dual `main`/`next` branches to single-trunk `main`.
- Development and CI: Support `--artifacts` in `check:ci` so `release.yml` verifies packed tarballs in one pass, share the `publish` job dist-tag comparator with post-publish npm dist-tag verification, add `pnpm release:bump`, and document the bilingual release runbook.

## v0.7.x

### v0.7.1 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.7.1))

Bug Fixes:

- workspace, functions, cli: Raise optional `sharp` support in Functions and CLI from `>=0.33.0 <0.35.0` to `^0.35.5` and update the root development dependency to `^0.35.5`, eliminating the high-severity advisories affecting `sharp <=0.35.5-rc.1`. Fixes [#170](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/170).

Other:

- Development and CI: Update the release workflow to advance the `next` dist-tag on npm and GitHub Packages when publishing a stable release newer than the existing `next` tag.

### v0.7.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.7.0))

Agent tooling: MCP default guidance/docs tool, base64 structured binary output (transport breaking change), opt-in host publish; CLI one-shot transactions; bilingual governance and Claude evaluation runner.

Bug Fixes:

- core, mcp: Model editor settings fields so queried settings can be resubmitted through MCP; reject malformed operations and selectors during transaction preflight without stringifying caller values in diagnostics.
- core: Validate transaction snapshot payloads field by field against generated canonical contracts, rejecting malformed structures before applying operations.
- tests: Reduce MCP settings round-trip fixtures and reuse compiled validators; wait for actual idle file-session lock release to stabilize Windows regression checks.

- core: Write ComboBox component-instance `selectionController` bindings to binary packages as the owning component's controller index instead of always `-1`, so decoded bindings survive rewrites and UAM round trips.

- backend: Allow bounded Windows process-identity probe cold starts. When the probe is unavailable, acquire the lock with an unverified identity instead of refusing to open; a live PID keeps such a lock.

- core: Preserve complete Label binary input settings through UAM and re-encoding, including null versus empty strings. Reject unsupported XML conversion before writing. Label UAM uses inputSettings instead of the prompt-only field. Synchronize the frozen dependency lockfile.

- mcp: Include bounded error messages and nested diagnostic codes in failed tool text so clients that omit structured errors can report the actual blocker.

- Development and CI: Enforce formatting, test Node 22/24 on Ubuntu/Windows for main/next, build before testing without rebuilding shared outputs inside tests, and gate coverage. Separate release verification from write permissions, validate bilingual notes and publish exact tarballs, deploy docs only after the matching CI succeeds, and pin Actions to SHAs.

- core: Share Button/Label extension instance I/O, retaining Button controller/page/selection and Label prompt. Components always re-encode against the destination string table; resource filenames and ordering use formal properties and source paths remain in reader context.
- core: Tighten property accessor and XML protocol types, re-export all UAM APIs at the root, provide structured protocol I/O errors and `projection_failed` with operation location, and preserve filesystem access failures in existence checks.
- cli, functions: Reject unknown publish package names, add `--no-plugins`, share Backend project resolution, and limit Node image validation, restore decoding and canvases to 16,777,216 pixels.

- core: Decode every Group in a published component child list as an advanced Group, so binary read→write→read no longer drops layout Groups.
- cli: Depend on core and functions at runtime instead of bundling private copies next to the backend's copies.
- workspace, functions, cli: Keep root sharp development-only and bound optional Functions/CLI sharp support to `>=0.33.0 <0.35.0`. Exclude duplicate TypeScript sources from published packages and import the CLI entry in the current process.
- mcp: Compile and cache tool contracts on demand instead of converting all schemas during startup and initialization; generate and cache precise discovery JSON schemas on demand while preserving Host policies and SDK dynamic tool management.
- backend: Share runtime and class identity between the root and `/node` entries within both ESM and CJS; isolate CJS interop helpers so the root never loads the Node bridge indirectly.
- backend: Canonicalize Node case aliases using file identity and compare exact names; browser storage declares case sensitivity, defaulting to case-sensitive OPFS semantics.
- backend, mcp: An empty `allowedProjectRoots` list allows no projects, and stdio refuses to start when `OPENFAIRYGUI_ALLOWED_PROJECT_ROOTS` is set but lists no roots.
- backend: `project_open_failed` carries a `reason` for missing, ambiguous, non-project, symlinked, inaccessible and unreadable projects.
- backend: Publish complete Node lock metadata atomically; use OS process creation identities to detect PID reuse and serialize concurrent recovery, acquisition and release with process tickets.
- backend: Stage only project-owned files, settings and assets, leaving unrelated trees and the root directory in place. Roll back managed entries on failure; successful commits with retained backups report `save_backup_retained`.
- mcp: Bound `validate_session`, `get_project_outline` and `get_events` responses to 16 MiB, and log unhandled tool failures with their requestId to stderr.

Features:

- backend: Limit open sessions with `maxSessions` (default 32) and reclaim clean idle sessions with `idleSessionTimeoutMs` (default 30 minutes; zero disables). Dirty or busy sessions remain open. Capability schema version is 15.

Breaking changes:

- core: Import `BinaryReader` / `BinaryWriter` from `/project-io`; `ReaderContext` is private. Remove original component slice reuse and extras fallbacks for protocol fields.

- backend: `BackendFileSystem.runProjectWriteTransaction` resolves to a `ProjectWriteTransactionResult`; hosts return `{}`, or `retainedBackupPaths` for previous project copies they could not remove.

## v0.6.x

### v0.6.3 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.6.3))

Bug Fixes:

- core: Preserve component-instance and component-derived page controllers through UAM conversion, binary round trips and project writing, with formal optional fields and reference validation.
- core: Normalize optional animation and size Gear fields consistently, preventing valid compact values from blocking project saves. Fixes [#152](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/152).

Other:

- backend, docs: Regenerate public schemas and installed documentation; add save/reopen and binary regression coverage, exercise successful LayaBox saves and publication, and synchronize bilingual writing guidance.

### v0.6.2 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.6.2))

Bug Fixes:

- core: Preserve component-instance `fileName` hints through UAM lifting, normalization and materialization, with a formal optional field and validation.
- core: Write Color Gear values without a trailing comma when no outline color is configured, and normalize an explicitly empty outline field consistently. Supported projects now retain full UAM fidelity through editing, saving and reopening. Fixes [#149](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/149).

Other:

- backend, docs: Regenerate public schemas and installed documentation; add seven round-trip/save regression cases and synchronize bilingual project-writing guidance.

### v0.6.1 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.6.1))

Other:

- core: Use concrete XML serializer types and separate text, list, component-instance and behavior writing while preserving defaults and node order.
- core: Share package output plans between validation and writing; separate project discovery, package descriptions, resource hydration and component XML validation.
- core, functions: Pass per-publish resource selection, effective IDs and filenames through explicit contexts to external resources, atlases and binary encoding. Standalone BinaryWriter no longer reads selection left by an earlier publish; sequential Document reuse remains covered, without claiming concurrent publishing safety.
- functions: Separate code-generation settings, models, rendering and file output while preserving generated contents and cleanup order.
- core: Share text, image/MovieClip and component-instance property rules between whole-project validation and transaction preflight, preserving diagnostics, defaults and rejected-input immutability.
- workspace, docs: Expand regression coverage for repeated publishing, filesystem failures and property snapshots; synchronize bilingual architecture, examples and installed documentation.

### v0.6.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.6.0))

Bug Fixes:

- backend: Reserve materialization targets before asynchronous writes, capture queued request values, reject rebinding locked sessions, and retain sessions when lock release fails. Node lock metadata read errors and ownership mismatches no longer report successful closure.
- backend: Report uncertain disk state and retained recovery directories when both commit and rollback fail; recognize transaction results across separately bundled package entries.
- core: Preserve case-only source renames, all supported project types and zero-pivot anchors; reject invalid resource-order hints before writing any files. Own nested Gear values and resource metadata instead of sharing caller references.
- core: Keep directory enumeration failures incomplete, support mixed file/directory adapters without stat, and enforce binary reads within the supplied view and string table.
- functions: Make repeated atlas publication deterministic with failed-attempt cleanup, and generate collision-free restored glyph filenames from stable image IDs.

Other:

- backend: Centralize session ownership and operation queues, separate persistence from authoring, and simplify cache refresh.
- core, functions: Share display-property update rules, split XML and restore responsibilities, and use typed Core image write hints for restored resource ordering.
- workspace, docs: Split contract generation by responsibility, expand fault-injection and installed-consumer coverage, and synchronize bilingual contracts, architecture and usage guidance.

Breaking changes:

- backend, mcp: Backend contract version is `3.0.0` and capability schema version is `12`. `refreshCache` returns a snapshot synchronously; `getJob`, `listJobs`, `cancelJob` and their MCP surfaces are removed. Hosts must update their discovery and cache-refresh integrations.
- core: Custom filesystem adapters must distinguish absent optional directories (`ENOENT` / `NotFoundError`) from read failures. Without `stat`, mixed-entry directory probes must report ordinary files as `ENOTDIR` / `TypeMismatchError`.

## v0.5.x

### v0.5.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.5.0))

This stable release includes all changes from `0.5.0-alpha.1` through `0.5.0-alpha.4`.

Features:

- backend, mcp: Add bounded reads of the committed public UAM model and primary resource bytes, with detached results, revision checks and faithful source diagnostics. Capability schema version is 11.
- mcp: Add per-tool Host policies with declared failure schemas, single-call Backend delegation and public initialize instructions. Host failures retain their structured details without widening Backend contracts.
- examples, docs: Add executable Agent workflows for reward-panel states, layout and entrance animation, and reusable reward-card generation, with SDK/MCP save and independent readback verification.

Bug Fixes:

- core: Preserve absent Gear defaults and component-instance controller overrides through UAM and Project XML round trips.
- functions: Include bitmap-font textures and glyph images in publishing, resolve source font paths consistently, and encode external font names without publishing their source resources.
- functions: Expand project variables in publish and code-generation paths, transliterate Chinese identifiers, and prevent generated class and member name collisions.
- backend: Allow previews that repair existing broken references while validating the projected result.
- mcp: Restore SDK-native Host tool discovery and registration lifecycle changes; accept schema-declared JSON byte arrays within the aggregate 8 MiB input budget.

Other:

- core, functions, backend: Consolidate common XML state, Loader3D assignment and successful-save completion; isolate restore font preparation and remove unused resource filtering.
- workspace: Remove consumer helper dependencies on their runner, require an explicit comparison base for fast checks outside PR environments, and avoid duplicate builds and contract checks in full local verification.
- docs: Synchronize bilingual protocol, architecture and verification guidance, centralize Agent onboarding, and update examples and installation guidance for stable `0.5.0`.

Breaking changes:

- core, backend: All value-bearing UAM Gears can have a `null` default to retain the owner's initial value; consumers must handle this in Look, Size, Color, Animation, and FontSize gears. Backend contract version is `2.0.0-p3`.

### v0.5.0-alpha.4 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.5.0-alpha.4))

Bug Fixes:

- core: Preserve absent Gear defaults and component-instance controller overrides through UAM and Project XML round trips.
- functions: Include bitmap-font textures and glyph images in publishing, resolve source font paths consistently, and encode external font names without publishing their source resources.
- functions: Expand project variables in publish and code-generation paths, transliterate Chinese identifiers, and prevent generated class and member name collisions.
- backend, mcp: Allow previews that repair existing broken references while validating the projected result, and accept schema-declared JSON byte arrays within the aggregate 8 MiB input budget.

Other:

- core, functions, backend: Consolidate common XML state and Loader3D assignment, remove unused resource filtering, isolate restore font preparation, and reuse successful-save completion logic.
- workspace: Remove reverse dependencies from consumer helpers to their runner, expand regression coverage, and synchronize bilingual protocol and architecture documentation.

Breaking changes:

- core, backend: All value-bearing UAM Gears can now have a `null` default to retain the owner's initial value; consumers must handle this in Look, Size, Color, Animation, and FontSize gears. Backend contract version is `2.0.0-p3`.

### v0.5.0-alpha.3 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.5.0-alpha.3))

Features:

- examples, docs: Add three executable Agent authoring workflows for reward-panel states, layout and entrance animation, and reusable reward-card generation, with SDK/MCP consumers verifying saves and independent readback.

Other:

- workspace: Require a PR comparison base for fast checks outside PR environments, keep plan previews free of check execution, and remove duplicate workspace builds and contract checks from full local verification.
- docs: Organize verification around four common scenarios, synchronize bilingual onboarding and development guides, and record scope-appropriate checks in the PR template.

### v0.5.0-alpha.2 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.5.0-alpha.2))

Features:

- mcp: Add per-tool Host policies with declared failure schemas, single-call Backend delegation and public initialize instructions. Host failures retain their structured details without widening Backend contracts. [#138](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/138)

Bug Fixes:

- mcp: Restore SDK-native discovery for Host tools registered before or after connection, including public registration lifecycle changes, while preserving compact contract schemas.

Other:

- workspace: Verify Host composition, approval-gated real writes, instructions and installed documentation through SDK integration tests and isolated tarball consumers.
- docs: Simplify both READMEs and centralize Agent onboarding in the getting-started guides.

### v0.5.0-alpha.1 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.5.0-alpha.1))

Features:

- backend, mcp: Add bounded reads of the committed public UAM model and individual primary resource bytes, with detached results, edit-revision checks and faithful source diagnostics. Capability schema version is 11. [#136](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/136)

Other:

- workspace: Verify unsaved model and resource-byte reads through installed SDK and stdio MCP consumers, including stale revisions and unchanged source files; synchronize the public method catalog documentation.

## v0.4.x

### v0.4.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.4.0))

Features:

- backend, mcp: Add revision-bound, isolated project/package settings and entity property queries with fixed projections, explicit response budgets and selector errors; capability schema version is 10.
- backend, mcp: Preview transactions by executing and discarding isolated snapshots through the existing async transaction entrypoint, preserving diagnostics without changing session state or disk; previews reserve no revision and do not guarantee saving.
- cli: Add `inspect --json` using the existing inspection report without terminal logs.
- mcp: Expose Core-derived operation schemas and catalog resources, with method-specific Backend input/output contracts and explicit JSON byte conversion for resource snapshots.

Fixes:

- core: Preserve the image-validation Worker's listener initialization when bundlers consume its public entrypoint.
- core: Resolve relation indexes against published children, preserve valid zero values in transitions and gears, and reject duplicate Gear types on a display node.
- core: Model XY Gear percentage coordinates; preserve empty values, `-`, and strings containing `|` in Text/Icon gears, explicitly rejecting page delimiters that cannot be written losslessly to Project XML before any write.
- functions: Read canonical Gear page values during dependency and atlas scans, and include component added/removed-stage sounds in the resource closure.

Other:

- workspace: Add reproducible development guidance, pinned-fixture verification, read-only environment diagnostics, impact-selected tests and unified quality entrypoints, with PR checks for documentation builds, guidance links and bilingual record structure.
- workspace: Verify five packed packages in an isolated production consumer before release, covering exports, ESM/CJS types, browser bundles, CLI/MCP, and executable inspect/validate and revision-checked edit/save examples shared with documentation.
- workspace: Generate contract snapshots and bilingual catalogs from canonical TypeScript types; reject incomplete method mappings and generated-file drift in repository and documentation checks.

Breaking changes:

- workspace: Require Node.js 22 or newer, dropping Node 20 support. Use Node 22 for CI, documentation deployment and releases while retaining Linux/Windows consumer checks.
- mcp: Reject unknown fields on closed contract objects and invalid nested payloads. Replace the shared `OPENFAIRYGUI_BACKEND_TOOL_OUTPUT_SCHEMA` export with each tool definition's precise `outputSchema`.
- core, backend: Allow `null` XY/Text/Icon Gear defaults to represent absent overrides; Backend contract version is `2.0.0-p2`. Saving or materializing pure in-memory sessions requires explicitly bound host storage or a per-call filesystem; path labels no longer acquire runtime filesystem capabilities automatically.

## v0.3.x

### v0.3.1 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.1))

Fixes:

- core: Tighten binary and XML trust boundaries with decompression budgets, numeric range validation, and safe XML escaping, and encode bitmap-font glyph IDs using the unsigned 16-bit runtime contract.
- backend,mcp: Add allowed project roots with real-path containment, whole-tree symbolic-link rejection before opening, stale-lock recovery, unique session IDs, atomic project saves, bounded MCP inputs, and stable error envelopes that do not leak internals.
- functions: Centralize structured SVG safety validation, abort declared-plugin failures by default, and publish explicit Node output directories through rollback-safe directory swaps.

Other:

- workspace: Require Node.js 20 or newer, expand CI to Node 20/22/24, make cleanup cross-platform, broaden lint coverage, and document public API stability and publish-transaction limits.

Prerelease builds from `v0.3.0-alpha.1` through `v0.3.0-alpha.4` are consolidated into the stable release below. `v0.3.0` also contains every stable fix through `v0.2.6`.

### v0.3.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.0))

Features:

- functions,cli: Add project validation with `valid`, `invalid`, and `incomplete` results, desktop-compatible geometry checks, diagnostics, and JSON output. [#96](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/96) [#99](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/99) [#101](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/101)
- mcp: Add `openfairygui_backend_get_project_outline` for compact, revision-bound project structure discovery. [#93](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/93)

Fixes:

- core: Preserve cross-package image `packageId` values through UAM lift/materialization and Project XML round trips, and accept the standard SVG namespace while continuing to reject external or scriptable SVG sources. [#124](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/124)

### v0.3.0-alpha.4 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.0-alpha.4))

Features:

- functions,cli: Reject invalid project values during validation instead of reporting strictly invalid projects as safe to use. [#101](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/101)

### v0.3.0-alpha.3 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.0-alpha.3))

Features:

- functions,cli: Report project geometry that is incompatible with the FairyGUI desktop editor's signed 32-bit integer range. [#99](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/99)

Fixes:

- core: Truncate integer geometry fields toward zero in Project XML and reject non-finite or out-of-range values. [#98](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/98)

Other:

- docs: Add the project logo, English documentation, and corrected API links. [#94](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/94) [#95](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/95)

### v0.3.0-alpha.2 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.0-alpha.2))

Features:

- functions,cli: Add project validation with `valid`, `invalid`, and `incomplete` states, diagnostics, and JSON output. [#96](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/96)

### v0.3.0-alpha.1 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.0-alpha.1))

Features:

- mcp: Add `openfairygui_backend_get_project_outline` for compact, revision-bound project structure discovery without source bytes or full property payloads. [#93](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/93)

## v0.2.x

Prerelease builds from `v0.2.0-alpha.0` through `v0.2.0-alpha.38` are consolidated into the stable release below.

### v0.2.6 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.6))

Features:

- core: Model SWF resources, controller-page remarks, loader error signs, and component custom-extension IDs as formal Project XML, UAM, and binary properties. [#121](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/121)

Fixes:

- core: Align button down effects, layout-dependent List defaults, Transition frame rates, property overrides, tile-grid metadata, trimmed sprite sizes, and remaining component XML fields with the editor and runtime protocols. [#121](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/121)
- functions: Enforce runtime-supported compression, resource filenames, Layabox atlas rotation, and Cocos Creator runtime imports. [#121](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/121)
- functions: Apply package exclusions, publish-clear projection, package-level atlas settings, selected-state resource closure, and Unity split-alpha output during publishing. [#121](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/121)

Other:

- docs: Complete the bilingual release history, current version status, English integer-geometry protocol, and public package entrypoint guide, and make bilingual Changelog updates a release requirement. [#120](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/120)
- docs: Synchronize the architecture, editor-publish settings, and binary-package protocol documents with the corrected implementation. [#121](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/121)

### v0.2.5 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.5))

Features:

- core: Model controller `alias`, `autoRadioGroupDepth`, and `exported` as formal properties preserved through Project XML, UAM, and authoring APIs. [#117](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/117)

### v0.2.4 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.4))

Features:

- core,backend: Add the `setResourceFolderAtlas` transaction for updating a resource folder's source Atlas slot by canonical branch and path. [#115](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/115)

### v0.2.3 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.3))

Features:

- core: Complete UAM, Project XML, and binary round-trip contracts for Image, MovieClip, List, built-in component instances, and component authoring metadata. [#112](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/112)
- core,backend: Support Tree double-click expansion state transactions and tighten no-op transaction safety. [#113](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/113)

Other:

- docs: Recommend FairyGUI Editor Online as an OpenFairyGUI application and clarify OpenFairyGUI's unofficial relationship to the FairyGUI brand. [#111](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/111)

### v0.2.2 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.2))

Fixes:

- cli,functions: Make `--project-type layabox` apply a safe Layabox publish profile instead of retaining incompatible Unity extensions and atlas rotation settings. [#103](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/103)

Other:

- docs: Render Mermaid architecture diagrams on the VitePress website. [#100](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/100)

### v0.2.1 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.1))

Fixes:

- core: Truncate integer geometry fields toward zero in Project XML and reject non-finite or out-of-range values. [#98](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/98)

Other:

- docs: Add the project logo, bilingual Changelogs, English documentation, and corrected API links. [#94](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/94) [#95](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/95)

### v0.2.0 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.0))

Breaking changes:

- core,functions: Split runtime-neutral, Node.js, and Web APIs into explicit package entrypoints such as `/node`, `/web`, `/uam`, and `/project-io`.

Features:

- core: Add UAM project authoring with atomic package, component, resource, display-object, gear, controller, transition, and resource-folder transactions. [#14](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/14) [#37](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/37) [#45](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/45) [#48](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/48)
- core: Add project settings, package publish settings, and package-local branch lifecycle transactions. [#75](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/75) [#76](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/76) [#77](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/77)
- functions: Add publish plugins and browser publishing with explicit support for persisted publish settings and SVG resources. [#2](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/2) [#4](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/4) [#78](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/78) [#85](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/85)
- backend,mcp: Add stateful project sessions, revisions, save/materialization flows, capability discovery, CLI integration, and an MCP adapter.

Fixes:

- core: Preserve FairyGUI Project XML, component, transition, property override, and binary package semantics during round trips. [#10](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/10) [#11](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/11) [#13](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/13) [#86](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/86)
- core,functions: Hydrate and publish MovieClip JTA metadata, dimensions, smoothing, frames, and texture tables safely. [#19](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/19) [#71](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/71) [#72](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/72) [#73](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/73)
- core: Validate image resource replacement bytes before committing a transaction. [#61](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/61)
- backend: Preserve browser storage fidelity and recover abandoned session locks after refresh. [#88](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/88) [#89](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/89)

Other:

- Publish the documentation website at [fairygui.dev](https://fairygui.dev/) and add project funding metadata. [#42](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/42) [#44](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/44)
- Publish the five public packages as stable `0.2.0` releases with deterministic version metadata and browser-safe package entrypoints. [#91](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/91)

## v0.1.x

### v0.1.1 ([Release](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.1.1))

Features:

- core: Improve published-project recovery with alignment properties, recoverable resource metadata, dotted resource names, and cross-package references.

Other:

- Stabilize the npm release workflow and workspace dependency publishing.

### v0.1.0 ([Tag](https://github.com/OpenFairyGUI/OpenFairyGUI/tree/v0.1.0))

Initial release with FairyGUI project and binary package I/O, document transforms, publishing, published-project recovery, and the `ofgui` CLI.
