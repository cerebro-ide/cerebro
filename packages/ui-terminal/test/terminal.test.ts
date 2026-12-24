import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TerminalView, type TerminalBackend, type TerminalOptions } from '../src/index.js';

/**
 * A pretend host: records what the view asks, and sends output and exits when the test says. Each
 * terminal's output is numbered as the host numbers it, from where its buffer ends.
 */
function fakeBackend(opened: { buffer?: string; end?: number; exitCode?: number } = {}) {
  const data = new Set<(id: number, data: string, at: number) => void>();
  const exits = new Set<(id: number, exitCode: number) => void>();
  const ends = new Map<number, number>();
  let next = 1;
  const backend = {
    open: vi.fn((): Promise<{ id: number; buffer: string; end: number; exitCode?: number }> => {
      const buffer = opened.buffer ?? '';
      const end = opened.end ?? buffer.length;
      ends.set(next, end);
      return Promise.resolve({ id: next++, buffer, end, ...opened });
    }),
    write: vi.fn(),
    resize: vi.fn(),
    close: vi.fn(),
    onData: (listener: (id: number, data: string, at: number) => void) => {
      data.add(listener);
      return () => data.delete(listener);
    },
    onExit: (listener: (id: number, exitCode: number) => void) => {
      exits.add(listener);
      return () => exits.delete(listener);
    },
  } satisfies TerminalBackend;
  return {
    backend,
    /** Output from where the terminal's last ended, or `at`. */
    output: (id: number, text: string, at = ends.get(id) ?? 0) => {
      ends.set(id, at + text.length);
      for (const listener of data) listener(id, text, at);
    },
    exit: (id: number, code: number) => {
      for (const listener of exits) listener(id, code);
    },
    listeners: () => data.size + exits.size,
    /** Everything written to the process, joined. */
    written: () => backend.write.mock.calls.map((call) => call[1] as string).join(''),
  };
}

let views: TerminalView[] = [];

afterEach(() => {
  for (const view of views) {
    view.dispose();
    view.element.remove();
  }
  views = [];
});

function mount(backend: TerminalBackend, options: Partial<TerminalOptions> = {}) {
  const view = new TerminalView(backend, { key: 'k', cwd: '/w', ...options });
  view.element.style.cssText = 'position: fixed; left: 0; top: 0; width: 600px; height: 300px;';
  document.body.append(view.element);
  views.push(view);
  return view;
}

/** Mounts a view and waits for its process to start. */
async function started(options: Partial<TerminalOptions> = {}, opened = {}) {
  const host = fakeBackend(opened);
  const view = mount(host.backend, options);
  await vi.waitFor(() => {
    expect(host.backend.open).toHaveBeenCalled();
  });
  await Promise.resolve();
  return { host, view };
}

/** Leaves the view out of the clean-up: the test closed it. */
function forget(view: TerminalView) {
  views = views.filter((v) => v !== view);
  view.element.remove();
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const part = (view: TerminalView, selector: string) =>
  view.element.querySelector(selector) as HTMLElement;
const input = (view: TerminalView) => part(view, '.cerebro-terminal__input') as HTMLTextAreaElement;
const viewport = (view: TerminalView) => part(view, '.cerebro-terminal__viewport');

/** The text drawn on the page, a line per row in view. */
const drawnRows = (view: TerminalView) =>
  [...view.element.querySelectorAll<HTMLElement>('.cerebro-terminal__row')]
    .sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top))
    .map((row) => row.textContent.trimEnd());

/** Waits until the page shows `text`. */
const shows = (view: TerminalView, text: string, timeout = 1000) =>
  vi.waitFor(
    () => {
      expect(drawnRows(view).join('\n')).toContain(text);
    },
    { timeout },
  );

/** The middle of a cell of the buffer, in the window. */
function cellAt(view: TerminalView, line: number, col: number) {
  const rect = part(view, '.cerebro-terminal__lines').getBoundingClientRect();
  const width = part(view, '.cerebro-terminal__measure').getBoundingClientRect().width / 100;
  return { clientX: rect.left + (col + 0.5) * width, clientY: rect.top + (line + 0.5) * 16 };
}

type At = { clientX: number; clientY: number };

function pointer(target: EventTarget, type: string, at: At, extra: PointerEventInit = {}) {
  target.dispatchEvent(
    new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, ...at, ...extra }),
  );
}

/** Presses the main button at one cell and lets go at another. */
function drag(view: TerminalView, from: At, to: At, extra: PointerEventInit = {}) {
  pointer(viewport(view), 'pointerdown', from, extra);
  pointer(window, 'pointermove', to, { buttons: 1, ...extra });
  pointer(window, 'pointerup', to, extra);
}

