import test from 'ava';
import { UAM_SUPPORTED_MATERIALIZATION_SCOPE, UAM_SUPPORTED_TRANSACTION_SCOPE } from '@openfairygui/core/uam';
import { BackendRuntime } from '../src/index.js';
import { createNodeBackendRuntime } from '../src/node.js';

test('getCapabilities reports derived ownership and runtime capabilities', (t) => {
	const runtime = new BackendRuntime();
	const result = runtime.getCapabilities();

	t.true(result.ok);
	if (!result.ok) return;

	t.is(result.meta.stage, 'read');
	t.true(result.meta.requestId.length > 0);
	t.true(result.meta.durationMs >= 0);
	t.deepEqual(result.meta.warnings, []);
	t.deepEqual(result.meta.diagnostics, []);
	t.is(result.data.transactionKernelOwner, '@openfairygui/core');
	t.is(result.data.appSeamOwner, '@openfairygui/functions');
	t.is(result.data.runtimeOwner, '@openfairygui/backend');
	t.is(result.data.contractVersion, '6.0.0');
	t.is(result.data.capabilitySchemaVersion, 23);
	t.is(result.data.manifest.diagnostics.recoveryGuides, 'all-formal-codes');
	t.false(result.data.manifest.diagnostics.automaticRepair);
	t.true(result.data.read.capabilitySnapshot);
	t.true(result.data.read.sessionSnapshot);
	t.true(result.data.read.projectOutline);
	t.true(result.data.read.sessionState.packageFilter);
	t.is(result.data.read.displayNodeQuery.scope, 'component');
	t.is(result.data.read.displayNodeQuery.projection, 'summary');
	t.false(result.data.read.displayNodeQuery.sourceBytes);
	t.is(result.data.read.displayNodeSearch.scope, 'project');
	t.is(result.data.read.batchEntityQuery.limits.maxTargets, 50);
	t.true(result.data.read.projectValidation);
	t.true(result.data.methods.includes('getProjectOutline'));
	t.true(result.data.methods.includes('queryEntities'));
	t.true(result.data.methods.includes('queryDisplayNodes'));
	t.true(result.data.methods.includes('searchDisplayNodes'));
	t.true(result.data.methods.includes('queryResourceReferences'));
	t.true(result.data.methods.includes('validateSession'));
	t.is(result.data.read.resourceReferences.scope, 'project');
	t.false(result.data.read.resourceReferences.sourceBytes);
	t.deepEqual(result.data.read.resourceReferences.pagination, {
		cursor: true,
		expectedRevisionRequiredForCursor: true,
	});
	t.deepEqual(result.data.authoring.componentExtensions, []);
	t.true(result.data.authoring.applyTransaction);
	t.true(result.data.authoring.saveSession);
	t.false(result.data.artifact.publish);
	t.false(result.data.artifact.restore);
	t.is(result.data.artifact.status, 'bridge-required');
	t.deepEqual(result.data.artifact.publishBridge, result.data.manifest.executionBoundaries.artifactPublish);
	t.is(result.data.manifest.rootEntrypoint, '@openfairygui/backend');
	t.is(result.data.manifest.nodeEntrypoint, '@openfairygui/backend/node');
	t.true(result.data.manifest.browserSafe);
	t.deepEqual(result.data.authoring.resourceKinds, [...UAM_SUPPORTED_MATERIALIZATION_SCOPE.resourceKinds]);
	t.deepEqual(result.data.authoring.nodeKinds, [...UAM_SUPPORTED_MATERIALIZATION_SCOPE.nodeKinds]);
	t.deepEqual(result.data.authoring.gearKinds, [...UAM_SUPPORTED_MATERIALIZATION_SCOPE.gearKinds]);
	t.deepEqual(result.data.authoring.transactionScope.resourceKinds, [
		...UAM_SUPPORTED_TRANSACTION_SCOPE.resourceKinds,
	]);
	t.deepEqual(result.data.authoring.transactionScope.nodeKinds, [...UAM_SUPPORTED_TRANSACTION_SCOPE.nodeKinds]);
	t.deepEqual(result.data.authoring.transactionScope.gearKinds, [...UAM_SUPPORTED_TRANSACTION_SCOPE.gearKinds]);
	t.true(result.data.runtime.sessionRuntime);
	t.true(result.data.runtime.advisoryLocking);
	t.false(result.data.runtime.atomicSave);
	t.is(result.data.runtime.pathPolicy.sessionIdentity, 'project-root');
	t.is(result.data.runtime.pathPolicy.saveTarget, 'opened-project-only');
});

test('Node runtime advertises atomic project saves', (t) => {
	const result = createNodeBackendRuntime().getCapabilities();
	t.true(result.ok && result.data.runtime.atomicSave);
});
