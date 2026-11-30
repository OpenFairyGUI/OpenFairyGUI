import { defineConfig } from 'tsdown';

const common = {
	platform: 'node' as const,
	deps: {
		neverBundle: ['node:fs', 'node:fs/promises', 'node:path'],
	},
};

const entries = { index: 'src/index.ts', node: 'src/node.ts', docs: 'src/docs.ts' };

export default defineConfig({
	...common,
	format: ['esm'],
	entry: entries,
});
