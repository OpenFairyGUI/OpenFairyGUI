# OpenFairyGUI 路线图

[English](./ROADMAP_EN.md)

> **状态：方向参考，不是发布承诺。** 本文基于 `v0.16.0` 之后的仓库现状整理。已发布能力以[更新日志](./CHANGELOG_CN.md)与[文档](./docs/README.md)为准；`docs/` 只描述当前实现，演进方向与边界记录在本文件。

## 定位与明确不做（Scope & Non-goals）

OpenFairyGUI 聚焦 **FairyGUI 无头工程工具链与运行时无关的底层契约**（6 个发布包：`core`、`functions`、`backend`、`cli`、`mcp`、`preview-kit`，职责见[包与工具](./docs/guide/packages.md)）。

以下方向明确不在核心仓库范围内：

- **完整可视化渲染器与编辑器外壳**：像素级画布渲染、桌面 Studio、设计稿 Hand-off、AI 素材生成与视觉回归平台由下游 [FairyGUI Maker](https://github.com/OpenFairyGUI/FairyGUI-Maker)（[官网](https://maker.fairygui.dev/)）与 [FairyGUI Editor Online](https://github.com/OpenFairyGUI/FairyGUI-Editor-Online) 承接；核心仓库只维护无头管线及运行时无关的底层契约（如 `compileComponentPreview` 与 `@openfairygui/preview-kit`）。
- **第三方发布产物的无损源码还原**：`restore` 仅作为可信本地产物的受限故障恢复路径，边界见[受限发布产物恢复边界](./docs/published-project-restore-limitations.md)。
- **兼容官方桌面编辑器 UI 插件**：发布管线仅加载显式声明 `"openfairygui"` manifest 标识的 Node publish 插件，静默跳过官方 `main.lua` / `main.js` 插件，见[Publish 插件](./docs/publish-plugins.md)。

## 版本与分支规则

| 类型 | 规则 |
|---|---|
| `patch`（`0.x.y`） | 只含缺陷、安全与依赖范围修复。不加功能，不改公开 API 与契约。按需发布。 |
| `minor`（`0.x.0`） | 按独立主题或下游需求推进，完成并验证后即发，不设固定日历班次。破坏性变更只进 minor，并在双语更新日志中写明迁移说明。 |
| 预发布（`-rc.N`） | 默认不发。仅当外部宿主需要提前验证较大破坏性变更时发至 npm `next` 标签与 GitHub prerelease；正式发布后由工作流自动同步推进 `next` 标签。 |

仓库采用单主干模型：功能与修复经 PR 合入 `main` 后直接打 tag 触发[发布工作流](./.github/workflows/release.yml)（完整步骤见[开发指南](./docs/guide/development.md#发布流程)）。仅在需要给已发布 minor 打补丁、且 `main` 已有未发布破坏性变更时，才从对应 tag 临时切出 `release/0.x` 分支并从 `main` cherry-pick 修复。

## 当前焦点（Now）

`v0.16.0` 已交付多文档单组件保存/回滚、52 个正式 UAM 创作与治理操作、浏览器端代码生成、`@openfairygui/preview-kit` 祖先遮罩裁剪、MCP `afterCall` 与元数据剥离工具，以及 Core 纯内存 `.fui`/音频/全工程引用图辅助能力。**当前暂无预排的 `v0.17.0` 固定特性清单**，仓库处于稳定观察与按需响应阶段：

- 跟踪并修复下游宿主（FairyGUI Maker、FairyGUI Editor Online）及社区反馈的协议、发布与运行时缺陷。
- 收集 `BACKEND_CONTRACT_VERSION = 6.0.0`（Capability Schema `23`）、新发布插件协议与 `@openfairygui/preview-kit` 在真实消费端的反馈，为后续稳定化提供依据。

## 潜在方向（按需触发）

以下事项暂未排定具体版本，仅在对应触发条件满足时进入实施：

| 方向 | 现状 | 触发条件 |
|---|---|---|
| `@openfairygui/preview-kit` 完善 | `v0.15.0` 首次发布，提供零 DOM 的边界、命中测试、画布交互数学与 Gear/Transition 求值。 | 随下游可视化编辑器与预览器接入反馈，补齐边界场景并逐步收敛公开 API。 |
| 多引擎发布与代码生成扩展 | 18 种官方 `ProjectType` 中已有 7 种达到 Tier 1（Unity、Layabox、CocosCreator、ThreeJS、Egret、Cocos2dx、Unreal；其中 5 种支持 `publishBrowser()`），并支持插件 `CodegenEmitter`。 | 出现明确的下游工程需求且具备可核验的固定版本官方参考样本时，按需扩展其他引擎或内置代码生成器。 |
| 真实模型评测基线与任务覆盖 | 11 项确定性 `reference` 任务已纳入 CI；历史仅存 `v0.8.0` 的 Codex 基线，Claude `--bare` 隔离模式需独立 API / provider 凭据，且尚未覆盖图片编辑、复杂组件与浏览器 OPFS 交互（[评测指南](./docs/guide/agent-evaluations.md)）。 | 具备独立凭据环境、或契约发生面向 Agent 交互的较大变更时，按需刷新双客户端基线并补充评测任务。 |

## 通往 1.0 的稳定化门槛（Toward 1.0）

当前仍处于 `0.x` 演进阶段，在满足以下条件后再规划 `1.0.0` 冻结与迁移窗口：

- **核心契约收敛**：UAM、Backend 与 MCP 契约（当前 `6.0.0` / Capability Schema `23`）经过多轮下游实战验证，不再出现高频结构性破坏变更。
- **分包稳定边界明确**：厘清核心 5 包（`core`、`functions`、`backend`、`cli`、`mcp`）、新孵化的 `@openfairygui/preview-kit` 以及发布插件协议各自的稳定面与实验面策略。
- **公开迁移窗口**：进入 `1.0.0` 前通过 `-rc.N` 预发布给外部宿主预留验证与迁移周期。

## 维护本文件

- 仅在项目定位、发布策略、潜在方向或 1.0 门槛发生实质变化时更新；**不再为了递增版本号而机械顺延未排期事项**。
- 涉及公开议题时附上 issue/PR 链接；证据不足或尚未定案的内容不写成已承诺能力。
- `ROADMAP.md` 与 `ROADMAP_EN.md` 同步维护，保持标题结构与条目一致。
