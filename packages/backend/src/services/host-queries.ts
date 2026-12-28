import type { UamProject, UamResource, UamResourceSelector } from '@openfairygui/core/uam';
import type {
	BackendResourceBytesBatchSnapshot,
	BackendResourceDigestsSnapshot,
	BackendSessionDirtyPackageChange,
	BackendSessionDirtyResourceChange,
	BackendSessionDirtySummary,
	ListBackendResourceDigestsInput,
	ReadResourceBytesBatchInput,
	SessionReadError,
	SessionStaleReadError,
} from '../runtime/contracts.js';
import type { BackendSessionState } from './context.js';
import { createMeta, failure, success } from './context.js';

export const BACKEND_RESOURCE_BYTES_BATCH_MAX_SELECTORS = 256;

const sha256Cache = new WeakMap<Uint8Array, string>();

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
	if (left === right) return true;
	if (left.byteLength !== right.byteLength) return false;
	for (let index = 0; index < left.byteLength; index += 1) {
		if (left[index] !== right[index]) return false;
	}
	return true;
}

function deepEqual(left: unknown, right: unknown, depth = 0): boolean {
	if (left === right) return true;
	if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
	if (left instanceof Uint8Array || right instanceof Uint8Array) {
		return left instanceof Uint8Array && right instanceof Uint8Array && bytesEqual(left, right);
	}
	if (depth > 128) return false;
	if (Array.isArray(left) !== Array.isArray(right)) return false;
	if (Array.isArray(left) && Array.isArray(right)) {
		if (left.length !== right.length) return false;
		for (let i = 0; i < left.length; i += 1) {
			if (!deepEqual(left[i], right[i], depth + 1)) return false;
		}
		return true;
	}
	const a = left as Record<string, unknown>;
	const b = right as Record<string, unknown>;
	const keys = Object.keys(a);
	if (keys.length !== Object.keys(b).length) return false;
	return keys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key], depth + 1));
}

export function areUamValuesEqual(left: unknown, right: unknown): boolean {
	return deepEqual(left, right);
}

function resourcePrimaryFileName(resource: UamResource): string | undefined {
	if (resource.kind === 'component') return `${resource.name}.xml`;
	if (resource.kind === 'image') return resource.fileName || resource.name;
	if (resource.kind === 'movieClip') {
		return resource.fileName || (/\.jta$/i.test(resource.name) ? resource.name : `${resource.name}.jta`);
	}
	if (resource.kind === 'font') {
		return resource.fileName || (/\.fnt$/i.test(resource.name) ? resource.name : `${resource.name}.fnt`);
	}
	return resource.file ?? ('fileName' in resource ? resource.fileName : undefined) ?? resource.name;
}

function toHex(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let hex = '';
	for (let index = 0; index < bytes.byteLength; index += 1) {
		hex += bytes[index]!.toString(16).padStart(2, '0');
	}
	return hex;
}

/** Browser-safe async SHA-256 cached per immutable Uint8Array reference. */
export async function sha256HexCached(bytes: Uint8Array): Promise<string> {
	const cached = sha256Cache.get(bytes);
	if (cached !== undefined) return cached;
	const subtle = globalThis.crypto?.subtle;
	if (!subtle) {
		throw new Error('Web Crypto subtle.digest is unavailable in this runtime.');
	}
	const arrayBuffer =
		bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
			? bytes.buffer
			: bytes.slice().buffer;
	const digest = toHex(await subtle.digest('SHA-256', arrayBuffer));
	sha256Cache.set(bytes, digest);
	return digest;
}

