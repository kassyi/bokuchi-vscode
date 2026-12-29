import { expect, it } from 'vitest';
import { resolveAllowedImage } from '../../extension/imagePath';

const roots = ['/p:/docs', '/p:/work/'];
it.each([
  ['/p:/docs/a.png', '/p:/docs/a.png'],
  ['/P:/Docs/img/a.PNG', '/P:/Docs/img/a.PNG'],
  ['/p:/docs/x/../a.png', '/p:/docs/a.png'],
  ['/p:/work/a.svg', '/p:/work/a.svg'],
  ['/p:/docs/../secret/a.png', undefined],
  ['/p:/docs-other/a.png', undefined],
  ['/p:/docs/.env', undefined],
  ['/p:/docs/a.png/../b.txt', undefined],
  ['/p:/docs/..\\..\\a.png', undefined],
  ['p:/docs/a.png', undefined],
  ['', undefined],
])('%s', (input, expected) => expect(resolveAllowedImage(input, roots, true)).toBe(expected));

it('is case-sensitive when asked to be', () => {
  expect(resolveAllowedImage('/Home/a.png', ['/home'], false)).toBeUndefined();
});
