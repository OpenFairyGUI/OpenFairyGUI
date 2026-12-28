# 契约事实源与操作查询

Core 的 `UamTransactionOperation` 与 UAM 模型拥有参数结构和事务语义；Backend 的公开方法签名拥有会话输入、结果和错误类型；CLI 拥有进程 JSON envelope，各 result 复用原工作流类型；MCP 只拥有工具元数据、JSON 传输转换及传输预算。

`pnpm contracts:generate` 使用仓库已有 TypeScript 编译器读取这些类型，生成 MCP 的结构 schema、operation catalog、契约快照和本页表格。MCP 复用已有 Zod 从 JSON Schema 创建校验器；Core 不依赖 Zod。`pnpm contracts:check` 只比较、不写文件，检查映射完整性和生成物漂移，已接入仓库自测与 `docs:check`。

## 读取当前会话模型与资源字节

需要消费当前完整 UAM 时，调用 `readSessionState({ sessionId, expectedRevision?, packageId? })`（传入 `packageId` 可按单包增量读取，避免全量序列化大型多包工程）；只需局部属性时使用下文的 `queryEntity`。完整读取返回本次调用时已提交状态的独立副本，包含 `project`、实际 `revision`、`dirty`、`lastSavedRevision`、`readComplete`、`readDiagnostics`、`uamFidelity`，以及在 `uamFidelity === 'unsupported'` 时提供的有界 `uamFidelityReport`。

`project` 直接派生自 Core 的公开 UAM 类型，只移除每个 asset resource 的正式 `sourceBytes` 字段，保留 `sourcePath`、组件完整内容及 Reader 保留的 JSON 扩展字段。不会按属性名递归删除扩展数据中的 `sourceBytes`。只有这份完整只读模型的输出 schema 允许未列名的对象字段；已列名字段仍保留正式类型，事务输入及现有查询契约不变。读取不重新验证引用、不规范化或修复工程，也不返回内部 Document、锁、文件系统、缓存或清理队列。

通过 `readResourceBytes({ sessionId, expectedRevision, selector: { packageId, resourceId } })` 获取单个 asset resource 已在会话中的主文件字节。返回实际 revision、selector 和独立 `Uint8Array`；MCP 在输入与 `structuredContent.backendResult` 输出中统一编码为 base64 字符串。不读取磁盘、不加载辅助文件、不补齐缺失字节；component 不提供此字节读取。

```ts
const state = runtime.readSessionState({ sessionId });
if (!state.ok) throw new Error(state.error.code);
const bytes = runtime.readResourceBytes({
  sessionId,
  expectedRevision: state.data.revision,
  selector: { packageId, resourceId },
});
if (!bytes.ok) throw new Error(bytes.error.code);
```

每次资源读取必须携带模型的 revision。`stale_read` 同时返回 `expectedRevision` 和 `actualRevision`；出现后丢弃这一轮未完成的模型/字节组合并重新读取，不能混用不同编辑 revision 的资源。读取不等待尚未提交的事务、不保留历史版本、不预留 revision。保存会更新公开 `sourcePath`、dirty 等状态，但不推进编辑 revision，因此相同 sessionId + revision 不代表永远相同的完整原始 UAM。

`readComplete` 与 `uamFidelity` 如实反映现有会话标记；纯内存会话即使未提供资源字节也可能是 `true` / `full`。当 `uamFidelity === 'unsupported'` 时，会话快照与 `readSessionState` 会附带 `uamFidelityReport`，说明失败原因（`incomplete_read`、`materialize_failed` 或 `round_trip_mismatch`）、可选错误摘要及最多 50 项按路径排序的差异明细（含行号与前后截断摘要）；对应的保存/物化失败也会在 `uam_fidelity_unsupported` 错误的 `fidelityReport` 与 `meta.diagnostics` 中返回同样信息。这些字段不证明字节齐全、可渲染或可保存。失效/关闭会话返回 `session_not_found`；其他拒绝使用 `session_read_failed.reason`：`invalid_query`、`not_found`、`ambiguous`、`unsupported_resource`、`bytes_unavailable`、`response_budget_exceeded` 或 `non_json_value`。失败不会截断数据为成功结果。

