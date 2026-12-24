import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { HeadConfig, PageData, SiteConfig, TransformContext, UserConfig } from 'vitepress';

type SitemapItem = Parameters<NonNullable<NonNullable<UserConfig['sitemap']>['transformItems']>>[0][number];

export const DEFAULT_SITE_URL = 'https://fairygui.dev';
export const SITE_NAME = 'OpenFairyGUI';
export const REPOSITORY_URL = 'https://github.com/OpenFairyGUI/OpenFairyGUI';
export const MAKER_URL = 'https://maker.fairygui.dev/';
export const MAKER_REPOSITORY_URL = 'https://github.com/OpenFairyGUI/FairyGUI-Maker';
export const EDITOR_URL = 'https://editor.fairygui.dev/';
export const OFFICIAL_FAIRYGUI_URL = 'https://fairygui.com/';

export type SeoLocale = 'zh-CN' | 'en-US';
export type SeoSection = 'home' | 'index' | 'guide' | 'reference';

export interface PageSeoMetadata {
	locale: SeoLocale;
	section: SeoSection;
	title: string;
	titleTemplate?: string | boolean;
	description: string;
	keywords: readonly string[];
	llmsLabel: string;
	llmsSummary: string;
}

export const SITE_DESCRIPTIONS: Record<SeoLocale, string> = {
	'zh-CN':
		'OpenFairyGUI 是面向 AI Agent、自动化工作流与编辑器宿主的 FairyGUI 工程工具链，提供 MCP、CLI 与 TypeScript SDK，支持读取、编辑、验证、发布及受限恢复。',
	'en-US':
		'OpenFairyGUI is an open-source FairyGUI project toolchain for AI agents, automation scripts, and editor hosts, offering MCP, CLI, and TypeScript SDKs to read, edit, validate, publish, and recover projects.',
};

