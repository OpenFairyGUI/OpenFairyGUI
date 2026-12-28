import { BinaryFormatError } from './errors.js';
import { ControllerActionType } from '../constants.js';
import type { Component } from '../properties/component.js';
import type { ResourceReferenceEncodingContext } from './component-encoder-shared.js';
import type { MarginLike, RelationOwner } from './component-encoder-shared.js';
import {
	getRuntimeChildIndexMap,
	getRuntimeChildren,
	remapLocalResourceId,
	remapLocalUiUrl,
} from './component-encoder-shared.js';
import { normalizeBinaryInt32 } from './integer-coercion.js';
import type { WriteBuffer } from './write-buffer.js';

export function writeComponentHeader(buf: WriteBuffer, comp: Component): void {
	const w = normalizeBinaryInt32(comp.getWidth?.() ?? 0, 'component width');
	const h = normalizeBinaryInt32(comp.getHeight?.() ?? 0, 'component height');
	buf.writeInt32(w); // sourceWidth
	buf.writeInt32(h); // sourceHeight

	// Restrict size
	const minW = normalizeBinaryInt32(comp.getMinWidth?.() ?? 0, 'component minWidth');
	const maxW = normalizeBinaryInt32(comp.getMaxWidth?.() ?? 0, 'component maxWidth');
	const minH = normalizeBinaryInt32(comp.getMinHeight?.() ?? 0, 'component minHeight');
	const maxH = normalizeBinaryInt32(comp.getMaxHeight?.() ?? 0, 'component maxHeight');
	const hasRestrict = minW > 0 || maxW > 0 || minH > 0 || maxH > 0;
	buf.writeBool(hasRestrict);
	if (hasRestrict) {
		buf.writeInt32(minW);
		buf.writeInt32(maxW);
		buf.writeInt32(minH);
		buf.writeInt32(maxH);
	}

	// Pivot
	const pivotX = comp.getPivotX?.() ?? 0;
	const pivotY = comp.getPivotY?.() ?? 0;
	const hasPivot = pivotX !== 0 || pivotY !== 0 || comp.getPivotAsAnchor();
	buf.writeBool(hasPivot);
	if (hasPivot) {
		buf.writeFloat32(pivotX);
		buf.writeFloat32(pivotY);
		buf.writeBool(comp.getPivotAsAnchor?.() ?? false);
	}

	// Margin — only write if component has an explicitly set margin
	// The margin is stored as [top, bottom, left, right] array in the property graph
	// or as {top, bottom, left, right} from the getter result.
	// Check if any value is non-zero to determine if margin was explicitly set.
	const margin = (comp.getMargin?.() ?? null) as MarginLike | null;
	const normalizedMargin: [number, number, number, number] | null = margin
		? Array.isArray(margin)
			? [
					normalizeBinaryInt32(margin[0] ?? 0, 'component margin.top'),
					normalizeBinaryInt32(margin[1] ?? 0, 'component margin.bottom'),
					normalizeBinaryInt32(margin[2] ?? 0, 'component margin.left'),
					normalizeBinaryInt32(margin[3] ?? 0, 'component margin.right'),
				]
			: [
					normalizeBinaryInt32(margin.top ?? 0, 'component margin.top'),
					normalizeBinaryInt32(margin.bottom ?? 0, 'component margin.bottom'),
					normalizeBinaryInt32(margin.left ?? 0, 'component margin.left'),
					normalizeBinaryInt32(margin.right ?? 0, 'component margin.right'),
				]
		: null;
	const hasMargin = !!normalizedMargin && normalizedMargin.some((value) => value !== 0);
	buf.writeBool(hasMargin);
	if (hasMargin && normalizedMargin) {
		for (const value of normalizedMargin) buf.writeInt32(value);
	}

	// Overflow
	buf.writeUint8(comp.getOverflow?.() ?? 0);

	// ClipSoftness
	const clipSoft = comp.getClipSoftness?.();
	const clipSoftX = clipSoft ? normalizeBinaryInt32(clipSoft.x ?? 0, 'component clipSoftness.x') : 0;
	const clipSoftY = clipSoft ? normalizeBinaryInt32(clipSoft.y ?? 0, 'component clipSoftness.y') : 0;
	const hasClipSoftness = !!clipSoft && (clipSoftX !== 0 || clipSoftY !== 0);
	if (hasClipSoftness) {
		buf.writeBool(true);
		buf.writeInt32(clipSoftX);
		buf.writeInt32(clipSoftY);
	} else {
		buf.writeBool(false);
	}
}

