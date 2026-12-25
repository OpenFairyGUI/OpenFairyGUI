import { randomUUID } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { type Document, validateSafeSvgSource } from '@openfairygui/core';
import {
	type PublishCodeGenerationOverrides,
	type PublishCodeGenerationResult,
	resolveProjectBasePath,
} from '../../codegen.js';
import { collectPluginHooks, type LoadedPlugin, type PublishPluginSummary } from '../../plugins/types.js';
import type {
	AtlasRasterBackend,
	AtlasRasterInput,
	AtlasRasterPipeline,
	PublishFileSystem,
} from '../../publish/contracts.js';
import { type PublishOptions, publish, resolvePublishOptions } from '../../publish.js';
import { MAX_IMAGE_PIXELS } from './image-limits.js';
import { type LoadPublishPluginsResult, loadPublishPluginsWithReport } from './plugins.js';

interface NodePublishFileSystem extends PublishFileSystem {
	readFileRaw(path: string): Promise<Uint8Array>;
}

export interface PublishNodeResult {
	/** Files written through the publish filesystem or atlas writer; final absolute paths and byte sizes. */
	files: Array<{ path: string; size: number }>;
	/** Code generation files emitted when code generation runs; final absolute paths and byte sizes. */
	codeFiles?: Array<{ path: string; size: number }>;
	/** Previously auto-generated code files deleted during cleanup. */
	deletedCodeFiles?: string[];
	/** Matched codegen emitter ID when code generation ran with a single emitter. */
	codeEmitterId?: string;
	/** OpenFairyGUI publish plugins loaded or skipped with warnings during this publish run. */
	plugins?: PublishPluginSummary[];
}

export type { PublishCodeGenerationOverrides, PublishCodeGenerationResult };

/**
 * Optional in-memory source-byte overlay for `publishNode()`.
 * - Return a `Uint8Array` to supply file bytes directly from memory without reading disk.
 * - Return `null` to treat the path as missing (raises `ENOENT` instead of falling back to disk).
 * - Return `undefined` to fall back to the default Node filesystem read.
 */
export type PublishSourceBytesResolver = (filePath: string) => Uint8Array | null | undefined;

export interface PublishNodeOptions
	extends Omit<
		PublishOptions,
		'atlas' | 'basePath' | 'codeGenerationFs' | 'encoder' | 'fs' | 'onCodeGenerationResult' | 'plugins'
	> {
	document: Document;
	/**
	 * Assets directory. Defaults to `<document project dir>/assets` when available.
	 */
	assetsPath?: string;
	/**
	 * Override the standard Sharp raster backend.
	 */
	encoder?: AtlasRasterBackend;
	/**
	 * Supply already-loaded hooks. Pass an empty array to skip project plugin discovery.
	 */
	plugins?: LoadedPlugin[];
	/**
	 * Allow automatic discovery and execution of project plugins under `<projectDir>/plugins`.
	 * Ignored when `plugins` is explicitly supplied. Default: true.
	 */
	allowProjectPlugins?: boolean;
	/**
	 * Optional in-memory source-byte overlay consulted before reading project asset files from disk.
	 */
	resolveSourceBytes?: PublishSourceBytesResolver;
	atlas?: Omit<NonNullable<PublishOptions['atlas']>, 'readFileRaw'>;
}

function createSourceNotFoundError(filePath: string): NodeJS.ErrnoException {
	const error = new Error(`ENOENT: no such file or directory, open '${filePath}'`) as NodeJS.ErrnoException;
	error.code = 'ENOENT';
	error.path = filePath;
	return error;
}

function createNodePublishFileSystem(
	files: Set<string>,
	resolveSourceBytes?: PublishSourceBytesResolver,
): NodePublishFileSystem {
	return {
		async readFileRaw(filePath: string): Promise<Uint8Array> {
			const resolved = resolveSourceBytes?.(filePath);
			if (resolved === null) {
				throw createSourceNotFoundError(filePath);
			}
			if (resolved instanceof Uint8Array) {
				return new Uint8Array(resolved);
			}
			const data = await fs.readFile(filePath);
			return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		},
		async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
			await fs.mkdir(path.dirname(filePath), { recursive: true });
			await fs.writeFile(filePath, data);
			files.add(path.resolve(filePath));
		},
		async mkdir(dirPath: string): Promise<void> {
			await fs.mkdir(dirPath, { recursive: true });
		},
		async readdir(dirPath: string): Promise<string[]> {
			return fs.readdir(dirPath);
		},
		async deleteFile(filePath: string): Promise<void> {
			await fs.rm(filePath, { force: true });
			files.delete(path.resolve(filePath));
		},
		join(...paths: string[]): string {
			return path.join(...paths);
		},
	};
}

