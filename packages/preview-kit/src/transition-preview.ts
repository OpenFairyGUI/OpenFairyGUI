import type { PreviewNodeVisualOverride } from './gear-preview.js';
import { parseTimelinePathData, type TimelinePathPoint } from './timeline-path.js';

export const TIMELINE_ACTION_TYPE_LABELS: readonly string[] = [
	'XY',
	'Size',
	'Scale',
	'Pivot',
	'Alpha',
	'Rotation',
	'Color',
	'Animation',
	'Visible',
	'Sound',
	'Transition',
	'Shake',
	'ColorFilter',
	'Skew',
	'Text',
	'Icon',
];

export interface TimelineActionLabelOptions {
	actionLabels?: readonly string[];
	formatUnknownAction?: (actionType: number) => string;
}

export interface TimelineTrackGroupOptions extends TimelineActionLabelOptions {
	rootLabel?: string;
}

export function getTimelineActionLabel(actionType: number, options?: TimelineActionLabelOptions): string {
	const labels = options?.actionLabels ?? TIMELINE_ACTION_TYPE_LABELS;
	return labels[actionType] || (options?.formatUnknownAction?.(actionType) ?? `Action #${actionType}`);
}

export interface TimelineTrackItem {
	transitionName: string;
	itemIndex: number;
	targetNodeId: string;
	actionType: number;
	time: number;
	duration: number;
	tween: boolean;
	label?: string;
}

export interface TimelineTrack {
	key: string;
	targetNodeId: string;
	targetName: string;
	actionType: number;
	actionLabel: string;
	items: TimelineTrackItem[];
}

export function groupTimelineTracks(
	items: readonly TimelineTrackItem[],
	nodeNames: ReadonlyMap<string, string> = new Map(),
	options?: TimelineTrackGroupOptions,
): TimelineTrack[] {
	const rootLabel = options?.rootLabel ?? '(Root)';
	const tracks: TimelineTrack[] = [];
	const byKey = new Map<string, TimelineTrack>();
	for (const item of items) {
		const key = `${item.targetNodeId}\0${item.actionType}`;
		let track = byKey.get(key);
		if (!track) {
			const targetName = item.targetNodeId ? nodeNames.get(item.targetNodeId) || item.targetNodeId : rootLabel;
			track = {
				key,
				targetNodeId: item.targetNodeId,
				targetName,
				actionType: item.actionType,
				actionLabel: getTimelineActionLabel(item.actionType, options),
				items: [],
			};
			byKey.set(key, track);
			tracks.push(track);
		}
		track.items.push(item);
	}
	for (const track of tracks) {
		track.items.sort((a, b) => a.time - b.time || a.itemIndex - b.itemIndex);
	}
	return tracks;
}

export interface TransitionPreviewItemLike {
	targetNodeId?: string;
	actionType?: number;
	time?: number;
	duration?: number;
	tween?: boolean;
	startValue?: readonly unknown[];
	endValue?: readonly unknown[];
	easeType?: number;
	repeat?: number;
	yoyo?: boolean;
	path?: string;
	customEasePath?: string;
}

export interface TransitionPreviewModelLike {
	fps?: number;
	items?: readonly TransitionPreviewItemLike[];
}

/**
 * Base display-node values used when a transition omits start channels (`'-'`) or evaluates relative effects.
 * Accepts both flat FairyGUI runtime shapes (`x`, `width`, `scaleX`, `skewX`, `pivotX`) and UAM nested shapes
 * (`position`, `size`, `scale`, `skew`, `pivot`).
 */
export interface TransitionBaseNodeLike {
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
	position?: { x?: number; y?: number };
	size?: { width?: number; height?: number };
	scale?: { x?: number; y?: number };
	skew?: { x?: number; y?: number };
	pivot?: { x?: number; y?: number };
	alpha?: number;
	rotation?: number;
	color?: string;
}

export interface TransitionPreviewOptions {
	/** Parent component dimensions used when resolving percentage-based XY transition values. */
	componentSize?: { width?: number; height?: number } | null;
	/** Map key used for component-root transition items (`targetNodeId === ''`). Defaults to `''`. */
	rootTargetKey?: string;
}

