import { PROJECT_TYPE_DESCRIPTORS, isValidProjectType, resolveProjectTypeAlias } from '@openfairygui/core';
import { InvalidArgumentError } from 'commander';

const VALID_PROJECT_TYPE_IDS = PROJECT_TYPE_DESCRIPTORS.map((descriptor) => descriptor.id).sort((a, b) => a - b);
const VALID_PROJECT_TYPE_ALIASES = PROJECT_TYPE_DESCRIPTORS.flatMap((descriptor) => descriptor.cliAliases);

export function parseNonEmptyPathOption(value: string, label: string): string {
	if (!value || !value.trim()) {
		throw new InvalidArgumentError(`${label} must not be empty.`);
	}
	return value;
}

export function parsePackageFilterOption(value: string | undefined): string[] | undefined {
	if (value === undefined) return undefined;
	const packages = value
		.split(',')
		.map((entry) => entry.trim())
		.filter(Boolean);
	if (packages.length === 0) {
		throw new InvalidArgumentError('--packages must specify at least one package name.');
	}
	return packages;
}

export function parseIncludeHighResolutionOption(value: string): number {
	const trimmed = value.trim();
	if (!/^[0-7]$/u.test(trimmed)) {
		throw new InvalidArgumentError(
			`Invalid --include-high-resolution mask: "${value}". Expected an integer bitmask between 0 and 7 (1=2x, 2=3x, 4=4x).`,
		);
	}
	return Number(trimmed);
}

export function parseProjectType(value: string | undefined): number | undefined {
	if (value === undefined) return undefined;
	const trimmed = value.trim();
	if (trimmed === '') {
		throw new InvalidArgumentError('Project type must not be empty.');
	}
	if (/^\d+$/u.test(trimmed)) {
		const numeric = Number(trimmed);
		if (!isValidProjectType(numeric)) {
			throw new InvalidArgumentError(
				`Unknown numeric project type: ${value}. Valid ids: ${VALID_PROJECT_TYPE_IDS.join(', ')}`,
			);
		}
		return numeric;
	}
	const resolved = resolveProjectTypeAlias(trimmed);
	if (resolved === undefined) {
		throw new InvalidArgumentError(
			`Unknown project type: ${value}. Use a valid numeric id or one of: ${VALID_PROJECT_TYPE_ALIASES.join(', ')}`,
		);
	}
	return resolved;
}
