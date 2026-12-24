import { describe, expect, it } from 'vitest';
import { linkAt, linksIn } from '../src/links.js';

/** What's found with the pointer on the `^`, which isn't in the text. */
const at = (marked: string) => linkAt(marked.replace('^', ''), marked.indexOf('^'))?.text;

describe('a link in a terminal’s text', () => {
  it('is a web address, without the punctuation around it', () => {
    expect(at('See ^https://x.y/pull/1.')).toBe('https://x.y/pull/1');
    expect(at('(https://x.^y/a?b=c#d), then')).toBe('https://x.y/a?b=c#d');
    expect(at('https://x.y/^a_(b)')).toBe('https://x.y/a_(b)');
    expect(at('│ http://localhost:5173/^│')).toBeUndefined();
    expect(at('│ http://localhost:5173^/│')).toBe('http://localhost:5173/');
    expect(at('See https://x.y/a^.')).toBeUndefined();
  });

  it('is a path to a file, with its line and column', () => {
    expect(at(' ❯ src/^a.test.ts:12:5')).toBe('src/a.test.ts:12:5');
    expect(at('src/a.ts(1^2,5): error TS2322')).toBe('src/a.ts(12,5)');
    expect(at('    at run (/r/src/^a.ts:3:1)')).toBe('/r/src/a.ts:3:1');
    expect(at('at file:///r/^a.mjs:3:1')).toBe('file:///r/a.mjs:3:1');
    expect(at('C:\\r\\^a.ts:3')).toBe('C:\\r\\a.ts:3');
    expect(at('Edit(^README.md)')).toBe('README.md');
  });

  it('is a path with a slash, a folder’s as it may be', () => {
    expect(at('in ^packages/app now')).toBe('packages/app');
    expect(at('built ^dist/.')).toBe('dist/');
    expect(at('cd ^../..')).toBe('../..');
    expect(at('/r/a.^b/c')).toBe('/r/a.b/c');
    expect(at('/r/^.github/workflows')).toBe('/r/.github/workflows');
    expect(at('bin/^run:3')).toBe('bin/run:3');
    expect(at('file:///r/^src')).toBe('file:///r/src');
  });

  it('is one of several, each at its place', () => {
    const text = 'a.ts:1 and https://x.y.';
    expect(linksIn(text).map((link) => text.slice(link.start, link.end))).toEqual([
      'a.ts:1',
      'https://x.y',
    ]);
    expect(linksIn('none here')).toEqual([]);
  });

  it('is nothing else', () => {
    expect(at('just ^words here')).toBeUndefined();
    expect(at('src/a.ts ^ b')).toBeUndefined();
  });
});
