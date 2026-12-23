import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { CodeEditor, EditorDocument, todosIn } from '../src/index.js';

/** The TODOs' words, by line. */
const found = (path: string, ...lines: string[]) =>
  todosIn(path, lines.join('\n')).map(({ line, text, range }) => [line, text.slice(...range)]);

describe('a file’s TODOs', () => {
  it('are in its comments, in either case, to the line’s or the comment’s end', () => {
    expect(
      found(
        'a.ts',
        "const todo = 'TODO not a comment';",
        'f(); // TODO: tell f',
        '/* fixme now */ g();',
        '/**',
        ' * Words, todo more words',
        ' */',
        '// TODOS and mastodo aren’t',
        '// TODO',
      ),
    ).toEqual([
      [1, 'TODO: tell f'],
      [2, 'fixme now'],
      [4, 'todo more words'],
      [7, 'TODO'],
    ]);
    expect(found('a.ts', 'const n = 1;')).toEqual([]);
    expect(found('a.py', 'x = 1  # TODO x')).toEqual([[0, 'TODO x']]);
    expect(found('a.html', '<p>TODO</p><!-- TODO here -->')).toEqual([[0, 'TODO here']]);
    expect(found('a.sh', 'echo TODO # todo there')).toEqual([[0, 'todo there']]);
    expect(found('a.md', '# TODO', '', '<!-- TODO this -->')).toEqual([[2, 'TODO this']]);
  });

  it('are after a comment’s mark in a language the editor doesn’t know', () => {
    expect(
      found('a.go', 'todo := 1', 'x() // TODO x', '/*', ' * TODO y', ' */', '-- FIXME z'),
    ).toEqual([
      [1, 'TODO x'],
      [3, 'TODO y'],
      [5, 'FIXME z'],
    ]);
  });
});

describe('TODOs in the editor', () => {
  let cleanup: (() => void) | undefined;
  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  function mount(path: string, text: string) {
    const container = document.createElement('div');
    container.style.cssText = 'position: fixed; left: 0; top: 0; width: 600px; height: 400px;';
    document.documentElement.dataset['cerebroTheme'] = 'dark';
    document.body.append(container);
    const handle = render(
      () => <CodeEditor path={path} document={new EditorDocument(text)} />,
      container,
    );
    cleanup = () => {
      handle.dispose();
      container.remove();
    };
    const root = (container.querySelector('.cerebro-editor-code') as HTMLElement)
      .shadowRoot as ShadowRoot;
    const marked = () => [...root.querySelectorAll('.cerebro-todo')].map((e) => e.textContent);
    return { root, marked };
  }

  it('are coloured, with their next lines while indented further', () => {
    const { root, marked } = mount(
      'a.ts',
      [
        '// TODO one',
        '//   goes on',
        '//   and on',
        '// not here',
        '//   nor here',
        '/*',
        '   TODO two',
        '     more */',
        'f(); // TODO three',
        '          g(); //      code before it',
        '// TODO four',
        '',
        '//    a line apart',
        '// TODO five',
        '//      TODO six',
        '// TODO seven',
        '//        ',
      ].join('\n'),
    );
    expect(marked()).toEqual([
      'TODO one',
      'goes on',
      'and on',
      'TODO two',
      'more',
      'TODO three',
      'TODO four',
      'TODO five',
      'TODO six',
      'TODO seven',
    ]);
    const colour = getComputedStyle(root.querySelector('.cerebro-todo') as Element).color;
    expect(colour).toBe('rgb(139, 179, 61)');
  });

  it('follow what’s typed, in a file of no language too', async () => {
    const { root, marked } = mount('a.txt', '# later');
    expect(marked()).toEqual([]);
    await userEvent.click(root.querySelector('.cm-line') as Element);
    await userEvent.keyboard('{Control>}{Home}{/Control}{ArrowRight}{ArrowRight}todo ');
    expect(marked()).toEqual(['todo later']);
  });
});
