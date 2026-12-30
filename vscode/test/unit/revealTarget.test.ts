import { expect, it } from 'vitest';
import { isRequested, targetOf } from '../../extension/revealTarget';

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

it.each([
  ['the start of the file', at(0, 0), at(0, 0), false],
  ['another line', at(1, 0), at(1, 0), true],
  ['a range from line 1', at(0, 0), at(4, 0), true],
  ['part of line 1', at(0, 0), at(0, 3), true],
])('whether a link selected something: %s', (_, start, end, requested) => {
  expect(isRequested({ start, end })).toBe(requested);
});
