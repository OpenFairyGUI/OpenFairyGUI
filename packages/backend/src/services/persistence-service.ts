import {
	commitUamProjectSourcePaths,
	diffUamProjectIntegrityIssues,
	materializeUamProject,
	validateUamProject,
	type UamComponentResource,
	type UamComponentSelector,
} from '@openfairygui/core/uam';
import type { BackendDiagnostic } from '../contracts.js';
import {
	BACKEND_SCOPED_SAVE_MAX_SELECTORS,
	ProjectWriteTransactionError,
	type BackendCapabilityUnavailableError,
	type BackendFileSystem,
	type BackendResult,
	type BackendSessionSnapshot,
	type InProcessLockConflictError,
	type MaterializeSessionInput,
	type MaterializeSessionSnapshot,
	type MaterializeValidationFailedError,
	type MaterializeWriteFailedError,
	type SaveBackendSessionComponentsInput,
	type SaveBackendSessionComponentsSnapshot,
	type SavePartialFailureError,
	type SaveSessionInput,
	type SaveSessionSnapshot,
	type ScopedSaveFailedError,
	type ScopedSaveFailureReason,
	type SessionNotFoundError,
	type SessionStaleWriteError,
	type UamFidelityUnsupportedError,
} from '../runtime/contracts.js';
import { normalizeComparablePath, type PathPolicyViolationError, validateSaveTarget } from '../path-policy.js';
import {
	type BackendContext,
	type BackendSessionState,
	cloneUamProjectSharingBytes,
	createMeta,
	emitSessionEvent,
	failure,
	success,
} from './context.js';
import { areUamValuesEqual, hasSessionBaselineChanges } from './host-queries.js';
import { buildIncrementalWritePlan } from './incremental-save-plan.js';
import type { SessionOperationQueue } from './session-operation-queue.js';
import { createSessionNotFoundError, createStaleWriteError, toSessionSnapshot } from './session-utils.js';
import {
	renderSessionComponentsXml,
	ScopedSaveStorageSyncError,
	ScopedSaveWriteError,
	writeSessionComponents,
	writeSessionProject,
} from './session-project-writer.js';
import { createUamFidelityDiagnostics, formatUamFidelityUnsupportedMessage } from './uam-fidelity.js';

function createCapabilityUnavailableError(message: string): BackendCapabilityUnavailableError {
	return {
		code: 'capability_unavailable',
		message,
		capability: 'fileSystem',
		requiredAdapter: 'BackendFileSystem',
	};
}

function createUamFidelityUnsupportedError(session: BackendSessionState): UamFidelityUnsupportedError {
	const report = session.uamFidelityReport;
	return {
		code: 'uam_fidelity_unsupported',
		message: formatUamFidelityUnsupportedMessage(report),
		sessionId: session.sessionId,
		canonicalPathKey: session.canonicalPathKey,
		...(report ? { fidelityReport: structuredClone(report) } : {}),
	};
}

function validationDiagnostics(sessionProject: Parameters<typeof validateUamProject>[0]): BackendDiagnostic[] {
	const issues = validateUamProject(sessionProject);
	return issues.map((issue) => ({
		code: 'materialize_validation_failed',
		message: issue.message,
		severity: 'error',
		path: issue.path,
		operationKind: 'materializeSession',
	}));
}

function toMaterializeSnapshot(
	session: BackendSessionState,
	input: {
		reason?: string;
		writtenPaths: string[];
		deletedPaths: string[];
		skippedPaths: string[];
		diagnostics: BackendDiagnostic[];
	},
): MaterializeSessionSnapshot {
	return {
		...toSessionSnapshot(session),
		mode: 'fullProject',
		reason: input.reason,
		materializeRevision: session.revision,
		saveRevision: session.lastSavedRevision,
		writtenPaths: [...input.writtenPaths],
		deletedPaths: [...input.deletedPaths],
		skippedPaths: [...input.skippedPaths],
		diagnostics: input.diagnostics.map((diagnostic) => ({ ...diagnostic })),
	};
}