export const SEO_PAGES: Record<string, PageSeoMetadata> = {
	'index.md': {
		locale: 'zh-CN',
		section: 'home',
		title: 'OpenFairyGUI — 面向 AI Agent 与自动化工作流的 FairyGUI 工具链',
		titleTemplate: false,
		description: SITE_DESCRIPTIONS['zh-CN'],
		keywords: [
			'OpenFairyGUI',
			'FairyGUI',
			'FairyGUI MCP',
			'FairyGUI CLI',
			'FairyGUI SDK',
			'FairyGUI 自动化',
			'FairyGUI Maker',
			'FairyGUI 在线编辑器',
		],
		llmsLabel: '首页',
		llmsSummary: '项目定位、核心能力、快速入口与 FairyGUI Maker / FairyGUI Editor Online 推荐项目介绍。',
	},
	'en/index.md': {
		locale: 'en-US',
		section: 'home',
		title: 'OpenFairyGUI — FairyGUI Toolchain, MCP, CLI & TypeScript SDK for AI Agents',
		titleTemplate: false,
		description: SITE_DESCRIPTIONS['en-US'],
		keywords: [
			'OpenFairyGUI',
			'FairyGUI',
			'FairyGUI MCP',
			'FairyGUI CLI',
			'FairyGUI TypeScript SDK',
			'FairyGUI automation',
			'FairyGUI Maker',
			'FairyGUI online editor',
		],
		llmsLabel: 'Home',
		llmsSummary: 'Overview of OpenFairyGUI capabilities, entrypoints, FairyGUI Maker, and FairyGUI Editor Online.',
	},
	'README.md': {
		locale: 'zh-CN',
		section: 'index',
		title: 'FairyGUI 工程文档总览与导航',
		description:
			'OpenFairyGUI 中文文档索引，汇总快速开始、包与工具、契约与诊断、工程验证、发布设置、Project XML 属性协议及 .fui 二进制封包协议。',
		keywords: ['OpenFairyGUI 文档', 'FairyGUI 文档', 'FairyGUI 协议', 'FairyGUI 工具链'],
		llmsLabel: '中文文档总览',
		llmsSummary: '全部中文指南、架构与协议参考文档索引及使用约定。',
	},
	'en/README.md': {
		locale: 'en-US',
		section: 'index',
		title: 'OpenFairyGUI Documentation Index',
		description:
			'Complete English documentation index for OpenFairyGUI covering quick start, packages, contracts, diagnostics, validation, publish settings, Project XML, and binary .fui format.',
		keywords: ['OpenFairyGUI documentation', 'FairyGUI docs', 'FairyGUI specification', 'FairyGUI SDK'],
		llmsLabel: 'English Documentation Index',
		llmsSummary: 'Complete index of English guides, architecture docs, and protocol references.',
	},
	'guide/getting-started.md': {
		locale: 'zh-CN',
		section: 'guide',
		title: 'FairyGUI MCP、CLI 与 TypeScript SDK 快速开始',
		description:
			'安装 @openfairygui/cli 与 @openfairygui/mcp，核对随包离线文档版本，配置本地 MCP 客户端并完成首个可验证的 FairyGUI 工程编辑与发布任务。',
		keywords: ['FairyGUI MCP 配置', 'FairyGUI CLI 安装', 'OpenFairyGUI 快速开始', 'ofgui', 'FairyGUI AI Agent'],
		llmsLabel: '快速开始',
		llmsSummary: '本地 MCP 接入、版本核对、首个可验证编辑任务以及 CLI / TypeScript SDK 入口。',
	},
	'en/guide/getting-started.md': {
		locale: 'en-US',
		section: 'guide',
		title: 'Getting Started with FairyGUI MCP, CLI & TypeScript SDK',
		description:
			'Install @openfairygui/cli and @openfairygui/mcp, verify installed offline docs, connect a local MCP client, and run your first validated FairyGUI project edit or CLI workflow.',
		keywords: ['FairyGUI MCP setup', 'FairyGUI CLI', 'OpenFairyGUI quick start', 'ofgui', 'AI agent FairyGUI'],
		llmsLabel: 'Getting Started',
		llmsSummary:
			'Local MCP setup, installed-version checks, first verifiable edit task, and CLI / SDK entrypoints.',
	},
	'guide/packages.md': {
		locale: 'zh-CN',
		section: 'guide',
		title: 'OpenFairyGUI 包与宿主入口选择指南',
		description:
			'对比 @openfairygui/core、functions、backend、mcp 与 cli 五个公开包的职责与子路径入口，帮助 Agent、CI 脚本与浏览器编辑器宿主选择合适 API。',
		keywords: [
			'@openfairygui/core',
			'@openfairygui/functions',
			'@openfairygui/backend',
			'@openfairygui/mcp',
			'@openfairygui/cli',
			'FairyGUI TypeScript 包',
		],
		llmsLabel: '包与工具',
		llmsSummary: '对比 core、functions、backend、mcp、cli 五个公开包及其 Node / Web 入口边界。',
	},
	'en/guide/packages.md': {
		locale: 'en-US',
		section: 'guide',
		title: 'OpenFairyGUI Packages, Runtime Entrypoints & Host Boundaries',
		description:
			'Compare @openfairygui/core, functions, backend, mcp, and cli packages and their Node, Web, and UAM subpaths to choose the right entrypoint for agents, CI, or editor hosts.',
		keywords: [
			'@openfairygui/core',
			'@openfairygui/functions',
			'@openfairygui/backend',
			'@openfairygui/mcp',
			'@openfairygui/cli',
		],
		llmsLabel: 'Packages and Tools',
		llmsSummary: 'How to choose among core, functions, backend, mcp, and cli packages and runtime subpaths.',
	},
	'guide/examples.md': {
		locale: 'zh-CN',
		section: 'guide',
		title: 'FairyGUI SDK 与 MCP 可运行示例（控制器、布局动画与发布还原）',
		description:
			'使用已发布公开包运行 FairyGUI 检查验证、版本校验编辑、三状态奖励面板控制器、入场动效、模板卡片生成、浏览器 OPFS 存储及发布恢复示例。',
		keywords: [
			'FairyGUI 示例',
			'FairyGUI MCP 示例',
			'FairyGUI 控制器自动化',
			'FairyGUI 发布恢复示例',
			'OpenFairyGUI examples',
		],
		llmsLabel: '可运行示例与消费者验证',
		llmsSummary: '基于公开包的 Node、MCP 与浏览器存储可运行示例，涵盖编辑、动画、模板生成与发布恢复。',
	},
	'en/guide/examples.md': {
		locale: 'en-US',
		section: 'guide',
		title: 'Runnable FairyGUI SDK & MCP Examples (Controllers, Animation & Publish)',
		description:
			'Run standalone Node, MCP, and browser OPFS examples covering FairyGUI validation, revision-checked editing, multi-state controllers, transitions, template generation, and publish/restore.',
		keywords: [
			'FairyGUI examples',
			'FairyGUI MCP example',
			'FairyGUI automation script',
			'FairyGUI publish restore',
			'OpenFairyGUI examples',
		],
		llmsLabel: 'Runnable Examples and Consumer Verification',
		llmsSummary:
			'Standalone Node, MCP, and browser examples covering editing, animations, templates, and publish/restore.',
	},
	'guide/contracts.md': {
		locale: 'zh-CN',
		section: 'guide',
		title: 'UAM 事务契约、Backend 方法与 MCP / CLI Schema 查询',
		description:
			'了解 OpenFairyGUI 如何从 Core 与 Backend 类型生成 UAM operation、MCP 工具输入输出 Schema、二进制资源读取及统一 CLI JSON envelope 契约。',
		keywords: ['FairyGUI UAM', 'OpenFairyGUI 契约', 'MCP Schema', 'UamTransactionOperation', 'CLI JSON envelope'],
		llmsLabel: '契约事实源与操作查询',
		llmsSummary: 'Core/Backend 派生的 UAM operation、MCP 输入输出 Schema、会话状态与资源字节读取契约。',
	},
	'en/guide/contracts.md': {
		locale: 'en-US',
		section: 'guide',
		title: 'UAM Transaction Contracts, Backend Methods & MCP / CLI Schemas',
		description:
			'Reference for OpenFairyGUI generated contracts derived from Core and Backend types: UAM operations, session state and resource byte reads, MCP tool schemas, and CLI JSON envelopes.',
		keywords: [
			'FairyGUI UAM',
			'OpenFairyGUI contracts',
			'MCP tool schema',
			'UamTransactionOperation',
			'CLI JSON envelope',
		],
		llmsLabel: 'Contract Sources and Operation Discovery',
		llmsSummary:
			'Generated UAM operations, Backend methods, session/resource byte reads, MCP schemas, and CLI JSON contracts.',
	},
	'guide/diagnostics.md': {
		locale: 'zh-CN',
		section: 'guide',
		title: 'FairyGUI 诊断码目录、错误归属与只读恢复指引',
		description:
			'查阅 OpenFairyGUI Backend、Core 事务与工程验证的完整正式诊断码、错误归属、MCP 诊断 URI 及只读排查与恢复起点说明。',
		keywords: [
			'FairyGUI 诊断码',
			'OpenFairyGUI 错误码',
			'stale_write',
			'invalid_uam',
			'BackendDiagnostic',
			'FairyGUI 工程报错',
		],
		llmsLabel: '诊断与恢复',
		llmsSummary: '正式诊断码归属、逐码恢复建议与 MCP 诊断 URI 目录（不自动修改工程）。',
	},
	'en/guide/diagnostics.md': {
		locale: 'en-US',
		section: 'guide',
		title: 'FairyGUI Diagnostic Codes, Ownership & Read-Only Recovery Guides',
		description:
			'Complete catalog of OpenFairyGUI Backend, Core transaction, and validation diagnostic codes with ownership, MCP diagnostic URIs, and read-only recovery guidance.',
		keywords: [
			'FairyGUI diagnostics',
			'OpenFairyGUI error codes',
			'stale_write',
			'invalid_uam',
			'BackendDiagnostic',
		],
		llmsLabel: 'Diagnostics and Recovery',
		llmsSummary: 'Formal diagnostic code ownership, MCP URIs, and read-only recovery starting points.',
	},
	'guide/installed-docs.md': {
		locale: 'zh-CN',
		section: 'guide',
		title: '随包离线文档语料、Agent Skill 与产品 Doctor 诊断',
		description:
			'说明 @openfairygui/backend/docs 离线文档语料如何由 ofgui docs 与 MCP openfairygui://docs/index 共用，以及如何使用只读产品 doctor 核对环境与版本。',
		keywords: ['OpenFairyGUI 离线文档', 'ofgui docs', 'openfairygui://docs/index', 'Agent Skill', 'ofgui doctor'],
		llmsLabel: '安装版本文档与产品诊断',
		llmsSummary: 'CLI 与 MCP 共用的随包离线文档语料、薄 Skill 以及只读产品 doctor 用法。',
	},
	'en/guide/installed-docs.md': {
		locale: 'en-US',
		section: 'guide',
		title: 'Installed Offline Documentation Corpus, Agent Skill & Product Doctor',
		description:
			'How @openfairygui/backend/docs serves version-matched offline documentation to CLI (`ofgui docs`) and MCP (`openfairygui://docs/index`), plus read-only product diagnostics.',
		keywords: [
			'OpenFairyGUI offline docs',
			'ofgui docs',
			'openfairygui://docs/index',
			'Agent Skill',
			'product doctor',
		],
		llmsLabel: 'Installed Documentation and Product Diagnosis',
		llmsSummary:
			'Version-matched offline corpus shared by CLI and MCP, thin agent skill, and read-only product doctor.',
	},
	'guide/development.md': {
		locale: 'zh-CN',
		section: 'guide',
		title: 'OpenFairyGUI 仓库开发、参考语料同步与 CI 验证指南',
		description:
			'面向贡献者的开发环境配置、固定版本 FairyGUI 参考子模块同步与校验、变更影响映射、check:fast / check:ci 及发布前验证流程说明。',
		keywords: ['OpenFairyGUI 贡献指南', 'pnpm repo:setup', 'check:fast', 'check:ci', 'FairyGUI 参考语料'],
		llmsLabel: '仓库开发与验证',
		llmsSummary: '贡献者环境初始化、固定参考语料同步校验、测试影响映射与 CI 门禁命令。',
	},
	'en/guide/development.md': {
		locale: 'en-US',
		section: 'guide',
		title: 'Repository Development, Reference Fixtures & CI Verification Guide',
		description:
			'Contributor guide covering Node/pnpm setup, pinned FairyGUI reference submodules, impact-mapped tests, check:fast, check:ci, and pre-release tarball verification.',
		keywords: ['OpenFairyGUI contributing', 'repo:setup', 'check:fast', 'check:ci', 'FairyGUI reference fixtures'],
		llmsLabel: 'Repository Development and Verification',
		llmsSummary: 'Reproducible repository setup, reference fixture verification, test selection, and PR gates.',
	},
	'guide/task-recipes.md': {
		locale: 'zh-CN',
		section: 'guide',
		title: 'OpenFairyGUI 开发任务指引（XML 字段、UAM 操作与协议取证）',
		description:
			'按任务类型整理扩展 Project XML 字段、新增 UAM operation、修改 Backend/MCP 契约、排查发布差异与参考语料取证的标准修改路径。',
		keywords: ['OpenFairyGUI 开发指引', 'Project XML 扩展', 'UAM operation', 'FairyGUI 协议取证'],
		llmsLabel: '开发任务指引',
		llmsSummary: '修改 XML 字段、UAM operation、Backend/MCP 契约与排查发布问题的实操路径。',
	},
	'en/guide/task-recipes.md': {
		locale: 'en-US',
		section: 'guide',
		title: 'Development Task Recipes (XML Fields, UAM Operations & Evidence)',
		description:
			'Step-by-step contributor recipes for adding Project XML fields, implementing UAM operations, updating Backend/MCP contracts, and verifying protocol evidence.',
		keywords: ['OpenFairyGUI task recipes', 'Project XML fields', 'UAM operation', 'protocol evidence'],
		llmsLabel: 'Development Task Recipes',
		llmsSummary:
			'Targeted change paths for XML fields, UAM operations, Backend/MCP updates, and publish debugging.',
	},
	'guide/agent-evaluations.md': {
		locale: 'zh-CN',
		section: 'guide',
		title: 'OpenFairyGUI 真实 Agent 任务评测与确定性验收规范',
		description:
			'说明基于真实安装 tarball 的 AI Agent 任务评测体系，覆盖检查验证、并发 revision 冲突恢复、控制器/动画编辑、安全受阻停止与发布恢复验收。',
		keywords: ['AI Agent 评测', 'MCP 评测', 'OpenFairyGUI eval', 'stale_write 恢复', '确定性验收'],
		llmsLabel: '真实 Agent 任务评测',
		llmsSummary: '基于隔离 tarball 的 Agent 评测任务、确定性验收条件与失败现场复现说明。',
	},
	'en/guide/agent-evaluations.md': {
		locale: 'en-US',
		section: 'guide',
		title: 'Real AI Agent Task Evaluations & Deterministic Verification',
		description:
			'How OpenFairyGUI evaluates AI agents against isolated installed tarballs with deterministic checks for editing, stale revision recovery, safe blocking, and publish/restore.',
		keywords: ['AI agent evaluation', 'MCP benchmark', 'OpenFairyGUI eval', 'deterministic verification'],
		llmsLabel: 'Real Agent Task Evaluations',
		llmsSummary:
			'Isolated tarball evaluation suite with deterministic oracles for editing, safe blocking, and recovery.',
	},
	'architecture-overview.md': {
		locale: 'zh-CN',
		section: 'reference',
		title: 'OpenFairyGUI 架构总览（Core、UAM、Backend 与 MCP 数据流）',
		description:
			'解析 OpenFairyGUI Monorepo 包职责边界、UAM 声明式创作契约与 Document 属性图关系、browser-safe 存储适配、会话锁与发布恢复数据流。',
		keywords: ['OpenFairyGUI 架构', 'FairyGUI UAM', 'Document Property Graph', 'browser-safe storage', 'MCP 架构'],
		llmsLabel: '架构总览',
		llmsSummary: 'Monorepo 包职责边界、UAM 与 Document 模型关系、存储适配与核心数据流。',
	},
	'en/architecture-overview.md': {
		locale: 'en-US',
		section: 'reference',
		title: 'OpenFairyGUI Architecture Overview (Core, UAM, Backend & MCP)',
		description:
			'Monorepo package boundaries, UAM declarative contract vs. Core Document Property Graph, browser-safe storage adapters, stateful sessions, and publish/restore data flows.',
		keywords: [
			'OpenFairyGUI architecture',
			'FairyGUI UAM',
			'Document Property Graph',
			'browser-safe storage',
			'MCP architecture',
		],
		llmsLabel: 'Architecture Overview',
		llmsSummary: 'Package responsibilities, UAM vs. Document boundaries, host adapters, and primary data flows.',
	},
	'project-validation.md': {
		locale: 'zh-CN',
		section: 'reference',
		title: 'FairyGUI 工程验证规范与统一诊断报告契约',
		description:
			'详解 OpenFairyGUI 对 .fairy、package.xml、component.xml、settings JSON、UAM 完整性、SVG/图片/JTA 源文件及宿主解码的只读验证与报告结构。',
		keywords: [
			'FairyGUI 工程验证',
			'ProjectValidationReport',
			'FairyGUI CI 检查',
			'package.xml 校验',
			'FairyGUI SVG 校验',
		],
		llmsLabel: '工程验证',
		llmsSummary: '工程读取、UAM 完整性、源文件与宿主解码校验范围，以及统一的验证报告契约。',
	},
	'en/project-validation.md': {
		locale: 'en-US',
		section: 'reference',
		title: 'FairyGUI Project Validation & Shared Diagnostic Report Contract',
		description:
			'Read-only FairyGUI project validation across .fairy, package.xml, component.xml, settings JSON, UAM integrity, SVG/image/JTA assets, and Node/Web decoding with shared reports.',
		keywords: [
			'FairyGUI project validation',
			'ProjectValidationReport',
			'FairyGUI CI check',
			'package.xml validation',
		],
		llmsLabel: 'Project Validation',
		llmsSummary:
			'Validation layers across reading, UAM integrity, assets, and host decoding with shared report contracts.',
	},
	'editor-publish-settings.md': {
		locale: 'zh-CN',
		section: 'reference',
		title: 'FairyGUI 编辑器发布设置（Publish.json / Common.json）字段参考',
		description:
			'完整记录 FairyGUI 工程 settings 目录中 Publish.json、Common.json、Adaptation.json、CustomProperties.json 与 i18n.json 的字段语义、默认值及发布行为。',
		keywords: [
			'FairyGUI Publish.json',
			'FairyGUI 发布设置',
			'Common.json',
			'Adaptation.json',
			'FairyGUI 命令行发布',
			'FairyGUI 图集设置',
		],
		llmsLabel: '编辑器发布设置',
		llmsSummary: 'Publish.json、Common.json 等工程设置 sidecar 的真实字段、默认值、输出路径与写回规则。',
	},
	'en/editor-publish-settings.md': {
		locale: 'en-US',
		section: 'reference',
		title: 'FairyGUI Editor Publish Settings Reference (Publish.json & Sidecars)',
		description:
			'Detailed specification of FairyGUI settings sidecar files (Publish.json, Common.json, Adaptation.json, CustomProperties.json, i18n.json), defaults, and publish behavior.',
		keywords: [
			'FairyGUI Publish.json',
			'FairyGUI publish settings',
			'Common.json',
			'Adaptation.json',
			'FairyGUI headless publish',
		],
		llmsLabel: 'Editor Publish Settings',
		llmsSummary:
			'Actual editor settings sidecar files, properties, defaults, output resolution, and publish behavior.',
	},
	'publish-plugins.md': {
		locale: 'zh-CN',
		section: 'reference',
		title: 'OpenFairyGUI Node 发布插件（Publish Plugins）机制与边界',
		description:
			'说明 OpenFairyGUI Node 自动化发布链路中 plugins/ 插件目录、manifest、生命周期钩子、安全边界、--no-plugins 选项及与 FairyGUI 编辑器插件的区别。',
		keywords: ['OpenFairyGUI Publish 插件', 'FairyGUI 发布插件', 'publishNode', 'genCode', 'FairyGUI 自动化打包'],
		llmsLabel: 'Publish 插件',
		llmsSummary: 'Node 发布链路插件目录、manifest、生命周期 hooks、安全边界与降级行为。',
	},
	'en/publish-plugins.md': {
		locale: 'en-US',
		section: 'reference',
		title: 'OpenFairyGUI Publish Plugins, Lifecycle Hooks & Host Boundaries',
		description:
			'How OpenFairyGUI Node publish plugins work: plugins/ discovery, manifests, lifecycle hooks, --no-plugins safety boundaries, and differences from FairyGUI Editor plugins.',
		keywords: ['OpenFairyGUI publish plugins', 'FairyGUI publish plugin', 'publishNode', 'genCode'],
		llmsLabel: 'Publish Plugins',
		llmsSummary:
			'Node publish plugin directories, manifests, lifecycle hooks, fallback rules, and security boundaries.',
	},
	'published-project-restore-limitations.md': {
		locale: 'zh-CN',
		section: 'reference',
		title: 'FairyGUI 发布产物（.fui / _fui.bytes）受限恢复边界与安全约束',
		description:
			'明确 OpenFairyGUI restore 从可信本地 .fui / _fui.bytes 与图集还原 FairyGUI 工程的安全约束、支持范围及无法仅凭发布产物稳定还原的工程信息。',
		keywords: ['FairyGUI 还原工程', 'FairyGUI 反编译边界', '.fui 恢复', '_fui.bytes 还原', 'ofgui restore'],
		llmsLabel: '发布产物恢复边界',
		llmsSummary: '从可信本地 .fui / _fui.bytes 产物受限恢复工程的安全边界及不可稳定还原的内容。',
	},
	'en/published-project-restore-limitations.md': {
		locale: 'en-US',
		section: 'reference',
		title: 'FairyGUI Published Artifact (.fui) Recovery Limits & Safety Boundaries',
		description:
			'Supported scope, security constraints, and information that cannot be reliably reconstructed when running OpenFairyGUI restore on trusted local .fui / _fui.bytes outputs.',
		keywords: [
			'FairyGUI restore project',
			'FairyGUI .fui recovery',
			'_fui.bytes restore',
			'ofgui restore',
			'FairyGUI decompile limits',
		],
		llmsLabel: 'Published Project Recovery Limits',
		llmsSummary:
			'Safety constraints, supported scope, and data that cannot be reliably recovered from published .fui outputs.',
	},
	'project-xml-attribute-reference.md': {
		locale: 'zh-CN',
		section: 'reference',
		title: 'FairyGUI Project XML 属性协议（package.xml / component.xml 字段全表）',
		description:
			'整理 FairyGUI 工程 package.xml、component.xml 及显示对象节点的正式 XML 属性名、别名与语义口径，作为读写器、工具链开发与工程排查参考。',
		keywords: [
			'FairyGUI package.xml',
			'FairyGUI component.xml',
			'FairyGUI XML 属性',
			'FairyGUI 工程格式',
			'OpenFairyGUI XML 协议',
		],
		llmsLabel: 'Project XML 属性协议',
		llmsSummary: 'package.xml、component.xml 及各显示节点的正式 XML 属性名、alias 与语义参考。',
	},
	'en/project-xml-attribute-reference.md': {
		locale: 'en-US',
		section: 'reference',
		title: 'FairyGUI Project XML Attribute Protocol (package.xml & component.xml)',
		description:
			'Canonical FairyGUI Project XML attribute reference covering package.xml, component.xml, and display node attributes, aliases, and node-level semantics.',
		keywords: ['FairyGUI package.xml', 'FairyGUI component.xml', 'FairyGUI XML format', 'FairyGUI XML attributes'],
		llmsLabel: 'Project XML Attribute Protocol',
		llmsSummary: 'Canonical package.xml and component.xml attributes, aliases, and node-level semantics.',
	},
	'project-xml-displaylist-variants.md': {
		locale: 'zh-CN',
		section: 'reference',
		title: 'FairyGUI component.xml displayList 标签、变体与类型对齐表',
		description:
			'固定 FairyGUI component.xml displayList 原始 XML tag、工程容器 variant 与编辑器 DisplayListItem.type 三套命名的正式映射关系，避免解析与编辑漂移。',
		keywords: ['FairyGUI displayList', 'component.xml 标签', 'DisplayListItem.type', 'FairyGUI 节点类型映射'],
		llmsLabel: 'Project XML DisplayList Tag 对齐',
		llmsSummary: 'component.xml displayList 原始 XML tag、容器变体名与编辑器 DisplayListItem.type 对齐表。',
	},
	'en/project-xml-displaylist-variants.md': {
		locale: 'en-US',
		section: 'reference',
		title: 'FairyGUI component.xml DisplayList Tag & Variant Alignment',
		description:
			'Canonical mapping between raw component.xml displayList XML tags, OpenFairyGUI protocol variants, and FairyGUI editor DisplayListItem.type names.',
		keywords: ['FairyGUI displayList', 'component.xml tags', 'DisplayListItem.type', 'FairyGUI XML variants'],
		llmsLabel: 'Project XML DisplayList Tag Alignment',
		llmsSummary:
			'Alignment among raw component.xml displayList tags, protocol variants, and editor DisplayListItem.type.',
	},
	'fairygui-binary-package-format.md': {
		locale: 'zh-CN',
		section: 'reference',
		title: 'FairyGUI 二进制封包协议（.fui / _fui.bytes V7 格式详解）',
		description:
			'详解 FairyGUI 发布二进制包（.fui / _fui.bytes）V7 协议布局，包含文件头、raw deflate 压缩、索引表、字符串表、Block 0-3 与 Component / Child 解码规则。',
		keywords: [
			'FairyGUI 二进制格式',
			'FairyGUI .fui 格式',
			'_fui.bytes 解析',
			'FairyGUI V7 协议',
			'FairyGUI 封包结构',
		],
		llmsLabel: 'FairyGUI 二进制封包协议',
		llmsSummary: '.fui / _fui.bytes V7 二进制包头、压缩策略、Block 0-3 与 Component / Child 解码协议。',
	},
	'en/fairygui-binary-package-format.md': {
		locale: 'en-US',
		section: 'reference',
		title: 'FairyGUI Binary Package Format Specification (.fui / _fui.bytes V7)',
		description:
			'Technical specification of the FairyGUI V7 binary package format (.fui / _fui.bytes): header, raw deflate compression, index/string tables, Blocks 0-3, and Component/Child decoding.',
		keywords: [
			'FairyGUI binary format',
			'FairyGUI .fui format',
			'_fui.bytes specification',
			'FairyGUI V7 protocol',
			'FairyGUI binary decoder',
		],
		llmsLabel: 'FairyGUI Binary Package Format',
		llmsSummary:
			'V7 .fui / _fui.bytes binary layout, compression, Blocks 0-3, component decoding, and runtime phase mapping.',
	},
};