describe('starting and drawing', () => {
  it('starts the process once it has a size, as big as the element, and draws its output', async () => {
    const { host, view } = await started({ command: 'claude', args: ['--continue'], fontSize: 12 });
    const options = host.backend.open.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(options[0]).toMatchObject({
      key: 'k',
      cwd: '/w',
      command: 'claude',
      args: ['--continue'],
    });
    expect(options[0]['cols']).toBeGreaterThan(40);
    expect(options[0]['rows']).toBeGreaterThan(10);
    host.output(1, 'hello \x1b[31mred\x1b[0m');
    host.output(2, 'another terminal’s');
    await shows(view, 'hello red');
    expect(view.text()).toBe('hello red');
  });

  it('runs the shell when no command is given, and waits for a size and the font', async () => {
    const load = vi.spyOn(document.fonts, 'load').mockRejectedValueOnce(new Error('no font'));
    const host = fakeBackend();
    const view = mount(host.backend);
    view.element.style.display = 'none';
    // Clicked before it's measured: only focused.
    pointer(viewport(view), 'pointerdown', { clientX: 0, clientY: 0 });
    viewport(view).dispatchEvent(new Event('scroll'));
    await settle();
    expect(host.backend.open).not.toHaveBeenCalled();
    view.element.style.display = '';
    await vi.waitFor(() => {
      expect(host.backend.open).toHaveBeenCalled();
    });
    expect(load).toHaveBeenCalled();
    load.mockRestore();
    expect(host.backend.open.mock.calls[0]).not.toHaveProperty('0.command');
    expect(host.backend.open.mock.calls[0]).not.toHaveProperty('0.args');
    expect(host.backend.open.mock.calls[0]).not.toHaveProperty('0.agent');
  });

  it('shows the running process’s recent output, and follows the element’s size', async () => {
    const { host, view } = await started({}, { buffer: 'earlier output' });
    await shows(view, 'earlier output');
    view.element.style.width = '300px';
    await vi.waitFor(() => {
      expect(host.backend.resize).toHaveBeenCalledWith(1, expect.any(Number), expect.any(Number));
    });
    // Taller only: rows change, columns don't.
    const [, cols] = host.backend.resize.mock.lastCall as [number, number, number];
    view.element.style.height = '400px';
    await vi.waitFor(() => {
      expect(host.backend.resize.mock.lastCall).toEqual([1, cols, expect.any(Number)]);
      expect(host.backend.resize).toHaveBeenCalledTimes(2);
    });
    // A pixel more fits no more cells.
    view.element.style.height = '401px';
    await settle();
    expect(host.backend.resize).toHaveBeenCalledTimes(2);
  });

  it('shows once the output its buffer has, and the output sent after it', async () => {
    // Opened while BBBB was on its way: the buffer has it, then the notification too.
    const { host, view } = await started({}, { buffer: 'AAAABBBB' });
    host.output(1, 'BBBB', 4);
    host.output(1, 'CC');
    await shows(view, 'AAAABBBBCC');
    // Part of a notification the buffer has.
    host.output(1, 'CCDD', 8);
    await shows(view, 'AAAABBBBCCDD');
  });

  it('shows output sent before its opening is answered, once and in order', async () => {
    const host = fakeBackend();
    let resolve: (value: { id: number; buffer: string; end: number }) => void = () => undefined;
    host.backend.open.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const view = mount(host.backend);
    await vi.waitFor(() => {
      expect(host.backend.open).toHaveBeenCalled();
    });
    // The answer's buffer ends at 4; what came after it arrives first, with another terminal's.
    host.output(3, 'EFGH', 4);
    host.output(9, 'other');
    host.exit(3, 1);
    resolve({ id: 3, buffer: 'ABCD', end: 4 });
    await shows(view, 'ABCDEFGH');
    expect(view.text()).toContain('Process ended with code 1');
    expect(view.text()).not.toContain('other');
  });

  it('keeps the newest output in view until scrolled up, drawing only the lines in view', async () => {
    const { host, view } = await started();
    host.output(1, Array.from({ length: 60 }, (_, i) => `line ${String(i)}`).join('\r\n'));
    await shows(view, 'line 59');
    expect(drawnRows(view)).not.toContain('line 0');
    viewport(view).scrollTop = 0;
    await shows(view, 'line 0');
    expect(drawnRows(view)).not.toContain('line 59');
    host.output(1, '\r\nline 60');
    await vi.waitFor(() => {
      expect(view.text()).toContain('line 60');
    });
    await settle();
    expect(drawnRows(view)).toContain('line 0');
  });

  it('draws nothing while the program updates the screen in one go, for at most a second', async () => {
    const { host, view } = await started();
    host.output(1, 'before');
    await shows(view, 'before');
    host.output(1, '\x1b[?2026h\r\nduring');
    await settle();
    expect(drawnRows(view).join()).not.toContain('during');
    host.output(1, '\x1b[?2026l');
    await shows(view, 'during');
    host.output(1, '\x1b[?2026h\r\nstuck');
    await shows(view, 'stuck', 3000);
  });

  it('draws the cursor: a blinking block while focused, an outline else; or hidden', async () => {
    const { host, view } = await started();
    host.output(1, 'ab\x1b[1D');
    const cursor = part(view, '.cerebro-terminal__cursor');
    await vi.waitFor(() => {
      expect(cursor.style.left).toBe('1ch');
    });
    expect(cursor.hidden).toBe(false);
    expect(cursor.getAnimations()).toEqual([]);
    view.focus();
    await vi.waitFor(() => {
      expect(cursor.classList).toContain('cerebro-terminal__cursor--focused');
    });
    // Blinking: shown half the time; moving starts the blink again, so it shows at once.
    const [blink] = cursor.getAnimations() as [CSSAnimation];
    expect(blink.animationName).toBe('cerebro-terminal-blink');
    blink.currentTime = 700;
    expect(getComputedStyle(cursor).opacity).toBe('0');
    host.output(1, '\x1b[1D');
    await vi.waitFor(() => {
      expect(cursor.style.left).toBe('0ch');
    });
    expect(blink.currentTime).toBeLessThan(500);
    expect(getComputedStyle(cursor).opacity).toBe('1');
    // Drawn again in place: the blink goes on.
    blink.currentTime = 700;
    host.output(1, '\x1b[?25l\x1b[?25h');
    await settle();
    expect(blink.currentTime).toBeGreaterThanOrEqual(700);
    host.output(1, '\x1b[?25l');
    await vi.waitFor(() => {
      expect(cursor.hidden).toBe(true);
    });
    host.output(1, '\x1b[?25h');
    await vi.waitFor(() => {
      expect(cursor.hidden).toBe(false);
    });
  });

  it('shows what’s under the focused cursor as a negative, coloured text included', async () => {
    const { host, view } = await started();
    // Red letters, the cursor on one of them.
    host.output(1, '\x1b[31mRRRR\x1b[0m\x1b[2D');
    const cursor = part(view, '.cerebro-terminal__cursor');
    view.focus();
    await vi.waitFor(() => {
      expect(cursor.classList).toContain('cerebro-terminal__cursor--focused');
    });
    for (const blink of cursor.getAnimations()) blink.pause();
    const base64 = await page.screenshot({ element: cursor, save: false });
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const pixels = Array.from({ length: data.length / 4 }, (_, i) => [
      data[i * 4] as number,
      data[i * 4 + 1] as number,
      data[i * 4 + 2] as number,
    ]);
    const near = (rgb: number[], hex: string) =>
      rgb.every((v, i) => Math.abs(v - (255 - parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16))) <= 2);
    // The theme's background (#1e2022) and red (#f0524f), each inverted.
    const background = pixels.filter((rgb) => near(rgb, '#1e2022')).length;
    const red = pixels.filter((rgb) => near(rgb, '#f0524f')).length;
    // Most of the cell is background; the letter's strokes are the rest (measured: 40% and more).
    expect(background / pixels.length).toBeGreaterThan(0.3);
    expect(red).toBeGreaterThan(0);
  });
});

