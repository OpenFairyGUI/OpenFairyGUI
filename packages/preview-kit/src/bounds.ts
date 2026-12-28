export interface FguiRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface FguiPointLike {
	x: number;
	y: number;
}

export interface FguiDisplayObjectLike {
	parent?: unknown;
	displayedInStage?: boolean;
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	scrollRect?: { x: number; y: number; width: number; height: number } | null;
	mask?: FguiDisplayObjectLike | null;
	blendMode?: string | null;
	localToGlobal?: (pt: FguiPointLike, createNewPoint?: boolean) => FguiPointLike;
	globalToLocal?: (pt: FguiPointLike, createNewPoint?: boolean) => FguiPointLike;
}

export interface FguiScrollPaneLike {
	_maskContainer?: FguiDisplayObjectLike | null;
	maskContainer?: FguiDisplayObjectLike | null;
}

export interface FguiObjectLike {
	name?: string;
	parent?: FguiObjectLike | null;
	mask?: FguiDisplayObjectLike | null;
	reversedMask?: boolean;
	type?: number;
	_type?: number;
	visible?: boolean;
	internalVisible?: boolean;
	internalVisible2?: boolean;
	alpha?: number;
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	scaleX?: number;
	scaleY?: number;
	rotation?: number;
	pivotX?: number;
	pivotY?: number;
	pivotAsAnchor?: boolean;
	fontSize?: number;
	text?: unknown;
	textWidth?: number;
	textHeight?: number;
	numChildren?: number;
	displayObject?: FguiDisplayObjectLike | null;
	_container?: FguiDisplayObjectLike | null;
	_maskContainer?: FguiDisplayObjectLike | null;
	scrollPane?: FguiScrollPaneLike | null;
	constructor?: { name?: string };
	getChildAt?: (index: number) => FguiObjectLike | null | undefined;
	localToGlobal?: (x: number, y: number) => FguiPointLike;
	globalToLocal?: (x: number, y: number) => FguiPointLike;
}

export interface FguiVisibilityOptions {
	/** When true, allows `alpha <= 0` objects (such as transparent hit masks) to pass visibility checks. */
	ignoreZeroAlpha?: boolean;
}

export interface FguiVisualRectNodeHint {
	width?: number;
	height?: number;
	fontSize?: number;
	pivotX?: number;
	pivotY?: number;
	pivotAsAnchor?: boolean;
}

export interface FguiVisualRectOptions {
	/** Optional authoring node hint used as fallback dimensions / font size. */
	nodeHint?: FguiVisualRectNodeHint | null;
	/**
	 * When true, enforces minimum hit/selection size on text fields even if their width/height is small
	 * (useful in authoring editors where empty or 1-char labels still need draggable handles).
	 * When false (default), only applies the minimum fallback when width or height is <= 0.
	 */
	enforceTextMinimum?: boolean;
	minTextWidth?: number;
}

export interface FguiGlobalBoundsOptions extends FguiVisualRectOptions, FguiVisibilityOptions {
	/**
	 * Optional root object used to project detached children via their local transform
	 * when `allowDetachedFallback` is enabled (authoring previews where GearDisplay detaches nodes).
	 */
	detachedRoot?: FguiObjectLike | null;
	/** Allow computing bounds even when the object is detached from the stage. Defaults to false. */
	allowDetachedFallback?: boolean;
	/** Skip visibility checks (for authoring selection frames of explicitly selected hidden nodes). */
	ignoreVisibility?: boolean;
	/**
	 * Intersect computed global bounds with active ancestor non-reversed `mask` and `scrollRect`
	 * clip regions (plus the object's own active non-reversed `mask`), returning `null` if fully
	 * clipped out of view. Defaults to false.
	 */
	clipToAncestors?: boolean;
}

export interface FguiHitTestOptions<T extends FguiObjectLike = FguiObjectLike>
	extends FguiVisualRectOptions,
		FguiVisibilityOptions {
	/** Per-node authoring hint resolver used instead of forwarding a single root `nodeHint` to descendants. */
	getNodeHint?: (candidate: T) => FguiVisualRectNodeHint | null | undefined;
	/**
	 * When true (default), intersects returned hit bounds with all active ancestor non-reversed
	 * `mask` and `scrollRect` clip regions.
	 */
	clipBoundsToAncestors?: boolean;
}

