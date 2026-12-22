import test from 'ava';
import {
	Document,
	PROJECT_TYPE_DESCRIPTORS,
	ProjectType,
	formatFairyProjectType,
	getProjectTypeDescriptor,
	isValidProjectType,
	resolveFairyProjectType,
	resolveProjectTypeAlias,
	usesClockwiseAtlasRotation,
} from '../src/index.js';
import { BinaryReader, BinaryWriter } from '../src/project-io.js';
import type { FileSystem } from '../src/io/file-system.js';

function createMemoryFs(): FileSystem & { readonly files: Map<string, Uint8Array> } {
	const files = new Map<string, Uint8Array>();
	return {
		files,
		async readFile(filePath: string) {
			const data = files.get(filePath);
			if (!data) throw new Error(`File not found: ${filePath}`);
			return new TextDecoder().decode(data);
		},
		async readFileRaw(filePath: string) {
			const data = files.get(filePath);
			if (!data) throw new Error(`File not found: ${filePath}`);
			return data.slice();
		},
		async writeFile(filePath: string, content: string) {
			files.set(filePath, new TextEncoder().encode(content));
		},
		async writeFileRaw(filePath: string, data: Uint8Array) {
			files.set(filePath, data.slice());
		},
		async mkdir() {},
		async readdir() {
			return [];
		},
		async exists(filePath: string) {
			return files.has(filePath);
		},
		join(...parts: string[]) {
			return parts.join('/');
		},
		dirname(filePath: string) {
			const index = filePath.lastIndexOf('/');
			return index >= 0 ? filePath.slice(0, index) : '';
		},
	};
}

test('PROJECT_TYPE_DESCRIPTORS covers all 18 official ProjectType values uniquely', (t) => {
	const enumValues = Object.values(ProjectType).filter((value): value is ProjectType => typeof value === 'number');
	t.is(PROJECT_TYPE_DESCRIPTORS.length, enumValues.length);
	t.is(PROJECT_TYPE_DESCRIPTORS.length, 18);

	const seenIds = new Set<number>();
	const seenFairyNames = new Set<string>();
	const seenCliAliases = new Set<string>();

	for (const descriptor of PROJECT_TYPE_DESCRIPTORS) {
		t.false(seenIds.has(descriptor.id), `duplicate descriptor id: ${descriptor.id}`);
		seenIds.add(descriptor.id);
		t.true(isValidProjectType(descriptor.id));
		t.is(getProjectTypeDescriptor(descriptor.id), descriptor);
		t.is(formatFairyProjectType(descriptor.id), descriptor.canonicalName);
		t.true(descriptor.fairyNames.includes(descriptor.canonicalName));

		for (const fairyName of descriptor.fairyNames) {
			t.false(seenFairyNames.has(fairyName), `duplicate fairy name: ${fairyName}`);
			seenFairyNames.add(fairyName);
			t.is(resolveFairyProjectType(fairyName), descriptor.id);
		}
		for (const alias of descriptor.cliAliases) {
			t.false(seenCliAliases.has(alias), `duplicate cli alias: ${alias}`);
			seenCliAliases.add(alias);
			t.is(resolveProjectTypeAlias(alias), descriptor.id);
			t.is(resolveProjectTypeAlias(alias.toUpperCase()), descriptor.id);
		}
	}

	t.false(isValidProjectType(-1));
	t.false(isValidProjectType(18));
	t.false(isValidProjectType(1.5));
	t.is(getProjectTypeDescriptor(999), undefined);
	t.is(formatFairyProjectType(999), undefined);
	t.is(resolveFairyProjectType(''), undefined);
	t.is(resolveFairyProjectType('Godot'), undefined);
	t.is(resolveFairyProjectType('unity'), undefined, 'fairy name lookup remains case-sensitive');
	t.is(resolveProjectTypeAlias(''), undefined);
	t.is(resolveProjectTypeAlias('godot'), undefined);
});

test('ProjectType aliases and clockwise rotation convention match editor protocol', (t) => {
	t.is(resolveFairyProjectType('Layabox'), ProjectType.LayaBox);
	t.is(resolveFairyProjectType('LayaBox'), ProjectType.LayaBox);
	t.is(resolveFairyProjectType('Pixi'), ProjectType.Pixi);
	t.is(resolveFairyProjectType('PIXI'), ProjectType.Pixi);
	t.is(resolveFairyProjectType('CryEngine'), ProjectType.CryEngine);
	t.is(resolveFairyProjectType('Cry'), ProjectType.CryEngine);
	t.is(resolveProjectTypeAlias('laya'), ProjectType.LayaBox);
	t.is(resolveProjectTypeAlias('cocos'), ProjectType.CocosCreator);
	t.is(resolveProjectTypeAlias('cry'), ProjectType.CryEngine);

	const clockwiseTypes = new Set<ProjectType>([ProjectType.CocosCreator, ProjectType.Cocos2dx, ProjectType.Egret]);
	for (const descriptor of PROJECT_TYPE_DESCRIPTORS) {
		t.is(
			usesClockwiseAtlasRotation(descriptor.id),
			clockwiseTypes.has(descriptor.id),
			`rotation direction for ${descriptor.canonicalName}`,
		);
	}
	t.false(usesClockwiseAtlasRotation(999));
});

test('BinaryWriter honors options.projectType override without mutating Document root', async (t) => {
	const doc = new Document();
	doc.getRoot().setProjectType(ProjectType.Unity);
	const pkg = doc.createPackage('RotDemo').setId('rotdemo1');
	const image = doc
		.createImageResource('card')
		.setId('card01')
		.setPath('/')
		.setFileName('card.png')
		.setWidth(20)
		.setHeight(10)
		.setExported(true);
	pkg.addResource(image);

	const atlas = doc.createAtlas('atlas0').setIndex(0).setFile('atlas0.png').setWidth(64).setHeight(64);
	const sprite = doc
		.createSprite('card01')
		.setItemId('card01')
		.setAtlas(atlas)
		.setRectX(0)
		.setRectY(0)
		.setRectWidth(20)
		.setRectHeight(10)
		.setRotated(true)
		.setOffsetX(0)
		.setOffsetY(0)
		.setOriginalWidth(20)
		.setOriginalHeight(10);
	atlas.addSprite(sprite);
	pkg.addAtlas(atlas);

	const fs = createMemoryFs();
	const writer = new BinaryWriter(fs);
	await writer.write(doc, 'out/RotDemo.bin', { projectType: ProjectType.CocosCreator });

	t.is(doc.getRoot().getProjectType(), ProjectType.Unity, 'Document root projectType is not mutated');

	const reader = new BinaryReader(fs, { projectType: ProjectType.CocosCreator });
	const readDoc = await reader.read('out/RotDemo.bin');
	const readSprite = readDoc.getRoot().listPackages()[0]!.listAtlases()[0]!.listSprites()[0]!;
	t.true(readSprite.getRotated());
	t.is(readSprite.getRectWidth(), 20, 'CocosCreator override keeps unrotated width in Block 2');
	t.is(readSprite.getRectHeight(), 10, 'CocosCreator override keeps unrotated height in Block 2');
	t.is(
		readSprite.getOriginalWidth(),
		20,
		'BinaryReader with clockwise projectType preserves unrotated original width',
	);
	t.is(
		readSprite.getOriginalHeight(),
		10,
		'BinaryReader with clockwise projectType preserves unrotated original height',
	);
});
