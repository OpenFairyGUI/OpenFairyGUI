import type { ProjectIncrementalWritePlan, ProjectSettingKey } from '@openfairygui/core/project-io';
import type { UamPackage, UamProject, UamResource } from '@openfairygui/core/uam';
import { areUamValuesEqual } from './host-queries.js';

const SETTING_KEYS: readonly ProjectSettingKey[] = ['publish', 'common', 'adaptation', 'customProperties', 'i18n'];

function resourcePrimaryFileName(resource: UamResource): string {
	if (resource.kind === 'component') return `${resource.name}.xml`;
	if (resource.kind === 'image') return resource.fileName || resource.name;
	if (resource.kind === 'movieClip') {
		return resource.fileName || (/\.jta$/i.test(resource.name) ? resource.name : `${resource.name}.jta`);
	}
	if (resource.kind === 'font') {
		return resource.fileName || (/\.fnt$/i.test(resource.name) ? resource.name : `${resource.name}.fnt`);
	}
	return resource.file ?? ('fileName' in resource ? resource.fileName : undefined) ?? resource.name;
}

function stripResourceFileContent(resource: UamResource): Record<string, unknown> {
	if (resource.kind === 'component') {
		const { component: _component, ...manifest } = resource;
		return manifest;
	}
	const { sourceBytes: _sourceBytes, sourcePath: _sourcePath, ...manifest } = resource;
	return manifest;
}

function packageBranches(pkg: UamPackage): Set<string> {
	const branches = new Set<string>(['', ...pkg.branchNames]);
	for (const folder of pkg.folders) {
		if (folder.branch) branches.add(folder.branch);
	}
	for (const resource of pkg.resources) {
		if (resource.branch) branches.add(resource.branch);
	}
	return branches;
}

function packageHasAnyFavorite(pkg: UamPackage): boolean {
	return pkg.resources.some((resource) => resource.favorite) || pkg.folders.some((folder) => folder.favorite);
}

function descriptorFolderEntriesForBranch(
	pkg: UamPackage,
	branch: string,
): Array<{ path: string; favorite: boolean; atlas: string }> {
	return pkg.folders
		.filter((folder) => folder.branch === branch && (folder.favorite || Boolean(folder.atlas)))
		.map((folder) => ({ path: folder.path, favorite: folder.favorite, atlas: folder.atlas }))
		.sort((left, right) => left.path.localeCompare(right.path));
}

function resourceIdsByBranch(pkg: UamPackage): Map<string, string[]> {
	const byBranch = new Map<string, string[]>();
	for (const resource of pkg.resources) {
		let ids = byBranch.get(resource.branch);
		if (!ids) {
			ids = [];
			byBranch.set(resource.branch, ids);
		}
		ids.push(resource.id);
	}
	return byBranch;
}

/**
 * Computes the minimal dirty file and folder write plan between a synchronized
 * clean baseline project and the current session project.
 */
