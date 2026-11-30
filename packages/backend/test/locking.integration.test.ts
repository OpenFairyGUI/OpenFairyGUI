import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createNodeBackendFileSystem } from '../src/node.js';
import { createBackendRuntime, createTempBackendProject } from './helpers.js';

function lockPathFor(projectRoot: string): string {
	return path.join(path.dirname(projectRoot), `.${path.basename(projectRoot)}.openfairygui.backend.lock`);
}

test('same runtime rejects second open on the same canonical path', async (t) => {
	const fixture = await createTempBackendProject();
	try {
		const runtime = createBackendRuntime();
		const first = await runtime.openSession({ projectPath: fixture.rootDir });
		t.true(first.ok);
		if (!first.ok) return;

		const second = await runtime.openSession({ projectPath: fixture.rootDir });
		t.false(second.ok);
		if (second.ok) return;
		const failure = second as Extract<typeof second, { ok: false }>;
		t.is(failure.error.code, 'lock_conflict');
		if (failure.error.code === 'lock_conflict') {
			t.is(failure.error.kind, 'in_process_session_exists');
		}
	} finally {
		await fixture.cleanup();
	}
});

test('advisory lock conflict is surfaced before session creation', async (t) => {
	const fixture = await createTempBackendProject();
	const lockPath = lockPathFor(fixture.rootDir);
	try {
		await fs.writeFile(lockPath, '{not valid lock metadata', 'utf-8');
		const runtime = createBackendRuntime();
		const opened = await runtime.openSession({ projectPath: fixture.rootDir });
		t.false(opened.ok);
		if (opened.ok) return;
		const failure = opened as Extract<typeof opened, { ok: false }>;
		t.is(failure.error.code, 'lock_conflict');
		if (failure.error.code === 'lock_conflict') {
			t.is(failure.error.kind, 'advisory_lock_conflict');
		}
	} finally {
		await fixture.cleanup();
	}
});

test('closeSession releases the Node file lock for another runtime', async (t) => {
	const fixture = await createTempBackendProject();
	const lockPath = lockPathFor(fixture.rootDir);
	try {
		const firstRuntime = createBackendRuntime();
		const first = await firstRuntime.openSession({ projectPath: fixture.rootDir });
		t.true(first.ok);
		if (!first.ok) return;
		t.true(
			await fs.stat(lockPath).then(
				() => true,
				() => false,
			),
		);
		t.true((await firstRuntime.closeSession({ sessionId: first.data.sessionId })).ok);
		t.false(
			await fs.stat(lockPath).then(
				() => true,
				() => false,
			),
		);

		const secondRuntime = createBackendRuntime();
		const second = await secondRuntime.openSession({ projectPath: fixture.rootDir });
		t.true(second.ok);
		if (second.ok) await secondRuntime.closeSession({ sessionId: second.data.sessionId });
	} finally {
		await fixture.cleanup();
	}
});

test('stale Node lock is recovered without reclaiming a reused current pid', async (t) => {
	const fixture = await createTempBackendProject();
	const lockPath = lockPathFor(fixture.rootDir);
	const metadata = {
		schemaVersion: 2,
		processIdentity: 'previous-process',
		pid: process.pid,
		processStartTime: 0,
		hostname: os.hostname(),
		token: 'stale-owner',
		createdAt: new Date(0).toISOString(),
	};
	try {
		await fs.writeFile(lockPath, JSON.stringify(metadata), 'utf-8');
		const runtime = createBackendRuntime();
		const opened = await runtime.openSession({ projectPath: fixture.rootDir });
		t.true(opened.ok);
		if (opened.ok) {
			const current = JSON.parse(await fs.readFile(lockPath, 'utf-8')) as { token: string };
			t.not(current.token, metadata.token);
			await runtime.closeSession({ sessionId: opened.data.sessionId });
		}
	} finally {
		await fs.rm(lockPath, { force: true });
		await fixture.cleanup();
	}
});

test('dead Node lock owner is recovered', async (t) => {
	const fixture = await createTempBackendProject();
	const lockPath = lockPathFor(fixture.rootDir);
	try {
		await fs.writeFile(
			lockPath,
			JSON.stringify({
				schemaVersion: 2,
				processIdentity: 'previous-process',
				pid: 2_147_483_647,
				processStartTime: 1,
				hostname: os.hostname(),
				token: 'dead-owner',
			}),
			'utf-8',
		);
		const runtime = createBackendRuntime();
		const opened = await runtime.openSession({ projectPath: fixture.rootDir });
		t.true(opened.ok);
		if (opened.ok) await runtime.closeSession({ sessionId: opened.data.sessionId });
	} finally {
		await fs.rm(lockPath, { force: true });
		await fixture.cleanup();
	}
});