export interface FguiHitTestResult<T extends FguiObjectLike = FguiObjectLike> {
	obj: T;
	targetId: string;
	bounds: FguiRect;
}

export interface FguiStageRootLayoutInput {
	stageWidth: number;
	stageHeight: number;
	designWidth: number;
	designHeight: number;
	fitMode: 'contain' | 'fullscreen';
	zoom: number;
	panX?: number;
	panY?: number;
	containPadding?: number;
	pivotX?: number;
	pivotY?: number;
	pivotAsAnchor?: boolean;
	downAppliedScale?: number;
}

export interface FguiStageRootLayoutResult {
	targetWidth: number;
	targetHeight: number;
	scale: number;
	effectiveScale: number;
	x: number;
	y: number;
	visualX: number;
	visualY: number;
}

function isTextLikeObject(obj: FguiObjectLike): boolean {
	const ctorName = obj.constructor?.name ?? '';
	if (ctorName === 'GTextField' || ctorName === 'GRichTextField' || ctorName === 'GTextInput') return true;
	return typeof obj.text === 'string' && typeof obj.fontSize === 'number';
}

function isDisplayObjectLike(value: unknown): value is FguiDisplayObjectLike {
	return Boolean(value) && typeof value === 'object';
}

function intersectRects(a: FguiRect, b: FguiRect): FguiRect | null {
	const left = Math.max(a.x, b.x);
	const top = Math.max(a.y, b.y);
	const right = Math.min(a.x + a.width, b.x + b.width);
	const bottom = Math.min(a.y + a.height, b.y + b.height);
	if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(right) || !Number.isFinite(bottom)) {
		return null;
	}
	if (right <= left || bottom <= top) return null;
	return { x: left, y: top, width: right - left, height: bottom - top };
}

function boundsFromCorners(corners: readonly (FguiPointLike | null | undefined)[]): FguiRect | null {
	let minX = Number.POSITIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const pt of corners) {
		if (!pt) continue;
		const px = Number(pt.x);
		const py = Number(pt.y);
		if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
		if (px < minX) minX = px;
		if (py < minY) minY = py;
		if (px > maxX) maxX = px;
		if (py > maxY) maxY = py;
	}
	if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
		return null;
	}
	return {
		x: minX,
		y: minY,
		width: Math.max(1, maxX - minX),
		height: Math.max(1, maxY - minY),
	};
}

function projectLocalRectGlobalBounds(obj: FguiObjectLike, local: FguiRect): FguiRect | null {
	if (typeof obj.localToGlobal !== 'function') return null;
	try {
		return boundsFromCorners([
			obj.localToGlobal(local.x, local.y),
			obj.localToGlobal(local.x + local.width, local.y),
			obj.localToGlobal(local.x + local.width, local.y + local.height),
			obj.localToGlobal(local.x, local.y + local.height),
		]);
	} catch {
		return null;
	}
}

function isMaskObjectOfParent(
	child: FguiObjectLike | null | undefined,
	parent: FguiObjectLike | null | undefined,
): boolean {
	const childDisplay = child?.displayObject;
	if (!childDisplay || !parent) return false;
	return (
		parent.mask === childDisplay ||
		parent.displayObject?.mask === childDisplay ||
		parent._container?.mask === childDisplay
	);
}

function getActiveMaskDisplay(obj: FguiObjectLike): FguiDisplayObjectLike | null {
	if (obj.reversedMask) return null;
	const maskDisplay = obj.displayObject?.mask ?? obj._container?.mask ?? obj.mask ?? null;
	if (!maskDisplay || maskDisplay.blendMode === 'destination-out') return null;
	return maskDisplay;
}

