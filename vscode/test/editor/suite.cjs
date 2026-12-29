/* eslint-disable */
// Runs inside a real editor. Includes the sequence of API calls that Claude Code links make.
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

exports.run = async () => {
  const results = [];
  const save = (done) => fs.writeFileSync(process.env.BOKUCHI_RESULT, JSON.stringify({ version: vscode.version, done, results }));
  const extension = vscode.extensions.getExtension('kassyi.bokuchi-vscode');
  const api = await extension.activate();
  const file = (name) => vscode.Uri.file(path.join(process.env.BOKUCHI_FIXTURES, name));

  /** Waits until the state matches instead of sleeping for a fixed time. */
  const until = async (check) => {
    for (const end = Date.now() + 8000; Date.now() < end; await sleep(20)) if (check()) return true;
    return false;
  };
  const step = async (name, action, uri, line) => {
    const started = Date.now();
    let ok = false;
    let error;
    try {
      await action();
      ok = await until(() => {
        const s = api.state();
        return s && s.uri === uri.toString() && s.revealed && s.revealed.uri === s.uri && s.revealed.line === line - 1;
      });
    } catch (e) {
      error = String(e);
    }
    results.push({ name, ok, ms: Date.now() - started, error, state: api.state(), text: vscode.window.activeTextEditor?.document.uri.path });
    save(false);
  };
  const range = (line) => new vscode.Range(line - 1, 0, line - 1, 0);
  const open = (uri, line) => vscode.commands.executeCommand('vscode.open', uri, { selection: range(line), viewColumn: 1 });
  const claude = async (uri, line) => {
    const editor = await vscode.window.showTextDocument(uri, { viewColumn: 1 });
    editor.revealRange(range(line), vscode.TextEditorRevealType.InCenter);
    editor.selection = new vscode.Selection(range(line).start, range(line).end);
  };
  const quickOpen = async (text) => {
    await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
    // Loading time varies, so keep accepting until the expected file opens.
    const name = `/${text.split(':')[0]}`;
    const opened = () => vscode.window.activeTextEditor?.document.uri.path.endsWith(name);
    for (let round = 0; round < 3 && !opened(); round++) {
      await vscode.commands.executeCommand('workbench.action.quickOpen', text);
      for (let i = 0; i < 10 && !opened(); i++) {
        await sleep(200);
        await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
      }
    }
  };
  const a = file('a.md');
  const b = file('b.md');

  await step('the button opens the preview at the cursor line', async () => {
    await open(a, 51);
    await vscode.commands.executeCommand('bokuchi.openToSide');
  }, a, 51);
  await step('another line in the same file', () => open(a, 11), a, 11);
  await step('a line in another file', () => open(b, 81), b, 81);
  await step('Claude Code link (another file)', () => claude(a, 71), a, 71);
  await step('Claude Code link (same file)', () => claude(a, 21), a, 21);
  await step('Quick Open', () => quickOpen('b.md:31'), b, 31);
  await step('Quick Open (file in history)', () => quickOpen('a.md:41'), a, 41);
  await step('a line after an edit', async () => {
    const edit = new vscode.WorkspaceEdit();
    edit.insert(a, new vscode.Position(0, 0), 'new\n\n');
    await vscode.workspace.applyEdit(edit);
    await open(a, 63);
  }, a, 63);
  await vscode.commands.executeCommand('workbench.action.files.revert');

  const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs);
  const previews = tabs.filter((t) => t.input instanceof vscode.TabInputWebview).length;
  results.push({ name: 'only one preview is open', ok: previews === 1, ms: 0, state: previews });
  save(true);
};
