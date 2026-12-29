# 更新日志

[English](./CHANGELOG.md)

## 未发布

## v0.17.x

### v0.17.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.17.0)）

浏览器工作区 I/O 与发布性能全面升级、基于基线差分的增量会话保存与写入/删除路径回报，以及 UAM `GearText`/`GearIcon` 缺省默认值校验（`BACKEND_CONTRACT_VERSION = 6.0.0`、Capability Schema `23`、52 个 UAM 操作、111 条诊断码）：集中落地 [#230](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/230)–[#236](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/236)，涵盖零二进制探测的 `ProjectReader` 元数据读取（`hydrateImageSizes: false`）、按包粒度二进制水合（`hydratePackages`）与 `ProjectReader` / `ProjectWriter` 有界并发 I/O、`saveSession()` 增量脏文件落盘及 `writtenPaths` / `deletedPaths` 返回契约、`publishBrowser()` 零中间 PNG 往返内存 `OffscreenCanvas` 图集快路径、有界并发、单调 `onProgress`、`AbortSignal`（`publish_aborted`）与 Dedicated Web Worker 执行支持，以及高置信度 `craft_gear_text_icon_missing_default` 工艺诊断告警。

新功能：

- core、backend（[#230](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/230)）：新增高置信度非阻塞 UAM 工艺诊断规则 `gear-text-icon-missing-default`（诊断码 `craft_gear_text_icon_missing_default`，正式诊断目录由 110 扩充至 111 条），在 Block-6 节点（含尊重 `!autoClearText` 的 `text`/`richText`/`textInput`、含 `items[0]` 回退的 `button`/`label`/`comboBox` 及含 `!autoClearItems` + `items[0].title` 回退的 `Button`/`Label`/`ComboBox` `component` 实例）绑定 `GearText` / `GearIcon` 且缺少 `defaultValue` 并存在未覆盖控制器页面时发出警告，同时保持 `BinaryWriter` 与官方 FairyGUI 编辑器二进制发布器一致（`hasDefault = false`）。
- core（[#231](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/231)）：新增 `ProjectReadOptions.hydrateImageSizes?: boolean`（默认 `true`），使仅读取 XML/元数据的 `ProjectReader.read()` 与 `readDetailed()` 实现零次 `fs.readFileRaw()` 调用，并在 `hydrateResourceBytes: true` 已从加载字节探测尺寸时跳过重复尺寸探测读图。
- core（[#234](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/234)）：新增按包粒度二进制水合过滤（`ProjectReadOptions.hydratePackages?: readonly string[]`，按包名或包 ID 匹配并包含分支包）以及可选有界并发 I/O（`concurrency?: number`，限幅 `1..16`，默认 `1`），覆盖 `ProjectReader`（并发预取、确定性保序提交及 `AbortSignal`/`shouldAbortOnError` 快速中止）与 `ProjectWriter`（串行预建唯一父目录后有界并发写入文件）。
- backend、core（[#232](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/232)）：通过 `ProjectWriter.writeIncremental()` / `ProjectIncrementalWritePlan` 与基于 `cleanBaselineProject` 的差分规划，为已同步存储基线的 `PersistenceService.saveSession()` 实现增量脏文件落盘，仅重写变更的 `.fairy`、设置文件、包/分支描述、组件 XML 与二进制资源，并保留完整活路径校验与过期文件/目录/分支清理（`force: true`、未同步会话与 `materializeSession()` 仍执行全量写入）。
- backend（[#236](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/236)）：在 `BackendRuntime.saveSession()` 成功结果中暴露 `SaveSessionSnapshot`（`writtenPaths: string[]`、`deletedPaths: string[]`），并在 `MaterializeSessionSnapshot` 新增可选 `deletedPaths?: string[]`，沿用与 `saveComponents()` / `materializeSession()` 一致的 adapter storage 路径格式；`writtenPaths` 仅记录文件写入（`writeFile`/`writeFileRaw`），`deletedPaths` 仅记录文件删除（`unlink`，排除 `rmdir` 目录），no-op 保存返回空数组。
- functions（[#233](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/233)、[#235](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/235)）：通过内部内存 `OffscreenCanvas` 光栅快路径消除 `publishBrowser()` 中间 PNG 编解码往返（单次解码探测/裁剪、直接 `drawImage` 90° CW / 270° CCW 旋转与 1px `duplicatePadding`、单趟 `extractAlpha`、零重编码 JTA 帧校验与 `pixelHitTest` 提取、`64 MiB` 句柄内存预算及画布显式释放），并新增有界并发（`concurrency`，`1..8`）、单调 `onProgress`（`prepare`/`decode`/`pack`/`encode`/`binary`/`codegen`）、返回 `{ success: false, files, diagnostics }` 且带 `publish_aborted`（明确不回滚已完成前置包文件）的 `AbortSignal` 取消支持、Dedicated Web Worker 执行及结构化 `decode_capability_unavailable` 诊断（`BrowserDecodeCapabilityError`）。

其他：

- 发布与契约：将六个发布包（`core`、`functions`、`backend`、`cli`、`mcp`、`preview-kit`）及 `examples/package.json` 统一升至 `0.17.0`，重新生成 Core/Backend 契约快照与随包离线文档（`BACKEND_CONTRACT_VERSION = 6.0.0`、Capability Schema `23`、52 个 UAM 操作、111 条诊断码），并同步更新双语二进制格式、工程校验、契约与发布设置文档。

## v0.16.x

### v0.16.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.16.0)）

多文档编辑器工作流、UAM 编辑与治理能力扩展、浏览器端代码生成、预览遮罩裁剪及 MCP/Core 宿主增强（`BACKEND_CONTRACT_VERSION = 6.0.0`、Capability Schema `23`、52 个 UAM 操作）：集中落地 [#220](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/220)–[#228](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/228) 与 [#219](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/219)，涵盖单组件回滚与单组件原子保存、6 个新增正式 UAM 操作（控制器/动效重命名、List↔Tree 转换、工程类型修改、XML 对齐分支覆写治理与跨包移动资源）、游标分页引用查询、`publishBrowser()` 受控内置代码生成、`@openfairygui/preview-kit` 祖先遮罩/滚动裁剪、MCP 受控 `afterCall` 钩子与零 monkey-patch 客户端元数据剥离工具、纯内存 `.fui`/音频/BMFont/全工程引用图 Core 辅助，以及 `openSession()` 基线漂移与整数截断一致性修复。

新功能：

- backend、core（[#220](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/220)）：面向多文档编辑器新增单组件回滚（`revertBackendSessionComponent`、`hostController.revertComponent`）与单组件原子保存（`saveBackendSessionComponents`、`hostController.saveComponents`），内置 `storageBaselineSynced` 守卫、暂存 XML 写入与回滚、`unsaved_dependency` 及跨组件完整性差分校验、`allowRemoveAdded` 保护，并在主组件或分支组件回滚后自动重同步 `syncPackageBranchItemIds`。
- core、backend、mcp（[#221](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/221)）：新增 4 个正式 UAM 创作操作（`renameController`、`renameTransition`、`setListTreeView`、`setProjectType`），扩展非空目录的 `moveResourceFolder`、`renameResourceFolder` 与 `removeResourceFolder({ recursive: true })` 子树生命周期操作，并解除旧版 `unsupported_cross_package_image_ref` 限制以支持跨包图片引用。
- core、backend、mcp（[#222](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/222)）：新增与 XML 派生规则对齐的分支覆写治理（`setResourceBranchOverride`、全链路自动 `syncPackageBranchItemIds`、大小写无关主文件扩展名一致性校验与 `noopPolicy` 语义）、跨包资产移动（`moveResourceToPackage`，自动重写引用并提升 `exported`）、不可变行索引文本 `.fnt` 字形 `img=` 重定向，以及 `queryResourceReferences` 的 revision 锁定游标分页（`BACKEND_CAPABILITY_SCHEMA_VERSION` 由 `22` 升至 `23`，`BACKEND_CONTRACT_VERSION` 保持 `6.0.0`）。
- functions（[#223](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/223)）：在浏览器安全 `publishBrowser()` 中支持受控内置代码生成（`codeGeneration` 选项及虚拟文件系统路径收口校验），随发布产物一并返回结构化 `PublishCodeGenerationResult`。
- preview-kit（[#219](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/219)、[#226](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/226)）：为边界计算与命中测试新增祖先遮罩与 `scrollRect` 裁剪支持（`clipToAncestors`），兼容组件 `obj.mask` 回退与 `reversedMask` 反向遮罩标记。
- core（[#227](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/227)）：导出纯内存 `.fui` 解码与包头探测（`BinaryReader.decode()`、`decodeBinaryPackage()`、`probeBinaryPackageHeader()`），在 UAM 校验与变更操作中拒绝以 `.xml` 结尾的组件逻辑名，为 `formatFnt()`、`parseFnt()` 与 `parseFntBinary()` 补齐 BMFont 图集头指标（`spacing`、`base`、`scaleW`、`scaleH`、`pagesCount`），新增单趟 `collectProjectResourceReferences()`（含不可重定向 `branchOverride` 边），并导出浏览器安全音频头探测 `probeAudioBytes()`（支持 WAV、OGG Vorbis/Opus 与含 ID3 或前导零填充的原始 MP3）。
- mcp（[#228](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/228)）：新增可选 `OpenFairyGuiMcpToolPolicy.afterCall` 钩子（兼容 `void` / `Promise<void>` 或向 `content[1+]` 追加的 `{ appendContent }`，提供上下文克隆保护、异常隔离与 `maxResponseBytes` 预算守卫，并将 `beforeCall` 与 `failureSchema` 放宽为可选），导出支持 `z.ZodObject` 与 `z.ZodRawShape` 且单趟执行 `beforeValidate` 的零 monkey-patch 客户端元数据剥离工具（`stripClientMetadataArgs`、`wrapToolInputSchemaWithClientMetadataStripping`、`registerToolWithClientMetadataStripping`）。

修复：

- core、backend（[#224](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/224)）：消除 `liftDocumentToUamProject()` 与 `normalizeUamProjectInternal()` 之间的结构键漂移（`resource.packageId`、`listItems[].controllers` 及 `sound`/`misc`/`swf` 可选字段），并在 `openSession()` 与 `revertSession()` 中于 `evaluateUamFidelity()` 之后统一规范化项目基线，根除文件会话上的 `getSessionDirtySummary()` 假阳性 diff 并恢复准确的 no-op 判定与 `dirty === false` 清零。
- core、functions（[#225](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/225)）：通过共享 `formatProjectInt32` / `truncateInt32` 逻辑统一 `BinaryWriter`、`ProjectWriter` 与发布编码器的整数截断语义，修复负小数坐标与整数字段在 XML 与二进制 `.fui` 输出之间的不一致问题。

其他：

- 发布、契约与路线图（[#219](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/219)）：将六个发布包（`core`、`functions`、`backend`、`cli`、`mcp`、`preview-kit`）及 `examples/package.json` 统一升至 `0.16.0`，重新生成 Core/Backend 契约快照与随包离线文档（`BACKEND_CONTRACT_VERSION = 6.0.0`、Capability Schema `23`、52 个 UAM 操作），并将 `ROADMAP.md` / `ROADMAP_EN.md` 重写为反映 `v0.16.0` 现状的范围与里程碑导向路线图。

## v0.15.x

### v0.15.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.15.0)）

运行时无关预览工具包与发布插件系统加固（`BACKEND_CONTRACT_VERSION = 6.0.0`、Capability Schema `22`）：新增第六个发布包 `@openfairygui/preview-kit`（零 DOM 边界/命中测试、画布交互数学、Gear 预览求值与时间轴路径/Transition 逐帧求值），并全面重构 Node 发布插件协议——引入显式 `"openfairygui"` manifest 标识以安全共存于 FairyGUI 编辑器插件目录，落实确定性顺序、预检后置加载、防缓存污染的 `jiti` 加载器、结构化插件摘要输出及 CLI/代码生成可靠性修复。

破坏性变更：

- functions：要求 OpenFairyGUI publish 插件在 `package.json` 中显式声明 `"openfairygui": true | { publishPlugin?, required?, failureMode? }` 标识（未声明标识的目录——包括官方 FairyGUI 编辑器 `main.lua` 与 `main.js` 插件——将静默跳过），拒绝混用 `export default` 与冲突具名插件导出及非对象模块导出，严格校验 `required`/`failureMode` 字段类型与 `main` 常规文件边界，并移除未实现的 `CodeWriter` / `ICodeWriterConfig` 公开类型导出。迁移说明：为 OpenFairyGUI publish 插件的 `package.json` 补充 `"openfairygui": true`，统一使用默认对象导出或具名导出，并移除对 `CodeWriter` / `ICodeWriterConfig` 的类型导入。
- backend：`publishBackendSession()` 对纯内存会话显式拒绝 `allowProjectPlugins: true` 并返回 `publish_failed`，不再探测虚拟插件目录。

新功能：

- preview-kit：新增零 DOM、零依赖的 `@openfairygui/preview-kit` 包供 FairyGUI 可视化预览器与编辑器复用，提供感知 `pivotAsAnchor` 的几何边界、可见性判定、`scrollRect` 裁剪的 `globalToLocal` 命中测试与舞台根布局（`bounds.ts`）、画布拖拽/吸附/缩放/对齐/旋转/锚点/多边形/框选/微调数学（`canvas-interaction.ts`）、UAM Controller 与 Gear 视觉覆写求值（`gear-preview.ts`），以及 `GPath`/自定义缓动路径编解码与逐帧 Transition 求值（`timeline-path.ts`、`transition-preview.ts`）。
- functions、backend、cli：从 `@openfairygui/functions/node` 导出只读发现与加载接口 `discoverPublishPlugins()`、`loadPublishPlugins()` 与 `loadPublishPluginsWithReport()`，在 `publishNode()`、`publishBackendSession()` 与 `ofgui publish --json` 中新增结构化 `PublishNodeResult.plugins` 插件摘要，支持异步 `CodegenEmitter.renderPackage()`，并在全链路插件异常上通过 `error.cause` 保留原始错误。
- docs（[#217](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/217)）：在双语文档、官网页面与路线图中推荐 [FairyGUI Maker](https://github.com/OpenFairyGUI/FairyGUI-Maker)。

修复：

- functions：按目录名字典序确定性排序发现的插件目录；将工程插件模块加载后置到 `encoder`、目标档位、`--packages` 与 `output` 预检之后；禁用 `jiti` 运行时 `moduleCache` 与 `interopDefault` 代理改写以保证长生命周期宿主及时感知改动且不泄漏模块状态；将 Node 适配器中的 `new Function` 动态导入替换为静态 `node:*` 导入；向 `onPublishStart`/`onPublishEnd` 传入浅冻结只读 `options`；按 `pkg.getGenCode()` 过滤 `genCode`、隔离失败 `warn` 模式 `genCode` 的写盘追踪，并在清理前校验 emitter 字符串输出、大小写冲突重名文件及 `cleanupExtensions`。
- cli：`ofgui publish` 改为仅向 `publishNode()` 透传命令行显式参数，修复 `onPublishStart` 对 `Document` 发布设置的修改以及包级 `useGlobal: false` 图集设置被预展开参数屏蔽的问题。

其他：

- 发布、契约与路线图：将六个发布包（`core`、`functions`、`backend`、`cli`、`mcp`、`preview-kit`）及 `examples/package.json` 统一升至 `0.15.0`，重新生成 Core/Backend 契约快照与随包离线文档（`BACKEND_CONTRACT_VERSION = 6.0.0`、Capability Schema `22`），将 `@openfairygui/preview-kit` 接入发布与打包流水线（`pack:check`、`release.yml`、TypeDoc、`impact-map.json`），同步更新双语插件、架构与包总览文档，并在 `ROADMAP.md` / `ROADMAP_EN.md` 中将顺延计划更新至 `v0.16.0`。

## v0.14.x

### v0.14.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.14.0)）

宿主集成增强、强类型资源契约、内存预览编译与工程清单发布（`BACKEND_CONTRACT_VERSION = 6.0.0`、Capability Schema `22`）：一次性落地 11 项议题（[#204](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/204)–[#214](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/214)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)），涵盖字体/骨骼强类型模型、`setSkeletonResourceProps` 与 PNG↔JPEG 替换（[#205](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/205)）、组件属性局部补丁与 `noopPolicy`（[#206](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/206)）、提交边界引用完整性校验（[#211](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/211)）、`ProjectReader` `AbortSignal` 快速中止传播（[#212](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/212)）、JTA/fnt/sidecar/`strings.xml` 编解码工具（[#210](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/210)）、可选 UI 工艺静态诊断（[#213](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/213)）、规范化 `ProjectManifestV1` 与 `ofgui manifest`（[#204](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/204)）、非破坏性代码生成覆盖（[#208](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/208)）、零 Sharp 浏览器安全单组件内存 `.fui` 预览编译器（[#214](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/214)）、统一收口的 `createBackendHostController` / `onMethodCall` 宿主能力（[#207](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/207)、[#209](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/209)），以及 MCP 前置元数据剥离与无元组 Schema 守卫（[#209](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/209)）。

破坏性变更：

- core、backend、mcp（[#205](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/205)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)）：以强类型 `UamFontResource`（`font: UamFontResourceProperties`）与 `UamSkeletonResource`（`UamSpineResource | UamDragonBonesResource`，含 `dimensions` 与 `skeleton: UamSkeletonResourceProperties`）取代 `font` / `spine` / `dragonBones` 资源上无类型的 `metadata` 承载，将 `UamGenericAssetResource` 收窄为 `'sound' | 'misc' | 'swf'`，在 `BACKEND_RESOURCE_QUERY_FIELDS` / `BackendResourceSnapshot` 中直接投影 `font` 与 `skeleton`，并将 `BACKEND_CONTRACT_VERSION` 从 `5.0.0` 升至 `6.0.0`、`BACKEND_CAPABILITY_SCHEMA_VERSION` 从 `21` 升至 `22`（46 个 UAM 操作 / 18 个 Backend 方法 / 19 个 MCP 工具 / 20 个 CLI 命令 / 110 条诊断码）。迁移说明：读写或构造 `font` / `spine` / `dragonBones` UAM 资源的调用方需迁移至 `resource.font` / `resource.skeleton`（及 `resource.dimensions`），并将锁定的契约/能力版本断言更新至 `6.0.0` / `22`。

新功能：

- core、backend、mcp（[#205](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/205)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)）：新增第 46 个正式 UAM 操作 `setSkeletonResourceProps`、`.fnt` 水合与规范化自动推导，以及支持 PNG↔JPEG 图片格式迁移的 `replaceResourceBytes.fileName`。
- core、functions、backend、mcp（[#206](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/206)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)）：放宽 `setComponentProps.props.properties` 与 `componentInstanceProperties` 支持局部补丁更新，并在 Core、Functions、Backend 与 MCP 全链路新增 `noopPolicy: 'error' | 'ignore'`（`'ignore'` 模式下整批全为 no-op 时保持原有 `dirty` 状态且不递增 `revision`）。
- core（[#210](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/210)、[#212](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/212)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)）：在 `ProjectReader` 与 I/O 加载器全链路传播 `AbortSignal` 与 `shouldAbortOnError` 快速中止控制；导出 `encodeJta()`、共享 `.fnt` 文本与 BMF v3 二进制解析/格式化器、对齐官方 `TranslationHelper` 的 `strings.xml` 工具（`extractTranslationStrings`、`parseStringsXml`、`serializeStringsXml`）及 Spine/DragonBones sidecar 解析器（`parseSpineAtlas`、`parseSpineJson`、`probeSpineSkelVersion`、`parseDragonBonesTexJson`）。
- core、functions、cli（[#213](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/213)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)）：新增可选 `lintUamProject()` 与 4 条已登记 UI 工艺告警码（`craft_css_stretch_trap`、`craft_relation_cycle`、`craft_button_scale_pivot_zero`、`craft_scaled_node_pivot_zero`）、悬空 relation 的名称/ID 误用提示、`validateProject({ includeCraftWarnings })`、`validateProjectNode({ includeCraftWarnings })` 与 `ofgui validate --craft`（正式诊断目录由 106 扩充至 110 条）。
- core、functions、cli（[#204](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/204)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)）：新增浏览器安全 `ProjectManifestV1`（`parseProjectManifest`、`validateProjectManifest`，兼容 `@2x`/`@3x`/`@4x` 高清资源路径）、`generateProjectManifestNode`（按工程语义扫描、执行全仓禁符号链接策略、大小写冲突检测与原子写入）以及第 20 个 CLI 命令 `ofgui manifest`（`cli/manifest` Schema、与 `validate` 对齐的退出码和 `snake_case` 错误码）。
- functions、cli（[#208](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/208)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)）：新增非破坏性 `PublishCodeGenerationOverrides`、结构化 `PublishCodeGenerationResult`（`{ emitterId?, packages, files, deletedFiles }`）、`codeGenerationFs` 路径与符号链接越界约束、`publishNode()` / `publishBackendSession()` 单快照代码生成返回以及重构后的 `ofgui codegen`。
- core、functions、backend（[#214](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/214)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)）：新增纯内存 `BinaryWriter.encode()`、零 Sharp 浏览器安全单组件传递依赖闭包预览编译器 `compileComponentPreview()`（1:1 原始图片/JTA 精灵、位图字体 `font.id` 精灵绑定、UBB 与 `settings.common` 依赖闭包、包拓扑排序及 `nodeMap`）以及 `compileBackendSessionComponentPreview()`（默认 `allowDirty: true`）。
- backend（[#207](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/207)、[#209](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/209)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)）：将宿主查询与预览辅助统一收口至浏览器安全 `createBackendHostController(runtime)`（`getDirtySummary`、基于 `WeakMap` 缓存的异步 SHA-256 `getResourceDigests`、`readResourceBytesBatch`、`compileComponentPreview`）、Node 侧 `createNodeBackendHostController(runtime)`（`resolveResourceDiskPath`）及 `BackendRuntimeOptions.onMethodCall`，保持 `keyof BackendRuntime` 与 18 个正式 MCP 方法严格 1:1 映射不膨胀。
- mcp（[#209](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/209)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)）：新增 `stripClientMetadataKeys`、`beforeValidate`、单调收窄的 `toolPolicies.requiredFields` 以及确保 `tools/list` JSON Schema 不含数组元组（`!Array.isArray(items)`）的 CI 守卫。

修复：

- core、backend（[#211](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/211)、[#215](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/215)）：在多操作事务中落实提交边界引用完整性校验——保留 `removeBranch` 应用前 `mappedResources` 校验、允许同批删后再建与混合生命周期操作，并在提交边界校验 `[removeController, removeGear / removeLookGear]` 的同时维持缺失/悬空控制器的执行阶段错误契约。

其他：

- 发布、契约与路线图：将五个发布包及 `examples/package.json` 统一升至 `0.14.0`，按 `BACKEND_CONTRACT_VERSION = 6.0.0` / Capability Schema `22` 重新生成 Core/Backend 契约快照与随包离线文档，同步更新双语架构、校验、发布设置、契约、诊断与入门文档，并在 `ROADMAP.md` / `ROADMAP_EN.md` 中将未完计划顺延至 `v0.15.0`。

## v0.13.x

### v0.13.1（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.13.1)）

多引擎发布与代码生成扩展、UAM 局部属性补丁与宿主集成增强（`BACKEND_CONTRACT_VERSION = 5.0.0`、Capability Schema `21`）：集中化 18 种官方 `ProjectType` 元数据与声明式发布目标配置，将 CocosCreator、ThreeJS、Egret、Cocos2dx 与 Unreal 提升为 Tier 1 验证支持并引入可插拔 TS/C++ 代码生成器（[#200](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/200)）；同时解决 6 项 Backend / MCP / UAM 易用性与宿主集成问题，涵盖用户级本地会话锁（[#193](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/193)）、MCP 有界 JSON 文本镜像（[#194](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/194)）、可配置会话读取上限与按包读取（[#195](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/195)）、进程内宿主会话枚举/观测/原地回滚/检查点（[#196](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/196)）、UAM 局部属性更新（[#197](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/197)）以及 Node 会话 `Document` 物化与内存覆写发布桥接（[#198](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/198)、[#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)）。

新功能：

- core、functions、cli（[#200](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/200)）：新增 `PROJECT_TYPE_DESCRIPTORS` 与 `PUBLISH_TARGET_PROFILES` 统一维护全部 18 种官方 `ProjectType` 元数据与发布目标规则，将 CocosCreator、ThreeJS、Egret、Cocos2dx 与 Unreal 纳入 Tier 1 实测支持，将 `publishBrowser()` 扩展至 `layabox` / `cocoscreator` / `unity` / `threejs` / `egret`，并在 `BinaryReader` / `BinaryWriter` 中统一顺/逆时针图集旋转编解码。
- functions（[#200](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/200)）：新增可插拔 `CodegenEmitter` 契约（供内置生成器与 `Plugin.codegenEmitters` 复用），提供共享 TypeScript 生成器变体（支持 Layabox、CocosCreator、Egret、ThreeJS）以及内置 C++ 代码生成器（Cocos2dx、Unreal 与 `CPP_RESERVED_KEYWORDS`），继承统一的工程规划、标识符规范化与幂等文件清理。
- core、backend、mcp（[#197](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/197)、[#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)）：将 `setDisplayNodeProps` 的全部 9 个子属性块（`textProperties`、`textInputProperties`、`imageProperties`、`movieClipProperties`、`graphProperties`、`groupProperties`、`loaderProperties`、`listProperties`、`loader3DProperties`）与 `setImageResourceProps.props` 放宽为局部补丁更新；预检与执行基于当前态或同批前序投影态合并后再校验完整跨字段不变量，继续拒绝空对象及节点类型不支持的字段。
- backend、mcp（[#195](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/195)、[#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)）：在 `BackendRuntimeOptions` 新增可配置 `sessionReadLimits`（`modelMaxBytes`、`modelMaxDepth`、`modelMaxNodes`、`resourceMaxBytes`，生效值通过 `getCapabilities()` 暴露，Capability Schema 升至 `21`、`BACKEND_CONTRACT_VERSION` 保持 `5.0.0`），并为 `readSessionState` 增加可选 `packageId` 单包过滤读取。
- backend（[#196](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/196)、[#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)）：在不改变 `BackendRuntime` 正式 18 方法面的前提下，以独立 `WeakMap` 宿主辅助导出 `listBackendSessions`（不重置空闲过期计时器）、`BackendRuntimeOptions.onSessionEvent`（异常隔离的全生命周期事件回调）、`revertBackendSession`（保持 `sessionId` 与已持有锁原地从磁盘重载并单调推进 `revision`）以及有界内存检查点（`createBackendSessionCheckpoint` / `listBackendSessionCheckpoints` / `restoreBackendSessionCheckpoint` / `discardBackendSessionCheckpoint`，零拷贝共享不可变 `sourceBytes`）。
- functions、backend（[#198](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/198)、[#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)）：为 `@openfairygui/functions/node` 的 `publishNode()` 新增可选 `resolveSourceBytes` 内存源字节覆写钩子；在 `@openfairygui/backend/node` 新增 `materializeSessionDocument` 与 `publishBackendSession`（保持 `@openfairygui/backend` 根入口 browser-safe），按 `expectedRevision` 原子捕获会话并直接发布未保存修改、替换/新增资源或纯内存会话（默认 `allowDirty: false`、`allowProjectPlugins: false`、`codeGeneration: false`）。

修复：

- backend（[#193](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/193)、[#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)）：将 `@openfairygui/backend/node` 的默认独占会话锁迁移至操作系统级每用户本地锁目录（`lockStrategy: 'user-local'`，按规范项目路径哈希命名，避免污染项目父目录并兼容只读父目录与云同步目录；保留 `lockStrategy: 'beside-project'`、`lockDir` 与 `OPENFAIRYGUI_LOCK_DIR` 覆盖）。
- mcp（[#194](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/194)、[#199](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/199)）：将 `@openfairygui/mcp` 默认 `textContentMode` 调整为 `'json'`，在 `content[].text` 中镜像有界 JSON（默认 `256 KiB`，仅在文本侧省略超 256 字符的声明 base64 字节及超 16,384 字符字符串叶子，保持 `structuredContent.backendResult` 完整无损，并支持切换回 `'summary'` 或 `'placeholder'`），使仅消费文本内容的 MCP 客户端可直接获取工具输出。

其他：

- 参考样本与文档（[#200](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/200)）：在 `.gitmodules`、`references.json`、`AGENTS.md` 与双语开发指南中新增登记 5 个固定版本官方参考子模块（`FairyGUI-cocos2dx`、`FairyGUI-cocoscreator`、`FairyGUI-egret`、`FairyGUI-threejs`、`FairyGUI-unreal-example`，总计 8 个），并同步更新双语 `editor-publish-settings.md` 与 `publish-plugins.md`。
- 发布、契约与路线图：将五个发布包及 `examples/package.json` 统一升至 `0.13.1`，按 `BACKEND_CONTRACT_VERSION = 5.0.0` / Capability Schema `21` 重新生成 Core/Backend 契约快照与随包离线文档，更新消费端冒烟验证（`scripts/consumer/{runtime,agent-eval}.mjs`），并在 `ROADMAP.md` / `ROADMAP_EN.md` 中移除已交付的代码生成扩展项、将未完计划顺延至 `v0.14.0`。

## v0.12.x

### v0.12.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.12.0)）

Inspector 事务契约补齐与发布保真度更新（`BACKEND_CONTRACT_VERSION = 5.0.0`、Capability Schema `20`）：补齐 TextInput、组件覆写与 `pageController`、组件根 `relations` 及 RichText `vars`/`faceDilate` 的类型化 UAM 事务契约（[#187](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/187)、[#189](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/189)），统一 Node/Browser/Core 的安全 SVG 内联 `style` 清洗、新增发布期 `includeHighResolution` 覆盖与图集 `duplicatePadding` 四角像素补齐（[#188](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/188)、[#190](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/190)），修复二进制发布时嵌套普通 Group 子节点归属问题（[#186](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/186)），并完成仓库代码/文档重构清理及 `fairygui.dev` 构建期技术 SEO 与 `llms.txt` 支持（[#185](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/185)、[#191](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/191)）。

破坏性变更：

- core、backend、mcp（[#187](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/187)、[#189](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/189)）：将 `templateVarsEnabled` 与 `faceDilate` 上移至 `UamTextProperties`（供 `UamRichTextNode` 使用并纳入 `isValidUamTextProperties` 精确键校验），同步将 `BACKEND_CONTRACT_VERSION` 从 `4.0.0` 升至 `5.0.0`、`BACKEND_CAPABILITY_SCHEMA_VERSION` 从 `19` 升至 `20`。迁移说明：按 `0.11.0` 契约手写构造或校验 `UamRichTextNode.textProperties` 的调用方需补充 `templateVarsEnabled` 与 `faceDilate`（或通过 `setDisplayNodeProps` 读写），并将锁定的契约/能力版本断言更新至 `5.0.0` / `20`。

新功能：

- core、backend（[#187](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/187)、[#189](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/189)）：新增 `UamTextInputProperties` 与 `setDisplayNodeProps.props.textInputProperties`（`maxLength`/`keyboardType` `int32` 边界校验）、`setDisplayNodeProps.props.propertyOverrides`（校验 `(target, propertyId)` 唯一性及 `propertyId === 1` 的精确可视资源 URL）、`controllerOverrides`（严格 CSV token 语法并在 `setDisplayNodeProps`/`attachDisplayNode`/`addComponent`/`addPackage` 投影校验目标控制器与页 ID）、组件与衍生控件的 `pageController`、`setComponentProps.props.relations` / `customData`、`queryEntity({ kind: 'component' })` 的 `BackendComponentSnapshot.relations` 字段，以及 `PROJECT_XML_PROTOCOL.richText.attrs` 中的 `<richtext>` `vars`/`faceDilate` XML 往返。
- functions、cli（[#188](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/188)、[#190](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/190)）：在 `PublishOptions`、`resolvePublishOptions()`、`publish()`、`publishNode()` 与 `publishBrowser()` 中新增发布期 `includeHighResolution` 整数位掩码覆盖（`0..7`：`1=2x`、`2=3x`、`4=4x`），并在 `ofgui publish` 提供互斥参数 `--include-high-resolution <mask>` 与 `--no-high-resolution`（冲突或越界时以退出码 `2` 拒绝）。

修复：

- core、functions（[#188](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/188)、[#190](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/190)）：在 `validateSafeSvgSource()` 中统一 Node、Browser 与 Core 的 SVG 清洗路径，剔除标准 W3C SVG 1.0/1.1 公共 DOCTYPE 与空 `<style type="text/css"></style>`，并以失败关闭的 20 项静态呈现属性白名单替代对内联 `style` 的一刀切拒绝（允许本地 `url(#id)`，继续拒绝脚本、注释、转义、`@` 规则、`!important`、外部 URL 与非空 `<style>`）。
- functions（[#188](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/188)、[#190](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/190)）：扩展 `writeAtlasPageImage()` 在启用 `duplicatePadding` 时补齐全部四个角像素，保持 Sharp 与浏览器 Canvas 图集合成一致。
- core（[#186](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/186)）：通过 `createRuntimeGroupIndexResolver()` 在二进制发布剥离普通 Group（`advanced !== true`）时，将其子节点与嵌套 Group 递归重挂至最近的 `advanced="true"` 祖先 Group。

其他：

- 文档站与 SEO（[#191](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/191)）：在不修改仓库 Markdown 正文的前提下，通过 `docs/.vitepress/seo.ts` 集中维护全部 38 篇中英文页面的构建期技术 SEO 元数据，支持 `VITEPRESS_BASE` 感知的 `canonical`、`zh-CN`/`en`/`x-default` `hreflang`、OpenGraph/Twitter、JSON-LD 结构化数据、`lastUpdated` + `sitemap.xml`（`deploy-docs.yml` 补 `fetch-depth: 0`）、屏蔽 `/api/` 的 `docs/public/robots.txt`、自动生成 `llms.txt` 与页面覆盖率防漂移校验。
- 仓库清理、重构与文档守卫（[#185](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/185)）：由 `@openfairygui/backend` 重导出 `UamComponentExtension*` 类型，拆分 Core 生命周期预校验与资源引用扫描器（`lifecycle-checks.ts`、`lifecycle-validators.ts`、`resource-reference-walkers.ts`）及浏览器安全集成测试，将 `packages/*/src/**` 的 `noExplicitAny` 提升为错误，在 `.gitignore` 锚定 `/release/` 与 `/restore/`，完善各包 README 与纯 ESM 文档口径，并扩展 `scripts/check-guidance.mjs` 标题/锚点/源码路径校验。
- 发布、契约与路线图：将五个发布包及 `examples/package.json` 统一升至 `0.12.0`，按 `BACKEND_CONTRACT_VERSION = 5.0.0` / Capability Schema `20` 重新生成 Core/Backend 契约快照与随包离线文档，并同步更新 `ROADMAP.md` / `ROADMAP_EN.md` 将未完计划顺延至 `v0.13.0`。

## v0.11.x

### v0.11.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.11.0)）

非破坏性编辑器宿主能力补齐（`BACKEND_CONTRACT_VERSION = 4.0.0`、Capability Schema `19`）：在不破坏公开 API 与既有契约的前提下，新增 MovieClip/Font 类型化资源属性事务与只读字体投影（[#183](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/183)）、宿主安全的纯数据自定义组件扩展注册表（[#81](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/81)），以及工程级资源入向引用查询与原子重指向事务（[#80](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/80)），将正式契约扩展至 45 个 UAM 操作、18 个 Backend 方法、19 个 MCP 工具与 106 条诊断码。

新功能：

- core、backend（[#183](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/183)）：新增 `setMovieClipResourceProps`（仅更新 XML 拥有的 `textureSetMode` / `smoothing`，不改写 `.jta` 源字节，按 `0..maxAtlasIndex` 与规范图集模式校验）与 `setFontResourceProps`（位图字体仅更新同包 `textureId`，外部引擎字体仅更新 `renderMode` / `samplePointSize`）；`queryEntity` / `queryEntities` 为 `font` 资源提供结构化 `font: { textureId, renderMode, samplePointSize }` 只读投影；保留 `setImageResourceProps` 原有校验行为不变。
- core、functions、backend、mcp（[#81](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/81)）：新增纯数据、浏览器安全的自定义组件扩展注册表 `createComponentExtensionRegistry`（`{ id, displayName, baseExtensionType }`）及三项正式诊断码（`invalid_component_extension_registry`、`unknown_component_extension`、`component_extension_base_mismatch`）；全链路接入 Core 事务、`validateProject`、`applyUamTransactionApp*`、`publish` / `publishBrowser`、`BackendRuntimeOptions.componentExtensions`（只读暴露于 `capabilities.authoring.componentExtensions`）及 `CreateOpenFairyGuiMcpServerOptions.componentExtensions`；代码生成以 `customExtensionId` 作为父类并保持内建基类默认成员过滤，二进制发布仅编码内建 `extention` 并剥离 `customExtention`，未传入注册表时保持既有行为不变。
- core、backend、mcp（[#80](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/80)）：新增共享入向引用扫描与规划器（`collectInboundResourceReferences` / `planResourceReferenceRetarget`）、顺序投影的 `retargetResourceReferences` 事务（支持同批 `[retargetResourceReferences, removeResource/removeComponent]` 原子去重合并与基于确定性 `paths` 的精确 Undo）以及只读查询 `queryResourceReferences` / `openfairygui_backend_query_resource_references`（默认上限 500、最大 2000，`read.resourceReferences` 预算受控）；覆盖工程/包/字体/骨骼/组件属性（仅逗号模式 `hitTest`）/显示节点/多 URL UBB 文本/属性覆盖/实例属性/结构化 `text` 与 `icon` Gear 及 Transition，并对 `.fnt` 字形 `img=`、未水合 `.fnt` 与仅限同包引用槽位失败关闭。

其他：

- 文档、契约与测试：Capability Schema 版本升至 `19`（`BACKEND_CONTRACT_VERSION` 保持 `4.0.0`，无破坏性变更）；更新双语 `editor-publish-settings.md`、`guide/contracts.md`、离线 `workflow.md` 及 `ROADMAP.md` / `ROADMAP_EN.md`，修复 `scripts/contracts/payload-schema.mjs` 将双 selector 字段（`from` / `to`）归入信封表，重新生成契约快照与诊断表（45 操作 / 18 Backend 方法 / 19 MCP 工具 / 106 诊断码；`tools/list` 总载荷 `312,497 B`），并补充 MovieClip/Font、自定义扩展与引用重指向全链路回归测试。

## v0.10.x

### v0.10.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.10.0)）

Stage B 契约瘦身与架构减负正式版（`BACKEND_CONTRACT_VERSION = 4.0.0`、Capability Schema `18`）：收敛全仓为纯 ESM（Node 22+）、重写轻量独占文件锁并取消外部进程探针、移除空载 `CacheService`/`EventService`、裁剪会话快照冗余 `capabilities`、统一 MCP / 契约二进制输入输出为 `base64` 并将 `tools/list` 总载荷缩减约 70%，在保留服务端严格校验的同时显著降低分发体积与工具发现上下文开销。

破坏性变更：

- workspace、build：全仓停止构建双份 `.cjs` / `.d.cts` 产物并从包导出移除 `require` 条件，收敛为纯 ESM 分发（依赖 Node 22+ 原生 ESM 与 `require(esm)` 单一模块图，保留 `ofgui` / `ofgui-mcp` 启动器）。
- backend：以基于 `O_CREAT | O_EXCL` 的轻量独占锁文件替代原有磁盘 Lamport 面包店锁，移除 `.coordination/` 目录及 Windows 冷启动 `powershell.exe` / `ps` 外部进程探针（同机失活锁按 `pid` 存活与同进程 `processStartTime` 判断）。
- backend、mcp：移除空载 `CacheService` 与 `EventService`（下线 `getEvents`、`getCacheSnapshot`、`refreshCache`、`event_cursor_invalid`、`openfairygui://backend/cache/{sessionId}` 及 `runtime.events` / `runtime.cache`），`BACKEND_CONTRACT_VERSION` 升至 `4.0.0`、Capability Schema 升至 `18`（17 个 Backend 方法 / 18 个 MCP 工具 / 103 条诊断码）。
- backend、mcp：`BackendSessionSnapshot` 与 `toSessionSnapshot` 不再在每次调用返回或深拷贝完整 `capabilities`（改为独立调用 `getCapabilities` 获取）。
- backend、mcp：废除 MCP / 契约中的 JSON 整数数组字节输入，输入与输出统一使用 `base64`（解码后合计上限 8 MiB，拒绝整数数组与非对齐输入），并改用线性长度模 4 配合 `^[A-Za-z0-9+/]*={0,2}$` 消除大载荷正则回溯栈溢出；MCP `tools/list` 改用保留各工具错误码与宿主 `policy.failureSchema` 的精简输出信封（`tools/list` 总载荷 `1,031,108 B → 306,741 B`、`outputSchema` `750,291 B → 14,179 B`），服务端运行仍按完整生成契约校验输出。

其他：

- 文档、契约与路线图：补齐英文 `docs/en/architecture-overview.md`、双语 `docs/guide/contracts.md` / `docs/en/guide/contracts.md` 尾段及双语 `project-validation.md` 锁探针说明，同步更新 `packages/{backend,mcp}/README.md`、`docs/guide/task-recipes.md`、`packages/mcp/AGENTS.md` 与 `ROADMAP.md` / `ROADMAP_EN.md`（并将三项未包含在本版的评测与评估事项顺延至 `v0.11.0`），重新生成 `CONTRACT_SNAPSHOT`（`489,709 B → 364,219 B`，`952 → 674` 个 `$defs`）与随包文档语料。

### v0.10.0-rc.1（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.10.0-rc.1)）

Stage B 契约瘦身与架构减负预发布候选版（`BACKEND_CONTRACT_VERSION = 4.0.0`、Capability Schema `18`、`npm` `next` 通道）：供外部宿主在正式合入前预验证纯 ESM 收敛、轻量独占锁、服务裁剪、`base64` 二进制 wire 编码与精简 `tools/list` 输出信封。

破坏性变更：

- workspace、build：全仓停止构建双份 `.cjs` / `.d.cts` 产物并从包导出移除 `require` 条件，收敛为纯 ESM 分发（依赖 Node 22+ 原生 ESM 与 `require(esm)` 单一模块图，保留 `ofgui` / `ofgui-mcp` 启动器）。
- backend：以基于 `O_CREAT | O_EXCL` 的轻量独占锁文件替代原有磁盘 Lamport 面包店锁，移除 `.coordination/` 目录及 Windows 冷启动 `powershell.exe` / `ps` 子进程派生。
- backend、mcp：移除空载 `CacheService` 与 `EventService`（下线 `getEvents`、`getCacheSnapshot`、`refreshCache`、`event_cursor_invalid`、`openfairygui://backend/cache/{sessionId}` 及 `runtime.events` / `runtime.cache`），`BACKEND_CONTRACT_VERSION` 升至 `4.0.0`、Capability Schema 升至 `18`（17 个 Backend 方法 / 18 个 MCP 工具 / 103 条诊断码）。
- backend、mcp：`BackendSessionSnapshot` 与 `toSessionSnapshot` 不再在每次调用返回或深拷贝完整 `capabilities`（改为独立调用 `getCapabilities` 获取）。
- backend、mcp：废除 MCP / 契约中的 JSON 整数数组字节输入，输入与输出统一使用 `base64`（解码后合计上限 8 MiB，拒绝整数数组与非对齐输入），并改用线性长度模 4 配合 `^[A-Za-z0-9+/]*={0,2}$` 消除 5 MiB–8 MiB 大载荷下的正则回溯栈溢出；MCP `tools/list` 改用保留各工具错误码与宿主 `policy.failureSchema` 的精简输出信封（`tools/list` 总载荷 `1,031,108 B → 306,741 B`、`outputSchema` `750,291 B → 14,179 B`），服务端运行仍按完整生成契约校验输出。

其他：

- 文档、契约与路线图：同步更新双语 `contracts.md`、`docs/architecture-overview.md`、`packages/{backend,mcp}/README.md`、`docs/guide/task-recipes.md`、`packages/mcp/AGENTS.md` 与 `ROADMAP.md` / `ROADMAP_EN.md`，重新生成 `CONTRACT_SNAPSHOT`（`489,709 B → 364,219 B`，`952 → 674` 个 `$defs`）与随包文档语料。

## v0.9.x

### v0.9.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.9.0)）

非破坏性性能优化、UAM 事务引擎统一与 Agent / CLI 读写能力补齐：在不破坏公开 API 与 `BACKEND_CONTRACT_VERSION = 3.0.0` 的前提下消除事务冗余克隆并统一至单一 `transaction-uam-apply` 引擎，收敛 `ui://` 引用遍历，外置 Core 打包依赖并优化 MCP/CLI/文档索引路径；新增显示节点 `name`/`relations` 编辑与 `moveDisplayNode`（42 operations）、跨组件搜索 `searchDisplayNodes` 与批量实体查询 `queryEntities`（20 methods，能力 schema 17）、CLI `prune`/`rename`/`codegen` 及 `tx --ops -` stdin 与默认 revision 0。

新功能：

- core：为 `setDisplayNodeProps` 增加 `name` 与 `relations`（0..24 校验）更新支持，新增 `moveDisplayNode` 操作以调整组件内显示节点 z-order，事务操作总数扩充至 42 项并保持向后兼容。
- backend、mcp：新增跨组件/按包筛选 `searchDisplayNodes` 与批量查询 `queryEntities`（每次 1..50 目标、单条 `not_found`/`ambiguous` 内联错误），开放对应 MCP 工具 `openfairygui_backend_search_display_nodes` 与 `openfairygui_backend_query_entities`（共 20 个 Backend 方法 / 21 个 MCP 工具）；能力 schema 版本提升至 17（`BACKEND_CONTRACT_VERSION` 保持 `3.0.0`，无破坏性变更）。
- cli：新增 `ofgui prune`（支持 `--dry-run` 与 `--json`）、`ofgui rename`（支持 `--package`、`--resource`、`--to`、`--no-update-references`、`--dry-run` 与 `--json`）及 `ofgui codegen`（支持 `--output`、`--project-type` 与 `--json`），共 19 个 CLI 命令；增强 `ofgui tx apply` 支持 `--ops -` 从 stdin 读取操作列表并默认 `--expected-revision 0`。

其他：

- core、backend：引入内部 `normalizeUamProjectInternal(..., { cloneBytes: false })`（保留 `SharedArrayBuffer` 剥离边界）并在事务预检、应用与 `authoring-service` 复用已规范化基线和投影态，消除单次事务 7–8 次全工程字节克隆；将全部 14 项剩余资源/控制器/动效/Gear 操作迁入单一 `transaction-uam-apply` 引擎并移除 `transaction-document-apply.ts`。
- core、functions：在 `@openfairygui/core` 新增并导出 `ParsedUiUrl`、`parseUiUrl` 与 `extractUiUrls` 工具，抽离共享 `packages/core/src/uam/ui-references.ts` 消除校验与预检重复遍历，并扩展 `packages/functions/src/publish/resource-references.ts` 供 `prune` 复用。
- core、backend、cli、mcp：`packages/core` 主入口外置 `jpeg-js`/`pako`（仅保留 worker 独立内联）并通过 `interop` chunk 避免 CJS 循环依赖；MCP 缓存 `WeakMap` draft-07 wire schema、去除已预校验入参与非字节工具的重复深拷贝/二次序列化；Backend 延迟缓存文档搜索语料并导出轻量 `getInstalledContractToolBytePaths` 替代 CLI 大对象克隆，简化 CLI 命令注册复用。
- 开发、文档与路线图：`.github/workflows/release.yml` 将 npm dist-tag 传播检查窗口从 2 分钟延长至 6 分钟并加上 `--prefer-online`；重新生成双语契约文档、`getting-started.md` 与 `README*`，并在 `ROADMAP.md` / `ROADMAP_EN.md` 正式登记 `v0.10.0` 契约瘦身与架构减负计划（`BACKEND_CONTRACT_VERSION 4.0.0`、纯 ESM、轻量文件锁等）。

## v0.8.x

### v0.8.1（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.8.1)）

安全加固与全仓质量修复：封堵 SVG 实体/CSS 绕过、组件路径穿越与 `.fairy` 符号链接沙箱逃逸，修复 Core XML/二进制编解码与组件实例扩展往返缺陷，完善 `prune`/`rename`/图集/代码生成/恢复管线，修复 Backend 锁与会话清理、CLI 参数校验及 MCP `stdio.mjs` 直接启动问题。

缺陷修复：

- core：加固 SVG 安全校验（解码 XML 字符引用、预定义实体与 CSS 反斜杠转义，拒绝自定义实体与非法码点）；校验 `<component>` 包内相对路径以拦截路径穿越并产出 `unsafe_path` 诊断；修复 `GComboBox`/`GProgressBar`/`GSlider` 实例扩展读写丢失、`Property.equals`/`copy` 嵌套与空数组处理、`WriteBuffer(0)`/`ByteBuffer`/`BinaryReader` 边界、`Gear.customEasePath` 与 `RelationType.Size` XML 往返、属性换行/制表符转义及 `WebIO` OPFS 路径归一化。
- functions：为 Node Sharp 光栅化施加 `limitInputPixels` 上限与 SVG XXE/SSRF 防护（兼容标准 W3C SVG 1.1 图标），插件加载通过 `realpath` 复核边界并新增 `PublishNodeOptions.allowProjectPlugins`；加固代码生成单遍模板渲染、字符串转义及 `packageName`/`classNamePrefix` 与输出文件名校验；重写 `prune`（包级完整引用图与不动点清理）与 `rename`（冲突检查、保留扩展名与命名 `ui://` 引用更新）；修复 `MaxRectsPackerCompat` 单页/边缘 padding/`0×0` 裁剪、字库解析、浏览器校验错误分类及恢复阶段字形覆写与骨架贴图匹配。
- backend：在 `resolveCanonicalProjectRoot` 之后对规范工程根与 `.fairy` 路径复核 `allowedProjectRoots` 以封堵符号链接沙箱逃逸，拒绝悬空符号链接（`ELOOP`）；修复 `/`、`.`、UNC 与 `\\?\` 路径归一化及包含判断；`saveSession` 在 `save.started` 前完成 `materializeUamProject`，外部 `fileSystem` 导出不再误清 `dirty`；为 Windows 锁进程身份查询增加缓存与陈旧损坏锁恢复，新增独立 `disposeBackendRuntime(runtime)` 以释放全部活跃会话锁，修复事件游标边界与诊断/文档查询冗余深拷贝。
- cli：拒绝空或纯空白路径与查询参数、非法 `--project-type`/`--packages`（统一返回退出码 `2` 与 `invalid_arguments`）；`publish` 补充 `--no-compressed` 与 `--json` stdout 隔离；`tx` 与 `backend-capabilities` 在 `SIGINT`/`SIGTERM` 时主动释放会话锁并收紧大文件限制与错误码；修复 JSON 模式 stdout 作用域恢复与版本回退读取。
- mcp：拆分 `tsdown` 构建入口修复直接执行 `packages/mcp/dist/stdio.mjs` 静默退出；`server.close()` 与 stdio 退出信号自动关闭会话并释放锁；收紧 `openfairygui_docs_read` 与 `openfairygui_host_publish` 严格校验、脱敏宿主回调异常并补充 `contractDigest` 元数据；资源模板 URI 安全解码（非法百分号编码返回 `InvalidParams`）并施加 16 MiB 预算；补齐非破坏性/幂等工具注解。

其他：

- 文档与契约：同步随包 `workflow.md`、中英文 `contracts.md`、`cli`/`mcp` README、VitePress 英文侧边栏 `Project Validation` 入口及 11 项评测任务文档（补入 `compound-edit`），修复 `scripts/contracts/` 传输约束克隆与基础选项，重新生成契约与离线文档快照。
- 开发与 CI：修复 `scripts/repo-doctor.mjs` 在 Windows 直接执行时识别 `pnpm`，`check:fast` 纳入 `contracts:check` 与全部仓库脚本测试，`agent/impact-map.json` 细化 `docs/published-project-restore-limitations.md` 映射，增强 `clean.mjs`/`check-guidance.mjs`/`prepare-release.mjs` 与 `release.yml` dist-tag 重试及 `SHA256SUMS` 发布附件。
- 构建、依赖与测试：移除 `packages/cli` 死文件 `bin/cli.js` 与未使用的 `jiti` 依赖，将 `core` `image-validation-worker` 拆为纯 ESM 产物，覆盖率配置排除 `packages/core/src/uam/generated/**`，在 `biome.json` 重新启用 `noFallthroughSwitchClause` 并清零全部 lint warning，为五个发布包新增共 19 项回归测试。

### v0.8.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.8.0)）

保真诊断与协议对齐：UAM 保真失败差异报告与语料度量（公开语料 `full` 占比 4/4 / 100.0%）、预算受控的组件内节点筛选 `queryDisplayNodes`（能力 schema 16，无破坏性变更）、`ImageResource.disableTrim`、工程 XML / 二进制 V1–V7 / 发布与恢复协议对齐，以及单主干发布流水线。

缺陷修复：

- core：工程 XML 写回 `GLoader3D` 时使用与 FairyGUI 桌面编辑器兼容的正式 `<loader3D>` 标签，在读取路径统一归一化标签大小写以兼容 `<loader3D>` 与小写 `<loader3d>`，并同步双语 XML 协议文档。
- core：为 `MovieClipResource` 的 `atlas` 纹理集模式（`textureSetMode`）以及 `button`、`label`、`comboBox`、`progressBar`、`slider`、`scrollBar` 等组件派生节点的 `fileName` 补充正式 UAM 建模、校验、规范化与读写往返，避免合法工程因未建模属性在保存时被误判为 `uamFidelity: 'unsupported'`。
- core：对齐 FairyGUI 桌面编辑器工程 XML 读写协议（规范 `"true"`/`"false"` 布尔序列化、`fillAmount` 百分比刻度归一化、图形类型与单值边距简写、根 `<component>` `<relation>` 与 `customExtention`、`<loader>`/`<loader3D>` 的 `group` 属性等），并同步双语 XML 协议文档与契约。
- core：对齐 FairyGUI V1–V7 运行时二进制包编解码协议（修复包条目、组件子项、行为、Gear、Transition 与 ComboBox 二进制编码漂移），并同步双语二进制格式文档与契约。
- core、functions、cli：对齐发布、图集、分支与受限恢复协议（按引擎区分旋转图集方向、目录 `folder@atlas` 继承、`duplicatePadding` 边缘像素复制、固定页 `multiPage`/分支共享、独立图集 `atlas_<itemId>` 命名、合并分支别名与骨架依赖覆写导出及路径模板，以及恢复期旋转图集与 `!a.png` alpha 分离重组、`fileExtension` 推导），同步双语发布与恢复文档。

新功能：

- backend、workspace：当会话 `uamFidelity` 为 `'unsupported'` 时，通过会话快照、`readSessionState`（`uamFidelityReport`）以及 `uam_fidelity_unsupported` 保存/物化失败的 `error.fidelityReport` 与 `meta.diagnostics` 返回有界差异报告（含失败原因、路径、行号与摘要）；新增 `pnpm fidelity:measure` 语料保真度量脚本，输出 `full` 占比（公开语料实测 4/4 / 100.0%）与按频次排序的差异清单。
- backend、mcp：新增有预算上限的组件内节点筛选查询 `queryDisplayNodes`（MCP 工具 `openfairygui_backend_query_display_nodes`），支持按 `kind`、`name`/`nameContains`、`text`/`textContains`、`title`/`titleContains`、`group`、`resourceId`、`url`、`visible`、`locked`、`touchable`、`hasGears`、`hasRelations` 筛选候选节点并返回精确 ID 与关键属性（默认上限 50、最大 200，256 KiB 响应预算，提交仍需精确 `displayNodeId`），同步接入评测编辑宿主并降低 `edit-display-node` 类任务的工具调用次数。能力 schema 版本提升至 16（`BACKEND_CONTRACT_VERSION` 保持 `3.0.0`，无破坏性变更）。
- core、functions：为 `ImageResource` 新增 `disableTrim` 正式属性及工程 XML、UAM 与图集装箱支持（启用后在 `trimImage=true` 时跳过透明裁边并保留原始尺寸），同步双语文档与生成契约。

其他：

- core、functions：清理 `core` 与 `functions` 中残留的内部 `extras` 瞬态标记与过时代码（移除 `_fontSpriteAlias`、`_fileName` 回退、`_restoreAsLooseImage` 及未使用的内部 `extras` 辅助声明），改用正式属性或模块内部 `WeakSet`，并补充语料保真与 MCP 诊断回归测试。
- 开发与 CI：Ubuntu / Node 22 在覆盖率门禁下只运行一次完整检查，不再重复运行测试；`check:ci` 通过 `docs:check` 同时检查契约漂移。构建参数只保存在各包 tsdown 配置中，消除已弃用的 `external` 参数和 watch 模式漂移。删除重复的根脚本、MCP 包级测试配置和多余的 `tsx` 声明；AVA 无响应超时为 60s。
- 开发与 CI：将仓库 CI、指引文档和快速检查默认基准从 `main`/`next` 双分支迁移至单主干 `main`。
- 开发与 CI：`check:ci` 新增 `--artifacts` 参数以消除 `release.yml` 重复执行 `pack:check`，`publish` 复用统一的 dist-tag 比较脚本并增加发布后 npm dist-tag 核验，新增 `pnpm release:bump` 与双语发布流程文档。

## v0.7.x

### v0.7.1（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.7.1)）

缺陷修复：

- workspace、functions、cli：将 Functions 与 CLI 的可选 `sharp` 依赖范围从 `>=0.33.0 <0.35.0` 升级为 `^0.35.5`，并将根目录开发依赖更新至 `^0.35.5`，消除影响 `sharp <=0.35.5-rc.1` 的高危安全通告。修复 [#170](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/170)。

其他：

- 开发与 CI：更新发布工作流，在发布高于现有 `next` 标签的正式版时，同步推进 npm 与 GitHub Packages 的 `next` dist-tag。

### v0.7.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.7.0)）

Agent 工具：MCP 默认引导/文档工具、base64 结构化二进制输出（传输破坏性变更）、显式宿主发布；CLI 一次性事务、双语治理与 Claude 评测入口。

缺陷修复：

- core、mcp：正式建模编辑器设置字段，使查询结果可通过 MCP 重新提交；事务预检拒绝畸形操作和选择器，诊断不再字符串化调用方值。
- core：按生成的正式契约逐字段校验事务快照载荷，在应用前拒绝结构不合法的输入。
- tests：缩小 MCP 设置往返 fixture 并复用已编译校验器；按实际锁释放状态等待空闲文件会话过期，稳定 Windows 回归验证。

- core：二进制封包按所属组件的控制器索引写入 ComboBox 组件实例的 `selectionController` 绑定，不再固定写 `-1`，解码后的绑定在重写和 UAM 往返后得以保留。

- backend：允许 Windows 进程身份探针在有界时间内冷启动；探针不可用时以未验证身份取锁而不是拒绝打开，PID 存活期间保留此类锁。

- core：完整保留 Label 二进制输入设置及 UAM 往返，区分 null 与空字符串；不支持的 XML 转换在写入前拒绝。Label UAM 使用 inputSettings 替代仅含 prompt 的字段。同步冻结依赖锁文件。

- mcp：失败工具调用的文本增加有界错误消息和嵌套诊断码，使不展示结构化错误的客户端能够准确汇报阻塞原因。

- 开发与 CI：强制格式检查，Node 22/24 与 Ubuntu/Windows 测试矩阵覆盖 main/next；测试入口先构建且不在测试中重建共享产物，新增覆盖率门槛。发布构建校验与写权限分离，验证双语日志并复用精确 tarball，文档部署等待对应提交 CI 成功，Actions 固定 SHA。

- core：统一 Button/Label 扩展实例读写，保留 Button 控制器、页面、选中状态和 Label prompt；组件总是按目标字符串表重新编码，资源文件名与排序使用正式属性，源路径仅存于读取上下文。
- core：收紧属性访问器与 XML 协议表类型，根入口完整重导出 UAM；协议 I/O 提供结构化错误，投影失败返回 `projection_failed` 并保留操作定位，文件存在检查不再吞掉访问错误。
- cli、functions：未知发布包名返回失败；增加 `--no-plugins`，CLI 工程定位复用 Backend；Node 图像校验、恢复解码与画布限制为 16,777,216 像素。

- core：发布组件 child 列表中的 Group 一律解码为高级 Group，二进制读→写→读不再丢失布局 Group。
- cli：运行时依赖 core 与 functions，不再在 Backend 的副本之外打包私有副本。
- workspace、functions、cli：根目录 sharp 仅作为开发依赖；Functions/CLI 的可选 sharp 范围限定为 `>=0.33.0 <0.35.0`。发布包排除 TypeScript 源码副本，CLI 启动器在当前进程导入入口。
- mcp：按需编译工具契约并缓存，启动与初始化不转换全部 schema；工具发现按需生成并缓存精确 JSON schema，保留 Host 策略和 SDK 动态工具管理。
- backend：根入口与 `/node` 入口在 ESM、CJS 各自格式内共享运行时与类身份；CJS 公共辅助代码独立分块，根入口不会间接加载 Node 桥接。
- backend：Node 按文件身份规范化大小写别名后精确比较；浏览器存储显式声明大小写规则，默认采用 OPFS 的区分大小写语义。
- backend、mcp：空的 `allowedProjectRoots` 列表不允许任何工程；`OPENFAIRYGUI_ALLOWED_PROJECT_ROOTS` 已设置但未列出目录时，stdio 拒绝启动。
- backend：`project_open_failed` 带 `reason`，区分路径不存在、多个工程文件、非工程文件、符号链接、无法访问和无法读取。
- backend：原子发布完整 Node 锁元数据，使用操作系统进程创建身份识别 PID 复用，以进程票据串行化并发回收、获取与释放。
- backend：仅暂存工程文件、设置与资源，保留无关目录且不移动项目根；失败回滚受控条目，提交成功但备份清理失败时返回 `save_backup_retained`。
- mcp：`validate_session`、`get_project_outline`、`get_events` 的响应上限为 16 MiB；未处理的工具失败连同 requestId 写入 stderr。

新功能：

- backend：`maxSessions` 默认限制 32 个会话；`idleSessionTimeoutMs` 默认 30 分钟后回收干净空闲会话，0 禁用回收，保留脏会话和忙碌会话。能力 schema 版本为 15。

破坏性变更：

- core：`BinaryReader` / `BinaryWriter` 从 `/project-io` 导入；`ReaderContext` 不再公开。移除原始组件切片复用及协议字段的 extras 回退。

- backend：`BackendFileSystem.runProjectWriteTransaction` 需返回 `ProjectWriteTransactionResult`；宿主返回 `{}`，无法删除旧工程副本时在 `retainedBackupPaths` 中列出。

## v0.6.x

### v0.6.3（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.6.3)）

缺陷修复：

- core：通过正式可选字段和引用校验，在 UAM 转换、二进制往返及工程写回中保留组件实例与派生组件的分页控制器。
- core：统一规范化动画和尺寸 Gear 的可选字段，避免合法的紧凑值阻止工程保存。修复 [#152](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/152)。

其他：

- backend、docs：重新生成公开 schema 和随包文档；补充保存重开与二进制回归覆盖，验证 LayaBox 保存和发布成功，同步双语写回说明。

### v0.6.2（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.6.2)）

缺陷修复：

- core：通过正式可选字段及校验，在 UAM 提升、规范化和物化过程中保留组件实例的 `fileName` 提示。
- core：未配置描边颜色时，Color Gear 值不再追加尾逗号，并统一规范化显式空描边字段。受支持工程在编辑、保存及重开后保持完整 UAM 保真度。修复 [#149](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/149)。

其他：

- backend、docs：重新生成公开 schema 和随包文档，新增七个往返及保存回归案例，同步双语工程写回说明。

### v0.6.1（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.6.1)）

其他：

- core：使用具体 XML 序列化类型，分离文本、列表、组件实例和行为写入，同时保留默认值及节点顺序。
- core：目标校验和实际写入共用包输出计划；分离工程发现、包描述、资源加载和组件 XML 值校验。
- core、functions：通过显式上下文向外部资源、图集和二进制编码传递本次发布的资源选择、有效 ID 与文件名。独立 BinaryWriter 不再读取前次发布遗留的选择；覆盖 Document 顺序复用，不承诺并发发布安全。
- functions：分离代码生成设置、模型、渲染和文件输出，保留生成内容与清理顺序。
- core：全项目校验和事务预检共享文本、图片/MovieClip 与组件实例属性规则，保留诊断、默认值及失败输入不变性。
- workspace、docs：扩充重复发布、文件系统失败与属性快照回归覆盖，同步双语架构、示例和随包文档。

### v0.6.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.6.0)）

缺陷修复：

- backend：在异步写入前预占物化目标，排队前复制请求值，拒绝已加锁会话改绑，并在锁释放失败时保留会话。Node 锁元数据读取失败或所有权不匹配时，不再误报关闭成功。
- backend：提交和回滚均失败时，如实报告磁盘状态不确定及保留的恢复目录；分别打包的公开入口也能识别事务结果。
- core：保留仅大小写变化的源文件重命名、全部受支持工程类型及零 pivot 的 anchor；在任何文件写入前拒绝无效资源排序提示。独立持有嵌套 Gear 值与资源元数据，避免共享调用方引用。
- core：目录枚举失败保持不完整状态，支持未提供 stat 的文件/目录混合枚举适配器，并限制二进制读取不得越过传入视图或字符串表边界。
- functions：重复图集发布保持确定性并清理失败尝试的新增节点；根据稳定图片 ID 生成无冲突的恢复字形文件名。

其他：

- backend：集中会话所有权与操作队列，将持久化职责从编辑服务分离，并简化缓存刷新。
- core、functions：共享显示属性更新规则，拆分 XML 与恢复职责，并通过 Core typed image write hints 控制恢复资源顺序。
- workspace、docs：按职责拆分契约生成器，扩充故障注入和安装包消费者验证，同步双语契约、架构与使用指南。

破坏性变更：

- backend、mcp：Backend 契约版本为 `3.0.0`，能力 schema 版本为 `12`。`refreshCache` 同步返回快照；移除 `getJob`、`listJobs`、`cancelJob` 及对应 MCP 接口。宿主需更新能力发现与缓存刷新接入。
- core：自定义文件系统适配器必须区分可选目录不存在（`ENOENT` / `NotFoundError`）与读取失败。未提供 `stat` 时，混合条目目录探测必须以 `ENOTDIR` / `TypeMismatchError` 表示普通文件。

## v0.5.x

### v0.5.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.5.0)）

本正式版包含 `0.5.0-alpha.1` 至 `0.5.0-alpha.4` 的全部变更。

新功能：

- backend、mcp：新增当前已提交公开 UAM 模型与主资源字节的有界读取，返回独立副本、校验 revision 并如实保留源读取诊断。能力 schema 版本为 11。
- mcp：新增按工具声明失败 schema 的 Host 策略、单次 Backend 委托和公开初始化 instructions。Host 失败保留结构化详情，不扩大 Backend 契约。
- examples、docs：新增奖励面板状态、布局与入场动画、可复用奖励卡生成的可执行 Agent 流程，通过 SDK/MCP 验证保存与独立回读。

缺陷修复：

- core：在 UAM 与工程 XML 往返中保留缺省 Gear 默认值和组件实例控制器覆盖。
- functions：发布时包含位图字体纹理和字形图片，统一解析源字体路径，并将外部字体编码为字体名而不发布其源资源。
- functions：展开发布和代码生成路径中的工程变量，将中文标识符转写为拼音，并避免生成的类名与成员名冲突。
- backend：允许预览修复已有失效引用的事务，同时验证预览结果。
- mcp：恢复 SDK 原生 Host 工具发现及注册生命周期变更；按 schema 识别 JSON 字节数组，并执行合计 8 MiB 的输入字节限制。

其他：

- core、functions、backend：统一公共 XML 状态、Loader3D 属性赋值和保存成功后的收尾逻辑，分离恢复流程的字体准备逻辑，并删除未使用的资源过滤代码。
- workspace：移除消费者辅助函数对运行入口的依赖，在 PR 环境之外要求快速检查提供明确比较基准，并避免本地完整验证中重复的构建和契约检查。
- docs：同步双语协议、架构与验证指引，集中 Agent 接入流程，并将示例与安装指南更新到正式版 `0.5.0`。

破坏性变更：

- core、backend：所有带值 UAM Gear 的默认值均可为 `null`，以保留对象初始值；消费者需要在 Look、Size、Color、Animation 和 FontSize Gear 中处理该情况。Backend 契约版本为 `2.0.0-p3`。

### v0.5.0-alpha.4（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.5.0-alpha.4)）

缺陷修复：

- core：在 UAM 与工程 XML 往返中保留缺省 Gear 默认值和组件实例控制器覆盖。
- functions：发布时包含位图字体纹理和字形图片，统一解析源字体路径，并将外部字体编码为字体名而不发布其源资源。
- functions：展开发布和代码生成路径中的工程变量，将中文标识符转写为拼音，并避免生成的类名与成员名冲突。
- backend、mcp：允许预览修复已有失效引用的事务，同时验证预览结果；按 schema 识别 JSON 字节数组，并执行合计 8 MiB 的输入字节限制。

其他：

- core、functions、backend：统一公共 XML 状态和 Loader3D 属性赋值，删除未使用的资源过滤代码，分离恢复流程的字体准备逻辑，并复用保存成功后的收尾逻辑。
- workspace：移除消费者辅助函数对运行入口的反向依赖，扩充回归验证，并同步双语协议与架构文档。

破坏性变更：

- core、backend：所有带值 UAM Gear 的默认值均可为 `null`，以保留对象初始值；消费者需要在 Look、Size、Color、Animation 和 FontSize Gear 中处理该情况。Backend 契约版本为 `2.0.0-p3`。

### v0.5.0-alpha.3（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.5.0-alpha.3)）

新功能：

- examples、docs：新增奖励面板状态、布局与入场动画、可复用奖励卡生成三个可执行 Agent 编辑流程，通过 SDK/MCP 消费者验证保存与独立回读。

其他：

- workspace：在 PR 环境之外要求快速检查提供 PR 比较基准，预览计划不执行检查，并移除本地完整验证中重复的工作区构建与契约检查。
- docs：按四种常用场景组织验证入口，同步双语接入与开发指南，并在 PR 模板中记录符合改动范围的检查。

### v0.5.0-alpha.2（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.5.0-alpha.2)）

新功能：

- mcp：新增按工具声明失败 schema 的 Host 策略、单次 Backend 委托和公开初始化 instructions。Host 失败保留结构化详情，不扩大 Backend 契约。[#138](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/138)

缺陷修复：

- mcp：恢复 SDK 原生工具发现，包含连接前后注册的 Host 工具及公开注册句柄的生命周期变更，同时保留紧凑契约 schema。

其他：

- workspace：通过 SDK 集成测试与隔离 tarball 消费者验证 Host 组合、审批后真实写入、instructions 和随包文档。
- docs：精简双语 README，将 Agent 接入流程集中到快速开始指南。

### v0.5.0-alpha.1（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.5.0-alpha.1)）

新功能：

- backend、mcp：新增当前已提交公开 UAM 模型与单资源主文件字节的有界读取，返回独立副本、校验编辑 revision 并如实保留源读取诊断。能力 schema 版本为 11。[#136](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/136)

其他：

- workspace：通过安装后的 SDK 与 stdio MCP 消费者验证未保存模型及资源字节读取，覆盖陈旧 revision 拒绝和源文件保持不变，并同步公开方法目录文档。

## v0.4.x

### v0.4.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.4.0)）

新功能：

- backend、mcp：新增绑定 revision 且与会话隔离的工程/包设置与实体属性查询，采用固定投影、显式响应预算与 selector 错误；能力 schema 版本为 10。
- backend、mcp：通过现有异步事务入口在隔离快照上执行并丢弃预演结果，保留诊断且不改变会话或磁盘；预演不预留 revision，也不保证保存成功。
- cli：新增 `inspect --json`，复用现有检查报告且不混入终端日志。
- mcp：提供从 Core 类型生成的操作 schema 与目录资源，按 Backend 方法生成精确输入/输出，并对资源快照的 JSON 字节进行显式转换。

修复：

- core：保留图片校验 Worker 在公开入口被打包消费时的消息监听器初始化。
- core：按发布后的子节点列表计算关联索引，保留动效和 Gear 的合法零值，并拒绝同节点重复 Gear 类型。
- core：正式建模 XY Gear 的百分比坐标；Text/Icon Gear 保留空值、`-` 和包含 `|` 的字符串，无法无损写入工程 XML 的每页分隔符在写入前明确拒绝。
- functions：发布依赖与图集扫描读取正式 Gear 按页值，组件出场/退场音效进入资源闭包。

其他：

- workspace：加入可复现开发指引、固定 fixture 校验、只读环境诊断、变更影响测试选择与统一质量入口，并在 PR 中检查文档构建、指令链接和双语记录结构。
- workspace：发布前在隔离的生产消费者中验证五包 tarball，覆盖导出、ESM/CJS 类型、浏览器打包、CLI/MCP，以及与文档共享的可运行 inspect/validate 和 revision-checked edit/save 示例。
- workspace：从正式 TypeScript 类型生成契约快照与双语目录，在仓库和文档检查中拒绝方法映射遗漏及生成物漂移。

破坏性变更：

- workspace：最低要求 Node.js 22，停止支持 Node 20。CI、文档部署和发布流程统一使用 Node 22，保留 Linux/Windows 消费者检查。
- mcp：拒绝封闭契约对象的未知字段和无效嵌套 payload。移除共享的 `OPENFAIRYGUI_BACKEND_TOOL_OUTPUT_SCHEMA` 导出，改用各工具定义的精确 `outputSchema`。
- core、backend：XY/Text/Icon Gear 默认值允许 `null` 表示未覆盖，Backend 契约版本为 `2.0.0-p2`。纯内存会话保存或物化需要宿主显式绑定存储或提供文件系统，路径标签不再自动取得 runtime 文件系统能力。

## v0.3.x

### v0.3.1（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.1)）

修复：

- core：收紧二进制与 XML 信任边界，加入解压资源预算、数值范围校验和安全 XML 转义，并将位图字体 glyph ID 按无符号 16 位协议读写。
- backend,mcp：加入工程根目录白名单与真实路径 containment、打开前全树符号链接拒绝、陈旧锁恢复、唯一会话 ID、原子工程保存、有界 MCP 入参以及稳定且不泄漏内部信息的错误封装。
- functions：统一结构化 SVG 安全校验，使声明的插件在加载或 hook 失败时默认中止发布，并对显式 Node 输出目录采用可回滚的目录切换。

其他：

- workspace：统一要求 Node.js 20 及以上，扩展 Node 20/22/24 CI、跨平台清理与 lint 覆盖，并记录公开 API 稳定性边界和发布事务限制。

从 `v0.3.0-alpha.1` 到 `v0.3.0-alpha.4` 的预发布版本统一归入下方正式版记录。`v0.3.0` 同时包含截至 `v0.2.6` 的全部稳定版修复。

### v0.3.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.0)）

新功能：

- functions,cli：新增工程验证工作流，提供 `valid`、`invalid`、`incomplete` 结果、桌面编辑器兼容的几何校验、诊断信息与 JSON 输出。[#96](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/96) [#99](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/99) [#101](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/101)
- mcp：新增 `openfairygui_backend_get_project_outline`，用于获取与 revision 绑定的精简工程结构。[#93](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/93)

修复：

- core：在 UAM lift/materialize 与工程 XML 往返过程中保留跨包图片的 `packageId`，并允许标准 SVG namespace，同时继续拒绝外部或可执行脚本的 SVG 来源。[#124](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/124)

### v0.3.0-alpha.4（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.0-alpha.4)）

新功能：

- functions,cli：验证流程拒绝无效工程值，不再把严格校验失败的工程报告为可安全使用。[#101](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/101)

### v0.3.0-alpha.3（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.0-alpha.3)）

新功能：

- functions,cli：报告与 FairyGUI 桌面编辑器有符号 32 位整数几何范围不兼容的工程值。[#99](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/99)

修复：

- core：工程 XML 的整数几何字段统一向零截断，并拒绝非有限值和越界值。[#98](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/98)

其他：

- docs：加入项目 Logo、双语文档和修正后的 API 链接。[#94](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/94) [#95](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/95)

### v0.3.0-alpha.2（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.0-alpha.2)）

新功能：

- functions,cli：新增工程验证工作流，提供 `valid`、`invalid`、`incomplete` 状态、诊断信息与 JSON 输出。[#96](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/96)

### v0.3.0-alpha.1（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.3.0-alpha.1)）

新功能：

- mcp：新增 `openfairygui_backend_get_project_outline`，用于获取与 revision 绑定的精简工程结构，不返回源文件字节或完整属性数据。[#93](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/93)

## v0.2.x

从 `v0.2.0-alpha.0` 到 `v0.2.0-alpha.38` 的预发布版本统一归入下方正式版记录。

### v0.2.6（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.6)）

新功能：

- core：将 SWF 资源、controller page 备注、loader 错误标记和组件自定义扩展 ID 建模为正式的 Project XML、UAM 与二进制属性。[#121](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/121)

修复：

- core：将按钮按下效果、依布局变化的 List 默认值、Transition 帧率、属性覆盖、tile-grid 元数据、裁剪 sprite 原始尺寸及其余组件 XML 字段与编辑器和运行时协议对齐。[#121](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/121)
- functions：强制执行运行时支持的压缩、资源文件名、Layabox 图集旋转与 Cocos Creator 运行时导入规则。[#121](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/121)
- functions：发布时应用包排除列表、发布清空投影、包级图集设置、选中状态资源闭包与 Unity 分离 Alpha 输出。[#121](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/121)

其他：

- docs：补齐双语发布记录、当前版本状态、英文整数几何协议与公开包入口说明，并将双语 Changelog 同步纳入发布约束。[#120](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/120)
- docs：同步架构、编辑器发布设置与二进制封包协议文档，使其与修复后的实现保持一致。[#121](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/121)

### v0.2.5（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.5)）

新功能：

- core：将 controller 的 `alias`、`autoRadioGroupDepth` 与 `exported` 建模为正式属性，并在 Project XML、UAM 与 authoring API 中保留。[#117](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/117)

### v0.2.4（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.4)）

新功能：

- core,backend：新增 `setResourceFolderAtlas` 事务，按规范分支与路径更新资源文件夹的 source Atlas 槽位。[#115](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/115)

### v0.2.3（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.3)）

新功能：

- core：补齐 Image、MovieClip、List、内置组件实例与组件 authoring 元数据的 UAM、Project XML 和二进制往返契约。[#112](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/112)
- core,backend：支持 Tree 双击展开状态事务，并收紧 no-op 事务安全检查。[#113](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/113)

其他：

- docs：推荐基于 OpenFairyGUI 构建的 FairyGUI Editor Online，并明确 OpenFairyGUI 与 FairyGUI 品牌的非官方关系。[#111](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/111)

### v0.2.2（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.2)）

修复：

- cli,functions：`--project-type layabox` 使用安全的 Layabox 发布配置，不再沿用不兼容的 Unity 扩展名和旋转图集设置。[#103](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/103)

其他：

- docs：在 VitePress 官网中渲染 Mermaid 架构图。[#100](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/100)

### v0.2.1（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.1)）

修复：

- core：工程 XML 的整数几何字段统一向零截断，并拒绝非有限值和越界值。[#98](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/98)

其他：

- docs：加入项目 Logo、双语 Changelog、英文文档和修正后的 API 链接。[#94](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/94) [#95](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/95)

### v0.2.0（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.2.0)）

破坏性变更：

- core,functions：将运行时无关、Node.js 与 Web API 拆分为 `/node`、`/web`、`/uam`、`/project-io` 等明确的包入口。

新功能：

- core：新增 UAM 工程创作能力，支持包、组件、资源、显示对象、gear、控制器、动效和资源文件夹的原子事务。[#14](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/14) [#37](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/37) [#45](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/45) [#48](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/48)
- core：新增工程设置、包发布设置和包内分支生命周期事务。[#75](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/75) [#76](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/76) [#77](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/77)
- functions：新增发布插件与浏览器发布能力，明确支持持久化发布设置和 SVG 资源。[#2](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/2) [#4](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/4) [#78](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/78) [#85](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/85)
- backend,mcp：新增有状态工程会话、revision、保存与 materialization 流程、能力发现、CLI 集成和 MCP 适配层。

修复：

- core：在往返读写中保留 FairyGUI Project XML、组件、动效、属性覆盖和二进制包语义。[#10](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/10) [#11](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/11) [#13](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/13) [#86](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/86)
- core,functions：安全水合并发布 MovieClip JTA 元数据、尺寸、平滑设置、帧和纹理表。[#19](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/19) [#71](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/71) [#72](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/72) [#73](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/73)
- core：在提交事务前校验替换图片资源的字节内容。[#61](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/61)
- backend：保留浏览器存储保真路径，并在页面刷新后恢复被遗留的会话锁。[#88](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/88) [#89](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/89)

其他：

- 将文档官网发布至 [fairygui.dev](https://fairygui.dev/)，并增加项目赞助信息。[#42](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/42) [#44](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/44)
- 将五个公开包作为稳定版 `0.2.0` 发布，并提供确定性的版本元数据和浏览器安全的包入口。[#91](https://github.com/OpenFairyGUI/OpenFairyGUI/pull/91)

## v0.1.x

### v0.1.1（[发布页](https://github.com/OpenFairyGUI/OpenFairyGUI/releases/tag/v0.1.1)）

新功能：

- core：完善已发布工程的恢复能力，支持对齐属性、可恢复资源元数据、包含点号的资源名称和跨包引用。

其他：

- 稳定 npm 发布工作流和 workspace 依赖发布。

### v0.1.0（[标签](https://github.com/OpenFairyGUI/OpenFairyGUI/tree/v0.1.0)）

首个版本，提供 FairyGUI 工程与二进制包读写、文档变换、发布、已发布工程恢复和 `ofgui` CLI。
