import { ProjectType } from './constants.js';

/**
 * Sprite atlas rotation direction expected by the target runtime.
 *
 * - `'ccw'` (`rotationDir = 0`): pixels rotated -90° CCW, Block 2 sprite stores swapped atlas rect.
 * - `'cw'` (`rotationDir = 1`): pixels rotated +90° CW, Block 2 sprite stores unrotated logical rect.
 */
export type AtlasRotationDirection = 'ccw' | 'cw';

/** Canonical protocol metadata for an official FairyGUI {@link ProjectType}. */
export interface ProjectTypeDescriptor {
	readonly id: ProjectType;
	/** Canonical `.fairy` `projectDescription@type` string emitted by {@link ProjectWriter}. */
	readonly canonicalName: string;
	/** Case-sensitive `.fairy` `projectDescription@type` strings accepted by {@link ProjectReader}. */
	readonly fairyNames: readonly string[];
	/** Lowercase CLI / alias tokens accepted when selecting this project type by name. */
	readonly cliAliases: readonly string[];
	/** Sprite atlas rotation convention used when encoding or decoding rotated atlas sprites. */
	readonly atlasRotationDirection: AtlasRotationDirection;
}

/** Authoritative metadata table for all 18 official FairyGUI project types. */
export const PROJECT_TYPE_DESCRIPTORS: readonly ProjectTypeDescriptor[] = [
	{
		id: ProjectType.Unity,
		canonicalName: 'Unity',
		fairyNames: ['Unity'],
		cliAliases: ['unity'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.Flash,
		canonicalName: 'Flash',
		fairyNames: ['Flash'],
		cliAliases: ['flash'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.Starling,
		canonicalName: 'Starling',
		fairyNames: ['Starling'],
		cliAliases: ['starling'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.CocosCreator,
		canonicalName: 'CocosCreator',
		fairyNames: ['CocosCreator'],
		cliAliases: ['cocoscreator', 'cocos'],
		atlasRotationDirection: 'cw',
	},
	{
		id: ProjectType.LayaBox,
		canonicalName: 'Layabox',
		fairyNames: ['Layabox', 'LayaBox'],
		cliAliases: ['layabox', 'laya'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.Egret,
		canonicalName: 'Egret',
		fairyNames: ['Egret'],
		cliAliases: ['egret'],
		atlasRotationDirection: 'cw',
	},
	{
		id: ProjectType.Haxe,
		canonicalName: 'Haxe',
		fairyNames: ['Haxe'],
		cliAliases: ['haxe'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.Pixi,
		canonicalName: 'Pixi',
		fairyNames: ['Pixi', 'PIXI'],
		cliAliases: ['pixi'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.LibGDX,
		canonicalName: 'LibGDX',
		fairyNames: ['LibGDX'],
		cliAliases: ['libgdx'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.Unreal,
		canonicalName: 'Unreal',
		fairyNames: ['Unreal'],
		cliAliases: ['unreal'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.CryEngine,
		canonicalName: 'CryEngine',
		fairyNames: ['CryEngine', 'Cry'],
		cliAliases: ['cryengine', 'cry'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.MonoGame,
		canonicalName: 'MonoGame',
		fairyNames: ['MonoGame'],
		cliAliases: ['monogame'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.Vision,
		canonicalName: 'Vision',
		fairyNames: ['Vision'],
		cliAliases: ['vision'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.Cocos2dx,
		canonicalName: 'Cocos2dx',
		fairyNames: ['Cocos2dx'],
		cliAliases: ['cocos2dx'],
		atlasRotationDirection: 'cw',
	},
	{
		id: ProjectType.Corona,
		canonicalName: 'Corona',
		fairyNames: ['Corona'],
		cliAliases: ['corona'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.ThreeJS,
		canonicalName: 'ThreeJS',
		fairyNames: ['ThreeJS'],
		cliAliases: ['threejs'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.CreateJS,
		canonicalName: 'CreateJS',
		fairyNames: ['CreateJS'],
		cliAliases: ['createjs'],
		atlasRotationDirection: 'ccw',
	},
	{
		id: ProjectType.DOM,
		canonicalName: 'DOM',
		fairyNames: ['DOM'],
		cliAliases: ['dom'],
		atlasRotationDirection: 'ccw',
	},
];

const DESCRIPTOR_BY_ID = new Map<number, ProjectTypeDescriptor>(
	PROJECT_TYPE_DESCRIPTORS.map((descriptor) => [descriptor.id, descriptor]),
);

const DESCRIPTOR_BY_FAIRY_NAME = new Map<string, ProjectTypeDescriptor>();
const DESCRIPTOR_BY_CLI_ALIAS = new Map<string, ProjectTypeDescriptor>();

for (const descriptor of PROJECT_TYPE_DESCRIPTORS) {
	for (const fairyName of descriptor.fairyNames) {
		DESCRIPTOR_BY_FAIRY_NAME.set(fairyName, descriptor);
	}
	for (const alias of descriptor.cliAliases) {
		DESCRIPTOR_BY_CLI_ALIAS.set(alias.toLowerCase(), descriptor);
	}
}

/** Return the descriptor for a numeric {@link ProjectType}, or `undefined` if unknown. */
export function getProjectTypeDescriptor(projectType: number): ProjectTypeDescriptor | undefined {
	return DESCRIPTOR_BY_ID.get(projectType);
}

/** Return `true` when `value` is one of the official {@link ProjectType} numeric IDs. */
export function isValidProjectType(value: number): value is ProjectType {
	return Number.isSafeInteger(value) && DESCRIPTOR_BY_ID.has(value);
}

/** Resolve a case-sensitive `.fairy` `projectDescription@type` string to its {@link ProjectType}. */
export function resolveFairyProjectType(typeStr: string): ProjectType | undefined {
	const normalized = typeStr.trim();
	if (!normalized) return undefined;
	return DESCRIPTOR_BY_FAIRY_NAME.get(normalized)?.id;
}

/** Format a numeric {@link ProjectType} into its canonical `.fairy` `projectDescription@type` string. */
export function formatFairyProjectType(projectType: number): string | undefined {
	return DESCRIPTOR_BY_ID.get(projectType)?.canonicalName;
}

/** Resolve a case-insensitive project type name or CLI alias to its {@link ProjectType}. */
export function resolveProjectTypeAlias(token: string): ProjectType | undefined {
	const normalized = token.trim().toLowerCase();
	if (!normalized) return undefined;
	return DESCRIPTOR_BY_CLI_ALIAS.get(normalized)?.id;
}

/**
 * Return `true` when the project type uses FairyGUI Editor `rotationDir = 1`
 * (+90° CW pixels, unrotated sprite rect), i.e. CocosCreator, Cocos2dx, or Egret.
 */
export function usesClockwiseAtlasRotation(projectType: number): boolean {
	return DESCRIPTOR_BY_ID.get(projectType)?.atlasRotationDirection === 'cw';
}
