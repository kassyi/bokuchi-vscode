import path from 'node:path';
import { defineConfig } from 'vite';

const here = import.meta.dirname;

/** Builds the extension host side. VS Code loads a CommonJS entry. */
export default defineConfig({
  root: here,
  publicDir: false,
  build: {
    outDir: path.join(here, '../dist/vscode'),
    emptyOutDir: false,
    target: 'node20',
    minify: false,
    lib: { entry: path.join(here, 'extension/extension.ts'), formats: ['cjs'], fileName: () => 'extension.js' },
    rollupOptions: { external: ['vscode', /^node:/] },
  },
});