function findMaskChildObject(obj: FguiObjectLike, maskDisplay: FguiDisplayObjectLike): FguiObjectLike | null {
	const count = Number(obj.numChildren ?? 0);
	for (let index = 0; index < count; index += 1) {
		const child = obj.getChildAt?.(index);
		if (child?.displayObject === maskDisplay) return child;
	}
	return null;
}

function isEllipseMaskObject(obj: FguiObjectLike): boolean {
	if (obj.constructor?.name !== 'GGraph') return false;
	return obj.type === 2 || obj._type === 2;
}

function isPointInEllipseRect(lx: number, ly: number, rect: FguiRect): boolean {
	const rx = rect.width / 2;
	const ry = rect.height / 2;
	if (rx <= 0 || ry <= 0) return false;
	const dx = (lx - (rect.x + rx)) / rx;
	const dy = (ly - (rect.y + ry)) / ry;
	return dx * dx + dy * dy <= 1.0001;
}

function projectDisplayObjectGlobalBounds(display: FguiDisplayObjectLike): FguiRect | null {
	const w = Number(display.width ?? 0);
	const h = Number(display.height ?? 0);
	if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
	if (typeof display.localToGlobal !== 'function') return null;
	try {
		return boundsFromCorners([
			display.localToGlobal({ x: 0, y: 0 }, false),
			display.localToGlobal({ x: w, y: 0 }, false),
			display.localToGlobal({ x: w, y: h }, false),
			display.localToGlobal({ x: 0, y: h }, false),
		]);
	} catch {
		return null;
	}
}

interface ActiveMaskClip {
	bounds: FguiRect | null;
	containsStagePoint: (stageX: number, stageY: number) => boolean | null;
}

function resolveActiveMaskClip(obj: FguiObjectLike): ActiveMaskClip | null {
	const maskDisplay = getActiveMaskDisplay(obj);
	if (!maskDisplay) return null;
	const maskChild = findMaskChildObject(obj, maskDisplay);
	if (maskChild) {
		const maskLocal = getFguiVisualLocalRect(maskChild);
		const maskBounds = maskLocal ? projectLocalRectGlobalBounds(maskChild, maskLocal) : null;
		const ellipse = isEllipseMaskObject(maskChild);
		return {
			bounds: maskBounds,
			containsStagePoint(stageX: number, stageY: number) {
				if (maskLocal && typeof maskChild.globalToLocal === 'function') {
					try {
						const pt = maskChild.globalToLocal(stageX, stageY);
						if (pt && Number.isFinite(Number(pt.x)) && Number.isFinite(Number(pt.y))) {
							const lx = Number(pt.x);
							const ly = Number(pt.y);
							if (
								lx < maskLocal.x ||
								lx > maskLocal.x + maskLocal.width ||
								ly < maskLocal.y ||
								ly > maskLocal.y + maskLocal.height
							) {
								return false;
							}
							return ellipse ? isPointInEllipseRect(lx, ly, maskLocal) : true;
						}
					} catch {
						// Fall through to AABB check.
					}
				}
				if (maskBounds) {
					return (
						stageX >= maskBounds.x &&
						stageX <= maskBounds.x + maskBounds.width &&
						stageY >= maskBounds.y &&
						stageY <= maskBounds.y + maskBounds.height
					);
				}
				return null;
			},
		};
	}

	const rawBounds = projectDisplayObjectGlobalBounds(maskDisplay);
	const fallbackLocal = rawBounds ? null : getFguiVisualLocalRect(obj);
	const fallbackBounds = rawBounds ?? (fallbackLocal ? projectLocalRectGlobalBounds(obj, fallbackLocal) : null);
	return {
		bounds: fallbackBounds,
		containsStagePoint(stageX: number, stageY: number) {
			const w = Number(maskDisplay.width ?? 0);
			const h = Number(maskDisplay.height ?? 0);
			if (
				typeof maskDisplay.globalToLocal === 'function' &&
				Number.isFinite(w) &&
				Number.isFinite(h) &&
				w > 0 &&
				h > 0
			) {
				try {
					const pt = maskDisplay.globalToLocal({ x: stageX, y: stageY }, false);
					if (pt && Number.isFinite(Number(pt.x)) && Number.isFinite(Number(pt.y))) {
						return pt.x >= 0 && pt.x <= w && pt.y >= 0 && pt.y <= h;
					}
				} catch {
					// Fall through to AABB check.
				}
			}
			if (fallbackBounds) {
				return (
					stageX >= fallbackBounds.x &&
					stageX <= fallbackBounds.x + fallbackBounds.width &&
					stageY >= fallbackBounds.y &&
					stageY <= fallbackBounds.y + fallbackBounds.height
				);
			}
			return null;
		},
	};
}