| 预算 | 上限 |
|---|---|
| `read.sessionState.limits` | 完整 `data` 的紧凑 JSON UTF-8 默认 4 MiB、深度 64、节点 500000（进程内宿主可通过 `BackendRuntimeOptions.sessionReadLimits` 调整，生效值由 `getCapabilities()` 声明）；克隆前检查 |
| `read.resourceBytes.maxBytes` | 单个主文件默认 1 MiB（进程内宿主可通过 `BackendRuntimeOptions.sessionReadLimits.resourceMaxBytes` 调整）；复制前检查，空字节数组可以读取 |
| 两个新 MCP 工具 | 每个完整 `CallToolResult` 序列化为 JSON 后为 16 MiB（含文本镜像与 structuredContent）；超限返回 `mcp_response_budget_exceeded`，不改变 Backend 预算或其他工具 |

仓库固定 fixture 的历史基线规模如下（字节；模型为 `readSessionState.data`，响应为早期完整文本 + 数字数组格式下的 `CallToolResult`，当前 base64 输出与短文本摘要更紧凑；请求 ID 长度等可造成小幅变化）。这决定了模型与资源分开读取的粒度；不是无限工程大小的承诺。

| 工程 | 模型 JSON | 模型 MCP 响应 | 最大主文件 | 该资源 MCP 响应 |
|---|---:|---:|---:|---:|
| FairyGUI-Experiments | 15357 | 33882 | 460259 | 3254840 |
| FairyGUI-layabox demo | 938862 | 2049115 | 254483 | 1818508 |
| FairyGUI-unity UIProject | 1173851 | 2561306 | 350200 | 2049424 |
| FairyGUI-Editor ui | 2717892 | 5935515 | 18048 | 114842 |

## CLI 机器输出

所有业务命令和 `docs` 子命令使用同一结构：成功为 `{schemaVersion:1,command,success:true,result}`；失败为 `{schemaVersion:1,command,success:false,error:{code,message},result?}`。`command` 是规范命令路径（如 `docs cat`），未知顶层命令为 `ofgui`。`validate` 无效/不完整和 `doctor` 错误/不完整仍在 `result` 保留完整报告；启动/读取异常没有伪造 result。

退出码统一为 0 成功、1 工作流失败、2 参数错误、3 验证不完整。`--json` 可位于命令前后；stdout 只有一个 JSON，普通日志进入 stderr。帮助和版本仍为文本。无 `--json` 时保留人类报告，使用同一退出码。

`packages/cli/src/contracts.ts` 是输出事实源。生成器提供全部命令路径（含 `ofgui`/`docs` 的解析失败）的 schema，`test:repo` 检查命令注册遗漏，消费者按生成 schema 校验真实输出。运行 `ofgui docs schema cli/validate --json` 或 `ofgui docs cat "cli/docs cat" --json` 读取自包含 schema；内容位于 envelope 的 `result.text`。MCP 对应 `openfairygui://docs/cli/{command}`，空格用 `%20` 编码。生成快照只收集类型，不增加 Backend 到 CLI 的运行时依赖。

## 查询精确参数

MCP `resources/list` 提供 `openfairygui://contracts/operations`，列出正式 operation 及对应 schema URI；使用 `resources/read` 读取 `openfairygui://contracts/operations/{kind}`，例如 `openfairygui://contracts/operations/addComponent`。单项 schema 包含它需要的全部 `$defs`，不需要仓库源码。

`tools/list` 的每个工具使用对应 Backend 方法的输入/输出 schema，不再共享宽泛的结果定义。工具 `_meta` 中的 `openfairygui/contractDigest`、operation catalog 和下表摘要对应同一份生成快照。参数或注解变化后，未更新快照或双语表格会使检查失败。

MCP 服务工厂暴露固定的 Backend 工具目录；输入发现声明使用已有 Zod 的 draft-07 `definitions` 与本地 `$ref` 复用重复结构，不展开整份事务子树；`tools/list` 输出 schema 使用保留方法错误码与宿主策略分支的精简信封，而调用继续使用完整生成的 Zod 校验器和预算检查。所有引用包含在单个 schema 内，无需网络解析。这是传输表达优化，不新增或省略字段；原始安装契约/单项操作文档仍提供 draft-2020-12 `$defs`。

