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

it.each([
  ['a comma in the URL', 'https://api.star-history.com/svg?repos=a/b,c/d&amp;theme=dark', 'https://api.star-history.com/svg?repos=a/b,c/d&amp;theme=dark'],
  ['a data URL', 'data:image/png;base64,AAAA 2x', 'data:image/png;base64,AAAA'],
  ['several candidates', ' https://x/a.png 1x, https://x/b.png 2x', 'https://x/a.png'],
  ['a candidate without a size', 'https://x/a.png, https://x/b.png 2x', 'https://x/a.png'],
])('takes the first URL of a srcset: %s', (_, srcset, expected) => {
  const picture = (quote: string) => `<picture><source media="(prefers-color-scheme: dark)" srcset=${quote}${srcset}${quote}><img src="https://x/l.png"></picture>`;
  for (const quote of ['"', "'"]) {
    expect(rewriteImageSources(picture(quote))).toBe(`<img data-bk-scheme="light" src="https://x/l.png"><img data-bk-scheme="dark" src="${expected}">`);
  }
});

it('reads a srcset without quotes', () => {
  expect(rewriteImageSources('<picture><source srcset=https://x/d.png media="(prefers-color-scheme: dark)"><img src="https://x/l.png"></picture>')).toContain('dark" src="https://x/d.png"');
});

it('separates rooted paths from relative ones', () => {
  expect(parseImagePath('/p:/docs/a.png')).toEqual({ path: '/p:/docs/a.png', rooted: false });
  expect(parseImagePath('/p:/docs/~rooted~/C:/x/a.png')).toEqual({ path: '/C:/x/a.png', rooted: true });
});
