import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'ava';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createNodeBackendFileSystem, createNodeBackendRuntime } from '../src/node.js';
import { resolveDefaultNodeSessionLockDir } from '../src/node-session-lock.js';
import { createBackendRuntime, createTempBackendProject } from './helpers.js';

function lockPathFor(projectRoot: string): string {
	return createNodeBackendFileSystem().getSessionLockPath!(projectRoot);
}

async function writeLockFile(lockPath: string, content: string): Promise<void> {
	await fs.mkdir(path.dirname(lockPath), { recursive: true });
	await fs.writeFile(lockPath, content, 'utf-8');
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
		await writeLockFile(lockPath, '{not valid lock metadata');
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
		await writeLockFile(lockPath, JSON.stringify(metadata));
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
		await writeLockFile(
			lockPath,
			JSON.stringify({
				schemaVersion: 2,
				processIdentity: 'previous-process',
				pid: 2_147_483_647,
				processStartTime: 1,
				hostname: os.hostname(),
				token: 'dead-owner',
			}),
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
		await writeLockFile(lockPath, '');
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
		await writeLockFile(lockPath, JSON.stringify({ schemaVersion: 99 }));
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
	await writeLockFile(lockPath, record);
	t.teardown(() => fs.rm(lockPath, { force: true }));
	await t.throwsAsync(base.acquireSessionLock(lockPath), { code: 'EEXIST' });
	t.is(await fs.readFile(lockPath, 'utf8'), record);
});

