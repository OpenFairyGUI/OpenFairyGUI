import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsdown';

const packageVersion = (
	JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }
).version;

export default defineConfig([
	{
		entry: ['src/index.ts', 'src/uam/index.ts', 'src/project-io.ts', 'src/node.ts', 'src/web.ts'],
		format: ['esm', 'cjs'],
		platform: 'neutral',
		deps: {
			neverBundle: ['node:fs', 'node:path', 'node:fs/promises'],
		},
		outputOptions: {
			// Keep interop helpers out of the Node entry: shared CJS chunks must not
			// acquire a back-edge to node.cjs just to initialize bundler helpers.
			codeSplitting: { groups: [{ name: 'interop', test: /\0rolldown\/runtime\.js/ }] },
		},
		define: { __OPENFAIRYGUI_PACKAGE_VERSION__: JSON.stringify(packageVersion) },
	},
	{
		entry: ['src/image-validation-worker.ts'],
		format: ['esm'],
		platform: 'neutral',
		clean: false,
		deps: {
			alwaysBundle: ['jpeg-js', 'pako'],
			onlyBundle: false,
		},
		define: { __OPENFAIRYGUI_PACKAGE_VERSION__: JSON.stringify(packageVersion) },
	},
]);