export function computeSessionDirtySummary(session: BackendSessionState): BackendSessionDirtySummary {
	const baseline: UamProject = session.cleanBaselineProject;
	const current: UamProject = session.project;

	const projectSettingsChanged =
		!deepEqual(baseline.settings, current.settings) ||
		baseline.projectId !== current.projectId ||
		baseline.projectType !== current.projectType ||
		baseline.version !== current.version;
	const branchesChanged = !deepEqual(baseline.branches, current.branches);

	const baselinePackages = new Map(baseline.packages.map((pkg) => [pkg.id, pkg] as const));
	const currentPackages = new Map(current.packages.map((pkg) => [pkg.id, pkg] as const));
	const allPackageIds = [...new Set([...baselinePackages.keys(), ...currentPackages.keys()])].sort((a, b) =>
		a.localeCompare(b),
	);

	const changedPackages: BackendSessionDirtyPackageChange[] = [];
	const changedResources: BackendSessionDirtyResourceChange[] = [];

	for (const packageId of allPackageIds) {
		const beforePkg = baselinePackages.get(packageId);
		const afterPkg = currentPackages.get(packageId);
		if (!beforePkg && afterPkg) {
			changedPackages.push({ packageId, packageName: afterPkg.name, change: 'added' });
			for (const res of afterPkg.resources) {
				changedResources.push({
					packageId,
					resourceId: res.id,
					resourceName: res.name,
					kind: res.kind,
					change: 'added',
				});
			}
			continue;
		}
		if (beforePkg && !afterPkg) {
			changedPackages.push({ packageId, packageName: beforePkg.name, change: 'removed' });
			for (const res of beforePkg.resources) {
				changedResources.push({
					packageId,
					resourceId: res.id,
					resourceName: res.name,
					kind: res.kind,
					change: 'removed',
				});
			}
			continue;
		}
		if (!beforePkg || !afterPkg) continue;

		const beforeResources = new Map(beforePkg.resources.map((res) => [res.id, res] as const));
		const afterResources = new Map(afterPkg.resources.map((res) => [res.id, res] as const));
		const allResourceIds = [...new Set([...beforeResources.keys(), ...afterResources.keys()])].sort((a, b) =>
			a.localeCompare(b),
		);
		let anyResourceChanged = beforePkg.resources.length !== afterPkg.resources.length;
		if (!anyResourceChanged) {
			for (let i = 0; i < beforePkg.resources.length; i += 1) {
				if (beforePkg.resources[i]!.id !== afterPkg.resources[i]!.id) {
					anyResourceChanged = true;
					break;
				}
			}
		}
		for (const resourceId of allResourceIds) {
			const beforeRes = beforeResources.get(resourceId);
			const afterRes = afterResources.get(resourceId);
			if (!beforeRes && afterRes) {
				anyResourceChanged = true;
				changedResources.push({
					packageId,
					resourceId,
					resourceName: afterRes.name,
					kind: afterRes.kind,
					change: 'added',
				});
			} else if (beforeRes && !afterRes) {
				anyResourceChanged = true;
				changedResources.push({
					packageId,
					resourceId,
					resourceName: beforeRes.name,
					kind: beforeRes.kind,
					change: 'removed',
				});
			} else if (beforeRes && afterRes && !deepEqual(beforeRes, afterRes)) {
				anyResourceChanged = true;
				changedResources.push({
					packageId,
					resourceId,
					resourceName: afterRes.name,
					kind: afterRes.kind,
					change: 'updated',
				});
			}
		}

		const pkgMetaChanged =
			beforePkg.name !== afterPkg.name ||
			beforePkg.compressPNG !== afterPkg.compressPNG ||
			beforePkg.jpegQuality !== afterPkg.jpegQuality ||
			!deepEqual(beforePkg.publish, afterPkg.publish) ||
			!deepEqual(beforePkg.branchNames, afterPkg.branchNames) ||
			!deepEqual(beforePkg.folders, afterPkg.folders);

		if (pkgMetaChanged || anyResourceChanged) {
			changedPackages.push({ packageId, packageName: afterPkg.name, change: 'updated' });
		}
	}

	changedResources.sort((a, b) => a.packageId.localeCompare(b.packageId) || a.resourceId.localeCompare(b.resourceId));

	return {
		sessionId: session.sessionId,
		revision: session.revision,
		lastSavedRevision: session.lastSavedRevision,
		dirty: session.dirty,
		projectSettingsChanged,
		branchesChanged,
		changedPackages,
		changedResources,
	};
}

export function hasSessionBaselineChanges(session: BackendSessionState): boolean {
	const summary = computeSessionDirtySummary(session);
	return (
		summary.projectSettingsChanged ||
		summary.branchesChanged ||
		summary.changedPackages.length > 0 ||
		summary.changedResources.length > 0
	);
}

