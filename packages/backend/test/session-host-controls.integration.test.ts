import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'ava';
import { createDefaultUamImageResourceProperties, readProjectAsUam, type UamImageResource } from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import {
	BackendRuntime,
	createBackendSessionCheckpoint,
	discardBackendSessionCheckpoint,
	disposeBackendRuntime,
	listBackendSessionCheckpoints,
	listBackendSessions,
	restoreBackendSessionCheckpoint,
	revertBackendSession,
	type BackendSessionEvent,
} from '../src/index.js';
import { createNodeBackendRuntime } from '../src/node.js';
import { createBackendFixtureProject, createTempBackendProject } from './helpers.js';

const TINY_PNG = new Uint8Array(
	Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64',
	),
);

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

test('listBackendSessions enumerates detached snapshots without resetting idle expiry and emits idleExpired', async (t) => {
	const events: BackendSessionEvent[] = [];
	const runtime = new BackendRuntime({
		idleSessionTimeoutMs: 120,
		onSessionEvent(event) {
			events.push(event);
		},
	});
	try {
		t.deepEqual(listBackendSessions(runtime), []);
		const first = runtime.openProjectSession({ project: createBackendFixtureProject(), sessionId: 'mem-1' });
		const second = runtime.openProjectSession({ project: createBackendFixtureProject(), sessionId: 'mem-2' });
		assert(first.ok && second.ok);

		const listed = listBackendSessions(runtime);
		t.deepEqual(listed.map((session) => session.sessionId).sort(), ['mem-1', 'mem-2']);
		// Mutating returned snapshot must not affect runtime state.
		listed[0]!.dirty = true;
		t.false(listBackendSessions(runtime).some((session) => session.dirty));

		// Repeatedly listing sessions must NOT keep idle sessions alive past TTL.
		for (let i = 0; i < 6; i += 1) {
			await sleep(35);
			if (listBackendSessions(runtime).length === 0) break;
		}
		t.deepEqual(listBackendSessions(runtime), []);
		t.is(events.filter((event) => event.kind === 'opened').length, 2);
		t.is(events.filter((event) => event.kind === 'idleExpired').length, 2);
	} finally {
		await disposeBackendRuntime(runtime);
	}
});

test('onSessionEvent observes full lifecycle and isolates throwing listeners without disrupting commits or locks', async (t) => {
	const fixture = await createTempBackendProject();
	const events: BackendSessionEvent[] = [];
	const runtime = createNodeBackendRuntime({
		onSessionEvent(event) {
			events.push(event);
			throw new Error(`observer boom on ${event.kind}`);
		},
	});
	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		const applied = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'Observed Edit' },
				},
			],
		});
		assert(applied.ok);

		const saved = await runtime.saveSession({ sessionId, expectedRevision: applied.data.revision });
		assert(saved.ok);

		const cp = await createBackendSessionCheckpoint(runtime, { sessionId, label: 'after-save' });
		assert(cp.ok);

		const restored = await restoreBackendSessionCheckpoint(runtime, {
			sessionId,
			checkpointId: cp.data.checkpointId,
			expectedRevision: saved.data.revision,
		});
		assert(restored.ok);

		const reverted = await revertBackendSession(runtime, {
			sessionId,
			expectedRevision: restored.data.revision,
		});
		assert(reverted.ok);

		const closed = await runtime.closeSession({ sessionId });
		assert(closed.ok);

		t.deepEqual(
			events.map((event) => event.kind),
			['opened', 'transactionApplied', 'saved', 'checkpointRestored', 'reverted', 'closed'],
		);
		const restoreEvent = events.find((event) => event.kind === 'checkpointRestored');
		t.is(restoreEvent?.checkpointId, cp.data.checkpointId);

		// Lock must have been released cleanly despite throwing observer on close.
		const peer = createNodeBackendRuntime();
		try {
			const reopened = await peer.openSession({ projectPath: fixture.fairyPath });
			t.true(reopened.ok);
			if (reopened.ok) await peer.closeSession({ sessionId: reopened.data.sessionId });
		} finally {
			await disposeBackendRuntime(peer);
		}
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}
});