function resolveNodeAssetsPath(document: Document, assetsPath: string | undefined): string | undefined {
	if (assetsPath) return assetsPath;
	const projectDir = document.getProjectDir?.() ?? '';
	if (!projectDir) return undefined;
	return path.join(projectDir, 'assets');
}

function isPotentialSvgBytes(bytes: Uint8Array): boolean {
	let offset = 0;
	if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) offset = 3;
	while (
		offset < bytes.byteLength &&
		(bytes[offset] === 0x20 || bytes[offset] === 0x09 || bytes[offset] === 0x0a || bytes[offset] === 0x0d)
	) {
		offset += 1;
	}
	return offset < bytes.byteLength && bytes[offset] === 0x3c;
}

async function retryWindowsRename(from: string, to: string): Promise<void> {
	for (let attempt = 0; ; attempt++) {
		try {
			await fs.rename(from, to);
			return;
		} catch (error) {
			const code = (error as NodeJS.ErrnoException | null)?.code;
			const transient = process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '');
			if (attempt >= 7 || !transient) throw error;
			await new Promise((resolve) => setTimeout(resolve, 10 * 2 ** attempt));
		}
	}
}

function sanitizeSvgForNodeRaster(bytes: Uint8Array): Buffer {
	return Buffer.from(validateSafeSvgSource(bytes), 'utf8');
}

function wrapEncoderWithSourceBytes(
	encoder: AtlasRasterBackend,
	resolveSourceBytes: PublishSourceBytesResolver,
): AtlasRasterBackend {
	return (input: AtlasRasterInput): AtlasRasterPipeline => {
		if (typeof input === 'string') {
			const resolved = resolveSourceBytes(input);
			if (resolved === null) {
				throw createSourceNotFoundError(input);
			}
			if (resolved instanceof Uint8Array) {
				const safeInput =
					/\.svg$/i.test(input) || isPotentialSvgBytes(resolved)
						? sanitizeSvgForNodeRaster(resolved)
						: new Uint8Array(resolved);
				return encoder(safeInput);
			}
		}
		return encoder(input);
	};
}

async function loadSharpBackend(
	resolveSourceBytes?: PublishSourceBytesResolver,
): Promise<AtlasRasterBackend | undefined> {
	try {
		const loaded = await import('sharp');
		type RawSharp = (input: AtlasRasterInput, options?: { limitInputPixels?: number }) => AtlasRasterPipeline;
		const sharpModule = loaded as unknown as { default?: RawSharp };
		const rawSharp = sharpModule.default ?? (loaded as unknown as RawSharp);
		if (typeof rawSharp !== 'function') return undefined;
		return (input: AtlasRasterInput): AtlasRasterPipeline => {
			if (input instanceof Uint8Array) {
				const safeInput = isPotentialSvgBytes(input) ? sanitizeSvgForNodeRaster(input) : input;
				return rawSharp(safeInput, { limitInputPixels: MAX_IMAGE_PIXELS });
			}
			if (typeof input === 'string') {
				const resolved = resolveSourceBytes?.(input);
				if (resolved === null) {
					throw createSourceNotFoundError(input);
				}
				if (resolved instanceof Uint8Array) {
					const safeInput =
						/\.svg$/i.test(input) || isPotentialSvgBytes(resolved)
							? sanitizeSvgForNodeRaster(resolved)
							: resolved;
					return rawSharp(safeInput, { limitInputPixels: MAX_IMAGE_PIXELS });
				}
				if (/\.svg$/i.test(input)) {
					const bytes = fsSync.readFileSync(input);
					const safeBytes = sanitizeSvgForNodeRaster(
						new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
					);
					return rawSharp(safeBytes, { limitInputPixels: MAX_IMAGE_PIXELS });
				}
				return rawSharp(input, { limitInputPixels: MAX_IMAGE_PIXELS });
			}
			return rawSharp(input);
		};
	} catch {
		return undefined;
	}
}