export function normalizeRelativePath(relativePath: string): string {
	return relativePath.replaceAll('\\', '/').replace(/^\/+/, '');
}

export function pageRoutePath(relativePath: string): string {
	const normalized = normalizeRelativePath(relativePath);
	if (normalized === 'index.md') return '/';
	if (normalized.endsWith('/index.md')) return `/${normalized.slice(0, -'index.md'.length)}`;
	if (normalized.endsWith('.md')) return `/${normalized.slice(0, -'.md'.length)}`;
	return `/${normalized}`;
}

export function normalizeBasePath(base = '/'): string {
	const trimmed = base.trim();
	if (!trimmed || trimmed === '/') return '/';
	return `/${trimmed.replace(/^\/+|\/+$/g, '')}/`;
}

export function resolveSiteBaseUrl(siteUrl: string, base = '/'): string {
	const trimmedSiteUrl = siteUrl.trim().replace(/\/+$/, '');
	if (!trimmedSiteUrl) return '';
	const normalizedBase = normalizeBasePath(base);
	if (normalizedBase === '/') return trimmedSiteUrl;
	const basePrefix = normalizedBase.slice(0, -1);
	try {
		const parsed = new URL(trimmedSiteUrl);
		const pathname = parsed.pathname.replace(/\/+$/, '');
		if (pathname === basePrefix || pathname.endsWith(basePrefix)) {
			return trimmedSiteUrl;
		}
		parsed.pathname = `${pathname}${basePrefix}`;
		return parsed.toString().replace(/\/+$/, '');
	} catch {
		return trimmedSiteUrl.endsWith(basePrefix) ? trimmedSiteUrl : `${trimmedSiteUrl}${basePrefix}`;
	}
}

