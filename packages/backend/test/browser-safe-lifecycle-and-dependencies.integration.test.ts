import path from 'node:path';
import { ProjectReader } from '@openfairygui/core/project-io';
import {
	liftDocumentToUamProject,
	normalizeUamProject,
	type UamComponentRefNode,
	type UamPackage,
} from '@openfairygui/core/uam';
import { createTestMovieClipJta, createUamDisplayNodeBase } from '@openfairygui/test-utils';
import test from 'ava';
import { BackendRuntime, createBackendStorageFileSystem } from '../src/index.js';
import {
	backendFailure,
	copyDirectoryToStorage,
	createLifecycleComponent,
	createLifecyclePackage,
	createLifecyclePlainTextProperties,
	createMovieClipResource,
	createNonLookGears,
	findComponent,
	findDisplayNode,
	findGearTarget,
	findHydratedImage,
	LAYABOX_PROJECT_PATH,
	MemoryBrowserStorage,
	updateNonLookGear,
} from './browser-session-test-helpers.js';
import { createBackendFixtureProject } from './helpers.js';

test('browser-safe sessions materialize package and component lifecycle operations through inverse reloads', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project: createBackendFixtureProject(),
		storage: { fileSystem, fairyPath: 'Lifecycle/Project.fairy' },
	});
	t.true(opened.ok);
	if (!opened.ok) return;
	const lifecycleComponent = createLifecycleComponent();

	const added = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: 0,
		operations: [
			{ kind: 'addPackage', package: createLifecyclePackage(), atIndex: 1 },
			{
				kind: 'addComponent',
				selector: { packageId: 'pkg002' },
				component: lifecycleComponent,
				atIndex: 0,
			},
		],
	});
	t.true(added.ok);
	if (!added.ok) return;
	const savedAdded = await runtime.saveSession({ sessionId: opened.data.sessionId });
	t.true(savedAdded.ok);
	if (!savedAdded.ok) return;
	t.true(storage.hasFile('Lifecycle/assets/Overlay/package.xml'));
	t.true(storage.hasFile('Lifecycle/assets/Overlay/Popup.xml'));

	const addedReload = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Lifecycle/Project.fairy')),
	);
	const addedComponent = addedReload.packages
		.find((pkg) => pkg.id === 'pkg002')
		?.resources.find((resource) => resource.id === 'cmp002');
	t.is(addedComponent?.kind, 'component');
	if (addedComponent?.kind !== 'component') return;
	for (const expected of lifecycleComponent.component.displayList) {
		t.like(
			addedComponent.component.displayList.find((node) => node.id === expected.id),
			expected,
		);
	}

	const updatedTextProperties = {
		...createLifecyclePlainTextProperties(),
		text: 'Updated popup',
		autoSize: 4,
		strokeColor: '#778899',
		strokeSize: 0.244,
		shadowColor: '#112244',
		shadowOffset: { x: 0, y: 0 },
	};
	const updated = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: added.data.revision,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: {
					packageId: 'pkg002',
					componentResourceId: lifecycleComponent.id,
					displayNodeId: 'popup-title',
				},
				props: { textProperties: updatedTextProperties },
			},
		],
	});
	t.true(updated.ok);
	if (!updated.ok) return;
	t.true(
		(await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: updated.data.revision })).ok,
	);
	const updatedReload = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Lifecycle/Project.fairy')),
	);
	const updatedTitle = findComponent(updatedReload, 'pkg002', lifecycleComponent.id)?.component.displayList.find(
		(node) => node.id === 'popup-title',
	);
	t.like(updatedTitle, updatedTextProperties);

	const restoredText = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: updated.data.revision,
		operations: [
			{
				kind: 'setDisplayNodeProps',
				selector: {
					packageId: 'pkg002',
					componentResourceId: lifecycleComponent.id,
					displayNodeId: 'popup-title',
				},
				props: { textProperties: createLifecyclePlainTextProperties() },
			},
		],
	});
	t.true(restoredText.ok);
	if (!restoredText.ok) return;
	t.true(
		(await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: restoredText.data.revision }))
			.ok,
	);
	const restoredTextReload = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Lifecycle/Project.fairy')),
	);
	const restoredTitle = findComponent(
		restoredTextReload,
		'pkg002',
		lifecycleComponent.id,
	)?.component.displayList.find((node) => node.id === 'popup-title');
	t.like(restoredTitle, createLifecyclePlainTextProperties());

	const moved = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: restoredText.data.revision,
		operations: [
			{
				kind: 'moveComponent',
				selector: { packageId: 'pkg002', componentResourceId: lifecycleComponent.id },
				toPackageId: 'pkg001',
				toIndex: 2,
			},
		],
	});
	t.true(moved.ok);
	if (!moved.ok) return;
	t.true((await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: moved.data.revision })).ok);
	const movedReload = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Lifecycle/Project.fairy')),
	);
	const movedComponent = findComponent(movedReload, 'pkg001', lifecycleComponent.id);
	for (const expected of lifecycleComponent.component.displayList) {
		t.like(
			movedComponent?.component.displayList.find((node) => node.id === expected.id),
			expected,
		);
	}

	const restoredMove = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: moved.data.revision,
		operations: [
			{
				kind: 'moveComponent',
				selector: { packageId: 'pkg001', componentResourceId: lifecycleComponent.id },
				toPackageId: 'pkg002',
				toIndex: 0,
			},
		],
	});
	t.true(restoredMove.ok);
	if (!restoredMove.ok) return;
	t.true(
		(await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: restoredMove.data.revision }))
			.ok,
	);
	const restoredMoveReload = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Lifecycle/Project.fairy')),
	);
	const restoredMoveComponent = findComponent(restoredMoveReload, 'pkg002', lifecycleComponent.id);
	for (const expected of lifecycleComponent.component.displayList) {
		t.like(
			restoredMoveComponent?.component.displayList.find((node) => node.id === expected.id),
			expected,
		);
	}

	const removed = await runtime.applyTransaction({
		sessionId: opened.data.sessionId,
		expectedRevision: restoredMove.data.revision,
		operations: [
			{ kind: 'removeComponent', selector: { packageId: 'pkg002', componentResourceId: 'cmp002' } },
			{ kind: 'removePackage', selector: { packageId: 'pkg002' } },
		],
	});
	t.true(removed.ok);
	if (!removed.ok) return;
	const savedRemoved = await runtime.saveSession({ sessionId: opened.data.sessionId });
	t.true(savedRemoved.ok);
	if (!savedRemoved.ok) return;
	t.false(storage.hasFile('Lifecycle/assets/Overlay/package.xml'));
	t.false(storage.hasFile('Lifecycle/assets/Overlay/Popup.xml'));

	const removedReload = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read('Lifecycle/Project.fairy')),
	);
	t.false(removedReload.packages.some((pkg) => pkg.id === 'pkg002'));
});

