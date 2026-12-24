import type {
	UamComponentInstanceProperties,
	UamComponentProperties,
	UamDisplayNode,
	UamImageResourceProperties,
} from './model.js';
import type {
	UamComponentInstancePropertiesUpdate,
	UamComponentPropertiesUpdate,
	UamDisplayNodePropsUpdate,
	UamImageResourcePropsUpdate,
} from './transaction-contracts.js';
import { PAGE_CONTROLLER_DISPLAY_NODE_KINDS, TEXT_DISPLAY_NODE_KINDS } from './transaction-shared.js';

export function mergeDefinedProperties<T extends object>(target: T, patch: Partial<Record<keyof T, unknown>>): T {
	const record = target as Record<string, unknown>;
	for (const [key, value] of Object.entries(patch)) {
		if (value !== undefined) {
			record[key] = structuredClone(value);
		}
	}
	return target;
}

export function applyComponentPropertiesUpdate(
	current: UamComponentProperties,
	patch: UamComponentPropertiesUpdate,
): UamComponentProperties {
	return mergeDefinedProperties(structuredClone(current), patch);
}

export function applyComponentInstancePropertiesUpdate(
	current: UamComponentInstanceProperties | undefined,
	patch: UamComponentInstancePropertiesUpdate,
): UamComponentInstanceProperties {
	if (current && current.extensionType === patch.extensionType) {
		return mergeDefinedProperties(
			structuredClone(current) as Record<string, unknown>,
			patch as Record<string, unknown>,
		) as unknown as UamComponentInstanceProperties;
	}
	return structuredClone(patch) as UamComponentInstanceProperties;
}

const FULL_IMAGE_RESOURCE_REQUIRED_KEYS = [
	'textureSetMode',
	'qualityOption',
	'quality',
	'smoothing',
	'duplicatePadding',
	'scaleOption',
	'scale9Grid',
	'tileGridIndice',
] as const;

export function applyImageResourcePropsUpdate(
	current: UamImageResourceProperties,
	patch: UamImageResourcePropsUpdate,
): UamImageResourceProperties {
	const isFullSnapshot = FULL_IMAGE_RESOURCE_REQUIRED_KEYS.every((key) => patch[key] !== undefined);
	const merged = mergeDefinedProperties(structuredClone(current), patch);
	if ((isFullSnapshot && patch.disableTrim === undefined) || patch.disableTrim === false) {
		delete merged.disableTrim;
	}
	return merged;
}

type UamTextLikeDisplayNode = Extract<UamDisplayNode, { kind: 'text' | 'richText' | 'textInput' }>;
type UamPageControllerDisplayNode = Extract<
	UamDisplayNode,
	{ kind: 'component' | 'button' | 'label' | 'comboBox' | 'progressBar' | 'slider' | 'scrollBar' }
>;

function isTextLikeDisplayNode(node: UamDisplayNode): node is UamTextLikeDisplayNode {
	return TEXT_DISPLAY_NODE_KINDS.has(node.kind);
}

function isPageControllerDisplayNode(node: UamDisplayNode): node is UamPageControllerDisplayNode {
	return PAGE_CONTROLLER_DISPLAY_NODE_KINDS.has(node.kind);
}