export function absoluteUrl(siteUrl: string, routePath: string, base = '/'): string {
	const normalizedRoute = routePath.startsWith('/') ? routePath : `/${routePath}`;
	const normalizedBase = normalizeBasePath(base);
	const resolvedSiteUrl = resolveSiteBaseUrl(siteUrl, normalizedBase);
	if (!resolvedSiteUrl) {
		return normalizedBase === '/' ? normalizedRoute : `${normalizedBase.slice(0, -1)}${normalizedRoute}`;
	}
	return `${resolvedSiteUrl}${normalizedRoute}`;
}

export function getPageSeo(relativePath: string): PageSeoMetadata | undefined {
	return SEO_PAGES[normalizeRelativePath(relativePath)];
}

export function getAlternateRelativePaths(relativePath: string): { zh?: string; en?: string } {
	const normalized = normalizeRelativePath(relativePath);
	const zhCandidate = normalized.startsWith('en/') ? normalized.slice(3) : normalized;
	const enCandidate = normalized.startsWith('en/') ? normalized : `en/${normalized}`;
	return {
		zh: SEO_PAGES[zhCandidate] ? zhCandidate : undefined,
		en: SEO_PAGES[enCandidate] ? enCandidate : undefined,
	};
}

export function applySeoPageData(pageData: PageData): void {
	const meta = getPageSeo(pageData.relativePath);
	if (!meta) return;
	pageData.title = meta.title;
	pageData.description = meta.description;
	if (meta.titleTemplate !== undefined) {
		pageData.titleTemplate = meta.titleTemplate;
	}
}

