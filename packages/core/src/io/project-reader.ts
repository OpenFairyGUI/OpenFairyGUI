import { ProjectIOError } from './errors.js';
import { Document } from '../document.js';
import { ProjectType } from '../constants.js';
import { resolveFairyProjectType } from '../project-types.js';
import type { Component } from '../properties/component.js';
import type { Package } from '../properties/package.js';
import type { ProjectSettings } from '../types/settings.js';
import { assertWellFormedXml, getXmlNode, parseXML } from '../utils/xml-utils.js';
import { mapWithBoundedConcurrency, normalizeIoConcurrency } from './bounded-concurrency.js';
import { ReaderContext } from './reader-context.js';
import type { FileSystem } from './file-system.js';
import { readComponentXml } from './component-xml-reader.js';
import type { ProjectDiagnostic } from '../validation.js';
import type { ProjectReadOptions, ProjectReadResult } from './project-io-contracts.js';
import {
	checkProjectReadAbort,
	readProjectDirectory,
	rethrowIfProjectReadAborted,
} from './project-reader-discovery.js';
import { linkPackageBranchItems, readPackageDescription } from './project-package-reader.js';
import { hydratePackageImageSizes, hydratePackageResourceBytes } from './project-resource-hydration.js';
import { validateComponentXmlValues } from './project-component-xml-validation.js';

export type { ProjectReadOptions, ProjectReadResult } from './project-io-contracts.js';

type XmlNode = Record<string, unknown>;
type ProjectSettingKey = 'publish' | 'common' | 'adaptation' | 'customProperties' | 'i18n';

interface FairyProjectDescriptionNode extends XmlNode {
	id?: string;
	type?: string;
	version?: string;
}

// The editor also serializes derived accessors into some sidecars: SettingsBase.fileName repeats the
// sidecar name, and GlobalPublishSettings.include2x/3x/4x mirror includeHighResolution bits.
const DERIVED_SETTING_KEYS: Partial<Record<ProjectSettingKey, readonly string[]>> = {
	publish: ['fileName', 'include2x', 'include3x', 'include4x'],
	common: ['fileName'],
	adaptation: ['fileName'],
};

function withoutDerivedSettingKeys(key: ProjectSettingKey, value: unknown): unknown {
	const derivedKeys = DERIVED_SETTING_KEYS[key];
	if (!derivedKeys || typeof value !== 'object' || value === null || Array.isArray(value)) return value;
	const stored: Record<string, unknown> = { ...value };
	for (const derivedKey of derivedKeys) delete stored[derivedKey];
	return stored;
}

function assignSetting(settings: ProjectSettings, key: ProjectSettingKey, value: unknown): void {
	switch (key) {
		case 'publish':
			settings.publish = value as ProjectSettings['publish'];
			break;
		case 'common':
			settings.common = value as ProjectSettings['common'];
			break;
		case 'adaptation':
			settings.adaptation = value as ProjectSettings['adaptation'];
			break;
		case 'customProperties':
			settings.customProperties = value as ProjectSettings['customProperties'];
			break;
		case 'i18n':
			settings.i18n = value as ProjectSettings['i18n'];
			break;
	}
}

function getProjectBasePath(fs: FileSystem, projectPath: string): string {
	const basePath = fs.dirname(projectPath);
	return basePath === '.' ? '' : basePath;
}

export class ProjectReader {
	private readonly _fs: FileSystem;

	constructor(fs: FileSystem) {
		this._fs = fs;
	}

	async read(projectPath: string, options: ProjectReadOptions = {}): Promise<Document> {
		return this._read(projectPath, options);
	}

	async readDetailed(projectPath: string, options: ProjectReadOptions = {}): Promise<ProjectReadResult> {
		checkProjectReadAbort(options);
		const diagnostics: ProjectDiagnostic[] = [];
		try {
			const document = await this._read(projectPath, options, diagnostics);
			return {
				document,
				diagnostics,
				complete: !diagnostics.some((diagnostic) =>
					[
						'invalid_project_xml',
						'invalid_package_xml',
						'invalid_branch_package_xml',
						'invalid_component_xml',
						'invalid_settings_json',
						'unreadable_source',
						'unsupported_resource_kind',
					].includes(diagnostic.code),
				),
			};
		} catch (error) {
			rethrowIfProjectReadAborted(error, options);
			diagnostics.push({
				severity: 'error',
				code: 'invalid_project_xml',
				path: 'project',
				message: error instanceof Error ? error.message : String(error),
				sourcePath: projectPath,
			});
			return { document: null, diagnostics, complete: false };
		}
	}