`apply_transaction` / `preflight_transaction` 的工具说明给出以 `kind` 区分的最小 operation 示例，并指向上述 catalog 与单项 schema URI。按 `kind` 区分的联合校验失败时，MCP 只报告输入 `kind` 选中分支的问题，路径保持完整；operation 分支的问题消息附带 `openfairygui://contracts/operations/<kind>`。缺少或未知 `kind` 时只在 `…kind` 路径报告一个 `invalid_value` 问题，`values` 与消息列出全部有效 kind，operation 联合另附单项 schema URI 模板。其他联合保留 Zod 原始问题；`callOpenFairyGuiBackendTool` 直接调用抛出相同的问题列表。真实客户端的发现和执行检查见[Agent 评测](./agent-evaluations.md)。

## 查询当前实体

`queryEntity` / `openfairygui_backend_query_entity` 在现有只读服务中查询当前值，返回 `sessionId`、实际 `revision`、`target` 和 `entity`。例如：

```json
{
  "sessionId": "当前会话 ID",
  "target": {
    "kind": "displayNode",
    "selector": { "packageId": "pkg001", "componentResourceId": "cmp001", "displayNodeId": "n1" }
  }
}
```

只提供固定的属性投影，不接受任意字段表达式；支持的类型由 `read.entityQuery.kinds` 声明：

| target.kind | 正式 selector | entity.properties |
|---|---|---|
| `project` | 不传 selector，target 仅为 `{ "kind": "project" }` | `projectId` 和完整工程 `settings` |
| `package` | `packageId` | 包 `id`、`name` 和完整 `settings`（`compressPNG`、`jpegQuality`、`publish`） |
| `resource` | `packageId`、`resourceId` | 资源身份、名称、路径、导出/收藏/分支，以及存在的文件名、尺寸、image/movieClip/font（`UamFontResourceProperties`）/skeleton（`UamSkeletonResourceProperties`）强类型属性；不含 source bytes、sourcePath、任意 metadata 或组件内容 |
| `component` | `packageId`、`componentResourceId` | 组件 `size`、`properties`、`customData` 及根 `relations`（若存在）；不展开 displayList、controllers、transitions |
| `displayNode` | `packageId`、`componentResourceId`、`displayNodeId` | 正式 UAM 节点属性（含已建模的引用、relations、gears） |
| `controller` | `packageId`、`componentResourceId`、`controllerName` | 完整 `UamControllerModel`，含当前选择、初始页设置、pages（ID/名称/备注）和 actions |
| `transition` | `packageId`、`componentResourceId`、`transitionName` | 完整 `UamTransitionModel`，含播放设置、fps 和有序 items（目标引用、起止值等） |

`updateProjectSettings` 和 `updatePackageSettings` 都替换完整设置快照。先查询对应的 `project` 或 `package`，复制 `entity.properties.settings`，仅修改请求字段，保留其余嵌套设置和可选字段；将完整 `settings` 与查询得到的 revision 一起提交。包设置还需使用原 `packageId` selector。出现 `stale_write` 后重新查询并规划，避免用旧快照覆盖其他编辑。设置查询与其他实体共享相同的响应预算。

查询不改变工程、revision 或 dirty 状态，返回对象与会话深度隔离。selector 不猜测、不按名称模糊匹配：控制器和动画使用组件范围内区分大小写的精确名称，不虚构 ID；不同组件中的同名对象不冲突。结构不正确、目标不存在或指定范围内身份不唯一时返回 `entity_query_failed`，`reason` 分别为 `invalid_query`、`not_found`、`ambiguous`；关闭或失效会话返回 `session_not_found`。

`updateController` 和 `updateTransition` 接收完整快照，而非局部 patch。复制查询的 `entity.properties`，仅修改请求字段；保留页面 ID、顺序、备注、actions、动画 items 顺序及目标引用，使用原 selector 和查询 revision 提交。事务更新保留未修改页面备注及动画在组件内的顺序。出现 stale_write 后重新查询、重新规划完整快照，不盲目替换 revision。读取成功不代表引用有效；预演与正式校验仍独立执行。gears 已随 displayNode 返回，不需要独立查询工具。

相比之下，`setDisplayNodeProps` 的子属性块（如 `textProperties`、`textInputProperties`、`imageProperties`、`movieClipProperties`、`graphProperties`、`groupProperties`、`loaderProperties`、`listProperties`、`loader3DProperties`、`componentInstanceProperties`）、`setComponentProps.props.properties`、`setImageResourceProps.props` 以及 `setSkeletonResourceProps.props` 均支持局部 patch：只传入待修改字段即可与节点/组件/资源当前值合并并重新校验跨字段不变量，保留未提及的兄弟字段；空对象、不匹配的 `extensionType` 或该节点类型不支持的字段仍会被预检拒绝。

