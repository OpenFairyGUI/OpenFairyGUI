import { defineConfig } from 'vitepress';
import { withMermaid } from 'vitepress-plugin-mermaid';
import {
	applySeoPageData,
	buildSeoHead,
	DEFAULT_SITE_URL,
	normalizeBasePath,
	resolveSiteBaseUrl,
	SITE_DESCRIPTIONS,
	transformSitemapItems,
	writeLlmsTxt,
} from './seo';

const base = normalizeBasePath(process.env.VITEPRESS_BASE ?? '/');
const rawSiteUrl = process.env.VITEPRESS_SITE_URL;
const siteUrl = resolveSiteBaseUrl(rawSiteUrl === undefined ? DEFAULT_SITE_URL : rawSiteUrl, base);

export default withMermaid(
	defineConfig({
		base,
		title: 'OpenFairyGUI',
		description: SITE_DESCRIPTIONS['zh-CN'],
		lastUpdated: true,
		sitemap: siteUrl ? { hostname: `${siteUrl}/`, transformItems: transformSitemapItems } : undefined,
		locales: {
			root: {
				label: '简体中文',
				lang: 'zh-CN',
				description: SITE_DESCRIPTIONS['zh-CN'],
				themeConfig: {
					lastUpdated: { text: '最近更新于' },
					nav: [
						{ text: '指南', link: '/guide/getting-started' },
						{ text: '参考文档', link: '/architecture-overview' },
						{ text: 'API', link: '/api/', target: '_self' },
						{
							text: '生态项目',
							items: [
								{ text: 'FairyGUI Maker', link: 'https://maker.fairygui.dev/' },
								{ text: 'FairyGUI Editor Online', link: 'https://editor.fairygui.dev/' },
							],
						},
					],
					sidebar: {
						'/guide/': [
							{
								text: '开始使用',
								items: [
									{ text: '快速开始', link: '/guide/getting-started' },
									{ text: '包与工具', link: '/guide/packages' },
									{ text: '可运行示例', link: '/guide/examples' },
									{ text: '契约与操作查询', link: '/guide/contracts' },
									{ text: '诊断与恢复', link: '/guide/diagnostics' },
									{ text: '安装版本文档', link: '/guide/installed-docs' },
									{ text: '仓库开发与验证', link: '/guide/development' },
									{ text: '开发任务指引', link: '/guide/task-recipes' },
									{ text: '真实 Agent 任务评测', link: '/guide/agent-evaluations' },
								],
							},
						],
						'/': [
							{
								text: '参考文档',
								items: [
									{ text: '架构图说明', link: '/architecture-overview' },
									{ text: '工程验证', link: '/project-validation' },
									{ text: '编辑器发布设置', link: '/editor-publish-settings' },
									{ text: 'Publish 插件', link: '/publish-plugins' },
									{ text: '发布产物恢复边界', link: '/published-project-restore-limitations' },
									{ text: 'Project XML 属性协议', link: '/project-xml-attribute-reference' },
									{
										text: 'Project XML DisplayList Tag 对齐',
										link: '/project-xml-displaylist-variants',
									},
									{ text: '二进制封包协议', link: '/fairygui-binary-package-format' },
								],
							},
						],
					},
				},
			},
			en: {
				label: 'English',
				lang: 'en-US',
				link: '/en/',
				description: SITE_DESCRIPTIONS['en-US'],
				themeConfig: {
					lastUpdated: { text: 'Last updated' },
					nav: [
						{ text: 'Guide', link: '/en/guide/getting-started' },
						{ text: 'Reference', link: '/en/architecture-overview' },
						{ text: 'API', link: '/api/', target: '_self' },
						{
							text: 'Ecosystem',
							items: [
								{ text: 'FairyGUI Maker', link: 'https://maker.fairygui.dev/en/' },
								{ text: 'FairyGUI Editor Online', link: 'https://editor.fairygui.dev/' },
							],
						},
					],
					sidebar: {
						'/en/guide/': [
							{
								text: 'Getting Started',
								items: [
									{ text: 'Quick Start', link: '/en/guide/getting-started' },
									{ text: 'Packages and Tools', link: '/en/guide/packages' },
									{ text: 'Runnable Examples', link: '/en/guide/examples' },
									{ text: 'Contracts and Operations', link: '/en/guide/contracts' },
									{ text: 'Diagnostics and Recovery', link: '/en/guide/diagnostics' },
									{ text: 'Installed Documentation', link: '/en/guide/installed-docs' },
									{ text: 'Repository Development', link: '/en/guide/development' },
									{ text: 'Development Task Recipes', link: '/en/guide/task-recipes' },
									{ text: 'Real Agent Evaluations', link: '/en/guide/agent-evaluations' },
								],
							},
						],
						'/en/': [
							{
								text: 'Reference',
								items: [
									{ text: 'Architecture Overview', link: '/en/architecture-overview' },
									{ text: 'Project Validation', link: '/en/project-validation' },
									{ text: 'Editor Publish Settings', link: '/en/editor-publish-settings' },
									{ text: 'Publish Plugins', link: '/en/publish-plugins' },
									{
										text: 'Published Project Recovery Limits',
										link: '/en/published-project-restore-limitations',
									},
									{
										text: 'Project XML Attribute Protocol',
										link: '/en/project-xml-attribute-reference',
									},
									{
										text: 'Project XML DisplayList Tag Alignment',
										link: '/en/project-xml-displaylist-variants',
									},
									{
										text: 'FairyGUI Binary Package Format',
										link: '/en/fairygui-binary-package-format',
									},
								],
							},
						],
					},
				},
			},
		},
		cleanUrls: true,
		head: [
			['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}logo.svg` }],
			['meta', { name: 'theme-color', content: '#0f766e' }],
		],
		transformPageData(pageData) {
			applySeoPageData(pageData);
		},
		transformHead(ctx) {
			return buildSeoHead(ctx, siteUrl, base);
		},
		buildEnd(siteConfig) {
			writeLlmsTxt(siteConfig, siteUrl, base);
		},
		themeConfig: {
			logo: { src: '/logo.svg', alt: 'OpenFairyGUI' },
			search: { provider: 'local' },
			socialLinks: [{ icon: 'github', link: 'https://github.com/OpenFairyGUI/OpenFairyGUI' }],
			footer: {
				message: 'MIT Licensed',
				copyright: 'OpenFairyGUI Contributors',
			},
		},
		mermaid: {
			securityLevel: 'strict',
		},
	}),
);