test('real LayaBox UAM sessions persist atomic resource dependency moves in browser storage', async (t) => {
	const storage = new MemoryBrowserStorage();
	const sourceRoot = 'LayaBoxInput';
	await copyDirectoryToStorage(storage, path.dirname(LAYABOX_PROJECT_PATH), sourceRoot);
	const fileSystem = createBackendStorageFileSystem(storage);
	const reader = new ProjectReader(fileSystem);
	const inputFairyPath = `${sourceRoot}/${path.basename(LAYABOX_PROJECT_PATH)}`;
	const input = normalizeUamProject(
		liftDocumentToUamProject(await reader.read(inputFairyPath, { hydrateResourceBytes: true })),
	);
	const destination = input.packages[0];
	if (!destination) {
		t.fail('expected a LayaBox package destination');
		return;
	}

	const hydratedImage = findHydratedImage(input);
	const fixtureImage = input.packages
		.find((pkg) => pkg.id === hydratedImage.packageId)
		?.resources.find((resource) => resource.id === hydratedImage.resourceId);
	if (fixtureImage?.kind !== 'image') {
		t.fail('expected a hydrated LayaBox image');
		return;
	}
	const extension = path.extname(fixtureImage.fileName ?? '') || '.png';
	const sourceImage = structuredClone(fixtureImage);
	sourceImage.id = 'issue34sourceimage';
	sourceImage.name = 'issue34-source';
	sourceImage.path = '/issue34-source';
	sourceImage.fileName = `issue34-source${extension}`;
	delete sourceImage.sourcePath;
	const copiedImage = structuredClone(sourceImage);
	copiedImage.id = 'issue34copiedimage';
	copiedImage.name = 'issue34-copy';
	copiedImage.path = '/issue34-target';
	copiedImage.fileName = `issue34-copy${extension}`;

	const sourcePackage: UamPackage = {
		...createLifecyclePackage(),
		id: 'issue9pkg',
		name: 'Issue9',
	};
	const nested = createLifecycleComponent('issue34nested', 'Issue34Nested');
	nested.component.displayList = [
		{
			...createUamDisplayNodeBase('issue34-image-ref', 'issue34-image-ref'),
			kind: 'image',
			color: '#ffffff',
			flip: 0,
			fillMethod: 0,
			fillOrigin: 0,
			fillClockwise: true,
			fillAmount: 1,
			id: 'issue34-image-ref',
			name: 'issue34-image-ref',
			position: { x: 0, y: 0 },
			size: { width: 32, height: 32 },
			visible: true,
			touchable: true,
			grayed: false,
			alpha: 1,
			rotation: 0,
			customData: '',
			relations: [],
			gears: [],
			group: '',
			resource: { packageId: '', resourceId: sourceImage.id },
		},
	];
	const copiedNested = structuredClone(nested);
	copiedNested.id = 'issue34copiednested';
	copiedNested.name = 'Issue34CopiedNested';
	const copiedImageNode = copiedNested.component.displayList[0];
	if (copiedImageNode?.kind !== 'image') {
		t.fail('expected copied nested image node');
		return;
	}
	copiedImageNode.resource = { packageId: '', resourceId: copiedImage.id };
	const movable = createLifecycleComponent('issue9cmp', 'Issue9Movable');
	const originalNestedReference: UamComponentRefNode = {
		...createUamDisplayNodeBase('issue34-nested-ref', 'issue34-nested-ref'),
		kind: 'component',
		id: 'issue34-nested-ref',
		name: 'issue34-nested-ref',
		position: { x: 0, y: 0 },
		size: { width: 80, height: 24 },
		visible: true,
		touchable: true,
		grayed: false,
		alpha: 1,
		rotation: 0,
		customData: '',
		relations: [],
		gears: [],
		group: '',
		resource: { packageId: '', resourceId: nested.id },
	};
	movable.component.displayList = [originalNestedReference];
	const host = createLifecycleComponent('issue9host', 'Issue9Host');
	host.component.displayList = [];
	const originalReference: UamComponentRefNode = {
		...createUamDisplayNodeBase('issue9-ref', 'issue9-ref'),
		kind: 'component',
		id: 'issue9-ref',
		name: 'issue9-ref',
		position: { x: 0, y: 0 },
		size: { width: 80, height: 24 },
		visible: true,
		touchable: true,
		grayed: false,
		alpha: 1,
		rotation: 0,
		customData: '',
		relations: [],
		gears: [],
		group: '',
		resource: { packageId: '', resourceId: movable.id },
	};
	const runtime = new BackendRuntime();
	const outputFairyPath = 'LayaBoxOutput/Project.fairy';
	const opened = runtime.openProjectSession({
		project: input,
		storage: { fileSystem, fairyPath: outputFairyPath },
	});
	t.true(opened.ok);
	if (!opened.ok) return;

	let revision = 0;
	try {
		const added = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{ kind: 'addPackage', package: sourcePackage, atIndex: input.packages.length },
				{ kind: 'addResource', selector: { packageId: sourcePackage.id }, resource: sourceImage },
				{ kind: 'addComponent', selector: { packageId: sourcePackage.id }, component: nested, atIndex: 1 },
				{ kind: 'addComponent', selector: { packageId: sourcePackage.id }, component: movable, atIndex: 2 },
				{ kind: 'addComponent', selector: { packageId: sourcePackage.id }, component: host, atIndex: 3 },
				{
					kind: 'attachDisplayNode',
					selector: { packageId: sourcePackage.id, componentResourceId: host.id },
					atIndex: 0,
					node: originalReference,
				},
			],
		});
		t.true(added.ok);
		if (!added.ok) return;
		revision = added.data.revision;
		t.true((await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: revision })).ok);

		const moved = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{ kind: 'addResource', selector: { packageId: destination.id }, resource: copiedImage },
				{
					kind: 'addComponent',
					selector: { packageId: destination.id },
					component: copiedNested,
					atIndex: destination.resources.length + 1,
				},
				{
					kind: 'detachDisplayNode',
					selector: {
						packageId: sourcePackage.id,
						componentResourceId: movable.id,
						displayNodeId: originalNestedReference.id,
					},
				},
				{
					kind: 'attachDisplayNode',
					selector: { packageId: sourcePackage.id, componentResourceId: movable.id },
					atIndex: 0,
					node: {
						...originalNestedReference,
						resource: { packageId: destination.id, resourceId: copiedNested.id },
					},
				},
				{
					kind: 'detachDisplayNode',
					selector: {
						packageId: sourcePackage.id,
						componentResourceId: host.id,
						displayNodeId: originalReference.id,
					},
				},
				{
					kind: 'attachDisplayNode',
					selector: { packageId: sourcePackage.id, componentResourceId: host.id },
					atIndex: 0,
					node: { ...originalReference, resource: { packageId: destination.id, resourceId: movable.id } },
				},
				{
					kind: 'moveComponent',
					selector: { packageId: sourcePackage.id, componentResourceId: movable.id },
					toPackageId: destination.id,
					toIndex: destination.resources.length + 2,
				},
			],
		});
		t.true(moved.ok);
		if (!moved.ok) return;
		revision = moved.data.revision;
		t.true((await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: revision })).ok);
		const movedReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(outputFairyPath, { hydrateResourceBytes: true })),
		);
		t.is(findComponent(movedReload, destination.id, movable.id)?.kind, 'component');
		const movedNested = findComponent(movedReload, destination.id, copiedNested.id);
		t.is(movedNested?.kind, 'component');
		const movedNestedImage = movedNested?.component.displayList.find((node) => node.id === copiedImageNode.id);
		if (movedNestedImage?.kind === 'image') {
			t.deepEqual(movedNestedImage.resource, { packageId: undefined, resourceId: copiedImage.id });
		} else {
			t.fail('expected copied nested image reference');
			return;
		}
		const movedImage = movedReload.packages
			.find((pkg) => pkg.id === destination.id)
			?.resources.find((resource) => resource.id === copiedImage.id);
		t.is(movedImage?.kind, 'image');
		if (movedImage?.kind === 'image') {
			t.deepEqual([...(movedImage.sourceBytes ?? [])], [...(copiedImage.sourceBytes ?? [])]);
		}
		const movedNestedReference = findComponent(movedReload, destination.id, movable.id)?.component.displayList.find(
			(node) => node.id === originalNestedReference.id,
		);
		if (movedNestedReference?.kind === 'component') {
			t.deepEqual(movedNestedReference.resource, { packageId: destination.id, resourceId: copiedNested.id });
		} else {
			t.fail('expected moved nested component reference');
			return;
		}
		const movedReference = findComponent(movedReload, sourcePackage.id, host.id)?.component.displayList.find(
			(node) => node.id === originalReference.id,
		);
		if (movedReference?.kind === 'component') {
			t.deepEqual(movedReference.resource, { packageId: destination.id, resourceId: movable.id });
		} else {
			t.fail('expected moved LayaBox component reference');
			return;
		}

		const restored = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'detachDisplayNode',
					selector: {
						packageId: destination.id,
						componentResourceId: movable.id,
						displayNodeId: originalNestedReference.id,
					},
				},
				{
					kind: 'attachDisplayNode',
					selector: { packageId: destination.id, componentResourceId: movable.id },
					atIndex: 0,
					node: {
						...originalNestedReference,
						resource: { packageId: sourcePackage.id, resourceId: nested.id },
					},
				},
				{
					kind: 'detachDisplayNode',
					selector: {
						packageId: sourcePackage.id,
						componentResourceId: host.id,
						displayNodeId: originalReference.id,
					},
				},
				{
					kind: 'attachDisplayNode',
					selector: { packageId: sourcePackage.id, componentResourceId: host.id },
					atIndex: 0,
					node: originalReference,
				},
				{
					kind: 'moveComponent',
					selector: { packageId: destination.id, componentResourceId: movable.id },
					toPackageId: sourcePackage.id,
					toIndex: 3,
				},
				{
					kind: 'removeComponent',
					selector: { packageId: destination.id, componentResourceId: copiedNested.id },
				},
				{ kind: 'removeResource', selector: { packageId: destination.id, resourceId: copiedImage.id } },
			],
		});
		t.true(restored.ok);
		if (!restored.ok) return;
		revision = restored.data.revision;
		t.true((await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: revision })).ok);
		const restoredReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(outputFairyPath, { hydrateResourceBytes: true })),
		);
		t.is(findComponent(restoredReload, sourcePackage.id, movable.id)?.kind, 'component');
		const restoredNestedReference = findComponent(
			restoredReload,
			sourcePackage.id,
			movable.id,
		)?.component.displayList.find((node) => node.id === originalNestedReference.id);
		if (restoredNestedReference?.kind === 'component') {
			t.deepEqual(restoredNestedReference.resource, { packageId: sourcePackage.id, resourceId: nested.id });
		} else {
			t.fail('expected restored nested component reference');
			return;
		}
		t.is(findComponent(restoredReload, destination.id, copiedNested.id), null);
		t.false(
			restoredReload.packages
				.find((pkg) => pkg.id === destination.id)
				?.resources.some((resource) => resource.id === copiedImage.id) ?? true,
		);
		t.false(storage.hasFile(`LayaBoxOutput/assets/${destination.name}/issue34-target/${copiedImage.fileName}`));
		const restoredReference = findComponent(restoredReload, sourcePackage.id, host.id)?.component.displayList.find(
			(node) => node.id === originalReference.id,
		);
		if (restoredReference?.kind === 'component') {
			t.deepEqual(restoredReference.resource, { packageId: sourcePackage.id, resourceId: movable.id });
		} else {
			t.fail('expected restored local LayaBox component reference');
			return;
		}

		const failedImage = structuredClone(copiedImage);
		failedImage.id = 'issue34failedimage';
		failedImage.name = 'issue34-failed';
		failedImage.fileName = `issue34-failed${extension}`;
		const failedBatch = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{ kind: 'addResource', selector: { packageId: destination.id }, resource: failedImage },
				{
					kind: 'moveComponent',
					selector: { packageId: sourcePackage.id, componentResourceId: 'missing-component' },
					toPackageId: destination.id,
					toIndex: destination.resources.length,
				},
			],
		});
		t.false(failedBatch.ok);
		t.true(
			(
				await runtime.saveSession({
					sessionId: opened.data.sessionId,
					expectedRevision: revision,
					force: true,
				})
			).ok,
		);
		const failedReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(outputFairyPath, { hydrateResourceBytes: true })),
		);
		t.false(
			failedReload.packages
				.find((pkg) => pkg.id === destination.id)
				?.resources.some((resource) => resource.id === failedImage.id) ?? true,
		);
		t.false(storage.hasFile(`LayaBoxOutput/assets/${destination.name}/issue34-target/${failedImage.fileName}`));

		const unsafeRemove = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'removeComponent',
					selector: { packageId: sourcePackage.id, componentResourceId: movable.id },
				},
			],
		});
		t.false(unsafeRemove.ok);

		const removed = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'detachDisplayNode',
					selector: {
						packageId: sourcePackage.id,
						componentResourceId: host.id,
						displayNodeId: originalReference.id,
					},
				},
				{
					kind: 'removeComponent',
					selector: { packageId: sourcePackage.id, componentResourceId: movable.id },
				},
			],
		});
		t.true(removed.ok);
		if (!removed.ok) return;
		revision = removed.data.revision;
		t.true((await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: revision })).ok);
		const removedReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(outputFairyPath, { hydrateResourceBytes: true })),
		);
		t.is(findComponent(removedReload, sourcePackage.id, movable.id), null);

		const restoredAfterRemove = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{ kind: 'addComponent', selector: { packageId: sourcePackage.id }, component: movable, atIndex: 0 },
				{
					kind: 'attachDisplayNode',
					selector: { packageId: sourcePackage.id, componentResourceId: host.id },
					atIndex: 0,
					node: originalReference,
				},
			],
		});
		t.true(restoredAfterRemove.ok);
		if (!restoredAfterRemove.ok) return;
		revision = restoredAfterRemove.data.revision;
		t.true((await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: revision })).ok);
		const finalReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(outputFairyPath, { hydrateResourceBytes: true })),
		);
		t.is(findComponent(finalReload, sourcePackage.id, movable.id)?.kind, 'component');
		const finalReference = findComponent(finalReload, sourcePackage.id, host.id)?.component.displayList.find(
			(node) => node.id === originalReference.id,
		);
		if (finalReference?.kind === 'component') {
			t.deepEqual(finalReference.resource, { packageId: sourcePackage.id, resourceId: movable.id });
		} else {
			t.fail('expected restored LayaBox component reference');
		}
	} finally {
		await runtime.closeSession({ sessionId: opened.data.sessionId });
	}
});

