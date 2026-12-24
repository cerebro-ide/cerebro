import { describe, expect, it } from 'vitest';
import { styleNamesIn } from '../src/index.js';

const names = (text: string) => [...styleNamesIn(text)].map(({ name }) => name);

describe('styleNamesIn', () => {
  it('finds the classes and ids of attributes, where they are', () => {
    const text = '<p class="btn btn-primary  " id=\'main\'>text</p>';
    const found = [...styleNamesIn(text)];
    expect(found.map(({ name }) => name)).toEqual(['.btn', '.btn-primary', '#main']);
    expect(found.map(({ from, to }) => text.slice(from, to))).toEqual([
      'btn',
      'btn-primary',
      'main',
    ]);
    expect(names('<p data-class="b" class=c .id="d">')).toEqual([]);
  });

  it('finds those in JSX’s braces too, in any string there, and no further', () => {
    expect(
      names('<p className={cx("a", { \'b\': on }, `c ${on ? "d" : \'\'} e`)} title="f" />'),
    ).toEqual(['.a', '.b', '.c', '.d', '.e']);
  });

  it('finds none in what’s not closed', () => {
    expect(names('<p class="a')).toEqual([]);
    expect(names('<p class={`a')).toEqual([]);
    expect(names('<p class={a ')).toEqual([]);
  });
});
