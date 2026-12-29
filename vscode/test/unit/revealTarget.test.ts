import { expect, it } from 'vitest';
import { targetOf } from '../../extension/revealTarget';

const at = (line: number, character: number) => ({ line, character });

it.each([
  ['a cursor at the start of a line', at(5, 0), at(5, 0), 5, 5],
  ['part of one line', at(5, 2), at(5, 9), 5, 5],
  // Claude Code selects a.md:78-82 like this.
  ['a range up to the start of the next line', at(77, 0), at(82, 0), 77, 81],
  ['one whole line with its line break', at(5, 0), at(6, 0), 5, 5],
  ['a range that ends inside a line', at(5, 3), at(7, 1), 5, 7],
])('%s', (_, start, end, first, last) => {
  expect(targetOf({ start, end }, true)).toEqual({ start: first, end: last, highlight: true });
});
