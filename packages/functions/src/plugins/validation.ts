import { validateCodegenEmitter } from '../codegen-emitters.js';
import type { LoadedPlugin, Plugin, PluginHookName } from './types.js';

const PLUGIN_HOOK_NAMES: readonly PluginHookName[] = ['onPublishStart', 'onPublishEnd', 'genCode'];
const PLUGIN_EXPORT_KEYS = [...PLUGIN_HOOK_NAMES, 'codegenEmitters'] as const;

const DISALLOWED_PLUGIN_OBJECT_TAGS = new Set([
	'[object Array]',
	'[object Date]',
	'[object RegExp]',
	'[object Map]',
	'[object Set]',
	'[object WeakMap]',
	'[object WeakSet]',
	'[object Error]',
	'[object Promise]',
	'[object String]',
	'[object Number]',
	'[object Boolean]',
]);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

export function isPluginObject(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== 'object') return false;
	if (Array.isArray(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return false;
	return !DISALLOWED_PLUGIN_OBJECT_TAGS.has(Object.prototype.toString.call(value));
}

/**
 * Resolve a loaded ESM/CJS plugin module into a single validated {@link Plugin} object.
 * Rejects primitive/null/array exports and mixed default + named plugin exports while
 * remaining compatible with CJS interop proxies where `mod.default[key] === mod[key]`.
 */
export function resolvePluginModuleExports(mod: unknown, pluginName: string): Plugin {
	if (!isPluginObject(mod)) {
		throw new Error(`Publish plugin "${pluginName}" must export an object.`);
	}
	const hasDefault = Object.hasOwn(mod, 'default') && mod.default !== undefined;
	if (hasDefault) {
		const defaultExport = mod.default;
		if (!isPluginObject(defaultExport)) {
			throw new Error(`Publish plugin "${pluginName}" default export must be an object.`);
		}
		for (const key of PLUGIN_EXPORT_KEYS) {
			const namedValue = mod[key];
			if (namedValue !== undefined && namedValue !== defaultExport[key]) {
				throw new Error(
					`Publish plugin "${pluginName}" mixes a default export with named export "${key}". Use either a default object export or named exports.`,
				);
			}
		}
		return validatePluginDefinition(defaultExport, pluginName);
	}
	return validatePluginDefinition(mod, pluginName);
}

/** Validate a {@link Plugin} object's hooks and `codegenEmitters`. */
export function validatePluginDefinition(value: unknown, pluginName: string): Plugin {
	if (!isPluginObject(value)) {
		throw new Error(`Publish plugin "${pluginName}" must be an object.`);
	}
	for (const hookName of PLUGIN_HOOK_NAMES) {
		const hook = value[hookName];
		if (hook !== undefined && typeof hook !== 'function') {
			throw new Error(`Publish plugin "${pluginName}" exports non-function "${hookName}" hook.`);
		}
	}
	if (value.codegenEmitters !== undefined) {
		if (!Array.isArray(value.codegenEmitters)) {
			throw new Error(`Publish plugin "${pluginName}" exports non-array "codegenEmitters".`);
		}
		for (const emitter of value.codegenEmitters) {
			validateCodegenEmitter(emitter, `Publish plugin "${pluginName}"`);
		}
	}
	return value as Plugin;
}

/** Validate a programmatically supplied {@link LoadedPlugin} entry. */
export function validateLoadedPluginEntry(entry: LoadedPlugin): LoadedPlugin {
	if (!entry || typeof entry !== 'object') {
		throw new Error('publish: Plugin entry must be an object.');
	}
	if (typeof entry.name !== 'string' || !entry.name.trim()) {
		throw new Error('publish: Plugin entry must declare a non-empty string name.');
	}
	if (entry.failureMode !== undefined && entry.failureMode !== 'abort' && entry.failureMode !== 'warn') {
		throw new Error(
			`Publish plugin "${entry.name}" has invalid failureMode "${String(entry.failureMode)}"; expected "abort" or "warn".`,
		);
	}
	validatePluginDefinition(entry.plugin, entry.name);
	return entry;
}