function serializeJsonLd(data: Record<string, unknown>): string {
	return JSON.stringify(data).replaceAll('<', '\\u003c');
}

function buildJsonLd(
	meta: PageSeoMetadata,
	siteUrl: string,
	canonicalUrl: string,
	resolvedTitle: string,
	lastUpdated?: number,
): Record<string, unknown> {
	const isEnglish = meta.locale === 'en-US';
	const homeUrl = absoluteUrl(siteUrl, isEnglish ? '/en/' : '/');
	const logoUrl = absoluteUrl(siteUrl, '/logo.svg');
	const organization = {
		'@type': 'Organization',
		name: SITE_NAME,
		url: absoluteUrl(siteUrl, '/'),
		logo: logoUrl,
		sameAs: [REPOSITORY_URL, EDITOR_URL],
	};

	if (meta.section === 'home') {
		return {
			'@context': 'https://schema.org',
			'@graph': [
				{
					'@type': 'WebSite',
					name: SITE_NAME,
					url: homeUrl,
					inLanguage: meta.locale,
					description: meta.description,
					publisher: organization,
				},
				{
					'@type': 'SoftwareApplication',
					name: SITE_NAME,
					applicationCategory: 'DeveloperApplication',
					operatingSystem: 'Cross-platform (Node.js, Browser)',
					url: homeUrl,
					description: meta.description,
					license: 'https://opensource.org/licenses/MIT',
					codeRepository: REPOSITORY_URL,
					sameAs: [REPOSITORY_URL, MAKER_URL, EDITOR_URL],
					offers: {
						'@type': 'Offer',
						price: '0',
						priceCurrency: 'USD',
					},
				},
			],
		};
	}

	const breadcrumbItems: Array<Record<string, unknown>> = [
		{
			'@type': 'ListItem',
			position: 1,
			name: SITE_NAME,
			item: homeUrl,
		},
	];

	if (meta.section === 'guide') {
		const guideHomeUrl = absoluteUrl(siteUrl, isEnglish ? '/en/guide/getting-started' : '/guide/getting-started');
		if (guideHomeUrl !== canonicalUrl) {
			breadcrumbItems.push({
				'@type': 'ListItem',
				position: 2,
				name: isEnglish ? 'Guide' : '指南',
				item: guideHomeUrl,
			});
		}
	} else if (meta.section === 'reference') {
		const referenceHomeUrl = absoluteUrl(
			siteUrl,
			isEnglish ? '/en/architecture-overview' : '/architecture-overview',
		);
		if (referenceHomeUrl !== canonicalUrl) {
			breadcrumbItems.push({
				'@type': 'ListItem',
				position: 2,
				name: isEnglish ? 'Reference' : '参考文档',
				item: referenceHomeUrl,
			});
		}
	}

	breadcrumbItems.push({
		'@type': 'ListItem',
		position: breadcrumbItems.length + 1,
		name: meta.llmsLabel,
		item: canonicalUrl,
	});

	const mainEntity: Record<string, unknown> =
		meta.section === 'index'
			? {
					'@type': 'CollectionPage',
					name: resolvedTitle,
					description: meta.description,
					inLanguage: meta.locale,
					url: canonicalUrl,
					isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: homeUrl },
					publisher: organization,
				}
			: {
					'@type': 'TechArticle',
					headline: resolvedTitle,
					description: meta.description,
					inLanguage: meta.locale,
					url: canonicalUrl,
					mainEntityOfPage: canonicalUrl,
					author: organization,
					publisher: organization,
					...(lastUpdated ? { dateModified: new Date(lastUpdated).toISOString() } : {}),
				};

	return {
		'@context': 'https://schema.org',
		'@graph': [
			mainEntity,
			{
				'@type': 'BreadcrumbList',
				itemListElement: breadcrumbItems,
			},
		],
	};
}

