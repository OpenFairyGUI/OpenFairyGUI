import { liftDocumentToUamProject, staleSourceFiles } from '@openfairygui/core/uam';
import { NodeIO } from '@openfairygui/core/node';
import { prune } from '@openfairygui/functions';
import type { Command } from 'commander';
import type { PruneReport } from '../contracts.js';
import { printJson } from '../utils/json-output.js';
import { resolveFairyPath } from '../utils/project-input.js';
import { parseNonEmptyPathOption } from '../utils/project-type.js';

interface PruneCommandOptions {
	emptyComponents?: boolean;
	unusedResources?: boolean;
	dryRun?: boolean;
	json?: boolean;
}

export function registerPruneCommand(program: Command): void {
	program
		.command('prune')
		.description('Remove unreferenced resources (and optionally empty components) from a project')
		.argument('<project-dir>', 'Project root directory or .fairy file', (value: string) =>
			parseNonEmptyPathOption(value, 'Project directory'),
		)
		.option('--empty-components', 'Also remove unexported, unreferenced components with no display children')
		.option('--no-unused-resources', 'Keep unused non-component resources')
		.option('--dry-run', 'Preview removed resources without modifying project files')
		.option('--json', 'Print the machine-readable prune report')
		.action(async (projectDir: string, options: PruneCommandOptions) => {
			const fairyPath = await resolveFairyPath(projectDir);
			const io = new NodeIO();
			const read = await io.readProjectDetailed(fairyPath, { hydrateResourceBytes: true });
			if (!read.document) {
				throw new Error(read.diagnostics[0]?.message ?? `Failed to read project: ${fairyPath}`);
			}
			const doc = read.document;
			const beforeResources = new Map<
				string,
				{
					packageId: string;
					packageName: string;
					resourceId: string;
					resourceName: string;
					propertyType: string;
				}
			>();
			for (const pkg of doc.getRoot().listPackages()) {
				for (const resource of pkg.listResources()) {
					beforeResources.set(`${pkg.getId()}:${resource.getId()}`, {
						packageId: pkg.getId(),
						packageName: pkg.getName(),
						resourceId: resource.getId(),
						resourceName: resource.getName(),
						propertyType: resource.propertyType,
					});
				}
			}
			const beforeUam = options.dryRun ? null : liftDocumentToUamProject(doc);

			await doc.transform(
				prune({
					emptyComponents: Boolean(options.emptyComponents),
					unusedResources: options.unusedResources !== false,
				}),
			);

			const remainingKeys = new Set<string>();
			for (const pkg of doc.getRoot().listPackages()) {
				for (const resource of pkg.listResources()) {
					remainingKeys.add(`${pkg.getId()}:${resource.getId()}`);
				}
			}
			const removed = [...beforeResources.entries()]
				.filter(([key]) => !remainingKeys.has(key))
				.map(([, info]) => info);

			if (!options.dryRun && removed.length > 0 && beforeUam) {
				const afterUam = liftDocumentToUamProject(doc);
				await io.writeProject(doc, fairyPath, {
					staleSourceFiles: staleSourceFiles(beforeUam, afterUam),
				});
			}

			const report: PruneReport = {
				projectPath: fairyPath,
				dryRun: Boolean(options.dryRun),
				removedCount: removed.length,
				removed,
			};

			if (options.json) {
				printJson('prune', report);
				return;
			}
			const verb = options.dryRun ? 'Would remove' : 'Removed';
			console.log(`${verb} ${removed.length} resource(s) from ${fairyPath}`);
			for (const item of removed) {
				console.log(`  - ${item.packageName}/${item.resourceName} (${item.propertyType}, ${item.resourceId})`);
			}
		});
}
