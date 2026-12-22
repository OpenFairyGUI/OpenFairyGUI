import type { CodegenClass, CodegenMember } from './codegen-model.js';
import type { ResolvedPackageCodegenPlan } from './codegen-settings.js';
import { AUTO_GENERATED_CODE_MARK } from './codegen-templates.js';

/**
 * C++-specific reserved keywords merged with the base codegen reserved set when normalizing
 * member identifiers for Cocos2d-x, Unreal, and custom C++ emitters.
 */
export const CPP_RESERVED_KEYWORDS: ReadonlySet<string> = new Set([
	'alignas',
	'alignof',
	'and',
	'and_eq',
	'asm',
	'auto',
	'bitand',
	'bitor',
	'char8_t',
	'char16_t',
	'char32_t',
	'compl',
	'concept',
	'consteval',
	'constexpr',
	'constinit',
	'const_cast',
	'co_await',
	'co_return',
	'co_yield',
	'decltype',
	'dynamic_cast',
	'friend',
	'inline',
	'mutable',
	'noexcept',
	'not',
	'not_eq',
	'nullptr',
	'or',
	'or_eq',
	'register',
	'reinterpret_cast',
	'requires',
	'signed',
	'static_assert',
	'static_cast',
	'template',
	'thread_local',
	'typedef',
	'typeid',
	'typename',
	'union',
	'unsigned',
	'wchar_t',
	'xor',
	'xor_eq',
]);

const COCOS2DX_RUNTIME_TYPES = new Map<string, string>([
	['Controller', 'fairygui::GController'],
	['GButton', 'fairygui::GButton'],
	['GComboBox', 'fairygui::GComboBox'],
	['GComponent', 'fairygui::GComponent'],
	['GGraph', 'fairygui::GGraph'],
	['GGroup', 'fairygui::GGroup'],
	['GImage', 'fairygui::GImage'],
	['GLabel', 'fairygui::GLabel'],
	['GList', 'fairygui::GList'],
	['GLoader', 'fairygui::GLoader'],
	['GLoader3D', 'fairygui::GLoader3D'],
	['GMovieClip', 'fairygui::GMovieClip'],
	['GObject', 'fairygui::GObject'],
	['GProgressBar', 'fairygui::GProgressBar'],
	['GRichTextField', 'fairygui::GRichTextField'],
	['GScrollBar', 'fairygui::GScrollBar'],
	['GSlider', 'fairygui::GSlider'],
	['GSwfObject', 'fairygui::GObject'],
	['GTextField', 'fairygui::GTextField'],
	['GTextInput', 'fairygui::GTextInput'],
	['GTree', 'fairygui::GTree'],
	['Transition', 'fairygui::Transition'],
]);

const UNREAL_RUNTIME_TYPES = new Map<string, string>([
	['Controller', 'UGController'],
	['GButton', 'UGButton'],
	['GComboBox', 'UGComboBox'],
	['GComponent', 'UGComponent'],
	['GGraph', 'UGGraph'],
	['GGroup', 'UGGroup'],
	['GImage', 'UGImage'],
	['GLabel', 'UGLabel'],
	['GList', 'UGList'],
	['GLoader', 'UGLoader'],
	['GLoader3D', 'UGLoader3D'],
	['GMovieClip', 'UGMovieClip'],
	['GObject', 'UGObject'],
	['GProgressBar', 'UGProgressBar'],
	['GRichTextField', 'UGRichTextField'],
	['GScrollBar', 'UGScrollBar'],
	['GSlider', 'UGSlider'],
	['GSwfObject', 'UGObject'],
	['GTextField', 'UGTextField'],
	['GTextInput', 'UGTextInput'],
	['GTree', 'UGTree'],
	['Transition', 'UTransition'],
]);