动画 item 的 `startValue` / `endValue` 沿用 Core 的 `unknown[]`，查询不会猜测动作类型或强制数值化。当前 XML 读取器将 CSV 值读为字符串数组；例如数值 `[120, 64]` 写入后回读为 `["120", "64"]`。修改时保留未授权字段的原始表示，验收按正式保存回读结果比较。

`data` 的紧凑 JSON UTF-8 大小不得超过 262144 字节，遍历深度不得超过 32，节点数不得超过 100000；边界已在 `read.entityQuery.limits` 中声明。不截断属性：超限返回 `response_budget_exceeded`，非 JSON 值返回 `non_json_value`，均位于 `entity_query_failed.reason`。预算在克隆前检查，MCP envelope 和文本副本不计入此数据预算。

### 组件内按属性筛选显示节点

需要在一个组件内按已建模属性定位候选显示节点（例如区分多个同名节点）时，调用 `queryDisplayNodes` / `openfairygui_backend_query_display_nodes`，传入 `{ sessionId, selector: { packageId, componentResourceId }, filter?, limit? }`。`filter` 支持的已建模字段在 `read.displayNodeQuery.filterFields` 中声明：`kind`、`name`、`nameContains`、`text`、`textContains`、`title`、`titleContains`、`group`、`resourceId`、`url`、`visible`、`locked`、`touchable`、`hasGears`、`hasRelations`（所有传入条件按逻辑与匹配；省略或空对象返回该组件的全部节点）。

返回结果绑定当前 `revision`，包含 `totalMatched`、`truncated` 以及按 `displayList` 顺序排列的候选摘要 `nodes`（精确 `id`、`name`、`kind`、`index`、`position`、`size`、`visible`、`locked`、`touchable`、`gearCount`、`relationCount`，以及适用的 `group`/`text`/`title`/`resource`/`url`）。默认 `limit` 为 50，上限 200；超过 `limit` 时 `truncated` 为 `true`，但仍不静默截断字段内容。响应数据受 `read.displayNodeQuery.limits`（262144 UTF-8 字节、深度 32、节点 100000）约束，无效查询、目标组件不存在/冲突或超预算复用 `entity_query_failed`；匹配 0 项返回 `ok: true` 与空数组。后续预演与事务提交仍必须使用精确的 `displayNodeId` selector，需要完整 gears/relations 或扩展字段时继续调用 `queryEntity`。

### 查询资源入向引用

需要列出工程内所有指向某个资源的引用位置（例如在重复资源合并前预览影响面，或为精确 Undo 记录受影响路径）时，调用 `queryResourceReferences` / `openfairygui_backend_query_resource_references`，传入 `{ sessionId, selector: { packageId, resourceId }, expectedRevision?, cursor?, limit? }`。默认 `limit` 为 500，上限 2000，单页响应受 `read.resourceReferences.limits`（262144 UTF-8 字节、深度 32、节点 100000）约束，且在 `read.resourceReferences.pagination` 声明 revision 绑定游标分页能力。

当结果超过单页数量时，`truncated` 为 `true` 并返回不透明 `nextCursor`。继续翻页时必须同时传入 `cursor: nextCursor` 与上一页对应的 `expectedRevision`；若省略 `expectedRevision`、游标格式非法/越界或指向其他目标资源，返回 `entity_query_failed`（`reason: 'invalid_query'`）；若会话已发生变更导致 revision 不匹配，返回 `stale_read`（需重新从首页查询）。

返回结果绑定当前 `revision`，包含 `target`、`totalMatched`、`truncated`、可选 `nextCursor`、有序 `references`（每项含确定性 `path`、`kind`、所属包/资源/节点 ID、`samePackageOnly`、`allowedKinds`、`rawValue`、`retargetable` 及可选 `unsupportedReason`）以及 `uninspectedBitmapFonts`（同包内缺少已水合 `.fnt` 源字节、无法检查字形 `img=` 的位图字体列表）。`references[].path`（包括同包文本 `.fnt` 的 `sourceBytes.line[lineIndex].img` 字形路径）可直接传入 `retargetResourceReferences.paths` 做精确子集重指向或无损 Undo。

## 预演一次事务

