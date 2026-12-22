import test from 'ava';
import { Document, ProjectType } from '@openfairygui/core';
import {
	AUTO_GENERATED_CODE_MARK,
	BUILTIN_CODEGEN_EMITTERS,
	CPP_RESERVED_KEYWORDS,
	buildCodegenClasses,
	createFguiTypescriptCodegenEmitter,
	publishCodeGeneration,
	resolveCodegenEmitter,
	type CodegenEmitter,
	type CodegenMember,
	type ResolvedPackageCodegenPlan,
} from '../src/codegen.js';

test('Chinese code generation preserves distinct files, bindings and member types on Unity, Laya, CocosCreator, ThreeJS, and Egret', async (t) => {
	for (const projectType of [
		ProjectType.Unity,
		ProjectType.LayaBox,
		ProjectType.CocosCreator,
		ProjectType.ThreeJS,
		ProjectType.Egret,
	]) {
		const doc = new Document();
		doc.getRoot()
			.setProjectType(projectType)
			.setSettings({
				customProperties: { root: 'generated-$&' },
				publish: { codeGeneration: { codePath: '{root}' } },
			});
		const pkg = doc.createPackage('界面').setId('codepkg1').setGenCode(true);
		const names = ['奖励面板', '设置面板', '奖励面版', 'MainPanel'];
		for (const [index, name] of names.entries()) {
			const component = doc.createComponent(name).setId(`cmp${index}`).setExported(true);
			for (const [childIndex, childName] of ['标题', '标提', 'BiaoTi_2'].entries()) {
				component.addChild(doc.createGTextField(childName).setId(`n${childIndex}`));
			}
			if (index === 0) component.addChild(doc.createGComponent('设置').setId('panel').setSrc('cmp2'));
			pkg.addResource(component);
		}
		const writes = new Map<string, string>();
		const options = {
			packages: [pkg],
			fs: {
				join: (...parts: string[]) => parts.join('/'),
				async mkdir() {},
				async writeFileRaw(file: string, bytes: Uint8Array) {
					t.false(writes.has(file), `no output may overwrite another class: ${file}`);
					writes.set(file, new TextDecoder().decode(bytes));
				},
			},
		};
		await publishCodeGeneration(doc, options);
		const extension = projectType === ProjectType.Unity ? 'cs' : 'ts';
		const classNames = ['UI_JiangLiMianBan', 'UI_SheZhiMianBan', 'UI_JiangLiMianBan_2', 'UI_MainPanel'];
		t.deepEqual(
			[...writes.keys()],
			[...classNames, 'JieMianBinder'].map((name) => `generated-$&/JieMian/${name}.${extension}`),
		);
		const main = writes.get(`generated-$&/JieMian/${classNames[0]}.${extension}`)!;
		t.true(main.includes('UI_JiangLiMianBan_2'));
		t.true(main.includes('m_BiaoTi_2_2'));
		const binder = writes.get(`generated-$&/JieMian/JieMianBinder.${extension}`)!;
		for (const name of classNames) t.true(binder.includes(`${name}.URL`));
		const previous = new Map(writes);
		writes.clear();
		await publishCodeGeneration(doc, options);
		t.deepEqual(writes, previous, 'regeneration is deterministic');
	}
});

function createPlan(): ResolvedPackageCodegenPlan {
	return createPlanWithIgnoreNoname(false);
}

function createPlanWithIgnoreNoname(ignoreNoname: boolean): ResolvedPackageCodegenPlan {
	return {
		outputDir: 'generated',
		packageFolderName: 'MainPkg',
		packageNamespace: 'MainPkg',
		binderClassName: 'MainPkgBinder',
		settings: {
			allowGenCode: true,
			classNamePrefix: 'UI_',
			memberNamePrefix: 'm_',
			packageName: '',
			ignoreNoname,
			getMemberByName: false,
			codePath: 'generated',
			codeType: '',
		},
	};
}