function applyAncestorClipBounds(obj: FguiObjectLike, initialBounds: FguiRect): FguiRect | null {
	let clipped: FguiRect | null = initialBounds;
	const ownMaskBounds = resolveActiveMaskClip(obj)?.bounds ?? null;
	if (ownMaskBounds) {
		clipped = intersectRects(clipped, ownMaskBounds);
		if (!clipped) return null;
	}
	const visited = new Set<FguiObjectLike>([obj]);
	let current: FguiObjectLike = obj;
	let ancestor = obj.parent ?? null;
	while (ancestor && !visited.has(ancestor)) {
		visited.add(ancestor);
		if (!isMaskObjectOfParent(current, ancestor)) {
			const maskBounds = resolveActiveMaskClip(ancestor)?.bounds ?? null;
			if (maskBounds) {
				clipped = intersectRects(clipped, maskBounds);
				if (!clipped) return null;
			}
			const ancestorLocal = getFguiVisualLocalRect(ancestor);
			const scrollLocal = ancestorLocal ? getScrollClipLocalRect(ancestor, ancestorLocal) : null;
			const scrollBounds = scrollLocal ? projectLocalRectGlobalBounds(ancestor, scrollLocal) : null;
			if (scrollBounds) {
				clipped = intersectRects(clipped, scrollBounds);
				if (!clipped) return null;
			}
		}
		current = ancestor;
		ancestor = ancestor.parent ?? null;
	}
	return clipped;
}

function getScrollClipLocalRect(obj: FguiObjectLike, local: FguiRect): FguiRect | null {
	const containerParent = isDisplayObjectLike(obj._container?.parent) ? obj._container.parent : null;
	const candidates: Array<{ node: FguiDisplayObjectLike | null | undefined; useOffset: boolean }> = [
		{ node: obj.scrollPane?._maskContainer, useOffset: true },
		{ node: obj.scrollPane?.maskContainer, useOffset: true },
		{ node: obj._maskContainer, useOffset: true },
		{
			node: containerParent && containerParent !== obj.displayObject ? containerParent : null,
			useOffset: true,
		},
		{ node: obj.displayObject, useOffset: false },
		{ node: obj._container, useOffset: true },
	];
	for (const { node, useOffset } of candidates) {
		const sr = node?.scrollRect;
		if (!sr) continue;
		const sx = Number(sr.x);
		const sy = Number(sr.y);
		const sw = Number(sr.width);
		const sh = Number(sr.height);
		if (
			Number.isFinite(sx) &&
			Number.isFinite(sy) &&
			Number.isFinite(sw) &&
			Number.isFinite(sh) &&
			sw > 0 &&
			sh > 0
		) {
			const ox = useOffset && Number.isFinite(Number(node?.x)) ? Number(node?.x) : 0;
			const oy = useOffset && Number.isFinite(Number(node?.y)) ? Number(node?.y) : 0;
			return {
				x: local.x + ox + sx,
				y: local.y + oy + sy,
				width: sw,
				height: sh,
			};
		}
		return local;
	}
	return null;
}

/**
 * Checks whether a FairyGUI runtime object is visible and mounted on stage.
 * Guards against GearDisplay-hidden objects (`internalVisible === false` / detached `displayObject.parent`),
 * hidden-group children (`internalVisible2 === false`), and displayless containers (`GGroup`).
 */