test('an old lock left without metadata by a crashed creator is recovered', async (t) => {
	const fixture = await createTempBackendProject();
	const lockPath = lockPathFor(fixture.rootDir);
	try {
		await fs.writeFile(lockPath, '', 'utf-8');
		const old = new Date(Date.now() - 60_000);
		await fs.utimes(lockPath, old, old);
		const runtime = createBackendRuntime();
		const opened = await runtime.openSession({ projectPath: fixture.rootDir });
		t.true(opened.ok);
		if (opened.ok) await runtime.closeSession({ sessionId: opened.data.sessionId });
		const siblings = await fs.readdir(path.dirname(lockPath));
		t.false(
			siblings.some((name) => name.startsWith(`${path.basename(lockPath)}.stale-`)),
			'no claimed lock copy remains',
		);
	} finally {
		await fs.rm(lockPath, { force: true });
		await fixture.cleanup();
	}
});

test('an old lock with unrecognized JSON metadata remains an advisory conflict', async (t) => {
	const fixture = await createTempBackendProject();
	const lockPath = lockPathFor(fixture.rootDir);
	try {
		await fs.writeFile(lockPath, JSON.stringify({ schemaVersion: 99 }), 'utf-8');
		const old = new Date(Date.now() - 60_000);
		await fs.utimes(lockPath, old, old);
		const opened = await createBackendRuntime().openSession({ projectPath: fixture.rootDir });
		t.false(opened.ok);
		if (!opened.ok) t.like(opened.error, { code: 'lock_conflict', kind: 'advisory_lock_conflict' });
		t.is(await fs.readFile(lockPath, 'utf-8'), JSON.stringify({ schemaVersion: 99 }));
	} finally {
		await fs.rm(lockPath, { force: true });
		await fixture.cleanup();
	}
});

test('active Node lock metadata remains an advisory conflict', async (t) => {
	const fixture = await createTempBackendProject();
	const lockPath = lockPathFor(fixture.rootDir);
	try {
		const first = createBackendRuntime();
		const opened = await first.openSession({ projectPath: fixture.rootDir });
		t.true(opened.ok);
		if (!opened.ok) return;
		const metadata = JSON.parse(await fs.readFile(lockPath, 'utf-8')) as Record<string, unknown>;
		t.is(metadata.schemaVersion, 3);
		t.is(metadata.pid, process.pid);
		t.is(metadata.hostname, os.hostname());
		t.is(typeof metadata.processStartTime, 'number');
		t.is(typeof metadata.token, 'string');

		const second = await createBackendRuntime().openSession({ projectPath: fixture.rootDir });
		t.false(second.ok);
		await first.closeSession({ sessionId: opened.data.sessionId });
	} finally {
		await fs.rm(lockPath, { force: true });
		await fixture.cleanup();
	}
});

test('a live foreign PID keeps its lock without spawning OS probes', async (t) => {
	const fixture = await createTempBackendProject();
	t.teardown(() => fixture.cleanup());
	const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
		stdio: 'ignore',
		windowsHide: true,
	});
	await once(child, 'spawn');
	t.teardown(() => {
		child.kill();
	});
	const base = createNodeBackendFileSystem();
	const lockPath = base.getSessionLockPath!(fixture.rootDir);
	const record = JSON.stringify({
		schemaVersion: 3,
		pid: child.pid,
		processStartTime: 0,
		hostname: os.hostname(),
		token: 'live-foreign',
	});
	await fs.writeFile(lockPath, record);
	await t.throwsAsync(base.acquireSessionLock(lockPath), { code: 'EEXIST' });
	t.is(await fs.readFile(lockPath, 'utf8'), record);
});

test('concurrent stale-lock contenders publish exactly one owner without creating coordination directories', async (t) => {
	const fixture = await createTempBackendProject();
	t.teardown(() => fixture.cleanup());
	const base = createNodeBackendFileSystem();
	const lockPath = base.getSessionLockPath!(fixture.rootDir);
	await fs.writeFile(lockPath, '');
	const old = new Date(Date.now() - 60_000);
	await fs.utimes(lockPath, old, old);
	const results = await Promise.allSettled(Array.from({ length: 8 }, () => base.acquireSessionLock(lockPath)));
	const winners = results.filter((result) => result.status === 'fulfilled');
	t.is(winners.length, 1);
	const lockRecord = JSON.parse(await fs.readFile(lockPath, 'utf8')) as { pid?: number; token?: string };
	t.is(lockRecord.pid, process.pid);
	t.is(typeof lockRecord.token, 'string');
	for (const winner of winners) await winner.value.release();
	await t.throwsAsync(fs.stat(lockPath + '.coordination'), { code: 'ENOENT' });
	const siblings = await fs.readdir(path.dirname(lockPath));
	t.false(siblings.some((name) => name.startsWith(path.basename(lockPath))));
});

