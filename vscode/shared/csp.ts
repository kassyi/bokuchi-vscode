/** CSP of the webview. The contract tests use the same one. */
export function contentSecurityPolicy(source: string): string {
  return [
    "default-src 'none'",
    `script-src ${source}`,
    // MUI (Emotion), KaTeX and Mermaid add <style> elements and style attributes at run time.
    `style-src ${source} 'unsafe-inline'`,
    `img-src ${source} data: blob: https:`,
    `font-src ${source} data:`,
    `connect-src ${source}`,
  ].join('; ');
}
