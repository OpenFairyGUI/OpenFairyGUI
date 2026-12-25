import { type ProjectType, resolveComponentExtensionRegistry, type Document } from '@openfairygui/core';
import { BUILTIN_CODEGEN_EMITTERS, type CodegenEmitter, validateCodegenEmitter } from './codegen-emitters.js';
import { formatPluginError, type LoadedPlugin, shouldAbortPluginFailure } from './plugins/types.js';
import { generatePackageCode } from './codegen-output.js';
import type { PublishFileSystem } from './publish/contracts.js';
import {
	type PublishCodeGenerationOptions,
	type PublishCodeGenerationResult,
	resolveCodeGenerationSettings,
	resolvePackageCodegenPlan,
} from './codegen-settings.js';

export { AUTO_GENERATED_CODE_MARK } from './codegen-templates.js';
export {
	BUILTIN_CODEGEN_EMITTERS,
	CPP_RESERVED_KEYWORDS,
	createFguiTypescriptCodegenEmitter,
	resolveCodegenEmitter,
	type CodegenEmitContext,
	type CodegenEmitter,
	type CodegenOutputFile,
	type FguiTypescriptEmitterVariant,
} from './codegen-emitters.js';
export {
	type CodegenMember,
	type CodegenReferencedComponent,
	type CodegenClass,
	buildCodegenClasses,
} from './codegen-model.js';
export {
	type PublishCodeGenerationOptions,
	type PublishCodeGenerationOverrides,
	type PublishCodeGenerationResult,
	type ResolvedPackageCodegenPlan,
	resolveCodeGenerationSettings,
	resolvePackageCodegenPlan,
	resolveProjectBasePath,
} from './codegen-settings.js';
export { encodeText, decodeText } from './codegen-output.js';

interface CodegenEmitterCandidate {
	readonly emitter: CodegenEmitter;
	readonly plugin?: LoadedPlugin;
}

function collectEmitterCandidates(
	options: PublishCodeGenerationOptions,
	plugins: readonly LoadedPlugin[],
	logger: ReturnType<Document['getLogger']>,
): CodegenEmitterCandidate[] {
	const candidates: CodegenEmitterCandidate[] = [];
	for (const emitter of options.emitters ?? []) {
		candidates.push({ emitter: validateCodegenEmitter(emitter, 'publish') });
	}
	for (const plugin of plugins) {
		const pluginEmitters = plugin.plugin.codegenEmitters;
		if (pluginEmitters === undefined) continue;
		try {
			if (!Array.isArray(pluginEmitters)) {
				throw new Error(`Publish plugin "${plugin.name}" exports non-array "codegenEmitters".`);
			}
			const staged: CodegenEmitterCandidate[] = [];
			for (const emitter of pluginEmitters) {
				staged.push({
					emitter: validateCodegenEmitter(emitter, `Publish plugin "${plugin.name}"`),
					plugin,
				});
			}
			candidates.push(...staged);
		} catch (error) {
			const message = `publish: Code generation plugin "${plugin.name}" emitter registration failed: ${formatPluginError(error)}`;
			if (shouldAbortPluginFailure(plugin)) throw new Error(message, { cause: error });
			logger.warn(message);
		}
	}
	for (const emitter of BUILTIN_CODEGEN_EMITTERS) {
		candidates.push({ emitter });
	}
	return candidates;
}

