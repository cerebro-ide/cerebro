import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  ALREADY_FORMATTED,
  CodeEditor,
  editingIn,
  EditorDocument,
  fileIn,
  formatIn,
  hintIn,
  formattedLines,
  reindentIn,
  replaceIn,
  shownIn,
  type FormatWords,
  historyNamesIn,
  type AskFormat,
  type AskPasted,
  type CodeEditorProps,
} from '../src/index.js';

let cleanup: (() => void) | undefined;

afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  await userEvent.cleanup();
});

function mount(props: Omit<CodeEditorProps, 'path'>) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 800px; height: 500px;';
  document.documentElement.dataset['cerebroTheme'] = 'dark';
  document.body.append(container);
  const handle = render(() => <CodeEditor path="a.ts" {...props} />, container);
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  return (container.querySelector('.cerebro-editor-code') as HTMLElement).shadowRoot as ShadowRoot;
}

// Lines above the caret: the hint shows above it.
const TEXT = '\n\n\nf( a );\ng( b );\n';
const at = (line: number, column: number) => ({ line, column });
/** The edits that take the spaces inside the parentheses away, on `lines`. */
const tidy = (...lines: number[]) =>
  lines.flatMap((line) => [
    { from: at(line, 2), to: at(line, 3), text: '' },
    { from: at(line, 4), to: at(line, 5), text: '' },
  ]);

const hint = (root: ShadowRoot) => root.querySelector('.cerebro-hint')?.textContent;

/** An editor on TEXT, the caret at the end. */
async function editing(format: AskFormat, doc = new EditorDocument(TEXT)) {
  const root = mount({ document: doc, format });
  await userEvent.click(root.querySelector('.cm-content') as HTMLElement);
  await userEvent.keyboard('{Control>}{End}{/Control}');
  return { doc, root };
}