export function isFguiObjectVisibleOnCanvas(
	obj: FguiObjectLike | null | undefined,
	options: FguiVisibilityOptions = {},
): obj is FguiObjectLike {
	if (!obj) return false;
	if (obj.visible === false) return false;
	if (obj.internalVisible === false || obj.internalVisible2 === false) return false;
	if (!options.ignoreZeroAlpha && Number(obj.alpha ?? 1) <= 0) return false;
	if ('displayObject' in obj) {
		const displayObj = obj.displayObject;
		if (displayObj === null) return false;
		if (displayObj !== undefined) {
			if ('parent' in displayObj && !displayObj.parent) return false;
			if (displayObj.displayedInStage === false) return false;
		}
	}
	return true;
}

/**
 * Returns the visual rectangle in the object's `localToGlobal` / `globalToLocal` coordinate space.
 * In `fairygui-laya`, `GObject.localToGlobal(ax, ay)` adds `(pivotX * width, pivotY * height)` when
 * `pivotAsAnchor` is true, so the visual top-left sits at `(-pivotX * width, -pivotY * height)`.
 */
export function getFguiVisualLocalRect(
	obj: FguiObjectLike | null | undefined,
	options: FguiVisualRectOptions = {},
): FguiRect | null {
	if (!obj) return null;
	const hint = options.nodeHint;
	const rawW = Number(obj.width ?? 0);
	const rawH = Number(obj.height ?? 0);
	const safeRawW = Number.isFinite(rawW) && rawW > 0 ? rawW : 0;
	const safeRawH = Number.isFinite(rawH) && rawH > 0 ? rawH : 0;
	const isText = isTextLikeObject(obj);
	const fontSizeRaw = Number(obj.fontSize ?? hint?.fontSize ?? 12);
	const fontSize = Number.isFinite(fontSizeRaw) && fontSizeRaw > 0 ? fontSizeRaw : 12;
	const minTextW = options.minTextWidth ?? 20;
	const minTextH = Math.max(18, fontSize + 6);

	let width: number;
	let height: number;
	if (isText) {
		if (options.enforceTextMinimum) {
			width = Math.max(safeRawW, Number(hint?.width ?? 0) || 0, minTextW);
			height = Math.max(safeRawH, Number(hint?.height ?? 0) || 0, minTextH);
		} else {
			width =
				safeRawW > 0
					? safeRawW
					: Math.max(Number(obj.textWidth ?? 0) || 0, Number(hint?.width ?? 0) || 0, minTextW);
			height =
				safeRawH > 0
					? safeRawH
					: Math.max(Number(obj.textHeight ?? 0) || 0, Number(hint?.height ?? 0) || 0, minTextH);
		}
	} else {
		width = safeRawW;
		height = safeRawH;
	}

	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
	const pivotXRaw = Number(obj.pivotX ?? hint?.pivotX ?? 0);
	const pivotYRaw = Number(obj.pivotY ?? hint?.pivotY ?? 0);
	const pivotX = Number.isFinite(pivotXRaw) ? pivotXRaw : 0;
	const pivotY = Number.isFinite(pivotYRaw) ? pivotYRaw : 0;
	const pivotAsAnchor = Boolean(obj.pivotAsAnchor ?? hint?.pivotAsAnchor);
	const anchorW = safeRawW > 0 ? safeRawW : width;
	const anchorH = safeRawH > 0 ? safeRawH : height;
	const x = pivotAsAnchor ? -pivotX * anchorW || 0 : 0;
	const y = pivotAsAnchor ? -pivotY * anchorH || 0 : 0;
	return { x, y, width, height };
}

