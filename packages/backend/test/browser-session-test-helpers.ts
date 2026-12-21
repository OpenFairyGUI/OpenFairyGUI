import fs from 'node:fs/promises';
import path from 'node:path';
import { deriveMovieClipModelFromJta } from '@openfairygui/core';
import {
	createDefaultUamComponentProperties,
	createDefaultUamPlainTextProperties,
	createDefaultUamTextProperties,
	type UamComponentResource,
	type UamGearBinding,
	type UamMovieClipResource,
	type UamPackage,
	type UamProject,
} from '@openfairygui/core/uam';
import { createUamDisplayNodeBase, getFixtureProjectPath } from '@openfairygui/test-utils';
import type { BackendAsyncStorageAdapter, BackendSessionLock } from '../src/index.js';

export const LAYABOX_PROJECT_PATH = getFixtureProjectPath(
	'FairyGUI-layabox',
	'demo/UIProject/FairyGUI-layabox-demo.fairy',
);

export function backendFailure<T extends { ok: boolean }>(result: T): Extract<T, { ok: false }> {
	if (result.ok) throw new Error('Expected a backend failure.');
	return result as Extract<T, { ok: false }>;
}

export class MemoryBrowserStorage implements BackendAsyncStorageAdapter {
	private readonly files = new Map<string, Uint8Array>();
	private readonly directories = new Set<string>(['.']);
	private readonly sessionLocks = new Set<string>();

	public hasFile(filePath: string): boolean {
		return this.files.has(this.normalize(filePath));
	}

	public hasDirectory(dirPath: string): boolean {
		return this.directories.has(this.normalize(dirPath));
	}

	public snapshot(): { files: Array<[string, number[]]>; directories: string[] } {
		return {
			files: [...this.files.entries()]
				.map(([filePath, data]) => [filePath, [...data]] as [string, number[]])
				.sort(([left], [right]) => left.localeCompare(right)),
			directories: [...this.directories].sort(),
		};
	}

	public async readFile(filePath: string): Promise<string> {
		const data = await this.readFileRaw(filePath);
		return new TextDecoder().decode(data);
	}

	public async readFileRaw(filePath: string): Promise<Uint8Array> {
		const data = this.files.get(this.normalize(filePath));
		if (!data) throw new Error(`Missing file: ${filePath}`);
		return new Uint8Array(data);
	}

	public async writeFile(filePath: string, content: string): Promise<void> {
		await this.writeFileRaw(filePath, new TextEncoder().encode(content));
	}

