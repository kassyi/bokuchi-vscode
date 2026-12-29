import { describe, expect, it } from 'vitest';
import { localImageSrc, parseImagePath, rewriteImageSources } from '../../webview/imageSrc';

describe('localImageSrc', () => {
  it.each([
    ['img/a.png', 'img/a.png'],
    ['./a.png', './a.png'],
    ['../a.png', '../a.png'],
    ['my%20pic.png', 'my%20pic.png'],
    ['my pic.png', 'my%20pic.png'],
    ['%E5%9B%B3.png', '%E5%9B%B3.png'],
    ['a.svg?v=1', 'a.svg'],
    ['a.svg#icon', 'a.svg'],
    ['a.svg?v=1#icon', 'a.svg'],
    ['c%23d.png', 'c%23d.png'],
    ['a&amp;b.png', 'a%26b.png'],
    ['100%.png', '100%25.png'],
    ['img%5Ca.png', 'img/a.png'],
    ['/img/a.png', '~rooted~/img/a.png'],
    ['C:/x/a.png', '~rooted~/C%3A/x/a.png'],
    ['C:%5Cx%5Ca.png', '~rooted~/C%3A/x/a.png'],
    ['file:///C:/x/a.png', '~rooted~/C%3A/x/a.png'],
    ['https://example.com/a.png?x=1', undefined],
    ['//example.com/a.png', undefined],
    ['data:image/png;base64,AAAA', undefined],
    ['file://server/share/a.png', undefined],
    ['javascript:alert(1)', undefined],
    ['#x', undefined],
    ['', undefined],
  ])('%s', (src, expected) => expect(localImageSrc(src)).toBe(expected));
});

it('rewrites every quoting style and leaves the other attributes alone', () => {
  expect(rewriteImageSources('<p><img src="a.svg?v=1" alt="x"><img width=1 src=\'b.svg#i\'><img src=c.png?z></p>')).toBe(
    '<p><img src="a.svg" alt="x"><img width=1 src="b.svg"><img src="c.png"></p>',
  );
  expect(rewriteImageSources('<img data-src="a?b" src="https://x/y?z">&lt;img src="a?b"')).toBe(
    '<img data-src="a?b" src="https://x/y?z">&lt;img src="a?b"',
  );
});

it('turns light and dark pictures into one image per scheme', () => {
  const source = '<source media="(prefers-color-scheme: dark)" srcset="d.png?v=1 2x">';
  expect(rewriteImageSources(`<picture>\n  ${source}\n  <img alt="x" src="l.png">\n</picture>`)).toBe(
    '<img data-bk-scheme="light" alt="x" src="l.png"><img data-bk-scheme="dark" alt="x" src="d.png">',
  );
  expect(rewriteImageSources('<picture><source type="image/webp" srcset="a.webp"><img src="a.png"></picture>')).toBe('<img src="a.png">');
  expect(rewriteImageSources('<picture></picture>')).toBe('<picture></picture>');
});

it('separates rooted paths from relative ones', () => {
  expect(parseImagePath('/p:/docs/a.png')).toEqual({ path: '/p:/docs/a.png', rooted: false });
  expect(parseImagePath('/p:/docs/~rooted~/C:/x/a.png')).toEqual({ path: '/C:/x/a.png', rooted: true });
});