describe('Reformat Code', () => {
  it('formats the text on Ctrl+Alt+L, says how many lines changed, and is undone as one', async () => {
    const format = vi.fn<AskFormat>(() => Promise.resolve(tidy(3, 4)));
    const { doc, root } = await editing(format);
    await userEvent.keyboard('{Control>}{Alt>}l{/Alt}{/Control}');
    await expect.poll(() => doc.text.peek().toString()).toBe('\n\n\nf(a);\ng(b);\n');
    expect(format).toHaveBeenCalledWith(undefined);
    await expect.poll(() => hint(root)).toBe('Formatted 2 lines');
    expect(historyNamesIn(root.querySelector('.cm-content') as HTMLElement)?.undo).toBe(
      'Reformat Code',
    );
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(doc.text.peek().toString()).toBe(TEXT);
  });

  it('formats the selection, a line of it', async () => {
    const format = vi.fn<AskFormat>(() => Promise.resolve(tidy(4)));
    const { doc, root } = await editing(format);
    await userEvent.keyboard('{ArrowUp}{Shift>}{ArrowUp}{/Shift}');
    await userEvent.keyboard('{Control>}{Alt>}l{/Alt}{/Control}');
    await expect.poll(() => hint(root)).toBe(formattedLines(1));
    expect(format).toHaveBeenCalledWith({ from: at(3, 0), to: at(4, 0) });
    expect(doc.text.peek().toString()).toBe('\n\n\nf( a );\ng(b);\n');
  });

  it('takes a place past the end as the end, and a whole file’s edit as what differs in it', async () => {
    // As bash-language-server formats, through shfmt: one edit, to a line no file has (measured).
    const last = 2 ** 31 - 1;
    const format = vi.fn<AskFormat>(() =>
      Promise.resolve([{ from: at(0, 0), to: at(last, last), text: 'a\nb\nc\n' }]),
    );
    const { doc, root } = await editing(format, new EditorDocument('a\n  b\nc\n'));
    await userEvent.keyboard('{Control>}{Alt>}l{/Alt}{/Control}');
    await expect.poll(() => hint(root)).toBe('Formatted 1 line');
    expect(doc.content()).toBe('a\nb\nc\n');
    // Past a line's end is its end, not the next line's text.
    format.mockResolvedValueOnce([{ from: at(0, 1), to: at(0, 99), text: '!' }]);
    await userEvent.keyboard('{Control>}{Alt>}l{/Alt}{/Control}');
    await expect.poll(() => doc.content()).toBe('a!\nb\nc\n');
  });

  it('says when nothing changed, or why it wasn’t formatted', async () => {
    const answers: Awaited<ReturnType<AskFormat>>[] = [
      [],
      // As it was: no change.
      [{ from: at(3, 0), to: at(3, 1), text: 'f' }],
      { refused: 'Its language server doesn’t format it.' },
    ];
    const { doc, root } = await editing(() => Promise.resolve(answers.shift() ?? []));
    for (const expected of [
      ALREADY_FORMATTED,
      ALREADY_FORMATTED,
      'Its language server doesn’t format it.',
    ]) {
      await userEvent.keyboard('{ArrowLeft}{Control>}{Alt>}l{/Alt}{/Control}');
      await expect.poll(() => hint(root)).toBe(expected);
    }
    expect(doc.text.peek().toString()).toBe(TEXT);
  });

  it('makes nothing of an answer to text changed since, and isn’t there read-only', async () => {
    let answer!: (edits: Awaited<ReturnType<AskFormat>>) => void;
    const format = vi.fn<AskFormat>(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const { doc, root } = await editing(format);
    await userEvent.keyboard('{Control>}{Alt>}l{/Alt}{/Control}x');
    answer(tidy(3));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(doc.text.peek().toString()).toBe(`${TEXT}x`);
    expect(hint(root)).toBeUndefined();
    cleanup?.();
    const readOnly = mount({ text: TEXT, format });
    await userEvent.click(readOnly.querySelector('.cm-content') as HTMLElement);
    await userEvent.keyboard('{Control>}{Alt>}l{/Alt}{/Control}');
    expect(format).toHaveBeenCalledTimes(1);
  });

  it('formats an editor for a plugin, from the whole text formatted, in its own words', async () => {
    const words: FormatWords = {
      name: 'Reformat Code With Prettier',
      formatted: (lines) => `Prettier: formatted ${String(lines)} lines`,
      unchanged: 'Prettier: no lines changed',
    };
    const format = vi.fn<AskFormat>(() => Promise.resolve({ text: '\n\n\nf(a);\ng( b );\n' }));
    const { doc, root } = await editing(() => Promise.resolve([]));
    const content = root.querySelector('.cm-content') as HTMLElement;
    expect(fileIn(content)).toBe('a.ts');
    expect(formatIn(content, format, words)).toBe(true);
    await expect.poll(() => doc.text.peek().toString()).toBe('\n\n\nf(a);\ng( b );\n');
    expect(format).toHaveBeenCalledWith(undefined);
    await expect.poll(() => hint(root)).toBe('Prettier: formatted 1 lines');
    expect(historyNamesIn(content)?.undo).toBe('Reformat Code With Prettier');
    formatIn(content, format, words);
    await expect.poll(() => hint(root)).toBe('Prettier: no lines changed');
    // Not in an editor, or in one that can't be edited.
    expect(fileIn(document.body)).toBeUndefined();
    expect(formatIn(document.body, format)).toBe(false);
    cleanup?.();
    const readOnly = mount({ text: TEXT });
    const shown = readOnly.querySelector('.cm-content') as HTMLElement;
    expect(fileIn(shown)).toBeUndefined();
    // It tells what it shows all the same.
    expect(shownIn(shown)).toBe('a.ts');
    expect(shownIn(document.body)).toBeUndefined();
    expect(formatIn(shown, format)).toBe(false);
    expect(format).toHaveBeenCalledTimes(2);
  });

  it('reindents every line as the language does with the editor’s indent, undone as one', () => {
    const doc = new EditorDocument('if (a) {\n    b();\n  if (c) {\n d();\n  }\n}\n');
    const root = mount({ document: doc, indent: () => ({ tabs: false, size: 2 }) });
    const content = root.querySelector('.cm-content') as HTMLElement;
    expect(reindentIn(content, 'Reindent File with 2 Spaces')).toBe(true);
    expect(doc.text.peek().toString()).toBe('if (a) {\n  b();\n  if (c) {\n    d();\n  }\n}\n');
    expect(historyNamesIn(content)?.undo).toBe('Reindent File with 2 Spaces');
    expect(reindentIn(document.body, 'Reindent')).toBe(false);
  });

  it('parses the whole file however long it takes, so a slow machine reindents it all too', () => {
    // Parsed as it opens up to a time budget, the rest later: lines past what's parsed get no
    // indentation, and kept theirs. CodeMirror's parse stops at a deadline it reads from
    // `Date.now()`: here 10 s pass at each read, so any deadline is past after the first piece
    // (a 5 s one left tabs in CI on #233).
    const doc = new EditorDocument('if (a) {\n\tb();\n}\n'.repeat(2_000));
    const root = mount({ document: doc, indent: () => ({ tabs: false, size: 2 }) });
    const content = root.querySelector('.cm-content') as HTMLElement;
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 10_000));
    try {
      reindentIn(content, 'Reindent File with 2 Spaces');
    } finally {
      clock.mockRestore();
    }
    expect(doc.text.peek().toString()).not.toContain('\t');
  });
});

