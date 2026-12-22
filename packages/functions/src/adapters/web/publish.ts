import {
	type Document,
	type ILogger,
	type ProjectType,
	type UamComponentExtensionRegistryInput,
	formatFairyProjectType,
} from '@openfairygui/core';
import type { AtlasOptions } from '../../atlas.js';
import { resolveCodeGenerationSettings } from '../../codegen.js';
import { publish } from '../../publish.js';
import { validateDocumentComponentExtensions } from '../../publish/component-extensions.js';
import type { PublishFileSystem, PublishOutputFileSystem, PublishSourceFileSystem } from '../../publish/contracts.js';
import { resolvePublishOptions } from '../../publish/options.js';
import {
	BROWSER_PUBLISH_PROJECT_TYPES,
	type BrowserPublishProjectType,
	getPublishTargetProfile,
	resolveBrowserPublishProjectType,
} from '../../publish/target-profiles.js';
import type { CliPublishSettings, RootProjectSettings } from '../../shared-types.js';
import { assertBrowserImageSupport, createBrowserImageEncoder } from './raster.js';

export { BROWSER_PUBLISH_PROJECT_TYPES, type BrowserPublishProjectType };

export type BrowserPublishAtlasOptions = Pick<
	AtlasOptions,
	| 'maxSize'
	| 'fast'
	| 'allowRotation'
	| 'padding'
	| 'powerOfTwo'
	| 'maxAtlasIndex'
	| 'multipleOfFour'
	| 'square'
	| 'multiPage'
	| 'trimImage'
	| 'extractAlpha'
>;

export type BrowserPublishSourceFileSystem = PublishSourceFileSystem;

export type BrowserPublishOutputFileSystem = PublishOutputFileSystem;

export interface BrowserPublishOptions {
	document: Document;
	sourceFileSystem: BrowserPublishSourceFileSystem;
	outputFileSystem: BrowserPublishOutputFileSystem;
	/**
	 * Target project type for browser publishing.
	 * When omitted, uses the loaded Document root's `projectType` if browser-publishable.
	 */
	projectType?: BrowserPublishProjectType;
	output: string;
	compressed?: boolean;
	/**
	 * Override the `Publish.json` `includeHighResolution` bitmask (`0..7`: 1=2x, 2=3x, 4=4x).
	 * When omitted, publish uses `Publish.json`'s `includeHighResolution` (default `0`).
	 */
	includeHighResolution?: number;
	packages?: string[];
	branch?: string;
	atlas?: BrowserPublishAtlasOptions;
	/** Optional host-injected custom component extension registry validated before writing output. */
	componentExtensions?: UamComponentExtensionRegistryInput;
}

export interface BrowserPublishDiagnostic {
	level: 'debug' | 'info' | 'warning' | 'error';
	message: string;
	code?:
		| 'unsupported_publish_setting'
		| 'invalid_component_extension_registry'
		| 'unknown_component_extension'
		| 'component_extension_base_mismatch'
		| 'publish_failed';
	setting?: string;
	path?: string;
}

export interface BrowserPublishedFile {
	path: string;
	size: number;
}

export interface BrowserPublishResult {
	success: boolean;
	files: BrowserPublishedFile[];
	diagnostics: BrowserPublishDiagnostic[];
}

function createTrackingFileSystem(
	fileSystem: BrowserPublishOutputFileSystem,
	files: Map<string, number>,
): PublishFileSystem {
	const tracked: PublishFileSystem = {
		join: (...paths) => fileSystem.join(...paths),
		mkdir: (path) => fileSystem.mkdir(path),
		writeFileRaw: async (path, data) => {
			await fileSystem.writeFileRaw(path, data);
			files.set(path, data.byteLength);
		},
	};
	return tracked;
}

function createDiagnosticLogger(logger: ILogger, diagnostics: BrowserPublishDiagnostic[]): ILogger {
	return {
		debug(message) {
			diagnostics.push({ level: 'debug', message });
			logger.debug(message);
		},
		info(message) {
			diagnostics.push({ level: 'info', message });
			logger.info(message);
		},
		warn(message) {
			diagnostics.push({ level: 'warning', message });
			logger.warn(message);
		},
		error(message) {
			diagnostics.push({ level: 'error', message });
			logger.error(message);
		},
	};
}

function toResult(
	success: boolean,
	files: Map<string, number>,
	diagnostics: BrowserPublishDiagnostic[],
): BrowserPublishResult {
	return {
		success,
		files: [...files].map(([path, size]) => ({ path, size })),
		diagnostics,
	};
}

function unsupportedSetting(setting: string, path: string, message: string): BrowserPublishDiagnostic {
	return { level: 'error', code: 'unsupported_publish_setting', setting, path, message };
}

/**
 * Publish a loaded FairyGUI project to browser-provided storage.
 *
 * The adapter uses browser Canvas APIs for atlas composition, writes only through
 * the supplied output filesystem, and intentionally skips Node publish plugins.
 */