describe('typing', () => {
  it('sends text and keys, including what was typed before the process started', async () => {
    const host = fakeBackend();
    let resolve: (value: { id: number; buffer: string; end: number }) => void = () => undefined;
    host.backend.open.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const view = mount(host.backend);
    await vi.waitFor(() => {
      expect(host.backend.open).toHaveBeenCalled();
    });
    view.focus();
    await userEvent.keyboard('ls');
    expect(host.backend.write).not.toHaveBeenCalled();
    resolve({ id: 7, buffer: '', end: 0 });
    await vi.waitFor(() => {
      expect(host.backend.write).toHaveBeenCalledWith(7, 'ls');
    });
    await userEvent.keyboard('{Enter}{ArrowUp}{Control>}c{/Control}');
    expect(host.written()).toBe('ls\r\x1b[A\x03');
  });

  it('sends the arrows as the program’s cursor mode asks', async () => {
    const { host, view } = await started();
    host.output(1, '\x1b[?1h');
    await settle();
    view.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(host.written()).toBe('\x1bOB');
  });

  it('lets the app’s shortcuts and unknown Ctrl keys through, and keeps the rest', async () => {
    const passKey = vi.fn((event: KeyboardEvent) => event.altKey && event.key === '1');
    const { host, view } = await started({ passKey });
    // The app's keymap: it takes what reaches it.
    const app = vi.fn((event: KeyboardEvent) => {
      event.preventDefault();
    });
    window.addEventListener('keydown', app);
    view.focus();
    await userEvent.keyboard('{Alt>}1{/Alt}{Control>}.{/Control}x{Control>}d{/Control}');
    window.removeEventListener('keydown', app);
    expect(app.mock.calls.map((call) => call[0].key)).toEqual(['1', 'Control', '.', 'Control']);
    expect(host.written()).toBe('x\x04');
  });

  it('sends what an input method composes, once it’s done, and ignores keys meanwhile', async () => {
    const { host, view } = await started();
    const field = input(view);
    field.value = 'にほ';
    field.dispatchEvent(new InputEvent('input', { isComposing: true }));
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
    );
    field.dispatchEvent(new CompositionEvent('compositionend', { data: '' }));
    field.dispatchEvent(new CompositionEvent('compositionend', { data: '日本' }));
    field.dispatchEvent(new InputEvent('input'));
    expect(host.written()).toBe('日本');
  });

  it('pastes, bracketed when the program asks, with line ends as Enter', async () => {
    const { host, view } = await started();
    const paste = (text?: string) => {
      const event = new ClipboardEvent('paste', { cancelable: true });
      if (text !== undefined) {
        Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
      }
      input(view).dispatchEvent(event);
      return event;
    };
    expect(paste('a\nb').defaultPrevented).toBe(true);
    paste();
    paste('');
    expect(host.written()).toBe('a\rb');
    host.output(1, '\x1b[?2004h');
    await settle();
    paste('c\r\nd');
    expect(host.written()).toBe('a\rb\x1b[200~c\rd\x1b[201~');
  });

  it('submits text as a paste, then Enter', async () => {
    const { host, view } = await started();
    view.submit('a\nb');
    expect(host.written()).toBe('a\rb\r');
    host.output(1, '\x1b[?2004h');
    await settle();
    view.submit('c');
    expect(host.written()).toBe('a\rb\r\x1b[200~c\x1b[201~\r');
  });

  it('runs a command, what runs there stopped first; as the shell starts, if it hasn’t', async () => {
    const { host, view } = await started();
    view.run('npm run a');
    expect(host.written()).toBe('\x03');
    await expect.poll(() => host.written()).toBe('\x03npm run a\r');
    const fresh = fakeBackend();
    mount(fresh.backend).run('npm run b');
    await expect.poll(() => fresh.written()).toBe('npm run b\r');
  });

  it('tells a command’s runner that it may have been stopped, once', async () => {
    const { host, view } = await started();
    const stopped = vi.fn();
    const next = vi.fn();
    view.run('a', stopped);
    expect(stopped).not.toHaveBeenCalled();
    // Another in its place.
    view.run('b', next);
    expect(stopped).toHaveBeenCalledOnce();
    expect(next).not.toHaveBeenCalled();
    await expect.poll(() => host.written()).toContain('b\r');
    view.interrupt();
    expect(host.written().endsWith('\x03')).toBe(true);
    view.interrupt();
    expect(next).toHaveBeenCalledOnce();
    // Typed, the shell's end, and its tab closed.
    const typed = vi.fn();
    view.run('c', typed);
    view.focus();
    await userEvent.keyboard('{Control>}c{/Control}');
    expect(typed).toHaveBeenCalledOnce();
    const ended = vi.fn();
    view.run('d', ended);
    host.exit(1, 0);
    expect(ended).toHaveBeenCalledOnce();
    const closed = vi.fn();
    const other = mount(fakeBackend().backend);
    other.run('e', closed);
    other.close();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('tells of what the program writes, and the cursor’s line without what’s dim', async () => {
    const lines: string[] = [];
    const { host, view } = await started({
      onOutput: () => {
        lines.push(view.cursorLine());
      },
    });
    expect(view.cursorLine()).toBe('');
    host.output(1, 'above\r\n❯ \x1b[2mTry it\x1b[0m\r\x1b[2C');
    await settle();
    host.output(1, 'typed ');
    await settle();
    expect(lines).toEqual(['❯', '❯ typed']);
    // Below what's scrolled away.
    host.output(1, `${'\r\n'.repeat(100)}last`);
    await settle();
    expect(view.cursorLine()).toBe('last');
  });

  it('leaves Ctrl+V to the text field’s paste', async () => {
    const { view } = await started();
    const app = vi.fn();
    window.addEventListener('keydown', app);
    view.focus();
    await userEvent.keyboard('{Control>}v{/Control}');
    window.removeEventListener('keydown', app);
    expect(app.mock.calls.map((call) => (call[0] as KeyboardEvent).key)).toEqual(['Control']);
  });

  it('sends the terminal’s answers to the program’s questions', async () => {
    const { host } = await started();
    host.output(1, 'ab\x1b[6n');
    await vi.waitFor(() => {
      expect(host.written()).toBe('\x1b[1;3R');
    });
  });

  it('reports focus to a program that asks', async () => {
    const { host, view } = await started();
    host.output(1, '\x1b[?1004h');
    await settle();
    view.focus();
    input(view).blur();
    expect(host.written()).toBe('\x1b[I\x1b[O');
  });
});

describe('selecting and copying', () => {
  async function withText() {
    const copy = vi.fn();
    const { host, view } = await started({ copy });
    host.output(1, 'hello world\r\nsecond line');
    await shows(view, 'second line');
    return { host, view, copy };
  }

  it('selects by dragging, either way, and copies with Ctrl+Shift+C, or Ctrl+C', async () => {
    const { host, view, copy } = await withText();
    drag(view, cellAt(view, 1, 2), cellAt(view, 0, 6));
    expect(view.selectedText()).toBe('world\nsec');
    await vi.waitFor(() => {
      expect(view.element.querySelector('.cerebro-terminal__selected')).not.toBeNull();
    });
    view.focus();
    await userEvent.keyboard('{Control>}{Shift>}C{/Shift}{/Control}');
    expect(copy).toHaveBeenLastCalledWith('world\nsec');
    expect(view.selectedText()).toBe('');
    // Ctrl+C copies while there's a selection, else it's for the program.
    drag(view, cellAt(view, 0, 0), cellAt(view, 0, 4));
    await userEvent.keyboard('{Control>}c{/Control}');
    expect(copy).toHaveBeenLastCalledWith('hello');
    await userEvent.keyboard('{Control>}c{/Control}');
    expect(host.written()).toBe('\x03');
    // Ctrl+Shift+C with nothing selected copies nothing.
    await userEvent.keyboard('{Control>}{Shift>}C{/Shift}{/Control}');
    expect(copy).toHaveBeenCalledTimes(2);
    expect(host.written()).toBe('\x03');
  });

  it('copies with Cmd+C on macOS', async () => {
    const copy = vi.fn();
    const { host, view } = await started({ copy, mac: true });
    host.output(1, 'abc');
    await shows(view, 'abc');
    drag(view, cellAt(view, 0, 0), cellAt(view, 0, 1));
    view.focus();
    await userEvent.keyboard('{Meta>}c{/Meta}');
    expect(copy).toHaveBeenCalledWith('ab');
  });

  it('copies the selection when copying is asked of its text field (Edit → Copy)', async () => {
    const { view } = await withText();
    drag(view, cellAt(view, 0, 0), cellAt(view, 0, 4));
    view.focus();
    const data = new DataTransfer();
    const input = view.element.querySelector('.cerebro-terminal__input') as HTMLElement;
    const event = new ClipboardEvent('copy', { clipboardData: data, cancelable: true });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(data.getData('text/plain')).toBe('hello');
    // Still selected: the menu's Copy isn't the key, which goes on to the program the next time.
    expect(view.selectedText()).toBe('hello');
  });

  it('copies to the system clipboard by default, and survives a refusal', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('no'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { host, view } = await started();
    host.output(1, 'abc');
    await shows(view, 'abc');
    drag(view, cellAt(view, 0, 0), cellAt(view, 0, 2));
    view.focus();
    await userEvent.keyboard('{Control>}{Shift>}C{/Shift}{/Control}');
    expect(write).toHaveBeenCalledWith('abc');
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalled();
    });
    write.mockRestore();
    warn.mockRestore();
  });

  it('clears on a click without a drag, and when typing', async () => {
    const { view } = await withText();
    drag(view, cellAt(view, 0, 1), cellAt(view, 0, 1));
    expect(view.selectedText()).toBe('');
    drag(view, cellAt(view, 0, 1), cellAt(view, 0, 3));
    expect(view.selectedText()).toBe('ell');
    // Typing while dragging ends the selection.
    pointer(viewport(view), 'pointerdown', cellAt(view, 0, 1));
    input(view).value = 'a';
    input(view).dispatchEvent(new InputEvent('input'));
    pointer(window, 'pointermove', cellAt(view, 0, 3), { buttons: 1 });
    pointer(window, 'pointerup', cellAt(view, 0, 3));
    expect(view.selectedText()).toBe('');
    drag(view, cellAt(view, 0, 1), cellAt(view, 0, 3));
    view.focus();
    await userEvent.keyboard('x');
    expect(view.selectedText()).toBe('');
  });

  it('selects a word on a double click, and nothing on a space', async () => {
    const { view } = await withText();
    pointer(viewport(view), 'pointerdown', cellAt(view, 0, 8), { detail: 2 });
    expect(view.selectedText()).toBe('world');
    pointer(viewport(view), 'pointerdown', cellAt(view, 0, 0), { detail: 2 });
    expect(view.selectedText()).toBe('hello');
    pointer(viewport(view), 'pointerdown', cellAt(view, 1, 30), { detail: 2 });
    expect(view.selectedText()).toBe('hello');
  });

  it('joins wrapped lines without a line break', async () => {
    const { host, view } = await started();
    const cols = (host.backend.open.mock.calls[0] as unknown as [{ cols: number }])[0].cols;
    host.output(1, `${'x'.repeat(cols)}yz`);
    await shows(view, 'yz');
    drag(view, cellAt(view, 0, cols - 2), cellAt(view, 1, 1));
    expect(view.selectedText()).toBe('xxyz');
  });

  it('only selects with the main button', async () => {
    const { view } = await withText();
    drag(view, cellAt(view, 0, 1), cellAt(view, 0, 3), { button: 2 });
    expect(view.selectedText()).toBe('');
  });
});

