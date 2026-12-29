/**
 * Maps each preprocessed line to a line of the original Markdown (0-based).
 *
 * After trimming the common head and tail, splits the range at lines that occur once on both sides (patience diff).
 * Without such lines, matches lines that variables or math changed only in part, by their common prefix and suffix.
 * Lines that still have no match are assigned in order from the start of the range.
 */
export function mapLines(processed: string[], source: string[]): number[] {
  const map = new Array<number>(processed.length).fill(0);
  const stack: [number, number, number, number][] = [[0, processed.length, 0, source.length]];

  while (stack.length > 0) {
    let [a0, a1, b0, b1] = stack.pop()!;
    while (a0 < a1 && b0 < b1 && processed[a0] === source[b0]) map[a0++] = b0++;
    while (a0 < a1 && b0 < b1 && processed[a1 - 1] === source[b1 - 1]) map[--a1] = --b1;
    if (a0 >= a1) continue;

    let anchors = b0 < b1 ? commonUniqueLines(processed, a0, a1, source, b0, b1) : [];
    if (anchors.length === 0) anchors = similarLines(processed, a0, a1, source, b0, b1);
    if (anchors.length === 0) {
      // A replaced range. If it came from a single line, every line maps to that line.
      const last = Math.max(b0, b1 - 1);
      for (let i = a0; i < a1; i++) map[i] = Math.min(b0 + (i - a0), last, Math.max(0, source.length - 1));
      continue;
    }
    let pa = a0;
    let pb = b0;
    for (const [a, b] of anchors) {
      map[a] = b;
      stack.push([pa, a, pb, b]);
      pa = a + 1;
      pb = b + 1;
    }
    stack.push([pa, a1, pb, b1]);
  }
  return map;
}

function commonUniqueLines(
  a: string[], a0: number, a1: number,
  b: string[], b0: number, b1: number,
): [number, number][] {
  const inA = uniqueIndexes(a, a0, a1);
  const inB = uniqueIndexes(b, b0, b1);
  const pairs: [number, number][] = [];
  for (const [line, i] of inA) {
    const j = inB.get(line);
    if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]);
  }
  // Map keeps insertion order, so pairs are sorted by i. The longest increasing subsequence of j drops reordered lines.
  const tails: number[] = [];
  const previous = new Array<number>(pairs.length).fill(-1);
  pairs.forEach(([, j], k) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < j) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) previous[k] = tails[lo - 1];
    tails[lo] = k;
  });
  const result: [number, number][] = [];
  for (let k = tails.length > 0 ? tails[tails.length - 1] : -1; k >= 0; k = previous[k]) result.push(pairs[k]);
  return result.reverse();
}

const MAX_CELLS = 1_000_000;
const MIN_SIMILARITY = 0.3;

/** 0 to 1: length of the common prefix and suffix divided by the length of the shorter line. */
function similarity(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  if (limit === 0) return 0;
  let head = 0;
  while (head < limit && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < limit - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return head + tail < 2 ? 0 : (head + tail) / limit;
}

/** Pairs lines in order so that the total similarity is highest. Blank lines are ignored. */
function similarLines(
  a: string[], a0: number, a1: number,
  b: string[], b0: number, b1: number,
): [number, number][] {
  const rows = a1 - a0;
  const width = b1 - b0 + 1;
  if (rows === 0 || width === 1 || rows * width > MAX_CELLS) return [];
  const score = new Float32Array((rows + 1) * width);
  const matched = new Uint8Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = width - 2; j >= 0; j--) {
      const cell = i * width + j;
      score[cell] = Math.max(score[cell + width], score[cell + 1]);
      const s = a[a0 + i].trim() ? similarity(a[a0 + i], b[b0 + j]) : 0;
      if (s >= MIN_SIMILARITY && s + score[cell + width + 1] > score[cell]) {
        score[cell] = s + score[cell + width + 1];
        matched[cell] = 1;
      }
    }
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < rows && j < width - 1; ) {
    const cell = i * width + j;
    if (matched[cell]) pairs.push([a0 + i++, b0 + j++]);
    else if (score[cell + width] >= score[cell + 1]) i++;
    else j++;
  }
  return pairs;
}

/** Line to index. Lines that occur more than once in the range get -1. */
function uniqueIndexes(lines: string[], from: number, to: number): Map<string, number> {
  const seen = new Map<string, number>();
  for (let i = from; i < to; i++) seen.set(lines[i], seen.has(lines[i]) ? -1 : i);
  return seen;
}