export function buildSeoHead(ctx: TransformContext, siteUrl: string, base = ctx.siteConfig.site.base): HeadConfig[] {
	if (ctx.pageData.isNotFound) {
		return [['meta', { name: 'robots', content: 'noindex, nofollow' }]];
	}

	const meta = getPageSeo(ctx.pageData.relativePath);
	if (!meta) return [];

	const resolvedSiteUrl = resolveSiteBaseUrl(siteUrl, base);
	const head: HeadConfig[] = [];
	const routePath = pageRoutePath(ctx.pageData.relativePath);
	const canonicalUrl = absoluteUrl(resolvedSiteUrl, routePath);
	const ogLocale = meta.locale === 'zh-CN' ? 'zh_CN' : 'en_US';
	const ogAlternateLocale = meta.locale === 'zh-CN' ? 'en_US' : 'zh_CN';

	if (meta.keywords.length > 0) {
		head.push(['meta', { name: 'keywords', content: meta.keywords.join(', ') }]);
	}

	head.push(
		['meta', { property: 'og:type', content: meta.section === 'home' ? 'website' : 'article' }],
		['meta', { property: 'og:site_name', content: SITE_NAME }],
		['meta', { property: 'og:locale', content: ogLocale }],
		['meta', { property: 'og:locale:alternate', content: ogAlternateLocale }],
		['meta', { property: 'og:title', content: ctx.title }],
		['meta', { property: 'og:description', content: ctx.description }],
		['meta', { name: 'twitter:card', content: 'summary_large_image' }],
		['meta', { name: 'twitter:title', content: ctx.title }],
		['meta', { name: 'twitter:description', content: ctx.description }],
	);

	if (resolvedSiteUrl) {
		const ogImage = absoluteUrl(resolvedSiteUrl, '/og.png');
		head.push(
			['link', { rel: 'canonical', href: canonicalUrl }],
			['meta', { property: 'og:url', content: canonicalUrl }],
			['meta', { property: 'og:image', content: ogImage }],
			['meta', { property: 'og:image:alt', content: SITE_NAME }],
			['meta', { name: 'twitter:image', content: ogImage }],
		);

		const alternates = getAlternateRelativePaths(ctx.pageData.relativePath);
		if (alternates.zh) {
			head.push([
				'link',
				{
					rel: 'alternate',
					hreflang: 'zh-CN',
					href: absoluteUrl(resolvedSiteUrl, pageRoutePath(alternates.zh)),
				},
			]);
		}
		if (alternates.en) {
			const enUrl = absoluteUrl(resolvedSiteUrl, pageRoutePath(alternates.en));
			head.push(
				['link', { rel: 'alternate', hreflang: 'en', href: enUrl }],
				['link', { rel: 'alternate', hreflang: 'x-default', href: enUrl }],
			);
		} else if (alternates.zh) {
			head.push([
				'link',
				{
					rel: 'alternate',
					hreflang: 'x-default',
					href: absoluteUrl(resolvedSiteUrl, pageRoutePath(alternates.zh)),
				},
			]);
		}

		const jsonLd = buildJsonLd(meta, resolvedSiteUrl, canonicalUrl, ctx.title, ctx.pageData.lastUpdated);
		head.push(['script', { type: 'application/ld+json' }, serializeJsonLd(jsonLd)]);
	}

	return head;
}

