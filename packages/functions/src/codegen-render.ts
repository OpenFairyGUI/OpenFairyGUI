import {
	AUTO_GENERATED_CODE_MARK,
	FGUI_TYPESCRIPT_BINDER_TEMPLATE,
	FGUI_TYPESCRIPT_COMPONENT_TEMPLATE,
	FGUI_TYPESCRIPT_NAMESPACE_BINDER_TEMPLATE,
	FGUI_TYPESCRIPT_NAMESPACE_COMPONENT_TEMPLATE,
	UNITY_BINDER_TEMPLATE,
	UNITY_COMPONENT_TEMPLATE,
} from './codegen-templates.js';
import type { CodegenClass, CodegenMember } from './codegen-model.js';
import type { ResolvedPackageCodegenPlan } from './codegen-settings.js';

export interface FguiTypescriptRenderVariant {
	readonly binderMethod: string;
	readonly runtimeNamespace: string;
	readonly runtimeImport: string;
	readonly castStyle?: 'angle-any' | 'as';
	/** Emit ES modules (`export default class`, default) or ambient TypeScript `namespace` blocks (used by Egret). */
	readonly moduleStyle?: 'esm' | 'namespace';
	readonly generatedMark?: string;
}

const FGUI_TYPESCRIPT_RUNTIME_TYPES = new Set([
	'Controller',
	'GButton',
	'GComboBox',
	'GComponent',
	'GGraph',
	'GGroup',
	'GImage',
	'GLabel',
	'GList',
	'GLoader',
	'GLoader3D',
	'GMovieClip',
	'GProgressBar',
	'GRichTextField',
	'GScrollBar',
	'GSlider',
	'GSwfObject',
	'GTextField',
	'GTextInput',
	'GTree',
	'Transition',
]);

export function* renderUnityCodegenFiles(
	classes: readonly CodegenClass[],
	plan: ResolvedPackageCodegenPlan,
	generatedMark = AUTO_GENERATED_CODE_MARK,
): Generator<{ name: string; content: string }> {
	for (const classInfo of classes) {
		yield {
			name: `${classInfo.encodedClassName}.cs`,
			content: renderUnityComponentClass(classInfo, plan, generatedMark),
		};
	}
	yield {
		name: `${plan.binderClassName}.cs`,
		content: renderUnityBinder(classes, plan, generatedMark),
	};
}

export function* renderFguiTypescriptCodegenFiles(
	classes: readonly CodegenClass[],
	plan: ResolvedPackageCodegenPlan,
	variant: FguiTypescriptRenderVariant,
): Generator<{ name: string; content: string }> {
	for (const classInfo of classes) {
		yield {
			name: `${classInfo.encodedClassName}.ts`,
			content: renderFguiTypescriptComponentClass(classInfo, plan, variant),
		};
	}
	yield {
		name: `${plan.binderClassName}.ts`,
		content: renderFguiTypescriptBinder(classes, plan, variant),
	};
}

function renderUnityComponentClass(
	classInfo: CodegenClass,
	plan: ResolvedPackageCodegenPlan,
	generatedMark: string,
): string {
	const variableLines = classInfo.members
		.filter((member) => !member.ignored)
		.map((member) => `\t\tpublic ${member.type} ${member.name};`)
		.join('\n');
	const contentLines = classInfo.members
		.map((member) => renderMemberAssignment(member, plan.settings.getMemberByName))
		.filter((line): line is string => Boolean(line))
		.join('\n');

	return renderTemplate(UNITY_COMPONENT_TEMPLATE, {
		assignmentLines: contentLines ? `${contentLines}\n` : '',
		className: classInfo.encodedClassName,
		componentName: escapeCSharpString(classInfo.className),
		componentType: classInfo.componentType,
		generatedMark,
		namespaceName: plan.packageNamespace,
		packageName: escapeCSharpString(classInfo.packageName),
		url: escapeCSharpString(classInfo.url),
		variableLines: variableLines ? `${variableLines}\n` : '',
	});
}

