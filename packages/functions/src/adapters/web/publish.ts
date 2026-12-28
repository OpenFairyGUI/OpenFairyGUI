import {
	type Document,
	type ILogger,
	type ProjectType,
	type UamComponentExtensionRegistryInput,
	formatFairyProjectType,
} from '@openfairygui/core';
import type { AtlasOptions } from '../../atlas.js';
import {
	type PublishCodeGenerationOverrides,
	type PublishCodeGenerationResult,
	publishCodeGeneration,
	resolveCodeGenerationSettings,
} from '../../codegen.js';
import { isAbsolutePathLike, normalizeComparablePath, trimTrailingSlashes } from '../../path-utils.js';
import { publish } from '../../publish.js';
import { validateDocumentComponentExtensions } from '../../publish/component-extensions.js';
import {
	findErrorInCauseChain,
	isPublishAbortedError,
	throwIfPublishAborted,
	type PublishProgressEvent,
	type PublishProgressPhase,
} from '../../publish/concurrency.js';
import type { PublishFileSystem, PublishOutputFileSystem, PublishSourceFileSystem } from '../../publish/contracts.js';
import { resolvePublishOptions } from '../../publish/options.js';
import {
	BROWSER_PUBLISH_PROJECT_TYPES,
	type BrowserPublishProjectType,
	getPublishTargetProfile,
	resolveBrowserPublishProjectType,
} from '../../publish/target-profiles.js';
import type { CliPublishSettings, RootProjectSettings } from '../../shared-types.js';
import { assertBrowserImageSupport, BrowserDecodeCapabilityError, createBrowserImageEncoder } from './raster.js';

export { BROWSER_PUBLISH_PROJECT_TYPES, BrowserDecodeCapabilityError, type BrowserPublishProjectType };
export type BrowserPublishProgressPhase = PublishProgressPhase;
export type BrowserPublishProgressEvent = PublishProgressEvent;
export type { PublishCodeGenerationOverrides, PublishCodeGenerationResult };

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

export type BrowserPublishCodeGenerationFileSystem = PublishFileSystem;

export interface BrowserPublishCodeGenerationOptions {
	/** Enable built-in browser-safe emitters in `publishBrowser()` (Node publish plugins remain disabled). */
	enabled: boolean;
	/**
	 * Contained relative output directory inside `outputFileSystem` (or `codeGeneration.outputFileSystem`)
	 * where generated binding code is written. Persisted `Publish.json` / `package.xml` `codePath` values
	 * are ignored so host-disk paths cannot escape browser storage.
	 * Required when `enabled: true`; absolute paths, drive prefixes, and `..` traversal are rejected.
	 */
	output?: string;
	/** Optional dedicated output filesystem for generated code (defaults to `options.outputFileSystem`). */
	outputFileSystem?: BrowserPublishCodeGenerationFileSystem;
	/** Optional overrides mirroring `PublishCodeGenerationOverrides` (excluding host-path `codePath` fields). */
	overrides?: Omit<PublishCodeGenerationOverrides, 'codePath' | 'ignorePackageCodePath'>;
}

export type BrowserPublishCodeGenerationMode = 'reject' | 'skip' | false | BrowserPublishCodeGenerationOptions;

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
	/**
	 * Controls built-in code generation during browser publishing:
	 * - omitted or `'reject'` (default, backward compatible): fail closed if project/package requests `genCode`.
	 * - `'skip'` or `false`: publish binary/atlas outputs without failing on persisted `genCode: true` flags.
	 * - `BrowserPublishCodeGenerationOptions`: run built-in browser-safe emitters into the contained `output` directory when `enabled: true` (or skip when `enabled: false`).
	 */
	codeGeneration?: BrowserPublishCodeGenerationMode;
	/**
	 * Optional bounded concurrency for browser image decoding/trimming (clamped to `1..8`,
	 * bounded by an internal decoded RGBA memory budget). Defaults to `1`.
	 */
	concurrency?: number;
	/**
	 * Optional abort signal checked at package, sprite, atlas, binary, and codegen boundaries.
	 * When aborted, `publishBrowser()` stops further work and returns `{ success: false }` with
	 * a `publish_aborted` diagnostic without rolling back files already written for earlier packages.
	 */
	signal?: AbortSignal;
	/**
	 * Optional monotonic progress callback invoked across publish phases without affecting deterministic output.
	 */
	onProgress?: (event: BrowserPublishProgressEvent) => void;
}

