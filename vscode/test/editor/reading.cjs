/* eslint-disable */
// Tests of the reading window. They need an editor without leftover floating windows, so they run on their own.
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

exports.run = async () => {
  const results = [];
  const save = (done) => fs.writeFileSync(process.env.BOKUCHI_RESULT, JSON.stringify({ version: vscode.version, done, results }));
  const api = await vscode.extensions.getExtension('kassyi.bokuchi-vscode').activate();
  const file = (name) => vscode.Uri.file(path.join(process.env.BOKUCHI_FIXTURES, name));
  const range = (line) => new vscode.Range(line - 1, 0, line - 1, 0);
  const until = async (check) => {
    for (const end = Date.now() + 4000; Date.now() < end; await sleep(20)) if (check()) return true;
    return false;
  };
  // tabGroups.all is not sorted by column.
  const groups = () => [...vscode.window.tabGroups.all].sort((x, y) => x.viewColumn - y.viewColumn);
  const check = async (name, action, test) => {
    const started = Date.now();
    let ok = false;
    let error;
    try {
      await action();
      ok = await until(test);
    } catch (e) {
      error = String(e);
    }
    const state = groups().map((g) => `${g.viewColumn}${g.isActive ? '*' : ''}: ${g.tabs.map((t) => t.label)}`);
    results.push({ name, ok, ms: Date.now() - started, error, state, text: JSON.stringify([api.state()?.revealed, api.state()?.target]) });
    save(false);
  };
  const isPreview = (tab) => tab?.input instanceof vscode.TabInputWebview && tab.input.viewType.includes('bokuchi.preview');
  const shows = (group, uri) => group?.activeTab?.input?.uri?.toString() === uri.toString();
  const revealed = (uri, line) => {
    const s = api.state();
    // A link to a line also highlights it. Selecting line 1 changes nothing, so no event reports it.
    const highlighted = line === 1 || (s?.target?.start === line - 1 && s.target.highlight);
    return s?.uri === uri.toString() && s.revealed?.uri === s.uri && s.revealed.line === line - 1 && highlighted;
  };
  /** Number of groups in the focused window. */
  const inWindow = async () => {
    const count = (g) => (g.groups ? g.groups.reduce((n, c) => n + count(c), 0) : 1);
    return count(await vscode.commands.executeCommand('vscode.getEditorLayout'));
  };
  const a = file('a.md');
  const b = file('b.md');
  const reopened = file('reopened.md');
  fs.writeFileSync(reopened.fsPath, 'one\n');
  fs.writeFileSync(file('notes.txt').fsPath, 'notes');

  // Reading window. The chats stand in for the Claude Code tabs, which have the same view type.
  const isText = (t) => t.input instanceof vscode.TabInputText;
  const chats = [];
  const reader = () => groups().find((g) => g.viewColumn === api.state()?.column);
  /** Only the preview is in the reading window, and no text tab is left among the chats. */
  const read = (uri, line, total) => () =>
    revealed(uri, line) && groups().length === total && isPreview(reader()?.activeTab) && reader().tabs.length === 1 &&
    !groups().some((g) => g.viewColumn > 1 && g.tabs.some(isText));
  await check('the reading window opens as a window of its own', async () => {
    await vscode.window.showTextDocument(file('notes.txt'));
    await vscode.commands.executeCommand('workbench.action.keepEditor');
    for (let i = 0; i < 3; i++) {
      chats.push(vscode.window.createWebviewPanel('claudeVSCodePanel', `chat${i}`, vscode.ViewColumn.Beside));
      await until(() => groups().length === i + 2 && groups().find((g) => g.isActive)?.activeTab?.label === `chat${i}`);
    }
    await vscode.commands.executeCommand('bokuchi.openReadingWindow');
    await until(() => groups().length === 5 && reader());
    // The command describes the focused window, and the focus can take a moment to arrive.
    let count = await inWindow();
    for (let i = 0; i < 20 && count !== 1; i++) {
      await sleep(100);
      count = await inWindow();
    }
    if (count !== 1) throw new Error('the reading window shares a window with other groups');
  }, () => groups().length === 5 && reader()?.viewColumn === 5 && isPreview(reader().activeTab));
  const claudeIn = async (uri, line, viewColumn) => {
    const editor = await vscode.window.showTextDocument(uri, { viewColumn });
    editor.selection = new vscode.Selection(range(line).start, range(line).end);
  };
  for (const [i, uri] of [a, b, a].entries()) {
    const line = 21 + 10 * i;
    await check(`a link opened over chat${i} moves to the reading window`, () => claudeIn(uri, line, chats[i].viewColumn), read(uri, line, 5));
  }
  for (const [name, panelColumn, uri, line] of [
    ['a chat', () => chats[1].viewColumn, b, 61],
    ['the preview', () => api.state().column, a, 61],
  ]) {
    await check(`a link opened in a new column next to ${name} moves too`, async () => {
      // Opening a file in the group first gives it the focus. reveal() does not do that reliably across windows.
      await vscode.window.showTextDocument(file('notes.txt'), { viewColumn: panelColumn(), preview: false });
      await claudeIn(uri, line, vscode.ViewColumn.Beside);
      const extra = groups().slice(1).flatMap((g) => g.tabs).filter((t) => t.label === 'notes.txt');
      await vscode.window.tabGroups.close(extra, true);
    }, read(uri, line, 5));
  }
  await check('a link opened over the preview does not cover it', () => claudeIn(a, 71, api.state().column), read(a, 71, 5));
  await check('the reading window is still found after a chat closes', async () => {
    chats.shift().dispose();
    await until(() => groups().length === 4);
    await claudeIn(b, 31, chats[0].viewColumn);
  }, read(b, 31, 4));
  let before = 0;
  for (const [name, uri, line] of [
    ['the same line in another file', a, 51],
    ['another file in between', b, 31],
    ['the same line again after that', a, 51],
    ['the same line twice in a row', a, 51],
  ]) {
    await check(`${name} is highlighted, although the cursor was there before`, async () => {
      before = api.state().highlights;
      await claudeIn(uri, line, chats[0].viewColumn);
    }, () => read(uri, line, 4)() && api.state().highlights > before);
  }
  await check('a link without a line starts at the top', async () => {
    await vscode.window.showTextDocument(b, { viewColumn: chats[0].viewColumn });
  }, () => read(b, 1, 4)() && !api.state().target?.highlight);
  /** Opens a link whose lines are selected only after its tab was closed. */
  const lateLink = async (selection, ms, meanwhile) => {
    before = api.state().highlights;
    const editor = await vscode.window.showTextDocument(b, { viewColumn: chats[0].viewColumn });
    if (!(await until(() => !groups().some((g) => g.viewColumn > 1 && g.tabs.some(isText))))) throw new Error('the tab was not closed');
    await sleep(ms);
    await meanwhile?.();
    editor.selection = selection;
  };
  const line = (n) => new vscode.Selection(range(n).start, range(n).end);
  for (const [name, selection, ms] of [
    ['a line selected just after the tab closed', line(41), 0],
    ['a line selected 1.5 s after the tab closed', line(21), 1500],
    ['a late line', line(51), 100],
    ['the same late line again', line(51), 100],
    ['a late range from line 1', new vscode.Selection(0, 0, 4, 0), 100],
  ]) {
    await check(`${name} is highlighted`, () => lateLink(selection, ms), () => read(b, selection.start.line + 1, 4)() && api.state().highlights > before && api.state().target.start === selection.start.line);
  }
  await check('a late line does not undo a switch to another file', async () => {
    await vscode.window.showTextDocument(a, { viewColumn: 1, preview: false });
    await sleep(600);
    await lateLink(line(41), 500, async () => {
      // The button at the top right of the file in the main window.
      await vscode.commands.executeCommand('bokuchi.openToSide', a);
      if (!(await until(() => api.state().uri === a.toString()))) throw new Error('the preview did not switch');
    });
    await sleep(500);
  }, () => api.state().uri === a.toString());
  await vscode.window.tabGroups.close(groups()[0].tabs.filter((t) => t.label === 'a.md'));
  const settings = () => groups().flatMap((g) => g.tabs).filter((t) => /Settings|設定/.test(t.label));
  await check('the settings do not cover the reading window', async () => {
    await vscode.commands.executeCommand('bokuchi.openSettings', true);
    if (!(await until(() => settings().length > 0))) throw new Error('the settings did not open');
    await sleep(500);
    // Again while they are open.
    await vscode.commands.executeCommand('bokuchi.openSettings', true);
    await sleep(500);
    // They open next to the preview only if it has the focus, as after a real click. Here it does not always get it.
  }, () => isPreview(reader()?.activeTab) && settings().length > 0);
  await vscode.window.tabGroups.close(settings());
  await until(() => groups().length === 4);
  await check('a change on disk is shown although no tab is open', async () => {
    await claudeIn(reopened, 1, chats[0].viewColumn);
    if (!(await until(read(reopened, 1, 4)))) throw new Error('the file did not open');
    await sleep(500);
    fs.writeFileSync(reopened.fsPath, Array.from({ length: 40 }, (_, i) => `line ${i + 1}\n`).join('\n'));
  }, () => api.state()?.content.includes('line 40'));
  await check('the source button shows the file in the reading window', async () => {
    await vscode.commands.executeCommand('bokuchi.showSource');
    await sleep(600);
  }, () => shows(reader(), reopened) && reader().tabs.length === 2);
  await check('files in the main window stay there', async () => {
    await claudeIn(a, 11, 1);
    await sleep(600);
    // The source covers the preview, and a hidden page may scroll only when it is shown again.
    await vscode.window.tabGroups.close(reader().tabs.filter(isText));
  }, () => shows(groups()[0], a) && isPreview(reader()?.activeTab) && revealed(a, 11));
  await check('a file open in the main window does not take over the preview', async () => {
    // Closing the tab of the link makes that file the active editor.
    await claudeIn(b, 11, chats[0].viewColumn);
    await sleep(1000);
  }, () => shows(groups()[0], a) && revealed(b, 11));
  await check('the newer of two links wins, although the older one has no line', async () => {
    await vscode.window.showTextDocument(a, { viewColumn: chats[0].viewColumn });
    await sleep(80);
    await claudeIn(b, 31, chats[1].viewColumn);
    await sleep(1000);
  }, read(b, 31, 4));
  await check('a file opened in a column that was already there is not closed', async () => {
    await vscode.window.showTextDocument(file('notes.txt'), { viewColumn: chats[1].viewColumn });
    await vscode.commands.executeCommand('workbench.action.newGroupRight');
    await sleep(1800);
    await vscode.window.showTextDocument(b, { viewColumn: vscode.window.tabGroups.activeTabGroup.viewColumn });
    await sleep(1000);
  }, () => groups().slice(1).some((g) => g.tabs.length === 1 && shows(g, b)));
  await check('a link does not close a copy in another column', async () => {
    await claudeIn(b, 41, chats[0].viewColumn);
    await sleep(1000);
  }, () => revealed(b, 41) && groups().slice(1).filter((g) => g.tabs.some((t) => t.label === 'b.md')).length === 1);
  await vscode.window.tabGroups.close(groups().slice(1).flatMap((g) => g.tabs).filter(isText));
  await until(() => groups().length === 4);
  const kept = file('images.md');
  const chatGroup = () => groups().find((g) => g.tabs.some((t) => t.label === 'chat1'));
  const stays = () => chatGroup()?.tabs.some((t) => t.input?.uri?.toString() === kept.toString() && !t.isPreview);
  await check('a file opened to stay is not closed', async () => {
    await vscode.commands.executeCommand('vscode.open', kept, { viewColumn: chatGroup().viewColumn, preview: false });
    await sleep(1000);
  }, stays);
  await check('a file is not closed when a second click keeps it open', async () => {
    await vscode.window.tabGroups.close(chatGroup().tabs.filter(isText));
    await sleep(300);
    await vscode.commands.executeCommand('vscode.open', kept, { viewColumn: chatGroup().viewColumn });
    await sleep(100);
    // The Explorer does the same on the second click.
    await vscode.commands.executeCommand('vscode.open', kept, { viewColumn: chatGroup().viewColumn, preview: false });
    await sleep(1000);
  }, stays);
  await check('nothing moves after the reading window is closed', async () => {
    await vscode.window.tabGroups.close(groups().at(-1).tabs);
    if (!(await until(() => !api.state()))) throw new Error('the preview is still open');
    await claudeIn(b, 11, chats[0].viewColumn);
    await sleep(600);
  }, () => groups().some((g) => g.tabs.some((t) => t.label === 'chat1') && shows(g, b)));
  save(true);
};
