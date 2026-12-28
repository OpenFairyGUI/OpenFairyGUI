import test from 'ava';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
	applyUamTransaction,
	createDefaultUamComponentProperties,
	createDefaultUamPlainTextProperties,
	liftDocumentToUamProject,
	materializeUamProject,
	normalizeUamProject,
	ProjectType,
	type UamProject,
} from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { compileComponentPreview } from '../src/index.js';
import { publishNode } from '../src/node.js';

function createEditableProject(): UamProject {
	return normalizeUamProject({
		projectId: 'proj225',
		version: '3.0',
		projectType: ProjectType.LayaBox,
		settings: {
			publish: {
				binaryFormat: true,
				compressDesc: false,
				fileExtension: 'fui',
			},
			common: {},
			adaptation: {},
		},
		branches: [],
		packages: [
			{
				id: 'pkg00001',
				name: 'Main',
				compressPNG: null,
				jpegQuality: null,
				branchNames: [],
				folders: [],
				publish: {
					name: 'Main',
					path: '',
					branchPath: '',
					packageCount: 1,
					genCode: false,
					codePath: '',
					useGlobalAtlasSettings: true,
					maxAtlasSize: 2048,
					sizeOption: 'pot',
					forceSquare: false,
					allowRotation: false,
					paging: true,
					extractAlpha: false,
					maxAtlasIndex: 0,
					atlases: [],
					excludedResourceIds: [],
				},
				resources: [
					{
						kind: 'component',
						id: 'cmp00001',
						name: 'HudPanel',
						path: '/',
						exported: true,
						favorite: false,
						branch: '',
						branchItemIds: [],
						component: {
							size: { width: 400, height: 240 },
							properties: createDefaultUamComponentProperties(),
							customData: '',
							displayList: [
								{
									kind: 'text',
									id: 'n0',
									name: 'title',
									position: { x: 10, y: 20 },
									size: { width: 120, height: 30 },
									locked: false,
									aspect: false,
									minSize: { width: 0, height: 0 },
									maxSize: { width: 0, height: 0 },
									scale: { x: 1, y: 1 },
									skew: { x: 0, y: 0 },
									visible: true,
									touchable: true,
									grayed: false,
									alpha: 1,
									rotation: 0,
									tooltips: '',
									blendMode: 'normal',
									filter: '',
									filterData: '',
									customData: '',
									group: '',
									relations: [],
									gears: [],
									...createDefaultUamPlainTextProperties(),
									text: 'Score',
								},
							],
							controllers: [],
							transitions: [],
						},
					},
				],
			},
		],
	});
}

test('Issue #225: live UAM session with fractional geometry matches disk XML reload in compileComponentPreview and publishNode', async (t) => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-issue-225-fn-'));
	t.teardown(() => fs.rm(dir, { recursive: true, force: true }));
	const io = new NodeIO();

	const edited = applyUamTransaction(createEditableProject(), [
		{
			kind: 'setComponentProps',
			selector: { packageId: 'pkg00001', componentResourceId: 'cmp00001' },
			props: {
				size: { width: 412.75, height: 245.5 },
				properties: {
					margin: { top: 2.9, bottom: 0.4, left: 6.2, right: -0.2 },
					clipSoftness: { x: 4.8, y: 0.3 },
				},
			},
		},
		{
			kind: 'setDisplayNodeProps',
			selector: { packageId: 'pkg00001', componentResourceId: 'cmp00001', displayNodeId: 'n0' },
			props: {
				position: { x: 100.5, y: 42.75 },
				size: { width: 199.9, height: 44.2 },
				minSize: { width: 10.6, height: 0.4 },
				maxSize: { width: 320.8, height: 96.3 },
			},
		},
	]);

	// 1. Direct in-memory compileComponentPreview & publishNode immediately after UAM edit (no disk reload)
	const livePreview = await compileComponentPreview(edited, {
		selector: { packageId: 'pkg00001', componentResourceId: 'cmp00001' },
		compressed: false,
	});
	t.is(livePreview.packages.length, 1);

	const liveOut = path.join(dir, 'out-live');
	const liveDoc = materializeUamProject(edited);
	await publishNode({ document: liveDoc, output: liveOut, compressed: false });
	const livePublishedFui = new Uint8Array(await fs.readFile(path.join(liveOut, 'Main.fui')));

	// 2. Save to XML via ProjectWriter, reload via ProjectReader, then compileComponentPreview & publishNode
	const fairyPath = path.join(dir, 'Project.fairy');
	await io.writeProject(liveDoc, fairyPath);
	const reloadedDoc = await io.readProject(fairyPath);
	const reloadedUam = normalizeUamProject(liftDocumentToUamProject(reloadedDoc));

	const reloadedPreview = await compileComponentPreview(reloadedUam, {
		selector: { packageId: 'pkg00001', componentResourceId: 'cmp00001' },
		compressed: false,
	});

	const diskOut = path.join(dir, 'out-disk');
	await publishNode({ document: reloadedDoc, output: diskOut, compressed: false });
	const diskPublishedFui = new Uint8Array(await fs.readFile(path.join(diskOut, 'Main.fui')));

	t.deepEqual(livePreview.packages[0]!.fuiBytes, reloadedPreview.packages[0]!.fuiBytes);
	t.deepEqual(livePublishedFui, diskPublishedFui);
});