`preflightTransaction` / `openfairygui_backend_preflight_transaction` 接受与 `applyTransaction` 相同的 `{ sessionId, expectedRevision, operations, noopPolicy? }`。它不是仅查询支持范围：Backend 的 `AuthoringService` 在现有会话排他队列中检查 revision，深度复制工程和源字节，再调用正式的 `applyUamTransactionAppAsync`，执行后丢弃新工程。

成功返回 `ok: true`，`data` 包含 `sessionId`、`baseRevision`、`projectedRevision`（正式 apply 后的 revision，未预留）、`mode: 'execute-and-discard'`、`impact` 和 `persistence`；失败保留正式事务的 `error.code`、`stage`、operation 定位及 `meta.diagnostics`。当前基准见 `meta.revision`；失效或关闭会话返回 `session_not_found`，revision 不匹配返回 `stale_write`。输入参数在排队前复制，SharedArrayBuffer 支撑的字节也会脱离共享内存。

成功和失败都不改变 authoritative 工程、revision、dirty 或待清理文件记录，也不写入磁盘。

`impact.entities` 比较当前与预演后的正式 UAM：每项包含精确 `target`、`change`（added/removed/updated）和变更的顶层 `fields`，不返回属性值或源字节。包与工程有各自 target；子集合在父实体上比较 ID/名称顺序，节点、控制器、动画分别比较自身属性。正式执行产生的引用补全/重写也会列出，不只照抄输入 selector。

`impact.files` 使用正式 ProjectWriter 在内存中分别序列化两份 UAM，再比较文件内容及空目录，返回工程相对 `path`、`kind` 和 `change`。它只表示当前 revision 到预演结果的模型差异，不是自上次保存以来的累计 dirty 差异，也不是磁盘清单、实际写入列表或删除授权；实际 `saveSession` 在已同步存储基线时按基线差异仅落盘脏文件（`force: true` 或未同步基线时全量写出），按路径策略清理受控文件，并在成功结果中返回适配器路径格式的 `writtenPaths` 与文件级 `deletedPaths`（不含 `rmdir` 目录）。

事务前的已有快照允许含待修复的无效引用，其物化只用于内存比较；事务后的快照仍严格校验。Core `materializeUamProject` 默认校验，显式 `{ validate: false }` 仅供检查无效快照。`writeProjectFromUam`、Backend Save 和 Materialize 不跳过校验。无法表示或序列化的快照仍返回 `projection_failed`。

默认 `noopPolicy: 'error'` 下，`persistence.requiredAfterApply` 为 `true`（空批次 apply 也会增加 revision 并标 dirty）；传入 `noopPolicy: 'ignore'` 时，若整批操作无任何模型变更，`projectedRevision` 等于 `baseRevision`，正式 `applyTransaction` 保持原 `dirty` 状态且不递增 `revision`，`persistence.requiredAfterApply` 反映会话当前的 `dirty` 状态。已有存储会话建议 `saveSession`；只有运行时适配器的内存会话需宿主显式指定 `materializeSession.storage`；缺少适配器或 UAM fidelity 不支持时为 `host-action`。`writeVerified` 始终 false。两份内存序列化失败返回 `transaction_preview_failed.reason: projection_failed`；完整摘要超过 2000 项或 `data` 紧凑 JSON 超过 262144 UTF-8 字节时返回 `response_budget_exceeded`，不截断、不伪造成功。

