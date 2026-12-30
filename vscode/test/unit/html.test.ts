import { expect, it } from 'vitest';
import { fillHtml } from '../../shared/html';
import { resolveTheme } from '../../shared/theme';

const page = '<!doctype html>\n<html lang="ja">\n<head>\n<script src="./assets/a.js"></script>\n<link href="./assets/a.css">';

it('writes the theme, the CSP and the asset URLs into the page', () => {
  const html = fillHtml(page, 'https://host/webview', 'https://host', 'darcula');
  expect(html).toContain('<html data-theme="darcula" lang="ja">');
  expect(html).toContain('<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src https://host;');
  expect(html).toContain('src="https://host/webview/assets/a.js"');
  expect(html).toContain('href="https://host/webview/assets/a.css"');
});

it.each(['"><script>alert(1)</script>', 'a b', '', '$&'])('does not write %j into the page', (theme) => {
  expect(fillHtml(page, 'https://host', 'https://host', theme)).toContain('<html data-theme="default" lang="ja">');
});

it.each([
  ['auto', true, 'dark'],
  ['auto', false, 'default'],
  ['ink', false, 'ink'],
  ['default', true, 'default'],
])('resolves %s with dark %s to %s', (setting, dark, theme) => {
  expect(resolveTheme(setting, dark)).toBe(theme);
});
