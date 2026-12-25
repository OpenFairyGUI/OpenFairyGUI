import type { Document } from '@openfairygui/core';
import type { PublishCodeGenerationOptions } from '../codegen.js';
import type { CodegenEmitter } from '../codegen-emitters.js';
import type { PublishOptions } from '../publish.js';
import type { CliCodeGenerationSettings } from '../shared-types.js';

export type MaybePromise<T> = T | Promise<T>;

export type PluginFailureMode = 'abort' | 'warn';

export type PluginHookName = 'onPublishStart' | 'genCode' | 'onPublishEnd';

export interface OpenFairyGuiPluginConfig {
	/** Set to `false` to opt out of OpenFairyGUI publish plugin discovery. Default: `true`. */
	publishPlugin?: boolean;
	/** When `true`, overrides `failureMode` and aborts publishing on load or execution failure. */
	required?: boolean;
	/** Default: `'abort'`. Use `'warn'` only for optional plugins that may fail safely. */
	failureMode?: PluginFailureMode;
}

export interface PluginManifest {
	name: string;
	main: string;
	/**
	 * Explicit opt-in marker identifying an OpenFairyGUI publish plugin.
	 * Directories without this marker (including FairyGUI Editor Lua/JS plugins) are skipped.
	 */
	openfairygui: true | OpenFairyGuiPluginConfig;
	required?: boolean;
	failureMode?: PluginFailureMode;
}

export interface Plugin {
	genCode?: (
		doc: Document,
		settings: Required<CliCodeGenerationSettings>,
		options: PublishCodeGenerationOptions,
	) => MaybePromise<void>;
	/**
	 * Lightweight codegen backends evaluated before built-in emitters (after `genCode`).
	 * Reuses OpenFairyGUI's package planning, identifier normalization, safe output checks, and cleanup.
	 */
	codegenEmitters?: readonly CodegenEmitter[];
	onPublishStart?: (doc: Document, options: Readonly<PublishOptions>) => MaybePromise<void>;
	onPublishEnd?: (doc: Document, options: Readonly<PublishOptions>) => MaybePromise<void>;
}

export interface LoadedPlugin {
	name: string;
	plugin: Plugin;
	failureMode?: PluginFailureMode;
}

export interface PublishPluginSummary {
	name: string;
	directory?: string;
	status: 'loaded' | 'skipped';
	failureMode: PluginFailureMode;
	hooks: PluginHookName[];
	emitterIds?: string[];
	reason?: string;
}

export type PluginModule = Plugin & { default?: Plugin };

export function formatPluginError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function shouldAbortPluginFailure(plugin: LoadedPlugin): boolean {
	return plugin.failureMode !== 'warn';
}

export function collectPluginHooks(plugin: Plugin): PluginHookName[] {
	const hooks: PluginHookName[] = [];
	if (typeof plugin.onPublishStart === 'function') hooks.push('onPublishStart');
	if (typeof plugin.genCode === 'function') hooks.push('genCode');
	if (typeof plugin.onPublishEnd === 'function') hooks.push('onPublishEnd');
	return hooks;
}
