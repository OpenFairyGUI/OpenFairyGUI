# Preview Kit

先读[根指引](../../AGENTS.md)。下面路径与命令均相对仓库根目录。

- `packages/preview-kit/src/` 只承载零 DOM、零 React、零 Laya 强耦合的纯 TypeScript 预览几何、命中测试、画布交互数学与 Gear/Transition 求值工具。
- 运行时对象接口保持鸭子类型（不引入 `fairygui` / `Laya` 全局依赖或 Node 专有 API），确保可在浏览器、Web Worker、iframe 沙箱与 Node 环境下直接运行。
- 修改后运行 `pnpm check:fast --base origin/main` 覆盖本包测试与仓库检查；新增或调整公开导出时同步更新 `packages/preview-kit/test/` 单元测试。
