import { describe, expect, it } from 'vitest';
import { selectorsIn, selectorsInPage } from '../src/index.js';

const shown = (source: string, read = selectorsIn) =>
  read(source).map(
    ({ name, line, column, last }) => `${name} ${String(line)}:${String(column)}-${String(last)}`,
  );

describe('selectorsIn', () => {
  it('finds each class and id a selector names, where it does, with its rule’s last line', () => {
    expect(
      shown(
        [
          '.card, #main .title:hover {',
          '  color: red;',
          '}',
          '@media (min-width: 1.5em) {',
          '  a:not(.plain) { margin: .5em }',
          '}',
          '.md\\:flex { }',
        ].join('\n'),
      ),
    ).toEqual(['.card 0:0-2', '#main 0:7-2', '.title 0:13-2', '.plain 4:8-4', '.md:flex 6:0-6']);
  });

  it('leaves out comments, strings, addresses and declarations', () => {
    expect(
      shown(
        [
          '/* .no { */ .a[href=".b {"] { background: url(x.png); }',
          "// it's .c {",
          '.d { @extend .e; src: url("f.g{"); .mixin(); }',
        ].join('\n'),
      ),
    ).toEqual(['.a 0:12-0', '.d 2:0-2']);
  });

  it('names a nested rule’s `&` with its parents’ names, through at-rules', () => {
    expect(
      shown(
        [
          '.card, .panel {',
          '  @media print { &__title { &--big { } } }',
          '  &:hover, .in { }',
          '  .item-#{$size} { }',
          '  &-#{$size} { }',
          '}',
          '&-alone { }',
        ].join('\n'),
      ),
    ).toEqual([
      '.card 0:0-5',
      '.panel 0:7-5',
      '.card__title 1:17-1',
      '.panel__title 1:17-1',
      '.card__title--big 1:28-1',
      '.panel__title--big 1:28-1',
      '.in 2:11-2',
    ]);
  });

  it('has each one’s selector as written, or its name where it’s nested by `&`', () => {
    expect(
      selectorsIn('p, .main\n  .a:hover { &-b, .c & { } }').map(({ name, selector }) => [
        name,
        selector,
      ]),
    ).toEqual([
      ['.main', '.main .a:hover'],
      ['.a', '.main .a:hover'],
      ['.a-b', '.a-b'],
      ['.c', '.c'],
    ]);
  });

  it('ends a rule not closed with the text', () => {
    expect(shown('.a {\n  color: red;\n')).toEqual(['.a 0:0-2']);
    expect(shown('} .b { }')).toEqual(['.b 0:2-0']);
  });
});

describe('selectorsInPage', () => {
  it('finds those of its styles alone, at their places in the page', () => {
    const page = [
      '<style media="print">.a { }</style>',
      '<p>.no { }</p>',
      '<STYLE>',
      '  #b { }',
      '</STYLE>',
    ].join('\n');
    expect(shown(page, selectorsInPage)).toEqual(['.a 0:21-0', '#b 3:2-3']);
  });
});
