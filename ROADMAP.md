# OpenFairyGUI 路线图

[English](./ROADMAP_EN.md)

> **状态：建议稿，不是发布承诺。** 本文基于 v0.8.1（2026-11-28）与 `main` 主干整理。正式能力以[更新日志](./CHANGELOG_CN.md)和[文档](./docs/README.md)为准；`docs/` 只描述当前实现，规划只写在本文件。

## 版本与发布规则

| 类型 | 规则 |
|---|---|
| patch（0.8.x） | 只含缺陷、安全与依赖范围修复。不加功能，不改公开 API 与契约。按需发布。 |
| minor（0.x.0） | 每个版本一个主题，写在本文件对应条目下。破坏性变更只进 minor，并且先列入该版本的“计划内破坏性变更”再合入。 |
| 节奏 | minor 每 4 周一班。到期发布已合入的内容，没做完的顺延到下一班；不为赶日期合入半成品，也不为等某一项推迟发布。 |
| 预发布 | 默认不发。只有需要外部消费者提前验证破坏性变更时，才发 `-rc.N`（npm `next` 标签、GitHub prerelease）。正式版发布后，若 npm `next` 标签更旧，则由发布工作流自动同步指向该正式版。 |
| 计划外工作 | 每班预留约 30% 精力给计划外修复（v0.7.0 的 22 条修复大多来自项目审查和 issue）。超出预留时顺延计划项，不推迟发布日期。 |

## 分支规则

