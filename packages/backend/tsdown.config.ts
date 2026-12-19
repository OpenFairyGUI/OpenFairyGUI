import { defineConfig } from 'tsdown';

export default defineConfig({
	entry: { index: 'src/index.ts', node: 'src/node.ts', docs: 'src/docs.ts' },
	format: ['esm'],
	platform: 'node',
	deps: {
		neverBundle: ['node:fs', 'node:fs/promises', 'node:path'],
	},
});
