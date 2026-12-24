import { describe, expect, it } from 'vitest';
import { styleNameAt } from '../src/style-names.js';

/** The name at each `|` of a file's text, in turn. */
const names = (marked: string, path = 'a.tsx') => {
  const text = marked.replaceAll('|', '');
  const found: (string | undefined)[] = [];
  for (let at = marked.indexOf('|'); at >= 0; at = marked.indexOf('|', at + 1)) {
    found.push(styleNameAt(path, text, at - found.length));
  }
  return found;
};

describe('styleNameAt', () => {
  it('is the class or the id a place is in or beside', () => {
    expect(names('<p class="|btn btn-|primary|  |" id=\'ma|in\'>t|ext</p>', 'a.html')).toEqual([
      '.btn',
      '.btn-primary',
      '.btn-primary',
      undefined,
      '#main',
      undefined,
    ]);
    expect(names('<p |class="a" data-class="|b" class=c|>', 'a.htm')).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('is in JSX’s braces too, in any string there, and no further', () => {
    expect(
      names("<p className={cx('|a', { '|b': on }, `|c ${on ? \"|d\" : ''} |e`)} title=\"|f\" />"),
    ).toEqual(['.a', '.b', '.c', '.d', '.e', undefined]);
    expect(names('<p class={it\\\'s} title="|a" />')).toEqual([undefined]);
  });

  it('isn’t in what’s not closed, nor in other files', () => {
    expect(names('<p class="|a')).toEqual([undefined]);
    expect(names('<p class={`|a')).toEqual([undefined]);
    expect(names('<p class={a |')).toEqual([undefined]);
    expect(names('class="|a"', 'a.md')).toEqual([undefined]);
  });
});