export function assertSeoCoverage(pages: readonly string[]): void {
	const normalizedPages = new Set(pages.map(normalizeRelativePath));
	const registeredPages = new Set(Object.keys(SEO_PAGES));

	const missing = [...normalizedPages].filter((page) => !registeredPages.has(page)).sort();
	const stale = [...registeredPages].filter((page) => !normalizedPages.has(page)).sort();

	if (missing.length > 0 || stale.length > 0) {
		const parts: string[] = [];
		if (missing.length > 0) parts.push(`missing SEO entries for: ${missing.join(', ')}`);
		if (stale.length > 0) parts.push(`stale SEO entries for: ${stale.join(', ')}`);
		throw new Error(`docs/.vitepress/seo.ts is out of sync (${parts.join('; ')}).`);
	}
}

function formatLlmsEntries(
	siteUrl: string,
	locale: SeoLocale,
	section: Extract<SeoSection, 'guide' | 'reference'>,
): string[] {
	return Object.entries(SEO_PAGES)
		.filter(([, meta]) => meta.locale === locale && meta.section === section)
		.map(
			([relativePath, meta]) =>
				`- [${meta.llmsLabel}](${absoluteUrl(siteUrl, pageRoutePath(relativePath))}): ${meta.llmsSummary}`,
		);
}