	public async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
		const normalized = this.normalize(filePath);
		await this.mkdir(this.parentDir(normalized), { recursive: true });
		this.files.set(normalized, new Uint8Array(data));
	}

	public async mkdir(dirPath: string, _options?: { recursive?: boolean }): Promise<void> {
		const normalized = this.normalize(dirPath);
		let current = '';
		for (const part of normalized.split('/').filter(Boolean)) {
			current = current ? `${current}/${part}` : part;
			this.directories.add(current);
		}
		this.directories.add(normalized || '.');
	}

	public async readdir(dirPath: string): Promise<string[]> {
		const normalized = this.normalize(dirPath);
		if (!this.directories.has(normalized)) throw new Error(`Missing directory: ${dirPath}`);
		const prefix = normalized === '.' ? '' : `${normalized}/`;
		const names = new Set<string>();
		for (const directory of this.directories) {
			if (directory === normalized || !directory.startsWith(prefix)) continue;
			const remainder = directory.slice(prefix.length);
			const [name] = remainder.split('/');
			if (name) names.add(name);
		}
		for (const filePath of this.files.keys()) {
			if (!filePath.startsWith(prefix)) continue;
			const remainder = filePath.slice(prefix.length);
			const [name] = remainder.split('/');
			if (name) names.add(name);
		}
		return [...names].sort();
	}

	public async exists(filePath: string): Promise<boolean> {
		const normalized = this.normalize(filePath);
		return this.files.has(normalized) || this.directories.has(normalized);
	}

	public async stat(filePath: string): Promise<{ kind: 'file' | 'directory' }> {
		const normalized = this.normalize(filePath);
		if (this.files.has(normalized)) return { kind: 'file' };
		if (this.directories.has(normalized)) return { kind: 'directory' };
		throw new Error(`Missing path: ${filePath}`);
	}

	public async acquireSessionLock(lockPath: string): Promise<BackendSessionLock> {
		const normalized = this.normalize(lockPath);
		if (this.sessionLocks.has(normalized)) {
			const error = new Error(`Session lock is already held: ${normalized}`) as Error & { code: string };
			error.code = 'EEXIST';
			throw error;
		}
		this.sessionLocks.add(normalized);
		let released = false;
		return {
			writeMetadata(): Promise<void> {
				return Promise.resolve();
			},
			release: (): Promise<void> => {
				if (!released) {
					released = true;
					this.sessionLocks.delete(normalized);
				}
				return Promise.resolve();
			},
		};
	}

	public async unlink(filePath: string): Promise<void> {
		this.files.delete(this.normalize(filePath));
	}

	public async rmdir(dirPath: string): Promise<void> {
		const normalized = this.normalize(dirPath);
		const prefix = `${normalized}/`;
		if (!this.directories.has(normalized)) throw new Error(`Missing directory: ${dirPath}`);
		if (
			[...this.directories].some((directory) => directory !== normalized && directory.startsWith(prefix)) ||
			[...this.files.keys()].some((filePath) => filePath.startsWith(prefix))
		) {
			throw new Error(`Directory is not empty: ${dirPath}`);
		}
		this.directories.delete(normalized);
	}

	private normalize(filePath: string): string {
		return (
			filePath
				.replace(/\\/g, '/')
				.replace(/\/+/g, '/')
				.replace(/^\.\/+/, '')
				.replace(/^\/+/, '')
				.replace(/\/+$/, '') || '.'
		);
	}

	private parentDir(filePath: string): string {
		const parts = this.normalize(filePath).split('/').filter(Boolean);
		parts.pop();
		return parts.join('/') || '.';
	}
}

export class FakeWebLockManager {
	private readonly heldNames = new Set<string>();

	public abandonAll(): void {
		this.heldNames.clear();
	}

	public request<T>(name: string, options: LockOptions, callback: LockGrantedCallback<T>): Promise<T> {
		const available = !this.heldNames.has(name);
		const lock = available ? ({ name, mode: options.mode ?? 'exclusive' } as Lock) : null;
		if (lock) this.heldNames.add(name);
		return Promise.resolve(callback(lock)).finally(() => {
			if (lock) this.heldNames.delete(name);
		});
	}
}

export function installWebLockManager(lockManager: FakeWebLockManager): () => void {
	const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
	Object.defineProperty(globalThis, 'navigator', {
		configurable: true,
		enumerable: true,
		value: { locks: lockManager },
	});
	return () => {
		if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
		else Reflect.deleteProperty(globalThis, 'navigator');
	};
}

export class FailingMemoryBrowserStorage extends MemoryBrowserStorage {
	private failRawWritePath: string | null = null;

	public failRawWritesAt(filePath: string): void {
		this.failRawWritePath = filePath.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '');
	}

	public override async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
		const normalized = filePath.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '');
		if (normalized === this.failRawWritePath) {
			throw new Error(`Injected browser storage raw write failure: ${filePath}`);
		}
		await super.writeFileRaw(filePath, data);
	}
}

export class PausingMemoryBrowserStorage extends MemoryBrowserStorage {
	public writeAttempts = 0;
	private releaseWrite = (): void => undefined;
	private readonly resumeWrite = new Promise<void>((resolve) => {
		this.releaseWrite = resolve;
	});
	private markWriteStarted = (): void => undefined;
	public readonly writeStarted = new Promise<void>((resolve) => {
		this.markWriteStarted = resolve;
	});
	private paused = true;

	public continueWrite(): void {
		this.releaseWrite();
	}

