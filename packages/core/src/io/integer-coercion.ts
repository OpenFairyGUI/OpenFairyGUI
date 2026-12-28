import { ProjectIOError } from './errors.js';

export const UINT8_MIN = 0;
export const UINT8_MAX = 0xff;
export const INT16_MIN = -0x8000;
export const INT16_MAX = 0x7fff;
export const UINT16_MIN = 0;
export const UINT16_MAX = 0xffff;
export const INT32_MIN = -0x80000000;
export const INT32_MAX = 0x7fffffff;

function coerceFiniteInteger(
	value: number,
	min: number,
	max: number,
	field: string,
	typeLabel: string,
	createError: (message: string) => Error,
): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		throw createError(`${field} must be finite.`);
	}
	const truncated = Math.trunc(value);
	const normalized = Object.is(truncated, -0) ? 0 : truncated;
	if (normalized < min || normalized > max) {
		throw createError(`${field} must fit ${typeLabel}.`);
	}
	return normalized;
}

export function normalizeProjectInt32(value: number, field = 'project XML integer'): number {
	return coerceFiniteInteger(
		value,
		INT32_MIN,
		INT32_MAX,
		field,
		'a signed 32-bit integer',
		(message) => new ProjectIOError(message),
	);
}

export function normalizeBinaryInt32(value: number, field = 'binary int32'): number {
	return coerceFiniteInteger(
		value,
		INT32_MIN,
		INT32_MAX,
		field,
		'a signed 32-bit integer',
		(message) => new RangeError(message),
	);
}

export function normalizeBinaryInt16(value: number, field = 'binary int16'): number {
	return coerceFiniteInteger(
		value,
		INT16_MIN,
		INT16_MAX,
		field,
		'a signed 16-bit integer',
		(message) => new RangeError(message),
	);
}

export function normalizeBinaryUint16(value: number, field = 'binary uint16'): number {
	return coerceFiniteInteger(
		value,
		UINT16_MIN,
		UINT16_MAX,
		field,
		'an unsigned 16-bit integer',
		(message) => new RangeError(message),
	);
}

export function normalizeBinaryUint8(value: number, field = 'binary uint8'): number {
	return coerceFiniteInteger(
		value,
		UINT8_MIN,
		UINT8_MAX,
		field,
		'an unsigned 8-bit integer',
		(message) => new RangeError(message),
	);
}
