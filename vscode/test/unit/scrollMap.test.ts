import { describe, expect, it } from 'vitest';
import { increasing, lineOfY, yOfLine } from '../../webview/scrollMap';

const anchors = increasing([
  { line: 0, y: 0 },
  { line: 0, y: 16 },
  { line: 2, y: 100 },
  { line: NaN, y: 110 },
  { line: 10, y: 90 },
  { line: 3, y: 400 },
  { line: 23, y: 500 },
]);

describe('scrollMap', () => {
  it('drops anchors that go back or have no line', () => expect(anchors.map((a) => a.line)).toEqual([0, 2, 3, 23]));
  it('interpolates between anchors', () => {
    expect(yOfLine(anchors, 1)).toBe(50);
    expect(yOfLine(anchors, 2.5)).toBe(250);
    expect(yOfLine(anchors, 13)).toBe(450);
  });
  it('stays inside the document', () => {
    expect(yOfLine(anchors, -1)).toBe(0);
    expect(yOfLine(anchors, 999)).toBe(500);
    expect(lineOfY(anchors, -5)).toBe(0);
    expect(lineOfY(anchors, 9999)).toBe(23);
    expect(yOfLine([], 5)).toBe(0);
  });
  it('returns to the same line in both directions', () => {
    for (let line = 0; line <= 23; line += 0.25) expect(lineOfY(anchors, yOfLine(anchors, line))).toBeCloseTo(line, 8);
  });
});