function evaluateBounceOut(rawT: number): number {
	let t = rawT;
	const n1 = 7.5625;
	const d1 = 2.75;
	if (t < 1 / d1) return n1 * t * t;
	if (t < 2 / d1) {
		t -= 1.5 / d1;
		return n1 * t * t + 0.75;
	}
	if (t < 2.5 / d1) {
		t -= 2.25 / d1;
		return n1 * t * t + 0.9375;
	}
	t -= 2.625 / d1;
	return n1 * t * t + 0.984375;
}

interface BuiltPathSegment {
	type: 0 | 1 | 2 | 3;
	points: Array<[number, number]>;
	length: number;
}

function evaluateCatmullRom(a: number, b: number, c: number, d: number, u: number): number {
	const u2 = u * u;
	const u3 = u2 * u;
	return 0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (-a + 3 * b - 3 * c + d) * u3);
}

/**
 * Evaluates a point along the curve span from `points[segment]` to `points[segment + 1]`
 * following FairyGUI's `CurveType` enum (`0 = CRSpline`, `1 = Bezier`, `2 = CubicBezier`, `3 = Straight`).
 */
function evaluatePathSegmentPoint(
	points: readonly TimelinePathPoint[],
	segment: number,
	localT: number,
): [number, number] {
	const p0 = points[segment];
	const p1 = points[segment + 1];
	const u = Math.max(0, Math.min(1, localT));
	const inv = 1 - u;
	if (p0.curveType === 1) {
		return [
			inv * inv * p0.x + 2 * inv * u * p0.control1X + u * u * p1.x,
			inv * inv * p0.y + 2 * inv * u * p0.control1Y + u * u * p1.y,
		];
	}
	if (p0.curveType === 2) {
		return [
			inv * inv * inv * p0.x +
				3 * inv * inv * u * p0.control1X +
				3 * inv * u * u * p0.control2X +
				u * u * u * p1.x,
			inv * inv * inv * p0.y +
				3 * inv * inv * u * p0.control1Y +
				3 * inv * u * u * p0.control2Y +
				u * u * u * p1.y,
		];
	}
	if (p0.curveType === 0) {
		const prev = points[Math.max(0, segment - 1)];
		const next = points[Math.min(points.length - 1, segment + 2)];
		return [evaluateCatmullRom(prev.x, p0.x, p1.x, next.x, u), evaluateCatmullRom(prev.y, p0.y, p1.y, next.y, u)];
	}
	return [p0.x + (p1.x - p0.x) * u, p0.y + (p1.y - p0.y) * u];
}

function buildGPathSegments(points: readonly TimelinePathPoint[]): {
	segments: BuiltPathSegment[];
	fullLength: number;
} {
	const segments: BuiltPathSegment[] = [];
	let fullLength = 0;
	const splinePoints: Array<[number, number]> = [];
	const flushSpline = () => {
		if (splinePoints.length < 2) {
			splinePoints.length = 0;
			return;
		}
		const padded: Array<[number, number]> = [
			splinePoints[0],
			...splinePoints,
			splinePoints[splinePoints.length - 1],
			splinePoints[splinePoints.length - 1],
		];
		let length = 0;
		for (let i = 1; i < padded.length; i += 1) {
			length += Math.hypot(padded[i][0] - padded[i - 1][0], padded[i][1] - padded[i - 1][1]);
		}
		segments.push({ type: 0, points: padded, length });
		fullLength += length;
		splinePoints.length = 0;
	};

	let prev = points[0];
	if (prev.curveType === 0) splinePoints.push([prev.x, prev.y]);
	for (let i = 1; i < points.length; i += 1) {
		const current = points[i];
		if (prev.curveType !== 0) {
			const length = Math.hypot(current.x - prev.x, current.y - prev.y);
			if (prev.curveType === 3) {
				segments.push({
					type: 3,
					points: [
						[prev.x, prev.y],
						[current.x, current.y],
					],
					length,
				});
			} else if (prev.curveType === 1) {
				segments.push({
					type: 1,
					points: [
						[prev.x, prev.y],
						[current.x, current.y],
						[prev.control1X, prev.control1Y],
					],
					length,
				});
			} else {
				segments.push({
					type: 2,
					points: [
						[prev.x, prev.y],
						[current.x, current.y],
						[prev.control1X, prev.control1Y],
						[prev.control2X, prev.control2Y],
					],
					length,
				});
			}
			fullLength += length;
		}
		if (current.curveType !== 0) {
			if (splinePoints.length > 0) {
				splinePoints.push([current.x, current.y]);
				flushSpline();
			}
		} else {
			splinePoints.push([current.x, current.y]);
		}
		prev = current;
	}
	if (splinePoints.length > 1) flushSpline();
	return { segments, fullLength };
}

