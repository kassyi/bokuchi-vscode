import type { RevealTarget } from '../shared/protocol';

interface Position { line: number; character: number }

/** Whether a link has selected something. Without a line, the cursor stays at the start of the file. */
export function isRequested({ start, end }: { start: Position; end: Position }): boolean {
  return start.line > 0 || end.line > 0 || end.character > 0;
}

/** Lines covered by a selection. One that ends at the start of a line, as in Claude Code range links, does not include that line. */
export function targetOf({ start, end }: { start: Position; end: Position }, highlight: boolean): RevealTarget {
  const last = end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
  return { start: start.line, end: last, highlight };
}
