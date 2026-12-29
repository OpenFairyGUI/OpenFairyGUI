# Editor Publish Settings

This document records only the publish properties and settings-file structures that actually exist in FairyGUI Editor. It is a reference for publish-related development and is organized strictly around real editor properties.

## Project settings sidecars

The project settings directory supports five JSON files:

| File | Formal settings field |
|---|---|
| `Publish.json` | `publish` |
| `Common.json` | `common` |
| `Adaptation.json` | `adaptation` |
| `CustomProperties.json` | `customProperties`, containing a JSON object |
| `i18n.json` | `i18n`, whose `langFiles` stores each language file's `name` and `path` |

All five settings categories preserve their complete nested JSON data through project I/O and UAM round trips, except derived accessors serialized by the editor: `fileName` in `Publish.json`, `Common.json`, and `Adaptation.json` only repeats the sidecar name, and `include2x`, `include3x`, and `include4x` in `Publish.json` mirror bits of `includeHighResolution`. Reading leaves them out of the settings snapshot, and write-back does not emit them; only `includeHighResolution` stores the high-resolution switches. Top-level `jpegQuality` and `compressPNG` in `Publish.json`, and `fontAdjustment` in `Common.json`, are formal settings fields. `CustomProperties.json` and `i18n.json` are optional; normalization and write-back do not create them when the source project has no corresponding settings. `updateProjectSettings` replaces project settings with a complete snapshot and rejects an identical snapshot as `project_settings_unchanged`. Removing an optional field from the snapshot deletes an existing sidecar during write-back and requires the filesystem to provide `unlink()`.

## Settings files and levels

Editor publish settings have at least two levels:

| Level | Editor object | Purpose |
|---|---|---|
| Global publish settings | `GlobalPublishSettings` | Stores project-wide defaults in `settings/Publish.json` |
| Package publish settings | `PublishSettings` | Stores the publish parameters, atlas list, and exclusions for one package |

## Actual properties in `settings/Publish.json`

### Top-level properties

The following real top-level properties appear in `settings/Publish.json`:

| Property | Meaning |
|---|---|
| `path` | Publish output directory |
| `branchPath` | Branch publish path |
| `fileExtension` | Published file extension |
| `packageCount` | Default package count |
| `compressDesc` | Whether to compress descriptor data |
| `binaryFormat` | Whether to use the binary publish format |
| `jpegQuality` | JPEG quality |
| `compressPNG` | Whether to compress PNG |
| `includeHighResolution` | Bitmask for included high-resolution resources |
| `branchProcessing` | Branch-processing mode |
| `seperatedAtlasForBranch` | Whether branch atlases are output separately when branches are kept |
| `codeGeneration` | Code-generation settings child object |
| `atlasSetting` | Global atlas-settings child object |

Note: the editor's in-memory `GlobalPublishSettings` object also exposes flattened runtime accessors (`allowGenCode`, `codePath`, `classNamePrefix`, `memberNamePrefix`, `packageName`, `ignoreNoname`, `getMemberByName`, `codeType`, and `atlasMaxSize`, `atlasPaging`, `atlasSizeOption`, `atlasForceSquare`, `atlasAllowRotation`, `atlasTrimImage`), which serialize inside the `codeGeneration` and `atlasSetting` child objects in `Publish.json`.

### `codeGeneration`

The code-generation child object in `Publish.json` contains these real properties:

| Property | Meaning |
|---|---|
| `allowGenCode` | Whether code generation is allowed |
| `codePath` | Generated-code output path |
| `classNamePrefix` | Class-name prefix |
| `memberNamePrefix` | Member-name prefix |
| `packageName` | Target package name or namespace |
| `ignoreNoname` | Whether unnamed objects are ignored |
| `getMemberByName` | Whether member-by-name lookup code is generated |
| `codeType` | Code type |

### `atlasSetting`

The atlas child object in `Publish.json` contains these real properties:

| Property | Meaning |
|---|---|
| `maxSize` | Maximum atlas size |
| `paging` | Whether multiple atlas pages are allowed |
| `sizeOption` | Atlas-size strategy |
| `forceSquare` | Whether atlases are forced square |
| `allowRotation` | Whether rotation is allowed |
| `trimImage` | Whether images are trimmed |

Notes:

- `extractAlpha` is not a real global `Publish.json` property; it appears in package-level atlas settings.
- Alongside these real `atlasSetting` properties, OpenFairyGUI's programmatic `resolvePublishOptions` also accepts optional `fast` and `padding` overrides when supplied.

### Publishing SVG images

When an `image` resource in `package.xml` points to an `.svg` file and declares positive `width` and `height`, publishing rasterizes it at those declared dimensions before optional trimming and atlas composition. The output contains only PNG atlases, while the sprite's original dimensions remain the project-declared values.

Before rasterization, browser publishing uses the same structured XML validation as UAM source validation and rejects SVG with scripts, event attributes, external resource references, DTD/entities, styles, non-standard namespaces or prefixed elements, or dimensions and complexity beyond the defined limits. If `createImageBitmap` cannot decode a validated SVG, it falls back to `HTMLImageElement` with a Blob URL; the Blob URL is released on both success and failure paths. Publishing fails without writing output when the host has no usable DOM image-decoding capability.

## Actual package-level publish properties

`PublishSettings` represents one package's publish settings:

| Property | Meaning |
|---|---|
| `path` | Package publish path |
| `fileName` | Published filename |
| `branchPath` | Package branch path |
| `packageCount` | Package-level output count |
| `genCode` | Whether code is generated for this package |
| `codePath` | Code-output path for this package |
| `useGlobalAtlasSettings` | Whether global atlas settings are used |
| `atlasList` | Package atlas-settings list |
| `excludedList` | Publish-exclusion list |

Notes:

- `PublishSettings` is not the top-level structure of `settings/Publish.json`; it is the publish configuration for one package.
- A package can define its own atlas list or use global atlas settings.
- The `publish` node in project `package.xml` formally supports `name`, `path`, `branchPath`, `packageCount`, `genCode`, `codePath`, `maxAtlasSize`, `sizeOption`, `square`, `rotation`, `multiPage`, `extractAlpha`, `maxAtlasIndex`, `excluded`, and sparse package-atlas children such as `<atlas name="Default" index="0" compression="true"/>`. Missing `maxAtlasSize` means global atlas settings are used. `maxAtlasIndex` defaults to `10`, and an atlas child is stored only for a slot that has an actual name or compression enabled.
- The `packageDescription` root in project `package.xml` formally supports `compressPNG`, `jpegQuality`, and derived `hasFavorites`. Unset image-compression options remain omitted; `hasFavorites` is written as `true` only when the package contains a favorite resource or resource folder. UAM stores both the root compression values and the complete package publish snapshot, so lift/materialize retains these fields.
- `<publish><atlas>` is source project configuration and is separate from the generated atlases returned by `Package.listAtlases()` after publishing or binary reads. ProjectWriter writes `<publish><atlas>` only from source configuration and never writes generated atlases back to `package.xml`.