export function* renderCocos2dxCppCodegenFiles(
	classes: readonly CodegenClass[],
	plan: ResolvedPackageCodegenPlan,
	generatedMark = AUTO_GENERATED_CODE_MARK,
): Generator<{ name: string; content: string }> {
	const localClassNames = new Set(classes.map((classInfo) => classInfo.encodedClassName));
	for (const classInfo of classes) {
		yield {
			name: `${classInfo.encodedClassName}.h`,
			content: renderCocos2dxHeader(classInfo, plan, localClassNames, generatedMark),
		};
		yield {
			name: `${classInfo.encodedClassName}.cpp`,
			content: renderCocos2dxSource(classInfo, plan, localClassNames, generatedMark),
		};
	}
	yield {
		name: `${plan.binderClassName}.h`,
		content: renderCocos2dxBinderHeader(plan, generatedMark),
	};
	yield {
		name: `${plan.binderClassName}.cpp`,
		content: renderCocos2dxBinderSource(classes, plan, generatedMark),
	};
}

export function* renderUnrealCppCodegenFiles(
	classes: readonly CodegenClass[],
	plan: ResolvedPackageCodegenPlan,
	generatedMark = AUTO_GENERATED_CODE_MARK,
): Generator<{ name: string; content: string }> {
	const localClassNames = new Set(classes.map((classInfo) => classInfo.encodedClassName));
	for (const classInfo of classes) {
		yield {
			name: `${classInfo.encodedClassName}.h`,
			content: renderUnrealHeader(classInfo, localClassNames, generatedMark),
		};
		yield {
			name: `${classInfo.encodedClassName}.cpp`,
			content: renderUnrealSource(classInfo, plan, localClassNames, generatedMark),
		};
	}
	yield {
		name: `${plan.binderClassName}.h`,
		content: renderUnrealBinderHeader(plan, generatedMark),
	};
	yield {
		name: `${plan.binderClassName}.cpp`,
		content: renderUnrealBinderSource(classes, plan, generatedMark),
	};
}

function renderCocos2dxHeader(
	classInfo: CodegenClass,
	plan: ResolvedPackageCodegenPlan,
	localClassNames: ReadonlySet<string>,
	generatedMark: string,
): string {
	const guard = buildHeaderGuard(plan.packageNamespace, classInfo.encodedClassName);
	const includes = ['#include "FairyGUI.h"'];
	if (usesLoader3D(classInfo)) {
		includes.push('#include "GLoader3D.h"');
	}
	if (localClassNames.has(classInfo.componentType) && classInfo.componentType !== classInfo.encodedClassName) {
		includes.push(`#include "${classInfo.componentType}.h"`);
	}

	const forwardDecls = collectLocalMemberClassNames(classInfo, localClassNames)
		.filter((name) => name !== classInfo.componentType)
		.map((name) => `class ${name};`);
	const memberLines = classInfo.members
		.filter((member) => !member.ignored)
		.map((member) => `\t${translateCocos2dxType(member.type)}* ${member.name};`);

	const bodyLines: string[] = [];
	if (forwardDecls.length > 0) {
		bodyLines.push(...forwardDecls, '');
	}
	bodyLines.push(
		`class ${classInfo.encodedClassName} : public ${translateCocos2dxType(classInfo.componentType)}`,
		'{',
		'public:',
		'\tstatic const std::string URL;',
		'',
		`\tstatic ${classInfo.encodedClassName}* createInstance();`,
		`\tCREATE_FUNC(${classInfo.encodedClassName});`,
	);
	if (memberLines.length > 0) {
		bodyLines.push('', ...memberLines);
	}
	bodyLines.push('', 'protected:', '\tvirtual void onConstruct() override;', '};');

	return `${generatedMark}\n\n#ifndef ${guard}\n#define ${guard}\n\n${includes.join('\n')}\n\n${wrapCppNamespaces(plan.packageNamespace, bodyLines.join('\n'))}\n\n#endif\n`;
}

