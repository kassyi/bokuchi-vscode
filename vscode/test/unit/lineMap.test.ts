import { describe, expect, it } from 'vitest';
import { mapLines } from '../../webview/lineMap';

const map = (processed: string, source: string) => mapLines(processed.split('|'), source.split('|'));

describe('mapLines', () => {
  it('maps unchanged lines to themselves', () => expect(map('a||b', 'a||b')).toEqual([0, 1, 2]));
  it('handles deleted lines', () => expect(map('a|b', 'x|a|y|b')).toEqual([1, 3]));
  it('maps every line expanded from one line back to it', () =>
    expect(map('a|v1|v2|v3|b', 'a|{{v}}|b')).toEqual([0, 1, 1, 1, 2]));
  it('maps a line collapsed from several to the first of them', () => expect(map('a|M|b', 'a|$$|x|$$|b')).toEqual([0, 1, 4]));
  it('keeps the order when the same line repeats', () =>
    expect(map('s||M||s||z', 's||$$|q|$$||s||z')).toEqual([0, 1, 2, 5, 6, 7, 8]));
  it('is not thrown off by math or variable lines between partly replaced lines', () =>
    expect(map('A 1 x||M||B and N', '<!-- @var -->||A 1 {{v}}||$$|a||b|$$||B and $x$')).toEqual([2, 3, 4, 9, 10]));
  it('accepts empty input', () => {
    expect(mapLines([''], [''])).toEqual([0]);
    expect(mapLines(['a'], [])).toEqual([0]);
    expect(mapLines([], ['a'])).toEqual([]);
  });
  it('stays in range and never goes backwards', () => {
    let seed = 1;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 300; round++) {
      const source = Array.from({ length: random(30) + 1 }, () => String(random(12)));
      const processed = source.flatMap((l) => (random(6) === 0 ? [] : random(6) === 0 ? ['v', 'v', l] : [l]));
      const result = mapLines(processed, source);
      result.forEach((line, i) => {
        expect(line).toBeGreaterThanOrEqual(i > 0 ? result[i - 1] : 0);
        expect(line).toBeLessThan(source.length);
      });
    }
  });
  it('stays fast for large files', () => {
    const source = Array.from({ length: 50_000 }, (_, i) => `line ${i}`);
    const started = performance.now();
    const result = mapLines(source.filter((_, i) => i % 100 !== 0), source);
    expect(result[result.length - 1]).toBe(49_999);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
