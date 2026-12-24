import { Command, CommanderError } from 'commander';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { configureJson, parsedCommand, printJsonError, wantsJson } from './utils/json-output.js';
import { registerBackendCapabilitiesCommand } from './commands/backend-capabilities.js';
import { registerCodegenCommand } from './commands/codegen.js';
import { registerInspectCommand } from './commands/inspect.js';
import { registerManifestCommand } from './commands/manifest.js';
import { registerPruneCommand } from './commands/prune.js';
import { registerPublishCommand } from './commands/publish.js';
import { registerRenameCommand } from './commands/rename.js';
import { registerRestoreCommand } from './commands/restore.js';
import { registerValidateCommand } from './commands/validate.js';
import { registerDocsCommand } from './commands/docs.js';
import { registerDoctorCommand } from './commands/doctor.js';
import { readPackageVersion } from './utils/package-version.js';
import { registerTransactionCommands } from './commands/tx.js';

const PACKAGE_VERSION = readPackageVersion();

function configureProgram(program: Command): void {
	program.description('FairyGUI Headless Authoring CLI').version(PACKAGE_VERSION).showHelpAfterError();

	registerInspectCommand(program);
	registerManifestCommand(program);
	registerPublishCommand(program);
	registerRestoreCommand(program);
	registerValidateCommand(program);
	registerPruneCommand(program);
	registerRenameCommand(program);
	registerCodegenCommand(program);
	registerBackendCapabilitiesCommand(program);
	registerDocsCommand(program);
	registerDoctorCommand(program);
	registerTransactionCommands(program);

	program.addHelpText(
		'after',
		[
			'',
			'Alias:',
			'  openfairygui',
			'',
			'Input can be a .fairy file or a project root directory (auto-discovers .fairy file).',
			'Publish settings are read from the project; --project-type applies target-specific output rules.',
		].join('\n'),
	);
}

export function createProgram(argv: readonly string[] = process.argv): Command {
	const program = new Command('ofgui');
	configureJson(program, argv);
	configureProgram(program);
	return program;
}

/** Runs the CLI in the current process; the package bin and direct execution both use it. */
export async function runCli(argv: readonly string[] = process.argv): Promise<void> {
	const program = new Command('ofgui');
	const restoreStdout = configureJson(program, argv);
	configureProgram(program);
	try {
		await program.parseAsync([...argv]);
	} catch (err) {
		if (err instanceof CommanderError && err.exitCode === 0) return;
		const command = parsedCommand(program);
		const message = err instanceof Error ? err.message : String(err);
		if (wantsJson(argv))
			printJsonError(command, {
				code:
					err instanceof CommanderError
						? 'invalid_arguments'
						: command === 'publish' || command === 'restore' || command === 'manifest'
							? `${command}_failed`
							: 'command_failed',
				message,
			});
		else if (!(err instanceof CommanderError)) console.error(message);
		process.exitCode = err instanceof CommanderError ? 2 : 1;
	} finally {
		restoreStdout();
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	void runCli();
}
