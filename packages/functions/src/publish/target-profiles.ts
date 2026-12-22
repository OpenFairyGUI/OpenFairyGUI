import { ProjectType, formatFairyProjectType } from '@openfairygui/core';

/** Verification and support tier for a FairyGUI {@link ProjectType} publish target. */
export type PublishTargetSupportTier = 'tier1' | 'generic-binary' | 'project-io-only';

/** Declarative publish capability profile for a FairyGUI {@link ProjectType}. */
export interface PublishTargetProfile {
	readonly projectType: ProjectType;
	/** Lowercase stable target key used by browser/host APIs (for example `'unity'`, `'layabox'`, `'cocoscreator'`). */
	readonly key: string;
	/** Current publish verification tier for this project type. */
	readonly supportTier: PublishTargetSupportTier;
	readonly binary: {
		/** Default published description file extension when not overridden. */
		readonly defaultExtension: string;
		/** Whether `Publish.json` `fileExtension` may customize the binary extension. */
		readonly allowCustomExtension: boolean;
		/** Suffix appended before `.ext` when using the default binary extension (Unity: `'_fui'`). */
		readonly packageFileSuffix: string;
		/** Whether the target runtime accepts raw-deflate compressed package data. */
		readonly compression: 'forbidden' | 'optional';
	};
	readonly atlas: {
		/** Whether the target project type uses sprite atlases in FairyGUI. */
		readonly supported: boolean;
		/** Whether the target runtime supports 90° rotated atlas sprites. */
		readonly allowRotation: boolean;
		/** Whether the target supports split RGB + `!a.png` alpha extraction. */
		readonly supportsExtractAlpha: boolean;
		/** Preserve input resource order when MaxRects packing scores tie. */
		readonly preserveInputOrderOnTie: boolean;
		/** Allow single untrimmed PNG packages to bypass atlas packing and emit directly. */
		readonly directSingleImageOutput: boolean;
	};
	readonly externalResources: {
		/** Append `.txt` to published `.atlas` sidecar files (Unity TextAsset convention). */
		readonly appendTxtToAtlas: boolean;
		/** Append `.bytes` to published Spine `.skel` files (Unity TextAsset convention). */
		readonly appendBytesToSpineSkel: boolean;
	};
	/** Whether `publishBrowser()` permits publishing for this target. */
	readonly browserPublishable: boolean;
}

/** Browser-publishable target keys accepted by `publishBrowser()`. */
export const BROWSER_PUBLISH_PROJECT_TYPES = ['layabox', 'cocoscreator', 'unity', 'threejs', 'egret'] as const;

/** Target key accepted by `publishBrowser({ projectType })`. */
export type BrowserPublishProjectType = (typeof BROWSER_PUBLISH_PROJECT_TYPES)[number];

const DEFAULT_GENERIC_BINARY_PROFILE: Omit<PublishTargetProfile, 'projectType' | 'key'> = {
	supportTier: 'generic-binary',
	binary: {
		defaultExtension: 'fui',
		allowCustomExtension: true,
		packageFileSuffix: '',
		compression: 'optional',
	},
	atlas: {
		supported: true,
		allowRotation: true,
		supportsExtractAlpha: false,
		preserveInputOrderOnTie: true,
		directSingleImageOutput: false,
	},
	externalResources: {
		appendTxtToAtlas: false,
		appendBytesToSpineSkel: false,
	},
	browserPublishable: false,
};

