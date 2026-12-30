/* eslint-disable */
// Scroll sync in a real editor, with real mouse wheel events sent over CDP.
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

exports.run = async () => {
  const results = [];
  const save = (done) => fs.writeFileSync(process.env.BOKUCHI_RESULT, JSON.stringify({ version: vscode.version, done, results }));
  const api = await vscode.extensions.getExtension('kassyi.bokuchi-vscode').activate();
  const until = async (check, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(5)) if (await check()) return true;
    return false;
  };
  const check = async (name, action) => {
    const started = Date.now();
    let error;
    let state;
    try {
      state = await action();
    } catch (e) {
      error = String(e?.stack ?? e);
    }
    results.push({ name, ok: !error, ms: Date.now() - started, error, state });
    save(false);
  };
  const assert = (ok, message) => {
    if (!ok) throw new Error(message);
  };

  // Blocks of different heights, so that a percentage would not be good enough.
  const uri = vscode.Uri.file(path.join(process.env.BOKUCHI_FIXTURES, 'long.md'));
  const source = [];
  for (let i = 0; source.length < 600; i++) {
    source.push(`## part ${i}`, '', 'text '.repeat(i % 3 ? 5 : 200), '', '```ts', ...Array.from({ length: 12 }, (_, n) => `const v${n} = ${i};`), '```', '');
  }
  fs.writeFileSync(uri.fsPath, source.join('\n'));
  const editor = () => vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
  const topLine = () => editor()?.visibleRanges[0]?.start.line;
  const browser = await require('playwright-core').chromium.connectOverCDP(`http://127.0.0.1:${process.env.BOKUCHI_PORT}`);
  const page = browser.contexts().flatMap((c) => c.pages())[0];
  let frame;
  /** The source line at the top of the preview, read from the page itself. */
  const previewLine = () =>
    frame.evaluate(() => {
      const preview = document.querySelector('.markdown-preview');
      const top = preview.parentElement.getBoundingClientRect().top;
      let line = 0;
      for (const e of preview.querySelectorAll('[data-src-line]')) if (e.getBoundingClientRect().top <= top + 1) line = Number(e.dataset.srcLine);
      return line;
    });
  const block = (line) => {
    let i = line;
    while (i > 0 && !(source[i] && (source[i].startsWith('## ') || source[i].startsWith('text') || source[i] === '```ts'))) i--;
    return i;
  };
  const aligned = async () => Math.abs((await previewLine()) - block(topLine())) <= 3;
  const wheel = async (target, dy, times) => {
    const box = await (await target()).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < times; i++) {
      await page.mouse.wheel(0, dy);
      await sleep(16);
    }
  };
  const TEXT = () => page.locator('.editor-instance .monaco-editor').first();
  /** Other extensions have webviews too, so start from the frame of the preview. */
  const PREVIEW = () => {
    let outer = frame;
    while (outer.parentFrame() !== page.mainFrame()) outer = outer.parentFrame();
    return outer.frameElement();
  };

  try {
    await check('the preview opens', async () => {
      await vscode.window.showTextDocument(uri);
      await vscode.commands.executeCommand('bokuchi.openToSide', uri);
      assert(await until(() => api.state()?.revealed?.uri === uri.toString()), 'not shown');
      const ready = await until(async () => {
        for (const f of page.frames()) if (await f.locator('.markdown-preview [data-src-line]').count().catch(() => 0)) frame = f;
        return Boolean(frame);
      });
      assert(ready, `no frame: ${page.frames().map((f) => f.url())}`);
      await sleep(500);
    });
    await check('the preview follows the wheel in the text editor', async () => {
      const before = api.state().scrolls;
      await wheel(TEXT, 200, 30);
      const stopped = Date.now();
      assert(await until(async () => topLine() > 30 && (await aligned())), `editor ${topLine()}, preview ${await previewLine()}`);
      const ms = Date.now() - stopped;
      const after = api.state().scrolls;
      assert(after.toPreview > before.toPreview, 'nothing was sent');
      assert(after.toEditor === before.toEditor, 'the preview scrolled the text editor back');
      return { ms, line: topLine() };
    });
    await check('the text editor follows the wheel in the preview', async () => {
      const before = api.state().scrolls;
      const from = topLine();
      await wheel(PREVIEW, 200, 30);
      assert(await until(async () => topLine() > from + 20 && (await aligned())), `editor ${topLine()}, preview ${await previewLine()}`);
      await sleep(600);
      const after = api.state().scrolls;
      assert(await aligned(), `not aligned at the end: editor ${topLine()}, preview ${await previewLine()}`);
      assert(after.toEditor > before.toEditor, 'nothing was sent');
      assert(after.toPreview === before.toPreview, 'the text editor scrolled the preview back');
      return { line: topLine() };
    });
    await check('the preview follows at once when the other side takes over', async () => {
      await wheel(PREVIEW, 200, 5);
      await wheel(TEXT, -200, 25);
      await sleep(300);
      assert(await aligned(), `editor ${topLine()}, preview ${await previewLine()}`);
      return { line: topLine() };
    });
    await check('scrolling one side alone when the settings are off', async () => {
      const config = vscode.workspace.getConfiguration('bokuchi');
      try {
        await config.update('scrollPreviewWithEditor', false, true);
        await config.update('scrollEditorWithPreview', false, true);
        await sleep(300);
        const preview = await previewLine();
        await wheel(TEXT, 200, 10);
        await sleep(400);
        assert((await previewLine()) === preview, 'the preview moved');
        const text = topLine();
        await wheel(PREVIEW, -200, 10);
        await sleep(400);
        assert(topLine() === text, 'the text editor moved');
        assert((await previewLine()) !== preview, 'the preview did not scroll');
      } finally {
        await config.update('scrollPreviewWithEditor', undefined, true);
        await config.update('scrollEditorWithPreview', undefined, true);
      }
    });
    await check('smooth scrolling of the text editor does not scroll the preview back', async () => {
      const config = vscode.workspace.getConfiguration('editor');
      try {
        await config.update('smoothScrolling', true, true);
        await wheel(TEXT, 200, 2);
        await sleep(600);
        const before = api.state().scrolls;
        await wheel(PREVIEW, 200, 15);
        await sleep(800);
        const after = api.state().scrolls;
        assert(after.toEditor > before.toEditor, 'nothing was sent');
        assert(after.toPreview === before.toPreview, 'the text editor scrolled the preview back');
        assert(await aligned(), `editor ${topLine()}, preview ${await previewLine()}`);
      } finally {
        await config.update('smoothScrolling', undefined, true);
      }
    });
    await check('a link is highlighted inside the view', async () => {
      const selection = new vscode.Range(400, 0, 400, 0);
      await vscode.commands.executeCommand('vscode.open', uri, { selection });
      assert(await until(() => api.state().target?.start === 400), 'not revealed');
      await sleep(700);
      const seen = await frame.evaluate(() => {
        const m = document.querySelector('.bk-reveal')?.getBoundingClientRect();
        return m && { top: m.top, bottom: m.bottom, height: innerHeight };
      });
      assert(seen && seen.top >= 0 && seen.bottom <= seen.height, JSON.stringify(seen));
      return seen;
    });
    await check('another file opens where it was left', async () => {
      await wheel(TEXT, -200, 8);
      await sleep(300);
      await vscode.commands.executeCommand('workbench.action.keepEditor');
      await vscode.window.showTextDocument(vscode.Uri.file(path.join(process.env.BOKUCHI_FIXTURES, 'a.md')));
      assert(await until(() => api.state().uri.endsWith('/a.md')), 'a.md is not shown');
      await sleep(500);
      await vscode.window.showTextDocument(uri);
      assert(await until(async () => api.state().uri === uri.toString() && api.state().revealed.uri === uri.toString() && (await aligned())), `editor ${topLine()}, preview ${await previewLine()}`);
      return { line: topLine() };
    });
  } finally {
    await browser.close();
  }
  save(true);
};