推荐工作流：outline 发现 ID → queryEntity 读取当前属性与 revision → preflightTransaction 预演 → applyTransaction 提交相同批次 → validateSession 检查当前工程 → saveSession 保存。完整可运行代码见[带 revision 的修改、保存与回读](./examples.md#带-revision-的修改、保存与回读)。

预演不预留 revision，不证明后续 apply/save 或发布一定成功。正式 apply 必须再次提交 `expectedRevision`；期间若有编辑，应重新查询并规划，不能把旧预演当作授权凭证。预演复用当前事务执行路径，不额外执行工程保存、文件权限/目标校验或发布检查；缺少文件系统的内存会话也可以预演。

能力通过 `authoring.preflightTransaction` 声明为 `mode: 'execute-and-discard'`、`reservesRevision: false`、`impact: 'model-diff'` 和摘要 `limits`；宿主通过 `BackendRuntimeOptions.componentExtensions` 注册的自定义组件扩展在 `authoring.componentExtensions` 只读暴露。`read.entityQuery.kinds` 声明七类实体查询，`read.resourceReferences` 声明资源入向引用查询限额，并包含完整正式[诊断恢复指引](./diagnostics.md)；当前契约与能力 schema 版本以 `getCapabilities` 返回值为准。

## 传输与语义边界

- Core 中的二进制仍是 `Uint8Array`。MCP 的正式输入与输出二进制字段统一使用 base64 字符串，通过生成的字段路径显式转换与还原；`replaceResourceBytes`、资源/包快照和导入工程使用同一转换。扩展 JSON 中同名的 `sourceBytes` 不会被改写。
- MCP 不接受宿主对象：`openProjectSession.storage`、`saveSession.fileSystem`、`materializeSession.storage/fileSystem/targetPath` 不在工具输入中。宿主注入继续通过 Backend API 完成。
- 结构 schema 保留正式类型声明的开放字段，例如扩展设置、资源 metadata 和部分动态值；它们不是凭空补齐的协议。未知的封闭对象字段会被拒绝，不静默丢弃。
- 同类型定长元组（例如四个数值的 `scale9Grid` / `cornerRadius`）生成单一 `items` schema，并保留相等的 `minItems` / `maxItems`；MCP 工具发现无需解析位置数组，元素类型和固定长度约束不变。不同类型的位置元组仍保留逐位置约束。
- 输入继续受批次上限（1–1000）、revision 整数、selector 长度及总节点/深度/字符串预算约束。通用预算为深度 32、节点 100000、单个数组/对象 10000 项、单个字符串 1000000 字符、键长 256。仅生成契约声明的字节路径接受合法 base64 字符串（绕过通用 1000000 字符上限）；所有字节字段解码后合计最多 8 MiB。任意 metadata 中同名字节字段不获此豁免。schema 中的单字段限制不覆盖总预算。
- schema 不替代 Core 的引用、资源内容、字段适用性和合法批次检查；校验成功不表示事务可执行或保存会成功。MCP 不增加第二套事务内核，预演也只映射 Backend 的正式入口。
- 同一契约快照还生成 Core 的载荷结构表（`packages/core/src/uam/generated/operation-payload-schema.ts`），因此直接调用 SDK 的事务与 MCP 接受相同的快照结构；传输上限只属于 MCP。
- 方法专属结果保留 Backend 的错误分类；适配层抛出的未处理错误使用 `backend_unhandled_error`，不暴露内部异常详情。响应预算及诊断修复策略不由结构 schema 承诺。
- MCP 工厂的 `toolPolicies` 可为指定工具声明 Host `failureSchema`、`beforeCall` 检查和单调收窄的 `requiredFields`（将已有可选入参在 `tools/list` schema 与运行期同步收紧为必填，禁止虚构或放宽字段）；`createOpenFairyGuiMcpServer` 还支持 `stripClientMetadataKeys` 与 `beforeValidate` 在输入校验前清理宿主透传的客户端元数据。`beforeCall` 检查在输入校验后收到独立的 wire 参数副本；返回 `undefined` 以原参数调用 Backend 一次，返回已声明的 `ok: false` 分支则停止。Host 失败同样受工具响应预算约束；Backend 返回值始终按正式 schema 校验。SDK 动态发现包含后注册的 Host 工具及对应策略的输出扩展，`openfairygui/hostPolicy` 元数据标识策略；固定契约摘要和随包语料仅描述 Backend 分支。
- 宿主专用的脏差异摘要、组件级回退与保存（`revertComponent` / `revertBackendSessionComponent`、`saveComponents` / `saveBackendSessionComponents`）、异步 SHA-256 摘要列表、批量字节读取和磁盘路径解析统一通过 `createBackendHostController(runtime)`（根入口，browser-safe）、`createNodeBackendHostController(runtime)`（`@openfairygui/backend/node`）及 `BackendRuntimeOptions.onMethodCall` 钩子提供，不扩展 `BackendRuntime` 的正式协议方法集合。

## 当前生成目录

下表只摘要顶层参数；嵌套字段和具体结果请读取对应 schema。SHA-256 变化表示生成契约发生变化，不等同于包版本号。

<!-- contracts:start -->
SHA-256: `02cd281048409dd2aa34a7b25ff8def28f2a7de471d0d18ab3abbed45d6718f5`

| 操作 | 参数（`?` 表示可选） |
|---|---|
| `updateProjectSettings` | `settings`, `opId?` |
| `setProjectType` | `projectType`, `opId?` |
| `updatePackageSettings` | `selector`, `settings`, `opId?` |
| `renameResource` | `selector`, `newName`, `opId?` |
| `moveResource` | `selector`, `toPath`, `opId?` |
| `moveResourceToPackage` | `selector`, `toPackageId`, `toPath?`, `toIndex?`, `opId?` |
| `setResourceBranchOverride` | `selector`, `branch`, `overrideResourceId`, `detachTo?`, `removeOverride?`, `opId?` |
| `setResourceFavorite` | `selector`, `favorite`, `opId?` |
| `setResourceFolderFavorite` | `selector`, `favorite`, `opId?` |
| `setResourceFolderAtlas` | `selector`, `atlas`, `opId?` |
| `setResourceExported` | `selector`, `exported`, `opId?` |
| `addResourceFolder` | `selector`, `path`, `branch?`, `favorite?`, `atlas?`, `opId?` |
| `renameResourceFolder` | `selector`, `newName`, `opId?` |
| `moveResourceFolder` | `selector`, `toPath`, `opId?` |
| `removeResourceFolder` | `selector`, `recursive?`, `opId?` |
| `setImageResourceProps` | `selector`, `props`, `opId?` |
| `setMovieClipResourceProps` | `selector`, `props`, `opId?` |
| `setFontResourceProps` | `selector`, `props`, `opId?` |
| `setSkeletonResourceProps` | `selector`, `props`, `opId?` |
| `retargetResourceReferences` | `from`, `to`, `paths?`, `expectedReferenceCount?`, `opId?` |
| `addResource` | `selector`, `resource`, `atIndex?`, `opId?` |
| `addBranch` | `branch`, `opId?` |
| `renameBranch` | `selector`, `newName`, `opId?` |
| `removeBranch` | `selector`, `opId?` |
| `addPackage` | `package`, `atIndex`, `opId?` |
| `renamePackage` | `selector`, `newName`, `opId?` |
| `removePackage` | `selector`, `opId?` |
| `addComponent` | `selector`, `component`, `atIndex`, `opId?` |
| `removeComponent` | `selector`, `opId?` |
| `moveComponent` | `selector`, `toPackageId`, `toIndex`, `opId?` |
| `replaceResourceBytes` | `selector`, `sourceBytes`, `fileName?`, `opId?` |
| `removeResource` | `selector`, `opId?` |
| `setDisplayNodeProps` | `selector`, `props`, `opId?` |
| `setListTreeView` | `selector`, `treeView`, `indent?`, `clickToExpand?`, `opId?` |
| `setComponentProps` | `selector`, `props`, `opId?` |
| `attachDisplayNode` | `selector`, `atIndex`, `node`, `opId?` |
| `detachDisplayNode` | `selector`, `opId?` |
| `moveDisplayNode` | `selector`, `toIndex`, `opId?` |
| `addController` | `selector`, `controller`, `opId?` |
| `updateController` | `selector`, `controller`, `opId?` |
| `removeController` | `selector`, `opId?` |
| `renameController` | `selector`, `newName`, `opId?` |
| `addTransition` | `selector`, `transition`, `opId?` |
| `updateTransition` | `selector`, `transition`, `opId?` |
| `removeTransition` | `selector`, `opId?` |
| `renameTransition` | `selector`, `newName`, `opId?` |
| `addLookGear` | `selector`, `gear`, `opId?` |
| `updateLookGear` | `selector`, `gear`, `opId?` |
| `removeLookGear` | `selector`, `opId?` |
| `addGear` | `selector`, `gear`, `opId?` |
| `updateGear` | `selector`, `gear`, `opId?` |
| `removeGear` | `selector`, `opId?` |

| Backend 方法 | MCP 工具 | 参数 | 只读提示 |
|---|---|---|---|
| `getCapabilities` | `openfairygui_backend_get_capabilities` | — | `true` |
| `openSession` | `openfairygui_backend_open_session` | `projectPath` | `false` |
| `openProjectSession` | `openfairygui_backend_open_project_session` | `project`, `sessionId?`, `canonicalProjectPath?`, `canonicalPathKey?` | `false` |
| `getSession` | `openfairygui_backend_get_session` | `sessionId` | `true` |
| `getProjectOutline` | `openfairygui_backend_get_project_outline` | `sessionId` | `true` |
| `queryEntity` | `openfairygui_backend_query_entity` | `sessionId`, `target` | `true` |
| `queryEntities` | `openfairygui_backend_query_entities` | `sessionId`, `targets` | `true` |
| `queryDisplayNodes` | `openfairygui_backend_query_display_nodes` | `sessionId`, `selector`, `filter?`, `limit?` | `true` |
| `searchDisplayNodes` | `openfairygui_backend_search_display_nodes` | `sessionId`, `packageId?`, `filter?`, `limit?` | `true` |
| `queryResourceReferences` | `openfairygui_backend_query_resource_references` | `sessionId`, `selector`, `expectedRevision?`, `cursor?`, `limit?` | `true` |
| `readSessionState` | `openfairygui_backend_read_session_state` | `sessionId`, `expectedRevision?`, `packageId?` | `true` |
| `readResourceBytes` | `openfairygui_backend_read_resource_bytes` | `sessionId`, `expectedRevision`, `selector` | `true` |
| `validateSession` | `openfairygui_backend_validate_session` | `sessionId` | `true` |
| `preflightTransaction` | `openfairygui_backend_preflight_transaction` | `sessionId`, `expectedRevision`, `operations`, `noopPolicy?` | `true` |
| `applyTransaction` | `openfairygui_backend_apply_transaction` | `sessionId`, `expectedRevision`, `operations`, `noopPolicy?` | `false` |
| `saveSession` | `openfairygui_backend_save_session` | `sessionId`, `expectedRevision?`, `targetPath?`, `force?`, `mode?` | `false` |
| `materializeSession` | `openfairygui_backend_materialize_session` | `sessionId`, `expectedRevision?`, `mode?`, `reason?` | `false` |
| `closeSession` | `openfairygui_backend_close_session` | `sessionId` | `false` |

| CLI 命令 | 已安装输出 Schema |
|---|---|
| `manifest` | `cli/manifest` |
| `publish` | `cli/publish` |
| `prune` | `cli/prune` |
| `rename` | `cli/rename` |
| `validate` | `cli/validate` |
| `restore` | `cli/restore` |
| `tx` | `cli/tx` |
| `tx preflight` | `cli/tx preflight` |
| `tx apply` | `cli/tx apply` |
| `ofgui` | `cli/ofgui` |
| `docs` | `cli/docs` |
| `inspect` | `cli/inspect` |
| `codegen` | `cli/codegen` |
| `doctor` | `cli/doctor` |
| `backend-capabilities` | `cli/backend-capabilities` |
| `docs ls` | `cli/docs ls` |
| `docs find` | `cli/docs find` |
| `docs cat` | `cli/docs cat` |
| `docs diagnostic` | `cli/docs diagnostic` |
| `docs schema` | `cli/docs schema` |
<!-- contracts:end -->

新增不支持的 TypeScript 构造会使生成失败，不能降级成任意 payload。新增方法必须同时进入 Backend capability 列表和 MCP 元数据；新增 operation 自动来自 Core union。修改后运行 `pnpm contracts:generate`、`pnpm check:ci`，验证范围见[开发指南](./development.md)。

CLI 一次性事务：`ofgui tx preflight <project> --ops ops.json --expected-revision 0 --json` 预演；`ofgui tx apply <project> --ops ops.json --expected-revision 0 --json` 在同一锁内预演、提交、完整验证、保存并关闭。每次调用从新会话 revision 0 开始，不能把前一次命令的 revision 当作磁盘版本令牌；跨调用持久会话请用 Backend/MCP。验证失败不保存，进程退出会丢弃内存编辑；保存错误的恢复路径在 result.save 中保留。MCP 二进制输入与输出均采用 base64 编码，完整结果保留在 `structuredContent.backendResult`。

MCP 工具默认（`textContentMode: 'json'`）将有界 JSON 镜像到 `content[].text` 以兼容只消费文本通道的客户端：正式大二进制输出（如 `read_resource_bytes`）与超长字符串叶子仅在文本镜像中省略或截断，超过 `textContentMaxBytes`（默认 256 KiB）或接近完整响应上限时自动收敛为合法截断 JSON；失败调用同时保留可操作诊断细节与宿主 `toolPolicies` 自定义错误字段。严格依赖结构化通道的宿主可通过 `textContentMode` 切换为 `'summary'` 或 `'placeholder'`。

Label 与 Label 组件实例使用 inputSettings 表达完整输入覆盖：null 表示无输入块，对象保留可空 promptText/restrict、maxLength、keyboardType 和 password。getInstancePromptText/setInstancePromptText 是该正式对象的便捷访问器。