describe('links', () => {
  const underlined = (view: TerminalView) =>
    [...view.element.querySelectorAll('span')]
      .filter((span) => span.style.textDecorationLine === 'underline')
      .map((span) => span.textContent)
      .join('');
  const hover = (view: TerminalView, line: number, col: number) => {
    pointer(viewport(view), 'pointermove', cellAt(view, line, col), { buttons: 0 });
  };
  const shown = (view: TerminalView, text: string) =>
    vi.waitFor(() => {
      expect(underlined(view)).toBe(text);
    });
  /** A terminal whose links are its `.ts` files and web pages, and what was opened. */
  async function linked(text: string, options: Partial<TerminalOptions> = {}) {
    const opened: string[] = [];
    const link = vi.fn((address: string) =>
      Promise.resolve(
        address.endsWith('.md')
          ? undefined
          : () => {
              opened.push(address);
            },
      ),
    );
    const { host, view } = await started({ link, ...options });
    host.output(1, text);
    await shows(view, text.slice(-4));
    return { host, view, link, opened };
  }

  it('show under the pointer, and open on a Ctrl+click', async () => {
    const { view, link, opened } = await linked('see 漢 src/a.ts and b.md, src/c.ts');
    hover(view, 0, 9);
    await shown(view, 'src/a.ts');
    expect(view.element.classList).toContain('cerebro-terminal--link');
    // Asked once, however the pointer moves over it.
    hover(view, 0, 10);
    expect(link.mock.calls).toEqual([['src/a.ts']]);
    pointer(viewport(view), 'pointerdown', cellAt(view, 0, 9));
    pointer(window, 'pointerup', cellAt(view, 0, 9));
    expect(opened).toEqual([]);
    pointer(viewport(view), 'pointerdown', cellAt(view, 0, 9), { ctrlKey: true });
    expect(opened).toEqual(['src/a.ts']);
    // Not what's elsewhere, pressed before the pointer was seen there.
    drag(view, cellAt(view, 0, 1), cellAt(view, 0, 1), { ctrlKey: true });
    expect(opened).toEqual(['src/a.ts']);
    // One the app can't open, one left before the app said, and none.
    hover(view, 0, 21);
    await shown(view, '');
    hover(view, 0, 28);
    hover(view, 0, 1);
    await settle();
    expect(underlined(view)).toBe('');
    hover(view, 0, 28);
    await shown(view, 'src/c.ts');
    pointer(viewport(view), 'pointerleave', cellAt(view, 0, 0));
    await shown(view, '');
    expect(view.element.classList).not.toContain('cerebro-terminal--link');
  });

  it('go on over wrapped lines, and open with Cmd on macOS, in a program that takes the mouse', async () => {
    const address = `https://x.y/${'a'.repeat(100)}/end`;
    const { host, view, opened } = await linked(`\x1b[?1002h\x1b[?1006h${address}`, { mac: true });
    hover(view, 1, 2);
    await shown(view, address);
    const before = host.written();
    pointer(viewport(view), 'pointerdown', cellAt(view, 1, 2), { metaKey: true });
    expect(opened).toEqual([address]);
    expect(host.written()).toBe(before);
  });

  it('go when the program writes over them, or clears its screen', async () => {
    const { host, view } = await linked('one\r\nsrc/a.ts');
    hover(view, 1, 2);
    await shown(view, 'src/a.ts');
    host.output(1, '\rsrc/b.ts');
    await shown(view, '');
    expect(view.element.classList).not.toContain('cerebro-terminal--link');
  });

  /** Until the pointer is over a link a program marked, by its address: none, ''. */
  const marked = (view: TerminalView, address: string) =>
    vi.waitFor(() => {
      expect(viewport(view).title).toBe(address);
    });
  const press = (view: TerminalView, line: number, col: number) => {
    pointer(viewport(view), 'pointerdown', cellAt(view, line, col), { ctrlKey: true });
  };
  /** Starts a link to an address, or ends one without. */
  const mark = (address = '') => `\x1b]8;${address === '' ? '' : 'id=1'};${address}\x1b\\`;

  it('that a program marks (OSC 8) open their address, whatever their text says', async () => {
    const { host, view, opened } = await linked(
      `see ${mark('https://x.y/a;b')}the src/a.ts page${mark()} ${mark('https://x.y/no')}${mark()}src/c.ts`,
    );
    // Underlined from the start, as the program said it's one.
    await shown(view, 'the src/a.ts page');
    hover(view, 0, 9);
    await marked(view, 'https://x.y/a;b');
    expect(view.element.classList).toContain('cerebro-terminal--link');
    press(view, 0, 9);
    expect(opened).toEqual(['https://x.y/a;b']);
    // Beside it, what the text reads as.
    hover(view, 0, 24);
    await marked(view, '');
    await shown(view, 'the src/a.ts pagesrc/c.ts');
    // Written over, the text's own again.
    host.output(1, '\rsee the src/b.ts');
    await settle();
    hover(view, 0, 9);
    await vi.waitFor(() => {
      expect(view.element.classList).toContain('cerebro-terminal--link');
    });
    expect(viewport(view).title).toBe('');
    press(view, 0, 9);
    expect(opened).toEqual(['https://x.y/a;b', 'src/b.ts']);
  });

  it('that a program marks go on over lines, and go with them; a thousand are kept', async () => {
    // One started before another ends the first; the last ends as its line does.
    const { host, view } = await linked(
      `${mark('https://x.y/1')}one\r\ntwo${mark('https://x.y/2')}three\r\n${mark()}last`,
    );
    hover(view, 0, 1);
    await marked(view, 'https://x.y/1');
    hover(view, 1, 4);
    await marked(view, 'https://x.y/2');
    hover(view, 2, 1);
    await marked(view, '');
    const many = Array.from({ length: 1000 }, (_, i) => `${mark(`https://x.y/n${String(i)}`)}n`);
    host.output(1, `\r\n${many.join('')}${mark()}`);
    await settle();
    const line = view.text().split('\n').length - 1;
    hover(view, line, 0);
    await vi.waitFor(() => {
      expect(viewport(view).title).toContain('https://x.y/n');
    });
    hover(view, 0, 1);
    await marked(view, '');
    // Their lines cleared, so are they; a new one is one.
    host.output(1, `${'\r\n'.repeat(30)}\x1b[3J\x1b[Hcleared`);
    await settle();
    hover(view, 0, 2);
    await settle();
    expect(viewport(view).title).toBe('');
    host.output(1, `\x1b[H${mark('https://x.y/3')}new${mark()}`);
    await settle();
    hover(view, 0, 1);
    await marked(view, 'https://x.y/3');
  });

  it('go with the lines they were on', async () => {
    const { host, view } = await linked(`${'x\r\n'.repeat(100)}src/a.ts`);
    const line = view.text().split('\n').length - 1;
    hover(view, line, 2);
    await shown(view, 'src/a.ts');
    // The scrollback cleared: that line isn't there any more.
    host.output(1, '\x1b[3J');
    await shown(view, '');
  });
});

describe('the mouse', () => {
  it('reports presses, drags and releases to a program that asks, in SGR', async () => {
    const { host, view } = await started();
    host.output(1, '\x1b[?1002h\x1b[?1006h');
    await settle();
    drag(view, cellAt(view, 2, 4), cellAt(view, 2, 5));
    const reports = '\x1b[<0;5;3M\x1b[<32;6;3M\x1b[<0;6;3m';
    expect(host.written()).toBe(reports);
    expect(view.selectedText()).toBe('');
    // With Shift, it selects instead.
    drag(view, cellAt(view, 0, 0), cellAt(view, 0, 1), { shiftKey: true });
    expect(host.written()).toBe(reports);
    const menu = new MouseEvent('contextmenu', { cancelable: true, bubbles: true });
    viewport(view).dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
  });

  it('reports moves without a button in any-motion mode, in the original encoding', async () => {
    const { host, view } = await started();
    host.output(1, '\x1b[?1003h');
    await settle();
    pointer(viewport(view), 'pointermove', cellAt(view, 0, 0), { buttons: 0 });
    pointer(viewport(view), 'pointermove', cellAt(view, 0, 0), { buttons: 1 });
    expect(host.written()).toBe(`\x1b[M${String.fromCharCode(32 + 35, 33, 33)}`);
  });

  it('reports nothing in the scrollback, nor what the mode doesn’t report', async () => {
    const { host, view } = await started();
    host.output(1, `${'\r\n'.repeat(40)}\x1b[?9h`);
    await vi.waitFor(() => {
      expect(viewport(view).scrollTop).toBeGreaterThan(0);
    });
    viewport(view).scrollTop = 0;
    await settle();
    drag(view, cellAt(view, 0, 0), cellAt(view, 0, 0));
    expect(host.written()).toBe('');
  });

  it('leaves the context menu alone without tracking', async () => {
    const { view } = await started();
    const menu = new MouseEvent('contextmenu', { cancelable: true, bubbles: true });
    viewport(view).dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(false);
  });
});

describe('the wheel', () => {
  const wheel = (view: TerminalView, deltaY: number) => {
    const event = new WheelEvent('wheel', {
      deltaY,
      cancelable: true,
      bubbles: true,
      ...cellAt(view, 0, 0),
    });
    viewport(view).dispatchEvent(event);
    return event;
  };

  it('reports to a program tracking the mouse', async () => {
    const { host, view } = await started();
    host.output(1, '\x1b[?1000h\x1b[?1006h');
    await settle();
    expect(wheel(view, -10).defaultPrevented).toBe(true);
    wheel(view, 10);
    wheel(view, 0);
    expect(host.written()).toBe('\x1b[<64;1;1M\x1b[<65;1;1M');
  });

  it('sends arrows to a full-screen program that doesn’t track it, and scrolls otherwise', async () => {
    const { host, view } = await started();
    expect(wheel(view, 10).defaultPrevented).toBe(false);
    host.output(1, '\x1b[?1049h');
    await settle();
    expect(wheel(view, -10).defaultPrevented).toBe(true);
    host.output(1, '\x1b[?1h');
    await settle();
    wheel(view, 10);
    expect(host.written()).toBe('\x1b[A\x1b[A\x1b[A\x1bOB\x1bOB\x1bOB');
  });
});

describe('starting', () => {
  it('can come before it’s shown, and then takes the size it’s shown at', async () => {
    const host = fakeBackend();
    const view = new TerminalView(host.backend, { key: 'k', cwd: '/w' });
    views.push(view);
    expect(view.running).toBe(false);
    view.restart();
    view.restart();
    expect(host.backend.open).toHaveBeenCalledTimes(1);
    expect(host.backend.open).toHaveBeenCalledWith(expect.objectContaining({ cols: 80, rows: 24 }));
    await settle();
    expect(host.backend.resize).not.toHaveBeenCalled();
  });

  it('tells the process a size it was given while it started', async () => {
    const host = fakeBackend();
    let resolve: (opened: { id: number; buffer: string; end: number }) => void = () => undefined;
    host.backend.open.mockReturnValueOnce(
      new Promise((opened) => {
        resolve = opened;
      }),
    );
    const view = new TerminalView(host.backend, { key: 'k', cwd: '/w' });
    views.push(view);
    view.restart();
    view.element.style.cssText = 'position: fixed; left: 0; top: 0; width: 600px; height: 300px;';
    document.body.append(view.element);
    await expect
      .poll(() => view.element.style.getPropertyValue('--cerebro-terminal-row'))
      .not.toBe('');
    await settle();
    expect(host.backend.resize).not.toHaveBeenCalled();
    resolve({ id: 1, buffer: '', end: 0 });
    await vi.waitFor(() => {
      expect(host.backend.resize).toHaveBeenCalledTimes(1);
    });
    expect(host.backend.resize.mock.calls[0]).not.toEqual([1, 80, 24]);
  });
});

describe('ending', () => {
  it('is started again by its owner once ended, not while it runs', async () => {
    const { host, view } = await started();
    expect(view.running).toBe(true);
    view.restart();
    expect(host.backend.write).not.toHaveBeenCalled();
    host.exit(1, 0);
    expect(view.running).toBe(false);
    view.restart();
    expect(view.running).toBe(true);
    expect(host.backend.open).toHaveBeenCalledTimes(2);
  });

  it('says when the process ends, and starts it again on Enter', async () => {
    const { host, view } = await started();
    host.output(1, '\x1b[?1006h');
    host.exit(2, 1);
    host.exit(1, 3);
    await shows(view, 'Process ended with code 3');
    expect(part(view, '.cerebro-terminal__cursor').hidden).toBe(true);
    view.focus();
    await userEvent.keyboard('x');
    expect(host.backend.write).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(host.backend.close).toHaveBeenCalledWith(1);
    await vi.waitFor(() => {
      expect(host.backend.open).toHaveBeenCalledTimes(2);
    });
    await Promise.resolve();
    await userEvent.keyboard('y');
    expect(host.backend.write).toHaveBeenCalledWith(2, 'y');
    // Resizing an ended process's view tells the host nothing.
    host.exit(2, 0);
    host.backend.resize.mockClear();
    view.element.style.width = '400px';
    await settle();
    expect(host.backend.resize).not.toHaveBeenCalled();
  });

  it('says why the host couldn’t start it, and tries again on Enter', async () => {
    const host = fakeBackend();
    host.backend.open
      .mockRejectedValueOnce(new Error('posix_spawnp failed'))
      .mockRejectedValueOnce('no reason');
    const view = mount(host.backend);
    await shows(view, 'Couldn’t start: posix_spawnp failed');
    view.focus();
    await userEvent.keyboard('x{Enter}');
    await shows(view, 'Couldn’t start: no reason');
    // A resize doesn't try again; Enter does.
    view.element.style.width = '400px';
    await settle();
    expect(host.backend.open).toHaveBeenCalledTimes(2);
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => {
      expect(host.backend.open).toHaveBeenCalledTimes(3);
    });
    await Promise.resolve();
    await userEvent.keyboard('y');
    expect(host.written()).toBe('y');
    expect(host.backend.close).not.toHaveBeenCalled();
  });

  it('runs an agent, its arguments read at each start, and says when it ends', async () => {
    const onExit = vi.fn();
    let run = 0;
    const { host, view } = await started({
      command: 'claude',
      args: () => [`--run=${String(++run)}`],
      agent: true,
      onExit,
    });
    expect(host.backend.open.mock.calls[0]).toMatchObject([
      { command: 'claude', args: ['--run=1'], agent: true },
    ]);
    host.exit(1, 2);
    await shows(view, 'Process ended with code 2');
    expect(onExit).toHaveBeenCalledWith(2);
    view.focus();
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => {
      expect(host.backend.open.mock.calls[1]).toMatchObject([{ args: ['--run=2'] }]);
    });
  });

  it('says so for a process that had already ended', async () => {
    const { view } = await started({}, { buffer: 'done', exitCode: 0 });
    await shows(view, 'Process ended with code 0');
  });

  it('closes the process, unless it ended or never started', async () => {
    const { host, view } = await started();
    view.close();
    forget(view);
    expect(host.backend.close).toHaveBeenCalledWith(1);
    expect(host.listeners()).toBe(0);

    const ended = await started();
    ended.host.exit(1, 0);
    ended.view.close();
    forget(ended.view);
    expect(ended.host.backend.close).not.toHaveBeenCalled();

    const early = fakeBackend();
    const unstarted = mount(early.backend);
    unstarted.close();
    forget(unstarted);
    await settle();
    expect(early.backend.open).not.toHaveBeenCalled();
    expect(early.backend.close).not.toHaveBeenCalled();
  });

  it('stops drawing once disposed, with a frame pending', async () => {
    const { host, view } = await started();
    host.output(1, 'before');
    await shows(view, 'before');
    host.output(1, '\r\nlate');
    view.focus();
    view.dispose();
    forget(view);
    await settle();
    expect(drawnRows(view).join()).not.toContain('late');
  });
});