async function loadNodePublishPluginsWithReport(
	document: Document,
	assetsPath: string | undefined,
): Promise<LoadPublishPluginsResult> {
	const projectDir = document.getProjectDir?.() || (assetsPath ? resolveProjectBasePath(assetsPath) : '');
	if (!projectDir) return { plugins: [], summaries: [] };
	return loadPublishPluginsWithReport(document, path.join(projectDir, 'plugins'));
}

async function validateStagedOutputTarget(
	output: string,
): Promise<{ target: string; parent: string; name: string; existed: boolean }> {
	const target = path.resolve(output);
	const parent = path.dirname(target);
	const name = path.basename(target);
	if (parent === target || !name) {
		throw new Error(`publishNode: output must be a non-root directory: ${target}`);
	}
	let existed = false;
	try {
		const stat = await fs.lstat(target);
		if (stat.isSymbolicLink() || !stat.isDirectory()) {
			throw new Error(`publishNode: output must be a regular directory: ${target}`);
		}
		await assertNoSymlinks(target);
		existed = true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
	}
	return { target, parent, name, existed };
}

async function publishToStagedOutput(output: string, run: (staging: string) => Promise<void>): Promise<void> {
	const { target, parent, name, existed } = await validateStagedOutputTarget(output);
	const staging = path.join(parent, `.${name}.publish-${randomUUID()}`);
	const backup = path.join(parent, `.${name}.publish-backup-${randomUUID()}`);
	await fs.mkdir(parent, { recursive: true });
	try {
		if (existed) await fs.cp(target, staging, { recursive: true, errorOnExist: true, force: false });
		else await fs.mkdir(staging);
	} catch (error) {
		await fs.rm(staging, { recursive: true, force: true });
		throw error;
	}

	try {
		await run(staging);
	} catch (error) {
		await fs.rm(staging, { recursive: true, force: true });
		throw error;
	}
	if (!existed) {
		await retryWindowsRename(staging, target);
		return;
	}

	// Two-step rename preserves rollback; use directory exchange if zero reader gap becomes required.
	await retryWindowsRename(target, backup);
	try {
		await retryWindowsRename(staging, target);
	} catch (commitError) {
		await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
		try {
			await retryWindowsRename(backup, target);
		} catch (rollbackError) {
			throw new Error(
				`publishNode: Failed to commit "${target}" (${commitError instanceof Error ? commitError.message : String(commitError)}) and failed to roll back from "${backup}" (${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}). Previous output remains at "${backup}".`,
				{ cause: commitError },
			);
		}
		throw commitError;
	}
	await fs.rm(backup, { recursive: true, force: true }).catch(() => undefined);
}

async function assertNoSymlinks(directory: string): Promise<void> {
	for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
		const entryPath = path.join(directory, entry.name);
		if (entry.isSymbolicLink())
			throw new Error(`publishNode: symbolic links are not supported in output directories: ${entryPath}`);
		if (entry.isDirectory()) await assertNoSymlinks(entryPath);
	}
}

function createContainedNodeCodegenFileSystem(baseFs: NodePublishFileSystem, allowedRoot: string): PublishFileSystem {
	const resolvedRoot = path.resolve(allowedRoot);

	const assertContained = async (targetPath: string): Promise<string> => {
		const resolvedTarget = path.resolve(targetPath);
		const relative = path.relative(resolvedRoot, resolvedTarget);
		if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
			throw new Error(`publishNode: codegen path "${targetPath}" escapes configured codePath "${resolvedRoot}".`);
		}
		// Reject symlinks along existing segments inside allowedRoot.
		let current = resolvedRoot;
		const rootStat = await fs.lstat(current).catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return null;
			throw error;
		});
		if (rootStat?.isSymbolicLink()) {
			throw new Error(`publishNode: symbolic links are not supported in codegen directories: ${current}`);
		}
		if (relative) {
			for (const segment of relative.split(path.sep)) {
				current = path.join(current, segment);
				const stat = await fs.lstat(current).catch((error: NodeJS.ErrnoException) => {
					if (error.code === 'ENOENT') return null;
					throw error;
				});
				if (stat?.isSymbolicLink()) {
					throw new Error(`publishNode: symbolic links are not supported in codegen directories: ${current}`);
				}
			}
		}
		return resolvedTarget;
	};

	return {
		join: (...parts) => baseFs.join(...parts),
		async mkdir(dirPath: string): Promise<void> {
			const safe = await assertContained(dirPath);
			await baseFs.mkdir(safe);
		},
		async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
			const safe = await assertContained(filePath);
			await baseFs.writeFileRaw(safe, data);
		},
		async readdir(dirPath: string): Promise<string[]> {
			const safe = await assertContained(dirPath);
			return baseFs.readdir!(safe);
		},
		async readFileRaw(filePath: string): Promise<Uint8Array> {
			const safe = await assertContained(filePath);
			return baseFs.readFileRaw(safe);
		},
		async deleteFile(filePath: string): Promise<void> {
			const safe = await assertContained(filePath);
			await baseFs.deleteFile!(safe);
		},
	};
}