test('revertBackendSession reloads disk state in place while preserving sessionId and advisory lock continuously', async (t) => {
	const fixture = await createTempBackendProject();
	const runtime = createNodeBackendRuntime();
	const peer = createNodeBackendRuntime();
	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		// Peer is blocked by advisory lock before revert.
		const lockedBefore = await peer.openSession({ projectPath: fixture.fairyPath });
		t.false(lockedBefore.ok);
		if (!lockedBefore.ok) t.is(lockedBefore.error.code, 'lock_conflict');

		const applied = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'Unsaved Draft' },
				},
			],
		});
		assert(applied.ok);
		t.true(applied.data.dirty);
		t.is(applied.data.revision, 1);

		// Stale expectedRevision is rejected.
		const stale = await revertBackendSession(runtime, { sessionId, expectedRevision: 0 });
		t.false(stale.ok);
		if (!stale.ok) t.is(stale.error.code, 'stale_write');

		// Revert reloads clean disk state in place and advances revision monotonically.
		const reverted = await revertBackendSession(runtime, { sessionId, expectedRevision: 1 });
		assert(reverted.ok);
		t.is(reverted.data.sessionId, sessionId);
		t.is(reverted.data.revision, 2);
		t.is(reverted.data.lastSavedRevision, 2);
		t.false(reverted.data.dirty);
		t.true(reverted.data.lockHeld);

		// Peer remains blocked by the same held lock after revert.
		const lockedAfter = await peer.openSession({ projectPath: fixture.fairyPath });
		t.false(lockedAfter.ok);
		if (!lockedAfter.ok) t.is(lockedAfter.error.code, 'lock_conflict');

		// Old revision 1 is now rejected as stale_write.
		const staleEdit = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 1,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'Stale Write' },
				},
			],
		});
		t.false(staleEdit.ok);
		if (!staleEdit.ok) t.is(staleEdit.error.code, 'stale_write');

		// In-memory text matches original clean disk text.
		const queried = runtime.queryEntity({
			sessionId,
			target: {
				kind: 'displayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
			},
		});
		assert(
			queried.ok && queried.data.entity.kind === 'displayNode' && queried.data.entity.properties.kind === 'text',
		);
		t.not(queried.data.entity.properties.text, 'Unsaved Draft');

		// If disk reload fails (e.g. .fairy removed), memory state and lock stay intact.
		const editBeforeBrokenDisk = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 2,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'Preserved On Failed Revert' },
				},
			],
		});
		assert(editBeforeBrokenDisk.ok);
		await fs.unlink(fixture.fairyPath);
		const failedRevert = await revertBackendSession(runtime, { sessionId, expectedRevision: 3 });
		t.false(failedRevert.ok);
		if (!failedRevert.ok) t.is(failedRevert.error.code, 'project_open_failed');

		const afterFailed = runtime.queryEntity({
			sessionId,
			target: {
				kind: 'displayNode',
				selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
			},
		});
		assert(
			afterFailed.ok &&
				afterFailed.data.entity.kind === 'displayNode' &&
				afterFailed.data.entity.properties.kind === 'text',
		);
		t.is(afterFailed.data.revision, 3);
		t.is(afterFailed.data.entity.properties.text, 'Preserved On Failed Revert');

		// Pure in-memory session rejects revert with capability_unavailable.
		const mem = runtime.openProjectSession({ project: createBackendFixtureProject() });
		assert(mem.ok);
		const memRevert = await revertBackendSession(runtime, { sessionId: mem.data.sessionId });
		t.false(memRevert.ok);
		if (!memRevert.ok) t.is(memRevert.error.code, 'capability_unavailable');

		// Missing session returns session_not_found.
		const missing = await revertBackendSession(runtime, { sessionId: 'no-such-session' });
		t.false(missing.ok);
		if (!missing.ok) t.is(missing.error.code, 'session_not_found');
	} finally {
		await disposeBackendRuntime(peer);
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}
});