	public override async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
		this.writeAttempts += 1;
		if (this.paused) {
			this.paused = false;
			this.markWriteStarted();
			await this.resumeWrite;
		}
		await super.writeFileRaw(filePath, data);
	}
}

export function createMovieClipResource(
	id: string,
	fileName: string,
	sourceBytes: Uint8Array,
	smoothing = true,
): UamMovieClipResource {
	const derived = deriveMovieClipModelFromJta(sourceBytes);
	return {
		kind: 'movieClip',
		id,
		name: fileName.replace(/\.jta$/i, ''),
		path: '/movieclips',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		fileName,
		dimensions: derived.dimensions,
		movieClip: {
			interval: derived.interval,
			repeatDelay: derived.repeatDelay,
			swing: derived.swing,
			smoothing,
			frames: derived.frames.map(({ textureIndex: _textureIndex, ...frame }) => ({ ...frame, spriteId: '' })),
		},
		sourceBytes,
	};
}

export async function copyDirectoryToStorage(
	storage: MemoryBrowserStorage,
	sourceDirectory: string,
	targetDirectory: string,
): Promise<void> {
	await storage.mkdir(targetDirectory, { recursive: true });
	for (const entry of await fs.readdir(sourceDirectory, { withFileTypes: true })) {
		const sourcePath = path.join(sourceDirectory, entry.name);
		const targetPath = `${targetDirectory}/${entry.name}`;
		if (entry.isDirectory()) {
			await copyDirectoryToStorage(storage, sourcePath, targetPath);
			continue;
		}
		if (!entry.isFile()) continue;
		const data = await fs.readFile(sourcePath);
		await storage.writeFileRaw(targetPath, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
	}
}

export function findHydratedImage(project: UamProject): {
	packageId: string;
	packageName: string;
	resourceId: string;
	name: string;
	path: string;
	fileName: string;
	bytes: Uint8Array;
} {
	for (const pkg of project.packages) {
		for (const resource of pkg.resources) {
			if (resource.kind !== 'image' || !(resource.sourceBytes instanceof Uint8Array)) continue;
			return {
				packageId: pkg.id,
				packageName: pkg.name,
				resourceId: resource.id,
				name: resource.name,
				path: resource.path,
				fileName: resource.fileName ?? '',
				bytes: new Uint8Array(resource.sourceBytes),
			};
		}
	}
	throw new Error('Expected the LayaBox fixture to contain a hydrated image resource.');
}

export function findGearTarget(project: UamProject): {
	packageId: string;
	componentResourceId: string;
	displayNodeId: string;
	controllerName: string;
} {
	for (const pkg of project.packages) {
		for (const resource of pkg.resources) {
			if (resource.kind !== 'component') continue;
			for (const controller of resource.component.controllers) {
				if (controller.pages.length === 0) continue;
				for (const node of resource.component.displayList) {
					if (node.gears.some((gear) => gear.controllerName === controller.name)) continue;
					return {
						packageId: pkg.id,
						componentResourceId: resource.id,
						displayNodeId: node.id,
						controllerName: controller.name,
					};
				}
			}
		}
	}
	throw new Error('Expected the LayaBox fixture to contain a display node without controller gears.');
}

export function findDisplayNode(project: UamProject, target: ReturnType<typeof findGearTarget>) {
	const pkg = project.packages.find((candidate) => candidate.id === target.packageId);
	const component = pkg?.resources.find((resource) => resource.id === target.componentResourceId);
	if (component?.kind !== 'component') return null;
	return component.component.displayList.find((node) => node.id === target.displayNodeId) ?? null;
}

export function findComponent(
	project: UamProject,
	packageId: string,
	componentResourceId: string,
): UamComponentResource | null {
	const resource = project.packages
		.find((pkg) => pkg.id === packageId)
		?.resources.find((candidate) => candidate.id === componentResourceId);
	return resource?.kind === 'component' ? resource : null;
}

export function createLifecyclePackage(): UamPackage {
	return {
		id: 'pkg002',
		name: 'Overlay',
		compressPNG: null,
		jpegQuality: null,
		publish: {
			name: '',
			path: '',
			branchPath: '',
			packageCount: 0,
			genCode: false,
			codePath: '',
			useGlobalAtlasSettings: true,
			maxAtlasSize: 2048,
			sizeOption: 'pot',
			forceSquare: false,
			allowRotation: false,
			paging: true,
			extractAlpha: false,
			maxAtlasIndex: 10,
			atlases: [],
			excludedResourceIds: [],
		},
		branchNames: [],
		folders: [],
		resources: [],
	};
}

export function createLifecyclePlainTextProperties() {
	return {
		...createDefaultUamPlainTextProperties(),
		text: 'Popup',
		fontSize: 16,
		color: '#ffffff',
		align: 1,
		vAlign: 2,
		leading: 5,
		letterSpacing: 2,
		autoSize: 3,
		singleLine: true,
		autoClearText: true,
		underlaySoftness: 0.25,
		ubbEnabled: true,
		underline: true,
		italic: true,
		bold: true,
		strikethrough: true,
		strokeColor: '#112233',
		strokeSize: 0.5,
		shadowColor: '#445566',
		shadowOffset: { x: 0, y: 2 },
		demoText: 'Popup preview',
		templateVarsEnabled: true,
		faceDilate: 0.125,
	};
}

export function createLifecycleComponent(id = 'cmp002', name = 'Popup'): UamComponentResource {
	return {
		kind: 'component',
		id,
		name,
		path: '/',
		exported: true,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 160, height: 80 },
			properties: createDefaultUamComponentProperties(),
			customData: '',
			displayList: [
				{
					...createUamDisplayNodeBase('popup-title', 'title'),
					kind: 'text',
					...createLifecyclePlainTextProperties(),
					id: 'popup-title',
					name: 'title',
					position: { x: 8, y: 8 },
					size: { width: 120, height: 24 },
					visible: true,
					touchable: true,
					grayed: false,
					alpha: 1,
					rotation: 0,
					customData: '',
					relations: [],
					gears: [],
					group: '',
				},
				{
					...createUamDisplayNodeBase('popup-rich', 'rich'),
					kind: 'richText',
					...createDefaultUamTextProperties(),
					id: 'popup-rich',
					name: 'rich',
					position: { x: 8, y: 34 },
					size: { width: 120, height: 20 },
					visible: true,
					touchable: true,
					grayed: false,
					alpha: 1,
					rotation: 0,
					customData: '',
					relations: [],
					gears: [],
					group: '',
					text: '[b]Rich[/b]',
					fontSize: 15,
					color: '#aabbcc',
					autoSize: 4,
					underlaySoftness: 0.125,
					strokeColor: '#223344',
					strokeSize: 0.25,
					shadowColor: '#556677',
					shadowOffset: { x: 0, y: 1 },
				},
				{
					...createUamDisplayNodeBase('popup-input', 'input'),
					kind: 'textInput',
					...createDefaultUamPlainTextProperties(),
					id: 'popup-input',
					name: 'input',
					position: { x: 8, y: 56 },
					size: { width: 120, height: 20 },
					visible: true,
					touchable: true,
					grayed: false,
					alpha: 1,
					rotation: 0,
					customData: '',
					relations: [],
					gears: [],
					group: '',
					text: 'Input',
					fontSize: 14,
					color: '#ddeeff',
					autoSize: 4,
					demoText: 'Input preview',
					templateVarsEnabled: true,
					faceDilate: 0.25,
					underlaySoftness: 0.5,
					ubbEnabled: true,
					strokeColor: '#334455',
					strokeSize: 0.75,
					shadowColor: '#667788',
					shadowOffset: { x: 0, y: 3 },
					promptText: 'Type',
					maxLength: 20,
					restrict: 'A-Z',
					password: false,
					keyboardType: 3,
				},
			],
			controllers: [],
			transitions: [],
		},
	};
}

