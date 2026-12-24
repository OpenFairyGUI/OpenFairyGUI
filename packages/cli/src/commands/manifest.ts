import type { Command } from 'commander';
import { ProjectManifestError, generateProjectManifestNode } from '@openfairygui/functions/node';
import type { ManifestReport } from '../contracts.js';
import { printJson, printJsonError } from '../utils/json-output.js';
import { readPackageVersion } from '../utils/package-version.js';

export function registerManifestCommand(program: Command): void {
	program
		.command('manifest')
		.description('Generate a canonical ProjectManifest v1 index for static/remote project hosting')
		.argument('<project-dir>', 'Project root directory or .fairy file')
		.option('-o, --output <path>', 'Output manifest path, or "-" to write raw manifest JSON to stdout')
		.option('--base-url <url>', 'Relative base URL written to manifest.baseUrl', './')
		.option('--name <name>', 'Override manifest.name')
		.option('--strict', 'Exit 3 when project validation is incomplete')
		.option('--no-hash', 'Omit per-file SHA-256 digests')
		.option('--omit-generator', 'Omit manifest.generator metadata for version-independent diffs')
		.option('--dry-run', 'Compute manifest and validation summary without writing any file')
		.option('--json', 'Print the machine-readable JSON envelope')
		.action(
			async (
				projectDir: string,
				options: {
					output?: string;
					baseUrl?: string;
					name?: string;
					strict?: boolean;
					hash?: boolean;
					omitGenerator?: boolean;
					dryRun?: boolean;
					json?: boolean;
				},
			) => {
				const rawStdout = options.output === '-';
				if (rawStdout && options.json) {
					printJsonError('manifest', {
						code: 'invalid_arguments',
						message: 'Cannot combine "--output -" with "--json".',
					});
					process.exitCode = 2;
					return;
				}

				try {
					const generated = await generateProjectManifestNode(projectDir, {
						outputPath: rawStdout ? null : options.output,
						baseUrl: options.baseUrl,
						name: options.name,
						hash: options.hash,
						strict: Boolean(options.strict),
						dryRun: Boolean(options.dryRun),
						omitGenerator: Boolean(options.omitGenerator),
						generator: {
							name: '@openfairygui/cli',
							version: readPackageVersion(),
						},
					});

					const status = generated.validation.status;
					const failedInvalid = status === 'invalid';
					const failedIncomplete = Boolean(options.strict) && status === 'incomplete';

					const report: ManifestReport = {
						outputPath: generated.outputPath,
						written: generated.written,
						dryRun: generated.dryRun,
						fairyPath: generated.fairyPath,
						fileCount: generated.fileCount,
						totalBytes: generated.totalBytes,
						hashed: generated.hashed,
						packages: generated.packages,
						validation: generated.validation,
						...(generated.dryRun ? { manifest: generated.manifest } : {}),
					};

					if (options.json) {
						printJson(
							'manifest',
							report,
							failedInvalid
								? {
										code: 'validation_failed',
										message:
											'Project validation is invalid; manifest was not written. Inspect result.validation.',
									}
								: failedIncomplete
									? {
											code: 'validation_incomplete',
											message:
												'Project validation is incomplete under --strict; manifest was not written. Inspect result.validation.',
										}
									: undefined,
						);
					} else if (rawStdout) {
						if (!failedInvalid && !failedIncomplete) {
							process.stdout.write(`${JSON.stringify(generated.manifest, null, 2)}\n`);
						} else {
							console.error(
								`MANIFEST ${status.toUpperCase()}: ${generated.fairyPath} (${generated.validation.errorCount} error(s), ${generated.validation.warningCount} warning(s))`,
							);
						}
					} else {
						const action = generated.written
							? `Written ${generated.outputPath}`
							: generated.dryRun
								? 'Dry run (not written)'
								: 'Not written';
						console.log(
							`${action}: ${generated.fileCount} files (${generated.totalBytes} bytes), validation=${status}`,
						);
					}

					process.exitCode = failedInvalid ? 1 : failedIncomplete ? 3 : 0;
				} catch (error) {
					if (error instanceof ProjectManifestError && error.code === 'manifest_invalid_argument') {
						if (options.json) {
							printJsonError('manifest', { code: 'invalid_arguments', message: error.message });
						} else {
							console.error(error.message);
						}
						process.exitCode = 2;
						return;
					}
					const message = error instanceof Error ? error.message : String(error);
					if (options.json) {
						printJsonError('manifest', { code: 'manifest_failed', message });
					} else {
						console.error(message);
					}
					process.exitCode = 1;
				}
			},
		);
}
