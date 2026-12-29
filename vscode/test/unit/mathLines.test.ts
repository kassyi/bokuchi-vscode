import { expect, it } from 'vitest';
import { processKatex } from '../../../src/utils/markdownRenderers';
import { collapseMath } from '../../webview/mathLines';
import { fixture } from '../fixture';

// mathLines.ts copies expressions that upstream does not export. If this fails after an upstream update, copy them again.
it.each([
  fixture,
  '$$\na\n$$\n\n$$\nb\n$$',
  '$a\nb$ and $c$',
  'costs $5\nor $6',
  '\\$5 and $a\\$b$',
  '$$a$$ $b$ $$$c$$$',
  '$$\nopen',
  '`$a$` $b$ ```$$```',
  '```\n$$\n```\n$$\na\n$$\n\n    $x$\n',
  '- $$\n  a\n  $$\n> $$\n> b\n> $$',
  'no math',
  'KaTeXmathPLACEHOLDER0END\n\n$$\na\n$$',
])('replaces math like upstream: %j', async (text) => {
  expect(collapseMath(text).lines.join('\n')).toBe((await processKatex(text)).markdown);
});