export function createNonLookGears(controllerName: string, pageIds: readonly string[]): UamGearBinding[] {
	const [firstPageId, secondPageId = firstPageId] = pageIds;
	if (!firstPageId) throw new Error('Expected controller page ids.');
	const common = {
		controllerName,
		condition: '',
		positionsInPercent: false,
		tween: false,
		tweenDuration: 0.3,
		tweenDelay: 0,
		easeType: 5,
		customEasePath: '',
	};
	return [
		{ kind: 'display', name: 'display', controllerName, visibleOnPageIds: [firstPageId] },
		{ kind: 'display2', name: 'display2', controllerName, visibleOnPageIds: [secondPageId], condition: '1' },
		{
			kind: 'xy',
			name: 'xy',
			...common,
			states: [{ pageId: firstPageId, value: { x: 12, y: 18 } }],
			defaultValue: { x: 0, y: 0 },
		},
		{
			kind: 'size',
			name: 'size',
			...common,
			states: [{ pageId: firstPageId, value: { width: 48, height: 36, scaleX: 1.2, scaleY: 0.8 } }],
			defaultValue: { width: 24, height: 20, scaleX: 1, scaleY: 1 },
		},
		{
			kind: 'color',
			name: 'color',
			...common,
			states: [{ pageId: firstPageId, value: { color: '#ff00ff', outlineColor: null } }],
			defaultValue: { color: '#ffffff', outlineColor: null },
		},
		{
			kind: 'animation',
			name: 'animation',
			...common,
			states: [
				{ pageId: firstPageId, value: { frame: 3, playing: false, animationName: 'run', skinName: 'hero' } },
			],
			defaultValue: { frame: 0, playing: true, animationName: '', skinName: '' },
		},
		{
			kind: 'text',
			name: 'text',
			...common,
			states: [{ pageId: firstPageId, value: { text: 'Alert' } }],
			defaultValue: { text: 'Idle' },
		},
		{
			kind: 'icon',
			name: 'icon',
			...common,
			states: [{ pageId: firstPageId, value: { icon: 'ui://icon' } }],
			defaultValue: { icon: '' },
		},
		{
			kind: 'fontSize',
			name: 'font-size',
			...common,
			states: [{ pageId: firstPageId, value: { fontSize: 28 } }],
			defaultValue: { fontSize: 16 },
		},
	];
}

