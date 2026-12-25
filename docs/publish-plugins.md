# Publish 插件

本文记录 OpenFairyGUI Node 发布链路当前支持的插件口径。这里的插件只面向
OpenFairyGUI 自动化发布链路，不等同于 FairyGUI 编辑器插件。

## 宿主边界

只有 Node adapter（`@openfairygui/functions/node` 的 `publishNode()`）会从工程 `plugins/` 目录自动发现和加载 publish 插件。

- 低层 `publish()` 内核不访问 Node 文件系统；它只执行调用方通过 `PublishOptions.plugins` 注入的 hooks，并在执行前校验每个插件对象的 hook 与 `codegenEmitters` 形状。
- `publishBrowser()` 不注入插件，因此 browser-safe 发布不会加载 Node 插件。
- `publishBackendSession()` 默认关闭项目插件（`allowProjectPlugins: false`），且纯内存会话显式拒绝 `allowProjectPlugins: true`。
- CLI `ofgui codegen` 不自动发现或执行工程 `plugins/` 插件。
- `genCode` 仍是通用发布后的处理能力；Node adapter 默认启用，browser adapter 默认关闭。

CLI `ofgui publish project.fairy --no-plugins` 禁用工程插件发现和执行；Node SDK 可使用 `publishNode({ allowProjectPlugins: false })` 或 `publishNode({ plugins: [] })`。默认插件以当前进程权限执行 JavaScript/TypeScript，加载模块本身即可产生副作用，只应对可信工程启用。`publishNode()` 在加载工程插件模块之前会先完成 `encoder`、目标档位与发布参数、显式 `--packages` 包名及显式 `output` 目录合法性预检，因此非法请求不会触发任何插件模块加载副作用。宿主也可先调用 `@openfairygui/functions/node` 导出的只读 `discoverPublishPlugins(pluginsDir)` 在不执行代码的前提下审计工程插件。

指定 `-o` 时，Node adapter 暂存并提交该输出目录。省略 `-o` 时，按工程配置写入各输出位置，不保证跨目录原子性；代码生成和插件在输出目录外的写入也不在回滚范围内。当显式传入 `codeGeneration.codePath` 覆写时，代码生成与 `genCode` 插件通过 `options.fs` 的写入会被限制在该目录内并拒绝符号链接；默认代码生成路径同样拒绝符号链接目标。

`PublishNodeResult.plugins`（及 `ofgui publish --json` 与 `publishBackendSession()` 的返回结果）会在加载或告警跳过 OpenFairyGUI 插件时返回只读摘要（包含 `name`、`directory`、`status`、`failureMode`、`hooks`、`emitterIds` 与 `reason`）。

## 插件目录

`publishNode()` 默认从工程根目录下的 `plugins/` 目录发现 publish 插件，并按子目录名的确定性字典序依次加载与执行：

```text
MyProject/
  MyProject.fairy
  assets/
  plugins/
    my-openfairygui-plugin/
      package.json
      index.mjs
```

读取工程后，`publishNode()` 会优先按文档的工程根目录查找该目录。若文档没有工程根目录，但传入的 `assetsPath` 可定位到工程根目录，则按该根目录查找；两者都不可用时不加载插件，发布流程继续执行。

以下目录会被静默忽略：

- 以 `.` 开头的隐藏目录与 `node_modules`；
- 不含 `package.json` 的普通子目录（例如 FairyGUI 编辑器自带的 `LuaAPI/`、`TsAPI/` 或共享工具目录）；
- 非目录项或指向目录的顶层符号链接。

## Manifest

每个 OpenFairyGUI publish 插件必须放在独立子目录中，提供 `package.json`，并显式声明 `"openfairygui"` 标识：

```json
{
  "name": "my-openfairygui-plugin",
  "main": "index.mjs",
  "openfairygui": true,
  "required": true
}
```

也可以使用对象形式集中配置 OpenFairyGUI 选项（嵌套字段优先于顶层同名字段）：