// ─── Block 1: Controllers ────────────────────────────────────────────────

export function writeControllers(buf: WriteBuffer, comp: Component, version = 2): void {
	const controllers = comp.listControllers();
	buf.writeInt16(controllers.length);

	for (const ctrl of controllers) {
		const ctrlStartPos = buf.pos;
		buf.writeUint16(0); // placeholder for nextPos offset

		// Controller has its own index table (3 blocks)
		const ctrlIndexPos = buf.pos;
		buf.writeUint8(3);
		buf.writeUint8(1); // useShort
		const ctrlOffsetsPos = buf.pos;
		buf.writeUint16(0);
		buf.writeUint16(0);
		buf.writeUint16(0);

		// Controller Block 0: name
		const cb0 = buf.pos - ctrlIndexPos;
		buf.writeS(ctrl.getName?.() ?? '');
		buf.writeBool(ctrl.getAutoRadioGroupDepth?.() ?? false);

		// Controller Block 1: pages
		const cb1 = buf.pos - ctrlIndexPos;
		const pages = ctrl.listPages?.() ?? [];
		buf.writeInt16(pages.length);
		for (const page of pages) {
			buf.writeSEx(page.getId?.() ?? '', false, false); // cache, empty≠null
			buf.writeSEx(page.getName?.() ?? '', false, false); // cache, empty≠null
		}
		// v2: homePageType
		if (version >= 2) {
			switch (ctrl.getHomePageType()) {
				case 'default':
					buf.writeUint8(0);
					break;
				case 'specific': {
					const homePageIndex = pages.findIndex((page) => page.getId() === ctrl.getHomePage());
					if (homePageIndex < 0) {
						throw new BinaryFormatError(
							`Controller "${ctrl.getName()}" references unknown home page id "${ctrl.getHomePage()}".`,
						);
					}
					buf.writeUint8(1);
					buf.writeInt16(homePageIndex);
					break;
				}
				case 'branch':
					buf.writeUint8(2);
					break;
				case 'variable':
					if (!ctrl.getHomePage()) {
						throw new BinaryFormatError(`Controller "${ctrl.getName()}" requires a custom property key.`);
					}
					buf.writeUint8(3);
					buf.writeS(ctrl.getHomePage());
					break;
				default:
					throw new BinaryFormatError(`Controller "${ctrl.getName()}" has unsupported home page type.`);
			}
		}

		// Controller Block 2: actions
		const cb2 = buf.pos - ctrlIndexPos;
		const actions = ctrl.listActions?.() ?? [];
		buf.writeInt16(actions.length);
		for (const action of actions) {
			const actionStart = buf.pos;
			buf.writeUint16(0); // placeholder
			const actionType = action.getActionType?.() ?? 0;
			buf.writeUint8(actionType);
			const fromPage = action.getFromPage?.() ?? [];
			buf.writeInt16(fromPage.length);
			for (const pageId of fromPage) {
				buf.writeS(pageId);
			}
			const toPage = action.getToPage?.() ?? [];
			buf.writeInt16(toPage.length);
			for (const pageId of toPage) {
				buf.writeS(pageId);
			}
			switch (actionType) {
				case ControllerActionType.PlayTransition:
					buf.writeS(action.getTransitionName?.() ?? '');
					buf.writeInt32(normalizeBinaryInt32(action.getPlayTimes?.() ?? 1, 'controller action playTimes'));
					buf.writeFloat32(action.getDelay?.() ?? 0);
					buf.writeBool(action.getStopOnExit?.() ?? false);
					break;
				case ControllerActionType.ChangePage:
					buf.writeS(action.getObjectId?.() ?? '');
					buf.writeS(action.getControllerName?.() ?? '');
					buf.writeS(action.getTargetPage?.() ?? '');
					break;
				default:
					break;
			}
			const actionEnd = buf.pos;
			const saved = buf.pos;
			buf.pos = actionStart;
			buf.writeUint16(actionEnd - actionStart - 2);
			buf.pos = saved;
		}

		// Patch controller block offsets
		const ctrlSaved = buf.pos;
		buf.pos = ctrlOffsetsPos;
		buf.writeUint16(cb0);
		buf.writeUint16(cb1);
		buf.writeUint16(cb2);
		buf.pos = ctrlSaved;

		// Patch controller nextPos
		const ctrlEnd = buf.pos;
		buf.pos = ctrlStartPos;
		buf.writeUint16(ctrlEnd - ctrlStartPos - 2);
		buf.pos = ctrlEnd;
	}
}