function storageCanonicalTarget(input: NonNullable<MaterializeSessionInput['storage']>): {
	fileSystem: BackendFileSystem;
	fairyPath: string;
	canonicalProjectPath: string;
	canonicalPathKey: string;
} {
	const canonicalProjectPath = input.canonicalProjectPath ?? (input.fileSystem.dirname(input.fairyPath) || '.');
	return {
		fileSystem: input.fileSystem,
		fairyPath: input.fairyPath,
		canonicalProjectPath,
		canonicalPathKey:
			input.canonicalPathKey ??
			normalizeComparablePath(canonicalProjectPath, input.fileSystem.caseSensitivePaths),
	};
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return (
		typeof value === 'object' &&
		value !== null &&
		!Array.isArray(value) &&
		(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
	);
}

function parseScopedSaveSelectors(
	raw: unknown,
): { ok: true; selectors: UamComponentSelector[] } | { ok: false; message: string } {
	if (!Array.isArray(raw) || raw.length === 0 || raw.length > BACKEND_SCOPED_SAVE_MAX_SELECTORS) {
		return {
			ok: false,
			message: `saveBackendSessionComponents requires between 1 and ${BACKEND_SCOPED_SAVE_MAX_SELECTORS} selectors.`,
		};
	}
	const selectors: UamComponentSelector[] = [];
	const seen = new Set<string>();
	for (const entry of raw) {
		if (!isPlainRecord(entry)) {
			return {
				ok: false,
				message: 'Each component selector must be an object with packageId and componentResourceId.',
			};
		}
		for (const key of Object.keys(entry)) {
			if (key !== 'packageId' && key !== 'componentResourceId') {
				return { ok: false, message: `Unknown selector field "${key}".` };
			}
		}
		if (
			typeof entry.packageId !== 'string' ||
			entry.packageId.length === 0 ||
			entry.packageId.length > 256 ||
			typeof entry.componentResourceId !== 'string' ||
			entry.componentResourceId.length === 0 ||
			entry.componentResourceId.length > 256
		) {
			return {
				ok: false,
				message: 'Each component selector requires non-empty packageId and componentResourceId strings.',
			};
		}
		const key = `${entry.packageId}\0${entry.componentResourceId}`;
		if (seen.has(key)) {
			return {
				ok: false,
				message: `Duplicate component selector "${entry.packageId}/${entry.componentResourceId}".`,
			};
		}
		seen.add(key);
		selectors.push({ packageId: entry.packageId, componentResourceId: entry.componentResourceId });
	}
	return { ok: true, selectors };
}

function hasComponentManifestChanges(baseline: UamComponentResource, current: UamComponentResource): boolean {
	return (
		baseline.name !== current.name ||
		baseline.path !== current.path ||
		baseline.exported !== current.exported ||
		baseline.favorite !== current.favorite ||
		baseline.branch !== current.branch ||
		!areUamValuesEqual(baseline.branchItemIds, current.branchItemIds)
	);
}

function scopedSaveHostFailure(
	startedAt: number,
	error: ScopedSaveFailedError,
	session?: BackendSessionSnapshot,
	options?: { sessionId?: string; revision?: number; diagnostics?: BackendDiagnostic[] },
): { ok: false; meta: ReturnType<typeof createMeta>; error: ScopedSaveFailedError; session?: BackendSessionSnapshot } {
	return {
		ok: false,
		meta: createMeta('authoring', startedAt, {
			sessionId: options?.sessionId,
			revision: options?.revision,
			diagnostics: options?.diagnostics ?? [
				{ code: error.code as never, message: error.message, severity: 'error' },
			],
		}),
		error,
		session,
	};
}

export class PersistenceService {
	public constructor(
		private readonly context: Pick<BackendContext, 'capabilities' | 'componentExtensions' | 'onSessionEvent'> & {
			sessions: Pick<BackendContext['sessions'], 'get' | 'reserve'>;
		},
		private readonly sessionOperations: SessionOperationQueue,
	) {}

	public async saveSession(
		input: SaveSessionInput,
	): Promise<
		BackendResult<
			SaveSessionSnapshot | MaterializeSessionSnapshot,
			| SessionNotFoundError
			| SessionStaleWriteError
			| SavePartialFailureError
			| UamFidelityUnsupportedError
			| MaterializeValidationFailedError
			| MaterializeWriteFailedError
			| PathPolicyViolationError
			| InProcessLockConflictError
			| BackendCapabilityUnavailableError
		>
	> {
		if (input.force === true || input.mode === 'materializeCleanSession') {
			return this.materializeSession({
				sessionId: input.sessionId,
				expectedRevision: input.expectedRevision,
				targetPath: input.targetPath,
				fileSystem: input.fileSystem,
				mode: 'fullProject',
				reason: 'force_save',
			});
		}
		const captured = { ...input };
		return this.sessionOperations.run(captured.sessionId, () => this.saveSessionExclusive(captured));
	}

	private finishSuccessfulSave(session: BackendSessionState): void {
		session.lastSavedRevision = session.revision;
		session.dirty = false;
		session.saveEpoch += 1;
		session.cleanBaselineProject = cloneUamProjectSharingBytes(session.project);
		session.storageBaselineSynced = true;
	}

	public async saveComponents(
		input: SaveBackendSessionComponentsInput,
	): Promise<
		| ReturnType<typeof success<SaveBackendSessionComponentsSnapshot>>
		| ReturnType<
				typeof failure<
					| SessionNotFoundError
					| SessionStaleWriteError
					| UamFidelityUnsupportedError
					| PathPolicyViolationError
					| BackendCapabilityUnavailableError
				>
		  >
		| ReturnType<typeof scopedSaveHostFailure>
	> {
		const captured: SaveBackendSessionComponentsInput = {
			...input,
			selectors: Array.isArray(input?.selectors)
				? input.selectors.map((entry) =>
						isPlainRecord(entry) ? ({ ...entry } as unknown as UamComponentSelector) : entry,
					)
				: input?.selectors,
		};
		return this.sessionOperations.run(captured.sessionId, () => this.saveComponentsExclusive(captured));
	}

	private async saveComponentsExclusive(
		input: SaveBackendSessionComponentsInput,
	): Promise<
		| ReturnType<typeof success<SaveBackendSessionComponentsSnapshot>>
		| ReturnType<
				typeof failure<
					| SessionNotFoundError
					| SessionStaleWriteError
					| UamFidelityUnsupportedError
					| PathPolicyViolationError
					| BackendCapabilityUnavailableError
				>
		  >
		| ReturnType<typeof scopedSaveHostFailure>
	> {
		const startedAt = Date.now();
		const session = this.context.sessions.get(input.sessionId);
		if (!session || session.closed) {
			return failure('authoring', startedAt, createSessionNotFoundError(input.sessionId));
		}
		const meta = { sessionId: session.sessionId, revision: session.revision };
		if (input.expectedRevision !== undefined && input.expectedRevision !== session.revision) {
			return failure(
				'authoring',
				startedAt,
				createStaleWriteError(session, input.expectedRevision),
				toSessionSnapshot(session),
				meta,
			);
		}

		const reject = (
			reason: ScopedSaveFailureReason,
			selectors: readonly UamComponentSelector[],
			message: string,
			extra?: {
				diagnostics?: BackendDiagnostic[];
				committedPaths?: string[];
				failedPaths?: string[];
				diskMayBePartiallyUpdated?: boolean;
			},
		) => {
			const error: ScopedSaveFailedError = {
				code: 'scoped_save_failed',
				reason,
				message,
				sessionId: session.sessionId,
				selectors: selectors.map((selector) => ({
					packageId: selector.packageId,
					componentResourceId: selector.componentResourceId,
				})),
				...(extra?.diagnostics && extra.diagnostics.length > 0 ? { diagnostics: extra.diagnostics } : {}),
				...(extra?.committedPaths !== undefined ? { committedPaths: extra.committedPaths } : {}),
				...(extra?.failedPaths !== undefined ? { failedPaths: extra.failedPaths } : {}),
				...(extra?.diskMayBePartiallyUpdated !== undefined
					? { diskMayBePartiallyUpdated: extra.diskMayBePartiallyUpdated }
					: {}),
			};
			return scopedSaveHostFailure(startedAt, error, toSessionSnapshot(session), {
				...meta,
				...(extra?.diagnostics && extra.diagnostics.length > 0 ? { diagnostics: extra.diagnostics } : {}),
			});
		};

		const parsedSelectors = parseScopedSaveSelectors(input.selectors);
		if (!parsedSelectors.ok) {
			return reject('invalid_selectors', [], parsedSelectors.message);
		}
		const selectors = parsedSelectors.selectors;

		if (!session.fileSystem && !input.fileSystem) {
			return failure(
				'authoring',
				startedAt,
				createCapabilityUnavailableError(
					'saveBackendSessionComponents requires a file-backed session with an injected BackendFileSystem adapter.',
				),
				toSessionSnapshot(session),
				meta,
			);
		}
		if (input.fileSystem && session.fileSystem && input.fileSystem !== session.fileSystem) {
			return failure(
				'authoring',
				startedAt,
				{
					code: 'path_policy_violation',
					message: 'Scoped component save must use the opened session storage adapter.',
					policy: 'save_target',
					attemptedPath: input.targetPath ?? session.fairyPath,
					allowedPath: session.fairyPath,
				},
				toSessionSnapshot(session),
				meta,
			);
		}
		if (!session.storageBaselineSynced || !session.fileSystem) {
			return reject(
				'no_baseline_on_storage',
				selectors,
				'Session does not have a synchronized storage baseline yet; run saveSession or materializeSession before component-scoped save.',
			);
		}
		const fileSystem = session.fileSystem;
		const targetViolation = await validateSaveTarget(fileSystem, session.fairyPath, input.targetPath);
		if (targetViolation) {
			return failure('authoring', startedAt, targetViolation, toSessionSnapshot(session), meta);
		}
		if (session.uamFidelity === 'unsupported' || !session.readComplete) {
			const error = createUamFidelityUnsupportedError(session);
			return failure('authoring', startedAt, error, toSessionSnapshot(session), {
				...meta,
				diagnostics: createUamFidelityDiagnostics(session.uamFidelityReport, error.message),
			});
		}

		const modifiedEntries: Array<{
			selector: UamComponentSelector;
			currentComponent: UamComponentResource;
		}> = [];

		for (const selector of selectors) {
			const currentPkgs = session.project.packages.filter((pkg) => pkg.id === selector.packageId);
			if (currentPkgs.length !== 1) {
				return reject(
					'package_not_found',
					selectors,
					currentPkgs.length > 1
						? `Package "${selector.packageId}" is ambiguous in the current session.`
						: `Package "${selector.packageId}" was not found in the current session.`,
				);
			}
			const currentPkg = currentPkgs[0]!;
			const baselinePkgs = session.cleanBaselineProject.packages.filter((pkg) => pkg.id === selector.packageId);
			if (baselinePkgs.length !== 1) {
				return reject(
					'component_not_in_baseline',
					selectors,
					`Package "${selector.packageId}" does not exist in the synchronized storage baseline; use saveSession to persist structural package changes.`,
				);
			}
			const baselinePkg = baselinePkgs[0]!;

			const currentResources = currentPkg.resources.filter((res) => res.id === selector.componentResourceId);
			const currentComponent =
				currentResources.length === 1 && currentResources[0]!.kind === 'component'
					? currentResources[0]!
					: undefined;
			const baselineResources = baselinePkg.resources.filter((res) => res.id === selector.componentResourceId);
			const baselineComponent =
				baselineResources.length === 1 && baselineResources[0]!.kind === 'component'
					? baselineResources[0]!
					: undefined;

			if (!currentComponent) {
				return reject(
					'component_not_found',
					selectors,
					baselineComponent
						? `Component "${selector.packageId}/${selector.componentResourceId}" was removed since the last save; use saveSession to persist component deletions.`
						: `Component "${selector.packageId}/${selector.componentResourceId}" was not found in the current session.`,
				);
			}
			if (!baselineComponent) {
				return reject(
					'component_not_in_baseline',
					selectors,
					`Component "${selector.packageId}/${selector.componentResourceId}" was added or moved across packages since the last save; use saveSession to update package.xml.`,
				);
			}
			if (currentPkg.name !== baselinePkg.name) {
				return reject(
					'package_manifest_changed',
					selectors,
					`Package "${selector.packageId}" was renamed from "${baselinePkg.name}" to "${currentPkg.name}" since the last save; use saveSession to persist package changes.`,
				);
			}
			if (
				currentComponent.branch !== '' &&
				(!baselinePkg.branchNames.includes(currentComponent.branch) ||
					!currentPkg.branchNames.includes(currentComponent.branch))
			) {
				return reject(
					'package_manifest_changed',
					selectors,
					`Package "${selector.packageId}" branch table changed for component "${selector.componentResourceId}"; use saveSession to persist branch changes.`,
				);
			}
			if (hasComponentManifestChanges(baselineComponent, currentComponent)) {
				return reject(
					'component_manifest_changed',
					selectors,
					`Component "${selector.packageId}/${selector.componentResourceId}" has unsaved package-manifest metadata changes (name, path, exported, favorite, or branch); use saveSession to update package.xml.`,
				);
			}
			if (!areUamValuesEqual(baselineComponent.component, currentComponent.component)) {
				modifiedEntries.push({ selector, currentComponent });
			}
		}

		if (modifiedEntries.length === 0) {
			return success(
				'authoring',
				startedAt,
				{
					...toSessionSnapshot(session),
					savedSelectors: [],
					writtenPaths: [],
				},
				meta,
			);
		}

		const projectedSavedProject = cloneUamProjectSharingBytes(session.cleanBaselineProject);
		for (const { selector, currentComponent } of modifiedEntries) {
			const projectedPkg = projectedSavedProject.packages.find((pkg) => pkg.id === selector.packageId)!;
			const projectedComponent = projectedPkg.resources.find(
				(res): res is UamComponentResource =>
					res.kind === 'component' && res.id === selector.componentResourceId,
			)!;
			projectedComponent.component = structuredClone(currentComponent.component);
		}

		const structuralIssues = validateUamProject(projectedSavedProject);
		if (structuralIssues.length > 0) {
			const diagnostics: BackendDiagnostic[] = structuralIssues.map((issue) => ({
				code: issue.code,
				severity: 'error',
				path: issue.path,
				message: issue.message,
				owner: 'core.validation',
			}));
			return reject(
				'integrity_failed',
				selectors,
				`Projected scoped save failed UAM structural validation with ${diagnostics.length} issue(s); use saveSession or fix validation errors first.`,
				{ diagnostics },
			);
		}

		const integrityIssues = diffUamProjectIntegrityIssues(session.cleanBaselineProject, projectedSavedProject, {
			...(this.context.componentExtensions !== undefined
				? { componentExtensions: this.context.componentExtensions }
				: {}),
		});
		if (integrityIssues.length > 0) {
			const diagnostics: BackendDiagnostic[] = integrityIssues.map((issue) => ({
				code: issue.code,
				severity: 'error',
				path: issue.path,
				message: issue.message,
				owner: 'core.validation',
			}));
			const isDependencyFailure = integrityIssues.some(
				(issue) =>
					issue.code === 'dangling_resource_reference' ||
					issue.code === 'component_extension_base_mismatch' ||
					issue.code === 'unknown_component_extension',
			);
			return reject(
				isDependencyFailure ? 'unsaved_dependency' : 'integrity_failed',
				selectors,
				isDependencyFailure
					? `Selected component(s) depend on unsaved changes outside the selection (${diagnostics.length} issue(s)); use saveSession to persist all dependent edits together.`
					: `Projected scoped save failed integrity validation with ${diagnostics.length} issue(s).`,
				{ diagnostics },
			);
		}

		const modifiedSelectors = modifiedEntries.map((entry) => entry.selector);
		let plannedWrites: Awaited<ReturnType<typeof renderSessionComponentsXml>>;
		try {
			const document = materializeUamProject(projectedSavedProject);
			plannedWrites = await renderSessionComponentsXml({
				fileSystem,
				document,
				fairyPath: session.fairyPath,
				selectors: modifiedSelectors,
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const diagnostics: BackendDiagnostic[] = [
				{
					code: 'materialize_validation_failed',
					severity: 'error',
					message,
					operationKind: 'saveComponents',
				},
			];
			return reject('integrity_failed', selectors, message, { diagnostics });
		}

		try {
			const writtenPaths = await writeSessionComponents({
				fileSystem,
				projectRoot: session.canonicalProjectPath,
				fairyPath: session.fairyPath,
				plannedWrites,
			});
			session.cleanBaselineProject = projectedSavedProject;
			session.saveEpoch += 1;
			const stillDirty = hasSessionBaselineChanges(session);
			session.dirty = stillDirty;
			if (!stillDirty) {
				session.lastSavedRevision = session.revision;
			}
			emitSessionEvent(this.context, 'componentsSaved', session, { componentSelectors: modifiedSelectors });
			return success(
				'authoring',
				startedAt,
				{
					...toSessionSnapshot(session),
					savedSelectors: modifiedSelectors.map((selector) => ({ ...selector })),
					writtenPaths,
				},
				{
					sessionId: session.sessionId,
					revision: session.revision,
				},
			);
		} catch (error) {
			if (error instanceof ScopedSaveStorageSyncError) {
				return reject('storage_out_of_sync', selectors, error.message, {
					committedPaths: [],
					failedPaths: [],
					diskMayBePartiallyUpdated: false,
				});
			}
			if (error instanceof ScopedSaveWriteError) {
				return reject('write_error', selectors, error.message, {
					committedPaths: error.committedPaths,
					failedPaths: error.failedPaths,
					diskMayBePartiallyUpdated: error.diskMayBePartiallyUpdated,
				});
			}
			return reject('write_error', selectors, error instanceof Error ? error.message : String(error), {
				committedPaths: [],
				failedPaths: [],
				diskMayBePartiallyUpdated: false,
			});
		}
	}

	private async saveSessionExclusive(
		input: SaveSessionInput,
	): Promise<
		BackendResult<
			SaveSessionSnapshot | MaterializeSessionSnapshot,
			| SessionNotFoundError
			| SessionStaleWriteError
			| SavePartialFailureError
			| UamFidelityUnsupportedError
			| MaterializeValidationFailedError
			| MaterializeWriteFailedError
			| PathPolicyViolationError
			| InProcessLockConflictError
			| BackendCapabilityUnavailableError
		>
	> {
		const startedAt = Date.now();
		const session = this.context.sessions.get(input.sessionId);
		if (!session || session.closed) {
			return failure('authoring', startedAt, createSessionNotFoundError(input.sessionId));
		}
		const fileSystem = session.fileSystem ?? input.fileSystem;
		if (!fileSystem) {
			return failure(
				'authoring',
				startedAt,
				createCapabilityUnavailableError('saveSession requires an injected BackendFileSystem adapter.'),
				toSessionSnapshot(session),
				{
					sessionId: session.sessionId,
					revision: session.revision,
				},
			);
		}
		if (input.expectedRevision !== undefined && input.expectedRevision !== session.revision) {
			return failure(
				'authoring',
				startedAt,
				createStaleWriteError(session, input.expectedRevision),
				toSessionSnapshot(session),
				{
					sessionId: session.sessionId,
					revision: session.revision,
				},
			);
		}
		const targetViolation = await validateSaveTarget(fileSystem, session.fairyPath, input.targetPath);
		if (targetViolation) {
			return failure('authoring', startedAt, targetViolation, toSessionSnapshot(session), {
				sessionId: session.sessionId,
				revision: session.revision,
			});
		}
		if (!session.dirty) {
			return success(
				'authoring',
				startedAt,
				{
					...toSessionSnapshot(session),
					writtenPaths: [],
					deletedPaths: [],
				},
				{
					sessionId: session.sessionId,
					revision: session.revision,
				},
			);
		}
		if (session.uamFidelity === 'unsupported') {
			const error = createUamFidelityUnsupportedError(session);
			return failure('authoring', startedAt, error, toSessionSnapshot(session), {
				sessionId: session.sessionId,
				revision: session.revision,
				diagnostics: createUamFidelityDiagnostics(session.uamFidelityReport, error.message),
			});
		}

		let document: ReturnType<typeof materializeUamProject>;
		try {
			document = materializeUamProject(session.project);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const diagnosticsFromError: BackendDiagnostic[] = [
				{
					code: 'materialize_validation_failed',
					message,
					severity: 'error',
					operationKind: 'saveSession',
				},
			];
			return failure(
				'authoring',
				startedAt,
				{
					code: 'materialize_validation_failed',
					message,
					sessionId: session.sessionId,
					canonicalPathKey: session.canonicalPathKey,
					issueCount: diagnosticsFromError.length,
					diagnostics: diagnosticsFromError,
				},
				toSessionSnapshot(session),
				{
					sessionId: session.sessionId,
					revision: session.revision,
					diagnostics: diagnosticsFromError,
				},
			);
		}

		const writtenPaths: string[] = [];
		const deletedPaths: string[] = [];
		const committedPaths: string[] = [];
		const failedPaths: string[] = [];
		const incremental = session.storageBaselineSynced
			? buildIncrementalWritePlan(session.cleanBaselineProject, session.project)
			: undefined;
		try {
			const warnings = await writeSessionProject({
				fileSystem,
				document,
				fairyPath: session.fairyPath,
				staleSourceFiles: [...session.pendingStaleSourceFiles.values()],
				staleResourceFolders: [...session.pendingStaleResourceFolders.values()],
				staleBranchDirectories: [...session.pendingStaleBranchDirectories.values()],
				incremental,
				writtenPaths,
				deletedPaths,
				committedPaths,
				failedPaths,
			});
			session.fileSystem ??= fileSystem;
			session.pendingStaleSourceFiles.clear();
			session.pendingStaleResourceFolders.clear();
			session.pendingStaleBranchDirectories.clear();
			commitUamProjectSourcePaths(session.project);
			this.finishSuccessfulSave(session);
			emitSessionEvent(this.context, 'saved', session);
			return success(
				'authoring',
				startedAt,
				{
					...toSessionSnapshot(session),
					writtenPaths: [...new Set(writtenPaths)],
					deletedPaths: [...new Set(deletedPaths)],
				},
				{
					sessionId: session.sessionId,
					revision: session.revision,
					warnings,
				},
			);
		} catch (error) {
			return failure(
				'authoring',
				startedAt,
				{
					code: 'save_partial_failure',
					message: error instanceof Error ? error.message : String(error),
					sessionId: session.sessionId,
					canonicalPathKey: session.canonicalPathKey,
					attemptedRevision: session.revision,
					lastSavedRevision: session.lastSavedRevision,
					committedPaths,
					failedPaths,
					diskMayBePartiallyUpdated: ProjectWriteTransactionError.is(error)
						? error.diskMayBePartiallyUpdated
						: committedPaths.length > 0 || failedPaths.length > 0,
					...(ProjectWriteTransactionError.is(error) && error.recoveryPaths.length
						? { recoveryPaths: error.recoveryPaths }
						: {}),
				},
				toSessionSnapshot(session),
				{
					sessionId: session.sessionId,
					revision: session.revision,
				},
			);
		}
	}

	public async materializeSession(
		input: MaterializeSessionInput,
	): Promise<
		BackendResult<
			MaterializeSessionSnapshot,
			| SessionNotFoundError
			| SessionStaleWriteError
			| UamFidelityUnsupportedError
			| MaterializeValidationFailedError
			| MaterializeWriteFailedError
			| PathPolicyViolationError
			| InProcessLockConflictError
			| BackendCapabilityUnavailableError
		>
	> {
		const captured = { ...input, storage: input.storage && { ...input.storage } };
		return this.sessionOperations.run(captured.sessionId, () => this.materializeSessionExclusive(captured));
	}

	private async materializeSessionExclusive(
		input: MaterializeSessionInput,
	): Promise<
		BackendResult<
			MaterializeSessionSnapshot,
			| SessionNotFoundError
			| SessionStaleWriteError
			| UamFidelityUnsupportedError
			| MaterializeValidationFailedError
			| MaterializeWriteFailedError
			| PathPolicyViolationError
			| InProcessLockConflictError
			| BackendCapabilityUnavailableError
		>
	> {
		const startedAt = Date.now();
		const session = this.context.sessions.get(input.sessionId);
		if (!session || session.closed) {
			return failure('authoring', startedAt, createSessionNotFoundError(input.sessionId));
		}
		if (input.expectedRevision !== undefined && input.expectedRevision !== session.revision) {
			return failure(
				'authoring',
				startedAt,
				createStaleWriteError(session, input.expectedRevision),
				toSessionSnapshot(session),
				{
					sessionId: session.sessionId,
					revision: session.revision,
				},
			);
		}

		const storageTarget = input.storage ? storageCanonicalTarget(input.storage) : null;
		const fileSystem = storageTarget?.fileSystem ?? input.fileSystem ?? session.fileSystem;
		if (!fileSystem) {
			return failure(
				'authoring',
				startedAt,
				createCapabilityUnavailableError('materializeSession requires an injected BackendFileSystem adapter.'),
				toSessionSnapshot(session),
				{
					sessionId: session.sessionId,
					revision: session.revision,
				},
			);
		}

		const fairyPath = storageTarget?.fairyPath ?? session.fairyPath;
		if (
			session.lockHeld &&
			(fileSystem !== session.fileSystem ||
				fairyPath !== session.fairyPath ||
				(storageTarget &&
					(storageTarget.canonicalPathKey !== session.canonicalPathKey ||
						storageTarget.canonicalProjectPath !== session.canonicalProjectPath)))
		) {
			return failure(
				'authoring',
				startedAt,
				{
					code: 'path_policy_violation',
					message: 'A locked file-backed session must keep its opened storage binding.',
					policy: 'save_target',
					attemptedPath: fairyPath,
					allowedPath: session.fairyPath,
				},
				toSessionSnapshot(session),
				{ sessionId: session.sessionId, revision: session.revision },
			);
		}
		const targetViolation = await validateSaveTarget(fileSystem, fairyPath, input.targetPath);
		if (targetViolation) {
			return failure('authoring', startedAt, targetViolation, toSessionSnapshot(session), {
				sessionId: session.sessionId,
				revision: session.revision,
			});
		}

		if (session.uamFidelity === 'unsupported') {
			const error = createUamFidelityUnsupportedError(session);
			return failure('authoring', startedAt, error, toSessionSnapshot(session), {
				sessionId: session.sessionId,
				revision: session.revision,
				diagnostics: createUamFidelityDiagnostics(session.uamFidelityReport, error.message),
			});
		}

		const diagnostics = validationDiagnostics(session.project);
		if (diagnostics.length > 0) {
			const error: MaterializeValidationFailedError = {
				code: 'materialize_validation_failed',
				message: `UAM materialize validation failed with ${diagnostics.length} issue(s).`,
				sessionId: session.sessionId,
				canonicalPathKey: session.canonicalPathKey,
				issueCount: diagnostics.length,
				diagnostics,
			};
			return failure('authoring', startedAt, error, toSessionSnapshot(session), {
				sessionId: session.sessionId,
				revision: session.revision,
				diagnostics,
			});
		}

		let document: ReturnType<typeof materializeUamProject>;
		try {
			document = materializeUamProject(session.project);
		} catch (error) {
			const diagnosticsFromError: BackendDiagnostic[] = [
				{
					code: 'materialize_validation_failed',
					message: error instanceof Error ? error.message : String(error),
					severity: 'error',
					operationKind: 'materializeSession',
				},
			];
			return failure(
				'authoring',
				startedAt,
				{
					code: 'materialize_validation_failed',
					message: error instanceof Error ? error.message : String(error),
					sessionId: session.sessionId,
					canonicalPathKey: session.canonicalPathKey,
					issueCount: diagnosticsFromError.length,
					diagnostics: diagnosticsFromError,
				},
				toSessionSnapshot(session),
				{
					sessionId: session.sessionId,
					revision: session.revision,
					diagnostics: diagnosticsFromError,
				},
			);
		}

		const writtenPaths: string[] = [];
		const deletedPaths: string[] = [];
		const committedPaths: string[] = [];
		const failedPaths: string[] = [];
		const skippedPaths: string[] = [];
		const reservation = storageTarget ? this.context.sessions.reserve(session.sessionId, storageTarget) : null;
		if (reservation && 'code' in reservation) {
			return failure('authoring', startedAt, reservation, toSessionSnapshot(session), {
				sessionId: session.sessionId,
				revision: session.revision,
			});
		}
		try {
			const isSessionStorageTarget = fileSystem === session.fileSystem && fairyPath === session.fairyPath;
			const warnings = await writeSessionProject({
				fileSystem,
				document,
				fairyPath,
				staleSourceFiles: isSessionStorageTarget ? [...session.pendingStaleSourceFiles.values()] : [],
				staleResourceFolders: isSessionStorageTarget ? [...session.pendingStaleResourceFolders.values()] : [],
				staleBranchDirectories: isSessionStorageTarget
					? [...session.pendingStaleBranchDirectories.values()]
					: [],
				writtenPaths,
				deletedPaths,
				committedPaths,
				failedPaths,
			});
			const bindsSessionStorage = isSessionStorageTarget || storageTarget !== null || !session.fileSystem;
			if (isSessionStorageTarget) {
				session.pendingStaleSourceFiles.clear();
				session.pendingStaleResourceFolders.clear();
				session.pendingStaleBranchDirectories.clear();
			}
			if (storageTarget && !isSessionStorageTarget) {
				session.pendingStaleSourceFiles.clear();
				session.pendingStaleResourceFolders.clear();
				session.pendingStaleBranchDirectories.clear();
			}
			if (!session.fileSystem && !storageTarget) {
				session.fileSystem = fileSystem;
			}
			if (bindsSessionStorage) commitUamProjectSourcePaths(session.project);
			reservation?.commit(session);
			if (bindsSessionStorage) this.finishSuccessfulSave(session);
			emitSessionEvent(this.context, 'materialized', session);
			return success(
				'authoring',
				startedAt,
				toMaterializeSnapshot(session, {
					reason: input.reason,
					writtenPaths: [...new Set(writtenPaths)],
					deletedPaths: [...new Set(deletedPaths)],
					skippedPaths,
					diagnostics: [],
				}),
				{
					sessionId: session.sessionId,
					revision: session.revision,
					warnings,
				},
			);
		} catch (error) {
			const diagnosticsFromError: BackendDiagnostic[] = [
				{
					code: 'write_failed',
					message: error instanceof Error ? error.message : String(error),
					severity: 'error',
					path: failedPaths[0],
					operationKind: 'materializeSession',
				},
			];
			return failure(
				'authoring',
				startedAt,
				{
					code: 'write_failed',
					message: error instanceof Error ? error.message : String(error),
					sessionId: session.sessionId,
					canonicalPathKey: session.canonicalPathKey,
					attemptedRevision: session.revision,
					lastSavedRevision: session.lastSavedRevision,
					writtenPaths,
					failedPaths,
					skippedPaths,
					diagnostics: diagnosticsFromError,
					diskMayBePartiallyUpdated:
						!ProjectWriteTransactionError.is(error) || error.diskMayBePartiallyUpdated,
					...(ProjectWriteTransactionError.is(error) && error.recoveryPaths.length
						? { recoveryPaths: error.recoveryPaths }
						: {}),
				},
				toSessionSnapshot(session),
				{
					sessionId: session.sessionId,
					revision: session.revision,
					diagnostics: diagnosticsFromError,
				},
			);
		} finally {
			reservation?.release();
		}
	}
}