function projectDetachedObjectCorners(
	obj: FguiObjectLike,
	local: FguiRect,
	root: FguiObjectLike,
	hint?: FguiVisualRectNodeHint | null,
): FguiPointLike[] | null {
	if (typeof root.localToGlobal !== 'function') return null;
	const width = Math.max(0, Number(obj.width ?? 0) || 0);
	const height = Math.max(0, Number(obj.height ?? 0) || 0);
	const pivotX = Number.isFinite(Number(obj.pivotX)) ? Number(obj.pivotX) : (hint?.pivotX ?? 0);
	const pivotY = Number.isFinite(Number(obj.pivotY)) ? Number(obj.pivotY) : (hint?.pivotY ?? 0);
	const pivotAsAnchor = Boolean(obj.pivotAsAnchor ?? hint?.pivotAsAnchor);
	const objX = Number(obj.x ?? 0) || 0;
	const objY = Number(obj.y ?? 0) || 0;
	const originX = pivotAsAnchor ? objX : objX + pivotX * width;
	const originY = pivotAsAnchor ? objY : objY + pivotY * height;
	const scaleX = Number.isFinite(Number(obj.scaleX)) ? Number(obj.scaleX) : 1;
	const scaleY = Number.isFinite(Number(obj.scaleY)) ? Number(obj.scaleY) : 1;
	const rotation = Number.isFinite(Number(obj.rotation)) ? Number(obj.rotation) : 0;
	const radians = (rotation * Math.PI) / 180;
	const cos = Math.cos(radians);
	const sin = Math.sin(radians);
	const ox0 = -pivotX * (width > 0 ? width : local.width);
	const oy0 = -pivotY * (height > 0 ? height : local.height);
	const ox1 = ox0 + local.width;
	const oy1 = oy0 + local.height;
	const rootW = Math.max(0, Number(root.width ?? 0) || 0);
	const rootH = Math.max(0, Number(root.height ?? 0) || 0);
	const rootPivotX = Number.isFinite(Number(root.pivotX)) ? Number(root.pivotX) : 0;
	const rootPivotY = Number.isFinite(Number(root.pivotY)) ? Number(root.pivotY) : 0;
	const rootAnchorOffsetX = root.pivotAsAnchor ? rootPivotX * rootW : 0;
	const rootAnchorOffsetY = root.pivotAsAnchor ? rootPivotY * rootH : 0;
	const localCorners: Array<[number, number]> = [
		[ox0, oy0],
		[ox1, oy0],
		[ox1, oy1],
		[ox0, oy1],
	];
	return localCorners.map(([ox, oy]) => {
		const sx = ox * scaleX;
		const sy = oy * scaleY;
		return root.localToGlobal!(
			originX + sx * cos - sy * sin - rootAnchorOffsetX,
			originY + sx * sin + sy * cos - rootAnchorOffsetY,
		);
	});
}

/**
 * Computes the 4-corner global stage AABB of a FairyGUI runtime object.
 * Correctly accounts for `pivotAsAnchor`, nested scaling, rotation, skew, and optional detached-node fallback.
 */
export function readFguiObjectGlobalBounds(
	obj: FguiObjectLike | null | undefined,
	options: FguiGlobalBoundsOptions = {},
): FguiRect | null {
	if (!obj) return null;
	const detachedFromStage = Boolean(
		options.detachedRoot && obj !== options.detachedRoot && !obj.displayObject?.parent,
	);
	if (!options.ignoreVisibility) {
		if (detachedFromStage && options.allowDetachedFallback) {
			if (obj.visible === false || (!options.ignoreZeroAlpha && Number(obj.alpha ?? 1) <= 0)) return null;
		} else if (!isFguiObjectVisibleOnCanvas(obj, options)) {
			return null;
		}
	}
	const local = getFguiVisualLocalRect(obj, options);
	if (!local) return null;
	try {
		let corners: FguiPointLike[] | null = null;
		if (detachedFromStage && options.allowDetachedFallback && options.detachedRoot) {
			corners = projectDetachedObjectCorners(obj, local, options.detachedRoot, options.nodeHint);
		} else if (typeof obj.localToGlobal === 'function') {
			corners = [
				obj.localToGlobal(local.x, local.y),
				obj.localToGlobal(local.x + local.width, local.y),
				obj.localToGlobal(local.x + local.width, local.y + local.height),
				obj.localToGlobal(local.x, local.y + local.height),
			];
		}
		if (!corners) return null;
		const rawBounds = boundsFromCorners(corners);
		if (!rawBounds) return null;
		if (options.clipToAncestors) {
			return applyAncestorClipBounds(obj, rawBounds);
		}
		return rawBounds;
	} catch {
		return null;
	}
}

