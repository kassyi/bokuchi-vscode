import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const here = import.meta.dirname;
const upstream = path.resolve(here, '..');
const shim = (name: string) => path.join(here, 'webview/shims', name);
const normalize = (p: string) => p.replace(/\\/g, '/').split('?')[0].toLowerCase();

const PARSER = normalize(path.join(upstream, 'src/utils/parseMarkdown.ts'));
const PARSER_WRAPPER = path.join(here, 'webview/parseMarkdown.ts').replace(/\\/g, '/');

/** Replaces the upstream parseMarkdown.ts with the wrapper that adds line numbers. */
function replaceParser(): Plugin {
  let replaced = 0;
  return {
    name: 'bokuchi:replace-parser',
    enforce: 'pre',
    buildStart() {
      replaced = 0;
    },
    async resolveId(id, importer, options) {
      if (!importer || normalize(importer) === normalize(PARSER_WRAPPER)) return null;
      if (!/\/parseMarkdown(\.ts)?$/.test(id)) return null;
      const resolved = await this.resolve(id, importer, { ...options, skipSelf: true });
      if (!resolved || normalize(resolved.id) !== PARSER) return null;
      replaced++;
      return PARSER_WRAPPER;
    },
    buildEnd(error) {
      if (!error && replaced === 0) {
        this.error('src/utils/parseMarkdown.ts was not found, so it could not be replaced. The upstream layout has changed.');
      }
    },
  };
}

/** Fails the build when a Tauri API without a shim is used. */
function rejectUnknownTauri(): Plugin {
  return {
    name: 'bokuchi:reject-unknown-tauri',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id.startsWith('@tauri-apps/')) this.error(`No shim for ${id} (imported from ${importer ?? 'unknown'}).`);
      return null;
    },
  };
}

export default defineConfig({
  root: path.join(here, 'webview'),
  base: './',
  publicDir: false,
  resolve: {
    alias: [
      { find: /^@tauri-apps\/api\/core$/, replacement: shim('core.ts') },
      { find: /^@tauri-apps\/plugin-fs$/, replacement: shim('fs.ts') },
      { find: /^@tauri-apps\/plugin-opener$/, replacement: shim('opener.ts') },
      { find: /^@tauri-apps\/plugin-dialog$/, replacement: shim('dialog.ts') },
      { find: /^@tauri-apps\/plugin-clipboard-manager$/, replacement: shim('clipboard.ts') },
      // vsce brings its own version of marked into vscode/node_modules. Use the one upstream uses.
      { find: /^marked$/, replacement: path.join(upstream, 'node_modules/marked/lib/marked.esm.js') },
    ],
  },
  plugins: [replaceParser(), rejectUnknownTauri(), react()],
  build: {
    outDir: path.join(upstream, 'dist/vscode/webview'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
  },
});