`updatePackageSettings` accepts a complete single-package snapshot containing `compressPNG`, `jpegQuality`, and the complete `publish` object. Fields are removed by submitting a new complete snapshot, and an identical snapshot is rejected as `package_settings_unchanged`. As a UAM transaction safety boundary, package names and output paths must be safe relative paths without `..` traversal segments (even though raw editor `package.xml` files may contain `../` relative paths). JPEG quality is limited to 1-100, package atlas maximum size to 1-16384, and `maxAtlasIndex` to 0-255. Sparse atlas indices must be unique and no greater than that limit. `excludedResourceIds` stores CSV-safe resource IDs and may retain IDs absent from the current project; reads and writes do not misclassify them as dangling references.

During publishing, explicit call overrides take precedence over package atlas settings, which in turn take precedence over global settings when `useGlobal=false`; `extractAlpha` and `maxAtlasIndex` always read the package-level values. Package settings control max size, `pot / npot / mof`, squareness, rotation, and paging, with Layabox and ThreeJS forcing rotation off. CocosCreator, Cocos2dx, and Egret use editor `rotationDir = 1` (+90° CW atlas pixels with unrotated sprite `w/h` in Block 2), whereas Unity and other engines use `rotationDir = 0` (-90° CCW atlas pixels with swapped sprite `w/h`). Resources with empty or `"default"` `atlas` inherit the nearest ancestor `folder@atlas`; images with `duplicatePadding` extrude 1px border pixels around their packed rects; images with `disableTrim` skip transparent-edge trimming even when `trimImage=true`; fixed-page groups honor `multiPage` and share pages across branches when `seperatedAtlasForBranch=false`; standalone atlases (`alone`, `alone_npot`, `alone_mof`) use `atlas_<itemId>` IDs and raster output extensions. `excludedResourceIds` removes resources from the publish closure, which is traced transitively only from `exported="true"` roots. `extractAlpha` for Unity and Cocos2dx emits an RGB main atlas plus a `!a.png` alpha atlas. `package.xml` write-back omits default `atlas="default"` and `qualityOption="default"`.

## List cleanup and property overrides in component XML

Component root extensions, ComboBox component instances, and List/Tree display nodes use the formal boolean `autoClearItems` property. Its default is `false`, and it is written only when enabled. Ordered `<property target="..." propertyId="..." value="..."/>` children for component instances and static list items are stored in formal UAM properties. Reads, materialization, saves, and reloads preserve their original order and raw string values, including leading/trailing whitespace, whitespace-only values, and empty strings. `target` must be non-empty, `propertyId` must be a non-negative safe integer, and `value` must be present; invalid input is rejected before materialization or write-back.

List/Tree `autoItemSize` defaults by layout: `true` for single column/row and `false` for flow/pagination, and it is written only when it differs from that layout default. Button root extensions store `downEffect` with the `none / dark / scale` string enum. Transitions store non-24 frame rates in `frameRate`.

## Integer geometry fields in component XML

Geometry values that the FairyGUI desktop editor reads as signed 32-bit integers are truncated toward zero when written to Project XML. Non-finite values and values outside `-2147483648` to `2147483647` after truncation are rejected.

Integer geometry fields include:

- Display-node `xy`, `size`, and `restrictSize`.
- Component-root `size`, `restrictSize`, `margin`, `scrollBarMargin`, `clipSoftness`, and `designImageOffsetX/Y`.
- List/Tree `margin`, `scrollBarMargin`, and `clipSoftness`.
- The x/y values of `gearXY` and the width/height values of `gearSize`.

`pivot`, `scale`, `skew`, percentage values in `gearXY`, and scale values in `gearSize` continue to preserve decimals.

Component roots and display tags supporting pivots preserve `pivot="0,0"` when `anchor="true"`; zero coordinates do not cancel anchor semantics. `.fairy` project I/O supports all 18 formal project types (`Unity`, `Flash`, `Starling`, `CocosCreator`, `Layabox`, `Egret`, `Haxe`, `Pixi`/`PIXI`, `LibGDX`, `Unreal`, `CryEngine`/`Cry`, `MonoGame`, `Vision`, `Cocos2dx`, `Corona`, `ThreeJS`, `CreateJS`, and `DOM`), rejecting unknown non-empty types on both read and write. A newly created `Document` defaults `.fairy` `version` to `"3.0"`.

UAM XY Gear states and defaults use `x/y` and optional `px/py`. Enabling `positionsInPercent` requires paired finite `px/py` coordinates in explicit values; `0.5` means 50%. A `null` default means no default override and remains omitted on save. Each display node allows one binding per Gear type. Rebind a controller by removing the gear and adding it again; Display and Display2 may coexist.

Text/Icon Gear page values preserve absent overrides, empty strings, and literal `-` text. Defaults also distinguish an absent override from explicit clearing. Project XML separates page `values` with `|`; no verified official lossless representation is available for a page value containing `|`, so ProjectWriter rejects that output before any write. A default containing `|` has no such delimiter restriction; UAM, Document, and binary retain complete strings.

Size, Look, Color, Animation, and FontSize gears also use `defaultValue: null` for an absent override, without substituting a fixed state. XML `delay` is preserved as `tweenDelay`; disabling tweening still preserves non-default ease, duration, and delay. A component instance's `controller` attribute is retained in the formal UAM `controllerOverrides` field, including controller and page selections.

The published resource closure includes component-root `showSound` / `hideSound`: referenced unexported sounds in the same package are published with the component, and sounds in other packages create package dependencies.

A component instance's `fileName` is an editor file hint preserved through project round trips; `src` and optional `pkg` still identify the target. An absent hint remains omitted.

