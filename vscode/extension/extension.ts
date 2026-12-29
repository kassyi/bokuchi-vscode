import * as vscode from 'vscode';
import type { RevealTarget } from '../shared/protocol';
import { isMarkdown, PreviewPanel, VIEW_TYPE } from './previewPanel';

let current: PreviewPanel | undefined;
/** Whether we locked the group of the preview. VS Code also restores the lock after a reload. */
let locked = false;
/** Whether the preview has its own group next to the text editor. */
let beside = false;
/** Runs the open commands one at a time so that two panels are never created. */
let queue: Promise<void> = Promise.resolve();

async function attach(
  context: vscode.ExtensionContext,
  panel: vscode.WebviewPanel,
  document: vscode.TextDocument,
  reveal?: RevealTarget,
): Promise<void> {
  current = await PreviewPanel.create(context, panel, document, reveal, () => {
    if (current?.panel === panel) current = undefined;
    // The tab and the panel close in no fixed order, so check on both events.
    unlockLastGroup();
  });
}

/** Title bar buttons pass the file. Clicking one does not activate its editor group. */
function findEditor(uri: unknown): vscode.TextEditor | undefined {
  const active = vscode.window.activeTextEditor;
  if (!(uri instanceof vscode.Uri) || active?.document.uri.toString() === uri.toString()) return active;
  return vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
}

/** Checks whether the preview is already left of the focused editor, in the same window. */
async function isLeftOf(preview: PreviewPanel, editor: vscode.TextEditor): Promise<boolean> {
  interface Group { groups?: Group[] }
  const count = (group: Group): number => group.groups?.reduce((sum, g) => sum + count(g), 0) ?? 1;
  // The layout covers the focused window only, while tabGroups covers the floating windows too.
  // The API does not tell which window a group is in, so assume another one if there are several.
  const layout = await vscode.commands.executeCommand<Group>('vscode.getEditorLayout');
  if (count(layout) !== vscode.window.tabGroups.all.length) return false;
  const { viewColumn } = preview.panel;
  return viewColumn !== undefined && editor.viewColumn !== undefined && viewColumn < editor.viewColumn;
}

async function open(context: vscode.ExtensionContext, uri: unknown, left: boolean): Promise<void> {
  const editor = findEditor(uri);
  if (!editor || !isMarkdown(editor.document)) {
    void vscode.window.showInformationMessage(vscode.l10n.t('Open a Markdown file first.'));
    return;
  }
  const { selection, document } = editor;
  const reveal: RevealTarget = { start: selection.start.line, end: selection.end.line, highlight: true };
  // The layout commands below act on the focused group.
  await vscode.window.showTextDocument(document, { viewColumn: editor.viewColumn });
  beside = left;
  if (current) {
    if (!left || (await isLeftOf(current, editor))) {
      current.show(document, reveal);
      current.panel.reveal(left ? undefined : vscode.ViewColumn.Active, left);
      return;
    }
    // Moving a webview to another window reloads it anyway, so create it again.
    current.panel.dispose();
  }
  if (left) await vscode.commands.executeCommand('workbench.action.newGroupLeft');
  const panel = vscode.window.createWebviewPanel(
    VIEW_TYPE,
    'Bokuchi',
    { viewColumn: vscode.ViewColumn.Active, preserveFocus: left },
    // Keep the page alive while hidden so diagrams are not rendered again. There is only one panel, so this does not add up.
    { enableScripts: true, enableFindWidget: true, retainContextWhenHidden: true },
  );
  const attached = attach(context, panel, document, reveal);
  if (left) {
    // Links and files opened while the preview has focus must not cover it.
    locked = true;
    await vscode.commands.executeCommand('workbench.action.lockEditorGroup');
    await vscode.commands.executeCommand('workbench.action.focusRightGroup');
  }
  await attached;
}

function enqueueOpen(context: vscode.ExtensionContext, uri: unknown, left: boolean): Promise<void> {
  const result = queue.then(() => open(context, uri, left));
  queue = result.catch(() => {});
  return result;
}

async function showSource(): Promise<void> {
  if (!current) return;
  const uri = current.uri.toString();
  const visible = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri);
  const group = vscode.window.tabGroups.all.find((g) => g.tabs.some((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === uri));
  // An explicit column ignores the lock, so a closed file would cover the preview.
  const fallback = beside ? vscode.ViewColumn.Beside : current.panel.viewColumn;
  await vscode.window.showTextDocument(current.uri, { viewColumn: visible?.viewColumn ?? group?.viewColumn ?? fallback });
}

const GROUP_NAMES = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];

async function openSettings(extensionId: string, fromPreview: boolean): Promise<void> {
  // Antigravity ignores the group lock here, so focus the group next to the preview to keep the preview visible.
  const column = current?.panel.viewColumn;
  const beside = fromPreview && column !== undefined && vscode.window.tabGroups.all.some((g) => g.viewColumn === column + 1);
  if (beside) await vscode.commands.executeCommand(`workbench.action.focus${GROUP_NAMES[column]}EditorGroup`);
  await vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${extensionId}`);
  // The preview sometimes takes the focus back in between, and the settings open on top of it.
  const { viewColumn, activeTab } = vscode.window.tabGroups.activeTabGroup;
  if (beside && viewColumn === column && !(activeTab?.input instanceof vscode.TabInputWebview)) {
    await vscode.commands.executeCommand('workbench.action.moveEditorToNextGroup');
  }
}

/** The last group stays when its tabs close, and so does our lock. A locked empty group would never be used. */
function unlockLastGroup(): void {
  const groups = vscode.window.tabGroups.all;
  if (!locked || current || groups.length !== 1 || groups[0].tabs.length > 0) return;
  locked = false;
  void vscode.commands.executeCommand('workbench.action.unlockEditorGroup');
}

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('bokuchi.openToSide', (uri) => enqueueOpen(context, uri, true)),
    vscode.commands.registerCommand('bokuchi.open', (uri) => enqueueOpen(context, uri, false)),
    vscode.commands.registerCommand('bokuchi.showSource', showSource),
    vscode.commands.registerCommand('bokuchi.openSettings', (fromPreview) =>
      openSettings(context.extension.id, fromPreview === true || current?.panel.active === true),
    ),
    vscode.window.tabGroups.onDidChangeTabs(unlockLastGroup),
    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(panel, state: { uri?: string } | undefined) {
        try {
          if (current || !state?.uri) throw new Error('Nothing to restore');
          locked = true;
          beside = true;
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
