import fs from 'node:fs/promises';
import path from 'node:path';
import { NodeIO } from '@openfairygui/core/node';
import { publishCodeGeneration, type PublishFileSystem } from '@openfairygui/functions';
import type { Command } from 'commander';
import type { CodegenReport } from '../contracts.js';
import { printJson } from '../utils/json-output.js';
import { resolveFairyPath } from '../utils/project-input.js';
import { parseNonEmptyPathOption, parsePackageFilterOption, parseProjectType } from '../utils/project-type.js';

interface CodegenCommandOptions {
	output?: string;
	packages?: string[];
	projectType?: number;
	json?: boolean;
}

function createTrackedNodeCodegenFs(): {
	fs: PublishFileSystem;
	written: Array<{ path: string; size: number }>;
	deleted: string[];
} {
	const written = new Map<string, number>();
	const deleted = new Set<string>();
	const adapter: PublishFileSystem = {
		async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
			await fs.mkdir(path.dirname(filePath), { recursive: true });
			await fs.writeFile(filePath, data);
			written.set(filePath, data.byteLength);
			deleted.delete(filePath);
		},
		async mkdir(dirPath: string): Promise<void> {
			await fs.mkdir(dirPath, { recursive: true });
		},
		join(...parts: string[]): string {
			return path.join(...parts);
		},
		async exists(filePath: string): Promise<boolean> {
			try {
				await fs.stat(filePath);
				return true;
			} catch {
				return false;
			}
		},
		async readdir(dirPath: string): Promise<string[]> {
			return fs.readdir(dirPath);
		},
		async readFileRaw(filePath: string): Promise<Uint8Array> {
			const buf = await fs.readFile(filePath);
			return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
		},
		async deleteFile(filePath: string): Promise<void> {
			await fs.unlink(filePath);
			deleted.add(filePath);
		},
	};
	return {
		fs: adapter,
		get written() {
			return [...written.entries()]
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([filePath, size]) => ({ path: filePath, size }));
		},
		get deleted() {
			return [...deleted].sort();
		},
	};
}

export function registerCodegenCommand(program: Command): void {
	program
		.command('codegen')
		.description('Generate UI binding code from project settings without running binary atlas packing')
		.argument('<project-dir>', 'Project root directory or .fairy file', (value: string) =>
			parseNonEmptyPathOption(value, 'Project directory'),
		)
		.option('-o, --output <dir>', 'Override generated code output directory', (value: string) =>
			parseNonEmptyPathOption(value, 'Output directory'),
		)
		.option(
			'-p, --packages <a,b,c>',
			'Only generate code for specific packages (comma-separated)',
			(value: string) => parsePackageFilterOption(value),
		)
		.option(
			'-t, --project-type <name|id>',
			'Override project type (for example: unity, layabox, cocoscreator, 0, 4, 3)',
			(value: string) => parseProjectType(value),
		)
		.option('--json', 'Print the machine-readable codegen report')
		.action(async (projectDir: string, options: CodegenCommandOptions) => {
			const fairyPath = await resolveFairyPath(projectDir);
			const projectRootDir = path.dirname(fairyPath);
			const io = new NodeIO();
			const doc = await io.readProject(fairyPath);
			if (options.projectType !== undefined) {
				doc.getRoot().setProjectType(options.projectType);
			}

			const allPackages = doc.getRoot().listPackages();
			let selectedPackages = allPackages;
			if (options.packages && options.packages.length > 0) {
				const requested = new Set(options.packages);
				selectedPackages = allPackages.filter((pkg) => requested.has(pkg.getName()));
				const missing = options.packages.filter(
					(name) => !selectedPackages.some((pkg) => pkg.getName() === name),
				);
				if (missing.length > 0) {
					throw new Error(`codegen: Package(s) not found: ${missing.join(', ')}`);
				}
			}

			if (options.output !== undefined) {
				const resolvedOut = path.resolve(options.output);
				for (const pkg of selectedPackages) {
					pkg.setCodePath(resolvedOut);
					if (options.packages && options.packages.length > 0) {
						pkg.setGenCode(true);
					}
				}
			}

			const tracked = createTrackedNodeCodegenFs();
			await publishCodeGeneration(doc, {
				basePath: path.join(projectRootDir, 'assets'),
				fs: tracked.fs,
				packages: selectedPackages,
			});

			const report: CodegenReport = {
				projectPath: fairyPath,
				packages: selectedPackages.filter((pkg) => pkg.getGenCode()).map((pkg) => pkg.getName()),
				files: tracked.written,
				deletedFiles: tracked.deleted,
			};

			if (options.json) {
				printJson('codegen', report);
				return;
			}
			console.log(`Generated ${report.files.length} file(s) for ${report.packages.length} package(s).`);
			for (const file of report.files) {
				console.log(`  + ${file.path} (${file.size} bytes)`);
			}
			for (const filePath of report.deletedFiles) {
				console.log(`  - ${filePath}`);
			}
		});
}
