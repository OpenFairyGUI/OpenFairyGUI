import { defineConfig } from 'tsdown';

export default defineConfig({
	entry: ['src/index.ts', 'src/uam-transaction.ts', 'src/node.ts', 'src/web.ts'],
	format: ['esm'],
	platform: 'neutral',
	deps: {
		neverBundle: ['node:crypto', 'node:fs', 'node:fs/promises', 'node:path', 'node:url'],
	},
});