A component instance's `pageController` names the parent component's controller driving its paged scrolling. Round trips preserve this name and omit an absent binding. UAM validation rejects non-string values and missing parent controllers. Component-derived button, label, combo box, progress bar, slider and scroll bar instances also preserve this field through decoded-binary UAM round trips and project writing.

`gearColor` states and defaults are written as a single color when no outline color is configured. An explicitly empty second field is also normalized to a single color. Configured outline colors and `-` states without an override retain their meaning.

`gearAni` writing omits trailing empty animation and skin names, retaining the frame, play state and non-trailing empty fields. Missing `gearSize` scaleX/scaleY values both mean 1; writing fills them when explicit scale fields are needed and omits identity scales otherwise. These rules apply to states and defaults on both the original project and UAM round-trip paths. Unset `-` states and absent default overrides remain unchanged.

## Project resource-tree metadata

Project source data lives in `.fairy`, `settings/`, `assets/` and `assets_<branch>/`. Project saves preserve unrelated root entries, including `.git` and `Library`; these entries are outside project-tree symlink validation. Symlinks within project assets and settings remain unsupported for reading and saving.

Component and asset resource nodes in `package.xml` and `package_branch.xml` use `exported="true"` and `favorite="true"` to store export and favorite state. The corresponding attribute is omitted when disabled. SWF uses the formal `SwfResource` model for `<swf>` nodes, and the UAM `swf` resource preserves its source file, export state, and favorite state. UAM stores these values as `resource.exported` and `resource.favorite`; public transactions set the target Boolean idempotently through `setResourceExported` and `setResourceFavorite`.

Each package records its own resource branches in the formal ordered `branchNames` list; OpenFairyGUI persists that package-local ordering as the same-named JSON-array attribute on the `package.xml` root (an OpenFairyGUI persistence extension, not emitted by native FairyGUI Editor). Project reads use that order to establish mappings; binary publishing uses the same order to define that package's `branchItemIds` slots and must not derive them again from root project branch order. Document calls that do not explicitly set a package-local table derive it from actual branch resources in project branch order before publishing.

The public `addBranch`, `renameBranch`, and `removeBranch` transactions maintain the project branch registry sorted by name. Rename atomically updates resources, resource folders, and package-local branch tables while preserving each package's existing slot positions. Removal is allowed only for an empty branch with no variant-ID mapping. A branch name must be a safe, non-reserved single path segment. The branch currently active in the editor is local UI state and is not changed by these project transactions.

ProjectWriter preserves `assets_<branch>/` for every project branch and writes an empty `package_branch.xml` for each empty package-local branch slot. Empty branches and package-local branch subsets therefore survive a ProjectReader reload. After a rename or removal is saved successfully, only the removed controlled branch directories are cleaned up with non-recursive directory deletion.

Stale-file and directory cleanup uses the storage adapter's existing-path identities. Case aliases resolving to a current output are retained, while case-sensitive storage still distinguishes separate files. All image ordering hints are checked before the first file write: missing, cross-package, cross-branch and cyclic anchors reject writing.

Resource folders are formally represented by `package.folders` with `branch / path / favorite / atlas`. Folder paths use canonical leading and trailing `/`, and the root is implicit. Actual `assets[/_<branch>]/<package-name>/` directories are the source of truth for existence; `<folder>` nodes store only favorite or atlas metadata that needs persistence. `setResourceFolderFavorite` updates a known folder in the main branch or a resource branch, and one operation changes only the selected folder. To match editor behavior that favorites descendants, callers should explicitly submit favorite operations for descendant folders and resources in the same transaction. Public `addResourceFolder`, `renameResourceFolder`, `moveResourceFolder`, and `removeResourceFolder` transactions operate only on empty folders. The parent must exist, and root, path conflicts, or non-empty operations are rejected before commit. Browser storage adapters must provide non-recursive `rmdir`; removed empty directories are cleaned up only after a successful save.

`setResourceFolderAtlas` updates the source Atlas slot of an existing folder selected by canonical `branch + path`. An empty string clears the override; a non-empty value must be `"alone"`, `"alone_npot"`, `"alone_mof"`, or a decimal string without leading zeroes in the `0..maxAtlasIndex` range, and Atlas names are not reference values. `addResourceFolder.atlas` uses the same validation, and the limit defaults to `10` when package publish settings are absent. To expand the range in the same transaction, submit `updatePackageSettings` before the folder Atlas operation. Assigning the current value is rejected as `resource_folder_atlas_unchanged`.

`packageDescription@hasFavorites` in the main `package.xml` is derived from favorite resources and resource folders in the package and is not independently editable. Favorite state affects editor project data only and does not enter the runtime binary publish protocol.

## Project image-resource properties

Image-resource attributes in `package.xml` and `package_branch.xml` are represented by the complete UAM `resource.image` snapshot, including texture-set mode, quality option and custom quality, smoothing, edge duplication, trim suppression (`disableTrim`), scale mode, nine-slice grid, and tile-grid bitmask. The public `setImageResourceProps` transaction replaces only that formal property snapshot and does not change image source bytes. A non-image selector, incomplete snapshot, invalid scale mode, nine-slice grid, or bitmask is rejected before write-back.

Updating image source bytes through `replaceResourceBytes` currently supports PNG and common 8-bit Huffman JPEG only; for PNG ↔ JPEG format migration, supply the optional `fileName` field to atomically update the primary filename, validate bytes against the target extension, and track the replaced path for cleanup on save. Preflight checks PNG chunk CRCs, zlib/scanline boundaries, and container order. For JPEG it checks quantization/Huffman tables, frame/scan order, and encoding constraints and also completes pixel decoding. Both paths compare the actual format with the filename extension at operation time and in the final state. Malformed or mismatched data returns `invalid_resource_bytes`; unsupported formats such as SVG, WebP, GIF, PSD, and TGA return `unsupported_resource_mutation`. The browser backend performs the same strict validation through `applyUamTransactionAsync` in the packaged Web Worker. Calling the synchronous entry in a browser is rejected immediately rather than scanning or decoding on the main thread. Consumer bundlers must package the public `@openfairygui/core/image-validation-worker` entry as a self-contained ESM `image-validation-worker.js` beside the main bundle; rebundling only the main entry or merely copying the worker file omits its decoder chunks. An unresponsive worker is terminated after ten seconds. Browser source input is limited to 8 MiB and decoded raster size to 8,388,608 pixels. Node/CLI synchronous validation limits source and decoded PNG bytes to 128 MiB; strict JPEG decoding is additionally limited to 8,388,608 pixels and 64 MiB.