	private async _read(
		projectPath: string,
		options: ProjectReadOptions,
		diagnostics?: ProjectDiagnostic[],
	): Promise<Document> {
		checkProjectReadAbort(options);
		const fs = this._fs;
		const doc = new Document();
		const basePath = getProjectBasePath(fs, projectPath);
		doc.setProjectDir(basePath);
		const ctx = new ReaderContext(doc, basePath, diagnostics);

		// 1. Parse .fairy file
		const fairyContent = await fs.readFile(projectPath);
		checkProjectReadAbort(options);
		if (diagnostics) assertWellFormedXml(fairyContent);
		const fairyXML = parseXML(fairyContent);
		const projDesc = getXmlNode<FairyProjectDescriptionNode>(fairyXML.projectDescription);
		if (projDesc) {
			const root = doc.getRoot();
			root.setProjectId(projDesc.id ?? '');
			root.setProjectType(this._resolveProjectType(projDesc.type ?? ''));
			root.setVersion(projDesc.version ?? '');
		} else {
			ctx.addDiagnostic({
				severity: 'error',
				code: 'invalid_project_xml',
				path: 'projectDescription',
				message: 'Project file must contain a projectDescription root element.',
				sourcePath: projectPath,
			});
		}

		// 2. Read settings
		await this._readSettings(ctx, options);

		// 3. Scan packages
		const assetsPath = fs.join(basePath, 'assets');
		const packageDirs =
			(await readProjectDirectory(fs, assetsPath, { diagnostics, optional: true, readOptions: options })) ?? [];

		await this._readPackageList(ctx, assetsPath, packageDirs, '', options, diagnostics !== undefined);

		const branchNames = await this._readPackageBranches(ctx, options, diagnostics !== undefined);
		if (branchNames.length > 0) {
			doc.getRoot().setBranches(branchNames);
		}
		linkPackageBranchItems(doc);

		// 4. Parse component XMLs (second pass, after all resources registered)
		const componentEntries: Array<[Component, string]> = [];
		for (const [resource, compPath] of ctx.componentPaths) {
			if (resource.propertyType !== 'Component' || !compPath) continue;
			componentEntries.push([resource as Component, compPath]);
		}
		const concurrency = normalizeIoConcurrency(options.concurrency);
		if (concurrency <= 1) {
			for (const [comp, compPath] of componentEntries) {
				checkProjectReadAbort(options);
				try {
					const compContent = await fs.readFile(compPath);
					checkProjectReadAbort(options);
					this._commitComponentXml(ctx, comp, compPath, compContent, diagnostics !== undefined);
				} catch (err) {
					rethrowIfProjectReadAborted(err, options);
					await this._recordComponentReadError(ctx, comp, compPath, err, options);
				}
			}
		} else {
			const prefetched = await mapWithBoundedConcurrency(
				componentEntries,
				concurrency,
				async ([comp, compPath]) => {
					checkProjectReadAbort(options);
					try {
						const compContent = await fs.readFile(compPath);
						checkProjectReadAbort(options);
						return { comp, compPath, compContent, error: undefined as unknown, exists: true };
					} catch (err) {
						rethrowIfProjectReadAborted(err, options);
						let exists = false;
						try {
							exists = await fs.exists(compPath);
						} catch (existsErr) {
							rethrowIfProjectReadAborted(existsErr, options);
						}
						return { comp, compPath, compContent: undefined as string | undefined, error: err, exists };
					}
				},
				() => Boolean(options.signal?.aborted),
			);
			checkProjectReadAbort(options);
			for (const entry of prefetched) {
				checkProjectReadAbort(options);
				if (entry.compContent !== undefined) {
					try {
						this._commitComponentXml(
							ctx,
							entry.comp,
							entry.compPath,
							entry.compContent,
							diagnostics !== undefined,
						);
					} catch (err) {
						rethrowIfProjectReadAborted(err, options);
						this._recordComponentDiagnostic(ctx, entry.comp, entry.compPath, err, true);
					}
				} else {
					this._recordComponentDiagnostic(ctx, entry.comp, entry.compPath, entry.error, entry.exists);
				}
			}
		}

		return doc;
	}

	private _commitComponentXml(
		ctx: ReaderContext,
		comp: Component,
		compPath: string,
		compContent: string,
		validateSyntax: boolean,
	): void {
		if (validateSyntax) {
			assertWellFormedXml(compContent);
			const componentNode = getXmlNode<XmlNode>(parseXML(compContent).component);
			if (!componentNode) throw new ProjectIOError('Component XML must contain a component root element.');
			validateComponentXmlValues(ctx, comp, compPath, componentNode);
		}
		readComponentXml(ctx, comp, compContent);
	}

	private async _recordComponentReadError(
		ctx: ReaderContext,
		comp: Component,
		compPath: string,
		err: unknown,
		options: ProjectReadOptions,
	): Promise<void> {
		let exists = false;
		try {
			exists = await this._fs.exists(compPath);
		} catch (existsErr) {
			rethrowIfProjectReadAborted(existsErr, options);
		}
		this._recordComponentDiagnostic(ctx, comp, compPath, err, exists);
	}