test('buildCodegenClasses annotates component child members with referenced package and component', (t) => {
	const doc = new Document();

	const sharedPkg = doc.createPackage('SharedPkg');
	sharedPkg.setId('shrd0001');
	sharedPkg.setGenCode(true);
	const sharedPanel = doc.createComponent('SharedPanel');
	sharedPanel.setId('cmpShared');
	sharedPanel.setExported(true);
	sharedPkg.addResource(sharedPanel);
	const sharedButton = doc.createComponent('SharedButton');
	sharedButton.setId('cmpButton');
	sharedButton.setExtensionType('Button');
	sharedPkg.addResource(sharedButton);

	const mainPkg = doc.createPackage('MainPkg');
	mainPkg.setId('main0001');
	const localPanel = doc.createComponent('LocalPanel');
	localPanel.setId('cmpLocal');
	localPanel.setExported(true);
	const localPanelChild = doc.createGTextField('caption');
	localPanelChild.setId('n0');
	localPanel.addChild(localPanelChild);
	mainPkg.addResource(localPanel);

	const main = doc.createComponent('Main');
	main.setId('cmpMain');
	main.setExported(true);
	const localChild = doc.createGComponent('localPanel');
	localChild.setId('n0');
	localChild.setSrc('cmpLocal');
	main.addChild(localChild);
	const sharedChild = doc.createGComponent('sharedPanel');
	sharedChild.setId('n1');
	sharedChild.setSrc('ui://shrd0001cmpShared');
	main.addChild(sharedChild);
	mainPkg.addResource(main);

	const classes = buildCodegenClasses(doc, mainPkg, createPlan());
	const mainClass = classes.find((classInfo) => classInfo.className === 'Main');
	t.truthy(mainClass);

	const localMember = mainClass?.members.find((member) => member.originalName === 'localPanel') as
		| CodegenMember
		| undefined;
	t.is(localMember?.type, 'UI_LocalPanel');
	t.is(localMember?.referencedComponent?.package, mainPkg);
	t.is(localMember?.referencedComponent?.component, localPanel);

	const sharedMember = mainClass?.members.find((member) => member.originalName === 'sharedPanel') as
		| CodegenMember
		| undefined;
	t.is(sharedMember?.type, 'GComponent');
	t.is(sharedMember?.referencedComponent?.package, sharedPkg);
	t.is(sharedMember?.referencedComponent?.component, sharedPanel);
});

test('buildCodegenClasses counts only advanced groups in child member getChildAt indexes', (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('MainPkg');
	pkg.setId('main0001');

	const main = doc.createComponent('Main');
	main.setId('cmpMain');
	const label = doc.createGTextField('label');
	label.setId('n0');
	main.addChild(label);
	const group = doc.createGGroup('n1');
	group.setId('n1');
	main.addChild(group);
	const advancedGroup = doc.createGGroup('advanced');
	advancedGroup.setId('n2');
	advancedGroup.setAdvanced(true);
	main.addChild(advancedGroup);
	const button = doc.createGComponent('button');
	button.setId('n3');
	main.addChild(button);
	pkg.addResource(main);

	const classes = buildCodegenClasses(doc, pkg, createPlanWithIgnoreNoname(false));
	const mainClass = classes.find((classInfo) => classInfo.className === 'Main');
	const labelMember = mainClass?.members.find((member) => member.originalName === 'label');
	const groupMember = mainClass?.members.find((member) => member.originalName === 'n1');
	const advancedGroupMember = mainClass?.members.find((member) => member.originalName === 'advanced');
	const buttonMember = mainClass?.members.find((member) => member.originalName === 'button');

	t.is(labelMember?.index, 0);
	t.is(groupMember, undefined);
	t.is(advancedGroupMember?.index, 1);
	t.is(buttonMember?.index, 2);
});

test('buildCodegenClasses skips classes with only ignored members and references them by base type', (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('MainPkg');
	pkg.setId('main0001');

	const ignoredPanel = doc.createComponent('IgnoredPanel');
	ignoredPanel.setId('cmpIgnored');
	ignoredPanel.setExported(true);
	const ignoredChild = doc.createGTextField('n0');
	ignoredChild.setId('n0');
	ignoredPanel.addChild(ignoredChild);
	pkg.addResource(ignoredPanel);

	const main = doc.createComponent('Main');
	main.setId('cmpMain');
	main.setExported(true);
	const panelChild = doc.createGComponent('panel');
	panelChild.setId('n0');
	panelChild.setSrc('cmpIgnored');
	main.addChild(panelChild);
	pkg.addResource(main);

	const classes = buildCodegenClasses(doc, pkg, createPlanWithIgnoreNoname(true));
	const mainClass = classes.find((classInfo) => classInfo.className === 'Main');
	const ignoredClass = classes.find((classInfo) => classInfo.className === 'IgnoredPanel');
	const panelMember = mainClass?.members.find((member) => member.originalName === 'panel') as
		| CodegenMember
		| undefined;

	t.truthy(mainClass);
	t.is(ignoredClass, undefined);
	t.is(panelMember?.type, 'GComponent');
	t.is(panelMember?.referencedComponent?.component, ignoredPanel);
	t.is(panelMember?.referencedComponent?.package, pkg);
});

test('buildCodegenClasses keeps extended components with non-default controllers', (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('MainPkg');
	pkg.setId('main0001');

	const iconButton = doc.createComponent('IconButton');
	iconButton.setId('cmpIconButton');
	iconButton.setExtensionType('Button');
	iconButton.setExported(true);
	const bgController = doc.createController('bg');
	iconButton.addController(bgController);
	pkg.addResource(iconButton);

	const classes = buildCodegenClasses(doc, pkg, createPlanWithIgnoreNoname(true));
	const iconButtonClass = classes.find((classInfo) => classInfo.className === 'IconButton');
	const bgMember = iconButtonClass?.members.find((member) => member.originalName === 'bg');

	t.truthy(iconButtonClass);
	t.is(iconButtonClass?.encodedClassName, 'UI_IconButton');
	t.is(bgMember?.type, 'Controller');
	t.false(bgMember?.ignored);
});

