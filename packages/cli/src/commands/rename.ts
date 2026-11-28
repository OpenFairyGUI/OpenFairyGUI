import { liftDocumentToUamProject, staleSourceFiles } from '@openfairygui/core/uam';
import { NodeIO } from '@openfairygui/core/node';
import { rename } from '@openfairygui/functions';
import type { Command } from 'commander';
import type { RenameReport } from '../contracts.js';
import { printJson } from '../utils/json-output.js';
import { resolveFairyPath } from '../utils/project-input.js';
import { parseNonEmptyPathOption } from '../utils/project-type.js';

interface RenameCommandOptions {
	package: string;
	resource: string;
	to: string;
	updateReferences?: boolean;
	dryRun?: boolean;
	json?: boolean;
}

export function registerRenameCommand(program: Command): void {
	program
		.command('rename')
		.description('Rename a package resource and optionally update fileName and named ui:// references')
		.argument('<project-dir>', 'Project root directory or .fairy file', (value: string) =>
			parseNonEmptyPathOption(value, 'Project directory'),
		)
		.requiredOption('-p, --package <name>', 'Package name containing the resource', (value: string) =>
			parseNonEmptyPathOption(value, 'Package name'),
		)
		.requiredOption('-r, --resource <name>', 'Current resource name', (value: string) =>
			parseNonEmptyPathOption(value, 'Resource name'),
		)
		.requiredOption('--to <new-name>', 'New resource name', (value: string) =>
			parseNonEmptyPathOption(value, 'New resource name'),
		)
		.option('--no-update-references', 'Do not rewrite display fileName hints or named ui://Package/Resource URLs')
		.option('--dry-run', 'Validate the rename without modifying project files')
		.option('--json', 'Print the machine-readable rename report')
		.action(async (projectDir: string, options: RenameCommandOptions) => {
			const fairyPath = await resolveFairyPath(projectDir);
			const io = new NodeIO();
			const read = await io.readProjectDetailed(fairyPath, { hydrateResourceBytes: true });
			if (!read.document) {
				throw new Error(read.diagnostics[0]?.message ?? `Failed to read project: ${fairyPath}`);
			}
			const doc = read.document;
			const pkg = doc
				.getRoot()
				.listPackages()
				.find((candidate) => candidate.getName() === options.package);
			if (!pkg) {
				throw new Error(`rename: Package "${options.package}" not found.`);
			}
			const target = pkg.listResources().find((candidate) => candidate.getName() === options.resource);
			if (!target) {
				throw new Error(`rename: Resource "${options.resource}" not found in package "${options.package}".`);
			}
			const resourceId = target.getId();
			const oldName = target.getName();
			const updateReferences = options.updateReferences !== false;
			const beforeUam = options.dryRun ? null : liftDocumentToUamProject(doc);

			await doc.transform(
				rename({
					packageName: options.package,
					resourceName: options.resource,
					newName: options.to,
					updateReferences,
				}),
			);

			if (!options.dryRun && beforeUam) {
				const afterUam = liftDocumentToUamProject(doc);
				await io.writeProject(doc, fairyPath, {
					staleSourceFiles: staleSourceFiles(beforeUam, afterUam),
				});
			}

			const report: RenameReport = {
				projectPath: fairyPath,
				dryRun: Boolean(options.dryRun),
				packageName: options.package,
				resourceId,
				oldName,
				newName: target.getName(),
				updateReferences,
			};

			if (options.json) {
				printJson('rename', report);
				return;
			}
			const verb = options.dryRun ? 'Would rename' : 'Renamed';
			console.log(`${verb} ${options.package}/${oldName} -> ${report.newName} (${resourceId})`);
		});
}
