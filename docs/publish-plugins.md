# Publish 插件

本文记录 OpenFairyGUI Node 发布链路当前支持的插件口径。这里的插件只面向
OpenFairyGUI 自动化发布链路，不等同于 FairyGUI 编辑器插件。

## 宿主边界

只有 Node adapter（`@openfairygui/functions/node` 的 `publishNode()`）会从工程 `plugins/` 目录自动发现和加载 publish 插件。

- 低层 `publish()` 内核不访问 Node 文件系统；它只执行调用方通过 `PublishOptions.plugins` 注入的 hooks。
- `publishBrowser()` 不注入插件，因此 browser-safe 发布不会加载 Node 插件。
- `genCode` 仍是通用发布后的处理能力；Node adapter 默认启用，browser adapter 默认关闭。

CLI `ofgui publish project.fairy --no-plugins` 禁用工程插件发现和执行；Node SDK 使用 `publishNode({ plugins: [] })`。默认插件以当前进程权限执行 JavaScript，加载模块本身即可产生副作用，只应对可信工程启用。`--packages` 中任何未知名称都会导致失败，主流程 hooks 不会执行；默认插件模块加载仍发生在包名校验之前。

指定 `-o` 时，Node adapter 暂存并提交该输出目录。省略 `-o` 时，按工程配置写入各输出位置，不保证跨目录原子性；代码生成和插件在输出目录外的写入也不在回滚范围内。

## 插件目录

`publishNode()` 默认从工程根目录下的 `plugins/` 目录加载 publish 插件：

```text
MyProject/
  MyProject.fairy
  assets/
  plugins/
    my-openfairygui-plugin/
      package.json
      index.mjs
```

读取工程后，`publishNode()` 会优先按文档的工程根目录查找该目录。若文档没有工程根目录，
但传入的 `assetsPath` 可定位到工程根目录，则按该根目录查找；两者都不可用时不加载插件，
发布流程继续执行。

## Manifest

每个 OpenFairyGUI publish 插件必须放在独立子目录中，并提供 `package.json`：

```json
{
  "name": "my-openfairygui-plugin",
  "main": "index.mjs",
  "required": true
}
```

当前规则：

| 字段 | 规则 |
|---|---|
| `name` | 必填，用于日志和插件标识 |
| `main` | 必填，必须解析到当前插件目录内部 |
| `required` | 可选；`true` 时覆盖 `failureMode` 并在加载或执行失败时中止发布 |
| `failureMode` | 可选，`abort`（默认）或 `warn`；`warn` 仅适用于允许失败后继续发布的可选插件 |

缺少 `main` 的非 OpenFairyGUI 插件目录会被跳过，因此 FairyGUI 编辑器插件仍可共存。已声明 `main` 的插件若入口越界、入口加载失败或执行失败，默认中止发布；只有显式设置 `failureMode: "warn"` 才记录 warning 并继续。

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

当前支持的 hook 与扩展点：

| 导出项 | 签名 / 结构 | 说明 |
|---|---|---|
| `onPublishStart` | `(doc, options)` | 发布主流程开始前执行 |
| `genCode` | `(doc, settings, options)` | 代码生成阶段全量接管执行 |
| `codegenEmitters` | `readonly CodegenEmitter[]` | 轻量代码生成发射器列表（在无 `genCode` 接管时优先于内置发射器匹配），复用内置包规划、标识符归一化、安全文件名校验与多扩展名清理 |
| `onPublishEnd` | `(doc, options)` | 发布主流程结束前执行 |

`codegenEmitters` 中每项需声明 `id`、`matches(projectType, codeType)`、非空 `cleanupExtensions`（如 `['.lua']` 或 `['.h', '.cpp']`）与 `renderPackage(classes, plan, context)`，并可选声明 `generatedMark`、`extraReservedKeywords` 与 `namespaceSeparator`。非法发射器定义在加载阶段按 `failureMode` 中止或跳过；渲染与文件名安全校验在目录清理与写盘之前完成。

`genCode` 的参数含义：

| 参数 | 说明 |
|---|---|
| `doc` | 当前 `Document` |
| `settings` | 已解析并补齐默认值的代码生成设置 |
| `options` | 发布时传入的代码生成上下文，包含 `fs`、`packages`、`basePath`、`plugins` 等 |

## 生命周期与降级规则

当前执行顺序：

```text
onPublishStart -> built-in publish preflight -> atlas / binary publish -> genCode -> onPublishEnd
```

`onPublishStart` 接收宿主的可写文件系统，并且会在 OpenFairyGUI 内置发布 preflight 之前执行，以便插件对 `Document` 的修改进入本次发布。标准 Node adapter 的显式 `output` 会映射到同级 staging 目录，但插件写到 `basePath`、codegen 路径或其他输出目录外位置的副作用不会自动回滚。需要失败时保持零副作用的插件应只写 `options.output` 下的路径，或自行使用临时目录和提交步骤。

代码生成阶段的规则：

| 场景 | 行为 |
|---|---|
| 没有 `genCode` 与匹配的 `codegenEmitters` | 使用 OpenFairyGUI 内置代码生成发射器 |
| 至少一个 `genCode` 插件成功执行 | 视为插件已全量接管代码生成，跳过 `codegenEmitters` 与内置代码生成 |
| 无 `genCode` 接管且插件 `codegenEmitters` 匹配成功 | 按注册顺序由首个匹配发射器生成并清理对应扩展名文件，跳过内置发射器 |
| `genCode` 或 `codegenEmitters` 执行失败 | 默认中止发布；`failureMode: "warn"` 时记录 warning、保留已有文件并继续尝试后续发射器或回退内置代码生成 |
| 所有 `failureMode: "warn"` 的 `genCode` 插件都失败 | 继续按 `codegenEmitters` 与内置代码生成回退 |
| publish hook 执行失败 | 默认中止发布；`failureMode: "warn"` 时记录 warning 并继续 |

## 与 FairyGUI 编辑器插件的关系

OpenFairyGUI publish 插件和 FairyGUI 编辑器插件不是同一种插件协议，不能直接通用。

两类插件可以放在相同的 `plugins/` 目录下，不会互相影响：

- OpenFairyGUI 只按本文档的 manifest 与 API 约定加载 publish 插件。
- FairyGUI 编辑器按编辑器自身的插件规则加载编辑器插件。
- 不符合 OpenFairyGUI publish 插件约定的目录会被跳过，不应影响自动化发布。

如果同一个功能需要同时支持 FairyGUI 编辑器和 OpenFairyGUI 自动化发布，需要分别开发
两套插件入口或适配层。两边可以共享内部业务代码，但插件入口、生命周期和 API 契约必须
分别实现。

## 当前限制

- 插件加载依赖 Node 环境。
- 插件不属于 browser-safe authoring session 的能力。
- 插件 API 以当前实现为准，不承诺与 FairyGUI 编辑器插件 API 兼容。