	private _recordComponentDiagnostic(
		ctx: ReaderContext,
		comp: Component,
		compPath: string,
		err: unknown,
		exists: boolean,
	): void {
		ctx.logger.warn(`Failed to parse component: ${compPath} — ${err}`);
		ctx.addDiagnostic({
			severity: 'error',
			code: exists ? 'invalid_component_xml' : 'missing_source',
			path: `components.${comp.getId()}`,
			message: `Failed to read component "${comp.getName()}": ${err instanceof Error ? err.message : String(err)}`,
			resourceId: comp.getId(),
			sourcePath: compPath,
		});
	}

	private async _readPackageList(
		ctx: ReaderContext,
		assetsRoot: string,
		packageDirs: readonly string[],
		branchName: string,
		options: ProjectReadOptions,
		collectDiagnostics: boolean,
	): Promise<void> {
		const fs = this._fs;
		const xmlFileName = branchName ? 'package_branch.xml' : 'package.xml';
		const errorCode = branchName ? 'invalid_branch_package_xml' : 'invalid_package_xml';
		const concurrency = normalizeIoConcurrency(options.concurrency);
		if (concurrency <= 1) {
			for (const dirName of packageDirs) {
				checkProjectReadAbort(options);
				const pkgXmlPath = fs.join(assetsRoot, dirName, xmlFileName);
				if (!(await fs.exists(pkgXmlPath))) continue;
				try {
					await this._readPackage(ctx, dirName, pkgXmlPath, branchName, options, collectDiagnostics);
				} catch (error) {
					rethrowIfProjectReadAborted(error, options);
					if (!collectDiagnostics) throw error;
					ctx.addDiagnostic({
						severity: 'error',
						code: errorCode,
						path: branchName ? `branches.${branchName}.packages.${dirName}` : `packages.${dirName}`,
						message: error instanceof Error ? error.message : String(error),
						sourcePath: pkgXmlPath,
					});
				}
			}
			return;
		}

		const prefetchedXml = await mapWithBoundedConcurrency(
			packageDirs,
			concurrency,
			async (dirName) => {
				checkProjectReadAbort(options);
				const pkgXmlPath = fs.join(assetsRoot, dirName, xmlFileName);
				if (!(await fs.exists(pkgXmlPath))) {
					return { dirName, pkgXmlPath, present: false as const };
				}
				checkProjectReadAbort(options);
				try {
					const content = await fs.readFile(pkgXmlPath);
					checkProjectReadAbort(options);
					return { dirName, pkgXmlPath, present: true as const, content, error: undefined as unknown };
				} catch (error) {
					rethrowIfProjectReadAborted(error, options);
					return {
						dirName,
						pkgXmlPath,
						present: true as const,
						content: undefined as string | undefined,
						error,
					};
				}
			},
			() => Boolean(options.signal?.aborted),
		);
		checkProjectReadAbort(options);

		for (const item of prefetchedXml) {
			checkProjectReadAbort(options);
			if (!item.present) continue;
			if (item.content === undefined) {
				if (!collectDiagnostics) throw item.error;
				ctx.addDiagnostic({
					severity: 'error',
					code: errorCode,
					path: branchName ? `branches.${branchName}.packages.${item.dirName}` : `packages.${item.dirName}`,
					message: item.error instanceof Error ? item.error.message : String(item.error),
					sourcePath: item.pkgXmlPath,
				});
				continue;
			}
			try {
				await this._readPackage(
					ctx,
					item.dirName,
					item.pkgXmlPath,
					branchName,
					options,
					collectDiagnostics,
					item.content,
				);
			} catch (error) {
				rethrowIfProjectReadAborted(error, options);
				if (!collectDiagnostics) throw error;
				ctx.addDiagnostic({
					severity: 'error',
					code: errorCode,
					path: branchName ? `branches.${branchName}.packages.${item.dirName}` : `packages.${item.dirName}`,
					message: error instanceof Error ? error.message : String(error),
					sourcePath: item.pkgXmlPath,
				});
			}
		}
	}