test('buildCodegenClasses generates non-exported components with non-ignored members', (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('MainPkg');
	pkg.setId('main0001');

	const pageButton = doc.createComponent('PageButton');
	pageButton.setId('cmpPageButton');
	pageButton.setExtensionType('Button');
	pageButton.setExported(false);
	const bgController = doc.createController('bg');
	pageButton.addController(bgController);
	pkg.addResource(pageButton);

	const secondaryButton = doc.createComponent('SecondaryButton');
	secondaryButton.setId('cmpSecondaryButton');
	secondaryButton.setExtensionType('Button');
	secondaryButton.setExported(false);
	const stateController = doc.createController('state');
	secondaryButton.addController(stateController);
	pkg.addResource(secondaryButton);

	const noticeDialog = doc.createComponent('NoticeDialog');
	noticeDialog.setId('cmpNoticeDialog');
	noticeDialog.setExported(true);
	const quitButton = doc.createGComponent('bt_quit');
	quitButton.setId('n0');
	quitButton.setSrc('cmpPageButton');
	noticeDialog.addChild(quitButton);
	const confirmButton = doc.createGComponent('bt_confirm');
	confirmButton.setId('n1');
	confirmButton.setSrc('cmpPageButton');
	noticeDialog.addChild(confirmButton);
	pkg.addResource(noticeDialog);

	const classes = buildCodegenClasses(doc, pkg, createPlanWithIgnoreNoname(true));
	const pageButtonClass = classes.find((classInfo) => classInfo.className === 'PageButton');
	const secondaryButtonClass = classes.find((classInfo) => classInfo.className === 'SecondaryButton');
	const noticeDialogClass = classes.find((classInfo) => classInfo.className === 'NoticeDialog');
	const quitMember = noticeDialogClass?.members.find((member) => member.originalName === 'bt_quit');
	const confirmMember = noticeDialogClass?.members.find((member) => member.originalName === 'bt_confirm');

	t.truthy(pageButtonClass);
	t.truthy(secondaryButtonClass);
	t.is(pageButtonClass?.encodedClassName, 'UI_PageButton');
	t.is(secondaryButtonClass?.encodedClassName, 'UI_SecondaryButton');
	t.is(quitMember?.type, 'UI_PageButton');
	t.is(confirmMember?.type, 'UI_PageButton');
});

test('buildCodegenClasses ignores auto-named children on extended components when ignoreNoname is enabled', (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('MainPkg');
	pkg.setId('main0001');

	const main = doc.createComponent('Main');
	main.setId('cmpMain');
	main.setExtensionType('Button');
	main.setExported(true);
	const autoNamedChild = doc.createGTextField('n0');
	autoNamedChild.setId('n0');
	main.addChild(autoNamedChild);
	const defaultTitle = doc.createGTextField('title');
	defaultTitle.setId('n1');
	main.addChild(defaultTitle);
	const namedChild = doc.createGTextField('caption');
	namedChild.setId('n2');
	main.addChild(namedChild);
	pkg.addResource(main);

	const classes = buildCodegenClasses(doc, pkg, createPlanWithIgnoreNoname(true));
	const mainClass = classes.find((classInfo) => classInfo.className === 'Main');
	const autoNamedMember = mainClass?.members.find((member) => member.originalName === 'n0');
	const defaultTitleMember = mainClass?.members.find((member) => member.originalName === 'title');
	const namedMember = mainClass?.members.find((member) => member.originalName === 'caption');

	t.true(autoNamedMember?.ignored);
	t.true(defaultTitleMember?.ignored);
	t.false(namedMember?.ignored);
});

test('buildCodegenClasses uses base type for cross-package components when their package codegen is disabled', (t) => {
	const doc = new Document();

	const sharedPkg = doc.createPackage('SharedPkg');
	sharedPkg.setId('shrd0001');
	sharedPkg.setGenCode(false);
	const sharedPanel = doc.createComponent('SharedPanel');
	sharedPanel.setId('cmpShared');
	sharedPanel.setExported(true);
	sharedPkg.addResource(sharedPanel);
	const sharedButton = doc.createComponent('SharedButton');
	sharedButton.setId('cmpButton');
	sharedButton.setExtensionType('Button');
	sharedPkg.addResource(sharedButton);

	const mainPkg = doc.createPackage('MainPkg');
	mainPkg.setId('main0001');
	const main = doc.createComponent('Main');
	main.setId('cmpMain');
	main.setExported(true);
	const sharedChild = doc.createGComponent('sharedPanel');
	sharedChild.setId('n0');
	sharedChild.setSrc('ui://shrd0001cmpShared');
	main.addChild(sharedChild);
	const buttonChild = doc.createGComponent('sharedButton');
	buttonChild.setId('n1');
	buttonChild.setSrc('ui://shrd0001cmpButton');
	main.addChild(buttonChild);
	mainPkg.addResource(main);

	const classes = buildCodegenClasses(doc, mainPkg, createPlan());
	const mainClass = classes.find((classInfo) => classInfo.className === 'Main');
	const sharedMember = mainClass?.members.find((member) => member.originalName === 'sharedPanel') as
		| CodegenMember
		| undefined;
	const buttonMember = mainClass?.members.find((member) => member.originalName === 'sharedButton') as
		| CodegenMember
		| undefined;

	t.is(sharedMember?.type, 'GComponent');
	t.is(sharedMember?.referencedComponent?.package, sharedPkg);
	t.is(sharedMember?.referencedComponent?.component, sharedPanel);
	t.is(buttonMember?.type, 'GButton');
	t.is(buttonMember?.referencedComponent?.package, sharedPkg);
	t.is(buttonMember?.referencedComponent?.component, sharedButton);
});