A valid replacement derives new raster width and height from the bytes and projects them atomically into UAM and Document in the same in-memory transaction. A later Node Backend save writes the complete project in a sibling staging directory and switches directories only after every write succeeds. Browser storage provides equivalent filesystem atomicity only when its adapter supplies `runProjectWriteTransaction`. When `hydrateResourceBytes` is requested, `ProjectReader` replaces stale XML dimensions from a parseable PNG IHDR or JPEG SOF header with valid fields. It does not scan the complete container or repeat pixel decoding during batch hydration; SVG continues to use project-declared dimensions.

## Project MovieClip properties and JTA transactions

MovieClip resources in `package.xml` and `package_branch.xml` use `atlas` for texture-set mode (preserved via the optional UAM `textureSetMode` field) and `smoothing` for smoothing. Missing `smoothing` reads as `true`; write-back emits `smoothing="false"` only for the non-default value. A MovieClip uses the formal `UamMovieClipResource.movieClip` snapshot for `interval`, `repeatDelay`, `swing`, `smoothing`, optional `textureSetMode`, and each frame's rectangle, additional delay, and sprite ID. The legacy `metadata` property bag is not read.

When `ProjectReader` hydrates JTA v100-v102, it derives dimensions, playback timing, and the frame list from source bytes. `fps === 0` normalizes to 24, negative values are invalid, and millisecond fields use integer truncation. If the derived model cannot be parsed, raw source bytes and XML attributes are still retained. `smoothing`, which JTA does not carry, continues to use XML/UAM as its source of truth.

`addResource`, `addPackage` containing a MovieClip, and `replaceResourceBytes` complete bounded JTA parsing before atomically replacing the bytes and rebuilding the model in the same transaction. Parse failure returns `invalid_movie_clip_jta`; the UAM project, backend revision/dirty state, and storage remain unchanged. MovieClips do not enter the image raster worker, so browser and Node use the same Core parser and derivation rules. Save/reload and inverse/save/reload rebuild the same model from persisted JTA source data.

The public `setMovieClipResourceProps` transaction updates only the XML-owned `textureSetMode` and `smoothing` properties (requiring at least one field) without altering `.jta` source bytes or JTA-derived timing and frame data. `textureSetMode` uses the same canonical validation as `setResourceFolderAtlas`: an empty string clears the override back to default/folder inheritance (omitted from normalized UAM), and non-empty values must be `"alone"`, `"alone_npot"`, `"alone_mof"`, or a canonical decimal slot index in `0..maxAtlasIndex` without leading zeros (`"default"` and out-of-range indices are rejected; widening the limit in the same batch requires submitting `updatePackageSettings` first).

## Project font-resource properties

`<font>` entries in `package.xml` and `package_branch.xml` do not carry an `atlas` attribute: bitmap fonts (`.fnt`) bind a same-package `ImageResource` via `texture` (atlas placement is controlled by that image's or individual glyph images' `textureSetMode` / folder atlas), while external engine fonts (`.ttf` / `.ttc` / `.otf`) carry `renderMode` (`""` / `"smooth"` / `"smooth_hinted"` / `"raster_hinted"` / `"sdfaa"`) and `samplePointSize` (non-negative integer; `0` omitted on write-back) and do not enter FairyGUI texture atlases.

The public `setFontResourceProps` transaction updates only those XML-owned fields (requiring at least one field): bitmap fonts may update only `textureId` (an empty string clears the binding; non-empty values must resolve to an existing same-package `image` resource in projected state, and updating `textureId` does not rewrite `.fnt` source bytes), while external engine fonts may update only `renderMode` and `samplePointSize`. UAM stores all ten font properties in the strongly typed `UamFontResource.font` object (`textureId`, `renderMode`, `samplePointSize`, plus `ttf`, `tint`, `autoScale`, `hasChannel`, `fontSize`, `xAdvance`, and `lineHeight` auto-derived from text or BMF v3 binary `.fnt` source bytes during `ProjectReader` hydration and snapshot normalization) without a legacy `metadata` bag. For `spine` / `dragonBones` skeleton resources, UAM stores formal properties on the strongly typed `UamSkeletonResource.skeleton` (`anchorX`, `anchorY`, `requireIds`, `atlasNames`) and `dimensions`, and `setSkeletonResourceProps` supports partial updates with same-package `requireIds` validation. `queryEntity` and `queryEntities` project typed `font` and `skeleton` objects directly without exposing arbitrary `metadata`.

## Resource reference retargeting (duplicate merge)

Core provides a single shared reference walker/planner (`collectInboundResourceReferences` / `planResourceReferenceRetarget`) and the formal `retargetResourceReferences` transaction (`{ kind: 'retargetResourceReferences', from, to, paths?, expectedReferenceCount? }`) to atomically rewrite project-wide inbound references pointing at a resource. Coverage spans project `settings.common` (`font`, `fontScheme`, `buttonClickSound`, `tipsRes`, `scrollBars`), package `publish.excludedResourceIds`, font `font.textureId`, skeleton `skeleton.requireIds`, component properties (including comma-form `hitTest="<imageId>,<x>,<y>"`, while leaving single-segment display-child ID `hitTest` untouched), displayList `resource`/`src`/`url`/`font`/list items & property overrides/component instance properties/direct `icon`/`selectedIcon`/`icons`/`sound` fields, embedded UBB text fields (`text`, `tooltips`, `title`/`selectedTitle`, `instanceProperties.title`/`selectedTitle` and ComboBox item `title`, `listItems[].title`/`selectedTitle`, `propertyOverrides[].value`, `gearText`, `gearIcon`), gears, and transitions; switching between same-package and cross-package targets keeps `displayNode.resource.packageId` and `fileName` normalized.

`retargetResourceReferences` projects sequentially inside a transaction batch (including preceding reference-mutating updates such as `setComponentProps`, `setFontResourceProps`, `updateProjectSettings`, and `updatePackageSettings`), enabling atomic `[retargetResourceReferences, removeResource]` / `[retargetResourceReferences, removeComponent]` duplicate merges as well as exact positional Undo via `[addResource, retargetResourceReferences(paths)]` / `[addComponent, retargetResourceReferences(paths)]` without corrupting pre-existing references on the kept target resource. Note that if `publish.excludedResourceIds` already contained both `from` and `to` (e.g., `[dup, keep]`), retargeting deduplicates the array in place to `[keep]`; hosts performing Undo in that case should restore `publish.excludedResourceIds` via `updatePackageSettings` rather than reversing that positional `excludedResourceIds[i]` path alone.

