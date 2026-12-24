// A terminal view: a process the host runs on a pseudo-terminal, emulated by xterm.js's headless
// terminal (the parser and the screen's state) and drawn by Cerebro: one element per line in view,
// in the theme's monospace font, so it follows the theme's colours and the page's
// Content-Security-Policy. The view starts the process once it's on the page and has a size, sends
// it the keys typed, and fits it to its element as that resizes. The process is the host's, under
// a key: a view made again for the same key (after a reload, say) shows the running process with
// its recent output.

import { Terminal, type IBufferCell, type IBufferLine, type IMarker } from '@xterm/headless';
import { FindBar, matcher, type FindQuery } from './find.js';
import { encodeKey } from './keys.js';
import { linkAt } from './links.js';
import { encodeMouse, type MouseReport } from './mouse.js';
import { drawRuns, keyOf, runsOf, type Span } from './rows.js';

/** What the view needs from the host. */
export interface TerminalBackend {
  open(options: {
    key: string;
    cwd: string;
    command?: string;
    args?: string[];
    /** An agent: the host runs it with its hooks, to hear its status. */
    agent?: boolean;
    cols: number;
    rows: number;
  }): Promise<{ id: number; buffer: string; end: number; exitCode?: number }>;
  write(id: number, data: string): void;
  resize(id: number, cols: number, rows: number): void;
  close(id: number): void;
  /**
   * Listens to every terminal's output; returns a function that stops listening. Output is
   * numbered from the process's start: `at` is where `data` starts, and `open`'s `end` where its
   * buffer ends, so what both have is shown once.
   */
  onData(listener: (id: number, data: string, at: number) => void): () => void;
  onExit(listener: (id: number, exitCode: number) => void): () => void;
}

export interface TerminalOptions {
  /** The host keeps one process per key. */
  key: string;
  cwd: string;
  /** The program to run, else the user's shell. */
  command?: string;
  /** Read each time the process starts: they may change between runs. */
  args?: string[] | (() => string[]);
  /** An agent (Claude Code), which the host runs with its hooks. */
  agent?: boolean;
  /** The program wrote something, now on the screen. */
  onOutput?: () => void;
  /** The process ended. */
  onExit?: (exitCode: number) => void;
  /** Default: 13. */
  fontSize?: number;
  /** Lines kept above the screen. Default: 10,000. */
  scrollback?: number;
  /** On macOS: Cmd copies and pastes, and Option types characters rather than being Meta. */
  mac?: boolean;
  /** Keys the app keeps (its shortcuts): the terminal lets them through. */
  passKey?: (event: KeyboardEvent) => boolean;
  /** Default: the system clipboard. */
  copy?: (text: string) => void;
  /**
   * What opens a web address or a file's path the pointer is over, if it can be: it's then shown as
   * a link, and opened by a Ctrl+click (Cmd on macOS).
   */
  link?: (text: string) => Promise<(() => void) | undefined>;
}

/** Lines are this many times the font size apart, rounded to whole pixels. */
const LINE_HEIGHT = 1.2;

interface Position {
  line: number;
  col: number;
}

/** From a cell to another, both included. */
interface Range {
  start: Position;
  end: Position;
}

/** What may be a link under the pointer; one once the app says what opens it. */
interface Link extends Range {
  text: string;
  /** A program marked it: its text may say another address, so its own shows as a tooltip. */
  marked?: true;
  open?: () => void;
}

/** An end of a link a program marks: its line, which moves with the text, and its column. */
interface MarkedEnd {
  marker: IMarker;
  col: number;
}

/** A link a program marks itself (OSC 8): its address, over the text it shows for it. */
interface MarkedLink {
  address: string;
  start: MarkedEnd;
  /** After its last cell. */
  end: MarkedEnd;
  shown: string;
}

/** What Find found, by the text of the lines it's in: one, or several it's wrapped over. */
interface Match {
  /** The first of those lines, and the last. */
  first: number;
  last: number;
  /** From one of the text's characters to another, that one not included. */
  start: number;
  end: number;
  /** Its cells, once something asks. */
  range?: Range;
}

/** What Ctrl+C sends. */
const INTERRUPT = '\x03';

/** How long after the program writes what's found is looked for again, in ms (a guess). */
const FIND_AGAIN = 200;

/** The marked links kept: a program that draws its screen again marks them again. */
const MARKED_AT_MOST = 1000;

interface Row {
  element: HTMLElement;
  key: string;
}