test('buildCodegenClasses resolves cross-package component references stored as src plus package id', (t) => {
	const doc = new Document();

	const commercePkg = doc.createPackage('Commerce');
	commercePkg.setId('commerce1');
	commercePkg.setGenCode(true);
	const shortcutPanel = doc.createComponent('ShortcutPanel');
	shortcutPanel.setId('cmpShortcut');
	shortcutPanel.setExtensionType('Label');
	commercePkg.addResource(shortcutPanel);

	const mainPkg = doc.createPackage('MainPkg');
	mainPkg.setId('main0001');
	const createShortcut = doc.createComponent('CreateShortcut');
	createShortcut.setId('cmpCreateShortcut');
	const panel = doc.createGComponent('panel');
	panel.setId('n0');
	panel.setSrc('cmpShortcut');
	panel.setPackageId('commerce1');
	createShortcut.addChild(panel);
	mainPkg.addResource(createShortcut);

	const classes = buildCodegenClasses(doc, mainPkg, createPlanWithIgnoreNoname(true));
	const createShortcutClass = classes.find((classInfo) => classInfo.className === 'CreateShortcut');
	const panelMember = createShortcutClass?.members.find((member) => member.originalName === 'panel');

	t.is(panelMember?.type, 'GLabel');
	t.is(panelMember?.referencedComponent?.package, commercePkg);
	t.is(panelMember?.referencedComponent?.component, shortcutPanel);
});

test('buildCodegenClasses uses component base types for all referenced component extension kinds', (t) => {
	const extensionCases = [
		{ componentName: 'PlainPanel', extensionType: '', expectedType: 'GComponent' },
		{ componentName: 'ButtonPanel', extensionType: 'Button', expectedType: 'GButton' },
		{ componentName: 'LabelPanel', extensionType: 'Label', expectedType: 'GLabel' },
		{ componentName: 'ProgressPanel', extensionType: 'ProgressBar', expectedType: 'GProgressBar' },
		{ componentName: 'SliderPanel', extensionType: 'Slider', expectedType: 'GSlider' },
		{ componentName: 'ScrollPanel', extensionType: 'ScrollBar', expectedType: 'GScrollBar' },
		{ componentName: 'ComboPanel', extensionType: 'ComboBox', expectedType: 'GComboBox' },
	];

	for (const referenceStyle of ['ui-url', 'src-pkg'] as const) {
		const doc = new Document();
		const targetPkg = doc.createPackage(`TargetPkg_${referenceStyle}`);
		targetPkg.setId(referenceStyle === 'ui-url' ? 'tgtui001' : 'tgtsrc01');
		targetPkg.setGenCode(false);

		const mainPkg = doc.createPackage(`MainPkg_${referenceStyle}`);
		mainPkg.setId(referenceStyle === 'ui-url' ? 'mainui01' : 'mainsrc1');
		const main = doc.createComponent('Main');
		main.setId(`main_${referenceStyle}`);

		for (const [index, extensionCase] of extensionCases.entries()) {
			const target = doc.createComponent(extensionCase.componentName);
			target.setId(`cmp${index}`);
			if (extensionCase.extensionType) target.setExtensionType(extensionCase.extensionType);
			targetPkg.addResource(target);

			const child = doc.createGComponent(`child${index}`);
			child.setId(`n${index}`);
			if (referenceStyle === 'ui-url') {
				child.setSrc(`ui://${targetPkg.getId()}${target.getId()}`);
			} else {
				child.setSrc(target.getId());
				child.setPackageId(targetPkg.getId());
			}
			main.addChild(child);
		}

		mainPkg.addResource(main);

		const classes = buildCodegenClasses(doc, mainPkg, createPlanWithIgnoreNoname(true));
		const mainClass = classes.find((classInfo) => classInfo.className === 'Main');
		for (const [index, extensionCase] of extensionCases.entries()) {
			const member = mainClass?.members.find((candidate) => candidate.originalName === `child${index}`);
			t.is(member?.type, extensionCase.expectedType, `${referenceStyle} ${extensionCase.componentName}`);
		}
	}
});

