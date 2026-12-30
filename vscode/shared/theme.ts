/** Resolves the `bokuchi.theme` setting. `auto` follows the color theme of the editor. */
export function resolveTheme(setting: string, dark: boolean): string {
  if (setting === 'auto') return dark ? 'dark' : 'default';
  return setting;
}
