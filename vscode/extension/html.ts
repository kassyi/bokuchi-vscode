import * as vscode from 'vscode';
import { contentSecurityPolicy } from '../shared/csp';

/** Adds the CSP to the index.html built by Vite and rewrites asset URLs for the webview. */
export async function buildHtml(webview: vscode.Webview, root: vscode.Uri): Promise<string> {
  const source = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, 'index.html')));
  const base = webview.asWebviewUri(root).toString();
  return source
    .replace(/(src|href)="\.\//g, `$1="${base}/`)
    .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(webview.cspSource)}">`);
}