test('code generation cleans only marked language files before writing and propagates output failure', async (t) => {
	for (const projectType of [
		ProjectType.Unity,
		ProjectType.LayaBox,
		ProjectType.CocosCreator,
		ProjectType.ThreeJS,
		ProjectType.Egret,
	]) {
		const doc = new Document();
		doc.getRoot()
			.setProjectType(projectType)
			.setSettings({ publish: { codeGeneration: { codePath: 'generated' } } });
		const pkg = doc.createPackage('Demo').setId('codepkg1').setGenCode(true);
		pkg.addResource(doc.createComponent('Main').setId('main').addChild(doc.createGTextField('title').setId('n0')));
		const extension = projectType === ProjectType.Unity ? '.cs' : '.ts';
		const otherExtension = extension === '.cs' ? '.ts' : '.cs';
		const events: string[] = [];
		const files = new Map([
			['Stale' + extension, AUTO_GENERATED_CODE_MARK + '\nold'],
			['Keep' + extension, 'user code'],
			['Other' + otherExtension, AUTO_GENERATED_CODE_MARK],
		]);
		await t.throwsAsync(
			publishCodeGeneration(doc, {
				packages: [pkg],
				fs: {
					join: (...parts: string[]) => parts.join('/'),
					async mkdir(path) {
						events.push('mkdir:' + path);
					},
					async readdir() {
						return [...files.keys(), 'Unreadable' + extension];
					},
					async readFileRaw(path) {
						const content = files.get(path.split('/').at(-1)!);
						if (content === undefined) throw new Error('unreadable');
						return new TextEncoder().encode(content);
					},
					async deleteFile(path) {
						events.push('delete:' + path);
					},
					async writeFileRaw(path) {
						events.push('write:' + path);
						throw new Error('write failed');
					},
				},
			}),
			{ message: 'write failed' },
		);
		t.deepEqual(events, [
			'mkdir:generated',
			'mkdir:generated/Demo',
			'delete:generated/Demo/Stale' + extension,
			'write:generated/Demo/UI_Main' + extension,
		]);
	}
});

