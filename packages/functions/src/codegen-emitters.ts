import { type Document, type Package, ProjectType } from '@openfairygui/core';
import type { CodegenClass } from './codegen-model.js';
import type { MaybePromise } from './plugins/types.js';
import {
	type FguiTypescriptRenderVariant,
	renderFguiTypescriptCodegenFiles,
	renderUnityCodegenFiles,
} from './codegen-render.js';
import {
	CPP_RESERVED_KEYWORDS,
	renderCocos2dxCppCodegenFiles,
	renderUnrealCppCodegenFiles,
} from './codegen-render-cpp.js';
import type { ResolvedPackageCodegenPlan } from './codegen-settings.js';
import { AUTO_GENERATED_CODE_MARK } from './codegen-templates.js';

export { CPP_RESERVED_KEYWORDS };

/** Single generated source file emitted for a package. */
export interface CodegenOutputFile {
	/** Output filename inside the package code directory (must be a safe single filename). */
	readonly name: string;
	/** UTF-8 file contents. */
	readonly content: string;
}

/** Package context passed to a {@link CodegenEmitter} during rendering. */
export interface CodegenEmitContext {
	readonly doc: Document;
	readonly pkg: Package;
	readonly projectType: ProjectType;
}

/**
 * Pluggable code generator backend consuming the language-neutral {@link CodegenClass} IR.
 *
 * Built-in targets and `Plugin.codegenEmitters` share this contract so custom emitters
 * automatically inherit OpenFairyGUI's package planning, identifier normalization,
 * custom component extension checks, safe output naming, and idempotent file cleanup.
 */
export interface CodegenEmitter {
	/** Stable identifier for diagnostics and logging. */
	readonly id: string;
	/** Return `true` when this emitter handles the target project type and `codeType`. */
	matches(projectType: ProjectType, codeType: string): boolean;
	/** File extensions eligible for generated-mark cleanup in the package code directory (for example `['.ts']` or `['.h', '.cpp']`). */
	readonly cleanupExtensions: readonly string[];
	/** Leading file marker checked before deleting previously generated files. Defaults to {@link AUTO_GENERATED_CODE_MARK}. */
	readonly generatedMark?: string;
	/** Optional language-specific reserved keywords merged with the base reserved set during member normalization. */
	readonly extraReservedKeywords?: ReadonlySet<string>;
	/** Optional namespace separator used when composing `packageNamespace` (default `'.'`). */
	readonly namespaceSeparator?: string;
	/** Render all generated files for a single package. */
	renderPackage(
		classes: readonly CodegenClass[],
		plan: ResolvedPackageCodegenPlan,
		context: CodegenEmitContext,
	): MaybePromise<Iterable<CodegenOutputFile>>;
}

/** Configuration for a shared FairyGUI TypeScript emitter variant. */
export interface FguiTypescriptEmitterVariant extends FguiTypescriptRenderVariant {
	readonly id: string;
	readonly projectTypes: readonly ProjectType[];
	readonly codeTypes?: readonly string[];
	readonly extraReservedKeywords?: ReadonlySet<string>;
}

/** Create a {@link CodegenEmitter} backed by the shared FairyGUI TypeScript renderer. */
export function createFguiTypescriptCodegenEmitter(variant: FguiTypescriptEmitterVariant): CodegenEmitter {
	const projectTypeSet = new Set(variant.projectTypes);
	const codeTypeSet = variant.codeTypes ? new Set(variant.codeTypes) : null;
	const generatedMark = variant.generatedMark ?? AUTO_GENERATED_CODE_MARK;
	return {
		id: variant.id,
		matches(projectType: ProjectType, codeType: string): boolean {
			if (!projectTypeSet.has(projectType)) return false;
			return codeTypeSet ? codeTypeSet.has(codeType) : true;
		},
		cleanupExtensions: ['.ts'],
		generatedMark,
		extraReservedKeywords: variant.extraReservedKeywords,
		renderPackage(classes, plan) {
			return renderFguiTypescriptCodegenFiles(classes, plan, { ...variant, generatedMark });
		},
	};
}

