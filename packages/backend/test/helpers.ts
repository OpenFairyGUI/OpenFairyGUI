import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeProjectFromUam } from '@openfairygui/core';
import { NodeIO } from '@openfairygui/core/node';
import { createMinimalUamProject } from '@openfairygui/test-utils';
import type { BackendFileSystem, BackendRuntime } from '../src/index.js';
import {
	createNodeBackendFileSystem,
	createNodeBackendRuntime,
	type CreateNodeBackendRuntimeOptions,
} from '../src/node.js';

export function createBackendFixtureProject() {
	return createMinimalUamProject('backend-p0');
}

export async function createTempBackendProject() {
	// Match the canonical paths used by the Node host, including Windows 8.3 TEMP aliases.
	const tmpDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openfairygui-backend-p0-')));
	const fairyPath = path.join(tmpDir, 'BackendProject.fairy');
	const io = new NodeIO();
	await writeProjectFromUam(io, createBackendFixtureProject(), fairyPath);

	return {
		rootDir: tmpDir,
		fairyPath,
		async cleanup(): Promise<void> {
			const defaultLockPath = createNodeBackendFileSystem().getSessionLockPath!(tmpDir);
			await fs.rm(defaultLockPath, { force: true });
			await fs.rm(path.join(path.dirname(tmpDir), `.${path.basename(tmpDir)}.openfairygui.backend.lock`), {
				force: true,
			});
			await fs.rm(
				path.join(path.dirname(tmpDir), `.${path.basename(tmpDir)}.openfairygui.backend.lock.coordination`),
				{ recursive: true, force: true },
			);
			await fs.rm(tmpDir, { recursive: true, force: true });
		},
	};
}

export function createFailingFileSystem(shouldFail: (filePath: string) => boolean): BackendFileSystem {
	const base = createNodeBackendFileSystem();
	const injectFailure = (fileSystem: BackendFileSystem): BackendFileSystem => ({
		...fileSystem,
		runProjectWriteTransaction: undefined,
		async writeFile(filePath: string, content: string): Promise<void> {
			if (shouldFail(filePath)) throw new Error(`Injected write failure for ${filePath}`);
			await fileSystem.writeFile(filePath, content);
		},
		async writeFileRaw(filePath: string, data: Uint8Array): Promise<void> {
			if (shouldFail(filePath)) throw new Error(`Injected raw write failure for ${filePath}`);
			await fileSystem.writeFileRaw(filePath, data);
		},
	});
	return {
		...base,
		async runProjectWriteTransaction(projectRoot, write) {
			return await base.runProjectWriteTransaction!(projectRoot, (staged) => write(injectFailure(staged)));
		},
	};
}

export function createBackendRuntime(options: CreateNodeBackendRuntimeOptions = {}): BackendRuntime {
	return createNodeBackendRuntime(options);
}