function readFailure(
	startedAt: number,
	sessionId: string,
	reason: SessionReadError['reason'],
	revision: number,
	message?: string,
) {
	return failure(
		'read',
		startedAt,
		{
			code: 'session_read_failed' as const,
			sessionId,
			reason,
			message: message ?? `Session read failed (${reason}).`,
		},
		undefined,
		{ sessionId, revision },
	);
}

function staleReadFailure(startedAt: number, session: BackendSessionState, expectedRevision: number) {
	return {
		ok: false as const,
		meta: createMeta('read', startedAt, { sessionId: session.sessionId, revision: session.revision }),
		error: {
			code: 'stale_read' as const,
			sessionId: session.sessionId,
			expectedRevision,
			actualRevision: session.revision,
			message: `Session revision mismatch: expected ${expectedRevision}, actual ${session.revision}.`,
		} satisfies SessionStaleReadError,
	};
}

export async function listSessionResourceDigests(
	session: BackendSessionState,
	input: ListBackendResourceDigestsInput,
	startedAt: number,
) {
	if (input.expectedRevision !== undefined && input.expectedRevision !== session.revision) {
		return staleReadFailure(startedAt, session, input.expectedRevision);
	}
	let packages = session.project.packages;
	if (input.packageId !== undefined) {
		const matched = packages.filter((pkg) => pkg.id === input.packageId);
		if (matched.length !== 1) {
			return readFailure(
				startedAt,
				session.sessionId,
				matched.length ? 'ambiguous' : 'not_found',
				session.revision,
			);
		}
		packages = matched;
	}
	const includeSha256 = input.includeSha256 ?? true;
	const entries: BackendResourceDigestsSnapshot['resources'] = [];
	for (const pkg of packages) {
		for (const resource of pkg.resources) {
			if (resource.kind === 'component') continue;
			const bytes = resource.sourceBytes instanceof Uint8Array ? resource.sourceBytes : null;
			const sha256 = includeSha256 ? (bytes ? await sha256HexCached(bytes) : null) : undefined;
			const fileName = resourcePrimaryFileName(resource);
			entries.push({
				packageId: pkg.id,
				resourceId: resource.id,
				name: resource.name,
				kind: resource.kind,
				...(fileName !== undefined ? { fileName } : {}),
				byteLength: bytes ? bytes.byteLength : null,
				...(includeSha256 ? { sha256: sha256 ?? null } : {}),
			});
		}
	}
	const meta = { sessionId: session.sessionId, revision: session.revision };
	return success<BackendResourceDigestsSnapshot>('read', startedAt, { ...meta, resources: entries }, meta);
}

