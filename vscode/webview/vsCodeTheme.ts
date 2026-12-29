/** Reads the theme kind from the classes that VS Code sets on body. */
export function isVsCodeDark(classes: DOMTokenList): boolean {
  // The light high contrast theme has the class of the dark one too.
  return classes.contains('vscode-dark') || (classes.contains('vscode-high-contrast') && !classes.contains('vscode-high-contrast-light'));
}