const WORD = /[\w.\-/~:@+%#=]/;

/**
 * How long after Ctrl+C a command is typed, in ms: at bash's prompt, one sent with it was lost, and
 * one 100 ms after wasn't (measured).
 */
const AFTER_INTERRUPT = 100;

export class TerminalView {
  /** Put this on the page; the terminal fills it. */
  readonly element: HTMLElement;
  private readonly viewport: HTMLElement;
  private readonly lines: HTMLElement;
  private readonly cursor: HTMLElement;
  private readonly input: HTMLTextAreaElement;
  private readonly measure: HTMLElement;
  private readonly terminal: Terminal;
  private readonly cell: IBufferCell;
  private readonly observer: ResizeObserver;
  private readonly stops: (() => void)[] = [];
  private readonly rows = new Map<number, Row>();
  private readonly fontSize: number;
  private fontReady: Promise<unknown> | undefined;
  private cellWidth = 0;
  private rowHeight = 0;
  private frame: number | undefined;
  private lastDrawn = 0;
  /** Keeps the newest output in view, until the user scrolls up. */
  private follow = true;
  private focused = false;
  private cursorVisible = true;
  private sgrMouse = false;
  private selection: { anchor: Position; focus: Position } | undefined;
  private link: Link | undefined;
  /** The links the program marked, the latest last, and the one it's writing. */
  private marked: MarkedLink[] = [];
  private marking: { address: string; start: MarkedEnd } | undefined;
  /** The find bar while it's open, what it looks for, and what that found, the oldest first. */
  private finding: { bar: FindBar; query: FindQuery; matches: Match[] } | undefined;
  private findAgain: ReturnType<typeof setTimeout> | undefined;
  private id: number | undefined;
  private starting = false;
  private exited = false;
  /** Told once the command run last may have been stopped. */
  private stopped: (() => void) | undefined;
  /** Keys typed before the process started. */
  private queued = '';
  /** How far into the process's output the view has written. */
  private written = 0;
  /**
   * What arrived while the process was being opened, kept until its id is known: an answer and a
   * notification sent after it may arrive the other way round.
   */
  private held: ({ id: number; data: string; at: number } | { id: number; exitCode: number })[] =
    [];
  private disposed = false;

  constructor(
    private readonly backend: TerminalBackend,
    private readonly options: TerminalOptions,
  ) {
    this.fontSize = options.fontSize ?? 13;
    this.element = document.createElement('div');
    this.element.className = 'cerebro-terminal';
    this.element.style.fontSize = `${String(this.fontSize)}px`;
    this.viewport = document.createElement('div');
    this.viewport.className = 'cerebro-terminal__viewport';
    this.lines = document.createElement('div');
    this.lines.className = 'cerebro-terminal__lines';
    this.cursor = document.createElement('div');
    this.cursor.className = 'cerebro-terminal__cursor';
    this.cursor.hidden = true;
    this.input = document.createElement('textarea');
    this.input.className = 'cerebro-terminal__input';
    this.input.setAttribute('aria-label', 'Terminal input');
    this.input.autocapitalize = 'off';
    this.input.spellcheck = false;
    this.measure = document.createElement('span');
    this.measure.className = 'cerebro-terminal__measure';
    this.measure.textContent = '0'.repeat(100);
    this.lines.append(this.cursor);
    this.viewport.append(this.lines);
    this.element.append(this.viewport, this.input, this.measure);

    this.terminal = new Terminal({
      cols: 80,
      rows: 24,
      scrollback: options.scrollback ?? 10_000,
      allowProposedApi: true,
    });
    this.cell = this.terminal.buffer.active.getNullCell();
    // Modes the headless terminal doesn't expose: the cursor's visibility, and SGR mouse reports.
    for (const [final, on] of [
      ['h', true],
      ['l', false],
    ] as const) {
      this.terminal.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
        for (const param of params) {
          if (param === 25) this.cursorVisible = on;
          if (param === 1006) this.sgrMouse = on;
        }
        // Handled by the terminal too.
        return false;
      });
    }
    // A link a program marks: `8;<parameters>;<address>` before its text, without an address after.
    this.terminal.parser.registerOscHandler(8, (data) => {
      this.mark(data.slice(data.indexOf(';') + 1));
      // Handled by the terminal too.
      return false;
    });
    this.terminal.onWriteParsed(() => {
      this.schedule();
      if (this.finding)
        this.findAgain ??= setTimeout(() => {
          this.findAgain = undefined;
          this.search();
        }, FIND_AGAIN);
      options.onOutput?.();
    });
    this.terminal.onData((data) => {
      this.send(data);
    });
    this.stops.push(
      backend.onData((id, data, at) => {
        if (this.starting) this.held.push({ id, data, at });
        else if (id === this.id) this.output(data, at);
      }),
      backend.onExit((id, exitCode) => {
        if (this.starting) this.held.push({ id, exitCode });
        else if (id === this.id) this.ended(exitCode);
      }),
    );
    this.listen();
    terminals.set(this.element, this);
    this.observer = new ResizeObserver(() => {
      this.layout();
    });
    this.observer.observe(this.element);
  }

  focus(): void {
    this.input.focus();
  }

  /** The text of every line, scrollback included: for tests, and for reading what's shown. */
  text(): string {
    const buffer = this.terminal.buffer.active;
    const lines: string[] = [];
    for (let y = 0; y < buffer.length; y++) lines.push(this.line(y).translateToString(true));
    return lines.join('\n').trimEnd();
  }

  /** The text of the line the cursor is on, but for what's dim: a field's hint, say. */
  cursorLine(): string {
    const buffer = this.terminal.buffer.active;
    const line = this.line(buffer.baseY + buffer.cursorY);
    return runsOf(line, this.terminal.cols, this.cell)
      .map((run) => (run.dim ? ' '.repeat(run.width) : run.text))
      .join('')
      .trimEnd();
  }

  /** The selected text, if any. */
  selectedText(): string {
    const range = this.range();
    return range ? this.textIn(range) : '';
  }

  /** The text of a range, a wrapped line's as one. */
  private textIn(range: Range): string {
    let text = '';
    for (let y = range.start.line; y <= range.end.line; y++) {
      const span = this.spanOn(y, range) as Span;
      if (y > range.start.line && !this.line(y).isWrapped) text += '\n';
      text += this.line(y).translateToString(true, span.start, span.end);
    }
    return text;
  }

  /**
   * Gives the program text as pasted, then Enter: a prompt sent from elsewhere. Claude Code takes a
   * bracketed paste with line breaks as one prompt, and the Enter after it sends it, in one write
   * or two (measured on 2.1.354).
   */
  submit(text: string): void {
    this.type(`${this.pasted(text)}\r`);
  }

  /**
   * Runs a command in the shell: what runs there, or is half typed, is stopped first (Ctrl+C). In a
   * shell not started yet it's typed as it starts. `stopped` is told once something may have stopped
   * it, though it may have ended by itself before: Ctrl+C, another command run, or the shell's end.
   */
  run(command: string, stopped?: () => void): void {
    const enter = () => {
      this.type(`${command}\r`);
    };
    if (this.running) {
      this.interrupt();
      setTimeout(enter, AFTER_INTERRUPT);
    } else enter();
    this.stopped = stopped;
  }

  /** Stops what runs, as Ctrl+C. */
  interrupt(): void {
    this.type(INTERRUPT);
  }

  /** Tells that the command run last may have been stopped. */
  private tellStopped(): void {
    const { stopped } = this;
    this.stopped = undefined;
    stopped?.();
  }

  /** Whether its process runs, or is starting: else `restart` starts it. */
  get running(): boolean {
    return this.starting || (this.id !== undefined && !this.exited);
  }

  /** Starts a process that ended again, as Enter does, or one not started yet, before it's shown. */
  restart(): void {
    if (this.exited) this.send('\r');
    else if (!this.running) this.begin();
  }

  /** How many characters wide it is. */
  get columns(): number {
    return this.terminal.cols;
  }

  /** Whether a program has the whole screen, as vim or less does. */
  get fullScreen(): boolean {
    return this.terminal.buffer.active.type === 'alternate';
  }

  /** Whether it's an agent's, whose keys are its own. */
  get isAgent(): boolean {
    return this.options.agent === true;
  }

  /** Opens the find bar, or goes back to it, with the selected text if it's in a line. */
  find(): void {
    const selected = this.selectedText();
    const bar = this.finding?.bar ?? this.findBar();
    bar.open(selected.includes('\n') ? '' : selected);
  }

  private findBar(): FindBar {
    const bar = new FindBar({
      changed: (query) => {
        this.finding = { bar, query, matches: [] };
        this.search();
        this.goToMatch(0);
      },
      go: (step) => {
        this.goToMatch(step);
      },
      closed: () => {
        this.finding = undefined;
        bar.element.remove();
        this.schedule();
        this.focus();
      },
    });
    this.element.append(bar.element);
    return bar;
  }

  /** Forgets what's above the line the cursor is on, as WebStorm's Clear Buffer. */
  clear(): void {
    this.selection = undefined;
    this.terminal.clear();
    this.search();
    this.schedule();
  }

  /** Removes the view; the process keeps running in the host, for a view made again. */
  dispose(): void {
    this.disposed = true;
    clearTimeout(this.findAgain);
    this.observer.disconnect();
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    for (const stop of this.stops) stop();
    this.terminal.dispose();
  }

  /** Ends the process too. */
  close(): void {
    if (this.id !== undefined && !this.exited) this.backend.close(this.id);
    this.tellStopped();
    this.dispose();
  }

  private line(y: number): IBufferLine {
    return this.terminal.buffer.active.getLine(y) as IBufferLine;
  }

  // Size

  private layout(): void {
    if (this.disposed || this.element.clientWidth === 0 || this.element.clientHeight === 0) return;
    if (this.cellWidth === 0) {
      // The font must be loaded before it's measured.
      this.fontReady ??= document.fonts
        .load(`${String(this.fontSize)}px "JetBrains Mono"`)
        .catch(() => undefined)
        .then(() => {
          this.cellWidth = this.measure.getBoundingClientRect().width / 100;
          this.rowHeight = Math.round(this.fontSize * LINE_HEIGHT);
          this.element.style.setProperty('--cerebro-terminal-row', `${String(this.rowHeight)}px`);
          this.layout();
        });
      return;
    }
    const style = getComputedStyle(this.viewport);
    const width = this.viewport.clientWidth - parseFloat(style.paddingLeft);
    const height = this.viewport.clientHeight - parseFloat(style.paddingTop);
    const cols = Math.max(2, Math.floor(width / this.cellWidth));
    const rows = Math.max(1, Math.floor(height / this.rowHeight));
    if (cols !== this.terminal.cols || rows !== this.terminal.rows) {
      this.terminal.resize(cols, rows);
      if (this.id !== undefined && !this.exited) this.backend.resize(this.id, cols, rows);
    }
    if (this.id === undefined && !this.starting && !this.exited) this.begin();
    this.schedule();
  }

  // Drawing

  private schedule(): void {
    if (this.frame !== undefined || this.disposed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.draw();
    });
  }

  private draw(): void {
    if (this.rowHeight === 0) return;
    // A program updating the screen in one go asks for nothing to be drawn until it's done; for
    // at most a second, as xterm.
    if (this.terminal.modes.synchronizedOutputMode && performance.now() - this.lastDrawn < 1000) {
      this.schedule();
      return;
    }
    this.lastDrawn = performance.now();
    const buffer = this.terminal.buffer.active;
    const total = buffer.length;
    this.dropOldLink(total);
    this.lines.style.height = `${String(total * this.rowHeight)}px`;
    this.lines.style.width = `${String(this.terminal.cols)}ch`;
    if (this.follow) this.viewport.scrollTop = this.viewport.scrollHeight;
    const first = Math.min(
      Math.floor(this.viewport.scrollTop / this.rowHeight),
      Math.max(0, total - this.terminal.rows),
    );
    const last = Math.min(total, first + this.terminal.rows + 1);
    const found = (this.finding?.matches ?? [])
      .filter((match) => match.last >= first && match.first < last)
      .map((match) => this.cellsOf(match));
    for (const [y, row] of this.rows) {
      if (y < first || y >= last) {
        row.element.remove();
        this.rows.delete(y);
      }
    }
    for (let y = first; y < last; y++) {
      const runs = runsOf(
        this.line(y),
        this.terminal.cols,
        this.cell,
        this.spanOn(y, this.range()),
        this.spanOn(y, this.link?.open && this.link),
        found.flatMap((range) => this.spanOn(y, range) ?? []),
      );
      const key = keyOf(runs);
      let row = this.rows.get(y);
      if (!row) {
        const element = document.createElement('div');
        element.className = 'cerebro-terminal__row';
        element.style.top = `${String(y * this.rowHeight)}px`;
        this.lines.append(element);
        row = { element, key: '' };
        this.rows.set(y, row);
      }
      if (row.key !== key) {
        drawRuns(row.element, runs);
        row.key = key;
      }
    }
    this.drawCursor(first, last);
  }

  private drawCursor(first: number, last: number): void {
    const buffer = this.terminal.buffer.active;
    const y = buffer.baseY + buffer.cursorY;
    const shown = this.cursorVisible && !this.exited && y >= first && y < last;
    this.cursor.hidden = !shown;
    if (!shown) return;
    const top = `${String(y * this.rowHeight)}px`;
    const left = `${String(buffer.cursorX)}ch`;
    const moved = this.cursor.style.top !== top || this.cursor.style.left !== left;
    this.cursor.style.top = top;
    this.cursor.style.left = left;
    this.cursor.classList.toggle('cerebro-terminal__cursor--focused', this.focused);
    // A cursor that moves shows at once: its blink starts again.
    if (moved) for (const blink of this.cursor.getAnimations()) blink.currentTime = 0;
  }

  // The process

  /** Starts the process; if the host can't, says why, and Enter tries again. */
  private begin(): void {
    this.start().catch((error: unknown) => {
      this.starting = false;
      this.held = [];
      this.exited = true;
      this.queued = '';
      const message = error instanceof Error ? error.message : String(error);
      this.terminal.write(
        `\x1b[2mCouldn’t start: ${message}\r\nPress Enter to try again.\x1b[0m\r\n`,
      );
    });
  }

  private async start(): Promise<void> {
    this.starting = true;
    this.exited = false;
    const { key, cwd, command, agent } = this.options;
    const args = typeof this.options.args === 'function' ? this.options.args() : this.options.args;
    const { cols, rows } = this.terminal;
    const opened = await this.backend.open({
      key,
      cwd,
      ...(command === undefined ? {} : { command }),
      ...(args === undefined ? {} : { args }),
      ...(agent === true ? { agent } : {}),
      cols,
      rows,
    });
    this.id = opened.id;
    this.starting = false;
    this.written = opened.end - opened.buffer.length;
    this.output(opened.buffer, this.written);
    let { exitCode } = opened;
    for (const held of this.held) {
      if (held.id !== opened.id) continue;
      if ('data' in held) this.output(held.data, held.at);
      else exitCode = held.exitCode;
    }
    this.held = [];
    if (exitCode !== undefined) {
      this.ended(exitCode);
      return;
    }
    // Shown, or made another size, while it started.
    if (cols !== this.terminal.cols || rows !== this.terminal.rows) {
      this.backend.resize(opened.id, this.terminal.cols, this.terminal.rows);
    }
    if (this.queued !== '') {
      this.backend.write(opened.id, this.queued);
      this.queued = '';
    }
  }

  /** Writes the part of the process's output, starting `at`, the view hasn't written yet. */
  private output(data: string, at: number): void {
    const fresh = data.slice(Math.max(0, this.written - at));
    if (fresh === '') return;
    this.terminal.write(fresh);
    this.written = at + data.length;
  }

  /** Sends what's typed (or a report the terminal makes) to the process. */
  private send(data: string): void {
    if (data === INTERRUPT) this.tellStopped();
    if (this.exited) {
      // Enter starts it again.
      if (data === '\r') {
        if (this.id !== undefined) this.backend.close(this.id);
        this.id = undefined;
        this.terminal.reset();
        this.cursorVisible = true;
        this.sgrMouse = false;
        this.begin();
      }
      return;
    }
    if (this.id === undefined) this.queued += data;
    else this.backend.write(this.id, data);
  }

  /** Text as a paste gives it: line ends as Enter, bracketed when the program asks. */
  private pasted(text: string): string {
    const lines = text.replace(/\r?\n/g, '\r');
    return this.terminal.modes.bracketedPasteMode ? `\x1b[200~${lines}\x1b[201~` : lines;
  }

  private type(data: string): void {
    this.selection = undefined;
    this.follow = true;
    this.send(data);
    this.schedule();
  }

  private ended(exitCode: number): void {
    this.exited = true;
    this.tellStopped();
    this.options.onExit?.(exitCode);
    this.terminal.write(
      `\r\n\x1b[2mProcess ended with code ${String(exitCode)}. Press Enter to start it again.\x1b[0m\r\n`,
    );
  }

  // Input

  private listen(): void {
    const { input, viewport } = this;
    input.addEventListener('keydown', (event) => {
      this.key(event);
    });
    input.addEventListener('input', (event) => {
      if (event.isComposing) return;
      const text = input.value;
      input.value = '';
      if (text !== '') this.type(text);
    });
    input.addEventListener('compositionend', (event) => {
      input.value = '';
      if (event.data !== '') this.type(event.data);
    });
    input.addEventListener('paste', (event) => {
      event.preventDefault();
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (text !== '') this.type(this.pasted(text));
    });
    // Copy from elsewhere (the app's Edit → Copy): the selection, which isn't the text field's.
    input.addEventListener('copy', (event) => {
      event.preventDefault();
      event.clipboardData?.setData('text/plain', this.selectedText());
    });
    input.addEventListener('focus', () => {
      this.focusChanged(true);
    });
    input.addEventListener('blur', () => {
      this.focusChanged(false);
    });
    viewport.addEventListener('scroll', () => {
      this.follow =
        viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - this.rowHeight / 2;
      this.schedule();
    });
    viewport.addEventListener('pointerdown', (event) => {
      this.pointerDown(event);
    });
    viewport.addEventListener('pointermove', (event) => {
      if (event.buttons !== 0) return;
      this.report(event, 'move', -1);
      this.hover(this.linkUnder(event));
    });
    viewport.addEventListener('pointerleave', () => {
      this.hover(undefined);
    });
    viewport.addEventListener('wheel', (event) => {
      this.wheel(event);
    });
    viewport.addEventListener('contextmenu', (event) => {
      if (this.tracking()) event.preventDefault();
    });
  }

  private focusChanged(focused: boolean): void {
    this.focused = focused;
    if (this.terminal.modes.sendFocusMode) this.send(focused ? '\x1b[I' : '\x1b[O');
    this.schedule();
  }

  private key(event: KeyboardEvent): void {
    if (event.isComposing || this.options.passKey?.(event)) return;
    const mac = this.options.mac ?? false;
    const ctrl = mac ? event.metaKey : event.ctrlKey;
    const letter = event.key.toLowerCase();
    // Copy: Cmd+C on macOS; elsewhere Ctrl+Shift+C, or Ctrl+C while there's a selection.
    if (ctrl && letter === 'c' && (mac || event.shiftKey || this.selection)) {
      event.preventDefault();
      event.stopPropagation();
      const text = this.selectedText();
      if (text !== '') {
        (this.options.copy ?? systemCopy)(text);
      }
      this.selection = undefined;
      this.schedule();
      return;
    }
    // Paste: the text field's own paste event brings the text.
    if (ctrl && letter === 'v') {
      event.stopPropagation();
      return;
    }
    const data = encodeKey(event, {
      applicationCursorKeys: this.terminal.modes.applicationCursorKeysMode,
      mac,
    });
    if (data !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      this.type(data);
    } else if (!event.ctrlKey && !event.metaKey) {
      // Text: typed into the text field, which sends it.
      event.stopPropagation();
    }
  }

  // The mouse

  private tracking(): boolean {
    return this.terminal.modes.mouseTrackingMode !== 'none';
  }

  /** The cell under the pointer, in the buffer. */
  private positionAt(event: MouseEvent): Position {
    const rect = this.lines.getBoundingClientRect();
    return {
      line: clamp(
        Math.floor((event.clientY - rect.top) / this.rowHeight),
        0,
        this.terminal.buffer.active.length - 1,
      ),
      col: clamp(
        Math.floor((event.clientX - rect.left) / this.cellWidth),
        0,
        this.terminal.cols - 1,
      ),
    };
  }

  /** Reports a mouse event to a program that asked for them; false if it didn't. */
  private report(event: MouseEvent, kind: MouseReport['kind'], button: number): boolean {
    if (!this.tracking() || event.shiftKey || this.rowHeight === 0) return false;
    const at = this.positionAt(event);
    const row = at.line - this.terminal.buffer.active.baseY;
    const data = encodeMouse(
      { kind, button, col: at.col, row, shift: false, alt: event.altKey, ctrl: event.ctrlKey },
      this.terminal.modes.mouseTrackingMode,
      this.sgrMouse,
    );
    if (data !== undefined && row >= 0) this.send(data);
    return true;
  }

  private pointerDown(event: PointerEvent): void {
    // The view keeps the focus in its text field, and draws its own selection.
    event.preventDefault();
    this.input.focus();
    if (this.rowHeight === 0) return;
    // A link's Ctrl+click is the terminal's, also in a program that takes the mouse, as IntelliJ's.
    const follows = event.button === 0 && (this.options.mac ? event.metaKey : event.ctrlKey);
    if (follows && this.link?.open && this.linkUnder(event)?.text === this.link.text) {
      this.link.open();
      return;
    }
    if (this.report(event, 'press', event.button)) {
      this.trackPointer(
        (move) => {
          this.report(move, 'move', event.button);
        },
        (up) => {
          this.report(up, 'release', event.button);
        },
      );
      return;
    }
    if (event.button !== 0) return;
    const anchor = this.positionAt(event);
    if (event.detail === 2) {
      this.selectWord(anchor);
      return;
    }
    this.selection = { anchor, focus: anchor };
    this.schedule();
    this.trackPointer(
      (move) => {
        if (this.selection) this.selection.focus = this.positionAt(move);
        this.schedule();
      },
      () => {
        const s = this.selection;
        if (s && s.anchor.line === s.focus.line && s.anchor.col === s.focus.col) {
          this.selection = undefined;
          this.schedule();
        }
      },
    );
  }

  private trackPointer(move: (event: PointerEvent) => void, up: (event: PointerEvent) => void) {
    const onMove = (event: PointerEvent) => {
      move(event);
    };
    const onUp = (event: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      up(event);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  private selectWord(at: Position): void {
    const text = this.line(at.line).translateToString(false);
    if (!WORD.test(text.charAt(at.col))) return;
    let start = at.col;
    let end = at.col;
    while (start > 0 && WORD.test(text.charAt(start - 1))) start--;
    while (end < text.length - 1 && WORD.test(text.charAt(end + 1))) end++;
    this.selection = { anchor: { line: at.line, col: start }, focus: { line: at.line, col: end } };
    this.schedule();
  }

  // Links

  /** Ends the link being marked, if one is, at the cursor, and starts one to `address`, if any. */
  private mark(address: string): void {
    const at = (): MarkedEnd => ({
      // Of the cursor's line, which is always there.
      marker: this.terminal.registerMarker(0) as IMarker,
      col: this.terminal.buffer.active.cursorX,
    });
    if (this.marking) {
      const link = { ...this.marking, end: at(), shown: '' };
      const range = this.rangeOf(link);
      if (range) {
        link.shown = this.textIn(range);
        this.marked = this.marked.filter((other) => !other.start.marker.isDisposed);
        this.marked.push(link);
        for (const old of this.marked.splice(0, this.marked.length - MARKED_AT_MOST)) {
          old.start.marker.dispose();
          old.end.marker.dispose();
        }
      }
    }
    this.marking = address === '' ? undefined : { address, start: at() };
  }

  /** The cells of a marked link: none once its lines are gone, or without text. */
  private rangeOf({ start, end }: Pick<MarkedLink, 'start' | 'end'>): Range | undefined {
    if (start.marker.line < 0) return undefined;
    // Its first cell: the line after's when it started as a line filled.
    const from =
      start.col < this.terminal.cols
        ? { line: start.marker.line, col: start.col }
        : { line: start.marker.line + 1, col: 0 };
    // Its last cell: the line before's when it ended a line.
    const to =
      end.col > 0
        ? { line: end.marker.line, col: end.col - 1 }
        : { line: end.marker.line - 1, col: this.terminal.cols - 1 };
    return to.line > from.line || (to.line === from.line && to.col >= from.col)
      ? { start: from, end: to }
      : undefined;
  }

  /** The link a program marked at a cell, while the text it marked is still there. */
  private markedAt(at: Position): Link | undefined {
    for (const link of this.marked.toReversed()) {
      const range = this.rangeOf(link);
      if (!range) continue;
      const span = this.spanOn(at.line, range);
      if (!span || at.col < span.start || at.col >= span.end) continue;
      if (this.textIn(range) === link.shown) return { ...range, text: link.address, marked: true };
    }
    return undefined;
  }

  /** What may be a link at a cell: one the program marked, or what the text reads as. */
  private linkFrom(at: Position): Link | undefined {
    return this.markedAt(at) ?? this.linkRead(at);
  }

  /** What may be a link in the text at a cell, through the lines it's wrapped over. */
  private linkRead(at: Position): Link | undefined {
    let first = at.line;
    while (first > 0 && this.line(first).isWrapped) first--;
    let text = '';
    /** The cell each of the text's characters is in. */
    const cells: Position[] = [];
    let index = -1;
    for (let line = first; line === first || this.wraps(line); line++) {
      for (let col = 0; col < this.terminal.cols; col++) {
        this.line(line).getCell(col, this.cell);
        // A wide character's second half is none.
        if (this.cell.getWidth() === 0) continue;
        if (line === at.line && col <= at.col) index = text.length;
        const chars = this.cell.getChars() || ' ';
        text += chars;
        for (let i = 0; i < chars.length; i++) cells.push({ line, col });
      }
    }
    const found = linkAt(text, index);
    return (
      found && {
        text: found.text,
        start: cells[found.start] as Position,
        end: cells[found.end - 1] as Position,
      }
    );
  }

  /** Whether a line is there, and goes on from the one before it. */
  private wraps(line: number): boolean {
    return line < this.terminal.buffer.active.length && this.line(line).isWrapped;
  }

  /** What may be a link under the pointer: nothing past a line's end, or with no one to ask. */
  private linkUnder(event: MouseEvent): Link | undefined {
    return this.options.link && this.rowHeight > 0
      ? this.linkFrom(this.positionAt(event))
      : undefined;
  }

  /** Shows what the pointer is over as a link, once the app says what opens it. */
  private hover(link: Link | undefined): void {
    const before = this.link;
    const same =
      link?.text === before?.text &&
      link?.start.line === before?.start.line &&
      link?.start.col === before?.start.col;
    if (same) return;
    this.link = link;
    if (before?.open) this.showLink();
    if (!link) return;
    void this.options.link?.(link.text).then((open) => {
      if (!open || this.link !== link) return;
      link.open = open;
      this.showLink();
    });
  }

  /** Forgets the link when what the program wrote since isn't it any more. */
  private dropOldLink(total: number): void {
    const link = this.link;
    if (!link || (link.start.line < total && this.linkFrom(link.start)?.text === link.text)) return;
    this.link = undefined;
    this.nameLink();
  }

  private showLink(): void {
    this.nameLink();
    this.schedule();
  }

  /** The pointer's hand over a link, and a marked one's address. */
  private nameLink(): void {
    this.element.classList.toggle('cerebro-terminal--link', this.link?.open !== undefined);
    this.viewport.title = this.link?.open && this.link.marked ? this.link.text : '';
  }

  // Find

  /** Looks for what the bar says in all there is, keeping the match gone to. */
  private search(): void {
    const { finding } = this;
    if (!finding) return;
    const matchesIn = matcher(finding.query);
    const { length } = this.terminal.buffer.active;
    finding.matches = [];
    for (let first = 0; first < length;) {
      let next = first + 1;
      while (this.wraps(next)) next++;
      let text = '';
      for (let y = first; y < next; y++) text += this.line(y).translateToString(y === next - 1);
      for (const [start, end] of matchesIn(text)) {
        finding.matches.push({ first, last: next - 1, start, end });
      }
      first = next;
    }
    finding.bar.count(this.matchAt() + 1, finding.matches.length);
    this.schedule();
  }

  /** The cells of a match. */
  private cellsOf(match: Match): Range {
    return (match.range ??= {
      start: this.cellOf(match.first, match.start),
      end: this.cellOf(match.first, match.end - 1),
    });
  }

  /** The cell of a character of the text from a line on, through those it's wrapped over. */
  private cellOf(first: number, index: number): Position {
    let left = index;
    for (let line = first; ; line++) {
      for (let col = 0; col < this.terminal.cols; col++) {
        this.line(line).getCell(col, this.cell);
        if (this.cell.getWidth() === 0) continue;
        left -= this.cell.getChars().length || 1;
        if (left < 0) return { line, col };
      }
    }
  }

  /** Which match the selection starts at, so more typed to look for stays there: -1 for none. */
  private matchAt(): number {
    const at = this.range()?.start;
    if (!at || !this.finding) return -1;
    return this.finding.matches.findIndex((match) => {
      if (match.first > at.line || match.last < at.line) return false;
      const { start } = this.cellsOf(match);
      return start.line === at.line && start.col === at.col;
    });
  }

  /**
   * Selects the match a step from the one gone to, round the ends, and shows it; for no step, the
   * one it's at still, or the last.
   */
  private goToMatch(step: 1 | -1 | 0): void {
    const { matches, bar } = this.finding as NonNullable<typeof this.finding>;
    const { length } = matches;
    const now = this.matchAt();
    // From none, back to the last, and on to the first.
    const from = now < 0 ? (step > 0 ? -1 : step < 0 ? length : length - 1) : now;
    const at = length === 0 ? -1 : (from + step + length) % length;
    const match = matches[at];
    if (match) {
      const { start, end } = this.cellsOf(match);
      this.selection = { anchor: start, focus: end };
      const { viewport, rowHeight } = this;
      const top = start.line * rowHeight;
      if (
        top < viewport.scrollTop ||
        top + rowHeight > viewport.scrollTop + viewport.clientHeight
      ) {
        this.follow = false;
        viewport.scrollTop = top - viewport.clientHeight / 2;
      }
    }
    bar.count(at + 1, length);
    this.schedule();
  }

  private wheel(event: WheelEvent): void {
    if (event.deltaY === 0) return;
    const up = event.deltaY < 0;
    if (this.report(event, up ? 'wheel-up' : 'wheel-down', 0)) {
      event.preventDefault();
      return;
    }
    // A full-screen program without the mouse scrolls with the arrow keys, as in xterm.
    if (this.terminal.buffer.active.type === 'alternate') {
      event.preventDefault();
      const arrow = this.terminal.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[';
      this.send((arrow + (up ? 'A' : 'B')).repeat(3));
    }
  }

  // Selection

  private range(): Range | undefined {
    const s = this.selection;
    if (!s) return undefined;
    const before =
      s.anchor.line < s.focus.line ||
      (s.anchor.line === s.focus.line && s.anchor.col <= s.focus.col);
    return before ? { start: s.anchor, end: s.focus } : { start: s.focus, end: s.anchor };
  }

  /** The columns of a line that a range has, if any. */
  private spanOn(y: number, range: Range | undefined): Span | undefined {
    if (!range || y < range.start.line || y > range.end.line) return undefined;
    return {
      start: y === range.start.line ? range.start.col : 0,
      end: y === range.end.line ? range.end.col + 1 : this.terminal.cols,
    };
  }
}

/** The terminals, by their elements. */
const terminals = new WeakMap<Element, TerminalView>();

/** The terminal an element is in. */
export function terminalIn(element: Element | undefined): TerminalView | undefined {
  const terminal = element?.closest('.cerebro-terminal');
  return terminal ? terminals.get(terminal) : undefined;
}

/** Copies to the system clipboard; a refusal (no permission) loses only the copy. */
function systemCopy(text: string): void {
  navigator.clipboard.writeText(text).catch((error: unknown) => {
    console.warn('Copying failed', error);
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
