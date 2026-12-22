export const AUTO_GENERATED_CODE_MARK =
	'/** This is an automatically generated class by FairyGUI. Please do not modify it. **/';

export const UNITY_COMPONENT_TEMPLATE = `{{generatedMark}}

using FairyGUI;
using FairyGUI.Utils;

namespace {{namespaceName}}
{
\tpublic partial class {{className}} : {{componentType}}
\t{
\t\tpublic const string URL = "{{url}}";
{{variableLines}}
\t\tpublic static {{className}} CreateInstance()
\t\t{
\t\t\treturn ({{className}})UIPackage.CreateObject("{{packageName}}", "{{componentName}}");
\t\t}

\t\tpublic override void ConstructFromXML(XML xml)
\t\t{
\t\t\tbase.ConstructFromXML(xml);
{{assignmentLines}}
\t\t}
\t}
}
`;

export const UNITY_BINDER_TEMPLATE = `{{generatedMark}}

using FairyGUI;

namespace {{namespaceName}}
{
\tpublic static class {{binderClassName}}
\t{
\t\tpublic static void BindAll()
\t\t{
{{bindLines}}
\t\t}
\t}
}
`;

export const FGUI_TYPESCRIPT_COMPONENT_TEMPLATE = `{{generatedMark}}

{{importLines}}export default class {{className}} extends {{componentType}}
{
\tpublic static URL:string = "{{url}}";
{{variableLines}}
\tpublic static createInstance():{{className}}
\t{
\t\treturn {{createInstanceReturn}};
\t}

\tprotected onConstruct():void
\t{
{{assignmentLines}}\t}
}
`;

export const FGUI_TYPESCRIPT_BINDER_TEMPLATE = `{{generatedMark}}

{{importLines}}export default class {{binderClassName}}
{
\tpublic static bindAll():void
\t{
{{bindLines}}\t}
}
`;

export const FGUI_TYPESCRIPT_NAMESPACE_COMPONENT_TEMPLATE = `{{generatedMark}}

namespace {{namespaceName}}
{
\texport class {{className}} extends {{componentType}}
\t{
\t\tpublic static URL:string = "{{url}}";
{{variableLines}}
\t\tpublic static createInstance():{{className}}
\t\t{
\t\t\treturn {{createInstanceReturn}};
\t\t}

\t\tprotected onConstruct():void
\t\t{
{{assignmentLines}}\t\t}
\t}
}
`;

export const FGUI_TYPESCRIPT_NAMESPACE_BINDER_TEMPLATE = `{{generatedMark}}

namespace {{namespaceName}}
{
\texport class {{binderClassName}}
\t{
\t\tpublic static bindAll():void
\t\t{
{{bindLines}}\t\t}
\t}
}
`;
