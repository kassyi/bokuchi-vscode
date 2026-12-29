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
import { fixture, fixtureVariables } from '../fixture.ts';

const root = path.resolve(import.meta.dirname, '../../../dist/vscode/webview');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

const server = http.createServer((req, res) => {
  const name = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const file = path.join(root, name === '/' ? 'index.html' : name);
  if (!file.startsWith(root) || !fs.existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'content-security-policy': contentSecurityPolicy("'self'"),
  });
  res.end(fs.readFileSync(file));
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

  assert.deepEqual(problems, [], 'no CSP violations or exceptions');
  console.log(`Contract tests passed (${targets.length} lines revealed)`);
} finally {
  await browser.close();
  server.close();
}
