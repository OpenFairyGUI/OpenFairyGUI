import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { UamProject } from '../uam/model.js';
import { escapeXmlAttr } from './xml-utils.js';

export type TranslationStringField =
	| 'text'
	| 'title'
	| 'selectedTitle'
	| 'prompt'
	| 'tips'
	| 'itemTitle'
	| 'itemSelectedTitle'
	| 'itemPropertyOverride'
	| 'componentPropertyOverride'
	| 'gearText'
	| 'gearTextDefault';

export interface TranslationStringEntry {
	/** Canonical FairyGUI TranslationHelper key: `<packageId><componentId>-<suffix>`. */
	key: string;
	/** Translatable string value. */
	value: string;
	packageId?: string;
	packageName?: string;
	componentId?: string;
	componentName?: string;
	nodeId?: string;
	/** Optional display node name (`mz` attribute in FairyGUI Editor `strings.xml`). */
	nodeName?: string;
	field?: TranslationStringField;
}

export interface ExtractTranslationStringsOptions {
	/** Optional package ID filter. */
	packageIds?: readonly string[];
	/** Include empty strings (default: `false`, matching FairyGUI Editor export). */
	includeEmpty?: boolean;
	/** Include components with `exported: false` (default: `true`). */
	includeUnexported?: boolean;
}

export interface ParseStringsXmlResult {
	entries: TranslationStringEntry[];
	/** Nested map matching FairyGUI runtime `TranslationHelper.strings[pkgId + compId][suffix]`. */
	byComponent: Record<string, Record<string, string>>;
}

export interface SerializeStringsXmlOptions {
	/** Emit `<!-- PackageName/ComponentName -->` group comments when metadata is present (default: `true`). */
	includeComments?: boolean;
	/** Emit `mz="<nodeName>"` attributes when `nodeName` is present (default: `true`). */
	includeNodeNameAttr?: boolean;
}

const stringsXmlParser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: '',
	parseAttributeValue: false,
	allowBooleanAttributes: true,
	processEntities: true,
	htmlEntities: true,
	preserveOrder: true,
	trimValues: false,
	parseTagValue: false,
});

