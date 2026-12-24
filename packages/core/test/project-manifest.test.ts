import test from 'ava';
import {
	isSafeManifestBaseUrl,
	isSafeManifestRelativePath,
	parseProjectManifest,
	validateProjectManifest,
} from '../src/index.js';

test('parseProjectManifest validates canonical v1 manifests including @2x high-resolution paths', (t) => {
	const parsed = parseProjectManifest({
		schemaVersion: 1,
		name: 'Demo',
		fairyPath: 'Demo.fairy',
		files: [
			{ path: 'Demo.fairy', bytes: 100, role: 'project' },
			{ path: 'assets/Main/icon@2x.png', bytes: 250, role: 'asset' },
			'assets/Main/package.xml',
		],
	});
	t.is(parsed.schemaVersion, 1);
	t.is(parsed.baseUrl, './');
	t.is(parsed.files.length, 3);
	t.true(isSafeManifestRelativePath('assets/Main/icon@2x.png'));
	t.false(isSafeManifestRelativePath('../escape.png'));
	t.false(isSafeManifestRelativePath('/absolute/path.png'));
	t.false(isSafeManifestRelativePath('C:/windows/path.png'));
	t.true(isSafeManifestBaseUrl('./'));
	t.true(isSafeManifestBaseUrl('https://cdn.example.com/demo/'));
	t.false(isSafeManifestBaseUrl('https://user:pass@cdn.example.com/demo/'));
	t.false(isSafeManifestBaseUrl('javascript:alert(1)'));
});

test('validateProjectManifest rejects unknown properties, path collisions, missing fairyPath, and totals drift', (t) => {
	const issues = validateProjectManifest({
		schemaVersion: 1,
		fairyPath: 'Demo.fairy',
		runtimeBundle: { included: true },
		totals: { fileCount: 1, totalBytes: 999 },
		files: [
			{ path: 'assets/Main/Icon.png', bytes: 10, role: 'asset' },
			{ path: 'assets/Main/icon.png', bytes: 20, role: 'asset' },
		],
	});
	const codes = new Set(issues.map((i) => i.code));
	t.true(codes.has('invalid_field')); // unknown runtimeBundle
	t.true(codes.has('path_collision')); // Icon.png vs icon.png
	t.true(codes.has('missing_fairy_file')); // Demo.fairy missing from files[]
	t.true(codes.has('totals_mismatch')); // fileCount & totalBytes mismatch
});
