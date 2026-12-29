/**
 * Wraps the upstream parseMarkdownToHtml and adds line numbers of the original Markdown.
 * The build swaps it in for src/utils/parseMarkdown.ts (vite.config.mts).
 */
import { Marked, type MarkedOptions, type Token, type Tokens } from 'marked';
import { parseMarkdownToHtml as original, type ParseMarkdownOptions } from '../../src/utils/parseMarkdown';
import { fixCjkEmphasis } from '../../src/utils/cjkEmphasis';
import { githubAlertsExtension } from '../../src/utils/githubAlerts';
import { rewriteImageSources } from './imageSrc';
import { mapLines } from './lineMap';
import { collapseMath, hasMathPlaceholder } from './mathLines';
import { currentRun } from './run';

export type { ParseMarkdownOptions };

/** Renderer method to token type. */
const RENDERERS = {
  heading: 'heading',
  paragraph: 'paragraph',
  blockquote: 'blockquote',
  table: 'table',
  list: 'list',
  listitem: 'list_item',
  hr: 'hr',
  code: 'code',
} as const;
const TAGGED = new Set<string>(Object.values(RENDERERS));

interface Expected {
  type: string;
  /** Undefined means not compared (a paragraph that marked builds from text tokens). */
  raw: string | undefined;
  /** First line after preprocessing, or -1 when it could not be confirmed. */
  line: number;
}

const countNewlines = (text: string) => text.split('\n').length - 1;
const leadingBlankLines = (raw: string) => countNewlines(/^\s*/.exec(raw)![0]);

/** A link definition, possibly in a quote or at the start of a list item. */
const DEFINITION = /^(?:[\s>]|[-*+]\s|\d+[.)]\s)*\[[^\]]+\]:/;

/**
 * marked returns no token for a link definition whose label is already defined, so the computed line falls behind.
 * Returns the line of `firstText` after such definitions, or `line` when there are none.
 */
function skipDuplicateDefinitions(lines: string[], line: number, firstText: string): number {
  const isDefinition = DEFINITION.test(firstText);
  const reached = (i: number) => lines[i].includes(firstText) && (isDefinition || !DEFINITION.test(lines[i]));
  if (!firstText || !DEFINITION.test(lines[line] ?? '') || reached(line)) return line;
  for (let i = line + 1; i < lines.length; i++) if (reached(i)) return i;
  return line;
}

/**
 * Lists blocks and their first lines in the order in which marked calls the renderer.
 * `loose` is true where text tokens render as paragraphs: at the top level and in lists with blank lines.
 */
function listBlocks(tokens: Token[], start: number, loose: boolean, lines: string[], out: Expected[]): void {
  let line = start;
  let previous = '';
  for (const token of tokens) {
    const computed = line + leadingBlankLines(token.raw);
    const firstText = token.raw.trim().split('\n', 1)[0];
    const first = skipDuplicateDefinitions(lines, computed, firstText);
    line += first - computed;
    // Do not attach a wrong number: the computed line must contain the text.
    const checked = lines[first]?.includes(firstText) ? first : -1;
    if (TAGGED.has(token.type)) {
      out.push({ type: token.type, raw: token.raw, line: checked });
    } else if (token.type === 'text' && loose && previous !== 'text') {
      // Consecutive text tokens are merged into one paragraph.
      out.push({ type: 'paragraph', raw: undefined, line: checked });
    }
    if (token.type === 'list') {
      listBlocks((token as Tokens.List).items as unknown as Token[], line, loose, lines, out);
    } else if (token.type === 'list_item') {
      const item = token as Tokens.ListItem;
      const head = item.tokens[0]?.type;
      if (item.task && item.loose && head !== 'text' && head !== 'paragraph') {
        // marked adds a paragraph that holds only the checkbox.
        out.push({ type: 'paragraph', raw: undefined, line: checked });
      }
      listBlocks(item.tokens, first, item.loose, lines, out);
    } else if (token.type === 'blockquote') {
      listBlocks((token as Tokens.Blockquote).tokens, first, true, lines, out);
    } else if (token.type === 'githubAlert') {
      // The body tokens do not include the marker line. Align their end to find the first line.
      const inner = (token as Tokens.Generic).tokens ?? [];
      const body = inner.map((t) => t.raw).join('').trimEnd();
      const offset = countNewlines(token.raw.trimEnd()) - countNewlines(body);
      listBlocks(inner, line + offset, true, lines, out);
    }
    line += countNewlines(token.raw);
    previous = token.type;
  }
}

function expectedBlocks(markdown: string): Expected[] {
  const options: MarkedOptions = { gfm: true, breaks: true };
  const text = fixCjkEmphasis(markdown);
  const alerts = githubAlertsExtension();
  let tokens: Token[] = new Marked(alerts).lexer(text, options);
  const hook = alerts.hooks?.processAllTokens as ((this: unknown, t: Token[]) => Token[]) | undefined;
  if (hook) tokens = hook.call({ options }, tokens);
  const out: Expected[] = [];
  listBlocks(tokens, 0, true, text.split('\n'), out);
  return out;
}

export async function parseMarkdownToHtml(markdown: string, options: ParseMarkdownOptions): Promise<string> {
  const run = currentRun();
  // Undo the steps before this one in reverse. Math is counted exactly, the rest comes from a diff.
  const { lines, starts } = hasMathPlaceholder(markdown)
    ? collapseMath(run.expanded)
    : { lines: run.expanded.split('\n'), starts: undefined };
  const toExpanded = mapLines(markdown.split('\n'), lines);
  const toSource = mapLines(run.expanded.split('\n'), run.source.split(/\r?\n/));
  const lineOf = toExpanded.map((line) => toSource[starts ? starts[line] : line]);
  const queue = expectedBlocks(markdown);
  let position = 0;
  let synced = true;

  /** Compares with the next expected block and returns its line. */
  const take = (type: string, raw: string): number => {
    if (!synced) return -1;
    const next = queue[position];
    if (next?.type === type && (next.raw === undefined || next.raw === raw)) {
      position++;
      return next.line;
    }
    // The rest can no longer be matched reliably, so stop adding line numbers.
    synced = false;
    console.warn(`Line mapping stopped: ${type}`);
    return -1;
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const renderer = options.renderer as any;
  for (const [method, type] of Object.entries(RENDERERS)) {
    const render = renderer[method];
    renderer[method] = function (this: unknown, token: Token) {
      const line = take(type, token.raw);
      const html: string = render.call(this, token);
      if (line < 0) return html;
      const attribute = `data-src-line="${lineOf[line]}"`;
      if (type !== 'code') return html.replace(/^<([a-z][a-z0-9]*)/, `<$1 ${attribute}`);
      // Later steps look for `<pre><code` with a regular expression, so do not add attributes to <pre>.
      const fenced = (token as Tokens.Code).codeBlockStyle === 'indented' ? 0 : 1;
      return `<div class="bk-code" ${attribute} data-src-code="${lineOf[line] + fenced}">${html}</div>\n`;
    };
  }

  const html = await original(markdown, options);
  // Tells reveal.ts which run is on screen.
  return `${rewriteImageSources(html)}<span data-src-run="${run.id}"></span>`;
}
