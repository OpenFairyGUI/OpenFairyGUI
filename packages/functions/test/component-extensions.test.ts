import test from 'ava';
import {
	createComponentExtensionRegistry,
	Document,
	liftDocumentToUamProject,
	PlatformIO,
	ProjectType,
	type FileSystem,
	type UamComponentExtensionDefinition,
} from '@openfairygui/core';
import { buildCodegenClasses, publish, validateProject } from '../src/index.js';
import { publishBrowser } from '../src/web.js';

const REGISTRY_DEFINITIONS: readonly UamComponentExtensionDefinition[] = [
	{
		id: 'CustomGauge',
		displayName: 'Custom Gauge',
		baseExtensionType: 'ProgressBar',
	},
];

class MemoryFs {
	readonly files = new Map<string, Uint8Array>();

	readFile = async (filePath: string): Promise<string> => {
		return new TextDecoder().decode(await this.readFileRaw(filePath));
	};

	readFileRaw = async (filePath: string): Promise<Uint8Array> => {
		const data = this.files.get(filePath);
		if (!data) throw new Error(`File not found: ${filePath}`);
		return data.slice();
	};

	writeFile = async (filePath: string, content: string): Promise<void> => {
		await this.writeFileRaw(filePath, new TextEncoder().encode(content));
	};

	writeFileRaw = async (filePath: string, data: Uint8Array): Promise<void> => {
		this.files.set(filePath, data.slice());
	};

	mkdir = async (): Promise<void> => {};

	readdir = async (): Promise<string[]> => [];

	exists = async (filePath: string): Promise<boolean> => this.files.has(filePath);

	isDirectory = async (): Promise<boolean> => false;

	deleteFile = async (filePath: string): Promise<void> => {
		this.files.delete(filePath);
	};

	join = (...parts: string[]): string => parts.filter(Boolean).join('/').replace(/\/+/g, '/');

	dirname = (filePath: string): string => {
		const index = filePath.lastIndexOf('/');
		return index < 0 ? '.' : filePath.slice(0, index);
	};

	basename = (filePath: string): string => {
		const index = filePath.lastIndexOf('/');
		return index < 0 ? filePath : filePath.slice(index + 1);
	};

	extname = (filePath: string): string => {
		const base = this.basename(filePath);
		const index = base.lastIndexOf('.');
		return index <= 0 ? '' : base.slice(index);
	};
}

class MemoryIO extends PlatformIO {
	constructor(private readonly fs: FileSystem) {
		super();
	}

	protected override createFileSystem(): FileSystem {
		return this.fs;
	}
}

function createCustomExtensionDocument(projectType: ProjectType, extensionType = 'ProgressBar'): Document {
	const doc = new Document();
	doc.getRoot()
		.setProjectType(projectType)
		.setSettings({
			publish: {
				codeGeneration: {
					allowGenCode: true,
					codePath: 'generated',
					ignoreNoname: true,
				},
			},
		});
	const pkg = doc.createPackage('CombatUI').setId('cmbt0001').setGenCode(true);
	const gauge = doc
		.createComponent('HealthGauge')
		.setId('cmpGauge')
		.setExported(true)
		.setExtensionType(extensionType)
		.setCustomExtensionId('CustomGauge');
	// Default ProgressBar member ("title") should still be filtered under ignoreNoname,
	// while custom member ("customBadge") is emitted.
	gauge.addChild(doc.createGTextField('title').setId('n0'));
	gauge.addChild(doc.createGTextField('customBadge').setId('n1'));
	pkg.addResource(gauge);
	return doc;
}

test('validateProject enforces componentExtensions registry diagnostics when supplied', (t) => {
	const registry = createComponentExtensionRegistry(REGISTRY_DEFINITIONS);
	const validDoc = createCustomExtensionDocument(ProjectType.Unity, 'ProgressBar');
	const validProject = liftDocumentToUamProject(validDoc);

	const validReport = validateProject(validProject, { componentExtensions: registry });
	t.is(validReport.status, 'valid');
	t.deepEqual(validReport.diagnostics, []);

	// Empty registry -> unknown_component_extension
	const unknownReport = validateProject(validProject, { componentExtensions: [] });
	t.is(unknownReport.status, 'invalid');
	t.true(unknownReport.diagnostics.some((entry) => entry.code === 'unknown_component_extension'));

	// Base mismatch -> component_extension_base_mismatch
	const mismatchDoc = createCustomExtensionDocument(ProjectType.Unity, 'Button');
	const mismatchReport = validateProject(liftDocumentToUamProject(mismatchDoc), { componentExtensions: registry });
	t.is(mismatchReport.status, 'invalid');
	t.true(mismatchReport.diagnostics.some((entry) => entry.code === 'component_extension_base_mismatch'));

	// Invalid registry -> invalid_component_extension_registry
	const invalidRegistryReport = validateProject(validProject, {
		componentExtensions: [{ id: 'Button', displayName: 'Bad', baseExtensionType: 'Button' }],
	});
	t.is(invalidRegistryReport.status, 'invalid');
	t.true(invalidRegistryReport.diagnostics.some((entry) => entry.code === 'invalid_component_extension_registry'));
});