function sampleBuiltSegment(seg: BuiltPathSegment, rawT: number): [number, number] {
	const t = Math.max(0, Math.min(1, rawT));
	if (seg.type === 3) {
		const [p0, p1] = seg.points;
		return [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t];
	}
	if (seg.type === 1) {
		const [p0, p1, c1] = seg.points;
		const inv = 1 - t;
		return [
			inv * inv * p0[0] + 2 * inv * t * c1[0] + t * t * p1[0],
			inv * inv * p0[1] + 2 * inv * t * c1[1] + t * t * p1[1],
		];
	}
	if (seg.type === 2) {
		const [p0, p1, c1, c2] = seg.points;
		const inv = 1 - t;
		return [
			inv * inv * inv * p0[0] + 3 * inv * inv * t * c1[0] + 3 * inv * t * t * c2[0] + t * t * t * p1[0],
			inv * inv * inv * p0[1] + 3 * inv * inv * t * c1[1] + 3 * inv * t * t * c2[1] + t * t * t * p1[1],
		];
	}
	const spanCount = seg.points.length - 4;
	const scaled = t * spanCount;
	const adjustedIndex = t === 1 ? spanCount : Math.min(spanCount, Math.floor(scaled));
	const adjustedT = t === 1 ? 1 : scaled - Math.floor(scaled);
	const p0 = seg.points[adjustedIndex];
	const p1 = seg.points[adjustedIndex + 1];
	const p2 = seg.points[adjustedIndex + 2];
	const p3 = seg.points[adjustedIndex + 3];
	return [
		evaluateCatmullRom(p0[0], p1[0], p2[0], p3[0], adjustedT),
		evaluateCatmullRom(p0[1], p1[1], p2[1], p3[1], adjustedT),
	];
}

export function evaluateTransitionPathPoint(pathString: string, progress: number): [number, number] | null {
	const points = parseTimelinePathData(pathString);
	if (!points || points.length < 2) return null;
	const t = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
	const { segments, fullLength } = buildGPathSegments(points);
	if (segments.length === 0) return [points[0].x, points[0].y];
	if (t === 1) return sampleBuiltSegment(segments[segments.length - 1], 1);
	if (fullLength <= 0) return [points[0].x, points[0].y];

	let remaining = t * fullLength;
	for (const seg of segments) {
		remaining -= seg.length;
		if (remaining < 0) {
			const localT = seg.length > 0 ? 1 + remaining / seg.length : 1;
			return sampleBuiltSegment(seg, localT);
		}
	}
	return sampleBuiltSegment(segments[segments.length - 1], 1);
}

export function evaluateCustomEaseProgress(customEasePath: string, targetX: number): number | null {
	const points = parseTimelinePathData(customEasePath);
	if (!points || points.length < 2) return null;
	const clampedX = Number.isFinite(targetX) ? Math.max(0, Math.min(1, targetX)) : 0;
	let segment = points.length - 2;
	for (let index = 0; index < points.length - 1; index += 1) {
		if (clampedX <= points[index + 1].x || index === points.length - 2) {
			segment = index;
			break;
		}
	}
	const p0 = points[segment];
	const p1 = points[segment + 1];
	if (p0.curveType === 3) {
		const dx = p1.x - p0.x;
		const ratio = dx > 0 ? Math.max(0, Math.min(1, (clampedX - p0.x) / dx)) : 1;
		return Math.round((p0.y + (p1.y - p0.y) * ratio) * 10000) / 10000;
	}
	let low = 0;
	let high = 1;
	let resultY = p0.y;
	for (let iter = 0; iter < 20; iter += 1) {
		const mid = (low + high) / 2;
		const [x, y] = evaluatePathSegmentPoint(points, segment, mid);
		resultY = y;
		if (Math.abs(x - clampedX) < 0.00005) break;
		if (x < clampedX) low = mid;
		else high = mid;
	}
	return Math.round(resultY * 10000) / 10000;
}