Safety boundaries:

- `from` and `to` must exist, be distinct, share the same resource `kind`, and belong to the same `branch`; when `expectedReferenceCount` is supplied, it must match the exact number of matched (or `paths`-selected) references.
- Same-package-only reference slots (`font.textureId`, comma-mode `hitTest`, `skeleton.requireIds`, `publish.excludedResourceIds`) reject cross-package retargeting with `invalid_resource_reference`.
- Bitmap-font `.fnt` glyph `img=<id>` references are reported with `retargetable: false` and fail closed with `unsupported_resource_mutation` rather than rewriting `.fnt` bytes; full-retargeting an `image` when a same-package `.fnt` font lacks hydrated `sourceBytes` fails closed with `unavailable_resource_source_bytes` and reports the font under `uninspectedBitmapFonts`.

## Custom component extension registry

Core provides a data-only, browser-safe custom component extension registry via `createComponentExtensionRegistry([{ id, displayName, baseExtensionType }])` (no mutable `Document` handles or plugin callbacks inside Core). Each registration declares a unique identifier `id`, human-readable `displayName`, and resolved built-in `baseExtensionType` (`""` for plain `GComponent`, or `Button` / `Label` / `ComboBox` / `ProgressBar` / `Slider` / `ScrollBar`).

Protocol behavior matches FairyGUI Editor's `customExtention` handling: component XML retains both built-in `extention` (omitted when the base is `""`) and `customExtention="<id>"`; binary publish encodes only the built-in `extention` type code and strips `customExtention`; code generation (`publish` / `buildCodegenClasses`) emits `customExtensionId` as the component superclass while continuing to filter default member names by the built-in base type.

Optional `componentExtensions` is accepted across Core transactions (`validateTransactionSupport`, `applyUamTransaction`, `applyUamTransactionAsync`, including mixed behavior batches), Functions (`validateProject`, `applyUamTransactionApp*`, `publish`, `publishBrowser`), and Backend (`BackendRuntimeOptions.componentExtensions`, advertised read-only under `capabilities.authoring.componentExtensions`). Invalid registrations, unregistered `customExtensionId` values, or base-type/instance-property mismatches fail closed with `invalid_component_extension_registry`, `unknown_component_extension`, or `component_extension_base_mismatch` without mutating state or emitting publish outputs (both `publish` and `publishBrowser` validate component roots and component instances across selected packages and their transitive dependency packages). Omitting `componentExtensions` preserves existing built-in behavior unchanged.

## Current publish output-path resolution

An explicitly supplied output directory takes priority over settings. Without one, the current selection order is:

1. For active-branch publishing (`branchProcessing = 1` with a non-empty `branch`), package-level `branchPath`, then global `branchPath`, falling back to package-level `path` and global `path`.
2. For main or all-branch publishing, package-level `path`, then global `path`.

The selected relative path resolves against the project root. If none is configured, publishing does not implicitly choose an output directory.

Project and package `path` / `branchPath` first replace `{publish_file_name}` (without extension) and `{branch_name}` (active branch name, or empty string on main), then replace `{name}` in `CustomProperties.json` property order before resolving relative paths. For non-main active-branch publishes, `/<branch>` is appended to the resolved output directory whenever the selected template does not already contain `{branch_name}` (matching FairyGUI Editor `PublishHandler`). Unknown variables remain literal; explicit `output` is used directly as the caller's path. Project and package `codePath` also expand custom variables.