```json
{
  "name": "my-openfairygui-plugin",
  "main": "index.ts",
  "openfairygui": {
    "publishPlugin": true,
    "required": false,
    "failureMode": "warn"
  }
}
```

当前规则：

| 字段 | 规则 |
|---|---|
| `openfairygui` | **必填显式标识**；为 `true` 或对象 `{ publishPlugin?: boolean, required?: boolean, failureMode?: "abort" \| "warn" }`（且 `publishPlugin !== false`）时才视为 OpenFairyGUI publish 插件。缺少该字段或为 `false` / `{ publishPlugin: false }` 时静默跳过，不加载 `main`。其他非法类型中止发布。 |
| `name` | 必填非空字符串，用于日志、插件标识和 `PublishNodeResult.plugins` 摘要；重名插件会记录 warning。 |
| `main` | 必填非空字符串，必须解析到当前插件目录内部的常规文件（拒绝 `..`、`.`、目录以及逃逸出插件目录的符号链接）；`package.json` 本身也不能是指向目录外的符号链接。 |
| `required` | 可选布尔值（非布尔类型报错中止）；`true` 时覆盖 `failureMode` 并在校验、加载或执行失败时中止发布。 |
| `failureMode` | 可选，`abort`（默认）或 `warn`（其他值报错中止）；`warn` 仅适用于允许失败后继续发布的可选插件。 |

未声明 `openfairygui` 的目录（包括带 `"main": "main.lua"` 或 `"main": "main.js"` 的 FairyGUI 编辑器插件）会被静默跳过，不会加载或执行其入口文件。存在 `package.json` 但 JSON 语法损坏的目录会记录 warning 并在 `PublishNodeResult.plugins` 中标记为 `skipped`。Node 加载器支持 `.mjs` / `.cjs` / `.js` / `.ts` 插件，并禁用运行时模块缓存（`moduleCache: false`），使长生命周期宿主能够及时读取插件改动且不跨次调用泄漏模块状态。

## 插件 API

插件可以使用 default object export：

```js
export default {
  async genCode(doc, settings, options) {
    // custom code generation
  },
};
```

也可以使用 named export：

```js
export async function genCode(doc, settings, options) {
  // custom code generation
}
```

导出对象必须是普通对象或模块命名空间（拒绝 `null`、原始值、数组等非对象导出），且不能混用 `export default` 与冲突的具名插件导出。

当前支持的 hook 与扩展点：

| 导出项 | 签名 / 结构 | 说明 |
|---|---|---|
| `onPublishStart` | `(doc, options)` | 发布主流程开始前执行；`options` 为浅冻结只读快照 |
| `genCode` | `(doc, settings, options)` | 代码生成阶段全量接管执行（仅在存在待生成代码的包时触发） |
| `codegenEmitters` | `readonly CodegenEmitter[]` | 轻量代码生成发射器列表（在无 `genCode` 接管时优先于内置发射器匹配），复用内置包规划、标识符归一化、安全文件名校验与多扩展名清理 |
| `onPublishEnd` | `(doc, options)` | 发布主流程成功结束前执行（失败路径不执行）；`options` 为浅冻结只读快照 |

`codegenEmitters` 中每项需声明 `id`、`matches(projectType, codeType)`、非空安全扩展名列表 `cleanupExtensions`（如 `['.lua']` 或 `['.h', '.cpp']`，拒绝 `..`、空白与路径分隔符）与支持同步或异步返回的 `renderPackage(classes, plan, context)`，并可选声明 `generatedMark`、`extraReservedKeywords`（非空字符串 `Set`）与 `namespaceSeparator`。非法发射器定义在加载或校验阶段按 `failureMode` 中止或整体跳过（不留部分注册）；渲染、字符串内容校验与大小写不敏感重名校验均在目录清理与写盘之前完成。

`genCode` 的参数含义：

