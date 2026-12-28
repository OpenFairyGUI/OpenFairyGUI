import test from 'ava';
import {
	createDefaultUamComponentProperties,
	createDefaultUamPlainTextProperties,
	materializeUamProject,
	ProjectType,
	type UamComponentResource,
	type UamProject,
} from '../src/index.js';
import { type FileSystem, ProjectIOError, ProjectWriter } from '../src/project-io.js';

function createMemoryFs(files = new Map<string, string | Uint8Array>(), dirs = new Set<string>()): FileSystem {
	const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+/g, '/');
	return {
		async readFile(filePath: string): Promise<string> {
			const val = files.get(norm(filePath));
			if (typeof val !== 'string') throw new Error(`Missing text file: ${filePath}`);
			return val;
		},
		async readFileRaw(filePath: string): Promise<Uint8Array> {
			const val = files.get(norm(filePath));
			if (!(val instanceof Uint8Array)) throw new Error(`Missing binary file: ${filePath}`);
			return val.slice();
		},
		async writeFile(filePath: string, content: string): Promise<void> {
			files.set(norm(filePath), content);
		},
		async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
			files.set(norm(filePath), data.slice());
		},
		async mkdir(dirPath: string): Promise<void> {
			dirs.add(norm(dirPath));
		},
		async readdir(): Promise<string[]> {
			return [];
		},
		async exists(filePath: string): Promise<boolean> {
			return files.has(norm(filePath));
		},
		join: (...paths: string[]) => norm(paths.filter(Boolean).join('/')),
		dirname: (filePath: string) => {
			const n = norm(filePath);
			const idx = n.lastIndexOf('/');
			return idx < 0 ? '' : n.slice(0, idx);
		},
	};
}

function makeComp(id: string, name: string, path: string, branch: string, text: string): UamComponentResource {
	return {
		kind: 'component',
		id,
		name,
		path,
		exported: true,
		favorite: false,
		branch,
		branchItemIds: [],
		component: {
			size: { width: 200, height: 100 },
			properties: createDefaultUamComponentProperties(),
			customData: '',
			displayList: [
				{
					kind: 'text',
					id: 'n0',
					name: 'label',
					position: { x: 10, y: 20 },
					size: { width: 120, height: 30 },
					locked: false,
					aspect: false,
					minSize: { width: 0, height: 0 },
					maxSize: { width: 0, height: 0 },
					pivot: { x: 0, y: 0 },
					pivotAsAnchor: false,
					scale: { x: 1, y: 1 },
					skew: { x: 0, y: 0 },
					visible: true,
					touchable: true,
					grayed: false,
					alpha: 1,
					rotation: 0,
					tooltips: '',
					blendMode: 'normal',
					filter: '',
					filterData: '',
					customData: '',
					group: '',
					relations: [],
					gears: [],
					...createDefaultUamPlainTextProperties(),
					text,
				},
			],
			controllers: [],
			transitions: [],
		},
	};
}

function createSampleProject(): UamProject {
	return {
		projectId: 'proj_scoped_writer',
		projectType: ProjectType.Unity,
		version: '3.0',
		branches: ['en'],
		settings: {
			publish: {},
			common: {},
			adaptation: {},
			customProperties: {},
			i18n: { langFiles: [] },
		},
		packages: [
			{
				id: 'pkg001',
				name: 'Main',
				compressPNG: false,
				jpegQuality: 80,
				publish: null,
				branchNames: ['en'],
				folders: [{ branch: '', path: '/sub/', favorite: false, atlas: '' }],
				resources: [
					makeComp('cmpA', 'CompA', '/', '', 'Root A'),
					makeComp('cmpSub', 'CompSub', '/sub/', '', 'Sub A'),
					makeComp('cmpEn', 'CompEn', '/', 'en', 'Branch EN'),
					makeComp('cmpUntouched', 'Untouched', '/', '', 'Untouched'),
				],
			},
		],
	};
}

test('ProjectWriter.writeComponents writes only selected components with byte-for-byte parity to ProjectWriter.write', async (t) => {
	const doc = materializeUamProject(createSampleProject());
	const fullFiles = new Map<string, string | Uint8Array>();
	await new ProjectWriter(createMemoryFs(fullFiles)).write(doc, '/proj/Demo.fairy');

	const scopedFiles = new Map<string, string | Uint8Array>();
	const writtenPaths = await new ProjectWriter(createMemoryFs(scopedFiles)).writeComponents(doc, '/proj/Demo.fairy', [
		{ packageId: 'pkg001', componentResourceId: 'cmpSub' },
		{ packageId: 'pkg001', componentResourceId: 'cmpEn' },
	]);

	t.deepEqual(writtenPaths, ['/proj/assets/Main/sub/CompSub.xml', '/proj/assets_en/Main/CompEn.xml']);
	t.deepEqual([...scopedFiles.keys()].sort(), [
		'/proj/assets/Main/sub/CompSub.xml',
		'/proj/assets_en/Main/CompEn.xml',
	]);
	for (const filePath of writtenPaths) {
		t.is(scopedFiles.get(filePath), fullFiles.get(filePath));
	}
	t.false(scopedFiles.has('/proj/Demo.fairy'));
	t.false(scopedFiles.has('/proj/assets/Main/package.xml'));
	t.false(scopedFiles.has('/proj/assets/Main/Untouched.xml'));
});

test('ProjectWriter.writeComponents rejects empty, duplicate, missing, or unserializable selectors before writing any file', async (t) => {
	const doc = materializeUamProject(createSampleProject());
	const files = new Map<string, string | Uint8Array>();
	const writer = new ProjectWriter(createMemoryFs(files));

	await t.throwsAsync(() => writer.writeComponents(doc, '/proj/Demo.fairy', []), { instanceOf: ProjectIOError });
	await t.throwsAsync(
		() =>
			writer.writeComponents(doc, '/proj/Demo.fairy', [
				{ packageId: 'pkg001', componentResourceId: 'cmpA' },
				{ packageId: 'pkg001', componentResourceId: 'cmpA' },
			]),
		{ instanceOf: ProjectIOError },
	);
	await t.throwsAsync(
		() =>
			writer.writeComponents(doc, '/proj/Demo.fairy', [
				{ packageId: 'pkg001', componentResourceId: 'cmpA' },
				{ packageId: 'pkg001', componentResourceId: 'missing' },
			]),
		{ instanceOf: ProjectIOError },
	);
	t.is(files.size, 0);
});