test('real LayaBox Bag dependency closure moves and inverts atomically in browser storage', async (t) => {
	const storage = new MemoryBrowserStorage();
	const sourceRoot = 'BagClosureInput';
	await copyDirectoryToStorage(storage, path.dirname(LAYABOX_PROJECT_PATH), sourceRoot);
	const fileSystem = createBackendStorageFileSystem(storage);
	const reader = new ProjectReader(fileSystem);
	const input = normalizeUamProject(
		liftDocumentToUamProject(
			await reader.read(`${sourceRoot}/${path.basename(LAYABOX_PROJECT_PATH)}`, { hydrateResourceBytes: true }),
		),
	);
	const sourcePackage = input.packages.find((pkg) => pkg.name === 'Bag');
	const movable = sourcePackage?.resources.find(
		(resource) => resource.kind === 'component' && resource.name === 'Main',
	);
	const nested = sourcePackage?.resources.find(
		(resource) => resource.kind === 'component' && resource.name === 'BagButton',
	);
	const image = sourcePackage?.resources.find((resource) => resource.id === 'thi7d');
	const movieClip = sourcePackage?.resources.find((resource) => resource.id === 'thi7j');
	if (
		!sourcePackage ||
		movable?.kind !== 'component' ||
		nested?.kind !== 'component' ||
		image?.kind !== 'image' ||
		movieClip?.kind !== 'movieClip' ||
		!(image.sourceBytes instanceof Uint8Array) ||
		!(movieClip.sourceBytes instanceof Uint8Array)
	) {
		t.fail('expected the real Bag/Main -> BagButton -> image + MovieClip closure');
		return;
	}
	const nestedReference = movable.component.displayList.find(
		(node) => node.kind === 'component' && node.resource.resourceId === nested.id,
	);
	if (nestedReference?.kind !== 'component') {
		t.fail('expected Main to reference BagButton');
		return;
	}
	const copiedImage = structuredClone(image);
	const copiedMovieClip = structuredClone(movieClip);
	delete copiedImage.sourcePath;
	delete copiedMovieClip.sourcePath;
	const targetPackage: UamPackage = {
		...createLifecyclePackage(),
		id: 'issue34real',
		name: 'Issue34Real',
	};
	const copiedNested = structuredClone(nested);
	for (const node of copiedNested.component.displayList) {
		if (node.kind === 'image' || node.kind === 'movieClip') {
			node.resource.packageId = targetPackage.id;
		}
	}
	const originalIndex = sourcePackage.resources.indexOf(movable);
	const outputFairyPath = 'BagClosureOutput/Project.fairy';
	const runtime = new BackendRuntime();
	const opened = runtime.openProjectSession({
		project: input,
		storage: { fileSystem, fairyPath: outputFairyPath },
	});
	t.true(opened.ok);
	if (!opened.ok) return;

	let revision = opened.data.revision;
	try {
		const moved = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{ kind: 'addPackage', package: targetPackage, atIndex: input.packages.length },
				{ kind: 'addResource', selector: { packageId: targetPackage.id }, resource: copiedImage },
				{ kind: 'addResource', selector: { packageId: targetPackage.id }, resource: copiedMovieClip },
				{
					kind: 'addComponent',
					selector: { packageId: targetPackage.id },
					component: copiedNested,
					atIndex: 2,
				},
				{
					kind: 'detachDisplayNode',
					selector: {
						packageId: sourcePackage.id,
						componentResourceId: movable.id,
						displayNodeId: nestedReference.id,
					},
				},
				{
					kind: 'attachDisplayNode',
					selector: { packageId: sourcePackage.id, componentResourceId: movable.id },
					atIndex: 0,
					node: {
						...nestedReference,
						resource: { packageId: targetPackage.id, resourceId: nested.id },
					},
				},
				{
					kind: 'moveComponent',
					selector: { packageId: sourcePackage.id, componentResourceId: movable.id },
					toPackageId: targetPackage.id,
					toIndex: 3,
				},
			],
		});
		t.true(moved.ok);
		if (!moved.ok) return;
		revision = moved.data.revision;
		t.true((await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: revision })).ok);

		const movedReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(outputFairyPath, { hydrateResourceBytes: true })),
		);
		const movedMain = findComponent(movedReload, targetPackage.id, movable.id);
		const movedButton = findComponent(movedReload, targetPackage.id, nested.id);
		t.is(movedMain?.kind, 'component');
		t.is(movedButton?.kind, 'component');
		for (const node of movedButton?.component.displayList ?? []) {
			if (node.kind === 'image' || node.kind === 'movieClip') {
				t.is(node.resource.packageId ?? targetPackage.id, targetPackage.id);
			}
		}
		const movedReference = movedMain?.component.displayList.find((node) => node.id === nestedReference.id);
		t.deepEqual(movedReference?.kind === 'component' ? movedReference.resource : null, {
			packageId: targetPackage.id,
			resourceId: nested.id,
		});
		const movedImage = movedReload.packages
			.find((pkg) => pkg.id === targetPackage.id)
			?.resources.find((resource) => resource.id === image.id);
		const movedMovieClip = movedReload.packages
			.find((pkg) => pkg.id === targetPackage.id)
			?.resources.find((resource) => resource.id === movieClip.id);
		t.deepEqual(movedImage?.kind === 'image' ? [...(movedImage.sourceBytes ?? [])] : null, [...image.sourceBytes]);
		t.deepEqual(movedMovieClip?.kind === 'movieClip' ? [...(movedMovieClip.sourceBytes ?? [])] : null, [
			...movieClip.sourceBytes,
		]);

		const restored = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'detachDisplayNode',
					selector: {
						packageId: targetPackage.id,
						componentResourceId: movable.id,
						displayNodeId: nestedReference.id,
					},
				},
				{
					kind: 'attachDisplayNode',
					selector: { packageId: targetPackage.id, componentResourceId: movable.id },
					atIndex: 0,
					node: {
						...nestedReference,
						resource: { packageId: sourcePackage.id, resourceId: nested.id },
					},
				},
				{
					kind: 'moveComponent',
					selector: { packageId: targetPackage.id, componentResourceId: movable.id },
					toPackageId: sourcePackage.id,
					toIndex: originalIndex,
				},
				{ kind: 'removeComponent', selector: { packageId: targetPackage.id, componentResourceId: nested.id } },
				{ kind: 'removeResource', selector: { packageId: targetPackage.id, resourceId: image.id } },
				{ kind: 'removeResource', selector: { packageId: targetPackage.id, resourceId: movieClip.id } },
				{ kind: 'removePackage', selector: { packageId: targetPackage.id } },
			],
		});
		t.true(restored.ok);
		if (!restored.ok) return;
		revision = restored.data.revision;
		t.true((await runtime.saveSession({ sessionId: opened.data.sessionId, expectedRevision: revision })).ok);
		const restoredReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(outputFairyPath, { hydrateResourceBytes: true })),
		);
		t.false(restoredReload.packages.some((pkg) => pkg.id === targetPackage.id));
		const restoredMain = findComponent(restoredReload, sourcePackage.id, movable.id);
		const restoredReference = restoredMain?.component.displayList.find((node) => node.id === nestedReference.id);
		t.deepEqual(restoredReference?.kind === 'component' ? restoredReference.resource : null, {
			packageId: sourcePackage.id,
			resourceId: nested.id,
		});

		const failedPackage: UamPackage = {
			...createLifecyclePackage(),
			id: 'issue34failed',
			name: 'Issue34Failed',
		};
		const failed = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{ kind: 'addPackage', package: failedPackage, atIndex: input.packages.length },
				{ kind: 'addResource', selector: { packageId: failedPackage.id }, resource: copiedImage },
				{
					kind: 'moveComponent',
					selector: { packageId: sourcePackage.id, componentResourceId: 'missing-component' },
					toPackageId: failedPackage.id,
					toIndex: 1,
				},
			],
		});
		t.false(failed.ok);
		t.true(
			(
				await runtime.saveSession({
					sessionId: opened.data.sessionId,
					expectedRevision: revision,
					force: true,
				})
			).ok,
		);
		const failedReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(outputFairyPath, { hydrateResourceBytes: true })),
		);
		t.false(failedReload.packages.some((pkg) => pkg.id === failedPackage.id));

		const unsafeRemove = await runtime.applyTransaction({
			sessionId: opened.data.sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'removeComponent',
					selector: { packageId: sourcePackage.id, componentResourceId: nested.id },
				},
			],
		});
		t.false(unsafeRemove.ok);
	} finally {
		await runtime.closeSession({ sessionId: opened.data.sessionId });
	}
});