function renderUnityBinder(
	classes: readonly CodegenClass[],
	plan: ResolvedPackageCodegenPlan,
	generatedMark: string,
): string {
	const bindLines = classes
		.map(
			(classInfo) =>
				`\t\t\tUIObjectFactory.SetPackageItemExtension(${classInfo.encodedClassName}.URL, typeof(${classInfo.encodedClassName}));`,
		)
		.join('\n');

	return renderTemplate(UNITY_BINDER_TEMPLATE, {
		binderClassName: plan.binderClassName,
		bindLines: bindLines ? `${bindLines}\n` : '',
		generatedMark,
		namespaceName: plan.packageNamespace,
	});
}

function renderFguiTypescriptComponentClass(
	classInfo: CodegenClass,
	plan: ResolvedPackageCodegenPlan,
	variant: FguiTypescriptRenderVariant,
): string {
	const isNamespace = variant.moduleStyle === 'namespace';
	const fieldIndent = isNamespace ? '\t\t' : '\t';
	const bodyIndent = isNamespace ? '\t\t\t' : '\t\t';
	const variableLines = classInfo.members
		.filter((member) => !member.ignored)
		.map((member) => `${fieldIndent}public ${member.name}:${translateFguiTypescriptType(member.type, variant)};`)
		.join('\n');
	const assignmentLines = classInfo.members
		.map((member) =>
			renderFguiTypescriptMemberAssignment(member, plan.settings.getMemberByName, variant, bodyIndent),
		)
		.filter((line): line is string => Boolean(line))
		.join('\n');
	const generatedMark = variant.generatedMark ?? AUTO_GENERATED_CODE_MARK;
	const createExpression = `${variant.runtimeNamespace}.UIPackage.createObject("${escapeTypeScriptString(classInfo.packageName)}","${escapeTypeScriptString(classInfo.componentName)}")`;
	const createInstanceReturn =
		variant.castStyle === 'as'
			? `(${createExpression}) as ${classInfo.encodedClassName}`
			: `<${classInfo.encodedClassName}><any>(${createExpression})`;

	if (isNamespace) {
		return renderTemplate(FGUI_TYPESCRIPT_NAMESPACE_COMPONENT_TEMPLATE, {
			assignmentLines: assignmentLines ? `${assignmentLines}\n` : '',
			className: classInfo.encodedClassName,
			componentType: translateFguiTypescriptType(classInfo.componentType, variant),
			createInstanceReturn,
			generatedMark,
			namespaceName: plan.packageNamespace,
			url: escapeTypeScriptString(classInfo.url),
			variableLines: variableLines ? `${variableLines}\n` : '',
		});
	}

	const importLines = collectFguiTypescriptImports(classInfo, variant);

	return renderTemplate(FGUI_TYPESCRIPT_COMPONENT_TEMPLATE, {
		assignmentLines: assignmentLines ? `${assignmentLines}\n` : '',
		className: classInfo.encodedClassName,
		componentType: translateFguiTypescriptType(classInfo.componentType, variant),
		createInstanceReturn,
		generatedMark,
		importLines,
		url: escapeTypeScriptString(classInfo.url),
		variableLines: variableLines ? `${variableLines}\n` : '',
	});
}

function renderFguiTypescriptBinder(
	classes: readonly CodegenClass[],
	plan: ResolvedPackageCodegenPlan,
	variant: FguiTypescriptRenderVariant,
): string {
	const isNamespace = variant.moduleStyle === 'namespace';
	const bindIndent = isNamespace ? '\t\t\t' : '\t\t';
	const bindLines = classes
		.map(
			(classInfo) =>
				`${bindIndent}${variant.runtimeNamespace}.UIObjectFactory.${variant.binderMethod}(${classInfo.encodedClassName}.URL, ${classInfo.encodedClassName});`,
		)
		.join('\n');

	if (isNamespace) {
		return renderTemplate(FGUI_TYPESCRIPT_NAMESPACE_BINDER_TEMPLATE, {
			binderClassName: plan.binderClassName,
			bindLines: bindLines ? `${bindLines}\n` : '',
			generatedMark: variant.generatedMark ?? AUTO_GENERATED_CODE_MARK,
			namespaceName: plan.packageNamespace,
		});
	}

	const classImports = classes
		.map((classInfo) => `import ${classInfo.encodedClassName} from "./${classInfo.encodedClassName}";`)
		.join('\n');
	const importLines = [variant.runtimeImport, classImports].filter(Boolean).join('\n');

	return renderTemplate(FGUI_TYPESCRIPT_BINDER_TEMPLATE, {
		binderClassName: plan.binderClassName,
		bindLines: bindLines ? `${bindLines}\n` : '',
		generatedMark: variant.generatedMark ?? AUTO_GENERATED_CODE_MARK,
		importLines: importLines ? `${importLines}\n\n` : '',
	});
}

