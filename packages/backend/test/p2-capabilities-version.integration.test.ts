import test from 'ava';
import { BACKEND_CAPABILITY_SCHEMA_VERSION, BACKEND_CONTRACT_VERSION } from '../src/index.js';
import { createBackendRuntime, createTempBackendProject } from './helpers.js';

interface MutableCapabilitiesProbe {
	methods: string[];
	runtime: {
		sessionRuntime: boolean;
		advisoryLocking: boolean;
	};
}

test('capabilities and version fields drop retired events/cache services in contract 4.0.0', (t) => {
	const runtime = createBackendRuntime();
	const result = runtime.getCapabilities();
	t.true(result.ok);
	if (!result.ok) return;

	t.is(BACKEND_CONTRACT_VERSION, '4.0.0');
	t.is(BACKEND_CAPABILITY_SCHEMA_VERSION, 18);
	for (const method of ['getJob', 'listJobs', 'cancelJob', 'getEvents', 'getCacheSnapshot', 'refreshCache']) {
		t.false(method in runtime);
		t.false(result.data.methods.includes(method as never));
	}
	t.false('jobs' in result.data.runtime);
	t.false('events' in result.data.runtime);
	t.false('cache' in result.data.runtime);
});

test('capability snapshots are isolated from external mutation', (t) => {
	const runtime = createBackendRuntime();
	const result = runtime.getCapabilities();
	t.true(result.ok);
	if (!result.ok) return;

	const mutable = result.data as unknown as MutableCapabilitiesProbe;
	mutable.methods.length = 0;
	mutable.runtime.advisoryLocking = false;

	const again = runtime.getCapabilities();
	t.true(again.ok);
	if (!again.ok) return;
	t.true(again.data.methods.includes('saveSession'));
	t.true(again.data.runtime.advisoryLocking);
});

test('session snapshots exclude full capabilities payload to avoid per-call cloning', async (t) => {
	const fixture = await createTempBackendProject();
	const runtime = createBackendRuntime();
	try {
		const opened = await runtime.openSession({ projectPath: fixture.rootDir });
		t.true(opened.ok);
		if (!opened.ok) return;

		t.false('capabilities' in opened.data);
		const session = runtime.getSession({ sessionId: opened.data.sessionId });
		t.true(session.ok);
		if (!session.ok) return;
		t.false('capabilities' in session.data);
	} finally {
		await fixture.cleanup();
	}
});