export function applyDisplayNodePropsUpdate(node: UamDisplayNode, props: UamDisplayNodePropsUpdate): void {
	if (props.name !== undefined) node.name = props.name;
	if (props.position !== undefined) node.position = { ...props.position };
	if (props.size !== undefined) node.size = { ...props.size };
	if (props.locked !== undefined) node.locked = props.locked;
	if (props.aspect !== undefined) node.aspect = props.aspect;
	if (props.minSize !== undefined) node.minSize = { ...props.minSize };
	if (props.maxSize !== undefined) node.maxSize = { ...props.maxSize };
	if (props.pivot !== undefined) node.pivot = { ...props.pivot };
	if (props.pivotAsAnchor !== undefined) node.pivotAsAnchor = props.pivotAsAnchor;
	if (props.scale !== undefined) node.scale = { ...props.scale };
	if (props.skew !== undefined) node.skew = { ...props.skew };
	if (props.visible !== undefined) node.visible = props.visible;
	if (props.touchable !== undefined) node.touchable = props.touchable;
	if (props.grayed !== undefined) node.grayed = props.grayed;
	if (props.alpha !== undefined) node.alpha = props.alpha;
	if (props.rotation !== undefined) node.rotation = props.rotation;
	if (props.tooltips !== undefined) node.tooltips = props.tooltips;
	if (props.blendMode !== undefined) node.blendMode = props.blendMode;
	if (props.filter !== undefined) node.filter = props.filter;
	if (props.filterData !== undefined) node.filterData = props.filterData;
	if (props.customData !== undefined) node.customData = props.customData;
	if (props.group !== undefined) {
		node.group = props.group;
	}
	if (props.relations !== undefined) {
		node.relations = props.relations.map((relation) => ({
			targetNodeId: relation.targetNodeId,
			type: relation.type,
			usePercent: relation.usePercent,
		}));
	}

	if (props.textProperties !== undefined) {
		if (!isTextLikeDisplayNode(node)) {
			throw new Error(`Text display props are not supported on display node kind "${node.kind}".`);
		}
		mergeDefinedProperties(node, props.textProperties as Partial<Record<keyof typeof node, unknown>>);
	}
	if (props.textInputProperties !== undefined) {
		if (node.kind !== 'textInput') {
			throw new Error(`Text input display props are not supported on display node kind "${node.kind}".`);
		}
		mergeDefinedProperties(node, {
			promptText: props.textInputProperties.promptText,
			maxLength: props.textInputProperties.maxLength,
			restrict: props.textInputProperties.restrict,
			password: props.textInputProperties.password,
			keyboardType: props.textInputProperties.keyboardType,
		});
	}
	const hasTextProps =
		props.text !== undefined ||
		props.font !== undefined ||
		props.fontSize !== undefined ||
		props.color !== undefined;
	if (hasTextProps) {
		if (!isTextLikeDisplayNode(node)) {
			throw new Error(`Text display props are not supported on display node kind "${node.kind}".`);
		}
		if (props.text !== undefined) node.text = props.text;
		if (props.font !== undefined) node.font = props.font;
		if (props.fontSize !== undefined) node.fontSize = props.fontSize;
		if (props.color !== undefined) node.color = props.color;
	}
	if (props.graphProperties !== undefined) {
		if (node.kind !== 'graph') {
			throw new Error(`Graph display props are not supported on display node kind "${node.kind}".`);
		}
		mergeDefinedProperties(node, props.graphProperties);
	}
	if (props.groupProperties !== undefined) {
		if (node.kind !== 'group') {
			throw new Error(`Group display props are not supported on display node kind "${node.kind}".`);
		}
		mergeDefinedProperties(node, props.groupProperties);
	}
	if (props.imageProperties !== undefined) {
		if (node.kind !== 'image') {
			throw new Error(`Image display props are not supported on display node kind "${node.kind}".`);
		}
		mergeDefinedProperties(node, props.imageProperties);
	}
	if (props.movieClipProperties !== undefined) {
		if (node.kind !== 'movieClip') {
			throw new Error(`MovieClip display props are not supported on display node kind "${node.kind}".`);
		}
		mergeDefinedProperties(node, props.movieClipProperties);
	}
	if (props.loaderProperties !== undefined) {
		if (node.kind !== 'loader') {
			throw new Error(`Loader display props are not supported on display node kind "${node.kind}".`);
		}
		mergeDefinedProperties(node, props.loaderProperties);
	}
	if (props.listProperties !== undefined) {
		if (node.kind !== 'list' && node.kind !== 'tree') {
			throw new Error(`List display props are not supported on display node kind "${node.kind}".`);
		}
		mergeDefinedProperties(node, props.listProperties as Partial<Record<keyof typeof node, unknown>>);
	}
	if (props.loader3DProperties !== undefined) {
		if (node.kind !== 'loader3D') {
			throw new Error(`Loader3D display props are not supported on display node kind "${node.kind}".`);
		}
		const properties = props.loader3DProperties;
		mergeDefinedProperties(node, {
			url: properties.url,
			fill: properties.fill,
			shrinkOnly: properties.shrinkOnly,
			autoSize: properties.autoSize,
			align: properties.align,
			vAlign: properties.vAlign,
			animationName: properties.animationName,
			skinName: properties.skinName,
			playing: properties.playing,
			frame: properties.frame,
			loop: properties.loop,
			color: properties.color,
			clearOnPublish: properties.clearOnPublish,
		});
	}
	if (props.componentInstanceProperties !== undefined) {
		if (node.kind !== 'component') {
			throw new Error(`Component instance props are not supported on display node kind "${node.kind}".`);
		}
		if (props.componentInstanceProperties === null) {
			delete node.instanceProperties;
		} else {
			node.instanceProperties = applyComponentInstancePropertiesUpdate(
				node.instanceProperties,
				props.componentInstanceProperties,
			);
		}
	}
	if (props.propertyOverrides !== undefined) {
		if (node.kind !== 'component') {
			throw new Error(`Component property overrides are not supported on display node kind "${node.kind}".`);
		}
		if (props.propertyOverrides.length === 0) {
			delete node.propertyOverrides;
		} else {
			node.propertyOverrides = props.propertyOverrides.map((entry) => ({
				target: entry.target,
				propertyId: entry.propertyId,
				value: entry.value,
			}));
		}
	}
	if (props.controllerOverrides !== undefined) {
		if (node.kind !== 'component') {
			throw new Error(`Component controller overrides are not supported on display node kind "${node.kind}".`);
		}
		if (props.controllerOverrides === '') {
			delete node.controllerOverrides;
		} else {
			node.controllerOverrides = props.controllerOverrides;
		}
	}
	if (props.pageController !== undefined) {
		if (!isPageControllerDisplayNode(node)) {
			throw new Error(`Page controller is not supported on display node kind "${node.kind}".`);
		}
		if (props.pageController === '') {
			delete node.pageController;
		} else {
			node.pageController = props.pageController;
		}
	}
}