function renderMemberAssignment(member: CodegenMember, getMemberByName: boolean): string | null {
	if (member.ignored) return null;
	if (member.type === 'Controller') {
		return getMemberByName
			? `\t\t\t${member.name} = this.GetController("${escapeCSharpString(member.originalName)}");`
			: `\t\t\t${member.name} = this.GetControllerAt(${member.index});`;
	}
	if (member.type === 'Transition') {
		return getMemberByName
			? `\t\t\t${member.name} = this.GetTransition("${escapeCSharpString(member.originalName)}");`
			: `\t\t\t${member.name} = this.GetTransitionAt(${member.index});`;
	}
	return getMemberByName
		? `\t\t\t${member.name} = (${member.type})this.GetChild("${escapeCSharpString(member.originalName)}");`
		: `\t\t\t${member.name} = (${member.type})this.GetChildAt(${member.index});`;
}

function renderFguiTypescriptMemberAssignment(
	member: CodegenMember,
	getMemberByName: boolean,
	variant: FguiTypescriptRenderVariant,
	indent = '\t\t',
): string | null {
	if (member.ignored) return null;
	if (member.type === 'Controller') {
		return getMemberByName
			? `${indent}this.${member.name} = this.getController("${escapeTypeScriptString(member.originalName)}");`
			: `${indent}this.${member.name} = this.getControllerAt(${member.index});`;
	}
	if (member.type === 'Transition') {
		return getMemberByName
			? `${indent}this.${member.name} = this.getTransition("${escapeTypeScriptString(member.originalName)}");`
			: `${indent}this.${member.name} = this.getTransitionAt(${member.index});`;
	}
	const translatedType = translateFguiTypescriptType(member.type, variant);
	const childCall = getMemberByName
		? `this.getChild("${escapeTypeScriptString(member.originalName)}")`
		: `this.getChildAt(${member.index})`;
	if (variant.castStyle === 'as') {
		return `${indent}this.${member.name} = ${childCall} as ${translatedType};`;
	}
	return `${indent}this.${member.name} = <${translatedType}><any>(${childCall});`;
}

function collectFguiTypescriptImports(classInfo: CodegenClass, variant: FguiTypescriptRenderVariant): string {
	const imports = new Set<string>();
	if (variant.runtimeImport) imports.add(variant.runtimeImport);
	for (const member of classInfo.members) {
		if (member.ignored) continue;
		const translated = translateFguiTypescriptType(member.type, variant);
		if (!translated.includes('.') && translated !== classInfo.encodedClassName) {
			imports.add(`import ${translated} from "./${translated}";`);
		}
	}
	return imports.size > 0 ? `${[...imports].sort().join('\n')}\n\n` : '';
}

function translateFguiTypescriptType(typeName: string, variant: FguiTypescriptRenderVariant): string {
	if (FGUI_TYPESCRIPT_RUNTIME_TYPES.has(typeName)) {
		return `${variant.runtimeNamespace}.${typeName}`;
	}
	return typeName;
}

function renderTemplate(template: string, data: Record<string, string>): string {
	return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => (Object.hasOwn(data, key) ? data[key]! : match));
}

function escapeCSharpString(value: string): string {
	return value
		.replace(/\\/g, '\\\\')
		.replace(/"/g, '\\"')
		.replace(/\r/g, '\\r')
		.replace(/\n/g, '\\n')
		.replace(/\t/g, '\\t')
		.replace(/\0/g, '\\0')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}

function escapeTypeScriptString(value: string): string {
	return value
		.replace(/\\/g, '\\\\')
		.replace(/"/g, '\\"')
		.replace(/\r/g, '\\r')
		.replace(/\n/g, '\\n')
		.replace(/\t/g, '\\t')
		.replace(/\0/g, '\\0')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}
