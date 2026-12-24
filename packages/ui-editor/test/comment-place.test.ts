import { expect, it } from 'vitest';
import { commentPlace } from '../src/index.js';

const lines = (path: string, text: string) => {
  let pos = 0;
  return text.split('\n').map((line) => {
    const place = commentPlace(path, text, pos);
    pos += line.length + 1;
    return [line.trim(), place];
  });
};

it('tells how a line takes a comment above it', () => {
  const text = [
    'const a = <a',
    '  b="x',
    '  y"',
    '>',
    '  text {x(',
    '    1)}',
    '  <b/>',
    '</a>;',
    'let s = `a',
    '  b ${c(',
    '  2)}`;',
    '/* a',
    '  b */',
    'f(<>',
    '  z</>);',
  ].join('\n');
  expect(lines('a.tsx', text)).toEqual([
    ['const a = <a', 'code'],
    ['b="x', 'code'],
    ['y"', undefined],
    ['>', 'code'],
    ['text {x(', 'jsx'],
    ['1)}', 'code'],
    ['<b/>', 'jsx'],
    ['</a>;', 'jsx'],
    ['let s = `a', 'code'],
    ['b ${c(', undefined],
    ['2)}`;', 'code'],
    ['/* a', 'code'],
    ['b */', undefined],
    ['f(<>', 'code'],
    ['z</>);', 'jsx'],
  ]);
});

it('tells it of a style sheet', () => {
  for (const path of ['a.css', 'a.scss', 'a.less']) {
    expect(lines(path, 'a {\n  color: red;\n}\n/* b\n  c */')).toEqual([
      ['a {', 'style'],
      ['color: red;', 'style'],
      ['}', 'style'],
      ['/* b', 'style'],
      ['c */', undefined],
    ]);
  }
});

it('says nothing of other languages', () => {
  expect(commentPlace('a.vue', '<p>a</p>', 0)).toBeUndefined();
  expect(commentPlace('a.unknown', 'a', 0)).toBeUndefined();
});
