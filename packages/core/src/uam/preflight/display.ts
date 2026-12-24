import type {
	UamDisplayNode,
	UamGraphProperties,
	UamGroupProperties,
	UamImageProperties,
	UamListItemData,
	UamListProperties,
	UamLoader3DProperties,
	UamLoaderProperties,
	UamMovieClipProperties,
	UamPlainTextProperties,
	UamProject,
	UamTextInputProperties,
	UamTextProperties,
	UamTreeProperties,
} from '../model.js';
import { createDefaultUamPlainTextProperties, createDefaultUamTextProperties } from '../normalize.js';
import { isFiniteUamPoint, isUamColor as isColor } from '../property-rules/values.js';
import {
	isValidUamTextInputProperties,
	isValidUamTextProperties,
	PLAIN_TEXT_PROPERTY_KEYS,
	TEXT_INPUT_PROPERTY_KEYS,
	TEXT_PROPERTY_KEYS,
	textInputPropertiesFromNode,
	textPropertiesFromNode,
} from '../property-rules/text.js';
import {
	IMAGE_PROPERTY_KEYS,
	isValidUamImageProperties,
	isValidUamMovieClipProperties,
	MOVIE_CLIP_PROPERTY_KEYS,
} from '../property-rules/image.js';
import {
	hasUniqueUamComponentPropertyOverrides,
	isValidUamComponentInstanceProperties,
	isValidUamComponentPropertyOverride,
	parseUamControllerOverrides,
} from '../property-rules/component-instance.js';
import type {
	UamDisplayNodePropsUpdate,
	SetDisplayNodePropsOperation,
	UamTransactionNoopPolicy,
	UamTransactionSupportIssue,
} from '../transaction-contracts.js';
import {
	findDisplayNodeSpec,
	PAGE_CONTROLLER_DISPLAY_NODE_KINDS,
	TEXT_DISPLAY_NODE_KINDS,
} from '../transaction-shared.js';
import { applyComponentInstancePropertiesUpdate, applyDisplayNodePropsUpdate } from '../property-updates.js';
import { pushSupportIssue } from './support.js';
import { hasExactKeys, isFiniteNumber, stableJson, isIntegerBetween, describeValue } from './values.js';

const COMMON_DISPLAY_PROP_KEYS = new Set<keyof UamDisplayNodePropsUpdate>([
	'name',
	'position',
	'size',
	'locked',
	'aspect',
	'minSize',
	'maxSize',
	'scale',
	'skew',
	'visible',
	'touchable',
	'grayed',
	'alpha',
	'rotation',
	'tooltips',
	'blendMode',
	'filter',
	'filterData',
	'customData',
]);

const TEXT_DISPLAY_PROP_KEYS = new Set<keyof UamDisplayNodePropsUpdate>(['text', 'font', 'fontSize', 'color']);

const LOADER_3D_PROPERTY_KEY_LIST = [
	'url',
	'fill',
	'shrinkOnly',
	'autoSize',
	'align',
	'vAlign',
	'animationName',
	'skinName',
	'playing',
	'frame',
	'loop',
	'color',
	'clearOnPublish',
] as const satisfies readonly (keyof UamLoader3DProperties)[];

const LOADER_3D_PROPERTY_KEYS = new Set<keyof UamLoader3DProperties>(LOADER_3D_PROPERTY_KEY_LIST);

const GRAPH_PROPERTY_KEYS = [
	'graphType',
	'lineSize',
	'lineColor',
	'fillColor',
	'cornerRadius',
	'points',
	'sides',
	'startAngle',
	'distances',
] as const satisfies readonly (keyof UamGraphProperties)[];

const LOADER_PROPERTY_KEYS = [
	'url',
	'fill',
	'shrinkOnly',
	'autoSize',
	'useResize',
	'showErrorSign',
	'align',
	'vAlign',
	'frame',
	'playing',
	'color',
	'fillMethod',
	'fillOrigin',
	'fillClockwise',
	'fillAmount',
	'clearOnPublish',
] as const satisfies readonly (keyof UamLoaderProperties)[];

const GROUP_PROPERTY_KEYS = [
	'layout',
	'lineGap',
	'columnGap',
	'advanced',
	'excludeInvisibles',
	'autoSizeDisabled',
	'mainGridIndex',
] as const satisfies readonly (keyof UamGroupProperties)[];

