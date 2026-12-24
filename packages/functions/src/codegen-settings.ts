import type { Document, Package, ProjectType, UamComponentExtensionRegistryInput } from '@openfairygui/core';
import type { CodegenEmitter } from './codegen-emitters.js';
import type { LoadedPlugin } from './plugins/types.js';
import { dirname, expandPathVariables, isAbsolutePathLike, trimTrailingSlashes } from './path-utils.js';
import type { PublishFileSystem } from './publish/contracts.js';
import type { CliCodeGenerationSettings, RootProjectSettings } from './shared-types.js';
import { normalizeTypeName } from './codegen-model.js';

const DEFAULT_CLASS_NAME_PREFIX = 'UI_';
const DEFAULT_MEMBER_NAME_PREFIX = 'm_';

export interface PublishCodeGenerationOverrides {
	/** Override `Publish.json` `codeGeneration.allowGenCode`. */
	allowGenCode?: boolean;
	/** Override output directory for generated code (resolved relative to project root when relative). */
	codePath?: string;
	/** Override codegen target language / emitter type (`codeType`). */
	codeType?: string;
	/** Override root namespace (`packageName`). */
	packageName?: string;
	/** Override generated class name prefix (default `UI_`). */
	classNamePrefix?: string;
	/** Override generated member name prefix (default `m_`). */
	memberNamePrefix?: string;
	/** Override `ignoreNoname`. */
	ignoreNoname?: boolean;
	/** Override `getMemberByName`. */
	getMemberByName?: boolean;
	/** Generate code for all selected packages even if `pkg.getGenCode()` is false. */
	forcePackageGenCode?: boolean;
	/** Ignore per-package `pkg.getCodePath()` overrides so all packages emit into the configured `codePath`. */
	ignorePackageCodePath?: boolean;
}

export interface PublishCodeGenerationResult {
	/** ID of the last matched emitter (when a single emitter ran or all packages shared one emitter). */
	emitterId?: string;
	/** Names of packages for which code was generated. */
	packages: string[];
	/** Generated files written through the codegen filesystem, sorted by path. */
	files: Array<{ path: string; size: number }>;
	/** Previously auto-generated files deleted during package cleanup, sorted by path. */
	deletedFiles: string[];
}

export interface PublishCodeGenerationOptions {
	basePath?: string;
	fs: PublishFileSystem;
	packages: Package[];
	plugins?: LoadedPlugin[];
	/** Optional target project type override (defaults to Document root projectType). */
	projectType?: ProjectType;
	/** Optional custom emitters evaluated before plugin and built-in emitters. */
	emitters?: readonly CodegenEmitter[];
	/** Optional host-injected custom component extension registry. */
	componentExtensions?: UamComponentExtensionRegistryInput;
	/** Non-destructive code generation overrides applied without mutating Document or Package instances. */
	overrides?: PublishCodeGenerationOverrides;
}

export interface ResolvedPackageCodegenPlan {
	outputDir: string;
	packageFolderName: string;
	packageNamespace: string;
	binderClassName: string;
	settings: Required<CliCodeGenerationSettings>;
}

export function resolveCodeGenerationSettings(
	doc: Document,
	overrides?: PublishCodeGenerationOverrides,
): Required<CliCodeGenerationSettings> {
	const settings = (doc.getRoot().getSettings?.() ?? {}) as RootProjectSettings;
	const publish = settings.publish ?? {};
	const codeGeneration = publish.codeGeneration as CliCodeGenerationSettings | undefined;

	const base: Required<CliCodeGenerationSettings> = !codeGeneration
		? {
				allowGenCode: true,
				classNamePrefix: 'UI_',
				memberNamePrefix: 'm_',
				packageName: '',
				ignoreNoname: false,
				getMemberByName: false,
				codePath: '',
				codeType: '',
			}
		: {
				allowGenCode: codeGeneration.allowGenCode ?? true,
				classNamePrefix: codeGeneration.classNamePrefix ?? DEFAULT_CLASS_NAME_PREFIX,
				memberNamePrefix: codeGeneration.memberNamePrefix ?? DEFAULT_MEMBER_NAME_PREFIX,
				packageName: codeGeneration.packageName ?? '',
				ignoreNoname: codeGeneration.ignoreNoname ?? false,
				getMemberByName: Boolean(codeGeneration.getMemberByName),
				codePath: codeGeneration.codePath ?? '',
				codeType: codeGeneration.codeType?.trim() ?? '',
			};

	if (!overrides) return base;
	return {
		allowGenCode: overrides.allowGenCode ?? base.allowGenCode,
		classNamePrefix: overrides.classNamePrefix ?? base.classNamePrefix,
		memberNamePrefix: overrides.memberNamePrefix ?? base.memberNamePrefix,
		packageName: overrides.packageName ?? base.packageName,
		ignoreNoname: overrides.ignoreNoname ?? base.ignoreNoname,
		getMemberByName: overrides.getMemberByName ?? base.getMemberByName,
		codePath: overrides.codePath ?? base.codePath,
		codeType: overrides.codeType !== undefined ? overrides.codeType.trim() : base.codeType,
	};
}

export function resolvePackageCodegenPlan(
	pkg: Package,
	settings: Required<CliCodeGenerationSettings>,
	options: PublishCodeGenerationOptions,
	customProperties: Record<string, unknown> = {},
	namespaceSeparator = '.',
): ResolvedPackageCodegenPlan | null {
	const packageCodePath = options.overrides?.ignorePackageCodePath ? '' : pkg.getCodePath();
	const rawCodePath = expandPathVariables(packageCodePath || settings.codePath || '', customProperties).trim();
	if (!rawCodePath) return null;

	const packageFolderName = normalizeTypeName(pkg.getName()) || 'Package';
	const outputDir = resolveCodePath(rawCodePath, options.basePath, options.fs);
	const rawPackageName = settings.packageName.trim();
	if (rawPackageName && !/^[A-Za-z_][0-9A-Za-z_]*(?:\.[A-Za-z_][0-9A-Za-z_]*)*$/u.test(rawPackageName)) {
		throw new Error(
			`codegen: Invalid packageName "${settings.packageName}"; expected dot-separated ASCII identifiers.`,
		);
	}
	const formattedPackageName =
		rawPackageName && namespaceSeparator !== '.'
			? rawPackageName.split('.').join(namespaceSeparator)
			: rawPackageName;
	const packageNamespace = formattedPackageName
		? `${formattedPackageName}${namespaceSeparator}${packageFolderName}`
		: packageFolderName;

	return {
		outputDir,
		packageFolderName,
		packageNamespace,
		binderClassName: `${packageFolderName}Binder`,
		settings,
	};
}

function resolveCodePath(codePath: string, basePath: string | undefined, fs: Pick<PublishFileSystem, 'join'>): string {
	if (isAbsolutePathLike(codePath)) return trimTrailingSlashes(codePath);
	const projectBasePath = resolveProjectBasePath(basePath);
	return projectBasePath ? trimTrailingSlashes(fs.join(projectBasePath, codePath)) : trimTrailingSlashes(codePath);
}

export function resolveProjectBasePath(basePath: string | undefined): string {
	if (!basePath) return '';
	const normalized = trimTrailingSlashes(basePath);
	const assetsMatch = normalized.match(/^(.*)[/\\]assets(?:_[^/\\]+)?$/i);
	if (assetsMatch?.[1]) return assetsMatch[1];
	return dirname(normalized);
}
