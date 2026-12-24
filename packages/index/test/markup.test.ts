import { describe, expect, it } from 'vitest';
import { styleNamesIn, styleWrittenAt } from '../src/index.js';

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

  it('finds those code takes from a CSS module it imports, with its path', () => {
    const text = [
      `import styles from './card.module.css'; import * as $s from "../b.scss";`,
      `const old = require('@/c.less'); import './plain.css'; import other from './d.js';`,
      `<p className={cx(styles.title, "own", styles['is-open'], styles?.["b"])} id={$s.main} />;`,
      `old?.gone + x.styles.no + mystyles.no + other.no + styles[key]`,
    ].join('\n');
    const found = styleNamesIn(text);
    expect(found.map(({ name, sheet }) => [name, sheet])).toEqual([
      ['.title', './card.module.css'],
      ['.own', undefined],
      ['.is-open', './card.module.css'],
      ['.b', './card.module.css'],
      ['.main', '../b.scss'],
      ['.gone', '@/c.less'],
    ]);
    expect(found.map(({ name, from, to }) => `.${text.slice(from, to)}` === name)).not.toContain(
      false,
    );
  });

  it('finds none in what’s not closed', () => {
    expect(names('<p class="a')).toEqual([]);
    expect(names('<p class={`a')).toEqual([]);
    expect(names('<p class={a ')).toEqual([]);
  });
});

describe('styleWrittenAt', () => {
  it('is where the name before a place starts, in an attribute that names them', () => {
    const text = '<p class="btn ca" id="" title="x">';
    const at = (part: string) => styleWrittenAt(text, text.indexOf(part) + part.length);
    expect(at('btn ca')).toEqual({ mark: '.', from: text.indexOf('ca') });
    expect(at('btn ')).toEqual({ mark: '.', from: text.indexOf('ca') });
    expect(at('id="')).toEqual({ mark: '#', from: text.indexOf('" title') });
    expect(at('title="')).toBeUndefined();
    // Not closed yet; and one within braces.
    expect(styleWrittenAt('\n<p class="a bt', 15)).toEqual({ mark: '.', from: 13 });
    expect(styleWrittenAt("<p class={on ? 'bt' : ''}>", 18)).toEqual({ mark: '.', from: 16 });
  });

  it('is one taken from a CSS module, as a property or a string', () => {
    const imported = `import a from './a.css'; import s from './s.css';\n`;
    const at = (written: string) => {
      const text = `${imported}${written}`;
      const found = styleWrittenAt(text, text.length);
      return found && { ...found, from: text.slice(found.from) };
    };
    const sheet = './s.css';
    expect(at('x = s.ti')).toEqual({ mark: '.', from: 'ti', module: { sheet, property: true } });
    expect(at('x = s?.')).toEqual({ mark: '.', from: '', module: { sheet, property: true } });
    expect(at(`<p class={s['is-`)).toEqual({
      mark: '.',
      from: 'is-',
      module: { sheet, property: false },
    });
    expect(at('s["a b')).toMatchObject({ from: 'a b', module: { sheet } });
    expect(at('s.ti + ')).toBeUndefined();
  });
});