export function buildIncrementalWritePlan(baseline: UamProject, current: UamProject): ProjectIncrementalWritePlan {
	const writeProjectFile =
		baseline.projectId !== current.projectId ||
		baseline.projectType !== current.projectType ||
		baseline.version !== current.version;

	const settingsChanged = SETTING_KEYS.some(
		(key) => !areUamValuesEqual(baseline.settings[key], current.settings[key]),
	);
	// When any project setting changes via updateProjectSettings, persist the full settings/*.json
	// sidecar set so previously imported derived keys (e.g. fileName/include2x) normalize identically to full write.
	const dirtySettings: ProjectSettingKey[] = settingsChanged ? [...SETTING_KEYS] : [];

	const baselineRootBranches = new Set(baseline.branches);
	const dirtyRootBranches = current.branches.filter((branch) => !baselineRootBranches.has(branch));

	const dirtyPackageDescriptors: Record<string, string[]> = {};
	const dirtyResourceFolders: Record<string, Array<{ branch: string; path: string }>> = {};
	const dirtyResources: Record<string, string[]> = {};

	const baselinePackages = new Map(baseline.packages.map((pkg) => [pkg.id, pkg] as const));

	for (const afterPkg of current.packages) {
		const beforePkg = baselinePackages.get(afterPkg.id);
		const afterBranches = packageBranches(afterPkg);

		if (!beforePkg || beforePkg.name !== afterPkg.name) {
			// New or renamed package: every descriptor, folder, and resource writes to the new package path.
			dirtyPackageDescriptors[afterPkg.id] = [...afterBranches];
			if (afterPkg.folders.length > 0) {
				dirtyResourceFolders[afterPkg.id] = afterPkg.folders.map((folder) => ({
					branch: folder.branch,
					path: folder.path,
				}));
			}
			if (afterPkg.resources.length > 0) {
				dirtyResources[afterPkg.id] = afterPkg.resources.map((resource) => resource.id);
			}
			continue;
		}

		const beforeBranches = packageBranches(beforePkg);
		const dirtyDescBranches = new Set<string>();
		const dirtyFoldersForPkg: Array<{ branch: string; path: string }> = [];
		const dirtyResourceIdsForPkg: string[] = [];

		// Main package.xml metadata (includes cross-branch hasFavorites flag).
		if (
			beforePkg.compressPNG !== afterPkg.compressPNG ||
			beforePkg.jpegQuality !== afterPkg.jpegQuality ||
			!areUamValuesEqual(beforePkg.publish, afterPkg.publish) ||
			!areUamValuesEqual(beforePkg.branchNames, afterPkg.branchNames) ||
			packageHasAnyFavorite(beforePkg) !== packageHasAnyFavorite(afterPkg)
		) {
			dirtyDescBranches.add('');
		}

		// New branches require writing their descriptor file.
		for (const branch of afterBranches) {
			if (!beforeBranches.has(branch)) {
				dirtyDescBranches.add(branch);
			}
		}

		// Folder creation + folder XML metadata per branch.
		const beforeFolderKeys = new Set(beforePkg.folders.map((folder) => `${folder.branch}\0${folder.path}`));
		for (const folder of afterPkg.folders) {
			if (!beforeFolderKeys.has(`${folder.branch}\0${folder.path}`)) {
				dirtyFoldersForPkg.push({ branch: folder.branch, path: folder.path });
			}
		}
		for (const branch of afterBranches) {
			if (
				!areUamValuesEqual(
					descriptorFolderEntriesForBranch(beforePkg, branch),
					descriptorFolderEntriesForBranch(afterPkg, branch),
				)
			) {
				dirtyDescBranches.add(branch);
			}
		}

		// Resource ordering / membership per branch.
		const beforeIdsByBranch = resourceIdsByBranch(beforePkg);
		const afterIdsByBranch = resourceIdsByBranch(afterPkg);
		for (const branch of afterBranches) {
			if (!areUamValuesEqual(beforeIdsByBranch.get(branch) ?? [], afterIdsByBranch.get(branch) ?? [])) {
				dirtyDescBranches.add(branch);
			}
		}

		// Per-resource manifest and content diff.
		const beforeResourceMap = new Map(beforePkg.resources.map((resource) => [resource.id, resource] as const));
		for (const afterRes of afterPkg.resources) {
			const beforeRes = beforeResourceMap.get(afterRes.id);
			if (!beforeRes) {
				dirtyDescBranches.add(afterRes.branch);
				dirtyResourceIdsForPkg.push(afterRes.id);
				continue;
			}
			if (beforeRes.branch !== afterRes.branch) {
				if (afterBranches.has(beforeRes.branch)) dirtyDescBranches.add(beforeRes.branch);
				dirtyDescBranches.add(afterRes.branch);
				dirtyResourceIdsForPkg.push(afterRes.id);
				continue;
			}
			if (!areUamValuesEqual(stripResourceFileContent(beforeRes), stripResourceFileContent(afterRes))) {
				dirtyDescBranches.add(afterRes.branch);
			}
			if (afterRes.kind === 'component') {
				if (
					beforeRes.kind !== 'component' ||
					beforeRes.name !== afterRes.name ||
					beforeRes.path !== afterRes.path ||
					!areUamValuesEqual(beforeRes.component, afterRes.component)
				) {
					dirtyResourceIdsForPkg.push(afterRes.id);
				}
			} else {
				const beforeBytes = beforeRes.kind === 'component' ? undefined : beforeRes.sourceBytes;
				if (
					beforeRes.kind !== afterRes.kind ||
					beforeRes.path !== afterRes.path ||
					resourcePrimaryFileName(beforeRes) !== resourcePrimaryFileName(afterRes) ||
					!areUamValuesEqual(beforeBytes, afterRes.sourceBytes)
				) {
					dirtyResourceIdsForPkg.push(afterRes.id);
				}
			}
		}

		if (dirtyDescBranches.size > 0) {
			dirtyPackageDescriptors[afterPkg.id] = [...dirtyDescBranches];
		}
		if (dirtyFoldersForPkg.length > 0) {
			dirtyResourceFolders[afterPkg.id] = dirtyFoldersForPkg;
		}
		if (dirtyResourceIdsForPkg.length > 0) {
			dirtyResources[afterPkg.id] = dirtyResourceIdsForPkg;
		}
	}

	return {
		writeProjectFile,
		dirtySettings,
		dirtyRootBranches,
		dirtyPackageDescriptors,
		dirtyResourceFolders,
		dirtyResources,
	};
}
