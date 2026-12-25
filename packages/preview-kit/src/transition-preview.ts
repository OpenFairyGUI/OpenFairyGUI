import type { PreviewNodeVisualOverride } from './gear-preview.js';
import { parseTimelinePathData, type TimelinePathPoint } from './timeline-path.js';

export const TIMELINE_ACTION_TYPE_LABELS: readonly string[] = [
	'位置',
	'尺寸',
	'缩放',
	'轴心',
	'透明度',
	'旋转',
	'颜色',
	'动画',
	'可见',
	'音效',
	'动效',
	'抖动',
	'颜色滤镜',
	'倾斜',
	'文本',
	'图标',
];

export function getTimelineActionLabel(actionType: number): string {
	return TIMELINE_ACTION_TYPE_LABELS[actionType] || `动作 #${actionType}`;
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
): TimelineTrack[] {
	const tracks: TimelineTrack[] = [];
	const byKey = new Map<string, TimelineTrack>();
	for (const item of items) {
		const key = `${item.targetNodeId}\0${item.actionType}`;
		let track = byKey.get(key);
		if (!track) {
			const targetName = item.targetNodeId ? nodeNames.get(item.targetNodeId) || item.targetNodeId : '(组件根)';
			track = {
				key,
				targetNodeId: item.targetNodeId,
				targetName,
				actionType: item.actionType,
				actionLabel: getTimelineActionLabel(item.actionType),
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

export interface TransitionBaseNodeLike {
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	scale?: { x?: number; y?: number };
	skew?: { x?: number; y?: number };
	pivotX?: number;
	pivotY?: number;
	alpha?: number;
	rotation?: number;
	color?: string;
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
	if (p0.curveType === 3) {
		const prev = points[Math.max(0, segment - 1)];
		const next = points[Math.min(points.length - 1, segment + 2)];
		const u2 = u * u;
		const u3 = u2 * u;
		const catmull = (a: number, b: number, c: number, d: number): number =>
			0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (-a + 3 * b - 3 * c + d) * u3);
		return [catmull(prev.x, p0.x, p1.x, next.x), catmull(prev.y, p0.y, p1.y, next.y)];
	}
	return [p0.x + (p1.x - p0.x) * u, p0.y + (p1.y - p0.y) * u];
}

export function evaluateTransitionPathPoint(pathString: string, progress: number): [number, number] | null {
	const points = parseTimelinePathData(pathString);
	if (!points || points.length < 2) return null;
	const scaled = Math.max(0, Math.min(1, progress)) * (points.length - 1);
	const segment = Math.min(points.length - 2, Math.floor(scaled));
	const localT = scaled - segment;
	return evaluatePathSegmentPoint(points, segment, localT);
}

export function evaluateCustomEaseProgress(customEasePath: string, targetX: number): number | null {
	const points = parseTimelinePathData(customEasePath);
	if (!points || points.length < 2) return null;
	const clampedX = Math.max(0, Math.min(1, targetX));
	let segment = points.length - 2;
	for (let index = 0; index < points.length - 1; index += 1) {
		if (clampedX <= points[index + 1].x || index === points.length - 2) {
			segment = index;
			break;
		}
	}
	let low = 0;
	let high = 1;
	let resultY = points[segment].y;
	for (let iter = 0; iter < 14; iter += 1) {
		const mid = (low + high) / 2;
		const [x, y] = evaluatePathSegmentPoint(points, segment, mid);
		resultY = y;
		if (Math.abs(x - clampedX) < 0.0005) break;
		if (x < clampedX) low = mid;
		else high = mid;
	}
	return Math.round(resultY * 10000) / 10000;
}

export function evaluateEaseProgress(easeType: number, rawT: number, customEasePath?: string): number {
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
			return t * t * (3 - 2 * t);
	}
}

function parseNumericToken(token: unknown, fallback: number): number {
	const raw = String(token ?? '').trim();
	if (!raw || raw === '-') return fallback;
	const numeric = Number(raw);
	return Number.isFinite(numeric) ? numeric : fallback;
}

function parseHexRgb(hex: string): [number, number, number] | null {
	const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex.trim());
	if (!match) return null;
	return [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)];
}