function createSymlinkSafeNodeCodegenFileSystem(baseFs: NodePublishFileSystem): PublishFileSystem {
	const assertNotSymlink = async (targetPath: string): Promise<string> => {
		const resolvedTarget = path.resolve(targetPath);
		const stat = await fs.lstat(resolvedTarget).catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return null;
			throw error;
		});
		if (stat?.isSymbolicLink()) {
			throw new Error(`publishNode: symbolic links are not supported in codegen directories: ${resolvedTarget}`);
		}
		return resolvedTarget;
	};

	return {
		join: (...parts) => baseFs.join(...parts),
		async mkdir(dirPath: string): Promise<void> {
			const safe = await assertNotSymlink(dirPath);
			await baseFs.mkdir(safe);
		},
		async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
			const safe = await assertNotSymlink(filePath);
			await baseFs.writeFileRaw(safe, data);
		},
		async readdir(dirPath: string): Promise<string[]> {
			const safe = await assertNotSymlink(dirPath);
			return baseFs.readdir!(safe);
		},
		async readFileRaw(filePath: string): Promise<Uint8Array> {
			const safe = await assertNotSymlink(filePath);
			return baseFs.readFileRaw(safe);
		},
		async deleteFile(filePath: string): Promise<void> {
			const safe = await assertNotSymlink(filePath);
			await baseFs.deleteFile!(safe);
		},
	};
}

/**
 * Publish a FairyGUI project through the standard Node host adapter.
 *
 * The adapter owns Node filesystem, Sharp, and project plugin discovery.
 * For custom environments, use the lower-level `publish()` core with explicit
 * capabilities instead.
 */
