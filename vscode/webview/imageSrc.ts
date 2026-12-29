/**
 * Rewrites local image paths into the plain relative form that upstream resolves.
 * Upstream looks for files named `a.svg?v=1` or `a&amp;b.png`, and the sanitizer removes `C:/a.png` and `file:` URLs.
 */

/** Marks a path that does not start from the folder of the document. */
const ROOTED = '~rooted~';

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', '#39': "'", lt: '<', gt: '>' };

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    // A stray % is part of the file name.
    return text;
  }
}

/** Returns the new value of `src`, or undefined to keep it (web images and unknown schemes). */
export function localImageSrc(src: string): string | undefined {
  const url = src.trim().replace(/&(amp|quot|#39|lt|gt);/g, (_, name: string) => ENTITIES[name]);
  let file = decode(url.replace(/[?#].*$/s, '')).replace(/\\/g, '/').replace(/^file:\/\/(?=\/)/i, '');
  if (/^[a-z]:\//i.test(file)) file = `/${file}`;
  if (!file || file.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(file)) return undefined;
  const encoded = file.split('/').map(encodeURIComponent).join('/');
  return encoded.startsWith('/') ? ROOTED + encoded : encoded;
}

const SRC = /(\ssrc\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)/i;

/** The first URL of a srcset attribute. URLs can contain commas, so only a space or a comma at the end closes one. */
function firstOfSrcset(source: string): string | undefined {
  const value = /\ssrcset\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/i.exec(source)?.[1].replace(/^(["'])(.*)\1$/s, '$2');
  return value && /[^\s,]\S*/.exec(value)?.[0].replace(/,+$/, '').replaceAll('"', '&quot;');
}

/**
 * Replaces `<picture>` with plain images, because upstream resolves only `<img src>`.
 * Light and dark variants become two images, and overrides.css shows the one for the theme of the preview.
 */
function flattenPictures(html: string): string {
  return html.replace(/<picture\b[^>]*>(.*?)<\/picture>/gis, (whole, inner: string) => {
    const img = /<img\b[^>]*>/i.exec(inner)?.[0];
    if (!img) return whole;
    const variants = new Map<string, string>();
    for (const [source] of inner.matchAll(/<source\b[^>]*>/gi)) {
      const scheme = /prefers-color-scheme:\s*(dark|light)/i.exec(source)?.[1].toLowerCase();
      const url = firstOfSrcset(source);
      if (scheme && url && !variants.has(scheme)) variants.set(scheme, url);
    }
    if (variants.size === 0) return img;
    return ['light', 'dark']
      .map((scheme) => {
        const url = variants.get(scheme);
        const image = url ? img.replace(SRC, (_, head: string) => `${head}"${url}"`) : img;
        return image.replace(/^<img/i, `<img data-bk-scheme="${scheme}"`);
      })
      .join('');
  });
}

/** Applies localImageSrc to the output of marked. `<img` in text and code is already escaped there. */
export function rewriteImageSources(html: string): string {
  return flattenPictures(html).replace(/(<img\b[^>]*?\ssrc\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)/gi, (whole, head: string, value: string) => {
    const src = localImageSrc(value.replace(/^(["'])(.*)\1$/s, '$2'));
    return src === undefined ? whole : `${head}"${src}"`;
  });
}

/** Splits the path that upstream resolved against the folder of the document. */
export function parseImagePath(path: string): { path: string; rooted: boolean } {
  const at = path.indexOf(`/${ROOTED}/`);
  return at < 0 ? { path, rooted: false } : { path: path.slice(at + ROOTED.length + 1), rooted: true };
}
