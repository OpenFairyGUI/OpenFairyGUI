import type { UamProject } from './model.js';

export const UAM_BUILTIN_COMPONENT_EXTENSION_TYPES = [
	'Button',
	'Label',
	'ComboBox',
	'ProgressBar',
	'Slider',
	'ScrollBar',
] as const;

export type UamBuiltinComponentExtensionType = (typeof UAM_BUILTIN_COMPONENT_EXTENSION_TYPES)[number];

/** Empty string represents a plain GComponent base with no built-in extension element. */
export type UamComponentExtensionBaseType = '' | UamBuiltinComponentExtensionType;

/**
 * Host-supplied, data-only registration for a custom component extension.
 * Mirrors FairyGUI Editor's `RegisterComExtension(name, className, superClassName)`
 * without exposing mutable Document objects or executing plugin code in Core.
 */
export interface UamComponentExtensionDefinition {
	/** Stable extension class name / identifier persisted in `<component customExtention="..."/>`. */
	id: string;
	/** Human-readable display name shown in editor inspectors. */
	displayName: string;
	/** Resolved built-in base extension whose XML, UAM instance properties, and binary encoding apply. */
	baseExtensionType: UamComponentExtensionBaseType;
}

export interface UamComponentExtensionRegistry {
	readonly extensions: readonly UamComponentExtensionDefinition[];
	get(id: string): UamComponentExtensionDefinition | undefined;
	has(id: string): boolean;
	list(): readonly UamComponentExtensionDefinition[];
}

export type UamComponentExtensionRegistryInput =
	| UamComponentExtensionRegistry
	| readonly UamComponentExtensionDefinition[];

export type UamComponentExtensionValidationIssueCode =
	| 'invalid_component_extension_registry'
	| 'unknown_component_extension'
	| 'component_extension_base_mismatch';

export interface UamComponentExtensionValidationIssue {
	code: UamComponentExtensionValidationIssueCode;
	path: string;
	message: string;
	extensionId?: string;
	packageId?: string;
	resourceId?: string;
	nodeId?: string;
}

const BUILTIN_EXTENSION_SET: ReadonlySet<string> = new Set<string>(UAM_BUILTIN_COMPONENT_EXTENSION_TYPES);
const EXTENSION_ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const MAX_EXTENSION_ID_LENGTH = 128;
const MAX_EXTENSION_DISPLAY_NAME_LENGTH = 128;
const REGISTRY_BRAND = Symbol.for('openfairygui.uam.componentExtensionRegistry');

