/**
 * Contract tests. Runs the built webview in a browser with the production CSP and checks that
 * an upstream update did not break rendering or line numbers.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { contentSecurityPolicy } from '../../shared/csp.ts';
import { fillHtml } from '../../shared/html.ts';
import { fixture, fixtureVariables } from '../fixture.ts';

const root = path.resolve(import.meta.dirname, '../../../dist/vscode/webview');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const name = decodeURIComponent(url.pathname);
  const file = path.join(root, name === '/' ? 'index.html' : name);
  if (!file.startsWith(root) || !fs.existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'content-security-policy': contentSecurityPolicy("'self'"),
  });
  if (!file.endsWith('index.html')) return void res.end(fs.readFileSync(file));
  res.end(fillHtml(fs.readFileSync(file, 'utf8'), '.', "'self'", url.searchParams.get('theme') ?? 'default'));
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address() as { port: number };

const channel = process.env.BROWSER_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : 'chrome');
const browser = await chromium.launch({ channel, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`exception: ${error.message}`));
  page.on('console', (message) => {
    if (/Content Security Policy|Line mapping stopped|processing failed/.test(message.text())) problems.push(message.text());
  });
  await page.addInitScript(() => {
    const posted: unknown[] = [];
    const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const png = Uint8Array.from(atob(pixel), (c) => c.charCodeAt(0));
    Object.assign(window, {
      posted,
      acquireVsCodeApi: () => ({
        setState() {},
        postMessage(m: { type: string; id: number }) {
          posted.push(m);
          if (m.type === 'request') window.postMessage({ type: 'response', id: m.id, ok: true, value: png }, '*');
        },
      }),
    });
  });
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => (window as any).posted.some((m: any) => m.type === 'ready'));

  const send = (message: unknown) => page.evaluate((m) => window.postMessage(m, '*'), message);
  const uri = 'file:///p%3A/docs/a.md';
  await send({
    type: 'settings',
    settings: {
      theme: 'auto', zoom: 1, fontFamily: '', tableLayout: 'auto-wrap', enableKatex: true, enableMermaid: true,
      enablePlantUml: true, enableEmoji: true, variables: fixtureVariables, language: 'ja', settingsLabel: 'Settings',
    },
  });
  await send({ type: 'document', uri, path: '/p:/docs/a.md', content: fixture });
  await page.waitForSelector('[data-src-run]', { state: 'attached', timeout: 30_000 });

  const facts = await page.evaluate(() => {
    const preview = document.querySelector('.markdown-preview')!;
    const count = (s: string) => preview.querySelectorAll(s).length;
    return {
      katex: count('.katex'),
      mermaid: count('.mermaid-diagram svg'),
      plantuml: count('.plantuml-diagram svg'),
      diagramErrors: count('.mermaid-error, .plantuml-error'),
      codeAsDiagram: count('code.language-plantuml, code.language-mermaid'),
      copy: count('.code-copy-button'),
      checkbox: count('.markdown-checkbox'),
      alert: count('.markdown-alert'),
      image: preview.querySelector('img')?.getAttribute('src')?.slice(0, 5),
      imageRequest: (window as any).posted.find((m: any) => m.request?.method === 'readImage')?.request.path,
      headerButtons: [...document.querySelectorAll('button[aria-label]:not(.code-copy-button)')].map(
        (e) => `${e.getAttribute('aria-label')}:${e.checkVisibility({ visibilityProperty: true }) ? 'visible' : 'hidden'}`,
      ),
      wrong: [...preview.querySelectorAll('[data-src-line]')].flatMap((e) => {
        const own = /@(\d+);/.exec(e.textContent ?? '');
        const line = Number(e.getAttribute('data-src-code') ?? e.getAttribute('data-src-line')) + 1;
        return own && Number(own[1]) !== line ? [`line ${line}: ${e.outerHTML.slice(0, 100)}`] : [];
      }),
      tagged: count('[data-src-line]'),
    };
  });
  console.log(facts);
  assert.deepEqual(facts.wrong, [], 'line numbers are correct');
  assert.ok(facts.tagged > 35, 'blocks have line numbers');
  assert.ok(facts.katex >= 2);
  assert.equal(facts.mermaid, 1);
  assert.equal(facts.plantuml, 1);
  assert.equal(facts.diagramErrors, 0);
  assert.equal(facts.codeAsDiagram, 0, 'PlantUML and Mermaid became diagrams');
  assert.equal(facts.copy, 2);
  assert.equal(facts.checkbox, 2);
  assert.equal(facts.alert, 1);
  assert.equal(facts.image, 'blob:');
  assert.equal(facts.imageRequest, '/p:/docs/img/my pic.png');
  assert.equal(facts.headerButtons.length, 3);
  assert.match(facts.headerButtons[0], /:visible$/, 'the text direction button is visible');
  assert.match(facts.headerButtons[1], /:hidden$/, 'the export button is hidden');
  assert.equal(facts.headerButtons[2], 'Settings:visible');
  const place = (nth: number) => page.locator('button[aria-label]:not(.code-copy-button)').nth(nth).boundingBox();
  assert.deepEqual(await place(2), await place(1), 'the settings button takes the place of the export button');
  await page.click('button[aria-label="Settings"]');
  assert.ok(await page.evaluate(() => (window as any).posted.some((m: any) => m.request?.method === 'openSettings')));

  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.markdown-preview img')!.naturalWidth === 1);

  // Reveal every numbered line and check that the highlight covers it.
  const targets = fixture.split('\n').flatMap((line, i) => (/@\d+;/.test(line) ? [i] : []));
  const missed: string[] = [];
  for (const start of targets) {
    await send({ type: 'reveal', uri, reveal: { start, end: start, highlight: true } });
    const hit = await page.evaluate(async (n) => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const markers = document.querySelectorAll('.bk-reveal');
      if (markers.length !== 1) return `${markers.length} highlights`;
      const m = markers[0].getBoundingClientRect();
      const walker = document.createTreeWalker(document.querySelector('.markdown-preview')!, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent!.indexOf(`@${n};`);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const r = range.getBoundingClientRect();
        const middle = (r.top + r.bottom) / 2;
        if (middle < m.top || middle > m.bottom) return `highlight ${m.top}-${m.bottom}, text ${middle}`;
        return middle > 0 && middle < innerHeight ? '' : `off screen: ${middle}`;
      }
      return 'text not found';
    }, start + 1);
    if (hit) missed.push(`line ${start + 1}: ${hit}`);
  }
  // A range covers its first and last line, within one block or across several, and nothing after it.
  const htmlAt = fixture.split('\n').findIndex((l) => l.startsWith('<div>'));
  const numbered = targets.filter((line) => line !== htmlAt);
  const ranges = [1, 2, 5].flatMap((step) => numbered.slice(step).map((end, i) => [numbered[i], end] as const));
  const wrongRanges: string[] = [];
  for (const [start, end] of ranges) {
    await send({ type: 'reveal', uri, reveal: { start, end, highlight: true } });
    const covered = await page.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const m = document.querySelector('.bk-reveal')!.getBoundingClientRect();
      const lines: number[] = [];
      const walker = document.createTreeWalker(document.querySelector('.markdown-preview')!, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const match of node.textContent!.matchAll(/@(\d+);/g)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + 1);
          const r = range.getBoundingClientRect();
          const middle = (r.top + r.bottom) / 2;
          if (middle >= m.top && middle <= m.bottom) lines.push(Number(match[1]) - 1);
        }
      }
      return lines;
    });
    const inTableOrCode = (line: number) => /^(\||const )/.test(fixture.split('\n')[line]);
    // The lines of one paragraph are highlighted together. A blank line starts the next block.
    const nextBlock = (line: number) => fixture.split('\n').slice(end + 1, line).some((l) => l.trim() === '');
    const extra = covered.filter((line) => line > end && (inTableOrCode(end) || nextBlock(line)));
    if (!covered.includes(start) || !covered.includes(end) || extra.length > 0) wrongRanges.push(`${start + 1}-${end + 1}: ${covered.map((l) => l + 1)}`);
  }
  assert.deepEqual(wrongRanges, [], 'every range is highlighted');

  // Raw HTML blocks have no line number, so the block before them is revealed.
  const htmlLine = fixture.split('\n').findIndex((l) => l.startsWith('<div>')) + 1;
  assert.deepEqual(missed.filter((m) => !m.startsWith(`line ${htmlLine}:`)), [], 'every line can be revealed');

  // A reveal that arrives before rendering finishes applies to the new content.
  const next = fixture.replace('# title', '\n\n# title');
  const end = next.split('\n').length - 1;
  await send({ type: 'document', uri: 'file:///b.md', path: '/b.md', content: next, reveal: { start: end, end, highlight: true } });
  await page.waitForFunction(
    (line) => (window as any).posted.some((m: any) => m.type === 'revealed' && m.uri === 'file:///b.md' && m.line === line),
    end,
    { timeout: 15_000 },
  );

  const failures: string[] = [];

  // An empty line in a code block has no text, but the highlight still belongs between its neighbors.
  const blank = next.split('\n').findIndex((l) => l.startsWith('const b')) + 1;
  await send({ type: 'reveal', uri: 'file:///b.md', reveal: { start: blank, end: blank, highlight: true } });
  const around = await page.evaluate(async () => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const m = document.querySelector('.bk-reveal')!.getBoundingClientRect();
    const code = document.querySelector('[data-src-code] pre code')!.getBoundingClientRect();
    return { height: m.height, middle: (m.top + m.bottom) / 2, top: code.top, bottom: code.bottom };
  });
  // The block has four lines and the empty one is the third.
  const share = (around.middle - around.top) / (around.bottom - around.top);
  if (!(around.height > 0 && share > 0.5 && share < 0.75)) failures.push(`empty code line: ${JSON.stringify(around)}`);

  // An edit right after a reveal replaces the blocks. The scroll position must stay.
  const settled = (content: string) =>
    page.evaluate(async (n) => {
      const run = () => document.querySelector<HTMLElement>('[data-src-run]')?.dataset.srcRun;
      const before = run();
      window.postMessage({ type: 'document', uri: 'file:///b.md', path: '/b.md', content: n }, '*');
      const scroller = document.querySelector('.markdown-preview')!.parentElement!;
      const from = scroller.scrollTop;
      for (const until = Date.now() + 15_000; run() === before; ) {
        if (Date.now() > until) throw new Error('the edit was not rendered');
        await new Promise((r) => setTimeout(r, 20));
      }
      await new Promise((r) => setTimeout(r, 200));
      return { from, to: scroller.scrollTop, markers: document.querySelectorAll('.bk-reveal').length };
    }, content);
  const kept = await settled(`${next}\n\nadded`);
  if (kept.from < 100 || Math.abs(kept.to - kept.from) > 5 || kept.markers > 0) failures.push(`edit after a reveal: ${JSON.stringify(kept)}`);

  // An edit that arrives before a reveal is on screen must not drop the reveal.
  const jumped = await page.evaluate(
    async ([first, second, line]) => {
      const message = { type: 'document', uri: 'file:///c.md', path: '/c.md' };
      window.postMessage({ ...message, content: first, reveal: { start: line, end: line, highlight: true } }, '*');
      window.postMessage({ ...message, content: second }, '*');
      // The highlight has to be there together with the second content. A reveal of the first content does not count.
      const done = () =>
        document.querySelector('.markdown-preview')!.textContent!.includes('added') &&
        document.querySelectorAll('.bk-reveal').length === 1 &&
        (window as any).posted.some((m: any) => m.type === 'revealed' && m.uri === 'file:///c.md' && m.line === line);
      for (const until = Date.now() + 8000; Date.now() < until && !done(); ) await new Promise((r) => setTimeout(r, 50));
      return done();
    },
    [next, `${next}\n\nadded`, end] as const,
  );
  if (!jumped) failures.push('edit before a reveal: the reveal was dropped');

  // The empty line before the closing fence has nothing after it to select.
  const code = '```\none\ntwo\n\n```';
  await send({ type: 'document', uri: 'file:///d.md', path: '/d.md', content: code, reveal: { start: 3, end: 3, highlight: true } });
  await page.waitForFunction(() => (window as any).posted.some((m: any) => m.type === 'revealed' && m.uri === 'file:///d.md'), null, { timeout: 15_000 });
  const last = await page.evaluate(() => {
    const m = document.querySelector('.bk-reveal')!.getBoundingClientRect();
    const text = document.createTreeWalker(document.querySelector('[data-src-code] pre code')!, NodeFilter.SHOW_TEXT);
    let two = 0;
    let line = 0;
    for (let node = text.nextNode(); node; node = text.nextNode()) {
      const at = node.textContent!.indexOf('two');
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 3);
      two = range.getBoundingClientRect().bottom;
      line = range.getBoundingClientRect().height;
    }
    return { top: m.top, height: m.height, two, line };
  });
  if (last.two === 0 || last.top < last.two - 2 || last.height > last.line * 1.5) failures.push(`last empty code line: ${JSON.stringify(last)}`);
  assert.deepEqual(failures, [], 'reveals survive edits');

  // The preview and the text editor keep the same line at the top.
  const long = 'file:///e.md';
  const body = `${fixture}\n\n${Array.from({ length: 60 }, (_, i) => `more ${i}\n`).join('\n')}`;
  await send({ type: 'document', uri: long, path: '/e.md', content: body });
  await page.waitForFunction(
    () =>
      document.querySelector('.markdown-preview')!.textContent!.includes('more 59') &&
      document.querySelectorAll('.mermaid-diagram svg, .plantuml-diagram svg').length >= 2,
    null,
    { timeout: 15_000 },
  );
  const scrolled = () => page.evaluate(() => (window as any).posted.filter((m: any) => m.type === 'scrolled') as { uri: string; line: number }[]);
  const top = () => page.evaluate(() => document.querySelector('.markdown-preview')!.parentElement!.scrollTop);
  /** Sends the scroll and returns how far the text `@n;` is from the top two frames later. */
  const distance = (line: number, target = long) =>
    page.evaluate(
      async ([n, u]) => {
        window.postMessage({ type: 'scroll', uri: u, line: n }, '*');
        await new Promise((r) => setTimeout(r));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const preview = document.querySelector('.markdown-preview')!;
        const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent!.indexOf(`@${n + 1};`);
          if (at < 0) continue;
          const text = document.createRange();
          text.setStart(node, at);
          text.setEnd(node, at + 1);
          return text.getBoundingClientRect().top - preview.parentElement!.getBoundingClientRect().top;
        }
        return NaN;
      },
      [line, target] as const,
    );
  const missing: string[] = [];
  // The preview reports its scrolling although the text editor has never sent a position, as when that direction is off.
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(500);
  if ((await scrolled()).length === 0) missing.push('the preview does not report its scrolling before the first scroll of the text editor');

  // One code line that wraps must not move the lines after it, and neither must an empty last line.
  const wrapping = ['# top', '', '```', 'word '.repeat(400), ...Array.from({ length: 30 }, (_, i) => `code @${i + 5};`), '', '```', '', ...Array.from({ length: 60 }, (_, i) => `after @${i + 38};\n`)].join('\n');
  await send({ type: 'document', uri: 'file:///f.md', path: '/f.md', content: wrapping });
  await page.waitForFunction(() => document.querySelector('.markdown-preview')!.textContent!.includes('after @97;'), null, { timeout: 15_000 });
  for (const line of [4, 10, 33, 37]) {
    const y = await distance(line, 'file:///f.md');
    if (!(y > -10 && y < 30)) missing.push(`wrapped code, line ${line + 1}: ${y}`);
  }
  await send({ type: 'document', uri: long, path: '/e.md', content: body });
  await page.waitForFunction(() => document.querySelector('.markdown-preview')!.textContent!.includes('more 59'), null, { timeout: 15_000 });
  await page.waitForFunction(() => document.querySelectorAll('.mermaid-diagram svg, .plantuml-diagram svg').length >= 2, null, { timeout: 15_000 });
  assert.deepEqual(missing, [], 'scroll sync');

  const before = (await scrolled()).length;
  const off: string[] = [];
  // Line 1 is at the very top, above the padding of the page.
  for (const line of targets.filter((n) => n > 0 && n + 1 !== htmlLine)) {
    const y = await distance(line);
    if (!(y > -30 && y < 30)) off.push(`line ${line + 1}: ${y}`);
  }
  assert.deepEqual(off, [], 'the top line of the text editor is at the top of the preview');
  assert.equal((await scrolled()).length, before, 'a scroll of the text editor is not reported back');
  const still = await top();
  await distance(3, 'file:///other.md');
  assert.equal(await top(), still, 'a scroll of another file is ignored');

  // A diagram that grows above the line must not move it.
  await distance(100);
  const grown = await page.evaluate(async () => {
    const below = [...document.querySelectorAll('[data-src-line]')].find((e) => Number(e.getAttribute('data-src-line')) >= 100)!;
    const from = below.getBoundingClientRect().top;
    document.querySelector<HTMLElement>('.mermaid-diagram')!.style.height = '900px';
    await new Promise((r) => setTimeout(r, 200));
    return { from, to: below.getBoundingClientRect().top };
  });
  assert.ok(Math.abs(grown.from - grown.to) < 2, `the line stays when a diagram grows: ${JSON.stringify(grown)}`);
  assert.equal((await scrolled()).length, before, 'a layout change is not reported');

  // A real wheel in the preview is reported, and sending the line back ends at the same place.
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, -700);
  await page.waitForFunction((n) => (window as any).posted.filter((m: any) => m.type === 'scrolled').length > n, before);
  await page.waitForTimeout(500);
  const reported = (await scrolled()).at(-1)!;
  const wheelTop = await top();
  assert.equal(reported.uri, long);
  await distance(reported.line);
  assert.ok(Math.abs((await top()) - wheelTop) < 2, `both directions agree: ${wheelTop} ${await top()}`);

  // A scroll between an edit and its rendering is reported again with the new line numbers.
  const again = await page.evaluate(
    async ([u, content]) => {
      const lines = () => (window as any).posted.filter((m: any) => m.type === 'scrolled').map((m: any) => m.line) as number[];
      const scroller = document.querySelector('.markdown-preview')!.parentElement!;
      const run = () => document.querySelector<HTMLElement>('[data-src-run]')?.dataset.srcRun;
      const old = run();
      window.postMessage({ type: 'document', uri: u, path: '/e.md', content }, '*');
      await new Promise((r) => setTimeout(r));
      scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
      scroller.scrollTop -= 40;
      scroller.dispatchEvent(new Event('scroll'));
      const early = run() === old ? lines().at(-1)! : NaN;
      for (const until = Date.now() + 10_000; run() === old && Date.now() < until; ) await new Promise((r) => setTimeout(r, 10));
      await new Promise((r) => setTimeout(r, 300));
      return { early, late: lines().at(-1)! };
    },
    [long, `${'new\n\n'.repeat(20)}${body}`] as const,
  );
  const shownLine = await page.evaluate(() => {
    const scroller = document.querySelector('.markdown-preview')!.parentElement!.getBoundingClientRect().top;
    return Math.max(...[...document.querySelectorAll('[data-src-line]')].filter((e) => e.getBoundingClientRect().top <= scroller + 1).map((e) => Number(e.getAttribute('data-src-line'))));
  });
  assert.ok(again.early > 0 && again.late >= shownLine - 1 && again.late < shownLine + 6, `scroll during an edit: ${JSON.stringify({ ...again, shownLine })}`);

  // The page has the background of its theme before the script runs, and nothing changes it until the document is on screen.
  for (const [theme, bodyClass, start] of [['auto', 'vscode-dark', 'dark'], ['darcula', 'vscode-light', 'darcula'], ['default', 'vscode-dark', 'default']]) {
    const opening = await browser.newPage();
    await opening.addInitScript((c) => {
      const colors: string[] = [];
      Object.assign(window, { colors, acquireVsCodeApi: () => ({ setState() {}, postMessage: (m: { type: string }) => Object.assign(window, { [`got_${m.type}`]: true }) }) });
      // VS Code puts the class on body before the first paint.
      new MutationObserver((_, o) => document.body && (document.body.classList.add(c), o.disconnect())).observe(document, { childList: true, subtree: true });
      const sample = () => {
        if (document.body) {
          const color = getComputedStyle(document.body).backgroundColor;
          if (color !== colors.at(-1)) colors.push(color);
        }
        requestAnimationFrame(sample);
      };
      sample();
    }, bodyClass);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await opening.route('**/*.js', async (route) => {
      await held;
      await route.continue();
    });
    await opening.goto(`http://127.0.0.1:${port}/?theme=${start}`, { waitUntil: 'commit' });
    await opening.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--color-background') !== '');
    await opening.evaluate(() => {
      (window as any).colors.length = 0;
      return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    const early = await opening.evaluate(() => getComputedStyle(document.body).backgroundColor);
    release();
    await opening.waitForFunction(() => (window as any).got_ready);
    await opening.waitForTimeout(200);
    await opening.evaluate(
      ([t]) => {
        const settings = { theme: t, zoom: 1, fontFamily: '', tableLayout: 'auto-wrap', enableKatex: true, enableMermaid: true, enablePlantUml: true, enableEmoji: true, variables: {}, language: 'en', settingsLabel: 'Settings' };
        window.postMessage({ type: 'settings', settings }, '*');
        window.postMessage({ type: 'document', uri: 'file:///g.md', path: '/g.md', content: '# shown' }, '*');
      },
      [theme],
    );
    await opening.waitForSelector('.markdown-preview h1');
    await opening.waitForTimeout(200);
    const expected = { dark: 'rgb(13, 17, 23)', darcula: 'rgb(43, 43, 43)', default: 'rgb(255, 255, 255)' }[start];
    assert.equal(early, expected, `${theme}: the background before the script runs`);
    assert.deepEqual(await opening.evaluate(() => (window as any).colors), [expected], `${theme}: the background does not change while opening`);
    await opening.close();
  }

  assert.deepEqual(problems, [], 'no CSP violations or exceptions');
  console.log(`Contract tests passed (${targets.length} lines revealed)`);
} finally {
  await browser.close();
  server.close();
}
