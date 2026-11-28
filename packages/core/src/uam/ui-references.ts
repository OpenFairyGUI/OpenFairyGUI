import { extractUiUrls, parseUiUrl } from '../utils/id-utils.js';
import type { UamProject } from './model.js';

export function findUiResource(project: UamProject, value: string) {
	const parsed = parseUiUrl(value);
	if (!parsed) return null;
	if (parsed.kind === 'named') {
		const pkg = project.packages.find(
			(candidate) => candidate.id === parsed.packageKey || candidate.name === parsed.packageKey,
		);
		return (
			pkg?.resources.find(
				(resource) =>
					resource.id === parsed.resourceKey ||
					resource.name === parsed.resourceKey ||
					resource.name.replace(/\.[^.]+$/, '') === parsed.resourceKey,
			) ?? null
		);
	}
	const pkg = [...project.packages]
		.sort((left, right) => right.id.length - left.id.length)
		.find((candidate) => parsed.body.startsWith(candidate.id));
	return pkg?.resources.find((resource) => resource.id === parsed.body.slice(pkg.id.length)) ?? null;
}

export function collectUiReferences(value: unknown): string[] {
	if (Array.isArray(value)) return value.flatMap(collectUiReferences);
	if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(collectUiReferences);
	if (typeof value !== 'string') return [];
	return extractUiUrls(value);
}
