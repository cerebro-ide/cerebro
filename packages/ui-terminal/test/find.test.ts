import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { matcher } from '../src/find.js';
import { terminalIn, TerminalView, type TerminalBackend } from '../src/index.js';

describe('what’s found in a line', () => {
  const plain = { caseSensitive: false, wholeWord: false, regexp: false };
  const found = (text: string, line: string, options = {}) =>
    matcher({ ...plain, ...options, text })(line).map(([from, to]) => line.slice(from, to));

  it('is as the options say', () => {
    expect(found('a.b', 'a.b axb A.B')).toEqual(['a.b', 'A.B']);
    expect(found('a.b', 'a.b axb A.B', { caseSensitive: true })).toEqual(['a.b']);
    expect(found('a.b', 'a.b axb A.B', { regexp: true })).toEqual(['a.b', 'axb', 'A.B']);
    expect(found('err|no', 'err errs no', { regexp: true, wholeWord: true })).toEqual([
      'err',
      'no',
    ]);
  });

  it('is nothing for no text, no pattern, or a match of nothing', () => {
    expect(found('', 'abc')).toEqual([]);
    expect(found('a)(b', 'ab', { regexp: true, wholeWord: true })).toEqual([]);
    expect(found('x*', 'ab', { regexp: true })).toEqual([]);
  });
});