test('publish + codegen emits customExtensionId superclass, keeps base default-member filtering, and encodes base binary extension', async (t) => {
	const registry = createComponentExtensionRegistry(REGISTRY_DEFINITIONS);

	for (const projectType of [ProjectType.Unity, ProjectType.LayaBox]) {
		const doc = createCustomExtensionDocument(projectType, 'ProgressBar');
		const fs = new MemoryFs();
		await doc.transform(
			publish({
				output: 'dist',
				fs,
				componentExtensions: registry,
			}),
		);

		const ext = projectType === ProjectType.Unity ? 'cs' : 'ts';
		const codePath = `generated/CombatUI/UI_HealthGauge.${ext}`;
		t.true(fs.files.has(codePath), `expected generated class ${codePath}`);
		const code = new TextDecoder().decode(fs.files.get(codePath)!);
		if (projectType === ProjectType.Unity) {
			t.true(code.includes('public partial class UI_HealthGauge : CustomGauge'));
		} else {
			t.true(code.includes('export default class UI_HealthGauge extends CustomGauge'));
		}
		// ProgressBar default member `title` is ignored under ignoreNoname=true, custom member is preserved.
		t.false(code.includes('m_title'));
		t.true(code.includes('m_customBadge'));

		// Binary publish encodes built-in ProgressBar base extension and strips customExtention.
		const binPath = projectType === ProjectType.Unity ? 'dist/CombatUI_fui.bytes' : 'dist/CombatUI.fui';
		t.true(fs.files.has(binPath), `expected binary ${binPath}`);
		const io = new MemoryIO(fs);
		const parsed = await io.readBinary(binPath);
		const parsedGauge = parsed.getRoot().listPackages()[0]!.listComponents()[0]!;
		t.is(parsedGauge.getExtensionType(), 'ProgressBar');
		t.is(parsedGauge.getCustomExtensionId(), '');
	}

	// buildCodegenClasses direct API also uses customExtensionId when registered
	const directDoc = createCustomExtensionDocument(ProjectType.Unity, 'ProgressBar');
	const pkg = directDoc.getRoot().listPackages()[0]!;
	const classes = buildCodegenClasses(
		directDoc,
		pkg,
		{
			outputDir: 'generated',
			packageFolderName: 'CombatUI',
			packageNamespace: 'CombatUI',
			binderClassName: 'CombatUIBinder',
			settings: {
				allowGenCode: true,
				classNamePrefix: 'UI_',
				memberNamePrefix: 'm_',
				packageName: '',
				ignoreNoname: true,
				getMemberByName: false,
				codePath: 'generated',
				codeType: '',
			},
		},
		registry,
	);
	t.is(classes[0]?.componentType, 'CustomGauge');

	// Preflight rejection aborts publish BEFORE writing any files
	const badFs = new MemoryFs();
	const mismatchDoc = createCustomExtensionDocument(ProjectType.Unity, 'Button');
	await t.throwsAsync(
		() =>
			mismatchDoc.transform(
				publish({
					output: 'dist',
					fs: badFs,
					componentExtensions: registry,
				}),
			),
		{ message: /must use base extensionType "ProgressBar", found "Button"/ },
	);
	t.is(badFs.files.size, 0);

	const unknownFs = new MemoryFs();
	await t.throwsAsync(
		() =>
			createCustomExtensionDocument(ProjectType.Unity, 'ProgressBar').transform(
				publish({
					output: 'dist',
					fs: unknownFs,
					componentExtensions: [],
				}),
			),
		{ message: /unregistered custom extension "CustomGauge"/ },
	);
	t.is(unknownFs.files.size, 0);
});

test('publishBrowser validates componentExtensions before writing output and encodes built-in base extension', async (t) => {
	const registry = createComponentExtensionRegistry(REGISTRY_DEFINITIONS);
	const doc = createCustomExtensionDocument(ProjectType.LayaBox, 'ProgressBar');
	doc.getRoot().setSettings({ publish: { codeGeneration: { allowGenCode: false } } });
	const source = new MemoryFs();

	// 1. Unregistered extension fails closed BEFORE Canvas checks with zero output files
	const failOutput = new MemoryFs();
	const failResult = await publishBrowser({
		document: doc,
		sourceFileSystem: source,
		outputFileSystem: failOutput,
		projectType: 'layabox',
		output: 'release',
		componentExtensions: [],
	});
	t.false(failResult.success);
	t.is(failOutput.files.size, 0);
	t.true(failResult.diagnostics.some((entry) => entry.code === 'unknown_component_extension'));

	// 2. Valid registry succeeds and encodes built-in ProgressBar base extension
	const globals = globalThis as Record<string, unknown>;
	const prevCreateImageBitmap = globals.createImageBitmap;
	const prevOffscreenCanvas = globals.OffscreenCanvas;
	globals.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
	globals.OffscreenCanvas = class {
		getContext() {
			return { clearRect() {}, drawImage() {}, save() {}, restore() {}, translate() {}, rotate() {} };
		}
		async convertToBlob() {
			return new Blob([]);
		}
	};
	try {
		const output = new MemoryFs();
		const okResult = await publishBrowser({
			document: doc,
			sourceFileSystem: source,
			outputFileSystem: output,
			projectType: 'layabox',
			output: 'release',
			componentExtensions: registry,
		});
		t.true(okResult.success, okResult.diagnostics.map((d) => d.message).join('\n'));
		t.true(output.files.has('release/CombatUI.fui'));
		const parsed = await new MemoryIO(output).readBinary('release/CombatUI.fui');
		const parsedGauge = parsed.getRoot().listPackages()[0]!.listComponents()[0]!;
		t.is(parsedGauge.getExtensionType(), 'ProgressBar');
		t.is(parsedGauge.getCustomExtensionId(), '');
	} finally {
		if (prevCreateImageBitmap === undefined) delete globals.createImageBitmap;
		else globals.createImageBitmap = prevCreateImageBitmap;
		if (prevOffscreenCanvas === undefined) delete globals.OffscreenCanvas;
		else globals.OffscreenCanvas = prevOffscreenCanvas;
	}
});