export function updateNonLookGear(gear: UamGearBinding, pageId: string): UamGearBinding {
	switch (gear.kind) {
		case 'display':
			return { ...gear, visibleOnPageIds: [pageId] };
		case 'display2':
			return { ...gear, visibleOnPageIds: [pageId], condition: '2' };
		case 'xy':
			return { ...gear, states: [{ pageId, value: { x: 30, y: 40 } }], defaultValue: { x: 3, y: 4 } };
		case 'size':
			return {
				...gear,
				states: [{ pageId, value: { width: 60, height: 44, scaleX: 1.1, scaleY: 1.3 } }],
				defaultValue: { width: 30, height: 28, scaleX: 1, scaleY: 1 },
			};
		case 'color':
			return {
				...gear,
				states: [{ pageId, value: { color: '#00ff00', outlineColor: null } }],
				defaultValue: { color: '#111111', outlineColor: null },
			};
		case 'animation':
			return {
				...gear,
				states: [{ pageId, value: { frame: 7, playing: true, animationName: 'idle', skinName: 'alt' } }],
				defaultValue: { frame: 1, playing: false, animationName: '', skinName: '' },
			};
		case 'text':
			return { ...gear, states: [{ pageId, value: { text: 'Updated' } }], defaultValue: { text: 'Default' } };
		case 'icon':
			return {
				...gear,
				states: [{ pageId, value: { icon: 'ui://updated-icon' } }],
				defaultValue: { icon: 'ui://default-icon' },
			};
		case 'fontSize':
			return { ...gear, states: [{ pageId, value: { fontSize: 32 } }], defaultValue: { fontSize: 18 } };
		case 'look':
			throw new Error('Expected a non-look gear.');
	}
}
