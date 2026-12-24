import test from 'ava';
import {
	createDefaultUamComponentProperties,
	createDefaultUamPlainTextProperties,
	extractTranslationStrings,
	parseDragonBonesTexJson,
	parseSpineAtlas,
	parseSpineJson,
	parseStringsXml,
	probeSpineSkelVersion,
	serializeStringsXml,
	type UamComponentResource,
	type UamProject,
} from '../src/index.js';
import { createSupportedProject } from './uam-transaction-fixtures.js';

test('extractTranslationStrings matches official TranslationHelper key grammar and round-trips strings.xml', (t) => {
	const project: UamProject = createSupportedProject();
	const pkg = project.packages[0]!;
	const comp = pkg.resources.find((r): r is UamComponentResource => r.kind === 'component')!;
	comp.component.controllers.push({
		name: 'langCtrl',
		selectedIndex: 0,
		autoRadioGroupDepth: false,
		alias: '',
		exported: false,
		homePageType: 'default',
		homePage: '',
		pages: [
			{ id: '0', name: 'a', remark: '' },
			{ id: '1', name: 'b', remark: '' },
		],
		actions: [],
	});

	// Replace displayList with representative nodes covering every TranslationHelper branch
	comp.component.displayList = [
		{
			kind: 'textInput',
			id: 'n1',
			name: 'searchInput',
			position: { x: 0, y: 0 },
			size: { width: 120, height: 30 },
			minSize: { width: 0, height: 0 },
			maxSize: { width: 0, height: 0 },
			scale: { x: 1, y: 1 },
			skew: { x: 0, y: 0 },
			locked: false,
			aspect: false,
			visible: true,
			touchable: true,
			grayed: false,
			alpha: 1,
			rotation: 0,
			tooltips: 'Enter <query> & press Enter',
			blendMode: 'normal',
			filter: '',
			filterData: '',
			customData: '',
			group: '',
			relations: [],
			gears: [
				{
					kind: 'text',
					name: 'gearText',
					controllerName: 'langCtrl',
					condition: '',
					positionsInPercent: false,
					tween: false,
					tweenDuration: 0.3,
					tweenDelay: 0,
					easeType: 5,
					customEasePath: '',
					states: [
						{ pageId: '0', value: { text: 'Page 0 Text' } },
						{ pageId: '1', value: null },
					],
					defaultValue: { text: 'Default Gear Text' },
				},
			],
			...createDefaultUamPlainTextProperties(),
			text: 'Initial',
			promptText: 'Type here...',
			restrict: '',
			maxLength: 0,
			keyboardType: 0,
			password: false,
		},
		{
			kind: 'component',
			id: 'n2',
			name: 'confirmBtn',
			resource: { packageId: '', resourceId: 'cmp002' },
			position: { x: 0, y: 40 },
			size: { width: 100, height: 40 },
			minSize: { width: 0, height: 0 },
			maxSize: { width: 0, height: 0 },
			scale: { x: 1, y: 1 },
			skew: { x: 0, y: 0 },
			locked: false,
			aspect: false,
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
			propertyOverrides: [
				{ target: 'badge', propertyId: 0, value: 'NEW' },
				{ target: 'icon', propertyId: 1, value: 'ui://pkg001/img001' },
			],
			instanceProperties: {
				extensionType: 'Button',
				title: 'Confirm',
				selectedTitle: 'Confirmed',
				icon: '',
				selectedIcon: '',
				titleColor: '',
				titleFontSize: 0,
				controller: '',
				page: '',
				checked: false,
				sound: '',
				soundVolumeScale: 1,
			},
		},
		{
			kind: 'component',
			id: 'n3',
			name: 'nameLabel',
			resource: { packageId: '', resourceId: 'cmp002' },
			position: { x: 0, y: 90 },
			size: { width: 100, height: 30 },
			minSize: { width: 0, height: 0 },
			maxSize: { width: 0, height: 0 },
			scale: { x: 1, y: 1 },
			skew: { x: 0, y: 0 },
			locked: false,
			aspect: false,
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
			instanceProperties: {
				extensionType: 'Label',
				title: 'Player',
				icon: '',
				titleColor: '',
				titleFontSize: 0,
				sound: '',
				soundVolumeScale: 1,
				inputSettings: {
					promptText: 'Enter name',
					restrict: null,
					maxLength: 0,
					keyboardType: 0,
					password: false,
				},
			},
		},
		{
			kind: 'component',
			id: 'n4',
			name: 'modeCombo',
			resource: { packageId: '', resourceId: 'cmp002' },
			position: { x: 0, y: 130 },
			size: { width: 100, height: 30 },
			minSize: { width: 0, height: 0 },
			maxSize: { width: 0, height: 0 },
			scale: { x: 1, y: 1 },
			skew: { x: 0, y: 0 },
			locked: false,
			aspect: false,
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
			instanceProperties: {
				extensionType: 'ComboBox',
				title: 'Auto',
				icon: '',
				titleColor: '',
				selectionController: '',
				sound: '',
				soundVolumeScale: 1,
				popupDirection: 0,
				visibleItemCount: 10,
				autoClearItems: false,
				items: [
					{ title: 'Easy', value: '0', icon: null },
					{ title: 'Hard', value: '1', icon: null },
				],
			},
		},
		{
			kind: 'list',
			id: 'n5',
			name: 'shopList',
			position: { x: 0, y: 170 },
			size: { width: 200, height: 100 },
			minSize: { width: 0, height: 0 },
			maxSize: { width: 0, height: 0 },
			scale: { x: 1, y: 1 },
			skew: { x: 0, y: 0 },
			locked: false,
			aspect: false,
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
			layout: 0,
			selectionMode: 0,
			align: 0,
			vAlign: 0,
			lineGap: 0,
			columnGap: 0,
			lineCount: 0,
			columnCount: 0,
			autoResizeItem: true,
			autoClearItems: false,
			overflow: 0,
			scrollType: 1,
			scrollBarDisplay: 0,
			scrollBarFlags: 0,
			scrollBarMargin: { top: 0, bottom: 0, left: 0, right: 0 },
			vtScrollBarRes: '',
			hzScrollBarRes: '',
			headerRes: '',
			footerRes: '',
			margin: { top: 0, bottom: 0, left: 0, right: 0 },
			clipSoftness: { x: 0, y: 0 },
			defaultItem: '',
			src: '',
			childrenRenderOrder: 0,
			apexIndex: 0,
			scrollItemToViewOnClick: false,
			foldInvisibleItems: false,
			pageController: '',
			controllerOverrides: '',
			selectionController: '',
			listItems: [
				{
					title: 'Sword',
					icon: null,
					url: null,
					name: null,
					selectedTitle: 'Sword (Equipped)',
					selectedIcon: null,
					level: 0,
					isFolder: null,
					propertyOverrides: [{ target: 'price', propertyId: 0, value: '100G' }],
				},
			],
		},
	];
	// Add dummy cmp002 so project stays valid
	pkg.resources.push({
		kind: 'component',
		id: 'cmp002',
		name: 'Child',
		path: '/',
		exported: false,
		favorite: false,
		branch: '',
		branchItemIds: [],
		component: {
			size: { width: 100, height: 40 },
			properties: createDefaultUamComponentProperties(),
			customData: '',
			displayList: [],
			controllers: [],
			transitions: [],
		},
	});

	const entries = extractTranslationStrings(project);
	const byKey = Object.fromEntries(entries.map((entry) => [entry.key, entry.value]));
	const p = `${pkg.id}${comp.id}`;

	t.deepEqual(byKey, {
		[`${p}-n1-tips`]: 'Enter <query> & press Enter',
		[`${p}-n1-texts_0`]: 'Page 0 Text',
		[`${p}-n1-texts_def`]: 'Default Gear Text',
		[`${p}-n1`]: 'Initial',
		[`${p}-n1-prompt`]: 'Type here...',
		[`${p}-n2-cp-badge`]: 'NEW',
		[`${p}-n2`]: 'Confirm',
		[`${p}-n2-0`]: 'Confirmed',
		[`${p}-n3`]: 'Player',
		[`${p}-n3-prompt`]: 'Enter name',
		[`${p}-n4-0`]: 'Easy',
		[`${p}-n4-1`]: 'Hard',
		[`${p}-n4`]: 'Auto',
		[`${p}-n5-0`]: 'Sword',
		[`${p}-n5-0-0`]: 'Sword (Equipped)',
		[`${p}-n5-0-price`]: '100G',
	});

	// Round-trip through XML serialization and parsing
	const xml = serializeStringsXml(entries);
	t.true(xml.includes(`<!-- ${pkg.name}/${comp.name} -->`));
	const parsed = parseStringsXml(xml);
	t.deepEqual(
		parsed.entries.map(({ key, value, nodeName }) => ({ key, value, nodeName })),
		entries.map(({ key, value, nodeName }) => ({ key, value, nodeName })),
	);
	t.is(parsed.byComponent[p]?.['n2-0'], 'Confirmed');
	t.is(parsed.byComponent[p]?.['n5-0-price'], '100G');
	t.is(parsed.byComponent[p]?.['n1-tips'], 'Enter <query> & press Enter');
});

