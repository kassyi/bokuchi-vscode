import { maskCodeRegions } from '../../src/utils/codeRegions';

// The same expressions as processKatex in src/utils/markdownRenderers.ts, which does not export them.
const DISPLAY_MATH = /\$\$([\s\S]*?)\$\$/g;
const INLINE_MATH = /(?<!\$)\$(?!\$)((?:[^$\\]|\\.)+)\$(?!\$)/g;
/** Follows our own placeholders until the lines are counted, because the document can contain the same word. */
const MARK = '\uE000';
const PLACEHOLDER = new RegExp(`(KaTeXmathPLACEHOLDER(\\d+)END)${MARK}`, 'g');

export const hasMathPlaceholder = (text: string) => /KaTeXmathPLACEHOLDER\d+END/.test(text);

/**
 * Repeats the replacement that processKatex makes, where math over several lines becomes one word.
 * Returns the resulting lines and the line of `text` that each one starts at.
 */
export function collapseMath(text: string): { lines: string[]; starts: number[] } {
  const { masked, restore } = maskCodeRegions(text);
  /** Line breaks that each placeholder replaced. */
  const breaks: number[] = [];
  const hidden = (part: string) => [...part.matchAll(PLACEHOLDER)].reduce((sum, m) => sum + (breaks[Number(m[2])] ?? 0), 0);
  const collapse = (math: string) => {
    breaks.push(restore(math).split('\n').length - 1 + hidden(math));
    return `KaTeXmathPLACEHOLDER${breaks.length - 1}END${MARK}`;
  };
  const lines = restore(masked.replace(DISPLAY_MATH, collapse).replace(INLINE_MATH, collapse)).split('\n');
  let next = 0;
  const starts = lines.map((line) => {
    const start = next;
    next += 1 + hidden(line);
    return start;
  });
  return { lines: lines.map((line) => line.replace(PLACEHOLDER, '$1')), starts };
}