const UNITY_CSHARP_CODEGEN_EMITTER: CodegenEmitter = {
	id: 'unity-csharp',
	matches(projectType: ProjectType, codeType: string): boolean {
		return projectType === ProjectType.Unity && codeType === '';
	},
	cleanupExtensions: ['.cs'],
	generatedMark: AUTO_GENERATED_CODE_MARK,
	renderPackage(classes, plan) {
		return renderUnityCodegenFiles(classes, plan, AUTO_GENERATED_CODE_MARK);
	},
};

const LAYABOX_TYPESCRIPT_CODEGEN_EMITTER = createFguiTypescriptCodegenEmitter({
	id: 'layabox-typescript',
	projectTypes: [ProjectType.LayaBox],
	runtimeNamespace: 'fgui',
	binderMethod: 'setExtension',
	runtimeImport: '',
	castStyle: 'angle-any',
});

const COCOS_CREATOR_TYPESCRIPT_CODEGEN_EMITTER = createFguiTypescriptCodegenEmitter({
	id: 'cocoscreator-typescript',
	projectTypes: [ProjectType.CocosCreator],
	runtimeNamespace: 'fgui',
	binderMethod: 'setExtension',
	runtimeImport: 'import * as fgui from "fairygui-cc";',
	castStyle: 'angle-any',
});

const THREEJS_TYPESCRIPT_CODEGEN_EMITTER = createFguiTypescriptCodegenEmitter({
	id: 'threejs-typescript',
	projectTypes: [ProjectType.ThreeJS],
	runtimeNamespace: 'fgui',
	binderMethod: 'setExtension',
	runtimeImport: 'import * as fgui from "fairygui-three";',
	castStyle: 'angle-any',
});

const EGRET_TYPESCRIPT_CODEGEN_EMITTER = createFguiTypescriptCodegenEmitter({
	id: 'egret-typescript',
	projectTypes: [ProjectType.Egret],
	runtimeNamespace: 'fgui',
	binderMethod: 'setExtension',
	runtimeImport: '',
	castStyle: 'angle-any',
	moduleStyle: 'namespace',
});

const COCOS2DX_CPP_CODEGEN_EMITTER: CodegenEmitter = {
	id: 'cocos2dx-cpp',
	matches(projectType: ProjectType, codeType: string): boolean {
		return projectType === ProjectType.Cocos2dx && codeType === '';
	},
	cleanupExtensions: ['.h', '.cpp'],
	generatedMark: AUTO_GENERATED_CODE_MARK,
	extraReservedKeywords: CPP_RESERVED_KEYWORDS,
	namespaceSeparator: '::',
	renderPackage(classes, plan) {
		return renderCocos2dxCppCodegenFiles(classes, plan, AUTO_GENERATED_CODE_MARK);
	},
};

const UNREAL_CPP_CODEGEN_EMITTER: CodegenEmitter = {
	id: 'unreal-cpp',
	matches(projectType: ProjectType, codeType: string): boolean {
		return projectType === ProjectType.Unreal && codeType === '';
	},
	cleanupExtensions: ['.h', '.cpp'],
	generatedMark: AUTO_GENERATED_CODE_MARK,
	extraReservedKeywords: CPP_RESERVED_KEYWORDS,
	renderPackage(classes, plan) {
		return renderUnrealCppCodegenFiles(classes, plan, AUTO_GENERATED_CODE_MARK);
	},
};

