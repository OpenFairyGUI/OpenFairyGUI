import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Document } from '@openfairygui/core';
import {
	collectPluginHooks,
	formatPluginError,
	type LoadedPlugin,
	type OpenFairyGuiPluginConfig,
	type Plugin,
	type PluginFailureMode,
	type PublishPluginSummary,
} from '../../plugins/types.js';
import { isPlainObject, resolvePluginModuleExports } from '../../plugins/validation.js';

export interface DiscoveredPublishPlugin {
	/** Subdirectory name under `<projectDir>/plugins`. */
	directory: string;
	/** Resolved plugin directory path. */
	pluginDir: string;
	/** Plugin name from package.json, or the directory name when unavailable. */
	name: string;
	/** Discovery status without executing plugin JavaScript. */
	status: 'eligible' | 'skipped' | 'invalid';
	/** Effective failure mode (`'abort'` when `required: true` or unspecified). */
	failureMode: PluginFailureMode;
	/** Whether the manifest marks this plugin as required. */
	required: boolean;
	/** Canonical entrypoint file path when `status === 'eligible'`. */
	mainPath?: string;
	/** Diagnostic reason when `status !== 'eligible'`. */
	reason?: string;
	/** True when `package.json` existed and opted into OpenFairyGUI or could not be parsed. */
	reportable?: boolean;
}

export interface LoadPublishPluginsResult {
	plugins: LoadedPlugin[];
	summaries: PublishPluginSummary[];
}

