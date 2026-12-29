import * as vscode from 'vscode';
import type { RevealTarget } from '../shared/protocol';
import { isMarkdown, PreviewPanel, VIEW_TYPE } from './previewPanel';

let current: PreviewPanel | undefined;
/** Guards against creating two panels at once. */
let creating: Promise<void> | undefined;

async function attach(
  context: vscode.ExtensionContext,
  panel: vscode.WebviewPanel,
  document: vscode.TextDocument,
  reveal?: RevealTarget,
): Promise<void> {
  current = await PreviewPanel.create(context, panel, document, reveal, () => {
    if (current?.panel === panel) current = undefined;
  });
}

async function open(context: vscode.ExtensionContext, column: vscode.ViewColumn): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isMarkdown(editor.document)) {
    void vscode.window.showInformationMessage(vscode.l10n.t('Open a Markdown file first.'));
    return;
  }
  const { selection, document } = editor;
  const reveal: RevealTarget = { start: selection.start.line, end: selection.end.line, highlight: true };
  await creating;
  if (current) {
    current.show(document, reveal);
    const beside = column === vscode.ViewColumn.Beside;
    // When opening to the side, keep an existing panel where it is.
    current.panel.reveal(beside ? undefined : column, beside);
    return;
  }
  const panel = vscode.window.createWebviewPanel(
    VIEW_TYPE,
    'Bokuchi',
    { viewColumn: column, preserveFocus: column === vscode.ViewColumn.Beside },
    // Keep the page alive while hidden so diagrams are not rendered again. There is only one panel, so this does not add up.
    { enableScripts: true, enableFindWidget: true, retainContextWhenHidden: true },
  );
  creating = attach(context, panel, document, reveal);
  try {
    await creating;
  } finally {
    creating = undefined;
  }
}

async function showSource(): Promise<void> {
  if (!current) return;
  const uri = current.uri.toString();
  const visible = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri);
  await vscode.window.showTextDocument(current.uri, { viewColumn: visible?.viewColumn ?? current.panel.viewColumn });
}

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('bokuchi.openToSide', () => open(context, vscode.ViewColumn.Beside)),
    vscode.commands.registerCommand('bokuchi.open', () => open(context, vscode.ViewColumn.Active)),
    vscode.commands.registerCommand('bokuchi.showSource', showSource),
    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(panel, state: { uri?: string } | undefined) {
        try {
          if (current || !state?.uri) throw new Error('Nothing to restore');
          await attach(context, panel, await vscode.workspace.openTextDocument(vscode.Uri.parse(state.uri, true)));
        } catch {
          panel.dispose();
        }
      },
    }),
  );
  // Lets the editor tests inspect the state.
  return {
    state: () => current && { uri: current.uri.toString(), column: current.panel.viewColumn, revealed: current.lastRevealed },
  };
}
