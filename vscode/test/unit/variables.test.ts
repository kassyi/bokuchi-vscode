import { expect, it } from 'vitest';
import { expandVariables } from '../../webview/variables';

it.each([
  ['global variable', 'a {{x}} b', { x: '1' }, 'a 1 b'],
  ['surrounding spaces', '{{ x }}', { x: '1' }, '1'],
  ['keeps unknown variables', '{{y}}', { x: '1' }, '{{y}}'],
  ['file variables win', '<!-- @var x: 2 -->\n{{x}}', { x: '1' }, '2'],
  ['value with a colon', '<!-- @var u: http://a -->\n{{u}}', {}, 'http://a'],
  ['drops a definition without a colon', '<!-- @var x -->\na', {}, 'a'],
  ['keeps a definition that is too short', '<!-- @var -->', {}, '<!-- @var -->'],
  ['drops include lines', '<!-- @include: a.md -->\na', {}, 'a'],
  ['turns CRLF into LF and drops the last newline', 'a\r\nb\r\n', {}, 'a\nb'],
  ['empty value', '[{{x}}]', { x: '' }, '[]'],
  ['treats replacement patterns literally', '{{x}}', { x: '$& $1' }, '$& $1'],
  ['does not treat Object properties as variables', '{{constructor}}', {}, '{{constructor}}'],
])('%s', (_name, input, globals, expected) => {
  expect(expandVariables(input, globals as Record<string, string>)).toBe(expected);
});
