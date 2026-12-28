import test from 'ava';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ControllerActionType, Document, ProjectIOError, ProjectType } from '../src/index.js';
import { BinaryWriter } from '../src/project-io.js';
import { NodeIO } from '../src/node.js';
import { WriteBuffer } from '../src/io/write-buffer.js';

function createFractionalDocument(): Document {
	const doc = new Document();
	doc.getRoot().setProjectType(ProjectType.Unity);
	const pkg = doc.createPackage('Main').setId('pkg00001');

	const img = doc
		.createImageResource('panel')
		.setFileName('panel.png')
		.setId('img00001')
		.setPath('/')
		.setExported(true)
		.setWidth(32.8)
		.setHeight(24.9)
		.setScaleOption(1)
		.setScale9Grid([4.7, 5.2, 12.9, 10.1])
		.setTileGridIndice(3.6);
	pkg.addResource(img);

	const comp = doc
		.createComponent('MainPanel')
		.setId('cmp00001')
		.setPath('/')
		.setExported(true)
		.setSize(300.75, 200.25)
		.setMinWidth(10.8)
		.setMaxWidth(600.4)
		.setMinHeight(0.4)
		.setMaxHeight(400.9)
		.setMargin({ top: 1.9, bottom: 0.4, left: -2.7, right: -0.3 })
		.setOverflow(2)
		.setScrollBarFlags(4.6)
		.setScrollBarMargin({ top: 2.2, bottom: 3.8, left: 0.4, right: 1.5 })
		.setClipSoftness({ x: 8.9, y: -0.4 });

	const text = doc
		.createGTextField('title')
		.setId('n0')
		.setXY(100.5, 42.75)
		.setSize(199.9, 44.2)
		.setFontSize(16.8)
		.setLeading(3.9)
		.setLetterSpacing(-1.4)
		.setText('Hello');
	comp.addChild(text);

	// Sub-pixel size truncating to (0, 0): must match XML reload where size attr is omitted.
	const zeroSizeText = doc.createGTextField('tiny').setId('n1').setXY(-0.9, -0.1).setSize(0.4, 0.2).setText('Tiny');
	comp.addChild(zeroSizeText);

	const graph = doc
		.createGGraph('poly')
		.setId('n2')
		.setXY(12.3, 18.6)
		.setSize(48.9, 48.1)
		.setGraphType(4)
		.setLineSize(2.6)
		.setSides(5.9);
	comp.addChild(graph);

	const list = doc
		.createGList('items')
		.setId('n3')
		.setXY(8.4, 70.9)
		.setSize(180.6, 90.2)
		.setLayout(4)
		.setLineGap(8.7)
		.setColumnGap(4.2)
		.setLineCount(2.9)
		.setColumnCount(3.1)
		.setChildrenRenderOrder(2)
		.setApexIndex(1.6)
		.setOverflow(2)
		.setScrollBarFlags(2.4)
		.setMargin({ top: 3.3, bottom: 0.2, left: 4.9, right: 1.1 })
		.setScrollBarMargin({ top: 1.7, bottom: 0.3, left: 2.8, right: 0 })
		.setClipSoftness({ x: 5.5, y: 6.4 });
	comp.addChild(list);

	const group = doc
		.createGGroup('grp')
		.setId('n4')
		.setXY(0.8, 0.2)
		.setSize(10.5, 10.5)
		.setAdvanced(true)
		.setLayout(1)
		.setLineGap(6.8)
		.setColumnGap(4.4)
		.setMainGridIndex(1.9);
	comp.addChild(group);

	const loader = doc.createGLoader('icon').setId('n5').setXY(4.4, 5.5).setSize(32.2, 32.8).setFrame(2.9);
	comp.addChild(loader);

	const ctrl = doc.createController('state');
	ctrl.addPage(doc.createControllerPage('p0').setId('0'));
	ctrl.addPage(doc.createControllerPage('p1').setId('1'));
	const action = doc
		.createControllerAction('play')
		.setActionType(ControllerActionType.PlayTransition)
		.setFromPage(['0'])
		.setToPage(['1'])
		.setTransitionName('intro')
		.setPlayTimes(2.8);
	ctrl.addAction(action);
	comp.addController(ctrl);

	const trans = doc.createTransition('intro').setOptions(3.7).setAutoPlay(true).setAutoPlayTimes(4.2);
	const item = doc
		.createTransitionItem('i0')
		.setTargetId('n0')
		.setActionType(0)
		.setTween(true)
		.setDuration(12)
		.setRepeat(2.6)
		.setStartValue(['0', '0'])
		.setEndValue(['10', '20']);
	trans.addItem(item);
	comp.addTransition(trans);

	pkg.addResource(comp);
	return doc;
}