const LIST_PROPERTY_KEYS = [
	'layout',
	'align',
	'vAlign',
	'lineGap',
	'columnGap',
	'lineCount',
	'columnCount',
	'selectionMode',
	'defaultItem',
	'autoResizeItem',
	'childrenRenderOrder',
	'apexIndex',
	'src',
	'overflow',
	'scrollType',
	'scrollBarDisplay',
	'scrollBarFlags',
	'scrollBarMargin',
	'vtScrollBarRes',
	'hzScrollBarRes',
	'headerRes',
	'footerRes',
	'margin',
	'clipSoftness',
	'scrollItemToViewOnClick',
	'foldInvisibleItems',
	'autoClearItems',
	'listItems',
	'pageController',
	'controllerOverrides',
	'selectionController',
] as const satisfies readonly (keyof UamListProperties)[];

const TREE_PROPERTY_KEYS = [
	...LIST_PROPERTY_KEYS,
	'treeView',
	'indent',
	'clickToExpand',
] as const satisfies readonly (keyof UamTreeProperties)[];

function isFiniteNumberArrayOrNull(value: unknown, length?: number): value is number[] | null {
	return (
		value === null ||
		(Array.isArray(value) && (length === undefined || value.length === length) && value.every(isFiniteNumber))
	);
}

function isFiniteEdgeInsets(value: unknown): boolean {
	if (!value || typeof value !== 'object') return false;
	const insets = value as { top?: unknown; bottom?: unknown; left?: unknown; right?: unknown };
	return [insets.top, insets.bottom, insets.left, insets.right].every(isFiniteNumber);
}

function isFiniteSize(value: unknown): value is { width: number; height: number } {
	if (!value || typeof value !== 'object') return false;
	const size = value as { width?: unknown; height?: unknown };
	return isFiniteNumber(size.width) && isFiniteNumber(size.height);
}

function isNullableString(value: unknown): value is string | null {
	return value === null || typeof value === 'string';
}

function isValidListItem(value: unknown): value is UamListItemData {
	if (!value || typeof value !== 'object') return false;
	const item = value as UamListItemData;
	const keys = Object.keys(item);
	if (
		keys.length < 8 ||
		keys.length > 10 ||
		keys.some(
			(key) =>
				![
					'title',
					'icon',
					'url',
					'name',
					'selectedTitle',
					'selectedIcon',
					'level',
					'isFolder',
					'controllers',
					'propertyOverrides',
				].includes(key),
		)
	)
		return false;
	return (
		[item.title, item.icon, item.url, item.name, item.selectedTitle, item.selectedIcon].every(isNullableString) &&
		Number.isInteger(item.level) &&
		item.level >= 0 &&
		(item.isFolder === null || typeof item.isFolder === 'boolean') &&
		(item.controllers === undefined || isNullableString(item.controllers)) &&
		(item.propertyOverrides === undefined ||
			(Array.isArray(item.propertyOverrides) &&
				item.propertyOverrides.every(isValidUamComponentPropertyOverride) &&
				hasUniqueUamComponentPropertyOverrides(item.propertyOverrides)))
	);
}

function isValidGraphProperties(value: unknown): value is UamGraphProperties {
	if (!value || typeof value !== 'object' || !hasExactKeys(value, GRAPH_PROPERTY_KEYS)) return false;
	const properties = value as UamGraphProperties;
	return (
		[properties.lineSize, properties.startAngle].every(isFiniteNumber) &&
		isIntegerBetween(properties.graphType, 0, 4) &&
		isColor(properties.lineColor) &&
		isColor(properties.fillColor) &&
		isFiniteNumberArrayOrNull(properties.cornerRadius, 4) &&
		isFiniteNumberArrayOrNull(properties.points) &&
		Number.isInteger(properties.sides) &&
		properties.sides >= 0 &&
		isFiniteNumberArrayOrNull(properties.distances) &&
		(properties.sides > 0 || (properties.startAngle === 0 && properties.distances === null))
	);
}

function isValidLoaderProperties(value: unknown): value is UamLoaderProperties {
	if (!value || typeof value !== 'object' || !hasExactKeys(value, LOADER_PROPERTY_KEYS)) return false;
	const properties = value as UamLoaderProperties;
	return (
		typeof properties.url === 'string' &&
		isIntegerBetween(properties.fill, 0, 5) &&
		[
			properties.shrinkOnly,
			properties.autoSize,
			properties.useResize,
			properties.showErrorSign,
			properties.playing,
			properties.fillClockwise,
			properties.clearOnPublish,
		].every((item) => typeof item === 'boolean') &&
		isIntegerBetween(properties.align, 0, 2) &&
		isIntegerBetween(properties.vAlign, 0, 2) &&
		Number.isInteger(properties.frame) &&
		properties.frame >= 0 &&
		isColor(properties.color) &&
		isIntegerBetween(properties.fillMethod, 0, 5) &&
		isIntegerBetween(properties.fillOrigin, 0, 3) &&
		isFiniteNumber(properties.fillAmount) &&
		(properties.fillMethod === 0
			? properties.fillOrigin === 0 && properties.fillClockwise && properties.fillAmount === 1
			: properties.fillAmount >= 0 && properties.fillAmount <= 1)
	);
}