| 参数 | 说明 |
|---|---|
| `doc` | 当前 `Document` |
| `settings` | 已解析并补齐默认值的代码生成设置 |
| `options` | 代码生成上下文，包含 `fs`、`packages`（已按 `pkg.getGenCode()` 或 `overrides.forcePackageGenCode` 过滤）、`basePath`、`plugins`、`projectType`、`overrides`、`componentExtensions`、`emitters` |

插件加载、校验与 hook/emitter 执行失败向外抛出错误时均通过 `error.cause` 保留原始异常，便于定位插件内部堆栈。

## 生命周期与降级规则

当前执行顺序：

```text
Node preflight (encoder / target / packages / output)
  -> discover & load plugins (sorted by directory name)
  -> validate plugins
  -> onPublishStart
  -> publish preflight & package planning
  -> atlas / binary publish
  -> genCode / codegenEmitters
  -> onPublishEnd
```

`onPublishStart` 接收宿主的可写文件系统与只读 `options` 快照，并在 OpenFairyGUI 发布计划计算之前执行，以便插件对 `Document` 及其发布设置的修改进入本次发布（CLI `ofgui publish` 仅透传显式命令行参数，不再屏蔽插件对文档设置的修改）。标准 Node adapter 的显式 `output` 会映射到同级 staging 目录，但插件写到 `basePath`、codegen 路径或其他输出目录外位置的副作用不会自动回滚。需要失败时保持零副作用的插件应只写 `options.output` 下的路径，或自行使用临时目录和提交步骤。

代码生成阶段的规则：

| 场景 | 行为 |
|---|---|
| 全局 `allowGenCode` 关闭，或选中的包均未启用 `genCode`（且未设 `forcePackageGenCode`） | 跳过 `genCode`、`codegenEmitters` 与内置代码生成 |
| 没有 `genCode` 与匹配的 `codegenEmitters` | 使用 OpenFairyGUI 内置代码生成发射器 |
| 至少一个 `genCode` 插件成功执行 | 视为插件已全量接管代码生成，跳过 `codegenEmitters` 与内置代码生成 |
| 无 `genCode` 接管且插件 `codegenEmitters` 匹配成功 | 按目录名注册顺序由首个匹配发射器生成并清理对应扩展名文件，跳过内置发射器 |
| `genCode` 或 `codegenEmitters` 执行失败 | 默认中止发布；`failureMode: "warn"` 时记录 warning，不将失败插件的写盘记录混入成功清单（`codegenEmitters` 在清理/写盘前校验并保留已有文件），并继续尝试后续发射器或回退内置代码生成 |
| 所有 `failureMode: "warn"` 的 `genCode` 插件都失败 | 继续按 `codegenEmitters` 与内置代码生成回退 |
| publish hook 执行失败 | 默认中止发布；`failureMode: "warn"` 时记录 warning 并继续 |

## 与 FairyGUI 编辑器插件的关系

OpenFairyGUI publish 插件和 FairyGUI 编辑器插件不是同一种插件协议，不能直接通用。

两类插件可以放在相同的 `plugins/` 目录下，不会互相影响：

- OpenFairyGUI 只加载 `package.json` 中显式声明了 `"openfairygui"` 标识的插件。
- FairyGUI 编辑器插件（无论 `"main": "main.lua"` 还是 `"main": "main.js"`）以及 `LuaAPI/`、`TsAPI/` 支持目录均不含该标识，因此会被 OpenFairyGUI 静默跳过，不会被加载或执行。
- FairyGUI 编辑器按编辑器自身的插件规则加载编辑器插件。

如果同一个功能需要同时支持 FairyGUI 编辑器和 OpenFairyGUI 自动化发布，需要分别开发两套插件入口或适配层。两边可以共享内部业务代码，但插件入口、生命周期和 API 契约必须分别实现。

## 当前限制

- 插件加载依赖 Node 环境。
- 插件不属于 browser-safe authoring session 的能力。
- 插件 API 以当前实现为准，不承诺与 FairyGUI 编辑器插件 API 兼容。
