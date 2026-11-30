import type { z } from 'zod';
import type { BackendMethodName } from '@openfairygui/backend';
import {
	decodedContractBase64Length,
	isValidContractBase64,
	MAX_CONTRACT_BINARY_BYTES,
} from '@openfairygui/backend/docs';
import { contractObjectSchema, CONTRACT_SNAPSHOT } from './contract-schema.js';
import { OPENFAIRYGUI_BACKEND_TOOL_METADATA, type BackendToolMetadata } from './tool-metadata.js';

export const OPENFAIRYGUI_BACKEND_TOOL_PREFIX = 'openfairygui_backend_';
export type { BackendMethodName };
export type OpenFairyGuiBackendToolName = (typeof OPENFAIRYGUI_BACKEND_TOOL_METADATA)[number]['name'];
export const OPENFAIRYGUI_BACKEND_TOOL_NAMES = OPENFAIRYGUI_BACKEND_TOOL_METADATA.map((entry) => entry.name);

export interface OpenFairyGuiBackendToolDefinition extends BackendToolMetadata {
	name: OpenFairyGuiBackendToolName;
	inputSchema: z.ZodObject;
	outputSchema: z.ZodObject;
}

function matchesBytePath(path: readonly string[], bytePaths: readonly string[][]): boolean {
	return bytePaths.some(
		(parts) => parts.length === path.length && parts.every((part, index) => part === '*' || part === path[index]),
	);
}

export function isOpenFairyGuiMcpPayloadWithinBudget(root: unknown, bytePaths: readonly string[][] = []): boolean {
	const pending: Array<{ value: unknown; path: string[] }> = [{ value: root, path: [] }];
	let nodes = 0,
		binaryBytes = 0;
	while (pending.length > 0) {
		const { value, path } = pending.pop()!;
		nodes += 1;
		if (nodes > 100_000 || path.length > 32) return false;
		const isByteField = matchesBytePath(path, bytePaths);
		if (value === undefined || value === null) continue;
		if (typeof value === 'boolean') {
			if (isByteField) return false;
			continue;
		}
		if (typeof value === 'number') {
			if (isByteField || !Number.isFinite(value)) return false;
			continue;
		}
		if (typeof value === 'string') {
			if (isByteField) {
				if (!isValidContractBase64(value)) return false;
				binaryBytes += decodedContractBase64Length(value);
				if (binaryBytes > MAX_CONTRACT_BINARY_BYTES) return false;
				continue;
			}
			if (value.length > 1_000_000) return false;
			continue;
		}
		if (value instanceof Uint8Array) {
			binaryBytes += value.byteLength;
			if (binaryBytes > MAX_CONTRACT_BINARY_BYTES) return false;
			continue;
		}
		if (isByteField) return false;
		if (Array.isArray(value)) {
			if (value.length > 10_000) return false;
			for (const [index, child] of value.entries())
				pending.push({ value: child, path: [...path, String(index)] });
			continue;
		}
		if (typeof value !== 'object') return false;
		const entries = Object.entries(value);
		if (entries.length > 10_000 || entries.some(([key]) => key.length > 256)) return false;
		for (const [key, child] of entries) pending.push({ value: child, path: [...path, key] });
	}
	return true;
}

export const OPENFAIRYGUI_BACKEND_TOOL_DEFINITIONS: readonly OpenFairyGuiBackendToolDefinition[] =
	OPENFAIRYGUI_BACKEND_TOOL_METADATA.map((metadata) => {
		const contract = CONTRACT_SNAPSHOT.tools[metadata.backendMethod];
		let inputSchema: z.ZodObject | undefined;
		let outputSchema: z.ZodObject | undefined;
		return {
			...metadata,
			get inputSchema() {
				return (inputSchema ??= contractObjectSchema(contract.input));
			},
			get outputSchema() {
				return (outputSchema ??= contractObjectSchema(contract.output));
			},
		};
	});