function isValidGroupProperties(value: unknown): value is UamGroupProperties {
	if (!value || typeof value !== 'object' || !hasExactKeys(value, GROUP_PROPERTY_KEYS)) return false;
	const properties = value as UamGroupProperties;
	if (
		!isIntegerBetween(properties.layout, 0, 2) ||
		![properties.lineGap, properties.columnGap].every(isFiniteNumber) ||
		![properties.advanced, properties.excludeInvisibles, properties.autoSizeDisabled].every(
			(item) => typeof item === 'boolean',
		) ||
		!Number.isInteger(properties.mainGridIndex) ||
		properties.mainGridIndex < -1
	)
		return false;
	if (!properties.advanced) {
		return (
			properties.layout === 0 &&
			properties.lineGap === 0 &&
			properties.columnGap === 0 &&
			!properties.excludeInvisibles &&
			!properties.autoSizeDisabled &&
			properties.mainGridIndex === -1
		);
	}
	if (properties.layout === 0) {
		return (
			properties.lineGap === 0 &&
			properties.columnGap === 0 &&
			!properties.excludeInvisibles &&
			!properties.autoSizeDisabled &&
			properties.mainGridIndex === -1
		);
	}
	return true;
}

function isValidListProperties(
	value: unknown,
	nodeKind: UamDisplayNode['kind'] | undefined,
): value is UamListProperties | UamTreeProperties {
	const keys = nodeKind === 'tree' ? TREE_PROPERTY_KEYS : LIST_PROPERTY_KEYS;
	if (!value || typeof value !== 'object' || !hasExactKeys(value, keys)) return false;
	const properties = value as UamTreeProperties;
	const validCounts =
		properties.layout === 0 || properties.layout === 1
			? properties.lineCount === 0 && properties.columnCount === 0
			: properties.layout === 2
				? properties.lineCount === 0
				: properties.layout === 3
					? properties.columnCount === 0
					: true;
	const validListProperties =
		[
			properties.defaultItem,
			properties.src,
			properties.vtScrollBarRes,
			properties.hzScrollBarRes,
			properties.headerRes,
			properties.footerRes,
			properties.pageController,
			properties.controllerOverrides,
			properties.selectionController,
		].every((item) => typeof item === 'string') &&
		isIntegerBetween(properties.layout, 0, 4) &&
		isIntegerBetween(properties.align, 0, 2) &&
		isIntegerBetween(properties.vAlign, 0, 2) &&
		[properties.lineGap, properties.columnGap].every(isFiniteNumber) &&
		[properties.lineCount, properties.columnCount].every((item) => Number.isInteger(item) && item >= 0) &&
		validCounts &&
		isIntegerBetween(properties.selectionMode, 0, 3) &&
		[
			properties.autoResizeItem,
			properties.scrollItemToViewOnClick,
			properties.foldInvisibleItems,
			properties.autoClearItems,
		].every((item) => typeof item === 'boolean') &&
		isIntegerBetween(properties.childrenRenderOrder, 0, 2) &&
		Number.isInteger(properties.apexIndex) &&
		(properties.childrenRenderOrder === 2 || properties.apexIndex === 0) &&
		isIntegerBetween(properties.overflow, 0, 2) &&
		isIntegerBetween(properties.scrollType, 0, 2) &&
		isIntegerBetween(properties.scrollBarDisplay, 0, 3) &&
		Number.isInteger(properties.scrollBarFlags) &&
		properties.scrollBarFlags >= 0 &&
		isFiniteEdgeInsets(properties.scrollBarMargin) &&
		isFiniteEdgeInsets(properties.margin) &&
		isFiniteUamPoint(properties.clipSoftness) &&
		Array.isArray(properties.listItems) &&
		properties.listItems.every(isValidListItem);
	if (!validListProperties || nodeKind !== 'tree') return validListProperties;
	return (
		properties.treeView === true &&
		isFiniteNumber(properties.indent) &&
		properties.indent >= 0 &&
		isIntegerBetween(properties.clickToExpand, 0, 2) &&
		properties.listItems.every((item) => typeof item.isFolder === 'boolean')
	);
}