export async function publishBrowser(options: BrowserPublishOptions): Promise<BrowserPublishResult> {
	const files = new Map<string, number>();
	const diagnostics: BrowserPublishDiagnostic[] = [];
	const root = options.document.getRoot();
	const previousLogger = options.document.getLogger();
	options.document.setLogger(createDiagnosticLogger(previousLogger, diagnostics));

	try {
		let targetProjectType: ProjectType;
		if (options.projectType !== undefined) {
			const resolvedProjectType = resolveBrowserPublishProjectType(options.projectType);
			if (resolvedProjectType === undefined) {
				diagnostics.push(
					unsupportedSetting(
						'projectType',
						'projectType',
						`publishBrowser: unsupported project type "${String(options.projectType)}".`,
					),
				);
				return toResult(false, files, diagnostics);
			}
			targetProjectType = resolvedProjectType;
		} else {
			const docProjectType = root.getProjectType();
			const docProfile = getPublishTargetProfile(docProjectType);
			if (!docProfile.browserPublishable) {
				const typeName = formatFairyProjectType(docProjectType) ?? String(docProjectType);
				diagnostics.push(
					unsupportedSetting(
						'projectType',
						'projectType',
						`publishBrowser: project type "${typeName}" is not supported for browser publishing.`,
					),
				);
				return toResult(false, files, diagnostics);
			}
			targetProjectType = docProjectType;
		}

		const profile = getPublishTargetProfile(targetProjectType);
		const settings = (root.getSettings?.() ?? {}) as RootProjectSettings;
		const publishSettings: CliPublishSettings = settings.publish ?? {};
		const configuredFileExtension =
			typeof publishSettings.fileExtension === 'string' && publishSettings.fileExtension.trim()
				? publishSettings.fileExtension
				: undefined;
		const browserFileExtension = profile.binary.allowCustomExtension
			? (configuredFileExtension ?? profile.binary.defaultExtension)
			: profile.binary.defaultExtension;

		if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(browserFileExtension)) {
			diagnostics.push(
				unsupportedSetting(
					'fileExtension',
					'settings.publish.fileExtension',
					`publishBrowser: unsupported fileExtension "${browserFileExtension}".`,
				),
			);
			return toResult(false, files, diagnostics);
		}

		const resolved = resolvePublishOptions(options.document, {
			targetProjectType,
			fileExtension: browserFileExtension,
			compressed: options.compressed,
			includeHighResolution: options.includeHighResolution,
			packages: options.packages,
			atlas: options.atlas,
		});
		const selectedPackageNames = options.packages?.length ? new Set(options.packages) : null;
		const selectedPackages = root
			.listPackages()
			.filter((pkg) => !selectedPackageNames || selectedPackageNames.has(pkg.getName()));
		if (options.componentExtensions !== undefined) {
			const publishSettings = root.getSettings?.().publish;
			const includeBranches = ((publishSettings?.branchProcessing as number | undefined) ?? 0) === 0;
			const validated = validateDocumentComponentExtensions(
				options.document,
				selectedPackages,
				options.componentExtensions,
				{
					includeBranches,
					activeBranch: includeBranches ? '' : (options.branch ?? ''),
				},
			);
			if (validated.issues.length > 0) {
				for (const issue of validated.issues) {
					diagnostics.push({
						level: 'error',
						code: issue.code,
						path: issue.path,
						message: issue.message,
					});
				}
				return toResult(false, files, diagnostics);
			}
		}
		if (resolveCodeGenerationSettings(options.document).allowGenCode) {
			const packageIndex = selectedPackages.findIndex((pkg) => pkg.getGenCode());
			if (packageIndex >= 0) {
				const pkg = selectedPackages[packageIndex]!;
				diagnostics.push(
					unsupportedSetting(
						'codeGeneration',
						`packages[${root.listPackages().indexOf(pkg)}].publish.genCode`,
						`publishBrowser: code generation requested by package "${pkg.getName()}" is not supported.`,
					),
				);
				return toResult(false, files, diagnostics);
			}
		}
		assertBrowserImageSupport();
		const outputFileSystem = createTrackingFileSystem(options.outputFileSystem, files);
		const sourceAssetsPath = options.sourceFileSystem.join(options.document.getProjectDir(), 'assets');

		await options.document.transform(
			publish({
				output: options.output,
				targetProjectType,
				compressed: resolved.compressed,
				fileExtension: resolved.fileExtension,
				includeHighResolution: resolved.includeHighResolution,
				packages: options.packages,
				branch: options.branch,
				basePath: sourceAssetsPath,
				encoder: createBrowserImageEncoder(options.sourceFileSystem, outputFileSystem),
				atlas: {
					...options.atlas,
					readFileRaw: (path) => options.sourceFileSystem.readFileRaw(path),
				},
				fs: outputFileSystem,
				plugins: [],
				codeGeneration: false,
				...(options.componentExtensions !== undefined
					? { componentExtensions: options.componentExtensions }
					: {}),
			}),
		);

		return toResult(true, files, diagnostics);
	} catch (error) {
		diagnostics.push({
			level: 'error',
			code: 'publish_failed',
			message: error instanceof Error ? error.message : String(error),
		});
		return toResult(false, files, diagnostics);
	} finally {
		options.document.setLogger(previousLogger);
	}
}