test('BinaryWriter truncates finite floats identically to ProjectWriter XML save/reload round-trip', async (t) => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-issue-225-core-'));
	t.teardown(() => fs.rm(dir, { recursive: true, force: true }));
	const doc = createFractionalDocument();
	const io = new NodeIO();
	const writer = new BinaryWriter();

	const directBytes = writer.encode(doc, { version: 2, compressed: false });

	const fairyPath = path.join(dir, 'Test.fairy');
	await io.writeProject(doc, fairyPath);
	const reloaded = await io.readProject(fairyPath);
	const reloadedImg = reloaded.getRoot().listPackages()[0]!.getResourceById('img00001');
	if (reloadedImg?.propertyType === 'ImageResource') {
		reloadedImg.setWidth(32).setHeight(24);
	}
	const reloadedBytes = writer.encode(reloaded, { version: 2, compressed: false });

	t.deepEqual(directBytes, reloadedBytes);
});

test('BinaryWriter handles fractional MovieClip, Font, and ProgressBar/Slider integer fields without RangeError', (t) => {
	const doc = new Document();
	const pkg = doc.createPackage('Anim').setId('pkg00002');

	const mc = doc
		.createMovieClipResource('spin')
		.setId('mc000001')
		.setPath('/')
		.setWidth(64.9)
		.setHeight(64.2)
		.setInterval(41.7)
		.setRepeatDelay(10.9);
	mc.addFrame(
		doc.createMovieFrame('f0').setRectX(1.8).setRectY(2.4).setRectWidth(30.6).setRectHeight(31.2).setAddDelay(5.9),
	);
	pkg.addResource(mc);

	const font = doc
		.createFontResource('Digits')
		.setId('fn000001')
		.setPath('/')
		.setFontSize(24.8)
		.setXAdvance(14.3)
		.setLineHeight(28.9);
	font.addGlyph(
		doc
			.createFontGlyph('0')
			.setCharId(48.9)
			.setX(1.2)
			.setY(2.7)
			.setXOffset(-1.6)
			.setYOffset(0.8)
			.setWidth(12.4)
			.setHeight(18.6)
			.setAdvance(13.9)
			.setChannel(15.2),
	);
	pkg.addResource(font);

	const comp = doc.createComponent('BarHost').setId('cmp00002').setPath('/').setSize(200, 40);
	const slider = doc
		.createGSlider('vol')
		.setId('n0')
		.setXY(10.5, 5.5)
		.setSize(120.7, 20.4)
		.setMin(1.9)
		.setMax(99.6)
		.setValue(35.8);
	comp.addChild(slider);
	pkg.addResource(comp);

	const writer = new BinaryWriter();
	const encoded = writer.encode(doc, { version: 2, compressed: false });
	t.true(encoded.byteLength > 0);
});

test('BinaryWriter and ProjectWriter reject non-finite and out-of-range integers explicitly (no silent clamping)', async (t) => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofgui-issue-225-err-'));
	t.teardown(() => fs.rm(dir, { recursive: true, force: true }));
	const io = new NodeIO();
	const writer = new BinaryWriter();

	const makeDocWith = (mutate: (comp: ReturnType<Document['createComponent']>, doc: Document) => void): Document => {
		const doc = new Document();
		const pkg = doc.createPackage('Err').setId('pkg00003');
		const comp = doc.createComponent('Main').setId('cmp00003').setPath('/').setSize(100, 100);
		mutate(comp, doc);
		pkg.addResource(comp);
		return doc;
	};

	const nanDoc = makeDocWith((comp, doc) => {
		comp.addChild(doc.createGTextField('t').setId('n0').setXY(Number.NaN, 0));
	});
	t.throws(() => writer.encode(nanDoc), {
		instanceOf: RangeError,
		message: /must be finite/,
	});
	await t.throwsAsync(io.writeProject(nanDoc, path.join(dir, 'Test.fairy')), {
		instanceOf: ProjectIOError,
		message: /must be finite/,
	});

	const int32OverflowDoc = makeDocWith((comp, doc) => {
		comp.addChild(doc.createGTextField('t').setId('n0').setXY(2_147_483_648, 0));
	});
	t.throws(() => writer.encode(int32OverflowDoc), {
		instanceOf: RangeError,
		message: /signed 32-bit integer/,
	});

	// Out-of-range int16 (fontSize) must throw RangeError, NOT silently clamp to 32767.
	const int16OverflowDoc = makeDocWith((comp, doc) => {
		comp.addChild(doc.createGTextField('t').setId('n0').setFontSize(40_000));
	});
	t.throws(() => writer.encode(int16OverflowDoc), {
		instanceOf: RangeError,
		message: /signed 16-bit integer/,
	});

	// WriteBuffer itself remains strict on non-integer inputs.
	const buf = new WriteBuffer(16);
	t.throws(() => buf.writeInt32(1.5), { instanceOf: RangeError });
	t.throws(() => buf.writeInt16(1.5), { instanceOf: RangeError });
});
