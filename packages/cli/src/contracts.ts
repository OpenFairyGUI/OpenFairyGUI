import type {
	ProjectDiagnostic,
	ProjectManifestPackageSummary,
	ProjectManifestV1,
	ProjectValidationReport,
} from '@openfairygui/core';
import type { InspectReport } from '@openfairygui/functions';
import type { PublishNodeResult } from '@openfairygui/functions/node';
import type { BackendRuntime } from '@openfairygui/backend';
import type {
	getInstalledDocumentationIndex,
	getInstalledDocumentationVersion,
	readInstalledDocumentation,
} from '@openfairygui/backend/docs';

export interface DoctorReport extends ReturnType<typeof getInstalledDocumentationVersion> {
	scope: 'installed-product';
	cliVersion: string;
	nodeVersion: string;
	status: 'ready' | 'error' | 'incomplete';
	errors: {
		code: 'installed_version_mismatch' | 'unsupported_node_version' | 'project_check_failed';
		message: string;
	}[];
	checks: (
		| { id: 'native-images'; status: 'ok' | 'incomplete'; message: string; version?: string }
		| {
				id: 'temp-directory' | 'output-directory';
				status: 'ok' | 'error';
				path: string;
				inspectedPath: string;
				exists: boolean | null;
				message: string;
		  }
	)[];
	capabilities: ReturnType<BackendRuntime['getCapabilities']>;
	projectPath: string | null;
	project: ProjectValidationReport | null;
	limits: string[];
}

/** CLI owns transport shapes; workflow reports remain owned by their packages. */
export interface TransactionReport {
	open: Awaited<ReturnType<BackendRuntime['openSession']>>;
	preflight: Awaited<ReturnType<BackendRuntime['preflightTransaction']>> | null;
	apply: Awaited<ReturnType<BackendRuntime['applyTransaction']>> | null;
	validation: Awaited<ReturnType<BackendRuntime['validateSession']>> | null;
	save: Awaited<ReturnType<BackendRuntime['saveSession']>> | null;
	close: Awaited<ReturnType<BackendRuntime['closeSession']>> | null;
}
export interface PruneReport {
	projectPath: string;
	dryRun: boolean;
	removedCount: number;
	removed: {
		packageId: string;
		packageName: string;
		resourceId: string;
		resourceName: string;
		propertyType: string;
	}[];
}

export interface RenameReport {
	projectPath: string;
	dryRun: boolean;
	packageName: string;
	resourceId: string;
	oldName: string;
	newName: string;
	updateReferences: boolean;
}

export interface CodegenReport {
	projectPath: string;
	packages: string[];
	files: { path: string; size: number }[];
	deletedFiles: string[];
}

export interface ManifestReport {
	outputPath: string | null;
	written: boolean;
	dryRun: boolean;
	fairyPath: string;
	fileCount: number;
	totalBytes: number;
	hashed: boolean;
	packages: ProjectManifestPackageSummary[];
	validation: {
		ran: boolean;
		status: 'valid' | 'invalid' | 'incomplete';
		errorCount: number;
		warningCount: number;
		diagnostics: ProjectDiagnostic[];
	};
	manifest?: ProjectManifestV1;
}

export interface CliCommandResults {
	tx: never;
	'tx preflight': TransactionReport;
	'tx apply': TransactionReport;
	ofgui: never;
	docs: never;
	inspect: InspectReport;
	validate: ProjectValidationReport;
	manifest: ManifestReport;
	publish: PublishNodeResult;
	restore: { projectPath: string; packages: { id: string; name: string }[]; warnings: string[] };
	prune: PruneReport;
	rename: RenameReport;
	codegen: CodegenReport;
	doctor: DoctorReport;
	'backend-capabilities': Extract<ReturnType<BackendRuntime['getCapabilities']>, { ok: true }>['data'];
	'docs ls': ReturnType<typeof getInstalledDocumentationIndex>;
	'docs find': ReturnType<typeof getInstalledDocumentationIndex>;
	'docs cat': ReturnType<typeof readInstalledDocumentation>;
	'docs diagnostic': ReturnType<typeof readInstalledDocumentation>;
	'docs schema': ReturnType<typeof readInstalledDocumentation>;
}

export type CliCommand = keyof CliCommandResults;
export interface CliError {
	code:
		| 'invalid_arguments'
		| 'command_failed'
		| 'manifest_failed'
		| 'publish_failed'
		| 'restore_failed'
		| 'documentation_unavailable'
		| 'validation_failed'
		| 'validation_incomplete'
		| 'doctor_failed'
		| 'doctor_incomplete';
	message: string;
}
export type CliEnvelope<C extends CliCommand> =
	| { schemaVersion: 1; command: C; success: true; result: CliCommandResults[C] }
	| { schemaVersion: 1; command: C; success: false; error: CliError; result?: CliCommandResults[C] };
/** The generator emits one schema per command, including parser-only failures. */
export type CliOutputContracts = { [C in CliCommand]: CliEnvelope<C> };