// ─── Block 2: Display list ───────────────────────────────────────────────

/** Map property type to GObject type index used in binary format. */

export function writeComponentRelations(buf: WriteBuffer, comp: Component): void {
	writeRelations(buf, comp as RelationOwner, getRuntimeChildIndexMap(comp));
}

export function writeRelations(
	buf: WriteBuffer,
	obj: RelationOwner,
	childIndexById?: ReadonlyMap<string, number>,
): void {
	const relationDefs: Array<{ target: string; type: number; usePercent: boolean }> = obj.getRelations?.() ?? [];

	// Group by target
	const grouped = new Map<string, Array<{ type: number; usePercent: boolean }>>();
	for (const rel of relationDefs) {
		const key = rel.target ?? '';
		if (!grouped.has(key)) grouped.set(key, []);
		grouped.get(key)!.push({ type: rel.type, usePercent: rel.usePercent });
	}

	buf.writeUint8(grouped.size);
	for (const [target, pairs] of grouped) {
		const targetIdx = _resolveRelationTargetIndex(target, childIndexById);
		buf.writeInt16(targetIdx);
		buf.writeUint8(pairs.length);
		for (const sp of pairs) {
			buf.writeUint8(sp.type);
			buf.writeBool(sp.usePercent);
		}
	}
}

function _resolveRelationTargetIndex(target: string, childIndexById?: ReadonlyMap<string, number>): number {
	if (!target) return -1;
	const mappedIndex = childIndexById?.get(target);
	if (mappedIndex !== undefined) return mappedIndex;
	const numericIndex = Number.parseInt(target, 10);
	return Number.isNaN(numericIndex) ? -1 : numericIndex;
}

// ─── Block 4: Advanced properties ────────────────────────────────────────

export function writeAdvancedProps(
	buf: WriteBuffer,
	comp: Component,
	context: ResourceReferenceEncodingContext,
	version: number,
): void {
	// customData — noCache
	buf.writeSEx(comp.getCustomData?.() ?? null, true);
	buf.writeBool(comp.getOpaque?.() ?? true); // opaque
	// mask
	const maskId = comp.getMask?.();
	if (maskId !== undefined && maskId !== null) {
		// Need to resolve mask ID to display list index
		const children = getRuntimeChildren(comp);
		const maskIdx = children.findIndex((c) => c.getId() === maskId);
		if (maskIdx >= 0) {
			buf.writeInt16(maskIdx);
			buf.writeBool(comp.getReversedMask?.() ?? false);
		} else {
			buf.writeInt16(-1);
		}
	} else {
		buf.writeInt16(-1); // maskId (-1 = no mask)
	}
	// hitTest
	const hitTest = comp.getHitTest?.();
	if (hitTest) {
		const parts = hitTest.split(',');
		if (parts.length === 1) {
			buf.writeS(null);
			buf.writeInt32(1);
			const children = getRuntimeChildren(comp);
			const htIdx = children.findIndex((c) => c.getId() === parts[0]);
			buf.writeInt32(htIdx >= 0 ? htIdx : -1);
		} else {
			buf.writeS(remapLocalResourceId(context, parts[0]));
			buf.writeInt32(parseInt(parts[1], 10) || 0);
			buf.writeInt32(parseInt(parts[2], 10) || 0);
		}
	} else {
		buf.writeS(null); // hitTestId
		buf.writeInt32(0); // i1
		buf.writeInt32(0); // i2
	}
	if (version >= 5) {
		buf.writeS(remapLocalUiUrl(context, comp.getAddedToStageSound?.() ?? null));
		buf.writeS(remapLocalUiUrl(context, comp.getRemovedFromStageSound?.() ?? null));
	}
}