test('independent Node processes racing a stale lock cannot both acquire it', async (t) => {
	t.timeout(30_000);
	const fixture = await createTempBackendProject();
	t.teardown(() => fixture.cleanup());
	const lockPath = lockPathFor(fixture.rootDir);
	await fs.writeFile(lockPath, '');
	const old = new Date(Date.now() - 60_000);
	await fs.utimes(lockPath, old, old);
	const entry = new URL('../src/node.ts', import.meta.url).href;
	const script = `
		import { createNodeBackendFileSystem } from ${JSON.stringify(entry)};
		process.once('message', async () => {
			try {
				const lock = await createNodeBackendFileSystem().acquireSessionLock(${JSON.stringify(lockPath)});
				process.send({ acquired: true });
				process.once('message', async () => { await lock.release(); process.exit(0); });
			} catch (error) { process.send({ acquired: false, code: error.code }); process.exit(0); }
		});
		process.send({ ready: true });
	`;
	const children = Array.from({ length: 3 }, () =>
		spawn(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '-e', script], {
			stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
			windowsHide: true,
		}),
	);
	t.teardown(() => {
		for (const child of children) child.kill();
	});
	await Promise.all(children.map((child) => once(child, 'message')));
	const outcomes = children.map((child) => once(child, 'message'));
	for (const child of children) child.send('acquire');
	const results = (await Promise.all(outcomes)).map(([value]) => value as { acquired: boolean; code?: string });
	t.is(results.filter((result) => result.acquired).length, 1);
	for (const result of results.filter((result) => !result.acquired)) t.is(result.code, 'EEXIST');
	const winner = children[results.findIndex((result) => result.acquired)]!;
	const exited = once(winner, 'exit');
	winner.send('release');
	await exited;
	await t.throwsAsync(fs.stat(lockPath), { code: 'ENOENT' });
	await t.throwsAsync(fs.stat(lockPath + '.coordination'), { code: 'ENOENT' });
});

test.serial(
	'Windows retries transient lock publication and preserves ownership when writing host metadata',
	async (t) => {
		if (process.platform !== 'win32') {
			t.pass('Windows-specific retry');
			return;
		}
		const fixture = await createTempBackendProject();
		t.teardown(() => fixture.cleanup());
		const base = createNodeBackendFileSystem();
		const lockPath = lockPathFor(fixture.rootDir);
		const open = fs.open;
		let failures = 0;
		fs.open = (async (...args: Parameters<typeof open>) => {
			if (String(args[0]) === lockPath && failures++ < 2)
				throw Object.assign(new Error('temporarily occupied'), { code: 'EPERM' });
			return open(...args);
		}) as typeof open;
		let lock;
		try {
			lock = await base.acquireSessionLock(lockPath);
		} finally {
			fs.open = open;
		}
		t.true(failures >= 3);
		const before = JSON.parse(await fs.readFile(lockPath, 'utf8')) as {
			token: string;
			pid: number;
			processStartTime: number;
		};
		await lock.writeMetadata('{"host":"test"}');
		const after = JSON.parse(await fs.readFile(lockPath, 'utf8')) as {
			token: string;
			pid: number;
			processStartTime: number;
			host?: { host?: string };
		};
		t.is(after.token, before.token, 'host metadata never replaces ownership token');
		t.is(after.pid, before.pid);
		t.is(after.processStartTime, before.processStartTime);
		t.is(after.host?.host, 'test');
		await lock.release();
		await t.throwsAsync(fs.stat(lockPath), { code: 'ENOENT' });
	},
);

test.serial('Windows sharing violations against a live foreign lock surface as a lock conflict', async (t) => {
	if (process.platform !== 'win32') {
		t.pass('Windows-specific sharing violation');
		return;
	}
	const fixture = await createTempBackendProject();
	t.teardown(() => fixture.cleanup());
	const base = createNodeBackendFileSystem();
	const lockPath = lockPathFor(fixture.rootDir);
	const open = fs.open;
	const occupied = (async (...args: Parameters<typeof open>) => {
		if (String(args[0]) === lockPath) throw Object.assign(new Error('sharing violation'), { code: 'EPERM' });
		return open(...args);
	}) as typeof open;
	fs.open = occupied;
	try {
		// Without an owner, the host error is a real failure and must not be disguised as contention.
		await t.throwsAsync(base.acquireSessionLock(lockPath), { code: 'EPERM' });
	} finally {
		fs.open = open;
	}
	const held = await base.acquireSessionLock(lockPath);
	fs.open = occupied;
	try {
		await t.throwsAsync(base.acquireSessionLock(lockPath), { code: 'EEXIST' });
	} finally {
		fs.open = open;
	}
	await held.release();
	await t.throwsAsync(fs.stat(lockPath), { code: 'ENOENT' });
});
