export interface PreviewNodeVisualOverride {
	visible?: boolean;
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	scaleX?: number;
	scaleY?: number;
	skewX?: number;
	skewY?: number;
	pivotX?: number;
	pivotY?: number;
	alpha?: number;
	rotation?: number;
	grayed?: boolean;
	touchable?: boolean;
	color?: string;
	outlineColor?: string | null;
	text?: string;
	icon?: string;
	fontSize?: number;
	frame?: number;
	playing?: boolean;
	animationName?: string;
	skinName?: string;
	filterData?: string;
}

export interface PreviewControllerPageLike {
	id?: string;
	name?: string;
}

export interface PreviewControllerLike {
	name?: string;
	selectedIndex?: number;
	pages?: readonly PreviewControllerPageLike[];
}

export interface PreviewGearStateEntry {
	pageId?: string;
	value?: unknown;
}

export interface PreviewGearLike {
	kind?: string;
	controllerName?: string;
	condition?: string | number;
	positionsInPercent?: boolean;
	visibleOnPageIds?: readonly unknown[];
	pages?: readonly unknown[];
	defaultValue?: unknown;
	states?: readonly (PreviewGearStateEntry | unknown)[];
}

export interface PreviewDisplayNodeLike {
	id?: string;
	gears?: readonly PreviewGearLike[];
}

export interface PreviewComponentLike {
	size?: { width?: number; height?: number };
	width?: number;
	height?: number;
	controllers?: readonly PreviewControllerLike[];
	displayList?: readonly PreviewDisplayNodeLike[];
}