/** Built-in code generation emitters for officially supported FairyGUI runtimes. */
export const BUILTIN_CODEGEN_EMITTERS: readonly CodegenEmitter[] = [
	UNITY_CSHARP_CODEGEN_EMITTER,
	LAYABOX_TYPESCRIPT_CODEGEN_EMITTER,
	COCOS_CREATOR_TYPESCRIPT_CODEGEN_EMITTER,
	THREEJS_TYPESCRIPT_CODEGEN_EMITTER,
	EGRET_TYPESCRIPT_CODEGEN_EMITTER,
	COCOS2DX_CPP_CODEGEN_EMITTER,
	UNREAL_CPP_CODEGEN_EMITTER,
];

/** Validate a caller- or plugin-supplied {@link CodegenEmitter} definition. */
export function validateCodegenEmitter(value: unknown, sourceLabel: string): CodegenEmitter {
	if (!value || typeof value !== 'object') {
		throw new Error(`${sourceLabel}: codegen emitter must be an object.`);
	}
	const candidate = value as Partial<CodegenEmitter>;
	if (typeof candidate.id !== 'string' || !candidate.id.trim()) {
		throw new Error(`${sourceLabel}: codegen emitter must declare a non-empty string id.`);
	}
	if (typeof candidate.matches !== 'function') {
		throw new Error(
			`${sourceLabel}: codegen emitter "${candidate.id}" must implement matches(projectType, codeType).`,
		);
	}
	if (!Array.isArray(candidate.cleanupExtensions) || candidate.cleanupExtensions.length === 0) {
		throw new Error(
			`${sourceLabel}: codegen emitter "${candidate.id}" must declare a non-empty cleanupExtensions array.`,
		);
	}
	for (const extension of candidate.cleanupExtensions) {
		if (
			typeof extension !== 'string' ||
			!/^\.[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(extension) ||
			extension.includes('..')
		) {
			throw new Error(
				`${sourceLabel}: codegen emitter "${candidate.id}" has invalid cleanup extension "${String(extension)}".`,
			);
		}
	}
	if (
		candidate.generatedMark !== undefined &&
		(typeof candidate.generatedMark !== 'string' || !candidate.generatedMark)
	) {
		throw new Error(
			`${sourceLabel}: codegen emitter "${candidate.id}" generatedMark must be a non-empty string when provided.`,
		);
	}
	if (candidate.extraReservedKeywords !== undefined) {
		if (!(candidate.extraReservedKeywords instanceof Set)) {
			throw new Error(
				`${sourceLabel}: codegen emitter "${candidate.id}" extraReservedKeywords must be a Set when provided.`,
			);
		}
		for (const keyword of candidate.extraReservedKeywords) {
			if (typeof keyword !== 'string' || !keyword.trim()) {
				throw new Error(
					`${sourceLabel}: codegen emitter "${candidate.id}" extraReservedKeywords must contain non-empty strings.`,
				);
			}
		}
	}
	if (
		candidate.namespaceSeparator !== undefined &&
		(typeof candidate.namespaceSeparator !== 'string' || !candidate.namespaceSeparator)
	) {
		throw new Error(
			`${sourceLabel}: codegen emitter "${candidate.id}" namespaceSeparator must be a non-empty string when provided.`,
		);
	}
	if (typeof candidate.renderPackage !== 'function') {
		throw new Error(
			`${sourceLabel}: codegen emitter "${candidate.id}" must implement renderPackage(classes, plan, context).`,
		);
	}
	return candidate as CodegenEmitter;
}

/**
 * Resolve the highest-priority {@link CodegenEmitter} for a `(projectType, codeType)` pair.
 * Custom emitters are checked in order before {@link BUILTIN_CODEGEN_EMITTERS}.
 */
export function resolveCodegenEmitter(
	projectType: ProjectType,
	codeType: string,
	customEmitters: readonly CodegenEmitter[] = [],
): CodegenEmitter | null {
	for (const emitter of customEmitters) {
		if (emitter.matches(projectType, codeType)) return emitter;
	}
	for (const emitter of BUILTIN_CODEGEN_EMITTERS) {
		if (emitter.matches(projectType, codeType)) return emitter;
	}
	return null;
}