function compareDirectoryNames(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

function isSubpath(baseDir: string, targetPath: string): boolean {
	const relative = path.relative(baseDir, targetPath);
	return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function isStrictSubpath(baseDir: string, targetPath: string): boolean {
	const relative = path.relative(baseDir, targetPath);
	return (
		relative.length > 0 && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
	);
}

function parseFailureMode(value: unknown, pluginLabel: string, fieldLabel: string): PluginFailureMode | undefined {
	if (value === undefined) return undefined;
	if (value === 'abort' || value === 'warn') return value;
	throw new Error(
		`Publish plugin "${pluginLabel}" has invalid ${fieldLabel} "${String(value)}"; expected "abort" or "warn".`,
	);
}

function parseRequiredFlag(value: unknown, pluginLabel: string, fieldLabel: string): boolean | undefined {
	if (value === undefined) return undefined;
	if (typeof value === 'boolean') return value;
	throw new Error(`Publish plugin "${pluginLabel}" has invalid ${fieldLabel}; expected a boolean.`);
}

async function resolvePluginMain(
	canonicalPluginsDir: string,
	canonicalPluginDir: string,
	pluginDir: string,
	pluginLabel: string,
	main: string,
): Promise<string> {
	const mainPath = path.resolve(pluginDir, main);
	if (!isStrictSubpath(path.resolve(pluginDir), mainPath)) {
		throw new Error(`Publish plugin "${pluginLabel}" main must resolve to a file inside its plugin directory.`);
	}
	if (!isSubpath(canonicalPluginsDir, canonicalPluginDir)) {
		throw new Error(`Publish plugin "${pluginLabel}" directory escapes the plugins root via symbolic link.`);
	}
	const canonicalMainPath = await fs.realpath(mainPath);
	if (!isStrictSubpath(canonicalPluginDir, canonicalMainPath)) {
		throw new Error(`Publish plugin "${pluginLabel}" main escapes its plugin directory via symbolic link.`);
	}
	const stat = await fs.stat(canonicalMainPath);
	if (!stat.isFile()) {
		throw new Error(
			`Publish plugin "${pluginLabel}" main must resolve to a regular file inside its plugin directory.`,
		);
	}
	return canonicalMainPath;
}

/**
 * Inspect `<projectDir>/plugins` and validate OpenFairyGUI publish plugin manifests without
 * executing any plugin JavaScript.
 *
 * Directories without `package.json`, hidden directories, `node_modules`, and packages without
 * an explicit `openfairygui` opt-in marker (including FairyGUI Editor Lua/JS plugins) are skipped.
 */
export async function discoverPublishPlugins(pluginsDir: string): Promise<DiscoveredPublishPlugin[]> {
	if (!pluginsDir) return [];

	let entries: Array<{ name: string; isDirectory(): boolean }>;
	try {
		entries = await fs.readdir(pluginsDir, { withFileTypes: true });
	} catch {
		return [];
	}

	let canonicalPluginsDir: string;
	try {
		canonicalPluginsDir = await fs.realpath(pluginsDir);
	} catch {
		return [];
	}

	const sortedDirectories = entries
		.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
		.sort((a, b) => compareDirectoryNames(a.name, b.name));

	const discovered: DiscoveredPublishPlugin[] = [];
	for (const entry of sortedDirectories) {
		const pluginDir = path.join(pluginsDir, entry.name);
		const manifestPath = path.join(pluginDir, 'package.json');

		let manifestLstat: Awaited<ReturnType<typeof fs.lstat>>;
		try {
			manifestLstat = await fs.lstat(manifestPath);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
				// Non-plugin support directory (for example FairyGUI Editor LuaAPI/ or TsAPI/).
				continue;
			}
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: entry.name,
				status: 'skipped',
				failureMode: 'warn',
				required: false,
				reason: `Failed to inspect package.json: ${formatPluginError(error)}`,
				reportable: true,
			});
			continue;
		}

		let canonicalPluginDir: string;
		try {
			canonicalPluginDir = await fs.realpath(pluginDir);
		} catch (error) {
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: entry.name,
				status: 'invalid',
				failureMode: 'abort',
				required: false,
				reason: `Failed to resolve plugin directory: ${formatPluginError(error)}`,
				reportable: true,
			});
			continue;
		}

		if (!isSubpath(canonicalPluginsDir, canonicalPluginDir)) {
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: entry.name,
				status: 'invalid',
				failureMode: 'abort',
				required: false,
				reason: `Publish plugin "${entry.name}" directory escapes the plugins root via symbolic link.`,
				reportable: true,
			});
			continue;
		}

		let canonicalManifestPath: string;
		try {
			canonicalManifestPath = await fs.realpath(manifestPath);
		} catch (error) {
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: entry.name,
				status: 'skipped',
				failureMode: 'warn',
				required: false,
				reason: `Malformed package.json: ${formatPluginError(error)}`,
				reportable: true,
			});
			continue;
		}

		if (manifestLstat.isSymbolicLink() && !isStrictSubpath(canonicalPluginDir, canonicalManifestPath)) {
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: entry.name,
				status: 'invalid',
				failureMode: 'abort',
				required: false,
				reason: `Publish plugin "${entry.name}" package.json escapes its plugin directory via symbolic link.`,
				reportable: true,
			});
			continue;
		}

		let raw: Record<string, unknown>;
		try {
			const content = await fs.readFile(canonicalManifestPath, 'utf-8');
			const parsed: unknown = JSON.parse(content);
			if (!isPlainObject(parsed)) {
				throw new Error('package.json must contain a JSON object.');
			}
			raw = parsed;
		} catch (error) {
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: entry.name,
				status: 'skipped',
				failureMode: 'warn',
				required: false,
				reason: `Malformed package.json: ${formatPluginError(error)}`,
				reportable: true,
			});
			continue;
		}

		const fallbackName = typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name.trim() : entry.name;

		// Explicit OpenFairyGUI opt-in marker prevents loading FairyGUI Editor Lua/JS plugins.
		const marker = raw.openfairygui;
		if (marker === undefined || marker === false) {
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: fallbackName,
				status: 'skipped',
				failureMode: 'warn',
				required: false,
				reason: 'Not marked as an OpenFairyGUI publish plugin (missing package.json "openfairygui": true).',
				reportable: false,
			});
			continue;
		}

		let config: OpenFairyGuiPluginConfig | undefined;
		if (marker !== true) {
			if (!isPlainObject(marker)) {
				discovered.push({
					directory: entry.name,
					pluginDir,
					name: fallbackName,
					status: 'invalid',
					failureMode: 'abort',
					required: false,
					reason: `Publish plugin "${fallbackName}" has invalid package.json "openfairygui" field; expected true or an object.`,
					reportable: true,
				});
				continue;
			}
			if (marker.publishPlugin !== undefined && typeof marker.publishPlugin !== 'boolean') {
				discovered.push({
					directory: entry.name,
					pluginDir,
					name: fallbackName,
					status: 'invalid',
					failureMode: 'abort',
					required: false,
					reason: `Publish plugin "${fallbackName}" has invalid package.json "openfairygui.publishPlugin" field; expected a boolean.`,
					reportable: true,
				});
				continue;
			}
			if (marker.publishPlugin === false) {
				discovered.push({
					directory: entry.name,
					pluginDir,
					name: fallbackName,
					status: 'skipped',
					failureMode: 'warn',
					required: false,
					reason: 'Disabled via package.json "openfairygui.publishPlugin": false.',
					reportable: false,
				});
				continue;
			}
			config = marker as OpenFairyGuiPluginConfig;
		}

		let required = false;
		let failureMode: PluginFailureMode = 'abort';
		try {
			const topRequired = parseRequiredFlag(raw.required, fallbackName, 'package.json "required"');
			const nestedRequired = parseRequiredFlag(
				config?.required,
				fallbackName,
				'package.json "openfairygui.required"',
			);
			const topFailureMode = parseFailureMode(raw.failureMode, fallbackName, 'package.json "failureMode"');
			const nestedFailureMode = parseFailureMode(
				config?.failureMode,
				fallbackName,
				'package.json "openfairygui.failureMode"',
			);
			required = nestedRequired ?? topRequired ?? false;
			failureMode = required ? 'abort' : (nestedFailureMode ?? topFailureMode ?? 'abort');
		} catch (error) {
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: fallbackName,
				status: 'invalid',
				failureMode: 'abort',
				required: false,
				reason: formatPluginError(error),
				reportable: true,
			});
			continue;
		}

		if (typeof raw.name !== 'string' || !raw.name.trim()) {
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: entry.name,
				status: 'invalid',
				failureMode,
				required,
				reason: `Publish plugin at "${entry.name}" is missing a non-empty string package.json "name".`,
				reportable: true,
			});
			continue;
		}
		const pluginName = raw.name.trim();

		if (typeof raw.main !== 'string' || !raw.main.trim()) {
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: pluginName,
				status: 'invalid',
				failureMode,
				required,
				reason: `Publish plugin "${pluginName}" is missing a non-empty string package.json "main".`,
				reportable: true,
			});
			continue;
		}

		try {
			const mainPath = await resolvePluginMain(
				canonicalPluginsDir,
				canonicalPluginDir,
				pluginDir,
				pluginName,
				raw.main.trim(),
			);
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: pluginName,
				status: 'eligible',
				failureMode,
				required,
				mainPath,
				reportable: true,
			});
		} catch (error) {
			discovered.push({
				directory: entry.name,
				pluginDir,
				name: pluginName,
				status: 'invalid',
				failureMode,
				required,
				reason: formatPluginError(error),
				reportable: true,
			});
		}
	}

	return discovered;
}

