import { sourceOf } from './run';
import { type Anchor, increasing, lineOfY, yOfLine } from './scrollMap';

/** Input that can scroll the preview. A press on the scroll bar is a pointerdown. */
const INPUTS = ['wheel', 'pointerdown', 'keydown', 'touchstart'];

/** Top and bottom of each line of code that is drawn. A long line can wrap, and highlighting splits lines into several nodes. */
function* codeLines(code: Element): Generator<{ index: number; top: number; bottom: number }> {
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let index = 0;
  let text = false;
  range.setStart(code, 0);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.textContent ?? '';
    for (let from = 0; from < value.length; ) {
      const lineBreak = value.indexOf('\n', from);
      const end = lineBreak < 0 ? value.length : lineBreak;
      if (end > from) {
        if (!text) range.setStart(node, from);
        range.setEnd(node, end);
        text = true;
      }
      if (lineBreak < 0) break;
      // Empty lines are left to the interpolation.
      if (text) yield { index, ...edges(range) };
      text = false;
      index++;
      from = lineBreak + 1;
    }
  }
  if (text) yield { index, ...edges(range) };
}

const sizeOf = (element: HTMLElement) => `${element.offsetWidth}x${element.offsetHeight}`;

function edges(range: Range): { top: number; bottom: number } {
  const { top, bottom } = range.getBoundingClientRect();
  return { top, bottom };
}

/** Collects where the lines are on screen. */
function measure(scroller: HTMLElement, preview: HTMLElement, source: string): Anchor[] {
  const lines = source.split(/\r?\n/);
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  const blocks = [...preview.querySelectorAll<HTMLElement>('[data-src-line]')].filter((e) => e.getClientRects().length > 0);
  const anchors: Anchor[] = [{ line: 0, y: 0 }];
  const add = (line: number, y: number) => anchors.push({ line, y: y - origin });
  blocks.forEach((block, i) => {
    const first = Number(block.dataset.srcLine);
    const { top, bottom } = block.getBoundingClientRect();
    add(first, top);
    const next = blocks[i + 1];
    // The end of a list or a quote is the end of its last child.
    if (next && block.contains(next)) return;
    if (block.tagName === 'TABLE') {
      // The second line is the separator, which has no row.
      block.querySelectorAll('tr').forEach((row, n) => add(first + (n === 0 ? 0 : n + 1), row.getBoundingClientRect().top));
    }
    const code = block.dataset.srcCode === undefined ? null : block.querySelector('pre code');
    if (code) {
      const start = Number(block.dataset.srcCode);
      const count = (code.textContent ?? '').replace(/\n$/, '').split('\n').length;
      const rect = code.getBoundingClientRect();
      if (rect.height < (count + 0.5) * parseFloat(getComputedStyle(code).lineHeight)) {
        // No line wraps, so all have the same height. Measuring thousands of lines one by one would be noticeable.
        add(start, rect.top);
        add(start + count, rect.bottom);
      } else {
        let previous: { index: number; bottom: number } | undefined;
        for (const line of codeLines(code)) {
          if (previous && line.index > previous.index + 1) add(start + previous.index + 1, previous.bottom);
          add(start + line.index, line.top);
          previous = line;
        }
        if (previous) add(start + previous.index + 1, previous.bottom);
      }
    }
    // The empty lines below a block belong to the gap, not to the block.
    let end = next ? Number(next.dataset.srcLine) : lines.length;
    while (end > first + 1 && !lines[end - 1]?.trim()) end--;
    // Without an empty line, the next block says where its line is.
    if (!next || end < Number(next.dataset.srcLine)) add(end, bottom);
  });
  add(lines.length, preview.getBoundingClientRect().bottom);
  return increasing(anchors);
}

/**
 * Keeps the top line of the preview and of the text editor the same.
 *
 * Only the side that the user scrolls leads. The preview leads from an input until the text editor scrolls, so
 * scrolling done by this class or caused by a new layout is never reported back. No timer is needed for that.
 */
export class ScrollSync {
  private leader: 'none' | 'editor' | 'preview' = 'none';
  /** Top line of the text editor while it leads. */
  private line = 0;
  private content = '';
  /** Content on screen when the anchors were last checked. */
  private source: string | undefined;
  /** Whether the current file is on screen, possibly in an older version. */
  private shown = false;
  private anchors: Anchor[] | undefined;
  /** The preview scrolled while an edit was not on screen yet, so the line was one of the old content. */
  private outdated = false;
  private frame = 0;
  private preview: HTMLElement | undefined;
  private size = '';
  private readonly resize = new ResizeObserver(() => {
    // The first call comes without a change.
    if (this.preview && sizeOf(this.preview) !== this.size) this.invalidate();
  });

  constructor(
    private readonly root: HTMLElement,
    private readonly onScrolled: (line: number) => void,
  ) {
    new MutationObserver(() => this.invalidate()).observe(root, { childList: true, subtree: true });
    for (const type of INPUTS) window.addEventListener(type, () => (this.leader = 'preview'), { capture: true, passive: true });
    root.addEventListener('scroll', (event) => this.onScroll(event), { capture: true, passive: true });
  }

  /** New content was received. It is on screen only later. */
  update(content: string, isNewFile: boolean): void {
    this.content = content;
    this.outdated = false;
    if (isNewFile) {
      this.shown = false;
      this.leader = 'none';
    } else if (this.leader === 'preview') {
      // Diagrams are drawn again, and the browser may move the scroll position meanwhile. That is not the user.
      this.leader = 'none';
    }
  }

  /** The text editor scrolled. Applied in the next frame, so only the newest line counts. */
  follow(line: number): void {
    this.leader = 'editor';
    this.line = line;
    this.schedule();
  }

  /** Something else decides the position, such as a jump to a line. */
  release(): void {
    this.leader = 'none';
  }

  private invalidate(): void {
    this.anchors = undefined;
    // Diagrams and images change the height, so put the line back at the top.
    if (this.leader === 'editor' || (this.leader === 'preview' && this.outdated)) this.schedule();
  }

  private schedule(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.leader === 'none') return;
      const scroller = this.measured();
      if (!scroller) return;
      if (this.leader === 'editor') scroller.scrollTop = yOfLine(this.anchors!, this.line);
      else if (this.outdated) this.report(scroller);
    });
  }

  private onScroll(event: Event): void {
    // Wide code blocks and tables scroll too.
    if (this.leader !== 'preview') return;
    const scroller = this.measured();
    if (scroller && event.target === scroller) this.report(scroller);
  }

  private report(scroller: HTMLElement): void {
    this.outdated = this.source !== this.content;
    this.onScrolled(lineOfY(this.anchors!, scroller.scrollTop));
  }

  /** Returns the scrolled element once the anchors are up to date, or nothing while another file is on screen. */
  private measured(): HTMLElement | undefined {
    const preview = this.root.querySelector<HTMLElement>('.markdown-preview') ?? undefined;
    if (preview !== this.preview) {
      this.resize.disconnect();
      this.preview = preview;
      this.anchors = undefined;
      if (preview) this.resize.observe(preview);
    }
    const scroller = preview?.parentElement;
    const run = preview?.querySelector<HTMLElement>('[data-src-run]:last-child')?.dataset.srcRun;
    const source = run === undefined ? undefined : sourceOf(Number(run));
    if (!preview || !scroller || source === undefined) return undefined;
    this.source = source;
    this.shown ||= source === this.content;
    if (!this.shown) return undefined;
    if (!this.anchors) {
      this.anchors = measure(scroller, preview, source);
      this.size = sizeOf(preview);
    }
    return scroller;
  }
}