function isValidLoader3DProperties(value: unknown): value is UamLoader3DProperties {
	if (!value || typeof value !== 'object') return false;
	const properties = value as UamLoader3DProperties;
	const keys = Object.keys(properties);
	return (
		keys.length === LOADER_3D_PROPERTY_KEYS.size &&
		keys.every((key) => LOADER_3D_PROPERTY_KEYS.has(key as keyof UamLoader3DProperties)) &&
		[properties.url, properties.animationName, properties.skinName].every(
			(candidate) => typeof candidate === 'string',
		) &&
		Number.isInteger(properties.fill) &&
		properties.fill >= 0 &&
		properties.fill <= 5 &&
		[
			properties.shrinkOnly,
			properties.autoSize,
			properties.playing,
			properties.loop,
			properties.clearOnPublish,
		].every((candidate) => typeof candidate === 'boolean') &&
		Number.isInteger(properties.align) &&
		properties.align >= 0 &&
		properties.align <= 2 &&
		Number.isInteger(properties.vAlign) &&
		properties.vAlign >= 0 &&
		properties.vAlign <= 2 &&
		Number.isInteger(properties.frame) &&
		properties.frame >= 0 &&
		isColor(properties.color)
	);
}

function pickNodeProperties<T extends object>(node: object, keys: readonly (keyof T)[]): T {
	const record = node as Record<string, unknown>;
	const picked: Record<string, unknown> = {};
	for (const key of keys) {
		picked[String(key)] = record[String(key)];
	}
	return picked as T;
}

function defaultGraphProperties(): UamGraphProperties {
	return {
		graphType: 0,
		lineSize: 1,
		lineColor: '#ff000000',
		fillColor: '#ffffffff',
		cornerRadius: null,
		points: null,
		sides: 0,
		startAngle: 0,
		distances: null,
	};
}

function defaultGroupProperties(): UamGroupProperties {
	return {
		layout: 0,
		lineGap: 0,
		columnGap: 0,
		advanced: false,
		excludeInvisibles: false,
		autoSizeDisabled: false,
		mainGridIndex: -1,
	};
}

function defaultImageProperties(): UamImageProperties {
	return {
		color: '#ffffff',
		flip: 0,
		fillMethod: 0,
		fillOrigin: 0,
		fillClockwise: true,
		fillAmount: 1,
	};
}

function defaultMovieClipProperties(): UamMovieClipProperties {
	return {
		playing: true,
		frame: 0,
		color: '#ffffff',
	};
}

function defaultLoaderProperties(): UamLoaderProperties {
	return {
		url: '',
		fill: 0,
		shrinkOnly: false,
		autoSize: false,
		useResize: false,
		showErrorSign: true,
		align: 0,
		vAlign: 0,
		frame: 0,
		playing: true,
		color: '#ffffff',
		fillMethod: 0,
		fillOrigin: 0,
		fillClockwise: true,
		fillAmount: 1,
		clearOnPublish: false,
	};
}

function defaultLoader3DProperties(): UamLoader3DProperties {
	return {
		url: '',
		fill: 0,
		shrinkOnly: false,
		autoSize: false,
		align: 0,
		vAlign: 0,
		animationName: '',
		skinName: '',
		playing: true,
		frame: 0,
		loop: true,
		color: '#ffffff',
		clearOnPublish: false,
	};
}

function defaultTextInputProperties(): UamTextInputProperties {
	return {
		promptText: '',
		maxLength: 0,
		restrict: '',
		password: false,
		keyboardType: 0,
	};
}

function defaultListProperties(tree: boolean): UamListProperties | UamTreeProperties {
	const base: UamListProperties = {
		layout: 0,
		align: 0,
		vAlign: 0,
		lineGap: 0,
		columnGap: 0,
		lineCount: 0,
		columnCount: 0,
		selectionMode: 0,
		defaultItem: '',
		autoResizeItem: true,
		childrenRenderOrder: 0,
		apexIndex: 0,
		src: '',
		overflow: 0,
		scrollType: 0,
		scrollBarDisplay: 0,
		scrollBarFlags: 0,
		scrollBarMargin: { top: 0, bottom: 0, left: 0, right: 0 },
		vtScrollBarRes: '',
		hzScrollBarRes: '',
		headerRes: '',
		footerRes: '',
		margin: { top: 0, bottom: 0, left: 0, right: 0 },
		clipSoftness: { x: 0, y: 0 },
		scrollItemToViewOnClick: false,
		foldInvisibleItems: false,
		autoClearItems: false,
		listItems: [],
		pageController: '',
		controllerOverrides: '',
		selectionController: '',
	};
	return tree ? { ...base, treeView: true, indent: 15, clickToExpand: 0 } : base;
}