type CreateJitiFn = typeof import('jiti').createJiti;
let cachedCreateJitiPromise: Promise<CreateJitiFn> | undefined;

async function getCreateJiti(): Promise<CreateJitiFn> {
	if (!cachedCreateJitiPromise) {
		cachedCreateJitiPromise = import('jiti')
			.then(({ createJiti }) => createJiti)
			.catch((error) => {
				cachedCreateJitiPromise = undefined;
				throw error;
			});
	}
	return cachedCreateJitiPromise;
}

async function loadPluginModule(mainPath: string, pluginName: string): Promise<Plugin> {
	const createJiti = await getCreateJiti();
	// Disable runtime moduleCache so long-lived hosts always observe plugin edits without leaking module state,
	// while keeping fsCache enabled for fast repeat transpilation.
	const jiti = createJiti(pathToFileURL(mainPath).href, {
		moduleCache: false,
		fsCache: true,
		interopDefault: false,
	});
	const mod = await jiti.import<unknown>(mainPath);
	return resolvePluginModuleExports(mod, pluginName);
}

/**
 * Discover and load OpenFairyGUI publish plugins from `<projectDir>/plugins`, returning both
 * executable plugin entries and a structured audit summary.
 */
export async function loadPublishPluginsWithReport(
	doc: Document,
	pluginsDir: string,
): Promise<LoadPublishPluginsResult> {
	const discovered = await discoverPublishPlugins(pluginsDir);
	const logger = doc.getLogger();
	const plugins: LoadedPlugin[] = [];
	const summaries: PublishPluginSummary[] = [];
	const seenNames = new Map<string, string>();

	for (const entry of discovered) {
		if (entry.status === 'skipped') {
			if (entry.reportable) {
				logger.warn(`publish: Plugin "${entry.name}" (${entry.directory}) was skipped: ${entry.reason}`);
				summaries.push({
					name: entry.name,
					directory: entry.directory,
					status: 'skipped',
					failureMode: entry.failureMode,
					hooks: [],
					...(entry.reason ? { reason: entry.reason } : {}),
				});
			} else {
				logger.debug(
					`publish: Skipped non-OpenFairyGUI plugin directory "${entry.directory}": ${entry.reason}`,
				);
			}
			continue;
		}

		if (entry.status === 'invalid') {
			if (!entry.required && entry.failureMode === 'warn') {
				logger.warn(`publish: Plugin "${entry.name}" (${entry.directory}) was skipped: ${entry.reason}`);
				summaries.push({
					name: entry.name,
					directory: entry.directory,
					status: 'skipped',
					failureMode: 'warn',
					hooks: [],
					...(entry.reason ? { reason: entry.reason } : {}),
				});
				continue;
			}
			throw new Error(`publish: Failed to load plugin "${entry.name}": ${entry.reason}`);
		}

		const previousDir = seenNames.get(entry.name);
		if (previousDir !== undefined) {
			logger.warn(
				`publish: Duplicate plugin name "${entry.name}" found in "${entry.directory}" (already loaded from "${previousDir}").`,
			);
		}

		try {
			const plugin = await loadPluginModule(entry.mainPath!, entry.name);
			seenNames.set(entry.name, entry.directory);
			plugins.push({
				name: entry.name,
				plugin,
				failureMode: entry.failureMode,
			});
			const emitterIds = plugin.codegenEmitters?.map((emitter) => emitter.id);
			summaries.push({
				name: entry.name,
				directory: entry.directory,
				status: 'loaded',
				failureMode: entry.failureMode,
				hooks: collectPluginHooks(plugin),
				...(emitterIds && emitterIds.length > 0 ? { emitterIds } : {}),
			});
		} catch (error) {
			if (!entry.required && entry.failureMode === 'warn') {
				const reason = formatPluginError(error);
				logger.warn(`publish: Plugin "${entry.name}" (${entry.directory}) was skipped: ${reason}`);
				summaries.push({
					name: entry.name,
					directory: entry.directory,
					status: 'skipped',
					failureMode: 'warn',
					hooks: [],
					reason,
				});
				continue;
			}
			throw new Error(`publish: Failed to load plugin "${entry.name}": ${formatPluginError(error)}`, {
				cause: error,
			});
		}
	}

	return { plugins, summaries };
}

/**
 * Load OpenFairyGUI publish plugins from `<projectDir>/plugins`.
 */
export async function loadPublishPlugins(doc: Document, pluginsDir: string): Promise<LoadedPlugin[]> {
	return (await loadPublishPluginsWithReport(doc, pluginsDir)).plugins;
}

export { loadPublishPlugins as loadPlugins };