test('CodegenEmitter registry supports shared TS variants, multi-file C++ emitters, extraReservedKeywords, and projectType overrides', async (t) => {
	t.is(BUILTIN_CODEGEN_EMITTERS.length, 7);
	t.is(resolveCodegenEmitter(ProjectType.Unity, '')?.id, 'unity-csharp');
	t.is(resolveCodegenEmitter(ProjectType.Unity, 'custom'), null);
	t.is(resolveCodegenEmitter(ProjectType.LayaBox, '')?.id, 'layabox-typescript');
	t.is(resolveCodegenEmitter(ProjectType.CocosCreator, '')?.id, 'cocoscreator-typescript');
	t.is(resolveCodegenEmitter(ProjectType.ThreeJS, '')?.id, 'threejs-typescript');
	t.is(resolveCodegenEmitter(ProjectType.Egret, '')?.id, 'egret-typescript');
	t.is(resolveCodegenEmitter(ProjectType.Cocos2dx, '')?.id, 'cocos2dx-cpp');
	t.is(resolveCodegenEmitter(ProjectType.Cocos2dx, 'custom'), null);
	t.is(resolveCodegenEmitter(ProjectType.Unreal, '')?.id, 'unreal-cpp');
	t.is(resolveCodegenEmitter(ProjectType.Unreal, 'custom'), null);
	t.is(resolveCodegenEmitter(ProjectType.Pixi, ''), null);
	t.true(CPP_RESERVED_KEYWORDS.has('template'));
	t.true(CPP_RESERVED_KEYWORDS.has('nullptr'));

	// 1. Shared TypeScript factory supports custom runtimeNamespace, binderMethod, castStyle: 'as', and runtimeImport.
	const egretStyleEmitter = createFguiTypescriptCodegenEmitter({
		id: 'egret-style-ts',
		projectTypes: [ProjectType.Egret],
		runtimeNamespace: 'fairygui',
		binderMethod: 'setPackageItemExtension',
		runtimeImport: 'import * as fairygui from "fairygui-egret";',
		castStyle: 'as',
	});
	t.is(resolveCodegenEmitter(ProjectType.Egret, '', [egretStyleEmitter])?.id, 'egret-style-ts');

	const tsDoc = new Document();
	tsDoc
		.getRoot()
		.setProjectType(ProjectType.Unity)
		.setSettings({ publish: { codeGeneration: { codePath: 'generated' } } });
	const tsPkg = tsDoc.createPackage('Hud').setId('hudpkg01').setGenCode(true);
	tsPkg.addResource(
		tsDoc
			.createComponent('Main')
			.setId('cmp00001')
			.setExported(true)
			.addChild(tsDoc.createGTextField('label').setId('n0')),
	);
	const tsWrites = new Map<string, string>();
	await publishCodeGeneration(tsDoc, {
		packages: [tsPkg],
		projectType: ProjectType.Egret,
		emitters: [egretStyleEmitter],
		fs: {
			join: (...parts) => parts.join('/'),
			async mkdir() {},
			async writeFileRaw(file, bytes) {
				tsWrites.set(file, new TextDecoder().decode(bytes));
			},
		},
	});
	t.is(tsDoc.getRoot().getProjectType(), ProjectType.Unity, 'projectType override does not mutate Document');
	const tsMain = tsWrites.get('generated/Hud/UI_Main.ts') ?? '';
	t.true(tsMain.includes('import * as fairygui from "fairygui-egret";'));
	t.true(tsMain.includes('extends fairygui.GComponent'));
	t.true(tsMain.includes('this.getChildAt(0) as fairygui.GTextField;'));
	t.true(tsMain.includes(') as UI_Main;'));
	const tsBinder = tsWrites.get('generated/Hud/HudBinder.ts') ?? '';
	t.true(tsBinder.includes('fairygui.UIObjectFactory.setPackageItemExtension(UI_Main.URL, UI_Main);'));

	// 2. Custom multi-file emitter exercises cleanupExtensions, custom generatedMark, namespaceSeparator, and extraReservedKeywords.
	const cppMark = '// AUTO-GENERATED C++';
	const cppEmitter: CodegenEmitter = {
		id: 'custom-cpp',
		matches: (projectType) => projectType === ProjectType.Cocos2dx,
		cleanupExtensions: ['.h', '.cpp'],
		generatedMark: cppMark,
		namespaceSeparator: '::',
		extraReservedKeywords: new Set(['template']),
		*renderPackage(classes, plan) {
			for (const cls of classes) {
				const fields = cls.members.map((member) => member.name).join(',');
				yield {
					name: `${cls.encodedClassName}.h`,
					content: `${cppMark}\nnamespace ${plan.packageNamespace} { /* ${fields} */ }\n`,
				};
				yield {
					name: `${cls.encodedClassName}.cpp`,
					content: `${cppMark}\n// impl ${cls.encodedClassName}\n`,
				};
			}
		},
	};

	const cppDoc = new Document();
	cppDoc
		.getRoot()
		.setProjectType(ProjectType.Cocos2dx)
		.setSettings({
			publish: {
				codeGeneration: {
					codePath: 'generated',
					packageName: 'Game.UI',
					memberNamePrefix: '',
				},
			},
		});
	const cppPkg = cppDoc.createPackage('Bag').setId('bagpkg01').setGenCode(true);
	cppPkg.addResource(
		cppDoc
			.createComponent('Panel')
			.setId('cmp00001')
			.setExported(true)
			.addChild(cppDoc.createGTextField('template').setId('n0')),
	);

	// Base Unity/TS keyword set does NOT treat `template` as reserved unless an emitter opts in.
	const baseClasses = buildCodegenClasses(cppDoc, cppPkg, {
		...createPlan(),
		settings: { ...createPlan().settings, memberNamePrefix: '' },
	});
	t.is(baseClasses[0]?.members[0]?.name, 'template');

	const existingFiles = new Map<string, string>([
		['Old.h', `${cppMark}\nold header`],
		['Old.cpp', `${cppMark}\nold source`],
		['Keep.h', '// handwritten header'],
		['Keep.ts', `${cppMark}\nunrelated extension`],
	]);
	const deleted: string[] = [];
	const cppWrites = new Map<string, string>();
	await publishCodeGeneration(cppDoc, {
		packages: [cppPkg],
		emitters: [cppEmitter],
		fs: {
			join: (...parts) => parts.join('/'),
			async mkdir() {},
			async readdir() {
				return [...existingFiles.keys()];
			},
			async readFileRaw(filePath) {
				return new TextEncoder().encode(existingFiles.get(filePath.split('/').at(-1)!) ?? '');
			},
			async deleteFile(filePath) {
				deleted.push(filePath);
			},
			async writeFileRaw(filePath, bytes) {
				cppWrites.set(filePath, new TextDecoder().decode(bytes));
			},
		},
	});

	t.deepEqual(deleted.sort(), ['generated/Bag/Old.cpp', 'generated/Bag/Old.h']);
	t.deepEqual([...cppWrites.keys()].sort(), ['generated/Bag/UI_Panel.cpp', 'generated/Bag/UI_Panel.h']);
	const header = cppWrites.get('generated/Bag/UI_Panel.h') ?? '';
	t.true(header.includes('namespace Game::UI::Bag'));
	t.true(header.includes('/* _template */'), 'emitter extraReservedKeywords prefixes C++ keyword');
});

