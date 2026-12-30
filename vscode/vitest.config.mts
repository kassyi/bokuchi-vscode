import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  test: { environment: 'jsdom', include: ['test/unit/**/*.test.ts'] },
  resolve: {
    alias: [
      { find: /^@tauri-apps\/api\/core$/, replacement: path.join(import.meta.dirname, 'webview/shims/core.ts') },
      // vsce brings its own version of marked into vscode/node_modules. Use the one upstream uses.
      { find: /^marked$/, replacement: path.join(import.meta.dirname, '../node_modules/marked/lib/marked.esm.js') },
    ],
  },
});