function renderCocos2dxSource(
	classInfo: CodegenClass,
	plan: ResolvedPackageCodegenPlan,
	localClassNames: ReadonlySet<string>,
	generatedMark: string,
): string {
	const includes = [`#include "${classInfo.encodedClassName}.h"`];
	for (const localName of collectLocalMemberClassNames(classInfo, localClassNames)) {
		includes.push(`#include "${localName}.h"`);
	}
	const baseType = translateCocos2dxType(classInfo.componentType);
	const assignmentLines = classInfo.members
		.map((member) => renderCocos2dxMemberAssignment(member, plan.settings.getMemberByName))
		.filter((line): line is string => Boolean(line));

	const bodyLines = [
		`const std::string ${classInfo.encodedClassName}::URL = "${escapeCppString(classInfo.url)}";`,
		'',
		`${classInfo.encodedClassName}* ${classInfo.encodedClassName}::createInstance()`,
		'{',
		`\treturn dynamic_cast<${classInfo.encodedClassName}*>(fairygui::UIPackage::createObject("${escapeCppString(classInfo.packageName)}", "${escapeCppString(classInfo.componentName)}"));`,
		'}',
		'',
		`void ${classInfo.encodedClassName}::onConstruct()`,
		'{',
		`\t${baseType}::onConstruct();`,
		...assignmentLines,
		'}',
	];

	return `${generatedMark}\n\n${includes.join('\n')}\n\n${wrapCppNamespaces(plan.packageNamespace, bodyLines.join('\n'))}\n`;
}

function renderCocos2dxBinderHeader(plan: ResolvedPackageCodegenPlan, generatedMark: string): string {
	const guard = buildHeaderGuard(plan.packageNamespace, plan.binderClassName);
	const body = [`class ${plan.binderClassName}`, '{', 'public:', '\tstatic void bindAll();', '};'].join('\n');
	return `${generatedMark}\n\n#ifndef ${guard}\n#define ${guard}\n\n#include "FairyGUI.h"\n\n${wrapCppNamespaces(plan.packageNamespace, body)}\n\n#endif\n`;
}

function renderCocos2dxBinderSource(
	classes: readonly CodegenClass[],
	plan: ResolvedPackageCodegenPlan,
	generatedMark: string,
): string {
	const includes = [
		`#include "${plan.binderClassName}.h"`,
		...classes.map((classInfo) => `#include "${classInfo.encodedClassName}.h"`),
	];
	const bindLines = classes.map(
		(classInfo) =>
			`\tfairygui::UIObjectFactory::setPackageItemExtension(${classInfo.encodedClassName}::URL, []() { return ${classInfo.encodedClassName}::create(); });`,
	);
	const bodyLines = [`void ${plan.binderClassName}::bindAll()`, '{', ...bindLines, '}'];
	return `${generatedMark}\n\n${includes.join('\n')}\n\n${wrapCppNamespaces(plan.packageNamespace, bodyLines.join('\n'))}\n`;
}

function renderCocos2dxMemberAssignment(member: CodegenMember, getMemberByName: boolean): string | null {
	if (member.ignored) return null;
	if (member.type === 'Controller') {
		return getMemberByName
			? `\tthis->${member.name} = getController("${escapeCppString(member.originalName)}");`
			: `\tthis->${member.name} = getControllerAt(${member.index});`;
	}
	if (member.type === 'Transition') {
		return getMemberByName
			? `\tthis->${member.name} = getTransition("${escapeCppString(member.originalName)}");`
			: `\tthis->${member.name} = getTransitionAt(${member.index});`;
	}
	const translatedType = translateCocos2dxType(member.type);
	const childCall = getMemberByName
		? `getChild("${escapeCppString(member.originalName)}")`
		: `getChildAt(${member.index})`;
	return `\tthis->${member.name} = dynamic_cast<${translatedType}*>(${childCall});`;
}