interface BrandedComponentExtensionRegistry extends UamComponentExtensionRegistry {
	readonly [REGISTRY_BRAND]: true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function isBrandedRegistry(value: unknown): value is BrandedComponentExtensionRegistry {
	return typeof value === 'object' && value !== null && REGISTRY_BRAND in value;
}

function cloneDefinition(definition: UamComponentExtensionDefinition): UamComponentExtensionDefinition {
	return Object.freeze({
		id: definition.id,
		displayName: definition.displayName,
		baseExtensionType: definition.baseExtensionType,
	});
}

export function validateComponentExtensionDefinitions(definitions: unknown): UamComponentExtensionValidationIssue[] {
	const issues: UamComponentExtensionValidationIssue[] = [];
	if (!Array.isArray(definitions)) {
		issues.push({
			code: 'invalid_component_extension_registry',
			path: 'componentExtensions',
			message: 'Component extension registry must be an array of definitions or a created registry.',
		});
		return issues;
	}
	const seenIds = new Set<string>();
	for (const [index, entry] of definitions.entries()) {
		const entryPath = `componentExtensions[${index}]`;
		if (!isPlainObject(entry)) {
			issues.push({
				code: 'invalid_component_extension_registry',
				path: entryPath,
				message: 'Component extension registration must be a plain object.',
			});
			continue;
		}
		for (const key of Object.keys(entry)) {
			if (key !== 'id' && key !== 'displayName' && key !== 'baseExtensionType') {
				issues.push({
					code: 'invalid_component_extension_registry',
					path: `${entryPath}.${key}`,
					message: `Unknown component extension registration field "${key}".`,
				});
			}
		}
		const id = entry.id;
		if (
			typeof id !== 'string' ||
			id.length === 0 ||
			id.length > MAX_EXTENSION_ID_LENGTH ||
			!EXTENSION_ID_PATTERN.test(id)
		) {
			issues.push({
				code: 'invalid_component_extension_registry',
				path: `${entryPath}.id`,
				message:
					'Component extension id must be a non-empty identifier (dot-separated ASCII identifier segments, max 128 chars).',
			});
		} else if (BUILTIN_EXTENSION_SET.has(id)) {
			issues.push({
				code: 'invalid_component_extension_registry',
				path: `${entryPath}.id`,
				message: `Component extension id "${id}" collides with a built-in extension type.`,
				extensionId: id,
			});
		} else if (seenIds.has(id)) {
			issues.push({
				code: 'invalid_component_extension_registry',
				path: `${entryPath}.id`,
				message: `Duplicate component extension id "${id}".`,
				extensionId: id,
			});
		} else {
			seenIds.add(id);
		}
		const displayName = entry.displayName;
		if (
			typeof displayName !== 'string' ||
			displayName.trim().length === 0 ||
			displayName.length > MAX_EXTENSION_DISPLAY_NAME_LENGTH
		) {
			issues.push({
				code: 'invalid_component_extension_registry',
				path: `${entryPath}.displayName`,
				message: 'Component extension displayName must be a non-empty string (max 128 chars).',
				...(typeof id === 'string' && id ? { extensionId: id } : {}),
			});
		}
		const baseExtensionType = entry.baseExtensionType;
		if (
			typeof baseExtensionType !== 'string' ||
			(baseExtensionType !== '' && !BUILTIN_EXTENSION_SET.has(baseExtensionType))
		) {
			issues.push({
				code: 'invalid_component_extension_registry',
				path: `${entryPath}.baseExtensionType`,
				message: `Component extension baseExtensionType must be "" or one of ${UAM_BUILTIN_COMPONENT_EXTENSION_TYPES.join(', ')}.`,
				...(typeof id === 'string' && id ? { extensionId: id } : {}),
			});
		}
	}
	return issues;
}

export function createComponentExtensionRegistry(
	definitions: readonly UamComponentExtensionDefinition[],
): UamComponentExtensionRegistry {
	const issues = validateComponentExtensionDefinitions(definitions);
	if (issues.length > 0) {
		throw new RangeError(
			`Invalid component extension registry:\n${issues.map((issue) => `- ${issue.path}: ${issue.message}`).join('\n')}`,
		);
	}
	const frozenList = Object.freeze(definitions.map(cloneDefinition));
	const byId = new Map<string, UamComponentExtensionDefinition>(frozenList.map((entry) => [entry.id, entry]));
	const registry: BrandedComponentExtensionRegistry = {
		[REGISTRY_BRAND]: true,
		extensions: frozenList,
		get(id: string) {
			return byId.get(id);
		},
		has(id: string) {
			return byId.has(id);
		},
		list() {
			return frozenList;
		},
	};
	return Object.freeze(registry);
}

export function resolveComponentExtensionRegistry(input: unknown): {
	registry?: UamComponentExtensionRegistry;
	issues: UamComponentExtensionValidationIssue[];
} {
	if (isBrandedRegistry(input)) {
		return { registry: input, issues: [] };
	}
	const rawDefinitions = isPlainObject(input) && Array.isArray(input.extensions) ? input.extensions : input;
	const issues = validateComponentExtensionDefinitions(rawDefinitions);
	if (issues.length > 0) return { issues };
	return {
		registry: createComponentExtensionRegistry(rawDefinitions as readonly UamComponentExtensionDefinition[]),
		issues: [],
	};
}

export function resolveComponentExtension(
	customExtensionId: string,
	extensionType: string,
	registry?: UamComponentExtensionRegistry,
): {
	customExtensionId: string;
	baseExtensionType: string;
	registered?: UamComponentExtensionDefinition;
} {
	if (!customExtensionId) {
		return { customExtensionId: '', baseExtensionType: extensionType };
	}
	const registered = registry?.get(customExtensionId);
	return {
		customExtensionId,
		baseExtensionType: registered ? registered.baseExtensionType : extensionType,
		...(registered ? { registered } : {}),
	};
}

export function validateUamComponentExtensions(
	project: UamProject,
	registry: UamComponentExtensionRegistry,
): UamComponentExtensionValidationIssue[] {
	const issues: UamComponentExtensionValidationIssue[] = [];
	const componentMap = new Map<string, { customExtensionId: string; extensionType: string }>();

	for (const [packageIndex, pkg] of project.packages.entries()) {
		for (const [resourceIndex, resource] of pkg.resources.entries()) {
			if (resource.kind !== 'component') continue;
			const { customExtensionId, extensionType } = resource.component.properties;
			componentMap.set(`${pkg.id}\u0000${resource.id}`, { customExtensionId, extensionType });
			if (!customExtensionId) continue;
			const basePath = `packages[${packageIndex}].resources[${resourceIndex}].component.properties`;
			const registered = registry.get(customExtensionId);
			if (!registered) {
				issues.push({
					code: 'unknown_component_extension',
					path: `${basePath}.customExtensionId`,
					message: `Custom component extension "${customExtensionId}" is not registered.`,
					extensionId: customExtensionId,
					packageId: pkg.id,
					resourceId: resource.id,
				});
				continue;
			}
			if (extensionType !== registered.baseExtensionType) {
				issues.push({
					code: 'component_extension_base_mismatch',
					path: `${basePath}.extensionType`,
					message: `Component "${pkg.id}/${resource.id}" with custom extension "${customExtensionId}" must use base extensionType "${registered.baseExtensionType}", found "${extensionType}".`,
					extensionId: customExtensionId,
					packageId: pkg.id,
					resourceId: resource.id,
				});
			}
		}
	}

	const DERIVED_NODE_EXTENSION_TYPE: Partial<Record<string, UamBuiltinComponentExtensionType>> = {
		button: 'Button',
		label: 'Label',
		comboBox: 'ComboBox',
		progressBar: 'ProgressBar',
		slider: 'Slider',
		scrollBar: 'ScrollBar',
	};

	for (const [packageIndex, pkg] of project.packages.entries()) {
		for (const [resourceIndex, resource] of pkg.resources.entries()) {
			if (resource.kind !== 'component') continue;
			for (const [nodeIndex, node] of resource.component.displayList.entries()) {
				let targetPackageId = '';
				let targetResourceId = '';
				let instanceExtensionType = '';
				let issuePath = '';
				if (node.kind === 'component' && node.instanceProperties) {
					targetPackageId = node.resource.packageId || pkg.id;
					targetResourceId = node.resource.resourceId;
					instanceExtensionType = node.instanceProperties.extensionType;
					issuePath = `packages[${packageIndex}].resources[${resourceIndex}].component.displayList[${nodeIndex}].instanceProperties`;
				} else if (node.kind in DERIVED_NODE_EXTENSION_TYPE && 'src' in node && node.src) {
					targetPackageId = ('packageId' in node && node.packageId) || pkg.id;
					targetResourceId = node.src;
					instanceExtensionType = DERIVED_NODE_EXTENSION_TYPE[node.kind]!;
					issuePath = `packages[${packageIndex}].resources[${resourceIndex}].component.displayList[${nodeIndex}].kind`;
				} else {
					continue;
				}
				const targetMeta = componentMap.get(`${targetPackageId}\u0000${targetResourceId}`);
				if (!targetMeta?.customExtensionId) continue;
				const registered = registry.get(targetMeta.customExtensionId);
				if (!registered) continue;
				if (instanceExtensionType !== registered.baseExtensionType) {
					issues.push({
						code: 'component_extension_base_mismatch',
						path: issuePath,
						message: `Component instance "${node.id}" targets custom extension "${targetMeta.customExtensionId}" whose base extensionType is "${registered.baseExtensionType}", not "${instanceExtensionType}".`,
						extensionId: targetMeta.customExtensionId,
						packageId: pkg.id,
						resourceId: resource.id,
						nodeId: node.id,
					});
				}
			}
		}
	}

	return issues;
}