export interface BrowserPublishDiagnostic {
	level: 'debug' | 'info' | 'warning' | 'error';
	message: string;
	code?:
		| 'unsupported_publish_setting'
		| 'invalid_component_extension_registry'
		| 'unknown_component_extension'
		| 'component_extension_base_mismatch'
		| 'decode_capability_unavailable'
		| 'publish_aborted'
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
	/** Structured result of built-in code generation when `codeGeneration: { enabled: true, ... }` ran. */
	codeGeneration?: PublishCodeGenerationResult;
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
	codeGeneration?: PublishCodeGenerationResult,
): BrowserPublishResult {
	return {
		success,
		files: [...files].map(([path, size]) => ({ path, size })),
		...(codeGeneration !== undefined ? { codeGeneration } : {}),
		diagnostics,
	};
}

function unsupportedSetting(setting: string, path: string, message: string): BrowserPublishDiagnostic {
	return { level: 'error', code: 'unsupported_publish_setting', setting, path, message };
}

function validateContainedCodegenOutputDir(
	raw: unknown,
): { ok: true; output: string } | { ok: false; message: string } {
	if (typeof raw !== 'string') {
		return {
			ok: false,
			message: 'publishBrowser: codeGeneration.output must be a non-empty contained relative directory path.',
		};
	}
	const trimmed = raw.trim();
	if (
		!trimmed ||
		trimmed.includes('\0') ||
		/[{}]/u.test(trimmed) ||
		isAbsolutePathLike(trimmed) ||
		/^[a-zA-Z]:/u.test(trimmed) ||
		trimmed.includes(':')
	) {
		return {
			ok: false,
			message: `publishBrowser: codeGeneration.output "${raw}" must be a non-empty relative path without drive prefixes, template tokens, or leading slashes.`,
		};
	}
	const normalized = trimTrailingSlashes(trimmed.replace(/\\/g, '/'));
	if (!normalized) {
		return {
			ok: false,
			message: 'publishBrowser: codeGeneration.output must be a non-empty contained relative directory path.',
		};
	}
	const segments = normalized.split('/');
	if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
		return {
			ok: false,
			message: `publishBrowser: codeGeneration.output "${raw}" must not contain "." or ".." traversal segments.`,
		};
	}
	return { ok: true, output: segments.join('/') };
}

function createContainedCodegenFileSystem(
	targetFs: BrowserPublishCodeGenerationFileSystem,
	containedRoot: string,
): PublishFileSystem {
	const rootComparable = normalizeComparablePath(containedRoot, true);
	const assertContained = (candidatePath: string, operation: string): void => {
		if (
			typeof candidatePath !== 'string' ||
			!candidatePath ||
			candidatePath.includes('\0') ||
			candidatePath.includes(':') ||
			isAbsolutePathLike(candidatePath) ||
			/^[a-zA-Z]:/u.test(candidatePath) ||
			candidatePath.replace(/\\/g, '/').split('/').includes('..')
		) {
			throw new Error(
				`publishBrowser: code generation ${operation} path "${String(candidatePath)}" escapes contained output "${containedRoot}".`,
			);
		}
		const normalized = normalizeComparablePath(candidatePath, true);
		if (normalized !== rootComparable && !normalized.startsWith(`${rootComparable}/`)) {
			throw new Error(
				`publishBrowser: code generation ${operation} path "${candidatePath}" escapes contained output "${containedRoot}".`,
			);
		}
	};

	const wrapped: PublishFileSystem = {
		join: (...paths: string[]) => {
			const joined = targetFs.join(...paths);
			assertContained(joined, 'join');
			return joined;
		},
		mkdir: async (dirPath: string) => {
			assertContained(dirPath, 'mkdir');
			await targetFs.mkdir(dirPath);
		},
		writeFileRaw: async (filePath: string, data: Uint8Array) => {
			assertContained(filePath, 'writeFileRaw');
			await targetFs.writeFileRaw(filePath, data);
		},
	};
	if (targetFs.readdir) {
		const readdir = targetFs.readdir.bind(targetFs);
		wrapped.readdir = async (dirPath: string) => {
			assertContained(dirPath, 'readdir');
			return readdir(dirPath);
		};
	}
	if (targetFs.readFileRaw) {
		const readFileRaw = targetFs.readFileRaw.bind(targetFs);
		wrapped.readFileRaw = async (filePath: string) => {
			assertContained(filePath, 'readFileRaw');
			return readFileRaw(filePath);
		};
	}
	if (targetFs.deleteFile) {
		const deleteFile = targetFs.deleteFile.bind(targetFs);
		wrapped.deleteFile = async (filePath: string) => {
			assertContained(filePath, 'deleteFile');
			await deleteFile(filePath);
		};
	}
	if (targetFs.exists) {
		const exists = targetFs.exists.bind(targetFs);
		wrapped.exists = async (filePath: string) => {
			assertContained(filePath, 'exists');
			return exists(filePath);
		};
	}
	return wrapped;
}

