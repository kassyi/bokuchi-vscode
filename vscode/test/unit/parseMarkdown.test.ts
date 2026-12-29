import { marked } from 'marked';
import { expect, it, vi } from 'vitest';
import { createCodeRenderer, createTableRenderer, processKatex } from '../../../src/utils/markdownRenderers';
import { parseMarkdownToHtml } from '../../webview/parseMarkdown';
import { beginRun } from '../../webview/run';
import { expandVariables } from '../../webview/variables';
import { fixture, fixtureVariables } from '../fixture';

async function render(source: string, variables: Record<string, string> = {}, katex = true) {
  const expanded = expandVariables(source, variables);
  beginRun(source, expanded);
  const renderer = new marked.Renderer();
  renderer.code = createCodeRenderer({ enablePlantUml: true });
  renderer.table = createTableRenderer() as typeof renderer.table;
  const markdown = katex ? (await processKatex(expanded)).markdown : expanded;
  const html = await parseMarkdownToHtml(markdown, { renderer });
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lineOf = (e: Element) => Number(e.getAttribute('data-src-line')) + 1;
  return { doc, tagged: [...doc.querySelectorAll('[data-src-line]')].map((e) => ({ e, line: lineOf(e) })) };
}

it('tags every block of the fixture with the right line', async () => {
  const warn = vi.spyOn(console, 'warn');
  const { tagged } = await render(fixture, fixtureVariables);
  let checked = 0;
  for (const { e, line } of tagged) {
    const own = /@(\d+);/.exec(e.textContent ?? '');
    if (!own) continue;
    // A code block starts at its fence.
    const start = e.hasAttribute('data-src-code') ? Number(e.getAttribute('data-src-code')) + 1 : line;
    // The first line of a container is the line of its first child.
    expect(start, e.outerHTML.slice(0, 120)).toBe(Number(own[1]));
    checked++;
  }
  expect(checked).toBeGreaterThan(30);
  expect(warn).not.toHaveBeenCalled();
});

it('never goes backwards within a document', async () => {
  const { tagged } = await render(fixture, fixtureVariables);
  tagged.reduce((previous, { line }) => (expect(line).toBeGreaterThanOrEqual(previous), line), 0);
});

it('does not confuse identical paragraphs inside and outside quotes', async () => {
  const { tagged } = await render('> [!NOTE]\n> 同じ\n\nx\n\n同じ\n\n> 同じ\n\n同じ');
  const lines = tagged.filter(({ e }) => e.tagName === 'P' && e.textContent === '同じ').map(({ line }) => line);
  expect(lines).toEqual([2, 6, 8, 10]);
});

it.each(['', '\n\n', '- \n- a', '* a\n\n  b\n* c', '> ', '1. x\n   ```\n   y\n   ```\n2. z', '\ta', '- [ ] \n- [x] a\n\n  b', '- [ ] ```\n  x\n  ```\n\n- b', '- a\n\n  - b\n\n    c\n- d\n\na', '- a\n  > b\n  c\n- d'])(
  'does not lose sync on unusual input: %j',
  async (source) => {
    const warn = vi.spyOn(console, 'warn').mockClear();
    await render(source);
    expect(warn).not.toHaveBeenCalled();
  },
);

/** Tag and line of every block, for example `P3`. */
const blocks = async (...args: Parameters<typeof render>) => (await render(...args)).tagged.map(({ e, line }) => `${e.tagName}${line}`).join(' ');

it.each([
  ['consecutive blocks', '$$\na\n$$\n\n$$\nb\n$$\n\n$$\nc\n$$', 'P1 P5 P9'],
  ['in a list and a quote', '- item\n\n  $$\n  a\n  $$\n\n> $$\n> b\n> $$\n\nend', 'UL1 LI1 P1 P3 BLOCKQUOTE7 P7 P11'],
  ['next to code that contains $$', '```\n$$\n```\n\n$$\na\n$$\n\nx\n\n$$\nb\n$$', 'DIV1 P5 P9 P11'],
  ['inline over two lines', '$a\nb$ c\n\n$$\nd\n$$\n\nend', 'P1 P4 P8'],
  ['after text that looks like a placeholder', '`KaTeXmathPLACEHOLDER0END`\n\nx\n\n$$\na\nb\n$$\n\nend', 'P1 P3 P5 P10'],
  ['two on a line', '$$\na\n$$ and $$\nb\n$$\n\nend', 'P1 P7'],
])('maps math to its first line: %s', async (_, source, expected) => expect(await blocks(source)).toBe(expected));