export function evaluateEaseProgress(easeType: number, rawT: number, customEasePath?: string): number {
	if (!Number.isFinite(rawT)) return 0;
	const t = Math.max(0, Math.min(1, rawT));
	if (t === 0 || t === 1 || easeType === 0) return t;
	if (easeType === 31 && customEasePath) {
		const evaluated = evaluateCustomEaseProgress(customEasePath, t);
		if (evaluated !== null) return evaluated;
	}
	switch (easeType) {
		case 1:
			return 1 - Math.cos((t * Math.PI) / 2);
		case 2:
			return Math.sin((t * Math.PI) / 2);
		case 3:
			return -(Math.cos(Math.PI * t) - 1) / 2;
		case 4:
			return t * t;
		case 5:
			return 1 - (1 - t) * (1 - t);
		case 6:
			return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
		case 7:
			return t * t * t;
		case 8:
			return 1 - Math.pow(1 - t, 3);
		case 9:
			return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
		case 10:
			return t * t * t * t;
		case 11:
			return 1 - Math.pow(1 - t, 4);
		case 12:
			return t < 0.5 ? 8 * Math.pow(t, 4) : 1 - Math.pow(-2 * t + 2, 4) / 2;
		case 13:
			return Math.pow(t, 5);
		case 14:
			return 1 - Math.pow(1 - t, 5);
		case 15:
			return t < 0.5 ? 16 * Math.pow(t, 5) : 1 - Math.pow(-2 * t + 2, 5) / 2;
		case 16:
			return Math.pow(2, 10 * t - 10);
		case 17:
			return 1 - Math.pow(2, -10 * t);
		case 18:
			return t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2;
		case 19:
			return 1 - Math.sqrt(1 - t * t);
		case 20:
			return Math.sqrt(1 - Math.pow(t - 1, 2));
		case 21:
			return t < 0.5
				? (1 - Math.sqrt(1 - Math.pow(2 * t, 2))) / 2
				: (Math.sqrt(1 - Math.pow(-2 * t + 2, 2)) + 1) / 2;
		case 22: {
			const c4 = (2 * Math.PI) / 3;
			return -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * c4);
		}
		case 23: {
			const c4 = (2 * Math.PI) / 3;
			return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
		}
		case 24: {
			const c5 = (2 * Math.PI) / 4.5;
			return t < 0.5
				? -(Math.pow(2, 20 * t - 10) * Math.sin((20 * t - 11.125) * c5)) / 2
				: (Math.pow(2, -20 * t + 10) * Math.sin((20 * t - 11.125) * c5)) / 2 + 1;
		}
		case 25: {
			const c1 = 1.70158;
			return (c1 + 1) * t * t * t - c1 * t * t;
		}
		case 26: {
			const c1 = 1.70158;
			return 1 + (c1 + 1) * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
		}
		case 27: {
			const c2 = 1.70158 * 1.525;
			return t < 0.5
				? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2
				: (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2;
		}
		case 28:
			return 1 - evaluateBounceOut(1 - t);
		case 29:
			return evaluateBounceOut(t);
		case 30:
			return t < 0.5 ? (1 - evaluateBounceOut(1 - 2 * t)) / 2 : (1 + evaluateBounceOut(2 * t - 1)) / 2;
		default:
			return 1 - (1 - t) * (1 - t);
	}
}

function hasAssignedToken(token: unknown): boolean {
	const raw = String(token ?? '').trim();
	return raw !== '' && raw !== '-';
}

function parseNumericToken(token: unknown, fallback: number): number {
	const raw = String(token ?? '').trim();
	if (!raw || raw === '-') return fallback;
	const numeric = Number(raw);
	return Number.isFinite(numeric) ? numeric : fallback;
}

function parseHexColor(hex: string): [number, number, number, number | null] | null {
	const trimmed = hex.trim();
	const rgba = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(trimmed);
	if (rgba) {
		return [parseInt(rgba[1], 16), parseInt(rgba[2], 16), parseInt(rgba[3], 16), parseInt(rgba[4], 16)];
	}
	const rgb = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(trimmed);
	if (!rgb) return null;
	return [parseInt(rgb[1], 16), parseInt(rgb[2], 16), parseInt(rgb[3], 16), null];
}

function interpolateHexColor(startHex: string, endHex: string, progress: number): string {
	const start = parseHexColor(startHex);
	const end = parseHexColor(endHex);
	if (!start || !end) return progress >= 1 ? endHex : startHex;
	const lerpChannel = (a: number, b: number): string =>
		Math.max(0, Math.min(255, Math.round(a + (b - a) * progress)))
			.toString(16)
			.padStart(2, '0');
	const rgb = `#${lerpChannel(start[0], end[0])}${lerpChannel(start[1], end[1])}${lerpChannel(start[2], end[2])}`;
	if (start[3] !== null || end[3] !== null) {
		return `${rgb}${lerpChannel(start[3] ?? 255, end[3] ?? 255)}`;
	}
	return rgb;
}

