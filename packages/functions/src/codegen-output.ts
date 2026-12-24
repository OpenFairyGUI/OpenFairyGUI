import type { Document, Package, ProjectType, UamComponentExtensionRegistry } from '@openfairygui/core';
import type { CodegenEmitter } from './codegen-emitters.js';
import { AUTO_GENERATED_CODE_MARK } from './codegen-templates.js';
import { buildCodegenClasses } from './codegen-model.js';
import type { ResolvedPackageCodegenPlan } from './codegen-settings.js';
import { assertSafeOutputFileName } from './path-utils.js';
import type { PublishFileSystem } from './publish/contracts.js';

export interface GeneratedPackageCodeResult {
	files: Array<{ path: string; size: number }>;
	deletedFiles: string[];
}

export async function generatePackageCode(
	doc: Document,
	pkg: Package,
	plan: ResolvedPackageCodegenPlan,
	fs: PublishFileSystem,
	emitter: CodegenEmitter,
	projectType: ProjectType,
	componentExtensions?: UamComponentExtensionRegistry,
): Promise<GeneratedPackageCodeResult> {
	const packageDir = fs.join(
		plan.outputDir,
		assertSafeOutputFileName(plan.packageFolderName, 'codegen package directory'),
	);
	const generatedMark = emitter.generatedMark ?? AUTO_GENERATED_CODE_MARK;
	const classes = buildCodegenClasses(doc, pkg, plan, componentExtensions, emitter.extraReservedKeywords);
	const files = [...emitter.renderPackage(classes, plan, { doc, pkg, projectType })].map((file) => ({
		name: assertSafeOutputFileName(file.name, 'generated code file'),
		content: file.content,
	}));
	await fs.mkdir(plan.outputDir);
	await fs.mkdir(packageDir);
	const deletedSet = new Set(await cleanupGeneratedFiles(packageDir, fs, emitter.cleanupExtensions, generatedMark));
	const writtenFiles: Array<{ path: string; size: number }> = [];
	for (const file of files) {
		const targetPath = fs.join(packageDir, file.name);
		const encoded = encodeText(file.content);
		await fs.writeFileRaw(targetPath, encoded);
		deletedSet.delete(targetPath);
		writtenFiles.push({ path: targetPath, size: encoded.byteLength });
	}
	return {
		files: writtenFiles,
		deletedFiles: [...deletedSet],
	};
}

async function cleanupGeneratedFiles(
	directory: string,
	fs: PublishFileSystem,
	extensions: readonly string[],
	generatedMark: string,
): Promise<string[]> {
	const deleted: string[] = [];
	if (!fs.readdir || !fs.readFileRaw || !fs.deleteFile) return deleted;

	let entries: string[];
	try {
		entries = await fs.readdir(directory);
	} catch {
		return deleted;
	}

	const normalizedExtensions = extensions.map((extension) => extension.toLowerCase());
	for (const entry of entries) {
		const lowerEntry = entry.toLowerCase();
		if (!normalizedExtensions.some((extension) => lowerEntry.endsWith(extension))) continue;
		const filePath = fs.join(directory, entry);
		try {
			const bytes = await fs.readFileRaw(filePath);
			const content = decodeText(bytes);
			if (content.startsWith(generatedMark)) {
				await fs.deleteFile(filePath);
				deleted.push(filePath);
			}
		} catch {
			// Skip unreadable entries and nested paths; cleanup is best-effort and package-scoped.
		}
	}
	return deleted;
}

export function encodeText(value: string): Uint8Array {
	return new TextEncoder().encode(value);
}

export function decodeText(value: Uint8Array): string {
	return new TextDecoder().decode(value);
}