test('browser-safe LayaBox storage sessions preserve resource and gear edits through saves', async (t) => {
	const storage = new MemoryBrowserStorage();
	const projectRoot = 'LayaBoxProject';
	const fairyPath = `${projectRoot}/${path.basename(LAYABOX_PROJECT_PATH)}`;
	await copyDirectoryToStorage(storage, path.dirname(LAYABOX_PROJECT_PATH), projectRoot);
	const fileSystem = createBackendStorageFileSystem(storage);
	const reader = new ProjectReader(fileSystem);
	const initial = normalizeUamProject(
		liftDocumentToUamProject(await reader.read(fairyPath, { hydrateResourceBytes: true })),
	);
	const image = findHydratedImage(initial);
	const gearTarget = findGearTarget(initial);
	const targetNode = findDisplayNode(initial, gearTarget);
	if (!targetNode) {
		t.fail('expected LayaBox display node target');
		return;
	}
	const initialComponent = initial.packages
		.find((pkg) => pkg.id === gearTarget.packageId)
		?.resources.find((resource) => resource.id === gearTarget.componentResourceId);
	if (initialComponent?.kind !== 'component') {
		t.fail('expected LayaBox component target');
		return;
	}
	const controller = initialComponent.component.controllers.find(
		(candidate) => candidate.name === gearTarget.controllerName,
	);
	if (!controller) {
		t.fail('expected LayaBox controller target');
		return;
	}

	const runtime = new BackendRuntime({ fileSystem });
	let sessionId: string | null = null;
	try {
		const opened = await runtime.openSession({ projectPath: projectRoot });
		t.true(opened.ok);
		if (!opened.ok) return;
		t.is(opened.data.uamFidelity, 'full');
		sessionId = opened.data.sessionId;
		let revision = opened.data.revision;

		const imageSourcePath = [projectRoot, 'assets', image.packageName, image.path, image.fileName]
			.join('/')
			.replace(/\/+/g, '/');
		const sourceBytesBeforeRejectedApply = await storage.readFileRaw(imageSourcePath);
		const rejectedImageBytes = await runtime.applyTransaction({
			sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'setResourceFavorite',
					selector: { packageId: image.packageId, resourceId: image.resourceId },
					favorite: true,
				},
				{
					kind: 'replaceResourceBytes',
					selector: { packageId: image.packageId, resourceId: image.resourceId },
					sourceBytes: new Uint8Array([1, 2, 3, 4]),
				},
			],
		});
		t.false(rejectedImageBytes.ok);
		if (!('error' in rejectedImageBytes)) return;
		t.is(rejectedImageBytes.error.code, 'transaction_unsupported');
		t.true(rejectedImageBytes.meta.diagnostics.some((diagnostic) => diagnostic.code === 'invalid_resource_bytes'));
		t.deepEqual(await storage.readFileRaw(imageSourcePath), sourceBytesBeforeRejectedApply);

		const extension = path.extname(image.fileName) || '.bin';
		const renamedFileName = `browser-renamed-${image.resourceId}${extension}`;
		const movedPath = '/browser-edited';
		const appliedRename = await runtime.applyTransaction({
			sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'renameResource',
					selector: { packageId: image.packageId, resourceId: image.resourceId },
					newName: renamedFileName,
				},
				{
					kind: 'moveResource',
					selector: { packageId: image.packageId, resourceId: image.resourceId },
					toPath: movedPath,
				},
				{
					kind: 'setDisplayNodeProps',
					selector: {
						packageId: gearTarget.packageId,
						componentResourceId: gearTarget.componentResourceId,
						displayNodeId: gearTarget.displayNodeId,
					},
					props: { alpha: targetNode.alpha === 0.65 ? 0.55 : 0.65 },
				},
			],
		});
		t.true(appliedRename.ok);
		if (!appliedRename.ok) return;
		revision = appliedRename.data.revision;

		const renamedSave = await runtime.saveSession({ sessionId, expectedRevision: revision });
		t.true(renamedSave.ok);
		if (!renamedSave.ok) return;

		const renamedReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(fairyPath, { hydrateResourceBytes: true })),
		);
		const renamedImage = renamedReload.packages
			.find((pkg) => pkg.id === image.packageId)
			?.resources.find((resource) => resource.id === image.resourceId);
		if (renamedImage?.kind !== 'image') {
			t.fail('expected renamed image after browser storage reload');
			return;
		}
		t.is(renamedImage.name, renamedFileName.slice(0, -extension.length));
		t.is(renamedImage.fileName, renamedFileName);
		t.is(renamedImage.path, movedPath);
		t.is(renamedImage.sourcePath, `/browser-edited/${renamedFileName}`);
		t.deepEqual([...(renamedImage.sourceBytes ?? [])], [...image.bytes]);
		const oldImageSource =
			`${projectRoot}/assets/${image.packageName}/${image.path.replace(/^\/+|\/+$/g, '')}/${image.fileName}`.replace(
				/\/+/g,
				'/',
			);
		const newImageSource = `${projectRoot}/assets/${image.packageName}/browser-edited/${renamedFileName}`;
		t.false(storage.hasFile(oldImageSource));
		t.true(storage.hasFile(newImageSource));
		const reloadedNodeAfterProps = findDisplayNode(renamedReload, gearTarget);
		if (!reloadedNodeAfterProps) {
			t.fail('expected display node after property reload');
			return;
		}
		t.is(reloadedNodeAfterProps.alpha, targetNode.alpha === 0.65 ? 0.55 : 0.65);

		const miscId = 'browser_misc_bytes';
		const miscFileName = 'browser-payload.bin';
		const addedMisc = await runtime.applyTransaction({
			sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'addResource',
					selector: { packageId: image.packageId },
					resource: {
						kind: 'misc',
						id: miscId,
						name: 'browser-payload',
						path: movedPath,
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						file: miscFileName,
						metadata: null,
						sourceBytes: new Uint8Array([1, 2, 3]),
					},
				},
			],
		});
		t.true(addedMisc.ok);
		if (!addedMisc.ok) return;
		revision = addedMisc.data.revision;
		const addedSave = await runtime.saveSession({ sessionId, expectedRevision: revision });
		t.true(addedSave.ok);
		if (!addedSave.ok) return;
		const addedReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(fairyPath, { hydrateResourceBytes: true })),
		);
		const addedReloadMisc = addedReload.packages
			.find((pkg) => pkg.id === image.packageId)
			?.resources.find((resource) => resource.id === miscId);
		t.is(addedReloadMisc?.kind, 'misc');
		if (addedReloadMisc?.kind === 'misc') t.deepEqual([...(addedReloadMisc.sourceBytes ?? [])], [1, 2, 3]);

		const replacedMisc = await runtime.applyTransaction({
			sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'replaceResourceBytes',
					selector: { packageId: image.packageId, resourceId: miscId },
					sourceBytes: new Uint8Array([4, 5, 6]),
				},
			],
		});
		t.true(replacedMisc.ok);
		if (!replacedMisc.ok) return;
		revision = replacedMisc.data.revision;
		const replacedSave = await runtime.saveSession({ sessionId, expectedRevision: revision });
		t.true(replacedSave.ok);
		if (!replacedSave.ok) return;

		const replacedReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(fairyPath, { hydrateResourceBytes: true })),
		);
		const reloadedMisc = replacedReload.packages
			.find((pkg) => pkg.id === image.packageId)
			?.resources.find((resource) => resource.id === miscId);
		if (reloadedMisc?.kind !== 'misc') {
			t.fail('expected added misc resource after browser storage reload');
			return;
		}
		t.deepEqual([...(reloadedMisc.sourceBytes ?? [])], [4, 5, 6]);

		const removedMisc = await runtime.applyTransaction({
			sessionId,
			expectedRevision: revision,
			operations: [
				{
					kind: 'removeResource',
					selector: { packageId: image.packageId, resourceId: miscId },
				},
			],
		});
		t.true(removedMisc.ok);
		if (!removedMisc.ok) return;
		revision = removedMisc.data.revision;
		const removedSave = await runtime.saveSession({ sessionId, expectedRevision: revision });
		t.true(removedSave.ok);
		if (!removedSave.ok) return;
		const removedReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(fairyPath, { hydrateResourceBytes: true })),
		);
		t.false(
			removedReload.packages
				.find((pkg) => pkg.id === image.packageId)
				?.resources.some((resource) => resource.id === miscId) ?? true,
		);
		t.false(storage.hasFile(`${projectRoot}/assets/${image.packageName}/browser-edited/${miscFileName}`));

		const gears = createNonLookGears(
			gearTarget.controllerName,
			controller.pages.map((page) => page.id),
		);
		const addedGears = await runtime.applyTransaction({
			sessionId,
			expectedRevision: revision,
			operations: gears.map((gear) => ({
				kind: 'addGear' as const,
				selector: { ...gearTarget, kind: gear.kind, controllerName: gearTarget.controllerName },
				gear,
			})),
		});
		t.true(addedGears.ok);
		if (!addedGears.ok) return;
		revision = addedGears.data.revision;
		const addedGearsSave = await runtime.saveSession({ sessionId, expectedRevision: revision });
		t.true(addedGearsSave.ok);
		if (!addedGearsSave.ok) return;
		const addedGearsReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(fairyPath, { hydrateResourceBytes: true })),
		);
		const addedNode = findDisplayNode(addedGearsReload, gearTarget);
		const addedGearsByKind = new Map(
			addedNode?.gears
				.filter((gear) => gear.controllerName === gearTarget.controllerName)
				.map((gear) => [gear.kind, gear]),
		);
		for (const expected of gears) {
			const actual = addedGearsByKind.get(expected.kind);
			t.truthy(actual, `expected added ${expected.kind} gear after browser storage reload`);
			if (!actual) continue;
			t.is(actual.controllerName, gearTarget.controllerName);
			if (expected.kind === 'display') {
				t.deepEqual(actual.kind === 'display' ? actual.visibleOnPageIds : null, expected.visibleOnPageIds);
				continue;
			}
			if (expected.kind === 'display2') {
				t.deepEqual(actual.kind === 'display2' ? actual.visibleOnPageIds : null, expected.visibleOnPageIds);
				t.is(actual.kind === 'display2' ? actual.condition : null, expected.condition);
				continue;
			}
			t.deepEqual(actual.kind === expected.kind ? actual.states : null, expected.states);
			t.deepEqual(actual.kind === expected.kind ? actual.defaultValue : null, expected.defaultValue);
		}

		const updatedGears = gears.map((gear) => updateNonLookGear(gear, controller.pages[0]!.id));
		const updatedGearsResult = await runtime.applyTransaction({
			sessionId,
			expectedRevision: revision,
			operations: updatedGears.map((gear) => ({
				kind: 'updateGear' as const,
				selector: { ...gearTarget, kind: gear.kind, controllerName: gearTarget.controllerName },
				gear,
			})),
		});
		t.true(updatedGearsResult.ok);
		if (!updatedGearsResult.ok) return;
		revision = updatedGearsResult.data.revision;
		const updatedGearsSave = await runtime.saveSession({ sessionId, expectedRevision: revision });
		t.true(updatedGearsSave.ok);
		if (!updatedGearsSave.ok) return;

		const updatedReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(fairyPath, { hydrateResourceBytes: true })),
		);
		const updatedNode = findDisplayNode(updatedReload, gearTarget);
		const persistedGears = new Map(
			updatedNode?.gears
				.filter((gear) => gear.controllerName === gearTarget.controllerName)
				.map((gear) => [gear.kind, gear]),
		);
		for (const expected of updatedGears) {
			const actual = persistedGears.get(expected.kind);
			t.truthy(actual, `expected ${expected.kind} gear after browser storage reload`);
			if (!actual) continue;
			if (expected.kind === 'display') {
				t.deepEqual(actual.kind === 'display' ? actual.visibleOnPageIds : null, expected.visibleOnPageIds);
				continue;
			}
			if (expected.kind === 'display2') {
				t.deepEqual(actual.kind === 'display2' ? actual.visibleOnPageIds : null, expected.visibleOnPageIds);
				t.is(actual.kind === 'display2' ? actual.condition : null, expected.condition);
				continue;
			}
			t.deepEqual(actual.kind === expected.kind ? actual.states : null, expected.states);
			t.deepEqual(actual.kind === expected.kind ? actual.defaultValue : null, expected.defaultValue);
		}

		const removedGears = await runtime.applyTransaction({
			sessionId,
			expectedRevision: revision,
			operations: gears.map((gear) => ({
				kind: 'removeGear' as const,
				selector: { ...gearTarget, kind: gear.kind, controllerName: gearTarget.controllerName },
			})),
		});
		t.true(removedGears.ok);
		if (!removedGears.ok) return;
		revision = removedGears.data.revision;
		const removedGearsSave = await runtime.saveSession({ sessionId, expectedRevision: revision });
		t.true(removedGearsSave.ok);
		if (!removedGearsSave.ok) return;
		const finalReload = normalizeUamProject(
			liftDocumentToUamProject(await reader.read(fairyPath, { hydrateResourceBytes: true })),
		);
		const finalNode = findDisplayNode(finalReload, gearTarget);
		t.false(
			finalNode?.gears.some(
				(gear) =>
					gear.controllerName === gearTarget.controllerName &&
					gears.some((candidate) => candidate.kind === gear.kind),
			) ?? true,
		);
	} finally {
		if (sessionId) await runtime.closeSession({ sessionId });
	}
});