test('in-session checkpoints support bounded FIFO retention, discard, and dirty/stale-file accuracy across saves', async (t) => {
	const fixture = await createTempBackendProject();
	const runtime = createNodeBackendRuntime({ maxSessionCheckpoints: 2 });
	try {
		const opened = await runtime.openSession({ projectPath: fixture.fairyPath });
		assert(opened.ok);
		const sessionId = opened.data.sessionId;

		// Create cp0 at clean rev 0.
		const cp0 = await createBackendSessionCheckpoint(runtime, { sessionId, label: 'clean-start' });
		assert(cp0.ok);
		t.is(cp0.data.revision, 0);
		t.false(cp0.data.dirty);
		t.is(cp0.data.label, 'clean-start');

		// Edit at rev 1 (no save yet) and restore cp0 -> stays clean!
		const edit1 = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 0,
			operations: [
				{
					kind: 'setDisplayNodeProps',
					selector: { packageId: 'pkg001', componentResourceId: 'cmp001', displayNodeId: 'n1' },
					props: { text: 'Temp Edit' },
				},
			],
		});
		assert(edit1.ok);
		const restoredClean = await restoreBackendSessionCheckpoint(runtime, {
			sessionId,
			checkpointId: cp0.data.checkpointId,
			expectedRevision: 1,
		});
		assert(restoredClean.ok);
		t.is(restoredClean.data.revision, 2);
		t.is(restoredClean.data.lastSavedRevision, 2);
		t.false(restoredClean.data.dirty);

		// Add a brand-new image asset and SAVE to disk (advances saveEpoch).
		const newImg: UamImageResource = {
			kind: 'image',
			id: 'img_extra',
			name: 'extra.png',
			path: '/images/',
			exported: true,
			favorite: false,
			branch: '',
			branchItemIds: [],
			fileName: 'extra.png',
			dimensions: { width: 1, height: 1 },
			image: { ...createDefaultUamImageResourceProperties(), textureSetMode: 'atlas' },
			sourceBytes: new Uint8Array(TINY_PNG),
		};
		const added = await runtime.applyTransaction({
			sessionId,
			expectedRevision: 2,
			operations: [{ kind: 'addResource', selector: { packageId: 'pkg001' }, resource: newImg }],
		});
		assert(added.ok);
		const savedWithExtra = await runtime.saveSession({ sessionId, expectedRevision: 3 });
		assert(savedWithExtra.ok);
		const extraDiskPath = path.join(fixture.rootDir, 'assets', 'Main', 'images', 'extra.png');
		t.truthy(await fs.stat(extraDiskPath));

		// Restore cp0 (captured BEFORE save) -> MUST be dirty because disk now has extra.png!
		const restoredDirty = await restoreBackendSessionCheckpoint(runtime, {
			sessionId,
			checkpointId: cp0.data.checkpointId,
			expectedRevision: 3,
		});
		assert(restoredDirty.ok);
		t.is(restoredDirty.data.revision, 4);
		t.true(restoredDirty.data.dirty);

		// Saving after restoring to pre-extra checkpoint MUST remove extra.png from disk!
		const savedAfterRestore = await runtime.saveSession({ sessionId, expectedRevision: 4 });
		assert(savedAfterRestore.ok);
		await t.throwsAsync(() => fs.stat(extraDiskPath), { code: 'ENOENT' });
		const reread = await readProjectAsUam(new NodeIO(), fixture.fairyPath);
		t.false(reread.packages[0]!.resources.some((resource) => resource.id === 'img_extra'));

		// FIFO cap = 2: creating cp1 and cp2 evicts cp0.
		const cp1 = await createBackendSessionCheckpoint(runtime, { sessionId, label: 'second' });
		const cp2 = await createBackendSessionCheckpoint(runtime, { sessionId, label: 'third' });
		assert(cp1.ok && cp2.ok);
		const listed = listBackendSessionCheckpoints(runtime, { sessionId });
		assert(listed.ok);
		t.deepEqual(
			listed.data.map((entry) => entry.checkpointId),
			[cp1.data.checkpointId, cp2.data.checkpointId],
		);

		const evictedRestore = await restoreBackendSessionCheckpoint(runtime, {
			sessionId,
			checkpointId: cp0.data.checkpointId,
		});
		t.false(evictedRestore.ok);
		if (!evictedRestore.ok) t.is(evictedRestore.error.code, 'checkpoint_not_found');

		// Discard cp1 and verify missing discard fails.
		const discarded = await discardBackendSessionCheckpoint(runtime, {
			sessionId,
			checkpointId: cp1.data.checkpointId,
		});
		assert(discarded.ok);
		t.true(discarded.data.discarded);
		const missingDiscard = await discardBackendSessionCheckpoint(runtime, {
			sessionId,
			checkpointId: cp1.data.checkpointId,
		});
		t.false(missingDiscard.ok);
		if (!missingDiscard.ok) t.is(missingDiscard.error.code, 'checkpoint_not_found');
	} finally {
		await disposeBackendRuntime(runtime);
		await fixture.cleanup();
	}
});

test('checkpoint configuration validation, disabled mode, and BackendRuntime formal method surface', async (t) => {
	t.throws(() => new BackendRuntime({ onSessionEvent: 'invalid' as never }), { instanceOf: RangeError });
	t.throws(() => new BackendRuntime({ maxSessionCheckpoints: -1 }), { instanceOf: RangeError });
	t.throws(() => new BackendRuntime({ maxSessionCheckpoints: 1.5 }), { instanceOf: RangeError });
	t.throws(() => new BackendRuntime({ maxSessionCheckpoints: 999 }), { instanceOf: RangeError });

	const disabled = new BackendRuntime({ maxSessionCheckpoints: 0 });
	try {
		const opened = disabled.openProjectSession({ project: createBackendFixtureProject() });
		assert(opened.ok);
		const blocked = await createBackendSessionCheckpoint(disabled, { sessionId: opened.data.sessionId });
		t.false(blocked.ok);
		if (!blocked.ok) t.is(blocked.error.code, 'checkpoints_disabled');
	} finally {
		await disposeBackendRuntime(disabled);
	}

	// Host helpers must remain standalone functions and never leak onto BackendRuntime.prototype.
	const protoMethods = Object.getOwnPropertyNames(BackendRuntime.prototype).filter((name) => name !== 'constructor');
	for (const helper of [
		'listSessions',
		'listBackendSessions',
		'revertSession',
		'revertBackendSession',
		'revertComponent',
		'revertBackendSessionComponent',
		'saveComponents',
		'saveBackendSessionComponents',
		'createCheckpoint',
		'restoreCheckpoint',
		'discardCheckpoint',
		'captureSessionForPublish',
	]) {
		t.false(protoMethods.includes(helper), `BackendRuntime.prototype must not expose host helper ${helper}`);
	}
});
