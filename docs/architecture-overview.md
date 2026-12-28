# OpenFairyGUI 架构总览

UAM 是公开的声明式创作契约；Document / Property Graph 是 Core 的内部物化与协议适配模型。导入工程时，原文件及读取诊断决定完整性；查询、预演、保存和发布是不同能力。

| 包 | 拥有的职责 |
|---|---|
| Core | 正式属性、UAM、selector、事务语义、工艺 lint、规范工程清单（`ProjectManifestV1`）、本地化（`strings.xml`）与 sidecar/XML/二进制读写及平台 I/O |
| Functions | 无状态事务结果、验证、图集、发布、单组件纯内存预览编译、清单生成与受限恢复工作流 |
| Backend | 会话、锁、revision、存储协调及读取/创作/运行时服务；根入口 browser-safe |
| CLI | 参数、退出码、JSON envelope；复用 Functions/Backend |
| MCP | Backend 传输映射、预算、文档和 prompts；可选发布回调由宿主显式注入 |
| preview-kit | 零 DOM、零依赖的预览几何、命中测试、画布交互数学与 Gear/Transition 求值工具 |
| test-utils | 测试辅助与固定提交的公开 fixture |

Node 能力从 /node 入口提供。全仓发布纯 ESM 入口（支持 Node 22+ 原生 ESM 与 `require(esm)` 单一模块图共享运行时）。安装包分发构建入口、声明与离线文档；CLI 不内联私有依赖副本。

## 数据流

```mermaid
flowchart TD
    XML[工程文件] --> Reader[Core Reader] --> Document[Document / Property Graph]
    Binary[可信二进制] --> Reader
    Document <-->|lift / materialize| UAM[UAM]
    Client[CLI / MCP / SDK] --> Session[Backend 会话与 revision]
    Session --> Functions[Functions authoring] --> Transaction[Core transaction]
    Transaction --> UAM
    Session -->|save| Writer[Core Writer] --> XML
    UAM --> Host[Node / Web 发布宿主] --> Publish[Functions publish] --> Artifacts[发布物]
    Client -->|显式宿主发布| Host
```

事务在私有工作副本上执行，失败不提交；预演执行后丢弃，不预留 revision。Backend 对会话操作排他调度，apply/save 各自核对 revision。只读完整模型不包含主资源字节，字节通过独立 revision 绑定接口读取。

工程读取、UAM 检查和宿主源数据解码分层；invalid 是确定错误，incomplete 是能力或数据不足。保存仅处理工程拥有的文件，使用暂存、身份复核和回滚，保留不相关根目录内容；清理失败报告备份位置。路径授权、真实文件身份和锁归 Backend/宿主，MCP 注解不是授权。

发布由 Functions 的 Node/Web 宿主执行。`@openfairygui/functions` 同时提供 browser-safe、零 Sharp 的 `compileComponentPreview()`，按单组件传递依赖闭包输出拓扑排序的纯内存 `.fui` 与 1:1 原始资源缓冲及节点 ID 映射；`@openfairygui/backend` 根入口通过 `createBackendHostController(runtime)` 与 `BackendRuntimeOptions.onMethodCall` 提供 browser-safe 的宿主观测、脏差异摘要、组件级回退与保存（`revertComponent` / `revertBackendSessionComponent`、`saveComponents` / `saveBackendSessionComponents`）、异步 SHA-256 摘要、批量字节读取与会话级单组件预览编译（`compileComponentPreview`）；`@openfairygui/backend/node` 在此基础上提供 `createNodeBackendHostController(runtime)`（含磁盘路径解析）以及显式发布桥接 `materializeSessionDocument` 与 `publishBackendSession`，按 revision 原子捕获会话快照并通过内存源字节覆写层发布（含 `allowDirty: true` 时的未保存修改与资源；默认跳过项目插件与代码生成），不向 `BackendRuntime` 新增协议方法，也不破坏根入口的 browser-safe 边界。`@openfairygui/functions/node` 提供 `generateProjectManifestNode()`（CLI `ofgui manifest`），在全仓禁符号链接与大小写碰撞校验下生成确定性 `ProjectManifestV1`。MCP 默认不开启发布；显式注入的 publish 回调拥有路径授权、输出范围与插件策略，不改变 Backend 方法集合。CLI tx 每次打开新会话，在同一锁内预演、提交、验证、保存并关闭；跨进程预演不保留会话 revision。

事务预校验先由 `preflight/operation-shape.ts` 检查操作外形及 selector 字面量；外形表受正式事务类型约束。`payload-schema.ts` 按生成的 `uam/generated/operation-payload-schema.ts` 逐字段检查快照载荷的类型、必填与未声明字段、有限数值、固定长度数组、字节和循环引用，报告具体字段路径及所属领域诊断码，不引入 MCP 传输上限。任一结构错误停止后续领域语义检查。诊断文本通过 `describeValue` 避免转换调用方对象，执行中的意外异常转为 `execution_failure`。

契约生成器从与 MCP 相同的正式契约快照生成 Core 载荷结构表；`scripts/contracts/payload-schema.mjs` 拥有不含传输上限的投影，Core 不依赖 Zod。

## 契约与文档事实源

Core/Backend/CLI 的 TypeScript 类型生成 operation/schema/CLI envelope；Backend/docs 分发安装版本语料。MCP 按需编译并缓存完整校验器，输入预算先于深层结构解析；`tools/list` 提供精简输出信封（保留方法错误码与宿主策略分支），服务端运行仍按完整生成契约校验输出。正式二进制输入与输出均采用 base64，完整 payload 保留在 structuredContent；`content[].text` 默认镜像有界 JSON（省略大二进制与超长字符串叶子，可通过 `textContentMode` 切至 `summary` 或 `placeholder`）。扩展 JSON 不改写成字节。`stripClientMetadataKeys` / `beforeValidate` 在输入校验前执行，Host policy 的 `requiredFields` 单调收窄入参，`beforeCall` 在输入校验后、Backend 调用前执行。

精确字段、限制和恢复流程见[契约](./guide/contracts.md)、[工程验证](./project-validation.md)、[诊断](./guide/diagnostics.md)、[安装文档](./guide/installed-docs.md)、[发布设置](./editor-publish-settings.md)、[二进制协议](./fairygui-binary-package-format.md)和[插件](./publish-plugins.md)。修改入口见[任务指引](./guide/task-recipes.md)，验证见[开发指南](./guide/development.md)。