describe('what’s pasted', () => {
  /** An editor that asks `ask`, the caret at its end, and what pastes text there. */
  const pasting = async (ask: AskPasted, text = 'a;\n') => {
    const doc = new EditorDocument(text);
    const root = mount({ document: doc, formatPasted: ask });
    const content = root.querySelector('.cm-content') as HTMLElement;
    await userEvent.click(content);
    await userEvent.keyboard('{Control>}{End}{/Control}');
    const paste = (text: string) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      const init = { clipboardData, bubbles: true, cancelable: true };
      content.dispatchEvent(new ClipboardEvent('paste', init));
    };
    return { doc, content, paste };
  };

  it('is formatted, as a change of its own: undo gives it as it was, then takes it away', async () => {
    const ask = vi.fn<AskPasted>((text) =>
      Promise.resolve({ text: text.replaceAll(' ', ''), name: 'Tidy' }),
    );
    const { doc, content, paste } = await pasting(ask);
    paste('b ( c );');
    await expect.poll(() => doc.text.peek().toString()).toBe('a;\nb(c);');
    expect(ask).toHaveBeenCalledExactlyOnceWith('a;\nb ( c );', { from: 3, to: 11 });
    expect(historyNamesIn(content)?.undo).toBe('Tidy');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(doc.text.peek().toString()).toBe('a;\nb ( c );');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(doc.text.peek().toString()).toBe('a;\n');
    // Typed, nothing's asked.
    await userEvent.keyboard('x y');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('is given as its lines are indented where it is, but one it’s in the middle of', async () => {
    const ask = vi.fn<AskPasted>((text) => Promise.resolve({ text, name: 'Tidy' }));
    const { doc, content, paste } = await pasting(ask, 'function f() {\n');
    paste('if (x) {\ny();\n}');
    const indented = 'function f() {\n    if (x) {\n        y();\n    }';
    await expect.poll(() => doc.text.peek().toString()).toBe(indented);
    expect(ask).toHaveBeenLastCalledWith(indented, { from: 15, to: indented.length });
    await userEvent.keyboard('{Enter}z(');
    const before = doc.text.peek().toString();
    paste('() => {\n1;\n}');
    await expect.poll(() => ask.mock.calls.length).toBe(2);
    expect(ask.mock.lastCall?.[0].startsWith(`${before}() => {\n        1;`)).toBe(true);
    expect(content.textContent).toContain('z(() =>');
  });

  it('stays as it was copied where it can’t be formatted, needn’t be, or was typed after', async () => {
    let answer: (formatted: { text: string; name: string } | undefined) => void = () => undefined;
    const ask = vi.fn<AskPasted>(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const { doc, content, paste } = await pasting(ask);
    paste('b ;');
    answer(undefined);
    await Promise.resolve();
    expect(doc.text.peek().toString()).toBe('a;\nb ;');
    paste('c');
    answer({ text: 'a;\nb ;c', name: 'Tidy' });
    await Promise.resolve();
    expect(historyNamesIn(content)?.undo).toBe('Paste');
    paste(' d');
    await userEvent.keyboard('!');
    answer({ text: 'a;', name: 'Tidy' });
    await Promise.resolve();
    expect(doc.text.peek().toString()).toBe('a;\nb ;c d!');
    // Pasting nothing over a selection takes it away: there's nothing to format.
    await userEvent.keyboard('{Control>}a{/Control}');
    const asked = ask.mock.calls.length;
    paste('');
    expect(ask).toHaveBeenCalledTimes(asked);
  });
});

describe('a text written for an editor', () => {
  it('replaces its own, as one change undo names and takes back, the caret where it’s said', async () => {
    const { doc, root } = await editing(() => Promise.resolve([]));
    const content = root.querySelector('.cm-content') as HTMLElement;
    const now = editingIn(content);
    expect(now).toMatchObject({ path: 'a.ts', text: TEXT, caret: at(5, 0) });
    expect(now?.point.y).toBeGreaterThan(content.getBoundingClientRect().top);
    expect(replaceIn(content, TEXT, { text: `${TEXT}h();\n`, at: TEXT.length + 2 }, 'Write')).toBe(
      true,
    );
    expect(doc.content()).toBe(`${TEXT}h();\n`);
    expect(editingIn(content)?.caret).toEqual(at(5, 2));
    expect(historyNamesIn(content)?.undo).toBe('Write');
    // Changed since.
    expect(replaceIn(content, TEXT, { text: '', at: 0 }, 'Write')).toBe(false);
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(doc.content()).toBe(TEXT);
    hintIn(content, 'None');
    await expect.poll(() => hint(root)).toBe('None');
  });

  it('is only for one that edits a file; a caret out of view is at its edge', async () => {
    expect(editingIn(document.body)).toBeUndefined();
    expect(replaceIn(document.body, '', { text: '', at: 0 }, 'Write')).toBe(false);
    hintIn(document.body, 'None');
    const { root } = await editing(
      () => Promise.resolve([]),
      new EditorDocument('x\n'.repeat(2000)),
    );
    const scroller = root.querySelector('.cm-scroller') as HTMLElement;
    scroller.scrollTop = 0;
    const content = root.querySelector('.cm-content') as HTMLElement;
    await expect
      .poll(() => editingIn(content)?.point.y)
      .toBe(scroller.getBoundingClientRect().bottom);
  });
});
