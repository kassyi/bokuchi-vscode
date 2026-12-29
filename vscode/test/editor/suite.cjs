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
  const open = (uri, line) => vscode.commands.executeCommand('vscode.open', uri, { selection: range(line) });
  const claude = async (uri, line) => {
    const editor = await vscode.window.showTextDocument(uri);
    editor.revealRange(range(line), vscode.TextEditorRevealType.InCenter);
    editor.selection = new vscode.Selection(range(line).start, range(line).end);
  };
  const quickOpen = async (text) => {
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
    // Only odd lines hold text. Shift them by an odd number, so that the line below is empty in the old content.
    edit.insert(a, new vscode.Position(0, 0), 'new\n\n\n');
    await vscode.workspace.applyEdit(edit);
    await open(a, 64);
  }, a, 64);
  await vscode.commands.executeCommand('workbench.action.files.revert');

  const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs);
  const previews = tabs.filter((t) => t.input instanceof vscode.TabInputWebview).length;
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
    results.push({ name, ok, ms: Date.now() - started, error, state, text: vscode.window.activeTextEditor?.document.uri.path });
    save(false);
  };
  // tabGroups.all is not sorted by column.
  const groups = () => [...vscode.window.tabGroups.all].sort((x, y) => x.viewColumn - y.viewColumn);
  const isPreview = (tab) => tab?.input instanceof vscode.TabInputWebview;
  const shows = (group, uri) => group?.activeTab?.input?.uri?.toString() === uri.toString();
  /** The preview is directly left of the focused text editor, and there are `total` groups. */
  const leftOf = (uri, total) => () => {
    const at = groups().findIndex((g) => g.isActive);
    return groups().length === total && shows(groups()[at], uri) && at > 0 && isPreview(groups()[at - 1].activeTab);
  };
  const reset = async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.joinAllGroups');
    if (!(await until(() => !api.state() && groups().length === 1 && groups()[0].tabs.length === 0))) throw new Error('could not reset the layout');
  };
  const press = (uri) => vscode.commands.executeCommand('bokuchi.openToSide', uri);

  await check('the preview is left of the text editor', () => {}, leftOf(a, 2));
  await check('pressing the button again keeps the layout', () => press(a), leftOf(a, 2));
  await check('a file opened from the preview does not cover it', async () => {
    await vscode.commands.executeCommand('workbench.action.focusLeftGroup');
    await until(() => isPreview(groups().find((g) => g.isActive)?.activeTab));
    await open(b, 11);
  }, leftOf(b, 2));
  await check('settings do not cover the preview', async () => {
    await vscode.commands.executeCommand('workbench.action.focusLeftGroup');
    await until(() => isPreview(groups().find((g) => g.isActive)?.activeTab));
    // The second time, the settings are already open and no text editor is visible.
    for (let i = 0; i < 2; i++) {
      await vscode.commands.executeCommand('bokuchi.openSettings', true);
      await sleep(700);
      await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
    }
    // The settings are the only tab without an input type.
  }, () => isPreview(groups()[0].activeTab) && groups()[0].tabs.length === 1 && groups()[1].tabs.some((t) => !t.input));
  const images = file('images.md');
  await check('local images are drawn', async () => {
    // The count comes with a reveal, so reveal again until the images have loaded.
    for (let i = 0; i < 15 && !(api.state()?.revealed?.loadedImages === 3); i++) {
      await open(images, i % 2 ? 1 : 9);
      await sleep(300);
    }
  }, () => api.state()?.uri === images.toString() && api.state()?.revealed?.loadedImages === 3);
  const reopened = file('reopened.md');
  const revealed = (uri, line) => api.state()?.uri === uri.toString() && api.state()?.revealed?.uri === uri.toString() && api.state()?.revealed?.line === line - 1;
  await check('a file that was closed and opened again is followed', async () => {
    await reset();
    fs.writeFileSync(reopened.fsPath, 'one\n');
    await open(reopened, 1);
    await press(reopened);
    if (!(await until(leftOf(reopened, 2)))) throw new Error('the preview did not open');
    await vscode.window.tabGroups.close(groups()[1].activeTab);
    const loaded = () => vscode.workspace.textDocuments.find((d) => d.uri.toString() === reopened.toString());
    // VS Code unloads the document. Antigravity keeps it, so there it only has to pick up the new content.
    await until(() => !loaded());
    // Each line exists only in the content of its step, so an outdated preview cannot reveal it.
    fs.writeFileSync(reopened.fsPath, 'one\n\ntwo\n');
    await until(() => !loaded() || loaded().getText().includes('two'));
    await open(reopened, 3);
    if (!(await until(() => revealed(reopened, 3)))) throw new Error('the new content is not shown');
    const edit = new vscode.WorkspaceEdit();
    edit.insert(reopened, new vscode.Position(3, 0), '\nthree\n');
    await vscode.workspace.applyEdit(edit);
    await open(reopened, 5);
    await until(() => revealed(reopened, 5));
    await vscode.commands.executeCommand('workbench.action.files.revert');
  }, () => revealed(reopened, 5));
  await check('closing the preview removes its group', async () => {
    await reset();
    await open(a, 11);
    await press(a);
    await until(leftOf(a, 2));
    await vscode.window.tabGroups.close(groups()[0].activeTab);
  }, () => groups().length === 1 && shows(groups()[0], a));
  await check('no lock is left behind when the preview closes last', async () => {
    await press(a);
    await until(leftOf(a, 2));
    await vscode.window.tabGroups.close(groups()[1].activeTab);
    await until(() => groups().length === 1);
    await vscode.window.tabGroups.close(groups()[0].activeTab);
    await until(() => groups()[0].tabs.length === 0);
    await sleep(300);
    await open(b, 11);
    await until(() => shows(groups().find((g) => g.isActive), b));
  }, () => groups().length === 1 && shows(groups()[0], b));
  await check('a preview in the same place goes back to the text editor', async () => {
    await reset();
    await open(a, 11);
    await vscode.commands.executeCommand('bokuchi.open', a);
    if (!(await until(() => groups().length === 1 && isPreview(groups()[0].activeTab)))) throw new Error('the preview did not open in the same place');
    await vscode.commands.executeCommand('bokuchi.showSource');
  }, () => groups().length === 1 && groups()[0].tabs.length === 2 && shows(groups()[0], a));
  /** Opens the preview of a.md with another file in front of a.md, and goes to the preview. */
  const behind = async () => {
    await reset();
    fs.writeFileSync(file('notes.txt').fsPath, 'notes');
    await open(a, 11);
    await press(a);
    await until(leftOf(a, 2));
    // Otherwise the next file replaces the tab.
    await vscode.commands.executeCommand('workbench.action.keepEditor');
    await open(file('notes.txt'), 1);
    await until(leftOf(file('notes.txt'), 2));
  };
  const source = async () => {
    await vscode.commands.executeCommand('workbench.action.focusLeftGroup');
    await until(() => isPreview(groups().find((g) => g.isActive)?.activeTab));
    await vscode.commands.executeCommand('bokuchi.showSource');
  };
  const besidePreview = () => leftOf(a, 2)() && groups()[0].tabs.length === 1 && groups()[1].tabs.filter((t) => t.input?.uri?.path.endsWith('/a.md')).length === 1;
  await check('the source button goes to a tab behind another one', async () => {
    await behind();
    await source();
  }, besidePreview);
  await check('the source button finds a tab that is not next to the preview', async () => {
    await behind();
    await vscode.commands.executeCommand('workbench.action.newGroupLeft');
    // The preview does not follow a file that is not Markdown.
    fs.writeFileSync(file('between.txt').fsPath, 'between');
    await open(file('between.txt'), 1);
    if (!(await until(() => groups().length === 3 && shows(groups()[1], file('between.txt'))))) throw new Error('could not prepare the layout');
    await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
    if (!(await until(() => isPreview(groups().find((g) => g.isActive)?.activeTab)))) throw new Error('the preview is not focused');
    await vscode.commands.executeCommand('bokuchi.showSource');
  }, () => groups().length === 3 && groups()[2].isActive && shows(groups()[2], a) && groups()[1].tabs.length === 1);
  await check('the source button opens a closed file in the same place', async () => {
    await reset();
    await open(a, 11);
    await press(a);
    await until(leftOf(a, 2));
    await vscode.window.tabGroups.close(groups()[0].activeTab);
    await until(() => groups().length === 1 && !api.state());
    await vscode.commands.executeCommand('bokuchi.open', a);
    if (!(await until(() => isPreview(groups()[0].activeTab)))) throw new Error('the preview did not open in the same place');
    await vscode.window.tabGroups.close(groups()[0].tabs.find((t) => t.input?.uri));
    await until(() => groups()[0].tabs.length === 1);
    await vscode.commands.executeCommand('bokuchi.showSource');
  }, () => groups().length === 1 && groups()[0].tabs.length === 2 && shows(groups()[0], a));
  await check('the source button opens a closed file beside the preview', async () => {
    await behind();
    await vscode.window.tabGroups.close(groups()[1].tabs.find((t) => t.input?.uri?.path.endsWith('/a.md')));
    await source();
  }, besidePreview);
  await check('a preview on the right moves to the left', async () => {
    await reset();
    await open(a, 11);
    await vscode.commands.executeCommand('bokuchi.open', a);
    await vscode.commands.executeCommand('workbench.action.moveEditorToRightGroup');
    await until(() => isPreview(groups()[1]?.activeTab) && vscode.window.visibleTextEditors.length === 1);
    await press(a);
  }, leftOf(a, 2));
  await check('the button of an inactive group opens its own file', async () => {
    await reset();
    await open(a, 11);
    await vscode.window.showTextDocument(b, { viewColumn: vscode.ViewColumn.Beside });
    await press(a);
  }, () => leftOf(a, 3)() && api.state()?.uri === a.toString());

  // Connecting makes every window report the focus, so this check comes last and sets the focus itself.
  let windows = [];
  const placed = () => windows.some((w) => w.length === 2 && w[0] === 'locked Bokuchi: b.md' && w[1] === 'b.md');
  await check('the preview moves to the floating window of the text editor while no window has the focus', async () => {
    const browser = await require('playwright-core').chromium.connectOverCDP(`http://127.0.0.1:${process.env.BOKUCHI_PORT}`);
    const pages = () => browser.contexts().flatMap((c) => c.pages());
    const focus = (target) => Promise.all(pages().map((p) => p.evaluate((on) => { document.hasFocus = () => on; }, p === target)));
    /** Reads the groups of each window from the page, because the API does not tell the window of a group. */
    const read = async () => {
      windows = await Promise.all(pages().map((p) => p.evaluate(() => [...document.querySelectorAll('.editor-group-container')].map((g) =>
        `${g.classList.contains('locked') ? 'locked ' : ''}${[...g.querySelectorAll('.tab .label-name')].map((t) => t.textContent)}`))));
    };
    try {
      await focus(pages()[0]);
      await reset();
      await open(a, 11);
      await press(a);
      await open(b, 21);
      await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
      await until(() => groups().length === 3);
      await sleep(500);
      await read();
      const floating = pages()[windows.findIndex((w) => w.length === 1 && w[0] === 'b.md')];
      if (!floating) throw new Error('the text editor did not move to a new window');
      await focus(undefined);
      await floating.locator('.editor-actions a.action-label[aria-label*="Bokuchi"]').first().click();
      for (let i = 0; i < 50 && !(placed() && groups().flatMap((g) => g.tabs).filter(isPreview).length === 1); i++) {
        await sleep(100);
        await read();
      }
    } finally {
      await browser.close();
    }
  }, () => placed() && groups().flatMap((g) => g.tabs).filter(isPreview).length === 1 && api.state()?.uri === b.toString() && api.state()?.revealed?.line === 20);
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');

  results.push({ name: 'only one preview is open', ok: previews === 1, ms: 0, state: previews });
  save(true);
};
