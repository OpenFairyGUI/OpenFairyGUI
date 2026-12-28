import {
	UAM_SUPPORTED_MATERIALIZATION_SCOPE,
	UAM_SUPPORTED_TRANSACTION_SCOPE,
	type UamComponentExtensionDefinition,
} from '@openfairygui/core/uam';
import {
	BACKEND_CAPABILITY_SCHEMA_VERSION,
	BACKEND_COMPATIBILITY_POLICY,
	BACKEND_CONTRACT_VERSION,
} from '../contracts.js';
import { createRuntimePathPolicy } from '../path-policy.js';
import { createArtifactCapabilities } from '../services/artifact-service.js';
import type {
	BackendArtifactBridgeCapability,
	BackendCapabilities,
	BackendMethodName,
	BackendSessionModelReadLimits,
} from './contracts.js';
import {
	BACKEND_BATCH_ENTITY_QUERY_LIMITS,
	BACKEND_DISPLAY_NODE_FILTER_FIELDS,
	BACKEND_DISPLAY_NODE_QUERY_LIMITS,
	BACKEND_ENTITY_QUERY_LIMITS,
	BACKEND_RESOURCE_REFERENCE_QUERY_LIMITS,
	BACKEND_SESSION_READ_LIMITS,
	BACKEND_TRANSACTION_PREVIEW_LIMITS,
} from './contracts.js';

export const BACKEND_METHODS = [
	'getCapabilities',
	'openSession',
	'openProjectSession',
	'getSession',
	'getProjectOutline',
	'queryEntity',
	'queryEntities',
	'queryDisplayNodes',
	'searchDisplayNodes',
	'queryResourceReferences',
	'readSessionState',
	'readResourceBytes',
	'validateSession',
	'preflightTransaction',
	'applyTransaction',
	'saveSession',
	'materializeSession',
	'closeSession',
] as const satisfies readonly BackendMethodName[];

const ARTIFACT_BRIDGE_CAPABILITY = {
	available: false,
	requiredHost: 'node',
	executionBoundary: 'external-bridge',
	bridgeEntrypoint: '@openfairygui/backend/node',
	reason: 'publish/restore require explicit Node-hosted filesystem and artifact execution.',
} as const satisfies BackendArtifactBridgeCapability;

export const DEFAULT_MAX_SESSIONS = 32;

export interface ResolvedSessionReadLimits {
	model: BackendSessionModelReadLimits;
	resourceBytes: number;
}