function isValidPartialPropertyBlock<T extends object>(
	patch: unknown,
	allowedKeys: readonly (keyof T)[],
	current: T | null,
	fallback: () => T,
	validateFull: (value: unknown) => value is T,
): boolean {
	if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return false;
	const allowed = new Set<string>(allowedKeys as readonly string[]);
	const definedEntries: Array<[string, unknown]> = [];
	for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
		if (value === undefined) continue;
		if (!allowed.has(key)) return false;
		definedEntries.push([key, value]);
	}
	if (definedEntries.length === 0) return false;
	const merged = structuredClone(current ?? fallback()) as Record<string, unknown>;
	for (const [key, value] of definedEntries) {
		merged[key] = structuredClone(value);
	}
	return validateFull(merged);
}

export function validateDisplayPropsPayload(
	op: SetDisplayNodePropsOperation,
	project: UamProject,
	path: string,
	issues: UamTransactionSupportIssue[],
	projectedNode?: UamDisplayNode | null,
	noopPolicy: UamTransactionNoopPolicy = 'error',
): UamDisplayNode | null {
	const initialIssueCount = issues.length;
	const node = projectedNode !== undefined ? projectedNode : findDisplayNodeSpec(project, op.selector);
	const nodeKind = node?.kind;
	const hasTextProperties = op.props.textProperties !== undefined;
	const hasTextOverrides = [...TEXT_DISPLAY_PROP_KEYS].some((key) => op.props[key] !== undefined);
	if (hasTextProperties && hasTextOverrides) {
		pushSupportIssue(
			issues,
			'invalid_display_node_payload',
			`${path}.props`,
			'textProperties cannot be combined with individual text property overrides.',
			{ operationKind: op.kind, nodeKind },
		);
	}
	const commonValueIssue = (field: keyof UamDisplayNodePropsUpdate, message: string) =>
		pushSupportIssue(issues, 'invalid_display_node_payload', `${path}.props.${String(field)}`, message, {
			operationKind: op.kind,
			nodeKind,
			field: String(field),
		});
	if (op.props.position !== undefined && !isFiniteUamPoint(op.props.position)) {
		commonValueIssue('position', 'Display node position must contain finite x and y numbers.');
	}
	if (
		op.props.size !== undefined &&
		(!isFiniteSize(op.props.size) || op.props.size.width < 0 || op.props.size.height < 0)
	) {
		commonValueIssue('size', 'Display node size must contain finite non-negative width and height values.');
	}
	for (const field of ['locked', 'aspect', 'visible', 'touchable', 'grayed'] as const) {
		if (op.props[field] !== undefined && typeof op.props[field] !== 'boolean') {
			commonValueIssue(field, `Display node ${field} must be boolean.`);
		}
	}
	for (const field of ['scale', 'skew'] as const) {
		if (op.props[field] !== undefined && !isFiniteUamPoint(op.props[field])) {
			commonValueIssue(field, `Display node ${field} must contain finite x and y numbers.`);
		}
	}
	const minSize = op.props.minSize ?? node?.minSize;
	const maxSize = op.props.maxSize ?? node?.maxSize;
	for (const [field, value] of [
		['minSize', op.props.minSize],
		['maxSize', op.props.maxSize],
	] as const) {
		if (value !== undefined && (!isFiniteSize(value) || value.width < 0 || value.height < 0)) {
			commonValueIssue(field, `Display node ${field} must contain finite non-negative width and height values.`);
		}
	}
	if (isFiniteSize(minSize) && isFiniteSize(maxSize)) {
		if (maxSize.width > 0 && maxSize.width < minSize.width) {
			commonValueIssue('maxSize', 'Display node maxSize.width must be zero or at least minSize.width.');
		}
		if (maxSize.height > 0 && maxSize.height < minSize.height) {
			commonValueIssue('maxSize', 'Display node maxSize.height must be zero or at least minSize.height.');
		}
	}
	if (op.props.alpha !== undefined && (!isFiniteNumber(op.props.alpha) || op.props.alpha < 0 || op.props.alpha > 1)) {
		commonValueIssue('alpha', 'Display node alpha must be a finite number between 0 and 1.');
	}
	if (op.props.rotation !== undefined && !isFiniteNumber(op.props.rotation)) {
		commonValueIssue('rotation', 'Display node rotation must be finite.');
	}
	for (const field of ['tooltips', 'filter', 'filterData', 'customData'] as const) {
		if (op.props[field] !== undefined && typeof op.props[field] !== 'string') {
			commonValueIssue(field, `Display node ${field} must be a string.`);
		}
	}
	if (
		op.props.blendMode !== undefined &&
		![
			'normal',
			'none',
			'add',
			'multiply',
			'screen',
			'erase',
			'mask',
			'below',
			'off',
			'one_oneminussrcalpha',
			'custom1',
			'custom2',
			'custom3',
		].includes(op.props.blendMode)
	) {
		commonValueIssue('blendMode', `Unsupported display node blendMode "${describeValue(op.props.blendMode)}".`);
	}
	const filter = op.props.filter ?? node?.filter ?? '';
	const filterData = op.props.filterData ?? node?.filterData ?? '';
	if (filter !== '' && filter !== 'color') {
		commonValueIssue('filter', `Unsupported display node filter "${describeValue(filter)}".`);
	} else if (filter === 'color') {
		const values = filterData.split(',').map((part) => Number(part.trim()));
		if (values.length !== 4 || values.some((value) => !Number.isFinite(value))) {
			commonValueIssue('filterData', 'Color filterData must contain four finite comma-separated numbers.');
		}
	} else if (filterData !== '') {
		commonValueIssue('filterData', 'filterData must be empty when filter is empty.');
	}
	for (const key of Object.keys(op.props) as Array<keyof UamDisplayNodePropsUpdate>) {
		if (key === 'pivot') {
			if (!isFiniteUamPoint(op.props.pivot)) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.pivot`,
					'Display node pivot must contain finite x and y numbers.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'pivotAsAnchor') {
			if (typeof op.props.pivotAsAnchor !== 'boolean') {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.pivotAsAnchor`,
					'Display node pivotAsAnchor must be boolean.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'group') {
			if (typeof op.props.group !== 'string') {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.group`,
					'Display node group must be a string.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'relations') {
			const relations = op.props.relations;
			const valid =
				Array.isArray(relations) &&
				relations.every(
					(entry) =>
						hasExactKeys(entry, ['targetNodeId', 'type', 'usePercent']) &&
						typeof entry.targetNodeId === 'string' &&
						isIntegerBetween(entry.type, 0, 24) &&
						typeof entry.usePercent === 'boolean',
				);
			if (!valid) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.relations`,
					'Display node relations must be an array of { targetNodeId, type (0..24), usePercent } entries.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'graphProperties') {
			if (nodeKind && nodeKind !== 'graph') {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.graphProperties`,
					'Graph properties are only supported on graph display nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else if (
				!isValidPartialPropertyBlock<UamGraphProperties>(
					op.props.graphProperties,
					GRAPH_PROPERTY_KEYS,
					node?.kind === 'graph' ? pickNodeProperties<UamGraphProperties>(node, GRAPH_PROPERTY_KEYS) : null,
					defaultGraphProperties,
					isValidGraphProperties,
				)
			) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.graphProperties`,
					'Graph properties must be a non-empty valid graph property update.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'groupProperties') {
			if (nodeKind && nodeKind !== 'group') {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.groupProperties`,
					'Group properties are only supported on group display nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else if (
				!isValidPartialPropertyBlock<UamGroupProperties>(
					op.props.groupProperties,
					GROUP_PROPERTY_KEYS,
					node?.kind === 'group' ? pickNodeProperties<UamGroupProperties>(node, GROUP_PROPERTY_KEYS) : null,
					defaultGroupProperties,
					isValidGroupProperties,
				)
			) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.groupProperties`,
					'Group properties must be a non-empty valid group property update.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'imageProperties') {
			if (nodeKind && nodeKind !== 'image') {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.imageProperties`,
					'Image properties are only supported on image display nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else if (
				!isValidPartialPropertyBlock<UamImageProperties>(
					op.props.imageProperties,
					IMAGE_PROPERTY_KEYS,
					node?.kind === 'image' ? pickNodeProperties<UamImageProperties>(node, IMAGE_PROPERTY_KEYS) : null,
					defaultImageProperties,
					isValidUamImageProperties,
				)
			) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.imageProperties`,
					'Image properties must be a non-empty valid image property update.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'movieClipProperties') {
			if (nodeKind && nodeKind !== 'movieClip') {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.movieClipProperties`,
					'MovieClip properties are only supported on movieClip display nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else if (
				!isValidPartialPropertyBlock<UamMovieClipProperties>(
					op.props.movieClipProperties,
					MOVIE_CLIP_PROPERTY_KEYS,
					node?.kind === 'movieClip'
						? pickNodeProperties<UamMovieClipProperties>(node, MOVIE_CLIP_PROPERTY_KEYS)
						: null,
					defaultMovieClipProperties,
					isValidUamMovieClipProperties,
				)
			) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.movieClipProperties`,
					'MovieClip properties must be a non-empty valid MovieClip property update.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'loaderProperties') {
			if (nodeKind && nodeKind !== 'loader') {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.loaderProperties`,
					'Loader properties are only supported on loader display nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else if (
				!isValidPartialPropertyBlock<UamLoaderProperties>(
					op.props.loaderProperties,
					LOADER_PROPERTY_KEYS,
					node?.kind === 'loader'
						? pickNodeProperties<UamLoaderProperties>(node, LOADER_PROPERTY_KEYS)
						: null,
					defaultLoaderProperties,
					isValidLoaderProperties,
				)
			) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.loaderProperties`,
					'Loader properties must be a non-empty valid loader property update.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'listProperties') {
			if (nodeKind && nodeKind !== 'list' && nodeKind !== 'tree') {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.listProperties`,
					'List properties are only supported on list or tree display nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else {
				const isTreeTarget =
					nodeKind === 'tree' ||
					(nodeKind === undefined &&
						op.props.listProperties !== null &&
						typeof op.props.listProperties === 'object' &&
						('treeView' in op.props.listProperties ||
							'indent' in op.props.listProperties ||
							'clickToExpand' in op.props.listProperties));
				const allowedKeys = isTreeTarget ? TREE_PROPERTY_KEYS : LIST_PROPERTY_KEYS;
				const currentList =
					node?.kind === 'tree'
						? pickNodeProperties<UamTreeProperties>(node, TREE_PROPERTY_KEYS)
						: node?.kind === 'list'
							? pickNodeProperties<UamListProperties>(node, LIST_PROPERTY_KEYS)
							: null;
				if (
					!isValidPartialPropertyBlock<UamListProperties | UamTreeProperties>(
						op.props.listProperties,
						allowedKeys as readonly (keyof (UamListProperties | UamTreeProperties))[],
						currentList,
						() => defaultListProperties(isTreeTarget),
						(value): value is UamListProperties | UamTreeProperties =>
							isValidListProperties(value, isTreeTarget ? 'tree' : 'list'),
					)
				) {
					pushSupportIssue(
						issues,
						'invalid_display_node_payload',
						`${path}.props.listProperties`,
						'List properties must be a non-empty valid update matching the target list or tree node.',
						{ operationKind: op.kind, nodeKind, field: key },
					);
				}
			}
			continue;
		}
		if (key === 'loader3DProperties') {
			if (nodeKind && nodeKind !== 'loader3D') {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.loader3DProperties`,
					'Loader3D properties are only supported on loader3D display nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else if (
				!isValidPartialPropertyBlock<UamLoader3DProperties>(
					op.props.loader3DProperties,
					LOADER_3D_PROPERTY_KEY_LIST,
					node?.kind === 'loader3D'
						? pickNodeProperties<UamLoader3DProperties>(node, LOADER_3D_PROPERTY_KEY_LIST)
						: null,
					defaultLoader3DProperties,
					isValidLoader3DProperties,
				)
			) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.loader3DProperties`,
					'Loader3D properties must be a non-empty valid Loader3D property update.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'componentInstanceProperties') {
			if (nodeKind && nodeKind !== 'component') {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.componentInstanceProperties`,
					'Component instance properties are only supported on component reference nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else if (op.props.componentInstanceProperties !== null) {
				const patch = op.props.componentInstanceProperties;
				const currentInstance = node?.kind === 'component' ? node.instanceProperties : undefined;
				let validInstance = false;
				if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
					if (currentInstance && patch.extensionType === currentInstance.extensionType) {
						const merged = applyComponentInstancePropertiesUpdate(currentInstance, patch);
						validInstance = isValidUamComponentInstanceProperties(merged);
					} else {
						validInstance = isValidUamComponentInstanceProperties(patch);
					}
				}
				if (!validInstance) {
					pushSupportIssue(
						issues,
						'invalid_display_node_payload',
						`${path}.props.componentInstanceProperties`,
						'Component instance properties must be null, a valid partial update matching the current extensionType, or a complete valid extension snapshot.',
						{ operationKind: op.kind, nodeKind, field: key },
					);
				}
			}
			continue;
		}
		if (key === 'propertyOverrides') {
			if (nodeKind && nodeKind !== 'component') {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.propertyOverrides`,
					'Component property overrides are only supported on component reference nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else if (
				!Array.isArray(op.props.propertyOverrides) ||
				!op.props.propertyOverrides.every(isValidUamComponentPropertyOverride) ||
				!hasUniqueUamComponentPropertyOverrides(op.props.propertyOverrides)
			) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.propertyOverrides`,
					'Component property overrides must contain unique (target, propertyId) pairs with a non-empty target, a non-negative integer propertyId, and a string value.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'controllerOverrides') {
			if (nodeKind && nodeKind !== 'component') {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.controllerOverrides`,
					'Component controller overrides are only supported on component reference nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else if (
				typeof op.props.controllerOverrides !== 'string' ||
				!parseUamControllerOverrides(op.props.controllerOverrides).valid
			) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.controllerOverrides`,
					'Component controller overrides must be empty or comma-separated non-empty unique controllerName,pageId pairs.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'pageController') {
			if (nodeKind && !PAGE_CONTROLLER_DISPLAY_NODE_KINDS.has(nodeKind)) {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.pageController`,
					'Page controller is only supported on component reference and component-derived control display nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else if (typeof op.props.pageController !== 'string') {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.pageController`,
					'Display node pageController must be a string.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'textInputProperties') {
			if (nodeKind && nodeKind !== 'textInput') {
				pushSupportIssue(
					issues,
					'unsupported_display_node_field',
					`${path}.props.textInputProperties`,
					'Text input properties are only supported on textInput display nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else if (
				!isValidPartialPropertyBlock<UamTextInputProperties>(
					op.props.textInputProperties,
					TEXT_INPUT_PROPERTY_KEYS,
					node?.kind === 'textInput' ? textInputPropertiesFromNode(node) : null,
					defaultTextInputProperties,
					isValidUamTextInputProperties,
				)
			) {
				pushSupportIssue(
					issues,
					'invalid_display_node_payload',
					`${path}.props.textInputProperties`,
					'Text input properties must be a non-empty valid textInput property update.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			}
			continue;
		}
		if (key === 'textProperties') {
			if (nodeKind && !TEXT_DISPLAY_NODE_KINDS.has(nodeKind)) {
				pushSupportIssue(
					issues,
					'unsupported_text_field_target',
					`${path}.props.textProperties`,
					'Text properties are only supported on text, richText, or textInput display nodes.',
					{ operationKind: op.kind, nodeKind, field: key },
				);
			} else {
				const targetTextKind =
					nodeKind && TEXT_DISPLAY_NODE_KINDS.has(nodeKind)
						? (nodeKind as 'text' | 'richText' | 'textInput')
						: 'text';
				const allowedKeys = targetTextKind === 'richText' ? TEXT_PROPERTY_KEYS : PLAIN_TEXT_PROPERTY_KEYS;
				const currentText =
					node && TEXT_DISPLAY_NODE_KINDS.has(node.kind)
						? textPropertiesFromNode(
								node as Extract<UamDisplayNode, { kind: 'text' | 'richText' | 'textInput' }>,
							)
						: null;
				if (
					!isValidPartialPropertyBlock<UamTextProperties | UamPlainTextProperties>(
						op.props.textProperties,
						allowedKeys as readonly (keyof (UamTextProperties | UamPlainTextProperties))[],
						currentText,
						() =>
							targetTextKind === 'richText'
								? createDefaultUamTextProperties()
								: createDefaultUamPlainTextProperties(),
						(value): value is UamTextProperties | UamPlainTextProperties =>
							isValidUamTextProperties(value, targetTextKind),
					)
				) {
					pushSupportIssue(
						issues,
						'invalid_display_node_payload',
						`${path}.props.textProperties`,
						'Text properties must be a non-empty valid update matching the target text node kind.',
						{ operationKind: op.kind, nodeKind, field: key },
					);
				}
			}
			continue;
		}
		if (COMMON_DISPLAY_PROP_KEYS.has(key)) continue;
		if (TEXT_DISPLAY_PROP_KEYS.has(key)) {
			if (nodeKind && !TEXT_DISPLAY_NODE_KINDS.has(nodeKind)) {
				pushSupportIssue(
					issues,
					'unsupported_text_field_target',
					`${path}.props.${String(key)}`,
					`Field "${String(key)}" is only supported on text, richText, or textInput display nodes.`,
					{ operationKind: op.kind, nodeKind, field: String(key) },
				);
			}
			continue;
		}
		pushSupportIssue(
			issues,
			'unsupported_display_node_field',
			`${path}.props.${String(key)}`,
			`Field "${String(key)}" is not supported by setDisplayNodeProps in Phase A.`,
			{ operationKind: op.kind, nodeKind, field: String(key) },
		);
	}
	if (node && issues.length === initialIssueCount) {
		const projected = structuredClone(node);
		applyDisplayNodePropsUpdate(projected, op.props);
		if (stableJson(projected) === stableJson(node)) {
			if (noopPolicy !== 'ignore') {
				pushSupportIssue(
					issues,
					'display_node_props_unchanged',
					`${path}.props`,
					'setDisplayNodeProps must change at least one display node property.',
					{ operationKind: op.kind, nodeKind },
				);
			}
			return node;
		}
		return projected;
	}
	return node ?? null;
}