// ─── Block 6: Extension definition ───────────────────────────────────────

export function writeExtensionDef(
	buf: WriteBuffer,
	comp: Component,
	context: ResourceReferenceEncodingContext,
	version: number,
): void {
	const extType = comp.getExtensionType?.() ?? '';
	if (!extType) return;

	switch (extType) {
		case 'Button': {
			buf.writeUint8(comp.getButtonMode?.() ?? 0); // mode
			buf.writeS(remapLocalUiUrl(context, comp.getSound?.() ?? null)); // sound
			buf.writeFloat32(comp.getSoundVolumeScale?.() ?? 1); // soundVolumeScale
			buf.writeUint8(comp.getDownEffect?.() ?? 0); // downEffect
			buf.writeFloat32(comp.getDownEffectValue?.() ?? 0.8); // downEffectValue
			break;
		}
		case 'Label':
			// No definition data
			break;
		case 'ComboBox': {
			buf.writeS(remapLocalUiUrl(context, comp.getDropdown?.() ?? null)); // dropdown resource URL
			break;
		}
		case 'ProgressBar': {
			buf.writeUint8(comp.getTitleType?.() ?? 0); // titleType
			buf.writeBool(comp.getReverse?.() ?? false); // reverse
			break;
		}
		case 'Slider': {
			buf.writeUint8(comp.getTitleType?.() ?? 0); // titleType
			buf.writeBool(comp.getReverse?.() ?? false); // reverse
			if (version >= 2) {
				buf.writeBool(comp.getWholeNumbers?.() ?? false);
				buf.writeBool(comp.getChangeOnClick?.() ?? true);
			}
			break;
		}
		case 'ScrollBar': {
			buf.writeBool(comp.getFixedGripSize?.() ?? false);
			break;
		}
		default:
			break;
	}
}

// ─── Block 5: Transitions ───────────────────────────────────────────────

export function writeComponentScrollPane(
	buf: WriteBuffer,
	comp: Component,
	context: ResourceReferenceEncodingContext,
): void {
	// scrollType: horizontal=0, vertical=1, both=2
	buf.writeUint8(comp.getScrollType?.() ?? 1);
	// scrollBarDisplay: default=0, visible=1, auto=2, hidden=3
	buf.writeUint8(comp.getScrollBarDisplay?.() ?? 0);
	// scrollBarFlags
	buf.writeInt32(normalizeBinaryInt32(comp.getScrollBarFlags?.() ?? 0, 'component scrollBarFlags'));
	// scrollBarMargin
	const sbMargin = comp.getScrollBarMargin?.() ?? null;
	const normalizedSbMargin = sbMargin
		? [
				normalizeBinaryInt32(sbMargin.top ?? 0, 'component scrollBarMargin.top'),
				normalizeBinaryInt32(sbMargin.bottom ?? 0, 'component scrollBarMargin.bottom'),
				normalizeBinaryInt32(sbMargin.left ?? 0, 'component scrollBarMargin.left'),
				normalizeBinaryInt32(sbMargin.right ?? 0, 'component scrollBarMargin.right'),
			]
		: null;
	const hasSbMargin = !!normalizedSbMargin && normalizedSbMargin.some((value) => value !== 0);
	buf.writeBool(hasSbMargin);
	if (hasSbMargin && normalizedSbMargin) {
		for (const value of normalizedSbMargin) buf.writeInt32(value);
	}
	// vtScrollBarRes, hzScrollBarRes
	buf.writeSEx(remapLocalUiUrl(context, comp.getVtScrollBarRes?.() ?? null));
	buf.writeSEx(remapLocalUiUrl(context, comp.getHzScrollBarRes?.() ?? null));
	// headerRes, footerRes (ptrRes in XML)
	buf.writeSEx(remapLocalUiUrl(context, comp.getHeaderRes?.() ?? null));
	buf.writeSEx(remapLocalUiUrl(context, comp.getFooterRes?.() ?? null));
}
