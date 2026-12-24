import {
	createProjectValidationReport,
	lintUamProject,
	resolveComponentExtensionRegistry,
	type LintUamProjectOptions,
	type ProjectDiagnostic,
	type ProjectValidationReport,
	type UamComponentExtensionRegistryInput,
	type UamProject,
	validateUamComponentExtensions,
	validateUamReferences,
	validateUamProject,
	validateUamSourceBytes,
} from '@openfairygui/core';

export interface ValidateProjectOptions {
	/** Diagnostics collected while reading the source project. */
	readDiagnostics?: readonly ProjectDiagnostic[];
	/** Whether the reader and host completed every requested check. */
	complete?: boolean;
	/** Validate hydrated resource bytes in addition to the UAM graph. */
	validateSources?: boolean;
	/** Optional host-injected custom component extension registry. */
	componentExtensions?: UamComponentExtensionRegistryInput;
	/** Include optional FairyGUI UI craft warning diagnostics (`lintUamProject`). */
	includeCraftWarnings?: boolean;
	/** Optional rule filter when `includeCraftWarnings` is true. */
	craftLintOptions?: LintUamProjectOptions;
}

/** Validate one authoritative UAM snapshot without mutating it. */
export function validateProject(project: UamProject, options: ValidateProjectOptions = {}): ProjectValidationReport {
	const diagnostics = [
		...(options.readDiagnostics ?? []),
		...validateUamProject(project),
		...validateUamReferences(project),
	];
	if (options.componentExtensions !== undefined) {
		const resolved = resolveComponentExtensionRegistry(options.componentExtensions);
		const extensionIssues =
			resolved.issues.length > 0
				? resolved.issues
				: resolved.registry
					? validateUamComponentExtensions(project, resolved.registry)
					: [];
		for (const issue of extensionIssues) {
			diagnostics.push({
				severity: 'error',
				code: issue.code,
				path: issue.path,
				message: issue.message,
				...(issue.packageId ? { packageId: issue.packageId } : {}),
				...(issue.resourceId ? { resourceId: issue.resourceId } : {}),
				...(issue.nodeId ? { nodeId: issue.nodeId } : {}),
			});
		}
	}
	let complete = options.complete ?? true;
	if (options.validateSources) {
		const source = validateUamSourceBytes(project);
		diagnostics.push(...source.diagnostics);
		complete = complete && source.complete;
	}
	if (options.includeCraftWarnings) {
		diagnostics.push(...lintUamProject(project, options.craftLintOptions));
	}
	return createProjectValidationReport(diagnostics, complete);
}