function escapeXmlText(value: string): string {
	return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function escapeXmlComment(value: string): string {
	return value.replaceAll('--', '- -');
}

/**
 * Extract translatable strings from a UAM project using the exact key grammar consumed by
 * FairyGUI runtime `TranslationHelper.translateComponent` (verified against pinned Unity & Layabox runtimes):
 * - `<pkgId><compId>-<nodeId>` (Text/RichText/TextInput text; Label/Button/ComboBox title)
 * - `<pkgId><compId>-<nodeId>-prompt` (TextInput / Label promptText)
 * - `<pkgId><compId>-<nodeId>-0` (Button selectedTitle)
 * - `<pkgId><compId>-<nodeId>-tips` (GObject tooltips)
 * - `<pkgId><compId>-<nodeId>-<j>` (List/Tree/ComboBox item title)
 * - `<pkgId><compId>-<nodeId>-<j>-0` (List/Tree item selectedTitle)
 * - `<pkgId><compId>-<nodeId>-<j>-<target>` (List/Tree item propertyOverride with propertyId === 0)
 * - `<pkgId><compId>-<nodeId>-cp-<target>` (Component propertyOverride with propertyId === 0)
 * - `<pkgId><compId>-<nodeId>-texts_<k>` / `-texts_def` (GearText page and default values)
 */
export function extractTranslationStrings(
	project: UamProject,
	options: ExtractTranslationStringsOptions = {},
): TranslationStringEntry[] {
	const packageFilter = options.packageIds ? new Set(options.packageIds) : null;
	const includeEmpty = options.includeEmpty ?? false;
	const includeUnexported = options.includeUnexported ?? true;
	const entries: TranslationStringEntry[] = [];

	for (const pkg of project.packages) {
		if (packageFilter && !packageFilter.has(pkg.id)) continue;
		for (const resource of pkg.resources) {
			if (resource.kind !== 'component') continue;
			if (!includeUnexported && !resource.exported) continue;
			const componentKeyPrefix = `${pkg.id}${resource.id}`;
			const push = (
				nodeId: string,
				nodeName: string,
				suffix: string,
				value: string | null | undefined,
				field: TranslationStringField,
			) => {
				if (value === null || value === undefined) return;
				if (!includeEmpty && value.length === 0) return;
				entries.push({
					key: `${componentKeyPrefix}-${suffix}`,
					value,
					packageId: pkg.id,
					packageName: pkg.name,
					componentId: resource.id,
					componentName: resource.name,
					nodeId,
					nodeName,
					field,
				});
			};

			for (const node of resource.component.displayList) {
				const elementId = node.id;
				const nodeName = node.name;

				push(elementId, nodeName, `${elementId}-tips`, node.tooltips, 'tips');

				for (const gear of node.gears) {
					if (gear.kind !== 'text') continue;
					for (const [stateIndex, state] of gear.states.entries()) {
						if (state.value === null) continue;
						push(elementId, nodeName, `${elementId}-texts_${stateIndex}`, state.value.text, 'gearText');
					}
					if (gear.defaultValue !== null) {
						push(elementId, nodeName, `${elementId}-texts_def`, gear.defaultValue.text, 'gearTextDefault');
					}
				}

				if (node.kind === 'component' && node.propertyOverrides) {
					for (const override of node.propertyOverrides) {
						if (override.propertyId !== 0) continue;
						push(
							elementId,
							nodeName,
							`${elementId}-cp-${override.target}`,
							override.value,
							'componentPropertyOverride',
						);
					}
				}

				switch (node.kind) {
					case 'text':
					case 'richText':
						push(elementId, nodeName, elementId, node.text, 'text');
						break;
					case 'textInput':
						push(elementId, nodeName, elementId, node.text, 'text');
						push(elementId, nodeName, `${elementId}-prompt`, node.promptText, 'prompt');
						break;
					case 'list':
					case 'tree':
						for (const [itemIndex, item] of node.listItems.entries()) {
							push(elementId, nodeName, `${elementId}-${itemIndex}`, item.title, 'itemTitle');
							push(
								elementId,
								nodeName,
								`${elementId}-${itemIndex}-0`,
								item.selectedTitle,
								'itemSelectedTitle',
							);
							for (const override of item.propertyOverrides ?? []) {
								if (override.propertyId !== 0) continue;
								push(
									elementId,
									nodeName,
									`${elementId}-${itemIndex}-${override.target}`,
									override.value,
									'itemPropertyOverride',
								);
							}
						}
						break;
					case 'component': {
						const instance = node.instanceProperties;
						if (!instance) break;
						switch (instance.extensionType) {
							case 'Label':
								push(elementId, nodeName, elementId, instance.title, 'title');
								if (instance.inputSettings !== null) {
									push(
										elementId,
										nodeName,
										`${elementId}-prompt`,
										instance.inputSettings.promptText,
										'prompt',
									);
								}
								break;
							case 'Button':
								push(elementId, nodeName, elementId, instance.title, 'title');
								push(elementId, nodeName, `${elementId}-0`, instance.selectedTitle, 'selectedTitle');
								break;
							case 'ComboBox':
								for (const [itemIndex, item] of instance.items.entries()) {
									push(elementId, nodeName, `${elementId}-${itemIndex}`, item.title, 'itemTitle');
								}
								push(elementId, nodeName, elementId, instance.title, 'title');
								break;
						}
						break;
					}
					case 'label':
						push(elementId, nodeName, elementId, node.title, 'title');
						if (node.inputSettings) {
							push(elementId, nodeName, `${elementId}-prompt`, node.inputSettings.promptText, 'prompt');
						}
						break;
					case 'button':
						push(elementId, nodeName, elementId, node.title, 'title');
						push(elementId, nodeName, `${elementId}-0`, node.selectedTitle, 'selectedTitle');
						break;
					case 'comboBox':
						for (const [itemIndex, itemTitle] of node.items.entries()) {
							push(elementId, nodeName, `${elementId}-${itemIndex}`, itemTitle, 'itemTitle');
						}
						push(elementId, nodeName, elementId, node.title, 'title');
						break;
				}
			}
		}
	}

	return entries;
}

/**
 * Parse a FairyGUI `strings.xml` document into flat entries and the nested `byComponent` lookup
 * matching `TranslationHelper.loadFromXML`.
 */
export function parseStringsXml(xml: string): ParseStringsXmlResult {
	const validation = XMLValidator.validate(xml);
	if (validation !== true) {
		throw new Error(`Invalid strings.xml: ${validation.err.msg} (line ${validation.err.line}).`);
	}
	const parsed = stringsXmlParser.parse(xml) as Array<Record<string, unknown>>;
	const resourcesNode = parsed.find((node) => 'resources' in node);
	if (!resourcesNode || !Array.isArray(resourcesNode.resources)) {
		throw new Error('Invalid strings.xml: missing root <resources> element.');
	}

	const entries: TranslationStringEntry[] = [];
	const byComponent: Record<string, Record<string, string>> = {};

	for (const child of resourcesNode.resources as Array<Record<string, unknown>>) {
		if (!('string' in child)) continue;
		const attrs = (child[':@'] as Record<string, unknown> | undefined) ?? {};
		const key = typeof attrs.name === 'string' ? attrs.name : '';
		if (!key) continue;
		const nodeName = typeof attrs.mz === 'string' && attrs.mz.length > 0 ? attrs.mz : undefined;
		const contentNodes = Array.isArray(child.string) ? (child.string as Array<Record<string, unknown>>) : [];
		let value = '';
		for (const content of contentNodes) {
			if ('#text' in content && content['#text'] !== undefined && content['#text'] !== null) {
				value += String(content['#text']);
			}
		}
		entries.push({
			key,
			value,
			...(nodeName ? { nodeName } : {}),
		});
		const dashIndex = key.indexOf('-');
		if (dashIndex <= 0) continue;
		const compKey = key.slice(0, dashIndex);
		const suffix = key.slice(dashIndex + 1);
		let compMap = byComponent[compKey];
		if (!compMap) {
			compMap = {};
			byComponent[compKey] = compMap;
		}
		compMap[suffix] = value;
	}

	return { entries, byComponent };
}

/**
 * Serialize translation entries to FairyGUI `strings.xml` format compatible with `TranslationHelper.loadFromXML`.
 */
export function serializeStringsXml(
	entries: readonly Pick<TranslationStringEntry, 'key' | 'value' | 'packageName' | 'componentName' | 'nodeName'>[],
	options: SerializeStringsXmlOptions = {},
): string {
	const includeComments = options.includeComments ?? true;
	const includeNodeNameAttr = options.includeNodeNameAttr ?? true;
	const lines: string[] = ['<?xml version="1.0" encoding="utf-8"?>', '<resources>'];
	let lastHeader: string | null = null;

	for (const entry of entries) {
		if (includeComments && entry.packageName && entry.componentName) {
			const header = `${entry.packageName}/${entry.componentName}`;
			if (header !== lastHeader) {
				lines.push(`  <!-- ${escapeXmlComment(header)} -->`);
				lastHeader = header;
			}
		}
		const mzAttr = includeNodeNameAttr && entry.nodeName ? ` mz="${escapeXmlAttr(entry.nodeName)}"` : '';
		lines.push(`  <string name="${escapeXmlAttr(entry.key)}"${mzAttr}>${escapeXmlText(entry.value)}</string>`);
	}

	lines.push('</resources>');
	return `${lines.join('\n')}\n`;
}