function isStagePointInLocalRect(obj: FguiObjectLike, local: FguiRect, stageX: number, stageY: number): boolean | null {
	if (typeof obj.globalToLocal !== 'function') return null;
	try {
		const pt = obj.globalToLocal(stageX, stageY);
		if (!pt) return null;
		const lx = Number(pt.x);
		const ly = Number(pt.y);
		if (!Number.isFinite(lx) || !Number.isFinite(ly)) return null;
		return lx >= local.x && lx <= local.x + local.width && ly >= local.y && ly <= local.y + local.height;
	} catch {
		return null;
	}
}

function hitTestFguiObjectTreeInternal<T extends FguiObjectLike>(
	obj: T | null | undefined,
	stageX: number,
	stageY: number,
	getObjectId: (candidate: T) => string | undefined,
	options: FguiHitTestOptions<T>,
	ancestorClipBounds: FguiRect | null,
): FguiHitTestResult<T> | null {
	if (!isFguiObjectVisibleOnCanvas(obj, options)) return null;
	const nodeOptions: FguiGlobalBoundsOptions = {
		enforceTextMinimum: options.enforceTextMinimum,
		minTextWidth: options.minTextWidth,
		ignoreZeroAlpha: options.ignoreZeroAlpha,
		nodeHint: options.getNodeHint ? options.getNodeHint(obj) : options.nodeHint,
	};
	const childOptions: FguiHitTestOptions<T> = {
		enforceTextMinimum: options.enforceTextMinimum,
		minTextWidth: options.minTextWidth,
		ignoreZeroAlpha: options.ignoreZeroAlpha,
		getNodeHint: options.getNodeHint,
		clipBoundsToAncestors: options.clipBoundsToAncestors,
	};
	const local = getFguiVisualLocalRect(obj, nodeOptions);
	const clipRect = local ? getScrollClipLocalRect(obj, local) : null;
	let scrollClipBounds: FguiRect | null = null;
	if (clipRect) {
		const insideClip = isStagePointInLocalRect(obj, clipRect, stageX, stageY);
		if (insideClip === false) return null;
		scrollClipBounds = projectLocalRectGlobalBounds(obj, clipRect);
		if (insideClip === null) {
			const fallbackBounds = scrollClipBounds ?? readFguiObjectGlobalBounds(obj, nodeOptions);
			if (
				fallbackBounds &&
				(stageX < fallbackBounds.x ||
					stageX > fallbackBounds.x + fallbackBounds.width ||
					stageY < fallbackBounds.y ||
					stageY > fallbackBounds.y + fallbackBounds.height)
			) {
				return null;
			}
		}
	}
	const maskClip = resolveActiveMaskClip(obj);
	if (maskClip) {
		const insideMask = maskClip.containsStagePoint(stageX, stageY);
		if (insideMask === false) return null;
	}

	let selfClipBounds = ancestorClipBounds;
	if (maskClip?.bounds) {
		selfClipBounds = selfClipBounds ? intersectRects(selfClipBounds, maskClip.bounds) : maskClip.bounds;
		if (!selfClipBounds) return null;
	}
	let childClipBounds = selfClipBounds;
	if (scrollClipBounds) {
		childClipBounds = childClipBounds ? intersectRects(childClipBounds, scrollClipBounds) : scrollClipBounds;
		if (!childClipBounds) return null;
	}

	const childCount = Number(obj.numChildren ?? 0);
	for (let index = childCount - 1; index >= 0; index -= 1) {
		const child = obj.getChildAt?.(index) as T | null | undefined;
		if (isMaskObjectOfParent(child, obj)) continue;
		const hit = hitTestFguiObjectTreeInternal(child, stageX, stageY, getObjectId, childOptions, childClipBounds);
		if (hit) return hit;
	}
	const targetId = getObjectId(obj);
	if (!targetId) return null;
	const localHit = local ? isStagePointInLocalRect(obj, local, stageX, stageY) : null;
	if (localHit === false) return null;
	let bounds = readFguiObjectGlobalBounds(obj, nodeOptions);
	if (!bounds) return null;
	if (options.clipBoundsToAncestors !== false && selfClipBounds) {
		bounds = intersectRects(bounds, selfClipBounds);
		if (!bounds) return null;
	}
	if (localHit === null) {
		if (
			stageX < bounds.x ||
			stageX > bounds.x + bounds.width ||
			stageY < bounds.y ||
			stageY > bounds.y + bounds.height
		) {
			return null;
		}
	}
	return { obj, targetId, bounds };
}