test('built-in Cocos2dx and Unreal C++ emitters generate .h/.cpp pairs, honor C++ keywords, and clean stale files', async (t) => {
	const buildSampleDoc = (projectType: ProjectType, getMemberByName: boolean) => {
		const doc = new Document();
		doc.getRoot()
			.setProjectType(projectType)
			.setSettings({
				publish: {
					codeGeneration: {
						codePath: 'generated',
						packageName: 'Game.UI',
						classNamePrefix: projectType === ProjectType.Unreal ? '' : 'UI_',
						memberNamePrefix: '',
						getMemberByName,
					},
				},
			});
		const pkg = doc.createPackage('Bag').setId('bagpkg01').setGenCode(true);
		const itemComp = doc
			.createComponent('SlotItem')
			.setId('cmp00001')
			.setExported(true)
			.addChild(doc.createGImage('icon').setId('n0'));
		const mainComp = doc.createComponent('BagWin').setId('cmp00002').setExported(true);
		mainComp.addController(doc.createController('page'));
		mainComp.addTransition(doc.createTransition('open'));
		mainComp.addChild(doc.createGComponent('slot').setId('n0').setSrc('cmp00001'));
		mainComp.addChild(doc.createGLoader3D('hero').setId('n1'));
		mainComp.addChild(doc.createGTextField('template').setId('n2'));
		pkg.addResource(itemComp);
		pkg.addResource(mainComp);
		return { doc, pkg };
	};

	// 1. Cocos2dx C++ emitter: C++11 nested namespaces, header guards, GLoader3D.h include, CREATE_FUNC, GController, and .h/.cpp cleanup.
	const { doc: c2Doc, pkg: c2Pkg } = buildSampleDoc(ProjectType.Cocos2dx, true);
	const c2Existing = new Map<string, string>([
		['Stale.h', `${AUTO_GENERATED_CODE_MARK}\n// old`],
		['Stale.cpp', `${AUTO_GENERATED_CODE_MARK}\n// old`],
		['Manual.h', '// handwritten'],
		['Unrelated.ts', `${AUTO_GENERATED_CODE_MARK}\n// ts`],
	]);
	const c2Deleted: string[] = [];
	const c2Writes = new Map<string, string>();
	await publishCodeGeneration(c2Doc, {
		packages: [c2Pkg],
		fs: {
			join: (...parts) => parts.join('/'),
			async mkdir() {},
			async readdir() {
				return [...c2Existing.keys()];
			},
			async readFileRaw(filePath) {
				return new TextEncoder().encode(c2Existing.get(filePath.split('/').at(-1)!) ?? '');
			},
			async deleteFile(filePath) {
				c2Deleted.push(filePath);
			},
			async writeFileRaw(filePath, bytes) {
				c2Writes.set(filePath, new TextDecoder().decode(bytes));
			},
		},
	});

	t.deepEqual(c2Deleted.sort(), ['generated/Bag/Stale.cpp', 'generated/Bag/Stale.h']);
	t.deepEqual([...c2Writes.keys()].sort(), [
		'generated/Bag/BagBinder.cpp',
		'generated/Bag/BagBinder.h',
		'generated/Bag/UI_BagWin.cpp',
		'generated/Bag/UI_BagWin.h',
		'generated/Bag/UI_SlotItem.cpp',
		'generated/Bag/UI_SlotItem.h',
	]);

	const c2WinH = c2Writes.get('generated/Bag/UI_BagWin.h')!;
	t.true(c2WinH.startsWith(AUTO_GENERATED_CODE_MARK));
	t.true(c2WinH.includes('#ifndef __GAME_UI_BAG_UI_BAGWIN_H__'));
	t.true(c2WinH.includes('#include "FairyGUI.h"'));
	t.true(c2WinH.includes('#include "GLoader3D.h"'), 'includes GLoader3D.h when GLoader3D is referenced');
	t.true(c2WinH.includes('namespace Game {\nnamespace UI {\nnamespace Bag {'));
	t.true(c2WinH.includes('class UI_SlotItem;'), 'forward-declares same-package component member');
	t.true(c2WinH.includes('CREATE_FUNC(UI_BagWin);'));
	t.true(c2WinH.includes('fairygui::GController* page;'));
	t.true(c2WinH.includes('UI_SlotItem* slot;'));
	t.true(c2WinH.includes('fairygui::GLoader3D* hero;'));
	t.true(c2WinH.includes('fairygui::GTextField* _template;'), 'C++ reserved keyword is escaped');
	t.true(c2WinH.includes('fairygui::Transition* open;'));

	const c2SlotH = c2Writes.get('generated/Bag/UI_SlotItem.h')!;
	t.false(c2SlotH.includes('#include "GLoader3D.h"'), 'omits GLoader3D.h when unused');

	const c2WinCpp = c2Writes.get('generated/Bag/UI_BagWin.cpp')!;
	t.true(c2WinCpp.includes('#include "UI_BagWin.h"'));
	t.true(c2WinCpp.includes('#include "UI_SlotItem.h"'));
	t.true(c2WinCpp.includes('const std::string UI_BagWin::URL = "ui://bagpkg01cmp00002";'));
	t.true(c2WinCpp.includes('dynamic_cast<UI_BagWin*>(fairygui::UIPackage::createObject("Bag", "BagWin"))'));
	t.true(c2WinCpp.includes('fairygui::GComponent::onConstruct();'));
	t.true(c2WinCpp.includes('this->page = getController("page");'));
	t.true(c2WinCpp.includes('this->slot = dynamic_cast<UI_SlotItem*>(getChild("slot"));'));
	t.true(c2WinCpp.includes('this->_template = dynamic_cast<fairygui::GTextField*>(getChild("template"));'));
	t.true(c2WinCpp.includes('this->open = getTransition("open");'));

	const c2BinderCpp = c2Writes.get('generated/Bag/BagBinder.cpp')!;
	t.true(
		c2BinderCpp.includes(
			'fairygui::UIObjectFactory::setPackageItemExtension(UI_BagWin::URL, []() { return UI_BagWin::create(); });',
		),
	);

	// 2. Unreal C++ emitter: UHT UCLASS/GENERATED_BODY, U-prefix, .generated.h last #include, no namespace, F-prefixed binder.
	const { doc: ueDoc, pkg: uePkg } = buildSampleDoc(ProjectType.Unreal, false);
	const ueWrites = new Map<string, string>();
	await publishCodeGeneration(ueDoc, {
		packages: [uePkg],
		fs: {
			join: (...parts) => parts.join('/'),
			async mkdir() {},
			async writeFileRaw(filePath, bytes) {
				ueWrites.set(filePath, new TextDecoder().decode(bytes));
			},
		},
	});

	t.deepEqual([...ueWrites.keys()].sort(), [
		'generated/Bag/BagBinder.cpp',
		'generated/Bag/BagBinder.h',
		'generated/Bag/BagWin.cpp',
		'generated/Bag/BagWin.h',
		'generated/Bag/SlotItem.cpp',
		'generated/Bag/SlotItem.h',
	]);

	const ueWinH = ueWrites.get('generated/Bag/BagWin.h')!;
	t.true(ueWinH.startsWith(AUTO_GENERATED_CODE_MARK));
	t.true(ueWinH.includes('#pragma once'));
	t.false(ueWinH.includes('namespace '), 'Unreal UCLASS headers must not wrap classes in C++ namespaces');
	const ueIncludeLines = ueWinH.split('\n').filter((line) => line.startsWith('#include '));
	t.is(ueIncludeLines.at(-1), '#include "BagWin.generated.h"', 'UHT .generated.h is the final #include');
	t.true(ueWinH.includes('class USlotItem;'));
	t.true(ueWinH.includes('UCLASS(BlueprintType)\nclass UBagWin : public UGComponent'));
	t.true(ueWinH.includes('GENERATED_BODY()'));
	t.true(ueWinH.includes('static const FString URL;'));
	t.true(ueWinH.includes('static UBagWin* CreateInstance(UObject* WorldContextObject);'));
	t.true(ueWinH.includes('UPROPERTY(Transient)\n\tUGController* page;'));
	t.true(ueWinH.includes('UPROPERTY(Transient)\n\tUSlotItem* slot;'));
	t.true(ueWinH.includes('UPROPERTY(Transient)\n\tUGLoader3D* hero;'));
	t.true(ueWinH.includes('UPROPERTY(Transient)\n\tUGTextField* _template;'));
	t.true(ueWinH.includes('UPROPERTY(Transient)\n\tUTransition* open;'));
	t.true(ueWinH.includes('virtual void OnConstruct() override;'));

	const ueWinCpp = ueWrites.get('generated/Bag/BagWin.cpp')!;
	t.true(ueWinCpp.includes('#include "BagWin.h"'));
	t.true(ueWinCpp.includes('#include "SlotItem.h"'));
	t.true(ueWinCpp.includes('const FString UBagWin::URL = TEXT("ui://bagpkg01cmp00002");'));
	t.true(
		ueWinCpp.includes(
			'return Cast<UBagWin>(UUIPackage::CreateObject(TEXT("Bag"), TEXT("BagWin"), WorldContextObject));',
		),
	);
	t.true(ueWinCpp.includes('Super::OnConstruct();'));
	t.true(ueWinCpp.includes('page = GetControllerAt(0);'));
	t.true(ueWinCpp.includes('slot = Cast<USlotItem>(GetChildAt(0));'));
	t.true(ueWinCpp.includes('_template = Cast<UGTextField>(GetChildAt(2));'));
	t.true(ueWinCpp.includes('open = GetTransitionAt(0);'));

	const ueBinderH = ueWrites.get('generated/Bag/BagBinder.h')!;
	t.true(ueBinderH.includes('class FBagBinder'));
	t.true(ueBinderH.includes('static void BindAll();'));
	const ueBinderCpp = ueWrites.get('generated/Bag/BagBinder.cpp')!;
	t.true(ueBinderCpp.includes('FUIObjectFactory::SetExtension(UBagWin::URL, UBagWin::StaticClass());'));
	t.true(ueBinderCpp.includes('FUIObjectFactory::SetExtension(USlotItem::URL, USlotItem::StaticClass());'));
});
