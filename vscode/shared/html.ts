import { contentSecurityPolicy } from './csp.ts';

/** Adds the CSP and the theme to the index.html built by Vite and rewrites the asset URLs. */
export function fillHtml(source: string, base: string, cspSource: string, theme: string): string {
  // The setting can come from the settings.json of a workspace, so do not write any text into the attribute.
  const safe = /^[a-z0-9-]+$/.test(theme) ? theme : 'default';
  return source
    .replace(/(src|href)="\.\//g, `$1="${base}/`)
    // Without this, the page is white until the script runs.
    .replace('<html', `<html data-theme="${safe}"`)
    .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(cspSource)}">`);
}