采用单主干模型：功能和修复均以 PR 合入 `main`（合并后自动删除源分支），直接从 `main` 打 tag 触发[发布工作流](./.github/workflows/release.yml)发布（完整步骤见[开发指南](./docs/guide/development.md#发布流程)）。只有需要给已发布的 minor 打补丁、而 `main` 已有未发布的破坏性变更时，才从对应 tag 临时开 `release/0.x`；修复先合入 `main`，再 cherry-pick 过去。

## Now：v0.9.0（目标 2026-12-25，主题：非破坏性重构、Agent 读写补齐与评测基线完善）

计划内破坏性变更：无。如确需破坏性变更，先补到这里再合入。

### 1. 非破坏性性能优化、Core 内部收口与 Agent / CLI 能力补齐

- 现状：v0.8.1 已完成安全与缺陷修复；但事务内部仍存在多次全量 `normalizeUamProject` 字节拷贝与双套 UAM/Document 执行路径，`@openfairygui/core` 重复内联 `jpeg-js`/`pako`，MCP 存在输入双校验与冗余序列化，Agent 缺少跨组件节点搜索、批量实体查询、显示节点改名 / z-order / `relations` 编辑，CLI 也尚未暴露 `prune` / `rename` / `codegen`。
- 做法：在不破坏公开 API 与 `BACKEND_CONTRACT_VERSION = 3.0.0` 的前提下，消除事务重复归一化与字节拷贝、收口全部 41+ 操作至单一 `transaction-uam-apply` 引擎并统一 `ui://` 遍历器、外置 Core 主入口依赖、优化 MCP/CLI/文档索引执行路径并放宽 Release npm dist-tag 校验窗口；增量补齐 `searchDisplayNodes`、`queryEntities`、显示节点 `name`/`relations` 编辑、`moveDisplayNode` 与 CLI `prune`/`rename`/`codegen` 及 `tx` stdin/默认 revision 支持。
- 验收：`BACKEND_CONTRACT_VERSION` 保持 `3.0.0`，生成契约与双语文档同步，全量 `pnpm check:ci` 通过。

### 2. 补齐双客户端真实模型评测基线并扩展评测覆盖

- 现状：v0.8.0 已在候选版本完成 Codex 全量 11/11 真实模型基线记录，但 Claude runner 在 `--bare` 隔离模式下不读取本机订阅 OAuth 登录态（需独立 API / provider 凭据，[评测指南](./docs/guide/agent-evaluations.md)），尚未取得带分数的 Claude 完整基线；同时评测套件尚未覆盖图片编辑、复杂组件与浏览器交互场景。
- 做法：在具备可用 API / provider 凭据的隔离环境中完成 Claude 全量任务运行并沉淀可按版本横向对比的基线汇总；结合 v0.8.0/v0.9.0 能力，新增 1–2 个真实消费者评测任务（优先图片/资源属性编辑或复杂组件改动）。
- 验收：Codex 与 Claude 两种客户端各有一次可按版本对比的完整运行记录（失败项保留原始证据与产品 / 宿主 / 客户端归因）；新增任务进入 `reference` 门禁并在真实模型基线中运行。

### 3. 视觉验证可行性评估

- 现状：Agent 修改组件布局与样式后看不到渲染结果，验收停留在 XML/UAM/二进制数据层（相关反馈：[#1](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/1)）。
- 做法：先评估最小可行的只读组件预览/截图方案，核对运行时渲染边界、浏览器/无头宿主依赖、与 `browser-safe` 入口及 MCP 响应预算的兼容关系，形成明确的架构边界与原型结论，不承诺在本版本交付完整渲染器。
- 验收：产出包含依赖约束、渲染一致性边界与最小可行验证结果的评估结论，决定后续是纳入独立预览工具还是维持外部宿主集成。

### 4. 扩大代码生成覆盖（时间够再做）

- 现状：[`codegen-settings.ts`](./packages/functions/src/codegen-settings.ts) 当前只支持 LayaBox、Cocos Creator 与 `codeType` 为空的 Unity。
- 做法：按下游实际工程需求与可核验的固定版本样本排序确定下一目标，补齐代码生成器、清理语义与双语文档。
- 验收：新增目标具备固定版本样本依据与幂等清理回归测试；到期未完成或缺少样本证据则顺延。

## Next：v0.10.0（主题：契约瘦身与架构减负）

计划内破坏性变更（合入前需发 `-rc.1` 供外部宿主预验证）：

- **MCP 契约大幅瘦身（`BACKEND_CONTRACT_VERSION` 升至 `4.0.0`）**：精简 `tools/list` 约 880 KB 的重复 `outputSchema` 与诊断码字面量展开；`toSessionSnapshot` 不再在每次调用时整份克隆 `capabilities`。
- **移除空载后端模块**：下线无内部读取方的 `CacheService`（`getCacheSnapshot` / `refreshCache`）与不可观测的轮询 `EventService`（或重构为显式宿主回调）。
- **统一 MCP 二进制输入编码**：废除 JSON 整数数组字节输入，统一使用 base64（并按需补充授权本地路径导入）。
- **重写轻量独占文件锁**：替代 384 行磁盘 Lamport 面包店锁，移除永久 `.coordination/` 目录及 Windows 冷启动 `powershell.exe` 派生。
- **纯 ESM 收敛（Node 22+）**：移除全仓双份 CJS 构建与 `.d.cts`，直接基于 Node 22+ 原生 ESM 与 `require(esm)`，使 `dist/` 体积减半。

## Later：未排期

| 事项 | 现状与排期条件 |
|---|---|
| 视觉验证落地 | 取决于 v0.9.0 可行性评估结论（[#1](https://github.com/OpenFairyGUI/OpenFairyGUI/issues/1)）；仅在明确宿主边界与渲染一致性成本后再排期。 |
| 浏览器交互与复杂组件评测 | 在基础评测覆盖扩展后，按需继续补齐 OPFS 浏览器端交互与多包复杂组件任务。 |
| 1.0 稳定面 | Backend 契约自 v0.7.0 保持在 3.0.0，计划在 v0.10.0 完成 4.0.0 契约瘦身后进入 1.0 冻结与实验面边界规划，并给宿主留迁移窗口。 |

## 维护本文件

- 每次发布时与更新日志同一轮修改：删除已发布的项，从 Later 提升下一版本的内容。
- 已有 issue 的事项附上链接；不为了本文件另建 issue 或 milestone，版本范围以本文件为准。
- 新增事项写明现状、做法、验收；证据不足的标为待核实，不写成现行能力。
- `ROADMAP.md` 与 `ROADMAP_EN.md` 同步修改，条目与编号保持一致。