export interface PreviewGearEvaluationOptions {
	/** Parent component size used to resolve `GearXY` values when `positionsInPercent` is true. */
	parentSize?: { width?: number; height?: number } | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function resolveGearValueForPage(gear: PreviewGearLike, pageId: string): Record<string, unknown> | null {
	const states = Array.isArray(gear.states) ? gear.states : [];
	for (const entry of states) {
		if (!isRecord(entry) || entry.pageId !== pageId) continue;
		if (isRecord(entry.value)) return entry.value;
	}
	if (isRecord(gear.defaultValue)) return gear.defaultValue;
	return null;
}

function readDisplayGearPages(gear: PreviewGearLike): string[] {
	if (Array.isArray(gear.visibleOnPageIds)) {
		return gear.visibleOnPageIds.map((entry) => String(entry));
	}
	if (Array.isArray(gear.pages)) {
		return gear.pages.map((entry) => String(entry));
	}
	if (Array.isArray(gear.states)) {
		return gear.states
			.map((entry) => (isRecord(entry) && entry.pageId ? String(entry.pageId) : ''))
			.filter(Boolean);
	}
	return [];
}

/**
 * Resolves the active page ID for each controller on a component, applying preview index overrides.
 */
export function resolveComponentPreviewControllerPages(
	component: PreviewComponentLike | null | undefined,
	previewIndexByController: ReadonlyMap<string, number>,
): Map<string, string> {
	const pageIds = new Map<string, string>();
	for (const controller of component?.controllers ?? []) {
		const name = String(controller.name ?? '');
		const pages = controller.pages ?? [];
		if (!name || pages.length === 0) continue;
		const rawRequested = previewIndexByController.has(name)
			? previewIndexByController.get(name)!
			: Number(controller.selectedIndex ?? 0);
		const safeRequested = Number.isFinite(rawRequested) ? rawRequested : 0;
		const clamped = Math.max(0, Math.min(pages.length - 1, Math.trunc(safeRequested)));
		const pageId = String(pages[clamped]?.id ?? '');
		if (pageId) pageIds.set(name, pageId);
	}
	return pageIds;
}

/**
 * Evaluates all Gears attached to a display node for the given active controller page map.
 */
export function evaluateDisplayNodeGears(
	node: PreviewDisplayNodeLike,
	activePageIdsByController: ReadonlyMap<string, string>,
	options?: PreviewGearEvaluationOptions,
): PreviewNodeVisualOverride | null {
	const gears = node.gears ?? [];
	if (gears.length === 0) return null;

	const override: PreviewNodeVisualOverride = {};
	let hasOverride = false;
	let displayVisible: boolean | null = null;
	let display2Gear: PreviewGearLike | null = null;
	const rawParentW = Number(options?.parentSize?.width);
	const rawParentH = Number(options?.parentSize?.height);
	const parentW = Number.isFinite(rawParentW) && rawParentW > 0 ? rawParentW : null;
	const parentH = Number.isFinite(rawParentH) && rawParentH > 0 ? rawParentH : null;

	for (const gear of gears) {
		const kind = String(gear.kind ?? '');
		const controllerName = String(gear.controllerName ?? '');
		if (!kind || !controllerName) continue;
		const pageId = activePageIdsByController.get(controllerName);
		if (pageId === undefined) continue;

		if (kind === 'display') {
			const pages = readDisplayGearPages(gear);
			displayVisible = pages.length === 0 ? true : pages.includes(pageId);
			continue;
		}
		if (kind === 'display2') {
			display2Gear = gear;
			continue;
		}

		const value = resolveGearValueForPage(gear, pageId);
		if (!value) continue;

		if (kind === 'xy') {
			const usePercent = Boolean(gear.positionsInPercent);
			if (usePercent && parentW !== null && typeof value.px === 'number' && Number.isFinite(value.px)) {
				override.x = value.px * parentW;
				hasOverride = true;
			} else if (typeof value.x === 'number' && Number.isFinite(value.x)) {
				override.x = value.x;
				hasOverride = true;
			}
			if (usePercent && parentH !== null && typeof value.py === 'number' && Number.isFinite(value.py)) {
				override.y = value.py * parentH;
				hasOverride = true;
			} else if (typeof value.y === 'number' && Number.isFinite(value.y)) {
				override.y = value.y;
				hasOverride = true;
			}
		} else if (kind === 'size') {
			if (typeof value.width === 'number' && Number.isFinite(value.width)) {
				override.width = value.width;
				hasOverride = true;
			}
			if (typeof value.height === 'number' && Number.isFinite(value.height)) {
				override.height = value.height;
				hasOverride = true;
			}
			if (typeof value.scaleX === 'number' && Number.isFinite(value.scaleX)) {
				override.scaleX = value.scaleX;
				hasOverride = true;
			}
			if (typeof value.scaleY === 'number' && Number.isFinite(value.scaleY)) {
				override.scaleY = value.scaleY;
				hasOverride = true;
			}
		} else if (kind === 'look') {
			if (typeof value.alpha === 'number' && Number.isFinite(value.alpha)) {
				override.alpha = value.alpha;
				hasOverride = true;
			}
			if (typeof value.rotation === 'number' && Number.isFinite(value.rotation)) {
				override.rotation = value.rotation;
				hasOverride = true;
			}
			if (typeof value.grayed === 'boolean') {
				override.grayed = value.grayed;
				hasOverride = true;
			}
			if (typeof value.touchable === 'boolean') {
				override.touchable = value.touchable;
				hasOverride = true;
			}
		} else if (kind === 'color') {
			if (typeof value.color === 'string' && value.color) {
				override.color = value.color;
				hasOverride = true;
			}
			if (value.outlineColor === null || typeof value.outlineColor === 'string') {
				override.outlineColor = value.outlineColor;
				hasOverride = true;
			}
		} else if (kind === 'text') {
			if (typeof value.text === 'string') {
				override.text = value.text;
				hasOverride = true;
			}
		} else if (kind === 'icon') {
			if (typeof value.icon === 'string') {
				override.icon = value.icon;
				hasOverride = true;
			}
		} else if (kind === 'fontSize') {
			if (typeof value.fontSize === 'number' && Number.isFinite(value.fontSize) && value.fontSize > 0) {
				override.fontSize = value.fontSize;
				hasOverride = true;
			}
		} else if (kind === 'animation') {
			if (typeof value.frame === 'number' && Number.isInteger(value.frame) && value.frame >= 0) {
				override.frame = value.frame;
				hasOverride = true;
			}
			if (typeof value.playing === 'boolean') {
				override.playing = value.playing;
				hasOverride = true;
			}
			if (typeof value.animationName === 'string' && value.animationName) {
				override.animationName = value.animationName;
				hasOverride = true;
			}
			if (typeof value.skinName === 'string' && value.skinName) {
				override.skinName = value.skinName;
				hasOverride = true;
			}
		}
	}

	if (display2Gear) {
		const pageId = activePageIdsByController.get(String(display2Gear.controllerName ?? ''));
		if (pageId !== undefined) {
			const pages = readDisplayGearPages(display2Gear);
			const match2 = pages.length === 0 ? true : pages.includes(pageId);
			const isOr = String(display2Gear.condition ?? '0') === '1';
			// Matches FairyGUI GObject.checkGearDisplay(): without GearDisplay, base connected is true.
			const baseConnected = displayVisible ?? true;
			override.visible = isOr ? baseConnected || match2 : baseConnected && match2;
			hasOverride = true;
		}
	} else if (displayVisible !== null) {
		override.visible = displayVisible;
		hasOverride = true;
	}

	return hasOverride ? override : null;
}

/**
 * Evaluates all Gear overrides across a component's display list for preview rendering.
 */
export function evaluateComponentGearsForPreview(
	component: PreviewComponentLike | null | undefined,
	activePageIdsByController: ReadonlyMap<string, string>,
): Map<string, PreviewNodeVisualOverride> {
	const overrides = new Map<string, PreviewNodeVisualOverride>();
	if (!component || activePageIdsByController.size === 0) return overrides;
	const parentSize = component.size
		? component.size
		: component.width !== undefined || component.height !== undefined
			? { width: component.width, height: component.height }
			: null;
	const evalOptions = parentSize ? { parentSize } : undefined;
	for (const node of component.displayList ?? []) {
		const nodeId = String(node.id ?? '');
		if (!nodeId) continue;
		const override = evaluateDisplayNodeGears(node, activePageIdsByController, evalOptions);
		if (override) overrides.set(nodeId, override);
	}
	return overrides;
}
