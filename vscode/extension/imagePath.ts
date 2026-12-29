import * as path from 'node:path';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.bmp', '.ico', '.avif']);

/**
 * Validates an image path sent by the webview. Only files with an image extension under one of
 * `roots` are allowed; returns the normalized path, or undefined when the path is rejected.
 * All paths are URI paths (`/p:/docs/a.png`).
 */
export function resolveAllowedImage(requested: string, roots: string[], ignoreCase: boolean): string | undefined {
  if (!requested.startsWith('/') || requested.includes('\\') || requested.includes('\0')) return undefined;
  const normalized = path.posix.normalize(requested);
  if (!IMAGE_EXTENSIONS.has(path.posix.extname(normalized).toLowerCase())) return undefined;
  const fold = (s: string) => (ignoreCase ? s.toLowerCase() : s);
  const inside = roots.some((root) => {
    const base = path.posix.normalize(root).replace(/\/+$/, '') + '/';
    return fold(normalized).startsWith(fold(base));
  });
  return inside ? normalized : undefined;
}