/**
 * Recursively hit-tests a FairyGUI runtime display tree in top-to-bottom paint order.
 * Respects `isFguiObjectVisibleOnCanvas`, `scrollRect` clipping (including `ScrollPane._maskContainer`),
 * non-reversed `mask` clipping, mask-node exclusion, `pivotAsAnchor`, and `globalToLocal` transforms.
 */
export function hitTestFguiObjectTree<T extends FguiObjectLike>(
	obj: T | null | undefined,
	stageX: number,
	stageY: number,
	getObjectId: (candidate: T) => string | undefined,
	options: FguiHitTestOptions<T> = {},
): FguiHitTestResult<T> | null {
	return hitTestFguiObjectTreeInternal(obj, stageX, stageY, getObjectId, options, null);
}

/**
 * Computes the centered scale and `GObject.setXY` coordinates for a preview root component
 * while compensating for FairyGUI's non-zero `pivot` / `pivotAsAnchor` scale offset.
 *
 * `x`/`y` are computed against the resting `scale` so transient `downAppliedScale` (e.g. a pressed
 * `GButton` scale effect applied via `effectiveScale`) scales in place around the component's pivot
 * without shifting its pivot position on stage.
 */
export function computeStageRootLayout(input: FguiStageRootLayoutInput): FguiStageRootLayoutResult {
	const stageWidth = Math.max(1, Number(input.stageWidth) || 1);
	const stageHeight = Math.max(1, Number(input.stageHeight) || 1);
	const targetWidth =
		input.fitMode === 'fullscreen'
			? Math.max(1, Math.round(stageWidth))
			: Math.max(1, Number(input.designWidth) || 1);
	const targetHeight =
		input.fitMode === 'fullscreen'
			? Math.max(1, Math.round(stageHeight))
			: Math.max(1, Number(input.designHeight) || 1);
	const zoom = Number.isFinite(input.zoom) ? input.zoom : 1;
	const padding = Number.isFinite(input.containPadding) ? (input.containPadding ?? 48) : 48;
	const scale =
		input.fitMode === 'fullscreen'
			? Math.max(0.05, zoom)
			: Math.max(
					0.05,
					Math.min((stageWidth - padding) / targetWidth, (stageHeight - padding) / targetHeight, 1) * zoom,
				);
	const downScale =
		Number.isFinite(input.downAppliedScale) && (input.downAppliedScale ?? 0) > 0
			? (input.downAppliedScale as number)
			: 1;
	const effectiveScale = scale * downScale;
	const pivotX = Number.isFinite(input.pivotX) ? (input.pivotX ?? 0) : 0;
	const pivotY = Number.isFinite(input.pivotY) ? (input.pivotY ?? 0) : 0;
	const panX = Number.isFinite(input.panX) ? (input.panX ?? 0) : 0;
	const panY = Number.isFinite(input.panY) ? (input.panY ?? 0) : 0;
	const anchorOffsetX = input.pivotAsAnchor ? pivotX * targetWidth : 0;
	const anchorOffsetY = input.pivotAsAnchor ? pivotY * targetHeight : 0;
	const visualX = Math.round((stageWidth - targetWidth * scale) / 2 + panX);
	const visualY = Math.round((stageHeight - targetHeight * scale) / 2 + panY);
	return {
		targetWidth,
		targetHeight,
		scale,
		effectiveScale,
		visualX,
		visualY,
		x: Math.round(visualX + anchorOffsetX - pivotX * targetWidth * (1 - scale)),
		y: Math.round(visualY + anchorOffsetY - pivotY * targetHeight * (1 - scale)),
	};
}