export async function publishNode(options: PublishNodeOptions): Promise<PublishNodeResult> {
	const {
		document,
		assetsPath: configuredAssetsPath,
		atlas,
		encoder: configuredEncoder,
		plugins: configuredPlugins,
		allowProjectPlugins = true,
		resolveSourceBytes,
		...publishOptions
	} = options;
	const files = new Set<string>();
	const fileSystem = createNodePublishFileSystem(files, resolveSourceBytes);
	const assetsPath = resolveNodeAssetsPath(document, configuredAssetsPath);

	// 1. Preflight encoder, target profile, package filters, and output target BEFORE executing any plugin module.
	const encoder =
		configuredEncoder === undefined
			? await loadSharpBackend(resolveSourceBytes)
			: resolveSourceBytes
				? wrapEncoderWithSourceBytes(configuredEncoder, resolveSourceBytes)
				: configuredEncoder;

	if (!encoder) {
		throw new Error('publishNode: Sharp is required for a complete publish. Install sharp or provide an encoder.');
	}

	resolvePublishOptions(document, {
		targetProjectType: publishOptions.targetProjectType,
		compressed: publishOptions.compressed,
		fileExtension: publishOptions.fileExtension,
		includeHighResolution: publishOptions.includeHighResolution,
		packages: publishOptions.packages,
		atlas,
	});

	if (publishOptions.packages?.length) {
		const existingPackageNames = new Set(
			document
				.getRoot()
				.listPackages()
				.map((pkg) => pkg.getName()),
		);
		const unknownPackages = [...new Set(publishOptions.packages)].filter((name) => !existingPackageNames.has(name));
		if (unknownPackages.length > 0) {
			throw new Error(`publish: Unknown package names: ${unknownPackages.join(', ')}`);
		}
	}

	if (publishOptions.output) {
		await validateStagedOutputTarget(publishOptions.output);
	}

	// 2. Discover & load project plugins after basic preflight succeeds.
	const pluginSummaries: PublishPluginSummary[] = [];
	let plugins: LoadedPlugin[];
	if (configuredPlugins !== undefined) {
		plugins = configuredPlugins;
		for (const entry of configuredPlugins) {
			if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string') continue;
			const hooks = entry.plugin && typeof entry.plugin === 'object' ? collectPluginHooks(entry.plugin) : [];
			const emitterIds =
				entry.plugin && typeof entry.plugin === 'object' && Array.isArray(entry.plugin.codegenEmitters)
					? entry.plugin.codegenEmitters
							.map((emitter) => (emitter && typeof emitter === 'object' ? emitter.id : undefined))
							.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
					: undefined;
			pluginSummaries.push({
				name: entry.name,
				status: 'loaded',
				failureMode: entry.failureMode === 'warn' ? 'warn' : 'abort',
				hooks,
				...(emitterIds && emitterIds.length > 0 ? { emitterIds } : {}),
			});
		}
	} else if (allowProjectPlugins) {
		const loaded = await loadNodePublishPluginsWithReport(document, assetsPath);
		plugins = loaded.plugins;
		pluginSummaries.push(...loaded.summaries);
	} else {
		plugins = [];
	}

	const codegenOverrides =
		typeof publishOptions.codeGeneration === 'object' && publishOptions.codeGeneration !== null
			? publishOptions.codeGeneration
			: undefined;
	let codeGenerationFs: PublishFileSystem;
	if (codegenOverrides?.codePath && codegenOverrides.codePath.trim()) {
		const rawCodePath = codegenOverrides.codePath.trim();
		const projectBase = assetsPath ? resolveProjectBasePath(assetsPath) : '';
		const resolvedCodeRoot = path.isAbsolute(rawCodePath)
			? path.resolve(rawCodePath)
			: projectBase
				? path.resolve(projectBase, rawCodePath)
				: path.resolve(rawCodePath);
		codeGenerationFs = createContainedNodeCodegenFileSystem(fileSystem, resolvedCodeRoot);
	} else {
		codeGenerationFs = createSymlinkSafeNodeCodegenFileSystem(fileSystem);
	}

	let codegenResult: PublishCodeGenerationResult | undefined;
	const result: PublishNodeResult = { files: [] };
	const run = async (output: string | undefined): Promise<void> => {
		await document.transform(
			publish({
				...publishOptions,
				output,
				basePath: assetsPath,
				encoder,
				atlas: {
					...atlas,
					readFileRaw: fileSystem.readFileRaw,
					onFileWritten(file) {
						files.add(path.resolve(file));
						atlas?.onFileWritten?.(file);
					},
				},
				fs: fileSystem,
				codeGenerationFs,
				onCodeGenerationResult(res) {
					codegenResult = res;
				},
				plugins,
			}),
		);
		// Measure before commit so a failed manifest read also preserves the previous explicit output.
		const measuredFiles: Array<{ path: string; size: number }> = [];
		for (const file of [...files].sort()) {
			let stat: Awaited<ReturnType<typeof fs.stat>>;
			try {
				stat = await fs.stat(file);
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
				throw error;
			}
			const relative = output ? path.relative(output, file) : null;
			const staged =
				relative !== null &&
				relative !== '..' &&
				!relative.startsWith(`..${path.sep}`) &&
				!path.isAbsolute(relative);
			measuredFiles.push({
				path: staged ? path.resolve(publishOptions.output!, relative) : file,
				size: stat.size,
			});
		}
		result.files = measuredFiles;
		if (
			codegenResult &&
			(codegenOverrides !== undefined ||
				codegenResult.files.length > 0 ||
				codegenResult.deletedFiles.length > 0 ||
				codegenResult.emitterId !== undefined)
		) {
			result.codeFiles = codegenResult.files.map((entry) => ({
				path: path.resolve(entry.path),
				size: entry.size,
			}));
			result.deletedCodeFiles = codegenResult.deletedFiles.map((entry) => path.resolve(entry));
			if (codegenResult.emitterId !== undefined) {
				result.codeEmitterId = codegenResult.emitterId;
			}
		}
		if (pluginSummaries.length > 0) {
			result.plugins = pluginSummaries;
		}
	};
	if (publishOptions.output) {
		await publishToStagedOutput(publishOptions.output, run);
	} else {
		await run(undefined);
	}
	return result;
}