test('concurrent stale-lock contenders publish exactly one owner without creating coordination directories', async (t) => {
	const fixture = await createTempBackendProject();
	t.teardown(() => fixture.cleanup());
	const base = createNodeBackendFileSystem();
	const lockPath = base.getSessionLockPath!(fixture.rootDir);
	await writeLockFile(lockPath, '');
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
	await writeLockFile(lockPath, '');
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

test('default user-local lock strategy leaves project parent directory clean and supports read-only parent directories', async (t) => {
	const container = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-lock-parent-')));
	const projectDir = path.join(container, 'MyGameUI');
	await fs.mkdir(projectDir, { recursive: true });
	const fixture = await createTempBackendProject();
	t.teardown(async () => {
		if (process.platform !== 'win32') await fs.chmod(container, 0o755).catch(() => undefined);
		await fs.rm(lockPathFor(projectDir), { force: true });
		await fs.rm(container, { recursive: true, force: true });
		await fixture.cleanup();
	});
	await fs.cp(fixture.rootDir, projectDir, { recursive: true });
	const beforeEntries = (await fs.readdir(container)).sort();

	if (process.platform !== 'win32') {
		await fs.chmod(container, 0o555);
	}

	const runtime = createNodeBackendRuntime();
	const opened = await runtime.openSession({ projectPath: projectDir });
	t.true(opened.ok);
	if (!opened.ok) return;

	const duringEntries = (await fs.readdir(container)).sort();
	t.deepEqual(duringEntries, beforeEntries);

	const lockPath = lockPathFor(projectDir);
	t.not(path.dirname(lockPath), container);
	t.regex(path.basename(lockPath), /^[0-9a-f]{24}\.lock$/);
	t.true((await fs.stat(lockPath)).isFile());

	t.true((await runtime.closeSession({ sessionId: opened.data.sessionId })).ok);
	await t.throwsAsync(fs.stat(lockPath), { code: 'ENOENT' });
	t.deepEqual((await fs.readdir(container)).sort(), beforeEntries);
});

test('default user-local locks enforce cross-process mutual exclusion across path variants', async (t) => {
	t.timeout(30_000);
	const fixture = await createTempBackendProject();
	t.teardown(() => fixture.cleanup());
	const entry = new URL('../src/node.ts', import.meta.url).href;
	const holderPath =
		process.platform === 'win32'
			? fixture.rootDir.replace(/([a-z]):/i, (match) =>
					match === match.toUpperCase() ? match.toLowerCase() : match.toUpperCase(),
				)
			: fixture.rootDir;
	const script = `
		import { createNodeBackendRuntime } from ${JSON.stringify(entry)};
		const runtime = createNodeBackendRuntime();
		const opened = await runtime.openSession({ projectPath: ${JSON.stringify(holderPath)} });
		process.send(opened);
		if (opened.ok) {
			process.once('message', async () => {
				await runtime.closeSession({ sessionId: opened.data.sessionId });
				process.exit(0);
			});
		} else {
			process.exit(1);
		}
	`;
	const child = spawn(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '-e', script], {
		stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
		windowsHide: true,
	});
	t.teardown(() => {
		child.kill();
	});
	const [openedByChild] = (await once(child, 'message')) as [{ ok: boolean }];
	t.true(openedByChild.ok);

	const peerRuntime = createNodeBackendRuntime();
	const peerPath = process.platform === 'win32' ? fixture.rootDir.toLowerCase() : fixture.rootDir;
	const conflict = await peerRuntime.openSession({ projectPath: peerPath });
	t.false(conflict.ok);
	if (!conflict.ok) {
		t.like(conflict.error, { code: 'lock_conflict', kind: 'advisory_lock_conflict' });
	}

	const exited = once(child, 'exit');
	child.send('close');
	await exited;

	const reopened = await peerRuntime.openSession({ projectPath: peerPath });
	t.true(reopened.ok);
	if (reopened.ok) await peerRuntime.closeSession({ sessionId: reopened.data.sessionId });
});

test.serial(
	'lockStrategy, lockDir, and OPENFAIRYGUI_LOCK_DIR control lock placement with strict precedence',
	async (t) => {
		const fixture = await createTempBackendProject();
		const customLockDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-custom-locks-'));
		const nestedLockDir = path.join(customLockDir, 'nested', 'dir');
		const envLockDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-env-locks-'));
		const previousEnv = process.env.OPENFAIRYGUI_LOCK_DIR;
		t.teardown(async () => {
			if (previousEnv === undefined) delete process.env.OPENFAIRYGUI_LOCK_DIR;
			else process.env.OPENFAIRYGUI_LOCK_DIR = previousEnv;
			await fs.rm(customLockDir, { recursive: true, force: true });
			await fs.rm(envLockDir, { recursive: true, force: true });
			await fixture.cleanup();
		});

		process.env.OPENFAIRYGUI_LOCK_DIR = envLockDir;

		// 1. OPENFAIRYGUI_LOCK_DIR overrides the default user-local directory.
		const envRuntime = createNodeBackendRuntime();
		const envLockPath = createNodeBackendFileSystem().getSessionLockPath!(fixture.rootDir);
		t.is(path.dirname(envLockPath), path.resolve(envLockDir));
		const envOpened = await envRuntime.openSession({ projectPath: fixture.rootDir });
		t.true(envOpened.ok);
		if (!envOpened.ok) return;
		t.true((await fs.stat(envLockPath)).isFile());
		t.true((await envRuntime.closeSession({ sessionId: envOpened.data.sessionId })).ok);

		// 2. Explicit beside-project opt-in places the lock beside the project even when OPENFAIRYGUI_LOCK_DIR is set.
		const besideFs = createNodeBackendFileSystem({ lockStrategy: 'beside-project' });
		const besideLockPath = besideFs.getSessionLockPath!(fixture.rootDir);
		t.is(
			besideLockPath,
			path.join(path.dirname(fixture.rootDir), `.${path.basename(fixture.rootDir)}.openfairygui.backend.lock`),
		);
		const besideRuntime = createNodeBackendRuntime({ lockStrategy: 'beside-project' });
		const besideOpened = await besideRuntime.openSession({ projectPath: fixture.rootDir });
		t.true(besideOpened.ok);
		if (!besideOpened.ok) return;
		t.true((await fs.stat(besideLockPath)).isFile());
		t.true((await besideRuntime.closeSession({ sessionId: besideOpened.data.sessionId })).ok);
		await t.throwsAsync(fs.stat(besideLockPath), { code: 'ENOENT' });

		// 3. Explicit lockDir takes highest precedence and creates missing directories automatically.
		const customRuntime = createNodeBackendRuntime({ lockStrategy: 'beside-project', lockDir: nestedLockDir });
		const customLockPath = createNodeBackendFileSystem({ lockDir: nestedLockDir }).getSessionLockPath!(
			fixture.rootDir,
		);
		t.is(path.dirname(customLockPath), path.resolve(nestedLockDir));
		const customOpened = await customRuntime.openSession({ projectPath: fixture.rootDir });
		t.true(customOpened.ok);
		if (!customOpened.ok) return;
		t.true((await fs.stat(customLockPath)).isFile());
		t.true((await customRuntime.closeSession({ sessionId: customOpened.data.sessionId })).ok);
		await t.throwsAsync(fs.stat(customLockPath), { code: 'ENOENT' });

		// 4. Invalid lock configuration fails eagerly.
		t.throws(() => createNodeBackendFileSystem({ lockStrategy: 'invalid' as never }), { instanceOf: RangeError });
		t.throws(() => createNodeBackendFileSystem({ lockDir: '   ' }), { instanceOf: RangeError });
		t.throws(() => createNodeBackendRuntime({ lockStrategy: 'invalid' as never }), { instanceOf: RangeError });
	},
);

test('resolveDefaultNodeSessionLockDir resolves OS-appropriate per-user lock directories', (t) => {
	t.is(
		resolveDefaultNodeSessionLockDir({
			platform: 'win32',
			env: { LOCALAPPDATA: 'C:\\Users\\alice\\AppData\\Local' },
			homedir: 'C:\\Users\\alice',
			tmpdir: 'C:\\Temp',
		}),
		'C:\\Users\\alice\\AppData\\Local\\openfairygui\\locks',
	);
	t.is(
		resolveDefaultNodeSessionLockDir({
			platform: 'win32',
			env: {},
			homedir: 'C:\\Users\\alice',
			tmpdir: 'C:\\Temp',
		}),
		'C:\\Users\\alice\\AppData\\Local\\openfairygui\\locks',
	);
	t.is(
		resolveDefaultNodeSessionLockDir({
			platform: 'win32',
			env: {},
			homedir: '',
			tmpdir: 'C:\\Temp',
		}),
		'C:\\Temp\\openfairygui-locks',
	);
	t.is(
		resolveDefaultNodeSessionLockDir({
			platform: 'darwin',
			env: {},
			homedir: '/Users/alice',
			tmpdir: '/tmp',
			uid: 501,
		}),
		'/Users/alice/Library/Caches/openfairygui/locks',
	);
	t.is(
		resolveDefaultNodeSessionLockDir({
			platform: 'darwin',
			env: {},
			homedir: '',
			tmpdir: '/tmp',
			uid: 501,
		}),
		'/tmp/openfairygui-locks-501',
	);
	t.is(
		resolveDefaultNodeSessionLockDir({
			platform: 'linux',
			env: { XDG_STATE_HOME: '/home/alice/.state' },
			homedir: '/home/alice',
			tmpdir: '/tmp',
			uid: 1000,
		}),
		'/home/alice/.state/openfairygui/locks',
	);
	t.is(
		resolveDefaultNodeSessionLockDir({
			platform: 'linux',
			env: {},
			homedir: '/home/alice',
			tmpdir: '/tmp',
			uid: 1000,
		}),
		'/home/alice/.local/state/openfairygui/locks',
	);
	t.is(
		resolveDefaultNodeSessionLockDir({
			platform: 'linux',
			env: { XDG_RUNTIME_DIR: '/run/user/1000' },
			homedir: '',
			tmpdir: '/tmp',
			uid: 1000,
		}),
		'/run/user/1000/openfairygui/locks',
	);
	t.is(
		resolveDefaultNodeSessionLockDir({
			platform: 'linux',
			env: {},
			homedir: '',
			tmpdir: '/tmp',
			uid: null,
		}),
		'/tmp/openfairygui-locks',
	);
});