describe('Find in a terminal', () => {
  let view: TerminalView;
  let output: (data: string) => void;
  let end = 0;
  const written = vi.fn();
  async function mount(text: string): Promise<void> {
    end = 0;
    let listener: Parameters<TerminalBackend['onData']>[0] = () => undefined;
    const backend: TerminalBackend = {
      open: () => Promise.resolve({ id: 1, buffer: '', end: 0 }),
      write: written,
      resize: () => undefined,
      close: () => undefined,
      onData: (heard) => {
        listener = heard;
        return () => undefined;
      },
      onExit: () => () => undefined,
    };
    output = (data) => {
      listener(1, data, end);
      end += data.length;
    };
    view = new TerminalView(backend, { key: 'k', cwd: '/w' });
    view.element.style.cssText = 'position: fixed; left: 0; top: 0; width: 400px; height: 200px;';
    document.body.append(view.element);
    await vi.waitFor(() => {
      expect(view.running).toBe(true);
    });
    await Promise.resolve();
    output(text);
    await vi.waitFor(() => {
      expect(view.text()).toBe(text.replaceAll('\r', '').trimEnd());
    });
  }
  afterEach(() => {
    view.dispose();
    view.element.remove();
    written.mockClear();
  });
  const part = (selector: string) => view.element.querySelector(selector) as HTMLElement;
  const count = () => part('.cerebro-terminal__find-count').textContent;
  const marked = () =>
    [...view.element.querySelectorAll('.cerebro-terminal__found')].map((span) => span.textContent);
  const button = (label: string) => part(`[aria-label^="${label}"]`);

  it('starts from the last, goes back by Enter and on by Shift+Enter, round the ends', async () => {
    const lines = Array.from({ length: 60 }, (_, i) => (i % 20 === 0 ? `Error ${String(i)}` : '.'));
    await mount(lines.join('\r\n'));
    view.find();
    expect(count()).toBe('');
    await userEvent.keyboard('error');
    expect(count()).toBe('3/3');
    expect(view.selectedText()).toBe('Error');
    const at = () => {
      const row = part('.cerebro-terminal__selected').parentElement?.textContent;
      return `${count()} ${row?.trimEnd() ?? ''}`;
    };
    await expect.poll(at).toBe('3/3 Error 40');
    await userEvent.keyboard('{Enter}');
    await expect.poll(at).toBe('2/3 Error 20');
    await userEvent.keyboard('{Enter}{Enter}');
    await expect.poll(at).toBe('3/3 Error 40');
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
    await expect.poll(at).toBe('1/3 Error 0');
    await userEvent.click(button('Previous'));
    await userEvent.click(button('Next'));
    await expect.poll(at).toBe('1/3 Error 0');
    // More typed stays there; what isn't there says so.
    await userEvent.keyboard(' ');
    expect(count()).toBe('1/3');
    await userEvent.keyboard('x');
    expect(count()).toBe('0 results');
    await userEvent.keyboard('{Enter}');
    expect(count()).toBe('0 results');
    expect(written).not.toHaveBeenCalled();
  });

  it('marks the others, those written since too, and closes by Escape, back in the terminal', async () => {
    await mount('one two one');
    view.find();
    await userEvent.keyboard('one');
    await expect.poll(marked).toEqual(['one']);
    output('\r\nOne');
    output(' one');
    await expect.poll(count).toBe('2/4');
    await expect.poll(marked).toEqual(['one', 'One', 'one']);
    // The options, by their buttons and their keys.
    await userEvent.click(button('Match Case'));
    expect(count()).toBe('2/3');
    expect(button('Match Case').getAttribute('aria-pressed')).toBe('true');
    await userEvent.keyboard('{Alt>}c{/Alt}');
    expect(count()).toBe('2/4');
    // Gone from what was found, to none of it: on is to the first.
    await userEvent.clear(part('.cerebro-terminal__find-field'));
    expect(count()).toBe('');
    await userEvent.keyboard('{Escape}');
    expect(part('.cerebro-terminal__find')).toBeNull();
    expect(document.activeElement).toBe(part('.cerebro-terminal__input'));
    await expect.poll(marked).toEqual([]);
    view.find();
    await userEvent.click(button('Close'));
    expect(part('.cerebro-terminal__find')).toBeNull();
  });

  it('starts with what’s selected in a line, found over the lines it’s wrapped on', async () => {
    await mount('');
    // Wide characters take two cells; the word is over the line's end.
    const long = `${'漢'.repeat(4)}${'-'.repeat(view.columns - 10)}needle\r\nneedle`;
    output(long);
    await expect.poll(() => view.text()).toContain('needle');
    const rows = view.element.querySelector('.cerebro-terminal__lines') as HTMLElement;
    const press = (line: number, col: number, detail: number) => {
      const { left, top } = rows.getBoundingClientRect();
      const width = part('.cerebro-terminal__measure').getBoundingClientRect().width / 100;
      const init = { bubbles: true, button: 0, detail, clientX: left + (col + 0.5) * width };
      part('.cerebro-terminal__viewport').dispatchEvent(
        new PointerEvent('pointerdown', { ...init, clientY: top + (line + 0.5) * 16 }),
      );
    };
    press(2, 2, 2);
    expect(view.selectedText()).toBe('needle');
    view.find();
    expect(count()).toBe('2/2');
    await expect.poll(marked).toEqual(['ne', 'edle']);
    await userEvent.keyboard('{Enter}');
    expect(view.selectedText()).toBe('needle');
    await expect.poll(marked).toEqual(['needle']);
    // Asked for again, it's the same bar.
    view.find();
    expect(view.element.querySelectorAll('.cerebro-terminal__find')).toHaveLength(1);
  });

  it('goes on to the first from none, and leaves what’s selected over lines', async () => {
    await mount('gone');
    view.clear();
    // Over cells nothing was written in.
    output('\r\n\x1b[5Cab\r\nab');
    await expect.poll(() => view.text()).toContain('ab\nab');
    const lines = part('.cerebro-terminal__lines').getBoundingClientRect();
    const at = (line: number) => ({
      clientX: lines.left + 200,
      clientY: lines.top + line * 16 + 8,
    });
    const viewport = part('.cerebro-terminal__viewport');
    viewport.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, ...at(0) }));
    window.dispatchEvent(new PointerEvent('pointermove', at(2)));
    window.dispatchEvent(new PointerEvent('pointerup', at(2)));
    expect(view.selectedText()).toContain('\n');
    view.find();
    expect(count()).toBe('');
    await userEvent.keyboard('ab');
    expect(count()).toBe('2/2');
    await userEvent.keyboard('{Enter}');
    expect(view.selectedText()).toBe('ab');
    view.clear();
    expect(count()).toBe('1 results');
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
    expect(count()).toBe('1/1');
    view.clear();
    await userEvent.keyboard('{Enter}');
    expect(count()).toBe('1/1');
    expect(view.text()).toBe('ab');
    expect(view.fullScreen).toBe(false);
    expect(view.isAgent).toBe(false);
    expect(terminalIn(part('.cerebro-terminal__find'))).toBe(view);
    expect(terminalIn(document.body)).toBeUndefined();
    expect(terminalIn(undefined)).toBeUndefined();
  });
});
