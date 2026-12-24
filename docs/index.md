---
layout: home

hero:
  name: OpenFairyGUI
  text: 面向 Agent 的 FairyGUI 工具链
  tagline: 通过 MCP、CLI 和 TypeScript SDK 读取、编辑、验证与发布工程，接入 AI Agent、自动化脚本与编辑器宿主。
  image:
    src: /logo.svg
    alt: OpenFairyGUI logo
  actions:
    - theme: brand
      text: 接入 Agent
      link: /guide/getting-started
    - theme: alt
      text: 可运行示例
      link: /guide/examples

features:
  - title: 按安装版本发现能力
    details: CLI 与 MCP 共用随包工作流、精确 schema 和诊断文档，Agent 可以先查询当前契约再构造操作。
  - title: 查询、预演与事务编辑
    details: 从真实属性和 revision 规划修改，检查预演影响，提交与保存分别校验版本，并如实报告冲突和不完整结果。
  - title: 接入现有工作流
    details: MCP 提供有状态工程编辑；CLI 与 Node SDK 执行检查、发布及可信本地产物的受限恢复，浏览器宿主使用注入能力。
---

## 从一个任务开始

让 Agent 为奖励面板配置三状态控制器，联动按钮文字、交互与已领取标记，先预演整批操作，再提交、验证、保存并回读。[快速开始](/guide/getting-started)按连接检查、主编辑任务和进阶案例组织；[可运行示例](/guide/examples#三状态奖励面板)验证 SDK 与真实 MCP 编辑结果，还可继续[调整布局与入场动画](/guide/examples#奖励面板布局与入场动画)、[从模板生成卡片](/guide/examples#从模板生成奖励卡片)。

脚本与编辑器集成从[包与工具](/guide/packages)选择 CLI、Backend 或 SDK 入口；底层格式与公开符号见[文档索引](/README)和 <a href="/api/" target="_self">API Reference</a>。

## 推荐项目

### FairyGUI Maker

**[FairyGUI Maker](https://maker.fairygui.dev/)** 是基于 OpenFairyGUI 构建的 AI 原生本地工作台与 Agent 工具集，提供零终端门槛桌面端 Studio、实时画布预览、`.psd` / Figma 设计稿 Hand-off、AI UI 素材生成、本地 MCP 以及原生运行时发布验收与视觉基线回归。

[官网与在线示例](https://maker.fairygui.dev/) · [GitHub 仓库](https://github.com/OpenFairyGUI/FairyGUI-Maker)

### FairyGUI Editor Online

**[FairyGUI Editor Online](https://editor.fairygui.dev/)** 已将 OpenFairyGUI 落地为可直接使用的浏览器端 FairyGUI 工程编辑器，支持从本地文件夹或 ZIP 导入工程，并在浏览器中编辑、保存、发布与预览。

[在线体验](https://editor.fairygui.dev/) · [GitHub 仓库](https://github.com/OpenFairyGUI/FairyGUI-Editor-Online)

## 与 FairyGUI 的关系

OpenFairyGUI 是围绕 FairyGUI 工程格式与工具链开发的非官方开源项目，并非 FairyGUI 官方产品。“FairyGUI”名称、Logo 及相关品牌标识的权利归其权利人所有；官方产品与信息请访问 [FairyGUI 官网](https://fairygui.com/)。