export function generateLlmsTxt(siteUrl: string, base = '/'): string {
	const effectiveOrigin = resolveSiteBaseUrl(siteUrl || DEFAULT_SITE_URL, base);
	const lines = [
		`# ${SITE_NAME}`,
		'',
		`> ${SITE_DESCRIPTIONS['en-US']}`,
		'',
		`Official documentation site: ${absoluteUrl(effectiveOrigin, '/')}`,
		`English home: ${absoluteUrl(effectiveOrigin, '/en/')}`,
		`AI-native local studio & visual preview toolkit powered by OpenFairyGUI: ${MAKER_URL} (${MAKER_REPOSITORY_URL})`,
		`Browser editor powered by OpenFairyGUI: ${EDITOR_URL}`,
		`Source repository: ${REPOSITORY_URL}`,
		`Relationship notice: OpenFairyGUI is an unofficial open-source project and is not affiliated with FairyGUI official products (${OFFICIAL_FAIRYGUI_URL}).`,
		'',
		'Authoritative agent contract rule: These online pages reflect the current repository documentation. When operating on a real project with an installed version, always inspect the installed offline documentation via `ofgui docs ls --json` (CLI) or `openfairygui://docs/index` (MCP) before constructing operations.',
		'',
		'## English Guides',
		...formatLlmsEntries(effectiveOrigin, 'en-US', 'guide'),
		'',
		'## English Architecture & Protocol Reference',
		...formatLlmsEntries(effectiveOrigin, 'en-US', 'reference'),
		'',
		'## 中文指南 (Simplified Chinese Guides)',
		...formatLlmsEntries(effectiveOrigin, 'zh-CN', 'guide'),
		'',
		'## 中文架构与协议参考 (Simplified Chinese Reference)',
		...formatLlmsEntries(effectiveOrigin, 'zh-CN', 'reference'),
		'',
		'## Optional',
		`- [English Documentation Index](${absoluteUrl(effectiveOrigin, '/en/README')}): ${SEO_PAGES['en/README.md'].llmsSummary}`,
		`- [中文文档总览](${absoluteUrl(effectiveOrigin, '/README')}): ${SEO_PAGES['README.md'].llmsSummary}`,
		`- [API Reference (TypeDoc)](${absoluteUrl(effectiveOrigin, '/api/')}): Generated TypeScript API documentation for public package entrypoints.`,
		'',
	];
	return lines.join('\n');
}

export function transformSitemapItems(items: SitemapItem[]): SitemapItem[] {
	return items.map((item) => {
		if (!item.links || item.links.length === 0) return item;
		const normalized = item.links.map((link) => ({
			...link,
			lang: link.lang === 'en-US' ? 'en' : link.lang,
		}));
		const zhLink = normalized.find((link) => link.lang === 'zh-CN');
		const enLink = normalized.find((link) => link.lang === 'en');
		const ordered = [
			...(zhLink ? [zhLink] : []),
			...(enLink ? [enLink] : []),
			...normalized.filter((link) => link.lang !== 'zh-CN' && link.lang !== 'en' && link.lang !== 'x-default'),
			...(enLink
				? [{ lang: 'x-default', url: enLink.url }]
				: zhLink
					? [{ lang: 'x-default', url: zhLink.url }]
					: []),
		];
		return { ...item, links: ordered };
	});
}

export function writeLlmsTxt(siteConfig: SiteConfig, siteUrl: string, base = siteConfig.site.base): void {
	assertSeoCoverage(siteConfig.pages);
	writeFileSync(path.join(siteConfig.outDir, 'llms.txt'), generateLlmsTxt(siteUrl, base), 'utf8');
}