export async function publishCodeGeneration(
	doc: Document,
	options: PublishCodeGenerationOptions,
): Promise<PublishCodeGenerationResult> {
	const logger = doc.getLogger();
	const settings = resolveCodeGenerationSettings(doc, options.overrides);
	if (!settings.allowGenCode) {
		return { packages: [], files: [], deletedFiles: [] };
	}

	const targetPackages = options.packages.filter((pkg) => options.overrides?.forcePackageGenCode || pkg.getGenCode());
	if (targetPackages.length === 0) {
		return { packages: [], files: [], deletedFiles: [] };
	}

	const writtenFiles = new Map<string, number>();
	const deletedFiles = new Set<string>();
	const emittedPackages: string[] = [];
	const emitterIds = new Set<string>();

	const plugins = options.plugins ?? [];
	if (plugins.length > 0) {
		let handled = false;
		for (const plugin of plugins) {
			const genCode = plugin.plugin.genCode;
			if (genCode === undefined) continue;
			const pluginWritten = new Map<string, number>();
			const pluginDeleted = new Set<string>();
			const trackedPluginFs: PublishFileSystem = {
				...options.fs,
				async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
					await options.fs.writeFileRaw(filePath, data);
					pluginWritten.set(filePath, data.byteLength);
					pluginDeleted.delete(filePath);
				},
				...(options.fs.deleteFile
					? {
							async deleteFile(filePath: string): Promise<void> {
								await options.fs.deleteFile!(filePath);
								pluginWritten.delete(filePath);
								pluginDeleted.add(filePath);
							},
						}
					: {}),
			};
			try {
				if (typeof genCode !== 'function') {
					throw new Error(`Publish plugin "${plugin.name}" exports non-function "genCode" hook.`);
				}
				await genCode(doc, settings, { ...options, packages: targetPackages, fs: trackedPluginFs });
				for (const deleted of pluginDeleted) {
					deletedFiles.add(deleted);
					writtenFiles.delete(deleted);
				}
				for (const [filePath, size] of pluginWritten) {
					writtenFiles.set(filePath, size);
					deletedFiles.delete(filePath);
				}
				handled = true;
				logger.info(`publish: Generated code using plugin "${plugin.name}"`);
			} catch (error) {
				const message = `publish: Code generation plugin "${plugin.name}" failed: ${formatPluginError(error)}`;
				if (shouldAbortPluginFailure(plugin)) throw new Error(message, { cause: error });
				logger.warn(message);
			}
		}
		if (handled) {
			return {
				packages: targetPackages.map((pkg) => pkg.getName()),
				files: [...writtenFiles.entries()]
					.sort(([a], [b]) => a.localeCompare(b))
					.map(([filePath, size]) => ({ path: filePath, size })),
				deletedFiles: [...deletedFiles].sort((a, b) => a.localeCompare(b)),
			};
		}
	}

	let componentExtensions: ReturnType<typeof resolveComponentExtensionRegistry>['registry'];
	if (options.componentExtensions !== undefined) {
		const resolvedRegistry = resolveComponentExtensionRegistry(options.componentExtensions);
		if (resolvedRegistry.issues.length > 0) {
			throw new Error(`publish: Invalid component extension registry: ${resolvedRegistry.issues[0]!.message}`);
		}
		componentExtensions = resolvedRegistry.registry;
	}

	const projectType = (options.projectType ?? doc.getRoot().getProjectType()) as ProjectType;
	const customProperties = doc.getRoot().getSettings().customProperties;
	const candidates = collectEmitterCandidates(options, plugins, logger);

	for (const pkg of targetPackages) {
		const basePlan = resolvePackageCodegenPlan(pkg, settings, options, customProperties);
		if (!basePlan) {
			logger.warn(
				`publish: Code generation skipped for package "${pkg.getName()}" because no codePath was resolved.`,
			);
			continue;
		}

		let emitted = false;
		for (const candidate of candidates) {
			let matched = false;
			try {
				matched = candidate.emitter.matches(projectType, settings.codeType);
			} catch (error) {
				if (candidate.plugin) {
					const message = `publish: Code generation plugin "${candidate.plugin.name}" emitter "${candidate.emitter.id}" failed: ${formatPluginError(error)}`;
					if (shouldAbortPluginFailure(candidate.plugin)) throw new Error(message, { cause: error });
					logger.warn(message);
					continue;
				}
				throw error;
			}
			if (!matched) continue;

			const plan =
				candidate.emitter.namespaceSeparator && candidate.emitter.namespaceSeparator !== '.'
					? (resolvePackageCodegenPlan(
							pkg,
							settings,
							options,
							customProperties,
							candidate.emitter.namespaceSeparator,
						) ?? basePlan)
					: basePlan;

			try {
				const pkgResult = await generatePackageCode(
					doc,
					pkg,
					plan,
					options.fs,
					candidate.emitter,
					projectType,
					componentExtensions,
				);
				for (const deleted of pkgResult.deletedFiles) {
					deletedFiles.add(deleted);
					writtenFiles.delete(deleted);
				}
				for (const file of pkgResult.files) {
					writtenFiles.set(file.path, file.size);
					deletedFiles.delete(file.path);
				}
				emittedPackages.push(pkg.getName());
				emitterIds.add(candidate.emitter.id);
				emitted = true;
				logger.info(
					candidate.plugin
						? `publish: Generated code for package "${pkg.getName()}" using plugin "${candidate.plugin.name}" emitter "${candidate.emitter.id}" into ${plan.outputDir}`
						: `publish: Generated code for package "${pkg.getName()}" into ${plan.outputDir}`,
				);
				break;
			} catch (error) {
				if (candidate.plugin) {
					const message = `publish: Code generation plugin "${candidate.plugin.name}" emitter "${candidate.emitter.id}" failed: ${formatPluginError(error)}`;
					if (shouldAbortPluginFailure(candidate.plugin)) throw new Error(message, { cause: error });
					logger.warn(message);
					continue;
				}
				throw error;
			}
		}

		if (!emitted) {
			logger.warn(
				`publish: Code generation skipped for package "${pkg.getName()}" because project/codeType is not supported yet.`,
			);
		}
	}

	const emitterId = emitterIds.size === 1 ? [...emitterIds][0] : undefined;
	return {
		...(emitterId !== undefined ? { emitterId } : {}),
		packages: emittedPackages,
		files: [...writtenFiles.entries()]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([filePath, size]) => ({ path: filePath, size })),
		deletedFiles: [...deletedFiles].sort((a, b) => a.localeCompare(b)),
	};
}
