import { expect, it } from 'vitest';
import { isVsCodeDark } from '../../webview/vsCodeTheme';

// VS Code keeps the old high contrast class on the light variant.
it.each([
  ['vscode-dark', true],
  ['vscode-light', false],
  ['vscode-high-contrast', true],
  ['vscode-high-contrast-light vscode-high-contrast', false],
  ['vscode-high-contrast vscode-high-contrast-light', false],
  ['', false],
])('%s', (classes, dark) => {
  document.body.className = classes;
  expect(isVsCodeDark(document.body.classList)).toBe(dark);
});