it('maps math from a variable and math that is not rendered', async () => {
  expect(await blocks('{{m}}\n\n$$\na\n$$\n\nend', { m: '$$\nq\n$$' })).toBe('P1 P3 P7');
  expect(await blocks('$$\na\n$$\n\n$$\nb\n$$\n\nend', {}, false)).toBe('P1 P5 P9');
});

it.each([
  ['with blank lines', 'intro\n\n[a]: http://x\n\n[a]: http://x\n\nalpha\n\nomega', 'P1 P7 P9'],
  ['followed by another definition', 'intro\n\n[a]: x\n[a]: y\n[b]: z\nalpha\n\nomega', 'P1 P6 P8'],
  ['whose text occurs in the definition', '[a]: x\n[a]: x\nx\n\nend', 'P3 P5'],
  ['over several lines', '[a]: x\n\n[a]:\n  y\n  "t"\n\nalpha', 'P7'],
  ['whose title on the next line is the text that follows', 'intro\n\n[a]: x\n\n[a]: x\n"alpha"\n\nalpha\n\nend', 'P1 P8 P10'],
  ['with such a title in a quote', '> [a]: x\n>\n> [a]: x\n> "alpha"\n>\n> alpha\n\nend', 'BLOCKQUOTE1 P6 P8'],
  ['in a list', '- item\n\n  [a]: x\n\n  [a]: x\n\n  after\n\nend', 'UL1 LI1 P1 P7 P9'],
  ['at the start of a list item', '[a]: x\n\n- [a]: x\n\n  # after\n\nend', 'UL3 LI3 H15 P7'],
  ['in a quote', '> [a]: x\n> [a]: x\n>\n> q\n\nend', 'BLOCKQUOTE1 P4 P6'],
  ['that only looks like one', '[a]: two words here\n\n[a]: two words here\n\nb', 'P1 P3 P5'],
])('keeps the lines after a duplicate link definition: %s', async (_, source, expected) => expect(await blocks(source)).toBe(expected));

it('does not take fence characters in indented code for a fence', async () => {
  const { doc } = await render('p\n\n    ```\n    x\n    ```');
  expect(doc.querySelector('[data-src-code]')?.getAttribute('data-src-code')).toBe('2');
});

it('tags random documents with the right lines', async () => {
  const parts = [
    'para @@', 'two @@\nlines', '# title @@', '$$\na\n$$', '$$\na\n\nb\n$$', 'inline $x$ @@', '$a\nb$ @@ {{one}}', '{{multi}}', '<!-- @var v: 1 -->',
    '[a]: http://x', '[a]: http://x\n[b]: y', '```\n$$ @@\n```', '    code @@', '- item @@\n\n  $$\n  a\n  $$\n\n  after @@', '> quote @@\n>\n> $$\n> a\n> $$\n>\n> after @@',
  ];
  let seed = 1;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const wrong: string[] = [];
  for (let round = 0; round < 300; round++) {
    const text = Array.from({ length: random(8) + 2 }, () => parts[random(parts.length)]).join('\n\n');
    const source = text.split('\n').map((l, i) => l.replaceAll('@@', `@${i + 1};`)).join(round % 2 ? '\n' : '\r\n');
    const { tagged } = await render(source, { one: '1', multi: 'v1\n\nv2' });
    for (const { e, line } of tagged) {
      const own = /^[^@]*@(\d+);/.exec(e.textContent ?? '');
      if (!own || /^(UL|LI|BLOCKQUOTE)$/.test(e.tagName)) continue;
      // The marker of inline math over two lines is on its second line.
      const expected = Number(own[1]) - (e.textContent!.startsWith('KaTeX') ? 1 : 0);
      const actual = e.hasAttribute('data-src-code') ? Number(e.getAttribute('data-src-code')) + 1 : line;
      if (actual !== expected) wrong.push(`round ${round}: ${actual} instead of ${expected}\n${source}`);
    }
  }
  expect(wrong.length, wrong[0]).toBe(0);
});
