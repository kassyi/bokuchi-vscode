import { marked } from 'marked';
import { expect, it, vi } from 'vitest';
import { createCodeRenderer, createTableRenderer, processKatex } from '../../../src/utils/markdownRenderers';
import { parseMarkdownToHtml } from '../../webview/parseMarkdown';
import { beginRun } from '../../webview/run';
import { expandVariables } from '../../webview/variables';
import { fixture, fixtureVariables } from '../fixture';

async function render(source: string, variables: Record<string, string> = {}) {
  beginRun(source);
  const renderer = new marked.Renderer();
  renderer.code = createCodeRenderer({ enablePlantUml: true });
  renderer.table = createTableRenderer() as typeof renderer.table;
  const { markdown } = await processKatex(expandVariables(source, variables));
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
