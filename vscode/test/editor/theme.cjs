/* eslint-disable */
// The background of the preview in a real editor, sampled in every frame while the page opens.
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const DARK = 'rgb(13, 17, 23)';
const DARCULA = 'rgb(43, 43, 43)';
const WHITE = 'rgb(255, 255, 255)';

exports.run = async () => {
  const results = [];
  await vscode.extensions.getExtension('kassyi.bokuchi-vscode').activate();
  const uri = vscode.Uri.file(path.join(process.env.BOKUCHI_FIXTURES, 'a.md'));
  const browser = await require('playwright-core').chromium.connectOverCDP(`http://127.0.0.1:${process.env.BOKUCHI_PORT}`);
  const context = browser.contexts()[0];
  // Sample from the outer frame of the webview, because VS Code replaces the document of the inner one.
  await context.addInitScript(() => {
    const colors = [];
    window.bokuchiColors = colors;
    const sample = () => {
      const page = document.getElementById('active-frame')?.contentDocument;
      const color = page?.body && getComputedStyle(page.body).backgroundColor;
      // Transparent before the style sheet is there. The group behind shows through then.
      if (color && color !== 'rgba(0, 0, 0, 0)' && color !== colors.at(-1)) colors.push(color);
      requestAnimationFrame(sample);
    };
    sample();
  });
  /** The colors of the preview page, once it shows the document. */
  const colors = async () => {
    for (const end = Date.now() + 8000; Date.now() < end; await sleep(50)) {
      for (const frame of context.pages().flatMap((p) => p.frames())) {
        const found = await frame.evaluate(() => Boolean(document.querySelector('.markdown-preview [data-src-line]'))).catch(() => false);
        if (found) {
          await sleep(300);
          const editor = await frame.evaluate(() => {
            const probe = document.createElement('div');
            probe.style.color = 'var(--vscode-editor-background)';
            document.body.append(probe);
            const { color } = getComputedStyle(probe);
            probe.remove();
            return color;
          });
          const seen = await frame.parentFrame().evaluate(() => window.bokuchiColors);
          // The page may have the background of the editor first. That is what the group shows before the page is there.
          return seen[0] === editor && seen.length > 1 ? seen.slice(1) : seen;
        }
      }
    }
    throw new Error('the preview is not shown');
  };
  const set = async (section, key, value) => {
    await vscode.workspace.getConfiguration(section).update(key, value, vscode.ConfigurationTarget.Global);
  };
  const editorTheme = async (dark) => {
    const kind = dark ? vscode.ColorThemeKind.Dark : vscode.ColorThemeKind.Light;
    await set('workbench', 'colorTheme', dark ? 'Default Dark Modern' : 'Default Light Modern');
    for (const end = Date.now() + 5000; vscode.window.activeColorTheme.kind !== kind; await sleep(20)) if (Date.now() > end) throw new Error('the editor theme did not change');
  };
  const open = async () => {
    await vscode.window.showTextDocument(uri);
    await vscode.commands.executeCommand('bokuchi.openToSide', uri);
  };
  const move = async () => {
    const pages = context.pages().length;
    await vscode.commands.executeCommand('bokuchi.open', uri);
    await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
    for (const end = Date.now() + 5000; context.pages().length === pages; await sleep(20)) if (Date.now() > end) throw new Error('no new window');
  };
  const check = async (name, expected, action) => {
    const started = Date.now();
    let error;
    try {
      const seen = await action();
      if (JSON.stringify(seen) !== JSON.stringify([expected])) error = `expected only ${expected}, got ${seen}`;
    } catch (e) {
      error = String(e);
    }
    results.push({ name, ok: !error, ms: Date.now() - started, error });
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await set('bokuchi', 'theme', undefined);
    await sleep(200);
  };

  try {
    await editorTheme(true);
    await check('auto is dark from the start in a dark editor', DARK, async () => (await open(), colors()));
    await editorTheme(false);
    await check('auto is light from the start in a light editor', WHITE, async () => (await open(), colors()));
    await check('a dark preview theme replaces only the background of a light editor', DARCULA, async () => (await set('bokuchi', 'theme', 'darcula'), await open(), colors()));
    await check('a preview that opened light is dark from the start in a new window after the editor became dark', DARK, async () => {
      await open();
      await colors();
      await editorTheme(true);
      await move();
      return colors();
    });
    await editorTheme(false);
    await check('a preview that opened light has its new theme in a new window after its own theme changed', DARCULA, async () => {
      await open();
      await colors();
      await set('bokuchi', 'theme', 'darcula');
      await sleep(300);
      await move();
      return colors();
    });
    await editorTheme(true);
    await check('a theme that is not a string counts as auto', DARK, async () => {
      await set('bokuchi', 'theme', { toString: 1 });
      await open();
      return colors();
    });
  } finally {
    fs.writeFileSync(process.env.BOKUCHI_RESULT, JSON.stringify({ version: vscode.version, done: true, results }));
    await browser.close();
  }
};