export function createCapabilities(
	atomicSave = false,
	caseSensitivePaths = false,
	maxSessions = DEFAULT_MAX_SESSIONS,
	idleSessionTimeoutMs = 30 * 60_000,
	componentExtensions: readonly UamComponentExtensionDefinition[] = [],
	sessionReadLimits: ResolvedSessionReadLimits = {
		model: { ...BACKEND_SESSION_READ_LIMITS.model },
		resourceBytes: BACKEND_SESSION_READ_LIMITS.resourceBytes,
	},
): BackendCapabilities {
	return {
		contractVersion: BACKEND_CONTRACT_VERSION,
		capabilitySchemaVersion: BACKEND_CAPABILITY_SCHEMA_VERSION,
		transactionKernelOwner: '@openfairygui/core',
		appSeamOwner: '@openfairygui/functions',
		runtimeOwner: '@openfairygui/backend',
		methods: BACKEND_METHODS,
		read: {
			capabilitySnapshot: true,
			sessionSnapshot: true,
			projectOutline: true,
			entityQuery: {
				kinds: ['project', 'package', 'resource', 'component', 'displayNode', 'controller', 'transition'],
				projection: 'properties',
				sourceBytes: false,
				limits: BACKEND_ENTITY_QUERY_LIMITS,
			},
			batchEntityQuery: {
				kinds: ['project', 'package', 'resource', 'component', 'displayNode', 'controller', 'transition'],
				projection: 'properties',
				sourceBytes: false,
				limits: BACKEND_BATCH_ENTITY_QUERY_LIMITS,
			},
			displayNodeQuery: {
				scope: 'component',
				filterFields: BACKEND_DISPLAY_NODE_FILTER_FIELDS,
				projection: 'summary',
				sourceBytes: false,
				limits: BACKEND_DISPLAY_NODE_QUERY_LIMITS,
			},
			displayNodeSearch: {
				scope: 'project',
				filterFields: BACKEND_DISPLAY_NODE_FILTER_FIELDS,
				projection: 'summary',
				sourceBytes: false,
				limits: BACKEND_DISPLAY_NODE_QUERY_LIMITS,
			},
			resourceReferences: {
				scope: 'project',
				sourceBytes: false,
				pagination: {
					cursor: true,
					expectedRevisionRequiredForCursor: true,
				},
				limits: BACKEND_RESOURCE_REFERENCE_QUERY_LIMITS,
			},
			sessionState: {
				sourceBytes: false,
				packageFilter: true,
				limits: { ...sessionReadLimits.model },
			},
			resourceBytes: {
				expectedRevisionRequired: true,
				hydration: false,
				maxBytes: sessionReadLimits.resourceBytes,
			},
			projectValidation: true,
		},
		authoring: {
			preflightTransaction: {
				mode: 'execute-and-discard',
				reservesRevision: false,
				impact: 'model-diff',
				limits: BACKEND_TRANSACTION_PREVIEW_LIMITS,
			},
			applyTransaction: true,
			saveSession: true,
			resourceKinds: [...UAM_SUPPORTED_MATERIALIZATION_SCOPE.resourceKinds],
			nodeKinds: [...UAM_SUPPORTED_MATERIALIZATION_SCOPE.nodeKinds],
			gearKinds: [...UAM_SUPPORTED_MATERIALIZATION_SCOPE.gearKinds],
			transactionScope: {
				resourceKinds: [...UAM_SUPPORTED_TRANSACTION_SCOPE.resourceKinds],
				nodeKinds: [...UAM_SUPPORTED_TRANSACTION_SCOPE.nodeKinds],
				gearKinds: [...UAM_SUPPORTED_TRANSACTION_SCOPE.gearKinds],
			},
			componentExtensions: componentExtensions.map((entry) => ({
				id: entry.id,
				displayName: entry.displayName,
				baseExtensionType: entry.baseExtensionType,
			})),
			unsupported: ['artifact.publish', 'artifact.restore'],
		},
		artifact: createArtifactCapabilities(),
		manifest: {
			browserSafe: true,
			rootEntrypoint: '@openfairygui/backend',
			nodeEntrypoint: '@openfairygui/backend/node',
			adapters: {
				fileSystem: {
					injected: true,
					requiredFor: ['openSession', 'saveSession', 'materializeSession'],
				},
				projectStorage: {
					injected: true,
					browserSafe: true,
					requiredFor: ['openProjectSession.writeback', 'saveSession', 'materializeSession'],
					adapterFactory: 'createBackendStorageFileSystem',
				},
				host: {
					injected: true,
					requiredFor: ['advisoryLockMetadata'],
				},
			},
			executionBoundaries: {
				projectSession: 'in-process-browser-safe',
				fileBackedSession: 'adapter-backed',
				artifactPublish: ARTIFACT_BRIDGE_CAPABILITY,
				artifactRestore: ARTIFACT_BRIDGE_CAPABILITY,
			},
			diagnostics: {
				stableCodes: true,
				errorDiagnosticMirror: true,
				recoveryGuides: 'all-formal-codes',
				automaticRepair: false,
			},
		},
		compatibilityPolicy: BACKEND_COMPATIBILITY_POLICY,
		runtime: {
			sessionRuntime: true,
			maxSessions,
			idleSessionTimeoutMs,
			advisoryLocking: true,
			coordinatedSave: true,
			atomicSave,
			staleRevisionProtection: true,
			pathPolicy: createRuntimePathPolicy(caseSensitivePaths),
		},
	};
}