function readBaseX(base: TransitionBaseNodeLike | undefined): number | undefined {
	return base?.x ?? base?.position?.x;
}

function readBaseY(base: TransitionBaseNodeLike | undefined): number | undefined {
	return base?.y ?? base?.position?.y;
}

function readBaseWidth(base: TransitionBaseNodeLike | undefined): number | undefined {
	return base?.width ?? base?.size?.width;
}

function readBaseHeight(base: TransitionBaseNodeLike | undefined): number | undefined {
	return base?.height ?? base?.size?.height;
}

function readBaseScaleX(base: TransitionBaseNodeLike | undefined): number | undefined {
	return base?.scaleX ?? base?.scale?.x;
}

function readBaseScaleY(base: TransitionBaseNodeLike | undefined): number | undefined {
	return base?.scaleY ?? base?.scale?.y;
}

function readBaseSkewX(base: TransitionBaseNodeLike | undefined): number | undefined {
	return base?.skewX ?? base?.skew?.x;
}

function readBaseSkewY(base: TransitionBaseNodeLike | undefined): number | undefined {
	return base?.skewY ?? base?.skew?.y;
}

function readBasePivotX(base: TransitionBaseNodeLike | undefined): number | undefined {
	return base?.pivotX ?? base?.pivot?.x;
}

function readBasePivotY(base: TransitionBaseNodeLike | undefined): number | undefined {
	return base?.pivotY ?? base?.pivot?.y;
}

function resolveXyAxisValue(
	values: readonly unknown[],
	axis: 0 | 1,
	fallback: number,
	componentSpan: number | null,
): { assigned: boolean; value: number } {
	const assigned = hasAssignedToken(values[axis]);
	if (!assigned) return { assigned: false, value: fallback };
	const isPercent = values.length > 2 && hasAssignedToken(values[axis + 2]);
	if (isPercent) {
		const ratio = parseNumericToken(values[axis + 2], 0);
		return {
			assigned: true,
			value: componentSpan !== null ? ratio * componentSpan : parseNumericToken(values[axis], fallback),
		};
	}
	return { assigned: true, value: parseNumericToken(values[axis], fallback) };
}

function computeTweenProgress(
	frame: number,
	time: number,
	duration: number,
	repeat: number,
	yoyo: boolean,
	easeType: number,
	customEasePath?: string,
): number {
	if (duration <= 0) return 1;
	const elapsed = Math.max(0, frame - time);
	if (repeat === 0) {
		return evaluateEaseProgress(easeType, Math.min(1, elapsed / duration), customEasePath);
	}
	const totalCycles = repeat < 0 ? Number.POSITIVE_INFINITY : repeat + 1;
	const cycleFloat = elapsed / duration;
	if (cycleFloat >= totalCycles) {
		const finalT = yoyo && totalCycles % 2 === 0 ? 0 : 1;
		return evaluateEaseProgress(easeType, finalT, customEasePath);
	}
	const cycleIndex = Math.floor(cycleFloat);
	const localT = cycleFloat - cycleIndex;
	const directedT = yoyo && cycleIndex % 2 === 1 ? 1 - localT : localT;
	return evaluateEaseProgress(easeType, directedT, customEasePath);
}