test('publish and publishBrowser reject component instance base mismatches and invalid transitive dependency packages before writing output', async (t) => {
	const registry = createComponentExtensionRegistry(REGISTRY_DEFINITIONS);

	// 1. Component instance base mismatch (Button instance targeting ProgressBar CustomGauge)
	const instanceMismatchDoc = createCustomExtensionDocument(ProjectType.LayaBox, 'ProgressBar');
	instanceMismatchDoc.getRoot().setSettings({ publish: { codeGeneration: { allowGenCode: false } } });
	const combatPkg = instanceMismatchDoc.getRoot().listPackages()[0]!;
	const hudComp = instanceMismatchDoc.createComponent('HudPanel').setId('cmpHud').setExported(true);
	const badChild = instanceMismatchDoc.createGComponent('badGauge').setId('nBad').setSrc('cmpGauge');
	badChild.setInstanceExtType('Button');
	hudComp.addChild(badChild);
	combatPkg.addResource(hudComp);

	const pubFs = new MemoryFs();
	await t.throwsAsync(
		() =>
			instanceMismatchDoc.transform(
				publish({
					output: 'dist',
					fs: pubFs,
					componentExtensions: registry,
				}),
			),
		{ message: /Component instance "nBad".*base extensionType is "ProgressBar", not "Button"/ },
	);
	t.is(pubFs.files.size, 0);

	const browserInstanceOut = new MemoryFs();
	const browserInstanceRes = await publishBrowser({
		document: instanceMismatchDoc,
		sourceFileSystem: new MemoryFs(),
		outputFileSystem: browserInstanceOut,
		projectType: 'layabox',
		output: 'release',
		componentExtensions: registry,
	});
	t.false(browserInstanceRes.success);
	t.is(browserInstanceOut.files.size, 0);
	t.true(browserInstanceRes.diagnostics.some((entry) => entry.code === 'component_extension_base_mismatch'));

	// 2. Non-selected transitive dependency package with an unregistered custom extension
	const crossDoc = new Document();
	crossDoc
		.getRoot()
		.setProjectType(ProjectType.LayaBox)
		.setSettings({
			publish: { codeGeneration: { allowGenCode: false } },
		});
	const sharedPkg = crossDoc.createPackage('SharedPkg').setId('shrd0001');
	const badSharedComp = crossDoc
		.createComponent('BrokenSharedGauge')
		.setId('cmpSharedBad')
		.setExported(true)
		.setExtensionType('ProgressBar')
		.setCustomExtensionId('MissingDepExtension');
	sharedPkg.addResource(badSharedComp);

	const mainPkg = crossDoc.createPackage('MainPkg').setId('main0001');
	const mainView = crossDoc.createComponent('MainView').setId('cmpMain').setExported(true);
	const crossChild = crossDoc
		.createGComponent('sharedRef')
		.setId('nCross')
		.setPackageId('shrd0001')
		.setSrc('cmpSharedBad');
	mainView.addChild(crossChild);
	mainPkg.addResource(mainView);

	const depPubFs = new MemoryFs();
	await t.throwsAsync(
		() =>
			crossDoc.transform(
				publish({
					output: 'dist',
					packages: ['MainPkg'],
					fs: depPubFs,
					componentExtensions: registry,
				}),
			),
		{ message: /unregistered custom extension "MissingDepExtension"/ },
	);
	t.is(depPubFs.files.size, 0);

	const depBrowserOut = new MemoryFs();
	const depBrowserRes = await publishBrowser({
		document: crossDoc,
		sourceFileSystem: new MemoryFs(),
		outputFileSystem: depBrowserOut,
		projectType: 'layabox',
		packages: ['MainPkg'],
		output: 'release',
		componentExtensions: registry,
	});
	t.false(depBrowserRes.success);
	t.is(depBrowserOut.files.size, 0);
	t.true(depBrowserRes.diagnostics.some((entry) => entry.code === 'unknown_component_extension'));
});