function createGenericBinaryProfile(
	projectType: ProjectType,
	key: string,
	overrides?: {
		supportTier?: PublishTargetSupportTier;
		binary?: Partial<PublishTargetProfile['binary']>;
		atlas?: Partial<PublishTargetProfile['atlas']>;
		externalResources?: Partial<PublishTargetProfile['externalResources']>;
		browserPublishable?: boolean;
	},
): PublishTargetProfile {
	return {
		projectType,
		key,
		supportTier: overrides?.supportTier ?? DEFAULT_GENERIC_BINARY_PROFILE.supportTier,
		binary: {
			...DEFAULT_GENERIC_BINARY_PROFILE.binary,
			...overrides?.binary,
		},
		atlas: {
			...DEFAULT_GENERIC_BINARY_PROFILE.atlas,
			...overrides?.atlas,
		},
		externalResources: {
			...DEFAULT_GENERIC_BINARY_PROFILE.externalResources,
			...overrides?.externalResources,
		},
		browserPublishable: overrides?.browserPublishable ?? DEFAULT_GENERIC_BINARY_PROFILE.browserPublishable,
	};
}

function createProjectIoOnlyProfile(
	projectType: ProjectType,
	key: string,
	atlasSupported: boolean,
): PublishTargetProfile {
	return {
		projectType,
		key,
		supportTier: 'project-io-only',
		binary: {
			defaultExtension: 'zip',
			allowCustomExtension: true,
			packageFileSuffix: '',
			compression: 'optional',
		},
		atlas: {
			supported: atlasSupported,
			allowRotation: false,
			supportsExtractAlpha: false,
			preserveInputOrderOnTie: false,
			directSingleImageOutput: false,
		},
		externalResources: {
			appendTxtToAtlas: false,
			appendBytesToSpineSkel: false,
		},
		browserPublishable: false,
	};
}

/** Declarative publish target profiles for all 18 official FairyGUI project types. */
export const PUBLISH_TARGET_PROFILES: readonly PublishTargetProfile[] = [
	createGenericBinaryProfile(ProjectType.Unity, 'unity', {
		supportTier: 'tier1',
		binary: {
			defaultExtension: 'bytes',
			allowCustomExtension: false,
			packageFileSuffix: '_fui',
			compression: 'forbidden',
		},
		atlas: {
			allowRotation: true,
			supportsExtractAlpha: true,
			preserveInputOrderOnTie: false,
			directSingleImageOutput: true,
		},
		externalResources: {
			appendTxtToAtlas: true,
			appendBytesToSpineSkel: true,
		},
		browserPublishable: true,
	}),
	createProjectIoOnlyProfile(ProjectType.Flash, 'flash', false),
	createProjectIoOnlyProfile(ProjectType.Starling, 'starling', true),
	createGenericBinaryProfile(ProjectType.CocosCreator, 'cocoscreator', {
		supportTier: 'tier1',
		binary: {
			defaultExtension: 'bin',
			allowCustomExtension: true,
			packageFileSuffix: '',
			compression: 'forbidden',
		},
		atlas: {
			allowRotation: true,
			supportsExtractAlpha: false,
			preserveInputOrderOnTie: false,
			directSingleImageOutput: false,
		},
		browserPublishable: true,
	}),
	createGenericBinaryProfile(ProjectType.LayaBox, 'layabox', {
		supportTier: 'tier1',
		binary: {
			defaultExtension: 'fui',
			allowCustomExtension: true,
			packageFileSuffix: '',
			compression: 'optional',
		},
		atlas: {
			allowRotation: false,
			supportsExtractAlpha: false,
			preserveInputOrderOnTie: true,
			directSingleImageOutput: false,
		},
		browserPublishable: true,
	}),
	createGenericBinaryProfile(ProjectType.Egret, 'egret', {
		supportTier: 'tier1',
		binary: {
			defaultExtension: 'fui',
			allowCustomExtension: true,
			packageFileSuffix: '',
			compression: 'optional',
		},
		atlas: {
			allowRotation: true,
			supportsExtractAlpha: false,
			preserveInputOrderOnTie: true,
			directSingleImageOutput: false,
		},
		browserPublishable: true,
	}),
	createProjectIoOnlyProfile(ProjectType.Haxe, 'haxe', false),
	createGenericBinaryProfile(ProjectType.Pixi, 'pixi'),
	createGenericBinaryProfile(ProjectType.LibGDX, 'libgdx'),
	createGenericBinaryProfile(ProjectType.Unreal, 'unreal', {
		supportTier: 'tier1',
		binary: {
			defaultExtension: 'fui',
			allowCustomExtension: true,
			packageFileSuffix: '',
			compression: 'forbidden',
		},
		atlas: {
			allowRotation: true,
			supportsExtractAlpha: false,
			preserveInputOrderOnTie: false,
			directSingleImageOutput: false,
		},
	}),
	createGenericBinaryProfile(ProjectType.CryEngine, 'cryengine'),
	createGenericBinaryProfile(ProjectType.MonoGame, 'monogame'),
	createGenericBinaryProfile(ProjectType.Vision, 'vision'),
	createGenericBinaryProfile(ProjectType.Cocos2dx, 'cocos2dx', {
		supportTier: 'tier1',
		binary: {
			defaultExtension: 'fui',
			allowCustomExtension: true,
			packageFileSuffix: '',
			compression: 'forbidden',
		},
		atlas: {
			allowRotation: true,
			supportsExtractAlpha: true,
			preserveInputOrderOnTie: false,
			directSingleImageOutput: false,
		},
	}),
	createGenericBinaryProfile(ProjectType.Corona, 'corona'),
	createGenericBinaryProfile(ProjectType.ThreeJS, 'threejs', {
		supportTier: 'tier1',
		binary: {
			defaultExtension: 'fui',
			allowCustomExtension: true,
			packageFileSuffix: '',
			compression: 'forbidden',
		},
		atlas: {
			allowRotation: false,
			supportsExtractAlpha: false,
			preserveInputOrderOnTie: true,
			directSingleImageOutput: true,
		},
		browserPublishable: true,
	}),
	createGenericBinaryProfile(ProjectType.CreateJS, 'createjs'),
	createGenericBinaryProfile(ProjectType.DOM, 'dom'),
];