function renderUnrealHeader(
	classInfo: CodegenClass,
	localClassNames: ReadonlySet<string>,
	generatedMark: string,
): string {
	const unrealClassName = toUnrealUClassName(classInfo.encodedClassName);
	const baseType = translateUnrealType(classInfo.componentType, localClassNames);
	const includes = ['#include "CoreMinimal.h"', '#include "FairyGUI.h"'];
	if (localClassNames.has(classInfo.componentType) && classInfo.componentType !== classInfo.encodedClassName) {
		includes.push(`#include "${classInfo.componentType}.h"`);
	}
	// UHT requires the generated header to be the final #include in the header file.
	includes.push(`#include "${classInfo.encodedClassName}.generated.h"`);

	const forwardDecls = collectLocalMemberClassNames(classInfo, localClassNames)
		.filter((name) => name !== classInfo.componentType)
		.map((name) => `class ${toUnrealUClassName(name)};`);

	const memberBlocks = classInfo.members
		.filter((member) => !member.ignored)
		.map(
			(member) =>
				`\tUPROPERTY(Transient)\n\t${translateUnrealType(member.type, localClassNames)}* ${member.name};`,
		);

	const sections: string[] = [generatedMark, '#pragma once', includes.join('\n')];
	if (forwardDecls.length > 0) {
		sections.push(forwardDecls.join('\n'));
	}

	const classLines = [
		'UCLASS(BlueprintType)',
		`class ${unrealClassName} : public ${baseType}`,
		'{',
		'\tGENERATED_BODY()',
		'',
		'public:',
		'\tstatic const FString URL;',
		'',
		`\tstatic ${unrealClassName}* CreateInstance(UObject* WorldContextObject);`,
	];
	if (memberBlocks.length > 0) {
		classLines.push('', memberBlocks.join('\n\n'));
	}
	classLines.push('', 'protected:', '\tvirtual void OnConstruct() override;', '};');
	sections.push(classLines.join('\n'));

	return `${sections.join('\n\n')}\n`;
}

function renderUnrealSource(
	classInfo: CodegenClass,
	plan: ResolvedPackageCodegenPlan,
	localClassNames: ReadonlySet<string>,
	generatedMark: string,
): string {
	const unrealClassName = toUnrealUClassName(classInfo.encodedClassName);
	const includes = [`#include "${classInfo.encodedClassName}.h"`];
	for (const localName of collectLocalMemberClassNames(classInfo, localClassNames)) {
		includes.push(`#include "${localName}.h"`);
	}
	const assignmentLines = classInfo.members
		.map((member) => renderUnrealMemberAssignment(member, plan.settings.getMemberByName, localClassNames))
		.filter((line): line is string => Boolean(line));

	const bodyLines = [
		`const FString ${unrealClassName}::URL = TEXT("${escapeCppString(classInfo.url)}");`,
		'',
		`${unrealClassName}* ${unrealClassName}::CreateInstance(UObject* WorldContextObject)`,
		'{',
		`\treturn Cast<${unrealClassName}>(UUIPackage::CreateObject(TEXT("${escapeCppString(classInfo.packageName)}"), TEXT("${escapeCppString(classInfo.componentName)}"), WorldContextObject));`,
		'}',
		'',
		`void ${unrealClassName}::OnConstruct()`,
		'{',
		'\tSuper::OnConstruct();',
		...assignmentLines,
		'}',
	];

	return `${generatedMark}\n\n${includes.join('\n')}\n\n${bodyLines.join('\n')}\n`;
}

function renderUnrealBinderHeader(plan: ResolvedPackageCodegenPlan, generatedMark: string): string {
	const unrealBinderName = `F${plan.binderClassName}`;
	return `${generatedMark}\n\n#pragma once\n\n#include "CoreMinimal.h"\n\nclass ${unrealBinderName}\n{\npublic:\n\tstatic void BindAll();\n};\n`;
}

