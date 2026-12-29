import type { RevealTarget } from '../shared/protocol';
import { sourceOf } from './run';

const HIGHLIGHT_MS = 2500;
/** How long to keep correcting the position while diagrams and images change the layout. */
const SETTLE_MS = 3000;

/** The innermost block that contains the line. */
export function findBlock(root: ParentNode, line: number): HTMLElement | undefined {
  let found: HTMLElement | undefined;
  for (const element of root.querySelectorAll<HTMLElement>('[data-src-line]')) {
    if (Number(element.dataset.srcLine) > line) break;
    found = element;
  }
  return found;
}

/** Position of the line within the block, or the whole block when it cannot be determined. */
function locate(block: HTMLElement, target: RevealTarget): { top: number; bottom: number } {
  const whole = block.getBoundingClientRect();
  if (block.dataset.srcCode !== undefined) {
    const code = block.querySelector('pre code');
    const first = Number(block.dataset.srcCode);
    const rectOf = (from: number, to: number) => {
      const rect = code ? lineRange(code, from, to)?.getBoundingClientRect() : undefined;
      return rect && rect.height > 0 ? rect : undefined;
    };
    const rect = rectOf(target.start - first, target.end - first);
    if (rect) return rect;
    // An empty last line is not drawn, so use the space below the line before it.
    const before = rectOf(target.start - first - 1, target.start - first - 1);
    return before ? { top: before.bottom, bottom: before.bottom + before.height } : whole;
  }
  if (block.tagName === 'TABLE') {
    const offset = target.start - Number(block.dataset.srcLine);
    // The first line is the header and the second is the separator.
    const row = block.querySelectorAll('tr')[offset < 2 ? 0 : offset - 1];
    return row?.getBoundingClientRect() ?? whole;
  }
  return whole;
}

function lineRange(code: Element, from: number, to: number): Range | undefined {
  const lines = (code.textContent ?? '').split('\n');
  if (from < 0 || from >= lines.length) return undefined;
  const last = Math.min(Math.max(from, to), lines.length - 1);
  const start = lines.slice(0, from).reduce((n, l) => n + l.length + 1, 0);
  let end = lines.slice(0, last + 1).reduce((n, l) => n + l.length + 1, 0) - 1;
  // An empty range has no size, so select the line break of an empty line.
  if (end === start && last < lines.length - 1) end++;
  const range = document.createRange();
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (!started && start <= offset + length) {
      range.setStart(node, start - offset);
      started = true;
    }
    if (started && end <= offset + length) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset += length;
  }
  return undefined;
}

/** Scrolls to a line once the content has been rendered. */
export class Revealer {
  private pending: { content: string; target: RevealTarget } | undefined;
  private stop: (() => void) | undefined;

  constructor(
    private readonly root: HTMLElement,
    private readonly onRevealed: (line: number) => void,
  ) {
    new MutationObserver(() => this.attempt()).observe(root, { childList: true, subtree: true });
  }

  /** Reveals `target` once `content` is on screen. */
  request(content: string, target: RevealTarget): void {
    // Empty content is never rendered, so do not keep a target that would apply once something is typed.
    this.pending = content ? { content, target } : undefined;
    this.attempt();
  }

  /** The content changed before a pending reveal was applied, so apply it to the new content. */
  update(content: string): void {
    if (this.pending) this.request(content, this.pending.target);
  }

  /** Cancels a pending reveal, for example when the document changes. */
  cancel(): void {
    this.pending = undefined;
    this.stop?.();
  }

  private attempt(): void {
    if (!this.pending) return;
    const preview = this.root.querySelector<HTMLElement>('.markdown-preview');
    const scroller = preview?.parentElement;
    if (!preview || !scroller) return;
    const rendered = preview.querySelector<HTMLElement>('[data-src-run]:last-child')?.dataset.srcRun;
    if (rendered === undefined || sourceOf(Number(rendered)) !== this.pending.content) return;

    const { target } = this.pending;
    this.pending = undefined;
    this.move(scroller, preview, target);
  }

  private move(scroller: HTMLElement, preview: HTMLElement, target: RevealTarget): void {
    this.stop?.();
    const block = findBlock(preview, target.start);
    const marker = document.createElement('div');
    marker.className = 'bk-reveal';
    marker.setAttribute('aria-hidden', 'true');

    const place = () => {
      const view = scroller.getBoundingClientRect();
      if (!block) {
        scroller.scrollTop = 0;
        return;
      }
      if (!block.isConnected) {
        // Rendering again replaced the block, and its line may have moved. Keep the scroll position.
        this.stop?.();
        return;
      }
      const { top, bottom } = locate(block, target);
      const offset = top - view.top + scroller.scrollTop;
      const height = bottom - top;
      // Center the block if it fits; otherwise align its top.
      const margin = height < view.height ? Math.min((view.height - height) / 2, view.height / 3) : 0;
      scroller.scrollTop = offset - margin;
      marker.style.top = `${offset}px`;
      marker.style.height = `${height}px`;
    };

    if (block && target.highlight) scroller.append(marker);
    place();

    const resize = new ResizeObserver(place);
    resize.observe(preview);
    const settled = window.setTimeout(() => release(), SETTLE_MS);
    const faded = window.setTimeout(() => marker.remove(), HIGHLIGHT_MS);
    // Stop correcting the position once the user interacts.
    const release = () => {
      resize.disconnect();
      clearTimeout(settled);
      for (const type of ['wheel', 'pointerdown', 'keydown']) window.removeEventListener(type, release, true);
    };
    for (const type of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(type, release, true);
    this.stop = () => {
      release();
      clearTimeout(faded);
      marker.remove();
      this.stop = undefined;
    };
    this.onRevealed(block ? Number(block.dataset.srcLine) : 0);
  }
}