Browser publishing (`publishBrowser`) currently supports the `layabox`, `cocoscreator`, `unity`, `threejs`, and `egret` targets (`projectType` is optional; when omitted it uses the loaded Document root's `projectType`, unsupported targets are rejected with `unsupported_publish_setting` before Canvas checks or file writes, and explicit target overrides never mutate the in-memory `Document`). Browser publishing runs cleanly inside Dedicated Web Workers (relying only on `OffscreenCanvas` and `createImageBitmap` without accessing `window`/`document`; when a Worker rejects SVG decoding without DOM `Image`, it returns a structured `decode_capability_unavailable` diagnostic), keeps intermediate rasters in memory during atlas composition to eliminate redundant PNG round-trips, and accepts optional bounded `concurrency` (`1..8`), monotonic `onProgress`, and `signal` (`AbortSignal` stops further work and returns `{ success: false }` with a `publish_aborted` diagnostic without rolling back files already written for earlier completed packages). Browser publishing never uses project or package desktop output paths beneath an explicit `output`. Explicit `branch`, `packages`, `compressed`, and `atlas` parameters also remain authoritative. Without an explicit override, persisted compression, atlas, and safe file-extension settings drive output according to the target profile (`unity` always uses `bytes` / `_fui.bytes`, and `unity`, `cocoscreator`, and `threejs` reject compressed descriptor data). Code generation in browser publishing is controlled via `codeGeneration`: by default (omitted or `'reject'`), if global settings allow it and any selected package enables `genCode`, publishing rejects with `unsupported_publish_setting` (including `setting` and `path`) before Canvas checks or file writes; passing `'skip'`, `false`, or `{ enabled: false }` skips code generation without mutating persisted settings; passing `{ enabled: true, output, outputFileSystem?, overrides? }` runs built-in browser-safe emitters inside the contained relative directory `output` (without loading Node plugins, ignoring persisted host-disk `Publish.json` / `package.xml` `codePath` and project directory prefixes, rejecting escaping/absolute/templated paths and invalid identifier overrides, and returning the result in `result.codeGeneration`). On failure, `files` contains only files whose `writeFileRaw` completed. Therefore, `success=false` with a non-empty list means built-in output was written partially; hosts requiring atomic publication must provide a transactional or staging output filesystem.

## Current publish completeness requirements

Bitmap fonts load their branch's `.fnt` before resource selection. Texture and glyph images form the publication dependency closure, including images not explicitly exported; merged branches remap glyph references to published IDs. Fonts in `assets_<branch>` do not read the main branch's same-named `.fnt`. TTF/TTC/OTF resources are engine fonts: text stores the font resource name, without an empty bitmap Font item or a package dependency caused by that font URL.

Republishing the same Document replaces old Atlas/Sprite nodes after successful generation and retains the previous complete atlas model on generation failure. The publication set is recomputed from export flags and dependencies; previously generated sprites do not become new publication inputs.

These are OpenFairyGUI's current execution boundaries, not new editor setting fields:

| Condition | Current behavior |
|---|---|
| A publish output directory resolved | An output filesystem is required; its absence is not reported as a successful publish |
| Images or animation frames need packing | A raster encoder, source-resource path, and atlas output directory are required |
| Atlas packing, image reads, or composition fail | Publishing aborts instead of returning a successful result with transparent holes or missing pages |
| The publish set contains a MovieClip | Reads mixed PNG/JPEG textures through the JTA length table. Duplicate texture indices reuse the first referenced frame's sprite, and `-1` means an empty frame. All selected packages finish JTA parsing, strict PNG/JPEG validation, complete decoding of referenced textures, and normalized caching before any built-in OpenFairyGUI output directory or file is created. Out-of-range indices, referenced empty textures, unsupported formats, truncated data, or decode failure abort the entire publish. |
| Copying a `SoundResource`, `MiscResource`, `SwfResource`, `SpineResource`, `DragonBonesResource`, or one of their dependencies fails | Publishing aborts instead of downgrading a missing runtime resource to a warning |

When no output directory is requested, low-level `publish()` may calculate layout only. That is not a file publish and writes no binary or resource files. Standard Node workflows should use `publishNode()`.

When the standard Node adapter receives an explicit `output`, it copies that directory to a sibling staging directory and commits it with a directory switch only after the complete publish succeeds. The original output remains unchanged if built-in runtime output or `onPublishEnd` fails. Multiple output directories resolved from project/package settings, custom low-level filesystems, code generation outside the output directory, and plugin side effects through `basePath` or other paths remain outside this directory-level guarantee and require host- or plugin-owned staging and rollback.

## Current code-generation scope

OpenFairyGUI has integrated code generation into the existing `publish` workflow, but the supported range is a deliberately closed initial contract rather than the editor's complete template matrix.

| Condition | Current behavior |
|---|---|
| Global `codeGeneration.allowGenCode=false` | No code is generated |
| Package `publish@genCode=false` or omitted | No code is generated for that package |
| Package `publish@codePath` is set | Uses the package code-output path |
| Package `publish@codePath` is empty | Falls back to global `codeGeneration.codePath` |
| Unity project with an empty `codeType` | Generates Unity-style `.cs` code |
| Laya / Cocos Creator / ThreeJS / Egret project | Generates shared `fgui` TypeScript code |
| Cocos2dx project with an empty `codeType` | Generates Cocos2d-x C++ `.h` / `.cpp` code (`fairygui::`, `CREATE_FUNC`, C++11 nested namespaces) |
| Unreal project with an empty `codeType` | Generates Unreal C++ `.h` / `.cpp` code (`UCLASS`, `GENERATED_BODY`, `U`/`F` prefixes, final `.generated.h` include) |
| Other project types | Currently unimplemented; generation is skipped |

The current formal code-generation contract is:

Chinese characters in package, component, and member names become character-by-character pinyin; ASCII names retain the existing case rules, and polyphonic characters use the dictionary's default reading. Components receive names in ID order. Class names that collide within a package, including case-only collisions or the Binder name, receive `_2`, `_3`, and further suffixes. Member collisions also receive unique suffixes. Referenced types, filenames, and the Binder share the same final class names.

| Lane | Output item | Current behavior |
|---|---|---|
| Unity + empty `codeType` | Output directory | `codePath/<normalized-package-name>/` |
| Unity + empty `codeType` | Component classes | One `.cs` class per exported component |
| Unity + empty `codeType` | Binder | One `<PackageName>Binder.cs` per package |
| Unity + empty `codeType` | Cleanup | Removes only old `.cs` files carrying the FairyGUI generated marker from the current package output directory |
| Shared `fgui` TypeScript (Layabox / Cocos Creator / ThreeJS / Egret) | Output directory | `codePath/<normalized-package-name>/` |
| Shared `fgui` TypeScript (Layabox / Cocos Creator / ThreeJS / Egret) | Component classes | One `.ts` class per exported component |
| Shared `fgui` TypeScript (Layabox / Cocos Creator / ThreeJS / Egret) | Binder | One `<PackageName>Binder.ts` per package |
| Shared `fgui` TypeScript (Layabox / Cocos Creator / ThreeJS / Egret) | Runtime contract | Uses `fgui` and `UIObjectFactory.setExtension(...)` |
| Shared `fgui` TypeScript (Layabox / Cocos Creator / ThreeJS / Egret) | Cleanup | Removes only old `.ts` files carrying the FairyGUI generated marker from the current package output directory |
| Cocos2dx C++ (empty `codeType`) | Output files | `<ClassName>.h` / `<ClassName>.cpp` per exported component and `<PackageName>Binder.h` / `<PackageName>Binder.cpp` per package |
| Cocos2dx C++ (empty `codeType`) | Runtime contract | Uses `fairygui::`, `CREATE_FUNC`, `GController`, `UIObjectFactory::setPackageItemExtension(...)`, and C++11 nested namespaces split on `::` |
| Cocos2dx C++ (empty `codeType`) | Cleanup | Removes only old `.h` / `.cpp` files carrying the FairyGUI generated marker from the current package output directory |
| Unreal C++ (empty `codeType`) | Output files | `<ClassName>.h` / `<ClassName>.cpp` (`U<ClassName>`) per exported component and `<PackageName>Binder.h` / `<PackageName>Binder.cpp` (`F<PackageName>Binder`) per package |
| Unreal C++ (empty `codeType`) | Runtime contract | Follows UHT rules (no C++ `namespace`, final `.generated.h` include, `UPROPERTY(Transient)`, `UG*` / `UGController` / `UTransition`, `FUIObjectFactory::SetExtension(...)`) |
| Unreal C++ (empty `codeType`) | Cleanup | Removes only old `.h` / `.cpp` files carrying the FairyGUI generated marker from the current package output directory |

Notes:

- This is the behavior currently implemented by OpenFairyGUI, not support for every project type and `codeType` template available in FairyGUI Editor.
- The `fgui` TypeScript generation path no longer branches on `codeType`; Layabox, Cocos Creator, ThreeJS, and Egret share the TypeScript emitter backend: Cocos Creator imports `fairygui-cc`, ThreeJS imports `fairygui-three`, Layabox emits ES modules against host-provided global `fgui`, and Egret emits import-free `namespace <packageNamespace>` declarations against ambient `fgui`.
- The `publish` workflow supports extending code generation via `CodegenEmitter`: OpenFairyGUI publish plugins can either take over with a full `genCode` hook or export lightweight `codegenEmitters` to reuse built-in package planning, identifier normalization, safe filename validation, and stale-file cleanup. See [Publish Plugins](./publish-plugins.md) for plugin directories, lifecycle, failure fallback, and the distinction from FairyGUI Editor plugins.
- `publishCodeGeneration` accepts non-destructive `overrides` (and `publish`, `publishNode`, and `publishBackendSession` accept `codeGeneration: boolean | PublishCodeGenerationOverrides` to override `codePath`, `codeType`, prefixes, `packageName`, `forceAllPackages`, and related settings without mutating the source `Document` or `Publish.json`), returning `{ emitterId?, packages, files, deletedFiles }`; `publishNode` and `publishBackendSession` also return `codeFiles`, `deletedCodeFiles`, and `codeEmitterId` when code generation runs, and enforce path containment plus symlink checks via `codeGenerationFs` whenever an explicit `codePath` is supplied; `publishBrowser` reuses the same built-in emitters via `codeGeneration: { enabled: true, output, outputFileSystem?, overrides? }` while enforcing strict containment within the relative `output` directory (returning results in `result.codeGeneration`).

## Actual package atlas properties

`AtlasSettings` is the real property object for one atlas entry:

| Property | Meaning |
|---|---|
| `name` | Atlas name |
| `compression` | Whether compression is enabled |
| `extractAlpha` | Whether alpha is extracted |
| `packSettings` | Packing-parameter object |

`packSettings` is represented by `PackSettings`, which the editor uses for finer packing control.

## Defaults

These defaults come from the actual behavior of editor `GlobalPublishSettings.read()`:

| Property | Default / rule |
|---|---|
| `path` | Empty string |
| `branchPath` | Empty string |
| `packageCount` | `2` |
| `compressDesc` | `true` |
| `binaryFormat` | `true` |
| `includeHighResolution` | `0` |
| `branchProcessing` | `0` |
| `classNamePrefix` | `UI_` |
| `memberNamePrefix` | `m_` |
| `ignoreNoname` | `false` |
| `codeType` | Empty string |
| `allowGenCode` | `true` |
| `atlasSetting.maxSize` | `2048` |
| `atlasSetting.paging` | `true` |
| `atlasSetting.sizeOption` | `pot` |
| `atlasSetting.forceSquare` | `false` |
| `atlasSetting.allowRotation` | `false` |
| `atlasSetting.trimImage` | Defaults to `true` for project version `>= 500`; otherwise uses the legacy default logic |
| `jpegQuality` | `80` |

Note: the table above documents FairyGUI Editor's UI initialization defaults. In OpenFairyGUI programmatic calls where a field is omitted from `Publish.json` and no override is passed, `resolvePublishOptions` and `resolveCodeGenerationSettings` use conservative fallbacks (`compressDesc: false`, `powerOfTwo: false`, `trimImage: false`, `ignoreNoname: false`), while honoring every explicit setting present in `Publish.json`.

## Current `fileExtension` rules

The current OpenFairyGUI implementation of `fileExtension` does not reproduce the editor's full project-type matrix. Its formal behavior is:

| Scenario | Result |
|---|---|
| Unity project | Always `bytes`, with `_fui` filename suffix keyed on `ProjectType.Unity` (`<publishName>_fui.<ext>`) |
| Cocos Creator project with explicit `fileExtension` in `Publish.json` | Uses the configured value (`<publishName>.<ext>`) |
| Cocos Creator project without explicit `fileExtension` | Defaults to `bin` |
| Other non-Unity project with explicit `fileExtension` | Uses the configured value (no `_fui` suffix) |
| Other non-Unity project without explicit `fileExtension` | Falls back to `fui` |
| `Flash`, `Starling`, and `Haxe` projects | Project XML / UAM I/O only; modern V7 binary publishing is unsupported and fails closed in `resolvePublishOptions` / `publish` |

### Explicit CLI target overrides

`ofgui publish --project-type layabox` publishes for the Layabox target instead of only changing the project-type field. After reading the project settings, the command applies these target rules:

- the descriptor extension is `fui`
- atlas rotation is disabled so the output remains consumable by the current FairyGUI-Layabox runtime

Layabox-supported settings such as `includeHighResolution`, compression, atlas size, paging, and trimming continue to default to project configuration. To override the high-resolution bitmask at publish time without modifying `Publish.json`, pass `--include-high-resolution <0..7>` or `--no-high-resolution` (equivalent to `0`; mutually exclusive) on the CLI, or pass `includeHighResolution` (`0..7`) to `resolvePublishOptions()`, `publish()`, `publishNode()`, or `publishBrowser()`. Without `--project-type`, the project-setting rules in the table above remain unchanged.

The Unity, Cocos Creator, ThreeJS, Cocos2dx, and Unreal runtimes do not inflate binary descriptors, so those targets always emit uncompressed data. An explicit API or CLI request for `compressed=true` / `--compressed` fails publishing, and persisted `compressDesc` cannot override this target constraint. Layabox and Egret continue to use the project's compression setting.

The non-Unity binary publish contracts formally covered and verified against pinned paired sample fixtures in the repository include:

- Layabox: sample projects use `binaryFormat=true` and `fileExtension="fui"`, producing `<package-name>.fui` with atlas rotation forced off.
- Cocos Creator: sample projects use `binaryFormat=true`, uncompressed descriptors (`compressDesc=false`), default `fileExtension="bin"`, and clockwise atlas rotation (`rotationDir = 1`), producing `<package-name>.bin`.
- ThreeJS: sample projects use `binaryFormat=true`, uncompressed descriptors (`compressDesc=false`), and default `fileExtension="fui"`, producing `<package-name>.fui` with atlas rotation forced off (avoiding an upstream UV-rotation loop defect in pinned `FairyGUI-threejs` `NGraphics`).
- Egret: sample projects use `binaryFormat=true`, optional compression (`Zlib.RawInflate`), default `fileExtension="fui"`, and clockwise atlas rotation (`rotationDir = 1`), producing `<package-name>.fui`.
- Cocos2dx: sample projects use `binaryFormat=true`, uncompressed descriptors (no runtime inflate), default `fileExtension="fui"`, clockwise atlas rotation (`rotationDir = 1`), and `!a` alpha-channel extraction, producing `<package-name>.fui`.
- Unreal: sample projects use `binaryFormat=true`, uncompressed descriptors (no runtime inflate), default `fileExtension="fui"`, and counter-clockwise atlas rotation (`rotationDir = 0`), producing `<package-name>.fui`.

Default extensions for other project types documented by the editor must not be treated as implemented OpenFairyGUI behavior. If a project-type rule is not implemented in the repository, it should be absent from the current implementation documentation or explicitly marked unimplemented.

## Editor reference matrix for `fileExtension`

This table preserves FairyGUI Editor's project-type rules as an index for future alignment. **It does not mean OpenFairyGUI currently implements publishing for every listed project type.**

| Project type | Result |
|---|---|
| Unity | Always `bytes` |
| Cocos2dx / Vision | `fui` when `binaryFormat=true`, otherwise `bytes` |
| Cry / Monogame / Corona | Always `fui` |
| CocosCreator | Defaults to `bin` when unset |
| H5 project | Defaults to `fui` when unset |
| Other projects | Defaults to `zip` when unset |

## High-resolution and branch-related properties

| Property | Meaning |
|---|---|
| `includeHighResolution` | Bitmask selecting `2x` / `3x` / `4x` resources |
| `branchProcessing` | Branch-processing mode |
| `branchPath` | Branch output path |
| `seperatedAtlasForBranch` | Whether branch atlases are output separately |

`includeHighResolution` is the bitmask for `2x`, `3x`, and `4x` resource switches: `@2x=1`, `@3x=2`, and `@4x=4` (valid integer range `0..7`). The editor's `include2x`, `include3x`, and `include4x` are boolean accessors for those three bits. Callers can override this bitmask at publish time without editing `Publish.json` via `includeHighResolution` on `resolvePublishOptions()`, `publish()`, `publishNode()`, or `publishBrowser()`, or via CLI `--include-high-resolution <0..7>` / `--no-high-resolution`.

Publishing only discovers and links existing `@2x` / `@3x` / `@4x` resources with the same path, branch, and type, such as `icon@2x.png` corresponding to `icon.png`. They are emitted as independent `image` or `movieclip` package items and referenced by the base item's high-resolution list. Publishing does not scale or enlarge the source bitmap to generate high-resolution resources.

The visible meanings of `branchProcessing` are:

| Value | Editor behavior |
|---|---|
| `0` | **Main includes every branch**. Output retains the main branch and all branch content and uses `path`. |
| `1` | **Merge active branch into main**. Output retains only the merged main and currently active branch. Main output uses `path`; non-main output uses `branchPath/<branch>` (appending `/<branch>` automatically when the path template does not contain `{branch_name}`). |

The visible meanings of `seperatedAtlasForBranch` are:

| Condition | Editor behavior |
|---|---|
| `branchProcessing=0` and `seperatedAtlasForBranch=false` | Main and branch resources may share the same atlas pages |
| `branchProcessing=0` and `seperatedAtlasForBranch=true` | Main and branch atlases are output separately; branch atlas names receive an `_branchName` suffix, such as `atlas0_dev.png` |
| `branchProcessing=1` | Branches are already merged in the output, so `seperatedAtlasForBranch` has no separate effect |

## Editor write-back behavior

When the editor writes `Publish.json`, current rules include:

| Item | Write-back rule |
|---|---|
| `branchPath` | Written only when non-empty |
| `fileExtension` | Written only when the project supports a custom extension |
| `includeHighResolution` | Written only when greater than `0` |
| `branchProcessing` | Written only when greater than `0` |
| `atlasSetting.maxSize` | Written when not `2048` |
| `atlasSetting.paging` | Written when `true` |
| `atlasSetting.forceSquare` | Written when `true` |
| `atlasSetting.allowRotation` | Written when `true` |
| `atlasSetting.trimImage` | Written when `true` |
| `compressPNG` / `jpegQuality` | Written only for projects that do not support atlases |

## Project write-back boundary

Component XML round-trips preserve supported attribute values and ordered child nodes without promising the source text's attribute arrangement. Attribute order carries no semantics; Gear, relation, extension overrides and list items still follow their respective child-order rules.

Restored images may omit `width` and `height` in `package.xml` so dimensions inferred from published resources are not presented as original declarations. Image reconstruction retains usable dimensions. This omission does not change write-back of declared dimensions in ordinary projects.

Generated font textures and glyph images follow their font within the same package and branch, with textures before glyphs and resource-ID ordering within each group. This does not change resource IDs, references or image contents.

Publish settings do not change the authoring-property semantics of `component.xml`. Project I/O independently preserves component root properties, root-component `customProperty` definitions, and `Button`, `Label`, `ComboBox`, `ProgressBar`, `Slider`, and `ScrollBar` instance-extension overrides on component references. See [Project XML Attribute Protocol](./project-xml-attribute-reference.md) for the corresponding XML contract.

The root `designImage`, `designImageForTest`, `pageController`, `showSound`, and `hideSound` fields are formal authoring properties; `designImageAlpha` defaults to `50`. The design reference must target an image resource, show/hide sounds must target sound resources, and `pageController` must name a controller in the same component. Label, ComboBox, and ProgressBar instance sounds use `sound` plus percentage `volume`; ComboBox also stores title color and popup direction through `titleColor` and `direction` (`auto` / `up` / `down`).

Layout, render order, scroll area, static items, and tree-behavior attributes for list and tree nodes are also read and written independently according to that XML contract. `renderOrder="arch"` uses `apex` for the apex child, while tree nodes preserve behavior through `treeView`, `indent`, and `clickToExpand`.

## Documentation boundary

| Item | Constraint |
|---|---|
| Focus | Real editor properties, defaults, and serialization rules only |
| Excluded content | No internal project types, field mappings, or implementation details |
| Boundary | This page describes the editor settings protocol itself, not how a particular project consumes those properties |

Project I/O preserves resource order in package descriptors. Component instance `<Button>` controller, page, checked, sound and volume, and `<Label>` prompt survive read/write. An omitted titleColor leaves the target unchanged; explicit black remains an override.

Label instances can write the verified prompt attribute, including an explicit empty string. Binary input settings with restrict, non-default maxLength/keyboardType/password, or a null prompt have no verified project XML representation; project writing rejects them with project_io_error before modifying files rather than discarding them.