type ResolvedBrowserCodegenPlan =
	| { mode: 'reject' }
	| { mode: 'skip' }
	| {
			mode: 'enabled';
			output: string;
			fs: BrowserPublishCodeGenerationFileSystem;
			overrides: PublishCodeGenerationOverrides;
	  };

function resolveBrowserCodegenPlan(
	document: Document,
	options: BrowserPublishOptions,
): { ok: true; plan: ResolvedBrowserCodegenPlan } | { ok: false; diagnostic: BrowserPublishDiagnostic } {
	const raw = options.codeGeneration;
	if (raw === undefined || raw === 'reject') {
		return { ok: true, plan: { mode: 'reject' } };
	}
	if (raw === 'skip' || raw === false) {
		return { ok: true, plan: { mode: 'skip' } };
	}
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || typeof raw.enabled !== 'boolean') {
		return {
			ok: false,
			diagnostic: unsupportedSetting(
				'codeGeneration',
				'codeGeneration',
				'publishBrowser: codeGeneration must be "reject", "skip", false, or a BrowserPublishCodeGenerationOptions object.',
			),
		};
	}
	if (!raw.enabled) {
		return { ok: true, plan: { mode: 'skip' } };
	}

	const outputCheck = validateContainedCodegenOutputDir(raw.output);
	if (!outputCheck.ok) {
		return {
			ok: false,
			diagnostic: unsupportedSetting('codeGeneration', 'codeGeneration.output', outputCheck.message),
		};
	}

	const rawOverrides = raw.overrides as Record<string, unknown> | undefined;
	if (rawOverrides !== undefined) {
		if (typeof rawOverrides !== 'object' || rawOverrides === null || Array.isArray(rawOverrides)) {
			return {
				ok: false,
				diagnostic: unsupportedSetting(
					'codeGeneration',
					'codeGeneration.overrides',
					'publishBrowser: codeGeneration.overrides must be a plain object when provided.',
				),
			};
		}
		if ('codePath' in rawOverrides && rawOverrides.codePath !== undefined) {
			return {
				ok: false,
				diagnostic: unsupportedSetting(
					'codeGeneration',
					'codeGeneration.overrides.codePath',
					'publishBrowser: codeGeneration.overrides.codePath is not allowed; specify contained codeGeneration.output instead.',
				),
			};
		}
		if ('ignorePackageCodePath' in rawOverrides && rawOverrides.ignorePackageCodePath !== undefined) {
			return {
				ok: false,
				diagnostic: unsupportedSetting(
					'codeGeneration',
					'codeGeneration.overrides.ignorePackageCodePath',
					'publishBrowser: codeGeneration always ignores package codePath overrides for browser containment.',
				),
			};
		}
	}

	const codegenFs = raw.outputFileSystem ?? options.outputFileSystem;
	if (
		!codegenFs ||
		typeof codegenFs.join !== 'function' ||
		typeof codegenFs.mkdir !== 'function' ||
		typeof codegenFs.writeFileRaw !== 'function'
	) {
		return {
			ok: false,
			diagnostic: unsupportedSetting(
				'codeGeneration',
				'codeGeneration.outputFileSystem',
				'publishBrowser: codeGeneration.outputFileSystem must implement join(), mkdir(), and writeFileRaw().',
			),
		};
	}

	const overrides: PublishCodeGenerationOverrides = {
		...(raw.overrides ?? {}),
		codePath: outputCheck.output,
		ignorePackageCodePath: true,
	};
	const resolvedSettings = resolveCodeGenerationSettings(document, overrides);
	const rawPackageName = resolvedSettings.packageName.trim();
	if (rawPackageName && !/^[A-Za-z_][0-9A-Za-z_]*(?:\.[A-Za-z_][0-9A-Za-z_]*)*$/u.test(rawPackageName)) {
		return {
			ok: false,
			diagnostic: unsupportedSetting(
				'codeGeneration',
				'codeGeneration.overrides.packageName',
				`publishBrowser: invalid codeGeneration packageName "${resolvedSettings.packageName}"; expected dot-separated ASCII identifiers.`,
			),
		};
	}
	if (resolvedSettings.classNamePrefix && !/^[A-Za-z_][0-9A-Za-z_]*$/u.test(resolvedSettings.classNamePrefix)) {
		return {
			ok: false,
			diagnostic: unsupportedSetting(
				'codeGeneration',
				'codeGeneration.overrides.classNamePrefix',
				`publishBrowser: invalid codeGeneration classNamePrefix "${resolvedSettings.classNamePrefix}"; expected an ASCII identifier prefix.`,
			),
		};
	}
	if (resolvedSettings.memberNamePrefix && !/^[A-Za-z_][0-9A-Za-z_]*$/u.test(resolvedSettings.memberNamePrefix)) {
		return {
			ok: false,
			diagnostic: unsupportedSetting(
				'codeGeneration',
				'codeGeneration.overrides.memberNamePrefix',
				`publishBrowser: invalid codeGeneration memberNamePrefix "${resolvedSettings.memberNamePrefix}"; expected an ASCII identifier prefix.`,
			),
		};
	}

	return {
		ok: true,
		plan: {
			mode: 'enabled',
			output: outputCheck.output,
			fs: codegenFs,
			overrides,
		},
	};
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
		throwIfPublishAborted(options.signal);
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
		const codegenPlanResult = resolveBrowserCodegenPlan(options.document, options);
		if (!codegenPlanResult.ok) {
			diagnostics.push(codegenPlanResult.diagnostic);
			return toResult(false, files, diagnostics);
		}
		const codegenPlan = codegenPlanResult.plan;

		if (codegenPlan.mode === 'reject' && resolveCodeGenerationSettings(options.document).allowGenCode) {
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
				concurrency: options.concurrency,
				signal: options.signal,
				onProgress: options.onProgress,
				...(options.componentExtensions !== undefined
					? { componentExtensions: options.componentExtensions }
					: {}),
			}),
		);

		let codeGenerationResult: PublishCodeGenerationResult | undefined;
		if (codegenPlan.mode === 'enabled') {
			throwIfPublishAborted(options.signal);
			const containedFs = createContainedCodegenFileSystem(codegenPlan.fs, codegenPlan.output);
			codeGenerationResult = await publishCodeGeneration(options.document, {
				fs: containedFs,
				packages: selectedPackages,
				plugins: [],
				projectType: targetProjectType,
				...(options.componentExtensions !== undefined
					? { componentExtensions: options.componentExtensions }
					: {}),
				overrides: codegenPlan.overrides,
			});
			options.onProgress?.({ phase: 'codegen', completed: 1, total: 1 });
		}

		return toResult(true, files, diagnostics, codeGenerationResult);
	} catch (error) {
		if (isPublishAbortedError(error, options.signal)) {
			diagnostics.push({
				level: 'error',
				code: 'publish_aborted',
				message: error instanceof Error ? error.message : String(error),
			});
			return toResult(false, files, diagnostics);
		}
		const decodeCapabilityError = findErrorInCauseChain(
			error,
			(value): value is BrowserDecodeCapabilityError => value instanceof BrowserDecodeCapabilityError,
		);
		if (decodeCapabilityError) {
			diagnostics.push({
				level: 'error',
				code: 'decode_capability_unavailable',
				message: error instanceof Error ? error.message : decodeCapabilityError.message,
			});
			return toResult(false, files, diagnostics);
		}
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