test('browser-safe MovieClip replacement, save, inverse, and invalid JTA keep session and storage atomic', async (t) => {
	const storage = new MemoryBrowserStorage();
	const fileSystem = createBackendStorageFileSystem(storage);
	const initialBytes = createTestMovieClipJta(102, {
		fps: 25,
		speed: 2,
		repeatDelay: 4,
		swing: true,
		width: 96,
		height: 72,
		frames: [{ delay: 3, rectX: 0, rectY: 0, rectWidth: 96, rectHeight: 72, textureIndex: -1 }],
	});
	const replacementBytes = createTestMovieClipJta(102, {
		fps: 50,
		speed: 3,
		repeatDelay: 2,
		swing: false,
		width: 120,
		height: 84,
		frames: [
			{ delay: 5, rectX: 5, rectY: 7, rectWidth: 40, rectHeight: 30, textureIndex: 0 },
			{ delay: 1, rectX: 45, rectY: 37, rectWidth: 75, rectHeight: 47, textureIndex: 0 },
		],
		textures: [new Uint8Array([1])],
	});
	const project = createBackendFixtureProject();
	project.packages[0]!.resources.push(createMovieClipResource('movie001', 'pulse.jta', initialBytes));
	const runtime = new BackendRuntime();
	const fairyPath = 'MovieClip/Project.fairy';
	const sourcePath = 'MovieClip/assets/Main/movieclips/pulse.jta';
	const packagePath = 'MovieClip/assets/Main/package.xml';
	const opened = runtime.openProjectSession({ project, storage: { fileSystem, fairyPath } });
	t.true(opened.ok);
	if (!opened.ok) return;
	const sessionId = opened.data.sessionId;

	const materialized = await runtime.materializeSession({
		sessionId,
		expectedRevision: 0,
		mode: 'fullProject',
		reason: 'workspace_bootstrap',
	});
	t.true(materialized.ok);
	if (!materialized.ok) return;
	t.deepEqual(await storage.readFileRaw(sourcePath), initialBytes);

	const applied = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 0,
		operations: [
			{
				kind: 'replaceResourceBytes',
				selector: { packageId: 'pkg001', resourceId: 'movie001' },
				sourceBytes: replacementBytes,
			},
		],
	});
	t.true(applied.ok);
	if (!applied.ok) return;
	t.is(applied.data.revision, 1);
	t.true(applied.data.dirty);
	const saved = await runtime.saveSession({ sessionId, expectedRevision: 1 });
	t.true(saved.ok);
	if (!saved.ok) return;
	t.false(saved.data.dirty);
	t.deepEqual(await storage.readFileRaw(sourcePath), replacementBytes);

	const replacementReload = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read(fairyPath, { hydrateResourceBytes: true })),
	);
	const replacementMovieClip = replacementReload.packages[0]?.resources.find(
		(resource) => resource.id === 'movie001',
	);
	if (replacementMovieClip?.kind !== 'movieClip') {
		t.fail('expected reloaded MovieClip resource');
		return;
	}
	t.deepEqual(replacementMovieClip.dimensions, { width: 120, height: 84 });
	t.deepEqual(replacementMovieClip.movieClip.frames, [
		{ rectX: 5, rectY: 7, rectWidth: 40, rectHeight: 30, addDelay: 100, spriteId: '' },
		{ rectX: 45, rectY: 37, rectWidth: 75, rectHeight: 47, addDelay: 20, spriteId: '' },
	]);
	t.like(replacementMovieClip.movieClip, { interval: 60, repeatDelay: 40, swing: false });

	const inverse = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 1,
		operations: [
			{
				kind: 'replaceResourceBytes',
				selector: { packageId: 'pkg001', resourceId: 'movie001' },
				sourceBytes: initialBytes,
			},
		],
	});
	t.true(inverse.ok);
	if (!inverse.ok) return;
	t.is(inverse.data.revision, 2);
	t.true((await runtime.saveSession({ sessionId, expectedRevision: 2 })).ok);
	t.deepEqual(await storage.readFileRaw(sourcePath), initialBytes);
	const inverseReload = normalizeUamProject(
		liftDocumentToUamProject(await new ProjectReader(fileSystem).read(fairyPath, { hydrateResourceBytes: true })),
	);
	const inverseMovieClip = inverseReload.packages[0]?.resources.find((resource) => resource.id === 'movie001');
	if (inverseMovieClip?.kind === 'movieClip') {
		t.deepEqual(
			inverseMovieClip.movieClip,
			createMovieClipResource('expected', 'expected.jta', initialBytes).movieClip,
		);
	}

	const fairyBeforeInvalid = await storage.readFileRaw(fairyPath);
	const packageBeforeInvalid = await storage.readFileRaw(packagePath);
	const sourceBeforeInvalid = await storage.readFileRaw(sourcePath);
	const invalid = await runtime.applyTransaction({
		sessionId,
		expectedRevision: 2,
		operations: [
			{
				kind: 'replaceResourceBytes',
				selector: { packageId: 'pkg001', resourceId: 'movie001' },
				sourceBytes: replacementBytes.subarray(0, replacementBytes.byteLength - 1),
			},
		],
	});
	t.false(invalid.ok);
	if (invalid.ok) return;
	const failure = backendFailure(invalid);
	t.is(failure.error.code, 'transaction_unsupported');
	t.true(invalid.meta.diagnostics.some((diagnostic) => diagnostic.code === 'invalid_movie_clip_jta'));
	t.is(failure.session?.revision, 2);
	t.false(failure.session?.dirty ?? true);
	t.deepEqual(await storage.readFileRaw(fairyPath), fairyBeforeInvalid);
	t.deepEqual(await storage.readFileRaw(packagePath), packageBeforeInvalid);
	t.deepEqual(await storage.readFileRaw(sourcePath), sourceBeforeInvalid);
});