const PROFILE_BY_PROJECT_TYPE = new Map<number, PublishTargetProfile>(
	PUBLISH_TARGET_PROFILES.map((profile) => [profile.projectType, profile]),
);

const BROWSER_PROFILE_BY_KEY = new Map<string, PublishTargetProfile>(
	PUBLISH_TARGET_PROFILES.filter((profile) => profile.browserPublishable).map((profile) => [profile.key, profile]),
);

/** Look up the publish target profile for a numeric {@link ProjectType}. */
export function getPublishTargetProfile(projectType: number): PublishTargetProfile {
	const profile = PROFILE_BY_PROJECT_TYPE.get(projectType);
	if (!profile) {
		throw new Error(`publish: Unsupported project type "${String(projectType)}".`);
	}
	return profile;
}

/**
 * Look up the publish target profile and fail closed for project-I/O-only legacy types
 * (such as Flash, Starling, and Haxe) that do not support FairyGUI V7 binary publishing.
 */
export function assertPublishableTargetProfile(projectType: number): PublishTargetProfile {
	const profile = getPublishTargetProfile(projectType);
	if (profile.supportTier === 'project-io-only') {
		const name = formatFairyProjectType(projectType) ?? String(projectType);
		throw new Error(`publish: Project type "${name}" is not supported for binary publishing (project I/O only).`);
	}
	return profile;
}

/** Resolve a `publishBrowser` string target key to its numeric {@link ProjectType}. */
export function resolveBrowserPublishProjectType(value: string): ProjectType | undefined {
	return BROWSER_PROFILE_BY_KEY.get(value)?.projectType;
}

/** Map a numeric {@link ProjectType} to its `publishBrowser` target key if supported. */
export function getBrowserPublishProjectTypeKey(projectType: number): BrowserPublishProjectType | undefined {
	const profile = PROFILE_BY_PROJECT_TYPE.get(projectType);
	if (!profile?.browserPublishable) return undefined;
	return profile.key as BrowserPublishProjectType;
}
