import { bumpReleaseVersion } from './bump-release.mjs';
import { releaseNotes } from './prepare-release.mjs';
import { ciCommands } from './check-ci.mjs';
import assert from 'node:assert/strict';
import { execFileSync, execSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { changedFiles, impactTable, runSelectedTests, selectTests, documentationReview } from './test-changed.mjs';
import {
	checkCommands,
	checkGuidance,
	checkLinkAnchor,
	checkProductFacts,
	checkSourceReferences,
	changelogStructure,
	headingLevels,
	headingSlugs,
	markdownCode,
	markdownLinks,
	resolveLink,
} from './check-guidance.mjs';

test('documentation review reports untouched related docs and rejects empty waivers or handwritten facts', () => {
	assert.deepEqual(documentationReview({ docs: ['a.md', 'b.md'], changedFiles: ['a.md'] }), {
		untouched: ['b.md'],
		waiver: null,
	});
	assert.equal(
		documentationReview({ docs: [], changedFiles: [] }, 'no public behavior change').waiver,
		'no public behavior change',
	);
	assert.throws(() => documentationReview({ docs: [], changedFiles: [] }, ' '), /reason/);
	assert.throws(() => checkProductFacts('All 102 unique codes have guides.'), /Handwritten/);
	assert.throws(() => checkProductFacts('Stable `0.6.1`'), /Handwritten/);
	assert.doesNotThrow(() =>
		checkProductFacts('<!-- product-facts:start -->\nPackage: `0.6.1`\n<!-- product-facts:end -->'),
	);
});
import { doctor, inspectBuilds, inspectEnvironment, inspectReferences } from './repo-doctor.mjs';
import { grepReferences } from './refs-grep.mjs';
import { describeGitError, git, matches, pnpmInvocation, readJson, ROOT, testFiles } from './repo-utils.mjs';
import { artifactName, consumerEnvironment, PACKAGES } from './pack-smoke.mjs';
import { contained, exportFiles, snapshot } from './consumer/helpers.mjs';

function temporaryRepository(t) {
	const root = mkdtempSync(path.join(tmpdir(), 'ofgui-repo-test-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	git(root, ['init', '--quiet']);
	git(root, ['config', 'core.autocrlf', 'false']);
	return root;
}

test('workspace sharp is development-only and published image hosts bound the optional dependency', () => {
	const root = readJson(path.join(ROOT, 'package.json'));
	assert(root.devDependencies.sharp);
	assert.equal(root.dependencies?.sharp, undefined);
	for (const name of ['functions', 'cli']) {
		const manifest = readJson(path.join(ROOT, 'packages', name, 'package.json'));
		assert.equal(manifest.optionalDependencies.sharp, '^0.35.5');
		assert.equal(manifest.dependencies?.sharp, undefined);
	}
});

function write(root, file, contents) {
	mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
	writeFileSync(path.join(root, file), contents);
}

function commit(root) {
	git(root, ['add', '--all']);
	git(root, [
		'-c',
		'user.name=Repository Test',
		'-c',
		'user.email=repo-test@example.invalid',
		'commit',
		'--quiet',
		'--no-gpg-sign',
		'-m',
		'test fixture',
	]);
	return git(root, ['rev-parse', 'HEAD']).trim();
}

const map = readJson(path.join(ROOT, 'agent/impact-map.json'));
const available = testFiles(ROOT);

test('impact patterns cover both flat and nested tests without interpreting regex characters', () => {
	assert(matches('packages/core/test/a.test.ts', 'packages/core/test/**/*.test.ts'));
	assert(matches('packages/core/test/nested/a.test.ts', 'packages/core/test/**/*.test.ts'));
	assert(!matches('packages/core/test/nested/a.test.ts', 'packages/core/test/*.test.ts'));
	assert(!matches('scripts/badXmjs', 'scripts/bad.mjs'));
});

test('impact selection includes downstream consumers and conservatively falls back', () => {
	const backend = selectTests(map, ['packages/backend/src/runtime.ts'], available);
	assert(backend.tests.some((file) => file.startsWith('packages/mcp/')));
	assert(backend.tests.some((file) => file.startsWith('packages/cli/')));
	assert(!backend.tests.some((file) => file.startsWith('packages/functions/')));
	for (const files of [[], ['pnpm-lock.yaml'], ['package.json'], ['new-unknown/file.ts']]) {
		const plan = selectTests(map, files, available);
		assert.equal(plan.scope, 'full');
		assert.deepEqual(plan.tests, available);
	}
	assert.deepEqual(selectTests(map, [], available, 'base unavailable').tests, available);
	const documentation = [
		'docs/guide/getting-started.md',
		'docs/en/guide/development.md',
		'README.md',
		'README_EN.md',
		'AGENTS.md',
		'CHANGELOG.md',
		'CHANGELOG_CN.md',
		'ROADMAP.md',
		'ROADMAP_EN.md',
	];
	assert.equal(selectTests(map, documentation, available).scope, 'repository-only');
	for (const file of [
		'docs/.vitepress/config.ts',
		'docs/.vitepress/theme/index.ts',
		'examples/node-inspect-validate/index.mjs',
		'scripts/test-changed.mjs',
		'agent/impact-map.json',
		'.github/workflows/ci.yml',
		'.node-version',
		'pnpm-lock.yaml',
	]) {
		assert.deepEqual(selectTests(map, [...documentation, file], available).tests, available);
	}
	assert.notEqual(
		selectTests(map, [...documentation, 'packages/mcp/src/index.ts'], available).scope,
		'repository-only',
	);
});

test('empty, unknown and incomplete full-test groups are errors', () => {
	assert.throws(
		() => selectTests({ ...map, tests: { ...map.tests, typo: 'missing/*.test.ts' } }, [], available),
		/Empty test group/,
	);
	assert.throws(
		() => selectTests({ tests: {}, rules: [{ paths: ['**'], tests: ['typo'], docs: [] }] }, ['x'], available),
		/Unknown test group/,
	);
	assert.throws(
		() => selectTests(map, [], [...available, 'packages/new/test/a.test.ts']),
		/does not cover every test/,
	);
	assert(impactTable(map).includes('core, functions, backend, cli, mcp'));
});

test('Git selection includes committed, staged, unstaged, untracked, renamed and deleted paths', (t) => {
	const root = temporaryRepository(t);
	for (const file of ['staged.txt', 'working.txt', 'old name.txt', 'deleted.txt']) write(root, file, 'baseline');
	const base = commit(root);
	write(root, 'committed.txt', 'committed');
	commit(root);
	write(root, 'staged.txt', 'staged');
	git(root, ['add', '--', 'staged.txt']);
	write(root, 'working.txt', 'working');
	write(root, 'untracked 中文.txt', 'new');
	renameSync(path.join(root, 'old name.txt'), path.join(root, 'new name.txt'));
	rmSync(path.join(root, 'deleted.txt'));
	assert.deepEqual(
		changedFiles(root, base),
		[
			'committed.txt',
			'deleted.txt',
			'new name.txt',
			'old name.txt',
			'staged.txt',
			'untracked 中文.txt',
			'working.txt',
		].sort(),
	);
	assert.throws(() => changedFiles(root, 'nonexistent-ref'));
});

test('git failures keep the Git reason and explain how to trust a refused checkout', () => {
	const refused = Object.assign(new Error('Command failed: git ls-files'), {
		stderr: "fatal: detected dubious ownership in repository at 'D:/repo'\nTo add an exception for this directory, call:\n",
	});
	assert.match(
		describeGitError(refused),
		/^fatal: detected dubious ownership in repository at 'D:\/repo' Mark the checkout as safe with: git config --global --add safe\.directory/,
	);
	assert.equal(
		describeGitError(Object.assign(new Error('x'), { stderr: "fatal: bad revision 'nope'\n" })),
		"fatal: bad revision 'nope'",
	);
	assert.equal(describeGitError(new Error('spawn git ENOENT')), 'spawn git ENOENT');
});

test('invalid comparison base produces a non-empty full plan via the real CLI', () => {
	const result = JSON.parse(
		execFileSync(process.execPath, ['scripts/test-changed.mjs', '--base', 'refs/heads/does-not-exist', '--list'], {
			cwd: ROOT,
			encoding: 'utf8',
		}),
	);
	assert.equal(result.scope, 'full');
	assert.deepEqual(result.tests, available);
});

test('check:fast forwards its base, keeps previews read-only and stops when quality checks fail', (t) => {
	const root = temporaryRepository(t);
	for (const file of ['test-changed.mjs', 'repo-utils.mjs', 'repo-doctor.mjs']) {
		write(root, `scripts/${file}`, readFileSync(path.join(ROOT, 'scripts', file)));
	}
	write(root, 'agent/impact-map.json', JSON.stringify(map));
	for (const group of Object.keys(map.tests)) write(root, `packages/${group}/test/example.test.ts`, '');
	write(root, '.gitignore', 'calls.jsonl\nfail-lint\n');
	write(
		root,
		'record.cjs',
		`const fs = require('node:fs');
fs.appendFileSync('calls.jsonl', process.argv[2] + '\\n');
if (process.argv[2] === 'lint' && fs.existsSync('fail-lint')) process.exit(1);
`,
	);
	write(
		root,
		'scripts/repository.test.mjs',
		"import { appendFileSync } from 'node:fs'; appendFileSync('calls.jsonl', 'repository\\n');",
	);
	write(
		root,
		'scripts/check-guidance.mjs',
		"import { appendFileSync } from 'node:fs'; appendFileSync('calls.jsonl', 'guidance\\n');",
	);
	const manifest = readJson(path.join(ROOT, 'package.json'));
	write(
		root,
		'package.json',
		JSON.stringify({
			packageManager: manifest.packageManager,
			scripts: {
				'check:fast': manifest.scripts['check:fast'],
				'lint:ci': 'node record.cjs lint',
				typecheck: 'node record.cjs types',
				'contracts:check': 'node record.cjs contracts',
			},
		}),
	);
	const base = commit(root);
	write(root, 'docs/change.md', 'documentation only');
	const env = { ...process.env };
	delete env.GITHUB_BASE_REF;
	delete env.NODE_TEST_CONTEXT;
	// Use the shell to resolve pnpm's platform launcher, including pnpm.cmd on Windows.
	const run = (args) =>
		execSync(`pnpm --silent check:fast ${args}`, { cwd: root, env, encoding: 'utf8', stdio: 'pipe' });
	const calls = () => readFileSync(path.join(root, 'calls.jsonl'), 'utf8').trim().split('\n');
	assert.throws(
		() => run('--list'),
		(error) => error.status === 1 && /requires --base/.test(error.stderr),
	);
	env.GITHUB_BASE_REF = 'unavailable-target';
	const preview = JSON.parse(run(`--base ${base} --list`));
	assert.equal(preview.scope, 'repository-only');
	assert.deepEqual(preview.changedFiles, ['docs/change.md']);
	assert.deepEqual(preview.tests, []);
	const fallback = JSON.parse(run('--list'));
	assert.equal(fallback.scope, 'full');
	assert.equal(fallback.tests.length, Object.keys(map.tests).length);
	assert.equal(JSON.parse(run('--base unavailable-target --list')).scope, 'full');
	assert(!existsSync(path.join(root, 'calls.jsonl')), 'Preview must not execute any checks');
	run(`--base ${base}`);
	assert.deepEqual(calls(), ['lint', 'types', 'contracts', 'repository', 'guidance']);
	write(root, 'fail-lint', '');
	assert.throws(() => run(`--base ${base}`));
	assert.deepEqual(calls(), ['lint', 'types', 'contracts', 'repository', 'guidance', 'lint']);
});

test('documentation-only Git changes cannot hide deleted or renamed product code', (t) => {
	const root = temporaryRepository(t);
	write(root, 'docs/old.md', 'old documentation');
	write(root, 'packages/mcp/src/example.ts', 'export {};');
	const base = commit(root);
	rmSync(path.join(root, 'docs/old.md'));
	write(root, 'docs/new.md', 'new documentation');
	commit(root);
	assert.equal(selectTests(map, changedFiles(root, base), available).scope, 'repository-only');
	renameSync(path.join(root, 'packages/mcp/src/example.ts'), path.join(root, 'docs/example.md'));
	commit(root);
	const files = changedFiles(root, base);
	assert(files.includes('packages/mcp/src/example.ts'));
	assert(files.includes('docs/example.md'));
	assert.notEqual(selectTests(map, files, available).scope, 'repository-only');
});

test('AVA selection preserves pnpm shims instead of executing the raw JS entrypoint', () => {
	const args = ['exec', 'ava', 'packages/backend/test/browser-entry.contract.test.ts'];
	assert.deepEqual(pnpmInvocation('/tools/pnpm.cjs', args), [process.execPath, ['/tools/pnpm.cjs', ...args]]);
	assert.deepEqual(pnpmInvocation('/tools/pnpm', args), ['/tools/pnpm', args]);
	assert.throws(() => pnpmInvocation(undefined, args), /pnpm test:changed/);
});

test('selected tests build dependencies first, stop on build failure and skip builds for documentation-only plans', (t) => {
	const root = temporaryRepository(t);
	write(
		root,
		'fake pnpm.cjs',
		`const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync('calls.jsonl', JSON.stringify(args) + '\\n');
if (args[0] === 'build' && fs.existsSync('fail-build')) process.exit(1);
`,
	);
	const cli = path.join(root, 'fake pnpm.cjs');
	const files = ['packages/backend/test/browser-entry.contract.test.ts'];
	const calls = () =>
		readFileSync(path.join(root, 'calls.jsonl'), 'utf8')
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line));
	runSelectedTests(root, cli, files);
	assert.deepEqual(calls(), [['build'], ['exec', 'ava', ...files]]);
	write(root, 'fail-build', '');
	assert.throws(() => runSelectedTests(root, cli, files), /Check failed \(1\)/);
	assert.deepEqual(calls(), [['build'], ['exec', 'ava', ...files], ['build']]);
	runSelectedTests(root, undefined, []);
	assert.equal(calls().length, 3);
});

test('local links cover Markdown and HTML, ignore code examples and reject broken/escaping paths', (t) => {
	const root = temporaryRepository(t);
	write(root, 'docs/guide/start.md', '# Start');
	write(root, 'docs/public/logo.svg', '<svg/>');
	const markdown =
		'[start](/guide/start)\n[x][id]\n[id]: /guide/start\n<img src="../public/logo.svg">\n```md\n[example](missing.md)\n```';
	assert.deepEqual(markdownLinks(markdown), ['/guide/start', '/guide/start', '../public/logo.svg']);
	assert.equal(resolveLink(root, 'docs/guide/development.md', '/guide/start#heading'), 'docs/guide/start.md');
	assert.equal(resolveLink(root, 'docs/guide/development.md', 'https://example.com'), null);
	assert.equal(resolveLink(root, 'docs/guide/development.md', '/api/'), null);
	assert.throws(() => resolveLink(root, 'README.md', 'missing.md'), /Broken link/);
	assert.throws(() => resolveLink(root, 'README.md', '../outside.md'), /escapes repository/);
	assert.deepEqual(markdownLinks('<<< ../../examples/demo.mjs#example'), ['../../examples/demo.mjs']);
	assert.throws(
		() => resolveLink(root, 'docs/guide/examples.md', markdownLinks('<<< ../../examples/missing.mjs')[0]),
		/Broken link/,
	);
});

test('guidance guards validate heading anchors, bilingual heading sequences and inline source references', (t) => {
	const root = temporaryRepository(t);
	write(
		root,
		'docs/guide/target.md',
		'# Guide\n\n## 带 revision 的修改、保存与回读\n\n## API\n\n## API\n\n## Custom {#custom-id}\n',
	);
	write(root, 'docs/guide/source.md', '# Source\n\n## Intro\n');
	const slugs = headingSlugs(readFileSync(path.join(root, 'docs/guide/target.md'), 'utf8'));
	assert(slugs.has('带-revision-的修改、保存与回读'));
	assert(slugs.has('api'));
	assert(slugs.has('api-1'));
	assert(slugs.has('custom-id'));
	checkLinkAnchor(root, 'docs/guide/source.md', './target.md#带-revision-的修改、保存与回读', 'docs/guide/target.md');
	checkLinkAnchor(root, 'docs/guide/source.md', '#intro', null);
	checkLinkAnchor(root, 'docs/guide/source.md', 'https://example.com#ignored', null);
	assert.throws(
		() => checkLinkAnchor(root, 'docs/guide/source.md', './target.md#missing-section', 'docs/guide/target.md'),
		/Broken anchor/,
	);
	assert.throws(() => checkLinkAnchor(root, 'docs/guide/source.md', '#no-such-heading', null), /Broken anchor/);
	assert.deepEqual(headingLevels('# A\n## B\n```md\n### Ignored\n```\n### C\n'), [1, 2, 3]);
	const repoFiles = ['packages/core/src/uam/transaction-uam-apply.ts', 'packages/cli/bin/cli.cjs'];
	checkSourceReferences(
		'Trace `transaction-uam-apply.ts`, `uam/transaction-uam-apply.ts` and `dist/cli.mjs`.\n```ts\n// `missing-in-fence.ts`\n```',
		repoFiles,
	);
	assert.throws(
		() => checkSourceReferences('Legacy path `transaction-document-apply.ts`.', repoFiles),
		/Stale source file reference/,
	);
	assert.throws(
		() => checkSourceReferences('Wrong subdir `wrong/transaction-uam-apply.ts`.', repoFiles),
		/Stale source file reference/,
	);
});

test('consumer checks reject ambient loaders, source exports, missing declarations and paths outside their package', (t) => {
	assert.deepEqual(PACKAGES, ['core', 'functions', 'backend', 'cli', 'mcp', 'preview-kit']);
	assert.equal(
		artifactName({ name: '@openfairygui/core', version: '1.0.0-next.1' }),
		'openfairygui-core-1.0.0-next.1.tgz',
	);
	assert.deepEqual(
		consumerEnvironment({
			PATH: 'tools',
			NODE_PATH: 'workspace',
			Node_Options: '--import=tsx',
			TSX_TSCONFIG_PATH: 'tsconfig.json',
			OPENFAIRYGUI_ALLOWED_PROJECT_ROOTS: 'other-project',
		}),
		{ PATH: 'tools' },
	);
	const root = temporaryRepository(t);
	write(root, 'dist/index.js', 'export {};');
	write(root, 'dist/index.d.ts', 'export {};');
	const manifest = {
		name: '@test/core',
		exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
	};
	exportFiles(root, manifest);
	assert.throws(() => exportFiles(root, { ...manifest, exports: { '.': './src/index.ts' } }), /Non-dist/);
	rmSync(path.join(root, 'dist/index.d.ts'));
	assert.throws(() => exportFiles(root, manifest), /ENOENT/);
	const outside = temporaryRepository(t);
	write(outside, 'index.js', 'export {};');
	assert.throws(() => contained(root, path.join(outside, 'index.js')), /outside consumer/);
	assert.deepEqual(snapshot(path.join(root, 'dist')), { 'index.js': Buffer.from('export {};').toString('base64') });
});

test('only documented code commands are checked, not prose mentioning pnpm', () => {
	const scripts = { check: 'node check.mjs' };
	checkCommands(
		markdownCode('Prepare pnpm using local tools. Run `pnpm check`.\n```bash\npnpm install --frozen-lockfile\n```'),
		scripts,
	);
	assert.throws(() => checkCommands(markdownCode('`pnpm run missing`'), scripts), /Unknown pnpm command/);
	assert.throws(() => checkCommands(markdownCode('```bash\npnpm missing\n```'), scripts), /Unknown pnpm command/);
});

test('bilingual changelog checks versions, release URLs, categories and item counts', () => {
	const en =
		'## Unreleased\nOther:\n- pending\n### v1.2.3 ([Release](https://github.com/a/b/releases/tag/v1.2.3))\nFixes:\n- fixed';
	const cn =
		'## 未发布\n其他：\n- 待发布\n### v1.2.3（[发布页](https://github.com/a/b/releases/tag/v1.2.3)）\n修复：\n- 修复';
	assert.deepEqual(changelogStructure(en), changelogStructure(cn));
	assert.notDeepEqual(changelogStructure(en), changelogStructure(`${cn}\n- 额外项目`));
	assert.throws(() => changelogStructure(cn.replace('tag/v1.2.3', 'tag/v1.2.2')), /release link/);
	assert.throws(
		() => changelogStructure(`${en}\n### v1.2.3 ([Release](https://github.com/a/b/releases/tag/v1.2.3))`),
		/Duplicate/,
	);
	const releaseOnly = en.slice(en.indexOf('### v1.2.3'));
	assert.throws(
		() => changelogStructure(`${releaseOnly}\n${releaseOnly.replaceAll('v1.2.3', 'v1.2.2')}`),
		/must start with Unreleased/,
	);
});

function referenceFixture(t, initialized = true) {
	const root = temporaryRepository(t);
	const fixturePath = 'fixtures/sample';
	const child = path.join(root, fixturePath);
	const manifest = { submodules: [{ path: fixturePath, probe: 'project.fairy', authority: 'fixture' }] };
	write(root, 'references.json', JSON.stringify(manifest));
	write(
		root,
		'.gitmodules',
		`[submodule "named-reference"]\n\tpath = ${fixturePath}\n\turl = https://example.invalid/fixture.git\n`,
	);
	let sha = '1'.repeat(40);
	if (initialized) {
		mkdirSync(child, { recursive: true });
		git(child, ['init', '--quiet']);
		git(child, ['config', 'core.autocrlf', 'false']);
		write(child, 'project.fairy', 'fixture');
		sha = commit(child);
	}
	git(root, ['update-index', '--add', '--cacheinfo', `160000,${sha},${fixturePath}`]);
	return { root, child, fixturePath };
}

test('references need only registered submodules with Git-owned URLs and commits', (t) => {
	const { root } = referenceFixture(t);
	const before = snapshot(root);
	const report = inspectReferences(root);
	assert.equal(report.ok, true);
	assert.deepEqual(Object.keys(report).sort(), ['ok', 'submodules']);
	assert.equal(report.submodules[0].url, 'https://example.invalid/fixture.git');
	assert.equal(report.submodules[0].expectedCommit, report.submodules[0].actualCommit);
	assert.deepEqual(snapshot(root), before, 'Reference diagnosis must not modify files');
});

test('reference CLI rejects the removed local-reference option', () => {
	assert.throws(
		() =>
			execFileSync(process.execPath, ['scripts/repo-doctor.mjs', 'refs', '--require', 'sample', '--json'], {
				cwd: ROOT,
				stdio: 'pipe',
			}),
		(error) => {
			const report = JSON.parse(error.stdout);
			return error.status === 1 && report.ok === false && /Unknown option '--require'/.test(report.error);
		},
	);
});

test('missing, dirty, mismatched and incomplete required fixtures cannot pass', (t) => {
	const missing = referenceFixture(t, false);
	assert.equal(inspectReferences(missing.root).submodules[0].status, 'missing');
	assert.equal(inspectReferences(missing.root).ok, false);
	const { root, child, fixturePath } = referenceFixture(t);
	write(child, 'project.fairy', 'changed');
	assert.equal(inspectReferences(root).submodules[0].status, 'dirty');
	const changed = commit(child);
	assert.equal(inspectReferences(root).submodules[0].status, 'mismatch');
	rmSync(path.join(child, 'project.fairy'));
	const incomplete = commit(child);
	assert.notEqual(changed, incomplete);
	git(root, ['update-index', '--cacheinfo', `160000,${incomplete},${fixturePath}`]);
	assert.equal(inspectReferences(root).submodules[0].status, 'incomplete');
	assert.equal(inspectReferences(root).ok, false);
});

test('reference search is literal, tracked-only, read-only and refuses unverified fixture state', (t) => {
	const { root, child, fixturePath } = referenceFixture(t);
	write(child, 'notes 中文.txt', '--needle.* 中文\n--needle OTHER 中文\n');
	write(child, '.gitignore', 'cache.txt\n');
	const sha = commit(child);
	git(root, ['update-index', '--cacheinfo', `160000,${sha},${fixturePath}`]);
	write(child, 'cache.txt', '--needle.* 中文');
	write(root, 'unregistered/unknown.txt', '--needle.* 中文');
	git(child, ['config', 'grep.column', 'true']);
	git(child, ['config', 'grep.heading', 'true']);
	git(child, ['config', 'grep.break', 'true']);
	const before = snapshot(root);
	assert.deepEqual(grepReferences(root, '--needle.* 中文'), [`${fixturePath}/notes 中文.txt:1:--needle.* 中文`]);
	assert.deepEqual(grepReferences(root, 'no such text'), []);
	assert.deepEqual(snapshot(root), before);
	for (const pattern of ['', 'two\nlines', 'null\0byte'])
		assert.throws(() => grepReferences(root, pattern), /single-line/);
	write(child, 'notes 中文.txt', 'changed');
	assert.throws(() => grepReferences(root, 'changed'), /not ready/);
	commit(child);
	assert.throws(() => grepReferences(root, 'changed'), /not ready/);
	write(child, 'large.txt', `--needle ${'x'.repeat(64 * 1024)}`);
	const largeSha = commit(child);
	git(root, ['update-index', '--cacheinfo', `160000,${largeSha},${fixturePath}`]);
	assert.throws(() => grepReferences(root, '--needle'), /exceed 64 KiB/);
	assert.throws(() => grepReferences(referenceFixture(t, false).root, 'fixture'), /not ready/);
	assert.throws(
		() => execFileSync(process.execPath, ['scripts/refs-grep.mjs'], { cwd: ROOT, stdio: 'pipe' }),
		(error) => error.status === 2 && /Usage/.test(error.stderr),
	);
});

test('doctor separates recommendation from support and detects missing export output', (t) => {
	const root = temporaryRepository(t);
	write(root, 'package.json', JSON.stringify({ engines: { node: '>=22' }, packageManager: 'pnpm@10.14.0' }));
	write(root, '.node-version', '22\n');
	const checks = inspectEnvironment(root, { nodeVersion: 'v22.22.2', pnpmVersion: '10.14.0' });
	assert.equal(checks[0].status, 'ok');
	assert.equal(checks[1].status, 'ok');
	assert.equal(checks[2].status, 'ok');
	assert.equal(inspectEnvironment(root, { nodeVersion: 'v20.0.0' })[0].status, 'error');
	assert.deepEqual(
		inspectEnvironment(root, { nodeVersion: 'v24.0.0' })
			.slice(0, 2)
			.map((check) => check.status),
		['ok', 'warning'],
	);
	write(
		root,
		'packages/core/package.json',
		JSON.stringify({ name: '@test/core', scripts: { build: 'build' }, exports: { '.': './dist/index.js' } }),
	);
	assert.equal(inspectBuilds(root)[0].status, 'error');
	write(root, 'packages/core/dist/index.js', 'export {};');
	assert.equal(inspectBuilds(root)[0].status, 'ok');
	write(
		root,
		'packages/cli/package.json',
		JSON.stringify({ name: '@openfairygui/cli', scripts: { build: 'build' }, bin: { ofgui: 'bin/cli.cjs' } }),
	);
	write(root, 'packages/cli/bin/cli.cjs', '// bootstrap');
	mkdirSync(path.join(root, 'packages/cli/dist'));
	assert(
		inspectBuilds(root)
			.find((entry) => entry.id === 'build:@openfairygui/cli')
			.missing.includes('dist/cli.mjs'),
	);
	assert(!existsSync(path.join(root, 'node_modules')));
});

test('repo doctor exercises native codecs rather than accepting version metadata as capability proof', async (t) => {
	const { root } = referenceFixture(t);
	write(root, 'package.json', JSON.stringify({ engines: { node: '>=22' }, packageManager: 'pnpm@10.14.0' }));
	write(root, '.node-version', '22\n');
	mkdirSync(path.join(root, 'packages'));
	// Loadable metadata with a failing codec must not be reported as a working native capability.
	write(
		root,
		'node_modules/sharp/index.js',
		"module.exports = Object.assign(() => { throw new Error('Codec failed'); }, { versions: { sharp: 'test' } });",
	);
	const before = snapshot(root);
	const report = await doctor(root);
	const native = report.checks.find((check) => check.id === 'sharp');
	assert.equal(native.status, 'warning');
	assert.match(native.message, /Codec failed/);
	assert.deepEqual(snapshot(root), before, 'Repository diagnosis must not modify files');
});

test('current guidance, public source mappings and bilingual documentation are consistent', () => {
	const result = checkGuidance(ROOT);
	assert.equal(result.agentFiles, 8);
	assert.equal(result.tests, available.length);
	assert(result.documents > 0);
	assert(readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8').includes(impactTable(map)));
});

test('release notes require matching versions and nonempty bilingual entries', (t) => {
	const root = temporaryRepository(t);
	for (const name of ['core', 'functions', 'backend', 'cli', 'mcp', 'preview-kit']) {
		write(root, 'packages/' + name + '/package.json', JSON.stringify({ name, version: '1.2.3' }));
	}
	const en =
		'# Changelog\n\n## Unreleased\n\n### v1.2.3 ([Release](https://github.com/a/b/releases/tag/v1.2.3))\n\nBug Fixes:\n\n- Correct behavior.\n\n### v1.2.2 ([Release](https://github.com/a/b/releases/tag/v1.2.2))\n\nOther:\n\n- Earlier.\n';
	const cn = en
		.replace('# Changelog', '# 更新日志')
		.replace('## Unreleased', '## 未发布')
		.replace('Bug Fixes:', '缺陷修复：')
		.replace('Other:', '其他：')
		.replace('Correct behavior.', '修正行为。')
		.replace('Earlier.', '较早条目。');
	write(root, 'CHANGELOG.md', en);
	write(root, 'CHANGELOG_CN.md', cn);
	const notes = releaseNotes(root, 'v1.2.3');
	assert.match(notes, /Correct behavior/);
	assert.match(notes, /修正行为/);
	assert(!notes.includes('Earlier'));
	assert(!notes.includes('Unreleased'));
	assert.throws(() => releaseNotes(root, 'main'), /version tag/);
	assert.throws(() => releaseNotes(root, 'v1.2.4'), /does not match/);
	write(root, 'CHANGELOG_CN.md', cn.replace('- 修正行为。', ''));
	assert.throws(() => releaseNotes(root, 'v1.2.3'), /Bilingual changelog/);
	write(root, 'CHANGELOG_CN.md', cn.replaceAll('v1.2.3', 'v1.2.4'));
	assert.throws(() => releaseNotes(root, 'v1.2.3'), /Bilingual changelog/);
	write(root, 'CHANGELOG.md', en.replace('- Correct behavior.', ''));
	write(root, 'CHANGELOG_CN.md', cn.replace('- 修正行为。', ''));
	assert.throws(() => releaseNotes(root, 'v1.2.3'), /nonempty/);
});

test('refused Git ownership preserves doctor sections and actionable selection failure', () => {
	const env = {
		...process.env,
		GIT_TEST_ASSUME_DIFFERENT_OWNER: '1',
		GIT_CONFIG_COUNT: '1',
		GIT_CONFIG_KEY_0: 'safe.directory',
		GIT_CONFIG_VALUE_0: '',
	};
	const result = spawnSync(process.execPath, ['scripts/repo-doctor.mjs', '--json'], {
		cwd: ROOT,
		env,
		encoding: 'utf8',
	});
	assert.equal(result.status, 1);
	const report = JSON.parse(result.stdout);
	assert(report.checks.some((item) => item.id === 'node'));
	assert(report.checks.some((item) => item.id === 'temp-directory'));
	assert.match(report.references.error, /dubious ownership.*safe.directory/);
	const selection = spawnSync(process.execPath, ['scripts/test-changed.mjs', '--base', 'HEAD', '--list'], {
		cwd: ROOT,
		env,
		encoding: 'utf8',
	});
	assert.equal(selection.status, 0);
	const plan = JSON.parse(selection.stdout);
	assert.equal(plan.scope, 'full');
	assert.match(JSON.stringify(plan), /dubious ownership.*safe.directory/);
	assert(!JSON.stringify(plan).includes('Cannot resolve comparison base'));
});

test('release:bump updates all publishable packages and examples consistently and rejects invalid versions', (t) => {
	const root = mkdtempSync(path.join(tmpdir(), 'ofgui-bump-test-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	for (const directory of ['core', 'functions', 'backend', 'cli', 'mcp', 'preview-kit']) {
		write(
			root,
			`packages/${directory}/package.json`,
			`{\n\t"name": "@openfairygui/${directory}",\n\t"version": "0.7.1"\n}\n`,
		);
	}
	write(
		root,
		'examples/package.json',
		'{\n  "dependencies": {\n    "@modelcontextprotocol/sdk": "^1.29.0",\n    "@openfairygui/core": "0.7.1",\n    "@openfairygui/functions": "0.7.1",\n    "@openfairygui/backend": "0.7.1",\n    "@openfairygui/mcp": "0.7.1"\n  }\n}\n',
	);
	assert.throws(() => bumpReleaseVersion(root, 'v0.7.2'), /without leading/);
	assert.throws(() => bumpReleaseVersion(root, 'not-a-version'), /Expected a semver/);
	const updated = bumpReleaseVersion(root, '0.8.0-rc.1');
	assert.equal(updated.length, 7);
	for (const directory of ['core', 'functions', 'backend', 'cli', 'mcp', 'preview-kit']) {
		assert.equal(readJson(path.join(root, 'packages', directory, 'package.json')).version, '0.8.0-rc.1');
	}
	const examples = readJson(path.join(root, 'examples/package.json'));
	assert.equal(examples.dependencies['@modelcontextprotocol/sdk'], '^1.29.0');
	assert.equal(examples.dependencies['@openfairygui/core'], '0.8.0-rc.1');
	assert.equal(examples.dependencies['@openfairygui/mcp'], '0.8.0-rc.1');
});

test('CI and release gates retain mandatory checks and isolate privileged jobs', (t) => {
	assert.deepEqual(
		ciCommands(true).find((args) => args[0] === 'pack:check'),
		['pack:check', '--browser-deps'],
	);
	assert.deepEqual(
		ciCommands(true, '.release').find((args) => args[0] === 'pack:check'),
		['pack:check', '--artifacts', '.release', '--browser-deps'],
	);
	assert(ciCommands().some((args) => args[0] === 'test:repo'));
	assert(ciCommands().some((args) => args[0] === 'docs:build'));
	const release = readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8');
	const publish = release.split('  publish:')[1];
	assert.match(release, /pnpm check:ci --artifacts \.release --browser-deps/);
	assert(!release.includes('pnpm pack:check --artifacts .release'));
	assert.match(release, /pnpm release:prepare/);
	assert(!publish.includes('actions/checkout'));
	assert(!publish.includes('pnpm install'));
	assert.match(publish, /npm@\^11\.21\.0/);
	assert.match(publish, /--ignore-scripts --provenance/);
	assert.match(
		publish,
		/npm dist-tag add "@openfairygui\/\$pkg@\$version" next --registry=https:\/\/registry\.npmjs\.org/,
	);
	assert.match(
		publish,
		/npm dist-tag add "@openfairygui\/\$pkg@\$version" next --registry=https:\/\/npm\.pkg\.github\.com/,
	);
	assert.match(publish, /Verify published npm dist-tags/);
	assert.match(
		publish,
		/npm view "@openfairygui\/\$pkg" dist-tags --json --registry=https:\/\/registry\.npmjs\.org --prefer-online/,
	);
	assert.match(publish, /for attempt in \$\(seq 1 36\)/);
	assert.match(publish, /--notes-file .release\/release-notes\.md/);
	const helperMatch = /cat <<'EOF' > "\$RUNNER_TEMP\/compare-next-tag\.mjs"\r?\n([\s\S]*?)\r?\n\s*EOF/.exec(publish);
	assert(helperMatch, 'publish job must define compare-next-tag.mjs helper');
	const helperDir = mkdtempSync(path.join(tmpdir(), 'ofgui-dist-tag-helper-'));
	t.after(() => rmSync(helperDir, { recursive: true, force: true }));
	const helperPath = path.join(helperDir, 'compare-next-tag.mjs');
	writeFileSync(helperPath, helperMatch[1]);
	const decide = (raw, version) =>
		execFileSync(process.execPath, [helperPath, raw, version], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		}).trim();
	assert.equal(decide('{"latest":"0.7.1"}', '0.7.1'), 'update');
	assert.equal(decide('{"latest":"0.7.1","next":"0.5.0-alpha.4"}', '0.7.1'), 'update');
	assert.equal(decide('{"latest":"0.7.1","next":"0.7.1-rc.1"}', '0.7.1'), 'update');
	assert.equal(decide('{"latest":"0.7.1","next":"0.7.1"}', '0.7.1'), 'keep:0.7.1');
	assert.equal(decide('{"latest":"0.7.1","next":"0.8.0-rc.1"}', '0.7.1'), 'keep:0.8.0-rc.1');
	assert.throws(() => decide('', '0.7.1'));
	assert.throws(() => decide('[]', '0.7.1'));
	for (const file of ['ci.yml', 'release.yml', 'deploy-docs.yml']) {
		const workflow = readFileSync(path.join(ROOT, '.github/workflows', file), 'utf8');
		for (const match of workflow.matchAll(/uses: ([^\n]+)/g)) assert.match(match[1], /^[^@]+@[a-f0-9]{40}(?: |$)/);
	}
	const ci = readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
	assert.match(ci, /name: CI Gate/);
	assert.match(ci, /needs: \[changes, quality, documentation, consumer\]/);
	const docs = readFileSync(path.join(ROOT, '.github/workflows/deploy-docs.yml'), 'utf8');
	assert.match(docs, /workflow_run:/);
	assert.match(docs, /conclusion == 'success'/);
	assert.match(docs, /ref:.*head_sha/);
});