	private async _readPackageBranches(
		ctx: ReaderContext,
		options: ProjectReadOptions,
		collectDiagnostics = false,
	): Promise<string[]> {
		checkProjectReadAbort(options);
		const fs = this._fs;
		const dirNames =
			(await readProjectDirectory(fs, ctx.basePath, {
				diagnostics: collectDiagnostics ? ctx.diagnostics : undefined,
				readOptions: options,
			})) ?? [];

		const branchNames = dirNames
			.filter((dirName) => dirName.startsWith('assets_') && dirName.length > 'assets_'.length)
			.map((dirName) => dirName.slice('assets_'.length))
			.sort((a, b) => a.localeCompare(b));

		for (const branchName of branchNames) {
			checkProjectReadAbort(options);
			const branchAssetsPath = fs.join(ctx.basePath, `assets_${branchName}`);
			const packageDirs =
				(await readProjectDirectory(fs, branchAssetsPath, {
					diagnostics: collectDiagnostics ? ctx.diagnostics : undefined,
					readOptions: options,
				})) ?? [];

			await this._readPackageList(ctx, branchAssetsPath, packageDirs, branchName, options, collectDiagnostics);
		}

		return branchNames;
	}

	private async _readSettings(ctx: ReaderContext, options: ProjectReadOptions): Promise<void> {
		const fs = this._fs;
		const settingsPath = fs.join(ctx.basePath, 'settings');

		const settingFiles: Array<{ name: string; key: ProjectSettingKey }> = [
			{ name: 'Publish.json', key: 'publish' },
			{ name: 'Common.json', key: 'common' },
			{ name: 'Adaptation.json', key: 'adaptation' },
			{ name: 'CustomProperties.json', key: 'customProperties' },
			{ name: 'i18n.json', key: 'i18n' },
		];

		const concurrency = normalizeIoConcurrency(options.concurrency);
		const fetched = await mapWithBoundedConcurrency(
			settingFiles,
			concurrency,
			async ({ name, key }) => {
				checkProjectReadAbort(options);
				const filePath = fs.join(settingsPath, name);
				try {
					if (!(await fs.exists(filePath))) {
						return { name, key, filePath, present: false as const };
					}
					const content = await fs.readFile(filePath);
					checkProjectReadAbort(options);
					return { name, key, filePath, present: true as const, content, error: undefined as unknown };
				} catch (error) {
					rethrowIfProjectReadAborted(error, options);
					return {
						name,
						key,
						filePath,
						present: true as const,
						content: undefined as string | undefined,
						error,
					};
				}
			},
			() => Boolean(options.signal?.aborted),
		);
		checkProjectReadAbort(options);

		for (const item of fetched) {
			if (!item.present) continue;
			if (item.content === undefined) {
				ctx.addDiagnostic({
					severity: 'error',
					code: 'invalid_settings_json',
					path: `settings.${item.name}`,
					message: `Failed to read ${item.name}: ${item.error instanceof Error ? item.error.message : String(item.error)}`,
					sourcePath: item.filePath,
				});
				continue;
			}
			try {
				assignSetting(ctx.settings, item.key, withoutDerivedSettingKeys(item.key, JSON.parse(item.content)));
			} catch (error) {
				ctx.addDiagnostic({
					severity: 'error',
					code: 'invalid_settings_json',
					path: `settings.${item.name}`,
					message: `Failed to read ${item.name}: ${error instanceof Error ? error.message : String(error)}`,
					sourcePath: item.filePath,
				});
			}
		}

		ctx.document.getRoot().setSettings(ctx.settings);
	}

	private _shouldHydratePackageBytes(pkg: Package, options: ProjectReadOptions): boolean {
		if (!options.hydrateResourceBytes) return false;
		if (options.hydratePackages === undefined) return true;
		const filter = options.hydratePackages;
		const pkgId = pkg.getId();
		return filter.includes(pkg.getName()) || (pkgId !== '' && filter.includes(pkgId));
	}

	private async _readPackage(
		ctx: ReaderContext,
		dirName: string,
		pkgXmlPath: string,
		branchName = '',
		options: ProjectReadOptions = {},
		validateSyntax = false,
		preloadedContent?: string,
	): Promise<void> {
		const parsed = await readPackageDescription(
			this._fs,
			ctx,
			dirName,
			pkgXmlPath,
			branchName,
			validateSyntax,
			options,
			preloadedContent,
		);
		if (!parsed) return;
		const { pkg, packageDir, resources } = parsed;
		const shouldHydrateBytes = this._shouldHydratePackageBytes(pkg, options);
		// Skip standalone image dimension probing when binary hydration runs for this package,
		// because hydratePackageResourceBytes() already reads every image once and probes its dimensions.
		if (!shouldHydrateBytes && options.hydrateImageSizes !== false) {
			await hydratePackageImageSizes(this._fs, resources, packageDir, options);
		}
		if (shouldHydrateBytes) {
			await hydratePackageResourceBytes(this._fs, ctx, resources, packageDir, pkg.getId(), options);
		}
	}

	private _resolveProjectType(typeStr: string): number {
		const normalized = typeStr.trim();
		if (!normalized) return ProjectType.Unity;
		const resolved = resolveFairyProjectType(normalized);
		if (resolved === undefined) {
			throw new ProjectIOError(`Unsupported project type "${normalized}".`);
		}
		return resolved;
	}
}
