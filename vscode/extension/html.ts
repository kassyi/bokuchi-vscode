import * as vscode from 'vscode';
import { fillHtml } from '../shared/html';

/** Reads the index.html built by Vite and prepares it for the webview. */
export async function buildHtml(webview: vscode.Webview, root: vscode.Uri, theme: string): Promise<string> {
  const source = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, 'index.html')));
  return fillHtml(source, webview.asWebviewUri(root).toString(), webview.cspSource, theme);
}
