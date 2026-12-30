/** Maps lines of the original Markdown to heights in the preview, and back. */

export interface Anchor {
  /** 0-based line. */
  line: number;
  /** Distance from the top of the scrolled content in pixels. */
  y: number;
}

/** Keeps the anchors whose line and height both increase, so that both directions have one answer. */
export function increasing(anchors: Iterable<Anchor>): Anchor[] {
  const kept: Anchor[] = [];
  for (const anchor of anchors) {
    const last = kept.at(-1);
    // A NaN fails the comparison and is dropped too.
    if (!last ? anchor.line >= 0 && anchor.y >= 0 : anchor.line > last.line && anchor.y > last.y) kept.push(anchor);
  }
  return kept;
}

function convert(anchors: Anchor[], value: number, from: keyof Anchor, to: keyof Anchor): number {
  if (anchors.length === 0) return 0;
  let low = 0;
  let high = anchors.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (anchors[middle][from] <= value) low = middle;
    else high = middle - 1;
  }
  const a = anchors[low];
  const b = anchors[low + 1];
  if (!b || value <= a[from]) return a[to];
  return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
}

/** The line can have a fraction, for the part of a long line that is scrolled away. */
export const yOfLine = (anchors: Anchor[], line: number): number => convert(anchors, line, 'line', 'y');
export const lineOfY = (anchors: Anchor[], y: number): number => convert(anchors, y, 'y', 'line');
