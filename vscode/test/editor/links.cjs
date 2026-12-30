/* eslint-disable */
// Tests of `bokuchi.catchChatLinks`, with an extension that stands in for Claude Code.
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

exports.run = async () => {
  const results = [];
  const save = (done) => fs.writeFileSync(process.env.BOKUCHI_RESULT, JSON.stringify({ version: vscode.version, done, results }));
  const api = await vscode.extensions.getExtension('kassyi.bokuchi-vscode').activate();
  const { openLink } = await vscode.extensions.getExtension('anthropic.claude-code').activate();
  const file = (name) => vscode.Uri.file(path.join(process.env.BOKUCHI_FIXTURES, name));
  const until = async (check) => {
    for (const end = Date.now() + 4000; Date.now() < end; await sleep(20)) if (check()) return true;
    return false;
  };
  const groups = () => [...vscode.window.tabGroups.all].sort((x, y) => x.viewColumn - y.viewColumn);
  const isText = (tab) => tab.input instanceof vscode.TabInputText;
  const texts = () => groups().flatMap((g) => g.tabs).filter(isText);
  /** Text tabs that opened, even if only for a moment. */
  let opened = [];
  vscode.window.tabGroups.onDidChangeTabs((e) => opened.push(...e.opened.filter(isText).map((t) => t.label)));
  const check = async (name, action, test) => {
    const started = Date.now();
    let ok = false;
    let error;
    opened = [];
    try {
      await action();
      ok = (await until(test)) && (await sleep(400), test());
    } catch (e) {
      error = String(e);
    }
    const state = groups().map((g) => `${g.viewColumn}${g.isActive ? '*' : ''}: ${g.tabs.map((t) => t.label)}`);
    results.push({ name, ok, ms: Date.now() - started, error, state, text: JSON.stringify([api.state()?.uri, api.state()?.revealed, api.state()?.target, opened]) });
    save(false);
  };
  const shown = (uri, start, end, highlight) => {
    const s = api.state();
    return s?.uri === uri.toString() && s.revealed?.uri === s.uri && s.revealed.line === start - 1 &&
      s.target.start === start - 1 && s.target.end === end - 1 && s.target.highlight === highlight;
  };
  const caught = (...args) => () => shown(...args) && opened.length === 0;
  const catchLinks = (on) => vscode.workspace.getConfiguration('bokuchi').update('catchChatLinks', on, vscode.ConfigurationTarget.Global);
  const a = file('a.md');
  const b = file('b.md');
  const changed = file('changed.md');
  fs.writeFileSync(changed.fsPath, 'one\n');

  await catchLinks(true);
  await vscode.window.showTextDocument(a, { preview: false });
  const chat = vscode.window.createWebviewPanel('claudeVSCodePanel', 'chat', vscode.ViewColumn.Beside);
  await sleep(500);
  await vscode.commands.executeCommand('bokuchi.openReadingWindow');
  await until(() => api.state()?.column === 3);
  await sleep(1000);

  await check('a link to a line opens no text editor', () => openLink(b, { start: 21 }), caught(b, 21, 21, true));
  await check('another line in the same file', () => openLink(b, { start: 41 }), caught(b, 41, 41, true));
  await check('a link to a range', () => openLink(a, { start: 11, end: 13 }), caught(a, 11, 13, true));
  await check('a link without a line starts at the top', () => openLink(b), caught(b, 1, 1, false));
  await check('a link to line 1 highlights it', () => openLink(a, { start: 1 }), caught(a, 1, 1, true));
  await check('the last of several links wins', async () => {
    void openLink(a, { start: 21 });
    void openLink(b);
    await openLink(a, { start: 31 });
  }, caught(a, 31, 31, true));
  await check('a change on disk is shown', async () => {
    await openLink(changed);
    if (!(await until(caught(changed, 1, 1, false)))) throw new Error('the file did not open');
    fs.writeFileSync(changed.fsPath, 'one\n\ntwo\n');
  }, () => api.state()?.content.includes('two') && opened.length === 0);
  let error;
  await check('a missing file is still reported', async () => {
    error = await openLink(file('missing.md'), { start: 2 });
  }, () => Boolean(error) && api.state()?.uri === changed.toString() && opened.length === 0);
  await check('a file that is not Markdown opens as usual', async () => {
    fs.writeFileSync(file('code.txt').fsPath, 'x\ny\n');
    await openLink(file('code.txt'), { start: 2 });
  }, () => opened.includes('code.txt') && api.state()?.uri === changed.toString());
  await check('a link opened to stay is left alone', async () => {
    chat.reveal();
    await sleep(500);
    await openLink(b, { pinned: true });
    await sleep(800);
  }, () => texts().some((t) => t.label === 'b.md'));
  await check('a file from the Explorer stays open among the chats', async () => {
    await vscode.window.tabGroups.close(texts().filter((t) => t.group.viewColumn > 1));
    await sleep(300);
    await vscode.commands.executeCommand('vscode.open', file('images.md'), { viewColumn: chat.viewColumn });
    await sleep(1000);
  }, () => texts().some((t) => t.label === 'images.md' && t.isPreview));
  await check('without the setting, the tab is moved instead', async () => {
    await vscode.window.tabGroups.close(texts().filter((t) => t.group.viewColumn > 1));
    await catchLinks(false);
    chat.reveal();
    await sleep(500);
    await openLink(b, { start: 31 });
  }, () => shown(b, 31, 31, true) && opened.includes('b.md') && !texts().some((t) => t.group.viewColumn > 1));
  await check('links open as usual after the reading window is closed', async () => {
    await catchLinks(true);
    await sleep(300);
    await vscode.window.tabGroups.close(groups().at(-1).tabs);
    if (!(await until(() => !api.state()))) throw new Error('the preview is still open');
    await openLink(b, { start: 11 });
  }, () => texts().some((t) => t.label === 'b.md') && vscode.window.activeTextEditor?.selection.start.line === 10);
  save(true);
};