export function evaluateTransitionAtFrame(
	transition: TransitionPreviewModelLike | null | undefined,
	frame: number,
	baseNodes: ReadonlyMap<string, TransitionBaseNodeLike>,
	options?: TransitionPreviewOptions,
): Map<string, PreviewNodeVisualOverride> {
	const overrides = new Map<string, PreviewNodeVisualOverride>();
	if (!Number.isFinite(frame)) return overrides;
	const items = transition?.items ?? [];
	if (items.length === 0) return overrides;

	const rootTargetKey = options?.rootTargetKey ?? '';
	const rawCompW = Number(options?.componentSize?.width);
	const rawCompH = Number(options?.componentSize?.height);
	const compWidth = Number.isFinite(rawCompW) && rawCompW > 0 ? rawCompW : null;
	const compHeight = Number.isFinite(rawCompH) && rawCompH > 0 ? rawCompH : null;

	const ordered = items
		.map((item, index) => ({ item, index }))
		.sort((a, b) => Number(a.item.time ?? 0) - Number(b.item.time ?? 0) || a.index - b.index);

	for (const { item } of ordered) {
		const rawTargetNodeId = String(item.targetNodeId ?? '');
		const targetKey = rawTargetNodeId || rootTargetKey;
		const time = Math.max(0, Number(item.time ?? 0));
		if (frame < time) continue;

		const base = baseNodes.get(targetKey) ?? (rawTargetNodeId ? undefined : baseNodes.get(''));
		const actionType = Number(item.actionType ?? 0);
		const tween = Boolean(item.tween);
		const duration = Math.max(0, Number(item.duration ?? 0));
		const easeType = typeof item.easeType === 'number' && Number.isFinite(item.easeType) ? item.easeType : 5;
		const startValues = Array.isArray(item.startValue) ? item.startValue : [];
		const endValues = Array.isArray(item.endValue) ? item.endValue : [];
		const progress = tween
			? computeTweenProgress(
					frame,
					time,
					duration,
					Number(item.repeat ?? 0),
					Boolean(item.yoyo),
					easeType,
					typeof item.customEasePath === 'string' ? item.customEasePath : undefined,
				)
			: 0;

		let target = overrides.get(targetKey);
		const ensureTarget = (): PreviewNodeVisualOverride => {
			if (!target) {
				target = {};
				overrides.set(targetKey, target);
			}
			return target;
		};

		const lerpPair = (baseA: number, baseB: number): { hasA: boolean; hasB: boolean; a: number; b: number } => {
			const hasStartA = hasAssignedToken(startValues[0]);
			const hasStartB = hasAssignedToken(startValues[1]);
			const hasEndA = tween && hasAssignedToken(endValues[0]);
			const hasEndB = tween && hasAssignedToken(endValues[1]);
			const sA = parseNumericToken(startValues[0], baseA);
			const sB = parseNumericToken(startValues[1], baseB);
			if (!tween) return { hasA: hasStartA, hasB: hasStartB, a: sA, b: sB };
			const eA = parseNumericToken(endValues[0], sA);
			const eB = parseNumericToken(endValues[1], sB);
			return {
				hasA: hasStartA || hasEndA,
				hasB: hasStartB || hasEndB,
				a: Math.round((sA + (eA - sA) * progress) * 1000) / 1000,
				b: Math.round((sB + (eB - sB) * progress) * 1000) / 1000,
			};
		};

		switch (actionType) {
			case 0: {
				const baseX = target?.x ?? readBaseX(base) ?? 0;
				const baseY = target?.y ?? readBaseY(base) ?? 0;
				const startX = resolveXyAxisValue(startValues, 0, baseX, compWidth);
				const startY = resolveXyAxisValue(startValues, 1, baseY, compHeight);
				const pathPoint =
					tween && typeof item.path === 'string' && item.path.trim()
						? evaluateTransitionPathPoint(item.path, progress)
						: null;
				if (pathPoint) {
					const out = ensureTarget();
					out.x = Math.round(startX.value + pathPoint[0]);
					out.y = Math.round(startY.value + pathPoint[1]);
				} else if (!tween) {
					if (startX.assigned || startY.assigned) {
						const out = ensureTarget();
						if (startX.assigned) out.x = Math.round(startX.value);
						if (startY.assigned) out.y = Math.round(startY.value);
					}
				} else {
					const endX = resolveXyAxisValue(endValues, 0, startX.value, compWidth);
					const endY = resolveXyAxisValue(endValues, 1, startY.value, compHeight);
					if (startX.assigned || endX.assigned || startY.assigned || endY.assigned) {
						const out = ensureTarget();
						if (startX.assigned || endX.assigned) {
							out.x = Math.round(startX.value + (endX.value - startX.value) * progress);
						}
						if (startY.assigned || endY.assigned) {
							out.y = Math.round(startY.value + (endY.value - startY.value) * progress);
						}
					}
				}
				break;
			}
			case 1: {
				const {
					hasA,
					hasB,
					a: w,
					b: h,
				} = lerpPair(target?.width ?? readBaseWidth(base) ?? 1, target?.height ?? readBaseHeight(base) ?? 1);
				if (hasA || hasB) {
					const out = ensureTarget();
					if (hasA) out.width = Math.max(1, Math.round(w));
					if (hasB) out.height = Math.max(1, Math.round(h));
				}
				break;
			}
			case 2: {
				const {
					hasA,
					hasB,
					a: sx,
					b: sy,
				} = lerpPair(target?.scaleX ?? readBaseScaleX(base) ?? 1, target?.scaleY ?? readBaseScaleY(base) ?? 1);
				if (hasA || hasB) {
					const out = ensureTarget();
					if (hasA) out.scaleX = sx;
					if (hasB) out.scaleY = sy;
				}
				break;
			}
			case 3: {
				const {
					hasA,
					hasB,
					a: px,
					b: py,
				} = lerpPair(target?.pivotX ?? readBasePivotX(base) ?? 0, target?.pivotY ?? readBasePivotY(base) ?? 0);
				if (hasA || hasB) {
					const out = ensureTarget();
					if (hasA) out.pivotX = Math.max(0, Math.min(1, px));
					if (hasB) out.pivotY = Math.max(0, Math.min(1, py));
				}
				break;
			}
			case 4: {
				const s = parseNumericToken(startValues[0], target?.alpha ?? base?.alpha ?? 1);
				const e = tween ? parseNumericToken(endValues[0], s) : s;
				ensureTarget().alpha = Math.max(0, Math.min(1, Math.round((s + (e - s) * progress) * 1000) / 1000));
				break;
			}
			case 5: {
				const s = parseNumericToken(startValues[0], target?.rotation ?? base?.rotation ?? 0);
				const e = tween ? parseNumericToken(endValues[0], s) : s;
				ensureTarget().rotation = Math.round((s + (e - s) * progress) * 100) / 100;
				break;
			}
			case 6: {
				const fallbackColor = target?.color || base?.color || '#ffffff';
				const s = hasAssignedToken(startValues[0]) ? String(startValues[0]).trim() : fallbackColor;
				const e = tween && hasAssignedToken(endValues[0]) ? String(endValues[0]).trim() : s;
				ensureTarget().color = tween ? interpolateHexColor(s, e, progress) : s;
				break;
			}
			case 7: {
				const out = ensureTarget();
				const frameNum = parseNumericToken(startValues[0], -1);
				if (frameNum >= 0) out.frame = Math.trunc(frameNum);
				out.playing = String(startValues[1] || 'p') !== 's';
				if (typeof startValues[2] === 'string' && startValues[2]) out.animationName = startValues[2];
				if (typeof startValues[3] === 'string' && startValues[3]) out.skinName = startValues[3];
				break;
			}
			case 8: {
				ensureTarget().visible = String(startValues[0] ?? 'true').toLowerCase() !== 'false';
				break;
			}
			case 11: {
				const amplitude = parseNumericToken(startValues[0], 0);
				const durationSec = parseNumericToken(startValues[1], 0);
				const fps = Math.max(1, Number(transition?.fps ?? 24));
				const shakeFrames = Math.max(1, Math.round(durationSec * fps));
				const elapsed = frame - time;
				if (amplitude > 0 && elapsed >= 0 && elapsed < shakeFrames) {
					const out = ensureTarget();
					const damping = 1 - elapsed / shakeFrames;
					const angle = (elapsed + 1) * 2.399963229728653;
					const radius = amplitude * damping;
					out.x = Math.round((out.x ?? readBaseX(base) ?? 0) + Math.cos(angle) * radius);
					out.y = Math.round((out.y ?? readBaseY(base) ?? 0) + Math.sin(angle * 1.37) * radius);
				}
				break;
			}
			case 12: {
				const channels = [0, 1, 2, 3].map((idx) => {
					const s = parseNumericToken(startValues[idx], 0);
					const e = tween ? parseNumericToken(endValues[idx], s) : s;
					return Math.round((s + (e - s) * progress) * 1000) / 1000;
				});
				ensureTarget().filterData = channels.join(',');
				break;
			}
			case 13: {
				const {
					hasA,
					hasB,
					a: kx,
					b: ky,
				} = lerpPair(target?.skewX ?? readBaseSkewX(base) ?? 0, target?.skewY ?? readBaseSkewY(base) ?? 0);
				if (hasA || hasB) {
					const out = ensureTarget();
					if (hasA) out.skewX = kx;
					if (hasB) out.skewY = ky;
				}
				break;
			}
			case 14: {
				ensureTarget().text = String(startValues[0] ?? '');
				break;
			}
			case 15: {
				ensureTarget().icon = String(startValues[0] ?? '');
				break;
			}
			default:
				break;
		}
	}

	return overrides;
}