test('parseSpineAtlas, parseSpineJson, probeSpineSkelVersion, and parseDragonBonesTexJson parse sidecars cleanly', (t) => {
	const atlas = parseSpineAtlas(`
hero.png
size: 1024, 512
format: RGBA8888
filter: Linear, Linear
repeat: none
pma: true
body
  rotate: false
  xy: 2, 4
  size: 100, 200
  orig: 100, 200
  offset: 0, 0
  index: -1

hero2.png
size: 512, 512
weapon
  bounds: 10, 20, 30, 40
  rotate: 90
`);
	t.deepEqual(atlas.textureNames, ['hero.png', 'hero2.png']);
	t.is(atlas.pages.length, 2);
	t.deepEqual(atlas.pages[0]!.size, { width: 1024, height: 512 });
	t.true(atlas.pages[0]!.pma);
	t.deepEqual(atlas.pages[0]!.regions[0]!.bounds, { x: 2, y: 4, width: 100, height: 200 });
	t.deepEqual(atlas.pages[1]!.regions[0]!.bounds, { x: 10, y: 20, width: 30, height: 40 });
	t.is(atlas.pages[1]!.regions[0]!.rotate, 90);

	const spineJson = parseSpineJson(
		JSON.stringify({
			skeleton: { hash: 'abc', spine: '4.1.24', x: -50, y: 0, width: 100, height: 200, fps: 30 },
			bones: [{ name: 'root' }, { name: 'torso' }],
			slots: [{ name: 'body' }],
			skins: [{ name: 'default' }, { name: 'armor' }],
			animations: { idle: {}, walk: {} },
		}),
	);
	t.is(spineJson.version, '4.1.24');
	t.is(spineJson.width, 100);
	t.is(spineJson.height, 200);
	t.deepEqual(spineJson.skins, ['default', 'armor']);
	t.deepEqual(spineJson.animations, ['idle', 'walk']);
	t.is(spineJson.boneCount, 2);

	// Spine 4.x binary header: 8-byte hash + varint(len+1) + "4.1.24" + float32(x,y,w,h)
	const ver4 = new TextEncoder().encode('4.1.24');
	const skel4 = new Uint8Array(8 + 1 + ver4.length + 16);
	skel4[8] = ver4.length + 1;
	skel4.set(ver4, 9);
	const dv4 = new DataView(skel4.buffer, 9 + ver4.length, 16);
	dv4.setFloat32(0, -32, false);
	dv4.setFloat32(4, 0, false);
	dv4.setFloat32(8, 128, false);
	dv4.setFloat32(12, 256, false);
	const probed4 = probeSpineSkelVersion(skel4);
	t.is(probed4.version, '4.1.24');
	t.is(probed4.majorMinor, '4.1');
	t.is(probed4.headerLayout, 'spine4');
	t.deepEqual(probed4.bounds, { x: -32, y: 0, width: 128, height: 256 });

	// Spine 3.x binary header: varint string hash + varint string "3.8.99"
	const hash3 = new TextEncoder().encode('deadbeef');
	const ver3 = new TextEncoder().encode('3.8.99');
	const skel3 = new Uint8Array(1 + hash3.length + 1 + ver3.length);
	skel3[0] = hash3.length + 1;
	skel3.set(hash3, 1);
	skel3[1 + hash3.length] = ver3.length + 1;
	skel3.set(ver3, 2 + hash3.length);
	const probed3 = probeSpineSkelVersion(skel3);
	t.is(probed3.version, '3.8.99');
	t.is(probed3.majorMinor, '3.8');
	t.is(probed3.headerLayout, 'spine3');

	// Garbage bytes return version: null cleanly without throwing
	t.deepEqual(probeSpineSkelVersion(new Uint8Array([0xff, 0xff, 0xff])), {
		format: 'skel',
		version: null,
		majorMinor: null,
		headerLayout: null,
	});

	const dbTex = parseDragonBonesTexJson(
		JSON.stringify({
			name: 'Dragon',
			imagePath: 'Dragon_tex.png',
			width: 512,
			height: 256,
			SubTexture: [{ name: 'wing', x: 0, y: 0, width: 64, height: 48, rotated: true }],
		}),
	);
	t.is(dbTex.imagePath, 'Dragon_tex.png');
	t.is(dbTex.subTextures.length, 1);
	t.is(dbTex.subTextures[0]!.name, 'wing');
	t.true(dbTex.subTextures[0]!.rotated);
});