function renderUnrealBinderSource(
	classes: readonly CodegenClass[],
	plan: ResolvedPackageCodegenPlan,
	generatedMark: string,
): string {
	const unrealBinderName = `F${plan.binderClassName}`;
	const includes = [
		`#include "${plan.binderClassName}.h"`,
		'#include "FairyGUI.h"',
		...classes.map((classInfo) => `#include "${classInfo.encodedClassName}.h"`),
	];
	const bindLines = classes.map((classInfo) => {
		const unrealClassName = toUnrealUClassName(classInfo.encodedClassName);
		return `\tFUIObjectFactory::SetExtension(${unrealClassName}::URL, ${unrealClassName}::StaticClass());`;
	});
	return `${generatedMark}\n\n${includes.join('\n')}\n\nvoid ${unrealBinderName}::BindAll()\n{\n${bindLines.join('\n')}${bindLines.length > 0 ? '\n' : ''}}\n`;
}

function renderUnrealMemberAssignment(
	member: CodegenMember,
	getMemberByName: boolean,
	localClassNames: ReadonlySet<string>,
): string | null {
	if (member.ignored) return null;
	if (member.type === 'Controller') {
		return getMemberByName
			? `\t${member.name} = GetController(TEXT("${escapeCppString(member.originalName)}"));`
			: `\t${member.name} = GetControllerAt(${member.index});`;
	}
	if (member.type === 'Transition') {
		return getMemberByName
			? `\t${member.name} = GetTransition(TEXT("${escapeCppString(member.originalName)}"));`
			: `\t${member.name} = GetTransitionAt(${member.index});`;
	}
	const translatedType = translateUnrealType(member.type, localClassNames);
	const childCall = getMemberByName
		? `GetChild(TEXT("${escapeCppString(member.originalName)}"))`
		: `GetChildAt(${member.index})`;
	return `\t${member.name} = Cast<${translatedType}>(${childCall});`;
}

function translateCocos2dxType(typeName: string): string {
	return COCOS2DX_RUNTIME_TYPES.get(typeName) ?? typeName;
}

function translateUnrealType(typeName: string, localClassNames: ReadonlySet<string>): string {
	const runtimeType = UNREAL_RUNTIME_TYPES.get(typeName);
	if (runtimeType) return runtimeType;
	if (localClassNames.has(typeName)) return toUnrealUClassName(typeName);
	return typeName;
}

function toUnrealUClassName(encodedClassName: string): string {
	return `U${encodedClassName}`;
}

function usesLoader3D(classInfo: CodegenClass): boolean {
	if (classInfo.componentType === 'GLoader3D') return true;
	return classInfo.members.some((member) => !member.ignored && member.type === 'GLoader3D');
}

function collectLocalMemberClassNames(classInfo: CodegenClass, localClassNames: ReadonlySet<string>): string[] {
	const referenced = new Set<string>();
	for (const member of classInfo.members) {
		if (member.ignored) continue;
		if (localClassNames.has(member.type) && member.type !== classInfo.encodedClassName) {
			referenced.add(member.type);
		}
	}
	return [...referenced].sort();
}

function wrapCppNamespaces(namespacePath: string, body: string): string {
	const segments = namespacePath
		.split('::')
		.map((segment) => segment.trim())
		.filter(Boolean);
	if (segments.length === 0) return body;
	const openLines = segments.map((segment) => `namespace ${segment} {`).join('\n');
	const closeLines = segments.map(() => '}').join('\n');
	return `${openLines}\n\n${body}\n\n${closeLines}`;
}

function buildHeaderGuard(namespacePath: string, fileBaseName: string): string {
	const sanitize = (value: string) =>
		value
			.replace(/[^0-9A-Za-z]+/g, '_')
			.replace(/^_+|_+$/g, '')
			.toUpperCase();
	const prefix = sanitize(namespacePath);
	const stem = sanitize(fileBaseName) || 'HEADER';
	return prefix ? `__${prefix}_${stem}_H__` : `__${stem}_H__`;
}

function escapeCppString(value: string): string {
	return value
		.replace(/\\/g, '\\\\')
		.replace(/"/g, '\\"')
		.replace(/\r/g, '\\r')
		.replace(/\n/g, '\\n')
		.replace(/\t/g, '\\t')
		.replace(/\0/g, '\\0');
}