export function readSessionResourceBytesBatch(
	session: BackendSessionState,
	input: ReadResourceBytesBatchInput,
	defaultMaxTotalBytes: number,
	maxSingleResourceBytes: number,
	startedAt: number,
) {
	if (input.expectedRevision !== session.revision) {
		return staleReadFailure(startedAt, session, input.expectedRevision);
	}
	const selectors = input.selectors;
	if (
		!Array.isArray(selectors) ||
		selectors.length === 0 ||
		selectors.length > BACKEND_RESOURCE_BYTES_BATCH_MAX_SELECTORS
	) {
		return readFailure(
			startedAt,
			session.sessionId,
			'invalid_query',
			session.revision,
			`readResourceBytesBatch requires between 1 and ${BACKEND_RESOURCE_BYTES_BATCH_MAX_SELECTORS} selectors.`,
		);
	}
	const maxTotalBytes = input.maxTotalBytes ?? defaultMaxTotalBytes;
	if (!Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < 1) {
		return readFailure(startedAt, session.sessionId, 'invalid_query', session.revision, 'Invalid maxTotalBytes.');
	}

	const resolvedItems: Array<{ selector: UamResourceSelector; bytes: Uint8Array }> = [];
	let totalBytes = 0;

	for (const selector of selectors) {
		if (
			!selector ||
			typeof selector !== 'object' ||
			Array.isArray(selector) ||
			typeof selector.packageId !== 'string' ||
			!selector.packageId ||
			selector.packageId.length > 256 ||
			typeof selector.resourceId !== 'string' ||
			!selector.resourceId ||
			selector.resourceId.length > 256
		) {
			return readFailure(startedAt, session.sessionId, 'invalid_query', session.revision);
		}
		const pkgs = session.project.packages.filter((pkg) => pkg.id === selector.packageId);
		if (pkgs.length !== 1) {
			return readFailure(startedAt, session.sessionId, pkgs.length ? 'ambiguous' : 'not_found', session.revision);
		}
		const resources = pkgs[0]!.resources.filter((res) => res.id === selector.resourceId);
		if (resources.length !== 1) {
			return readFailure(
				startedAt,
				session.sessionId,
				resources.length ? 'ambiguous' : 'not_found',
				session.revision,
			);
		}
		const resource = resources[0]!;
		if (resource.kind === 'component') {
			return readFailure(startedAt, session.sessionId, 'unsupported_resource', session.revision);
		}
		if (!(resource.sourceBytes instanceof Uint8Array)) {
			return readFailure(startedAt, session.sessionId, 'bytes_unavailable', session.revision);
		}
		if (resource.sourceBytes.byteLength > maxSingleResourceBytes) {
			return readFailure(startedAt, session.sessionId, 'response_budget_exceeded', session.revision);
		}
		totalBytes += resource.sourceBytes.byteLength;
		if (totalBytes > maxTotalBytes) {
			return readFailure(startedAt, session.sessionId, 'response_budget_exceeded', session.revision);
		}
		resolvedItems.push({
			selector: { packageId: selector.packageId, resourceId: selector.resourceId },
			bytes: resource.sourceBytes,
		});
	}

	const meta = { sessionId: session.sessionId, revision: session.revision };
	return success<BackendResourceBytesBatchSnapshot>(
		'read',
		startedAt,
		{
			...meta,
			totalBytes,
			items: resolvedItems.map((entry) => ({
				selector: entry.selector,
				byteLength: entry.bytes.byteLength,
				sourceBytes: new Uint8Array(entry.bytes),
			})),
		},
		meta,
	);
}

export interface InspectedSessionResourceLocation {
	sessionId: string;
	revision: number;
	canonicalProjectPath: string;
	isFileBacked: boolean;
	packageId: string;
	packageName: string;
	branch: string;
	resourceId?: string;
	resourcePath?: string;
	fileName?: string;
}

export function inspectSessionResourceLocation(
	session: BackendSessionState,
	input: { packageId: string; resourceId?: string },
	startedAt: number,
) {
	const pkgs = session.project.packages.filter((pkg) => pkg.id === input.packageId);
	if (pkgs.length !== 1) {
		return readFailure(startedAt, session.sessionId, pkgs.length ? 'ambiguous' : 'not_found', session.revision);
	}
	const pkg = pkgs[0]!;
	const isFileBacked = Boolean(session.fileSystem && !session.canonicalProjectPath.startsWith('memory://'));
	const meta = { sessionId: session.sessionId, revision: session.revision };

	if (input.resourceId === undefined) {
		return success<InspectedSessionResourceLocation>(
			'read',
			startedAt,
			{
				...meta,
				canonicalProjectPath: session.canonicalProjectPath,
				isFileBacked,
				packageId: pkg.id,
				packageName: pkg.name,
				branch: '',
			},
			meta,
		);
	}
	const resources = pkg.resources.filter((res) => res.id === input.resourceId);
	if (resources.length !== 1) {
		return readFailure(
			startedAt,
			session.sessionId,
			resources.length ? 'ambiguous' : 'not_found',
			session.revision,
		);
	}
	const resource = resources[0]!;
	return success<InspectedSessionResourceLocation>(
		'read',
		startedAt,
		{
			...meta,
			canonicalProjectPath: session.canonicalProjectPath,
			isFileBacked,
			packageId: pkg.id,
			packageName: pkg.name,
			branch: resource.branch,
			resourceId: resource.id,
			resourcePath: resource.path || '/',
			fileName: resourcePrimaryFileName(resource),
		},
		meta,
	);
}
