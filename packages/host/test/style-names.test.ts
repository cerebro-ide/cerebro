import { describe, expect, it } from 'vitest';
import { styleCompletions, styleNameAt } from '../src/style-names.js';

/** The name at each `|` of a file's text, in turn, those that are a rule's marked. */
const names = (path: string, marked: string) =>
  marked.split('\n').flatMap((_, line, lines) => {
    const text = marked.replaceAll('|', '');
    const parts = (lines[line] as string).split('|');
    return parts.slice(1).map((_part, i) => {
      const column = parts.slice(0, i + 1).join('').length;
      const found = styleNameAt({ path, text }, { line, column });
      return found && (found.rule ? `${found.name} {}` : found.name);
    });
  });

describe('styleNameAt', () => {
  it('is the class or the id a place is in or beside, in markup', () => {
    expect(names('a.html', '<i>\n<p class="|btn btn-|primary| | ">t|ext</p>')).toEqual([
      '.btn',
      '.btn-primary',
      '.btn-primary',
      undefined,
      undefined,
    ]);
    expect(names('a.tsx', "<p className={on ? 'a|' : ''} />")).toEqual(['.a']);
    expect(names('a.js', '<p id="|a" />')).toEqual(['#a']);
  });

  it('is a rule’s, in a style sheet or a page’s style', () => {
    expect(names('a.scss', '|.a {\n  &|__b { c|olor: red; }\n}')).toEqual([
      '.a {}',
      '.a__b {}',
      undefined,
    ]);
    expect(names('a.html', '<style>.a| { }</style>')).toEqual(['.a {}']);
  });

  it('isn’t in other files', () => {
    expect(names('a.ts', 'class="|a"')).toEqual([undefined]);
    expect(names('a.md', 'class="|a"')).toEqual([undefined]);
  });
});

describe('styleCompletions', () => {
  const names = (mark: '.' | '#') =>
    Promise.resolve(
      new Map(mark === '.' ? [['.btn', ['css/a.css', 'b.css']]] : [['#main', ['a.css']]]),
    );

  it('gives those of the attribute’s kind, in place of what’s written of one', async () => {
    const file = { path: 'a.html', text: '<i>\n<p class="x b" id="">' };
    const at = { line: 1, column: 13 };
    expect(await styleCompletions(file, at, names)).toEqual([
      {
        label: 'btn',
        detail: 'a.css and 1 more',
        edit: { from: { line: 1, column: 12 }, to: at, text: 'btn' },
      },
    ]);
    const id = { line: 1, column: 19 };
    expect(await styleCompletions(file, id, names)).toEqual([
      { label: 'main', detail: 'a.css', edit: { from: id, to: id, text: 'main' } },
    ]);
  });

  it('gives none elsewhere', async () => {
    const at = { line: 0, column: 7 };
    expect(await styleCompletions({ path: 'a.html', text: '<p>text</p>' }, at, names)).toEqual([]);
    expect(await styleCompletions({ path: 'a.md', text: 'class="b"' }, at, names)).toEqual([]);
  });
});