function interpolateHexColor(startHex: string, endHex: string, progress: number): string {
	const start = parseHexRgb(startHex);
	const end = parseHexRgb(endHex);
	if (!start || !end) return progress >= 1 ? endHex : startHex;
	const lerpChannel = (a: number, b: number): string =>
		Math.max(0, Math.min(255, Math.round(a + (b - a) * progress)))
			.toString(16)
			.padStart(2, '0');
	return `#${lerpChannel(start[0], end[0])}${lerpChannel(start[1], end[1])}${lerpChannel(start[2], end[2])}`;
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
): Map<string, PreviewNodeVisualOverride> {
	const overrides = new Map<string, PreviewNodeVisualOverride>();
	const items = transition?.items ?? [];
	if (items.length === 0) return overrides;

	const ordered = items
		.map((item, index) => ({ item, index }))
		.sort((a, b) => Number(a.item.time ?? 0) - Number(b.item.time ?? 0) || a.index - b.index);

	for (const { item } of ordered) {
		const targetNodeId = String(item.targetNodeId ?? '');
		if (!targetNodeId) continue;
		const time = Math.max(0, Number(item.time ?? 0));
		if (frame < time) continue;

		const base = baseNodes.get(targetNodeId);
		const actionType = Number(item.actionType ?? 0);
		const tween = Boolean(item.tween) && Number(item.duration ?? 0) > 0;
		const duration = Math.max(0, Number(item.duration ?? 0));
		const startValues = Array.isArray(item.startValue) ? item.startValue : [];
		const endValues = Array.isArray(item.endValue) ? item.endValue : [];
		const progress = tween
			? computeTweenProgress(
					frame,
					time,
					duration,
					Number(item.repeat ?? 0),
					Boolean(item.yoyo),
					Number(item.easeType ?? 0),
					typeof item.customEasePath === 'string' ? item.customEasePath : undefined,
				)
			: 0;

		let target = overrides.get(targetNodeId);
		if (!target) {
			target = {};
			overrides.set(targetNodeId, target);
		}

		const lerpPair = (baseA: number, baseB: number): [number, number] => {
			const sA = parseNumericToken(startValues[0], baseA);
			const sB = parseNumericToken(startValues[1], baseB);
			if (!tween) return [sA, sB];
			const eA = parseNumericToken(endValues[0], sA);
			const eB = parseNumericToken(endValues[1], sB);
			return [
				Math.round((sA + (eA - sA) * progress) * 1000) / 1000,
				Math.round((sB + (eB - sB) * progress) * 1000) / 1000,
			];
		};

		switch (actionType) {
			case 0: {
				const pathPoint =
					tween && typeof item.path === 'string' && item.path.trim()
						? evaluateTransitionPathPoint(item.path, progress)
						: null;
				if (pathPoint) {
					target.x = Math.round(pathPoint[0]);
					target.y = Math.round(pathPoint[1]);
				} else {
					const [x, y] = lerpPair(target.x ?? base?.x ?? 0, target.y ?? base?.y ?? 0);
					target.x = Math.round(x);
					target.y = Math.round(y);
				}
				break;
			}
			case 1: {
				const [w, h] = lerpPair(target.width ?? base?.width ?? 1, target.height ?? base?.height ?? 1);
				target.width = Math.max(1, Math.round(w));
				target.height = Math.max(1, Math.round(h));
				break;
			}
			case 2: {
				const [sx, sy] = lerpPair(target.scaleX ?? base?.scale?.x ?? 1, target.scaleY ?? base?.scale?.y ?? 1);
				target.scaleX = sx;
				target.scaleY = sy;
				break;
			}
			case 3: {
				const [px, py] = lerpPair(target.pivotX ?? base?.pivotX ?? 0, target.pivotY ?? base?.pivotY ?? 0);
				target.pivotX = Math.max(0, Math.min(1, px));
				target.pivotY = Math.max(0, Math.min(1, py));
				break;
			}
			case 4: {
				const s = parseNumericToken(startValues[0], target.alpha ?? base?.alpha ?? 1);
				const e = tween ? parseNumericToken(endValues[0], s) : s;
				target.alpha = Math.max(0, Math.min(1, Math.round((s + (e - s) * progress) * 1000) / 1000));
				break;
			}
			case 5: {
				const s = parseNumericToken(startValues[0], target.rotation ?? base?.rotation ?? 0);
				const e = tween ? parseNumericToken(endValues[0], s) : s;
				target.rotation = Math.round((s + (e - s) * progress) * 100) / 100;
				break;
			}
			case 6: {
				const s = String(startValues[0] || target.color || base?.color || '#ffffff');
				const e = tween ? String(endValues[0] || s) : s;
				target.color = tween ? interpolateHexColor(s, e, progress) : s;
				break;
			}
			case 7: {
				const frameNum = parseNumericToken(startValues[0], 0);
				target.frame = Math.max(0, Math.trunc(frameNum));
				target.playing = String(startValues[1] || 'p') !== 's';
				break;
			}
			case 8: {
				target.visible = String(startValues[0] ?? 'true').toLowerCase() !== 'false';
				break;
			}
			case 11: {
				const amplitude = parseNumericToken(startValues[0], 0);
				const durationSec = parseNumericToken(startValues[1], 0);
				const fps = Math.max(1, Number(transition?.fps ?? 24));
				const shakeFrames = Math.max(1, Math.round(durationSec * fps));
				const elapsed = frame - time;
				if (amplitude > 0 && elapsed >= 0 && elapsed < shakeFrames) {
					const damping = 1 - elapsed / shakeFrames;
					const angle = (elapsed + 1) * 2.399963229728653;
					const radius = amplitude * damping;
					target.x = Math.round((target.x ?? base?.x ?? 0) + Math.cos(angle) * radius);
					target.y = Math.round((target.y ?? base?.y ?? 0) + Math.sin(angle * 1.37) * radius);
				}
				break;
			}
			case 12: {
				const channels = [0, 1, 2, 3].map((idx) => {
					const s = parseNumericToken(startValues[idx], 0);
					const e = tween ? parseNumericToken(endValues[idx], s) : s;
					return Math.round((s + (e - s) * progress) * 1000) / 1000;
				});
				target.filterData = channels.join(',');
				break;
			}
			case 13: {
				const [kx, ky] = lerpPair(target.skewX ?? base?.skew?.x ?? 0, target.skewY ?? base?.skew?.y ?? 0);
				target.skewX = kx;
				target.skewY = ky;
				break;
			}
			case 14: {
				target.text = String(startValues[0] ?? '');
				break;
			}
			case 15: {
				target.icon = String(startValues[0] ?? '');
				break;
			}
			default:
				break;
		}
	}

	return overrides;
}
