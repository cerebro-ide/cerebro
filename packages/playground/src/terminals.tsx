// Terminals in the active worktree, run by its project's host: the Terminal tool window's shells, as
// tabs, and the agent sessions' tabs. Each worktree keeps its own, running while another is shown; a
// view made again for the same worktree (switching back, or after a reload) shows the same
// process.

import { makeObservable } from '@cerebro-ide/reactive';
import { TerminalView, type TerminalBackend, type TerminalOptions } from '@cerebro-ide/ui-terminal';
import type { SelectInTarget } from './select-in.js';
import { agentSessions } from './agents.js';
import { copyText } from './paste-history.js';

type Listener<T extends unknown[]> = (...args: T) => void;

/**
 * A project's host's terminal methods and notifications, through the desktop app. Terminals are
 * numbered by each host: only the project's own notifications are its terminals'.
 */
function backend(host: NonNullable<Window['cerebro']>['host'], project: string): TerminalBackend {
  const data = new Set<Listener<[number, string, number]>>();
  const exits = new Set<Listener<[number, number]>>();
  host.onNotification((from, method, params) => {
    if (from !== project) return;
    const p = params as { id: number; data: string; at: number; exitCode: number };
    if (method === 'terminal.data') for (const listener of data) listener(p.id, p.data, p.at);
    if (method === 'terminal.exit') for (const listener of exits) listener(p.id, p.exitCode);
  });
  const send = (method: string, params: unknown) => {
    host.request(project, method, params).catch((error: unknown) => {
      console.error(`${method} failed`, error);
    });
  };
  return {
    open: (options) =>
      host.request(project, 'terminal.open', options) as Promise<{
        id: number;
        buffer: string;
        end: number;
        exitCode?: number;
      }>,
    write: (id, text) => {
      send('terminal.write', { id, data: text });
    },
    resize: (id, cols, rows) => {
      send('terminal.resize', { id, cols, rows });
    },
    close: (id) => {
      send('terminal.close', { id });
    },
    onData: (listener) => {
      data.add(listener);
      return () => data.delete(listener);
    },
    onExit: (listener) => {
      exits.add(listener);
      return () => exits.delete(listener);
    },
  };
}

/** Each project's terminals, by its path. */
const backends = new Map<string, TerminalBackend>();
// Set by the environments as they load, before any terminal is made.
let projectOf!: (worktree: string) => string | undefined;

/** How a worktree's project is found: its terminals run on that project's host. */
export function setTerminalProject(resolve: (worktree: string) => string | undefined): void {
  projectOf = resolve;
}

/** The terminals of a worktree's project, in the desktop app. */
function backendFor(worktree: string): TerminalBackend | undefined {
  const host = window.cerebro?.host;
  const project = projectOf(worktree);
  if (!host || project === undefined) return undefined;
  let found = backends.get(project);
  if (!found) {
    found = backend(host, project);
    backends.set(project, found);
  }
  return found;
}

const views = new Map<string, TerminalView>();
// Set by the page as it loads, before any terminal is made.
let passKey!: (event: KeyboardEvent) => boolean;

/** Which keys terminals let through to the app: its shortcuts. */
export function setTerminalKeys(pass: (event: KeyboardEvent) => boolean): void {
  passKey = pass;
}

// Set by the page as it loads, before any terminal is made.
let openLink!: (folder: string, address: string) => Promise<(() => void) | undefined>;

/** What opens a link in a terminal, given the folder its program works in. */
export function setTerminalLinks(open: typeof openLink): void {
  openLink = open;
}

// Set by the page as it loads, before any terminal is made.
let openMenu!: (event: MouseEvent) => void;

/** What a right-click in a terminal opens. */
export function setTerminalMenu(open: typeof openMenu): void {
  openMenu = open;
}

/** What runs in a terminal, and what its ending does: a shell's, or a session's agent's. */
type Program = Pick<TerminalOptions, 'command' | 'args' | 'agent' | 'onExit' | 'onOutput' | 'link'>;

/**
 * The worktree's terminal under this key, made the first time it's asked for, started in `cwd`
 * (the worktree, unless given).
 */
function terminal(
  worktree: string,
  key: string,
  program: Program,
  cwd = worktree,
): TerminalView | undefined {
  let view = views.get(key);
  if (!view) {
    const shared = backendFor(worktree);
    if (!shared) return undefined;
    view = new TerminalView(shared, {
      key,
      cwd,
      mac: window.cerebro?.platform === 'darwin',
      passKey: (event) => passKey(event),
      link: (address) => openLink(cwd, address),
      copy: (text) => {
        copyText(text).catch((error: unknown) => {
          console.warn('Copying failed', error);
        });
      },
      ...program,
    });
    view.element.addEventListener('contextmenu', (event) => {
      // A program that takes the mouse has it. Nor is the find bar the terminal's.
      const inBar = (event.target as Element).closest('.cerebro-terminal__find');
      if (!event.defaultPrevented && !inBar) openMenu(event);
    });
    views.set(key, view);
  }
  return view;
}

/**
 * A session's agent, in its tab, on the host of `worktree`'s project: resuming the session where it
 * last was if the host knows it, else starting it under its id (Claude Code's `--session-id`).
 */
export function sessionTerminal(id: string, worktree: string): TerminalView | undefined {
  return terminal(
    worktree,
    `session:${id}`,
    {
      command: 'claude',
      args: () => {
        const prompt = first.get(id);
        const short = prompt !== undefined && prompt.length <= LONGEST;
        if (short) first.delete(id);
        const name = agentSessions.get(id)?.given;
        if (name !== undefined) told.set(id, name);
        return [
          ...(agentSessions.has(id) ? ['--resume', id] : ['--session-id', id]),
          ...(name === undefined ? [] : ['--name', name]),
          ...(short ? [prompt] : []),
        ];
      },
      agent: true,
      onOutput: () => {
        typeFirst(id);
        tellName(id);
      },
      // It moves: into a worktree it makes, say.
      link: (address) => openLink(agentSessions.get(id)?.cwd ?? worktree, address),
    },
    agentSessions.get(id)?.cwd,
  );
}

/** Whether a session's agent runs in its tab (or ended there, not yet closed). */
export function sessionRunning(id: string): boolean {
  return views.has(`session:${id}`);
}

/**
 * The prompt a session's agent is to start with, as its argument: typed in once it runs, one can
 * come before it reads any, and is lost (measured on 2.1.355, at its SessionStart hook), or meet its
 * question whether the folder's trusted. One too long for an argument waits here (`typeFirst`).
 */
const first = new Map<string, string>();

/**
 * The longest prompt given as an argument. Windows refuses a command over about 30,000 characters,
 * where a quote is written as two, and Linux an argument of 128 KB (measured).
 */
const LONGEST = 15_000;

/**
 * Sends a prompt to a session's agent, from its Chat or a review: as typed in its terminal, or, when
 * it isn't running, as it starts: again where it ended, else as its tab shows. One sent while it's
 * working waits its turn, or joins the turn at its next step (measured on 2.1.355).
 */
export function sendPrompt(id: string, text: string): void {
  const view = views.get(`session:${id}`);
  if (view?.running) {
    view.submit(text);
    return;
  }
  first.set(id, text);
  view?.restart();
}

/** The name each session's agent was last told, until it has it. */
const told = new Map<string, string>();

/** Claude Code's prompt with nothing typed in it, its hint dim (measured on 2.1.357). */
const EMPTY_PROMPT = '❯';

/**
 * Types in the prompt a session's agent is to start with that was too long to be its argument, once
 * its empty prompt shows, which it's taken from (measured on 2.1.358, 40,000 characters pasted as
 * it's first drawn, while its SessionStart hook still ran).
 */
function typeFirst(id: string): void {
  const prompt = first.get(id);
  const view = views.get(`session:${id}`);
  if (prompt === undefined || view?.cursorLine() !== EMPTY_PROMPT) return;
  first.delete(id);
  view.submit(prompt);
}

/**
 * Tells a session's agent, running in its tab, the name given to the session here, with `/rename`,
 * once. Asked again as the session changes and as its terminal does, since it waits for an empty
 * prompt: after a half-typed one it would be sent as part of it, and Enter in a question's place, or
 * a list's, would choose an answer. One that isn't running is told as it starts (`--name`).
 */
export function tellName(id: string): void {
  const session = agentSessions.get(id);
  const name = session?.given;
  if (name === undefined) {
    told.delete(id);
    return;
  }
  const view = views.get(`session:${id}`);
  if (!view?.running || session?.state === 'waiting' || told.get(id) === name) return;
  if (view.cursorLine() !== EMPTY_PROMPT) return;
  told.set(id, name);
  view.submit(`/rename ${name}`);
}

/** Ends a session's agent, as its menu's End Session. */
export function endSession(id: string): void {
  views.get(`session:${id}`)?.close();
  views.delete(`session:${id}`);
}

/** Where the Terminal tool window's tabs are kept between runs, by worktree. */
const SAVED = 'cerebro.terminals';

interface SavedShells {
  numbers: number[];
  active: number;
  /** Names given with Rename Session, by number. */
  names?: Record<number, string>;
  /** The folders shells were opened in other than the worktree, by number. */
  dirs?: Record<number, string>;
}

function loadShells(worktree: string): SavedShells | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? '{}') as Record<string, SavedShells>;
    const entry = saved[worktree];
    return entry && entry.numbers.length > 0 ? entry : undefined;
  } catch {
    return undefined;
  }
}

function saveShells(worktree: string, entry: SavedShells | undefined): void {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? '{}') as Record<string, SavedShells>;
    const others = Object.entries(saved).filter(([key]) => key !== worktree);
    const next = Object.fromEntries(entry ? [...others, [worktree, entry]] : others);
    localStorage.setItem(SAVED, JSON.stringify(next));
  } catch {
    // Storage unavailable: the tabs aren't kept, which only matters after a reload.
  }
}

/**
 * A worktree's shells, the Terminal tool window's tabs, as IntelliJ's: "Local", "Local (2)", each
 * numbered with the lowest number free. The first is there from the start; closing the last, or
 * its shell ending (exit), opens a new one, for the next time the tool window shows (`onLastClosed`
 * hides it, as IntelliJ does).
 * The tabs are kept between runs, so after a reload they show the same processes.
 */
export class Shells {
  numbers: number[];
  active: number;
  /** Names given with Rename Session, by number; the others are "Local (n)". */
  names: Readonly<Record<number, string>>;
  /** The folders shells were opened in, by number; the others start in the worktree. */
  private dirs: Readonly<Record<number, string>>;

  constructor(
    readonly worktree: string,
    private readonly onLastClosed: () => void,
  ) {
    const saved = loadShells(worktree);
    this.numbers = saved?.numbers ?? [1];
    this.active =
      saved && saved.numbers.includes(saved.active) ? saved.active : (this.numbers[0] as number);
    this.names = saved?.names ?? {};
    this.dirs = saved?.dirs ?? {};
    makeObservable(this);
  }

  static title(number: number): string {
    return number === 1 ? 'Local' : `Local (${String(number)})`;
  }

  /** A tab's title: the name it was given, else its number's. */
  titleOf(number: number): string {
    return this.names[number] ?? Shells.title(number);
  }

  /** Names a tab, as IntelliJ's Rename Session. */
  rename(number: number, name: string): void {
    this.names = { ...this.names, [number]: name };
    this.save();
  }

  /** The terminal of a tab, made when first shown. */
  view(number: number): TerminalView | undefined {
    // A shell that ends closes its tab, as IntelliJ's do.
    return terminal(
      this.worktree,
      this.key(number),
      {
        onExit: () => {
          this.close(number);
        },
      },
      this.dirs[number],
    );
  }

  /** Opens another shell, in `dir` if given (else the worktree), and shows it. */
  add(dir?: string): void {
    let number = 1;
    while (this.numbers.includes(number)) number++;
    this.numbers = [...this.numbers, number];
    this.active = number;
    if (dir !== undefined) this.dirs = { ...this.dirs, [number]: dir };
    this.save();
  }

  /**
   * Runs a command in a shell in `dir`, in the tab with this title: the one it ran in before, what
   * runs there stopped, or a new one. `stopped` is told once something may have stopped it
   * (`TerminalView.run`). Gives what stops it.
   */
  run(title: string, dir: string, command: string, stopped?: () => void): (() => void) | undefined {
    const before = this.numbers.find((n) => this.names[n] === title && this.dirs[n] === dir);
    if (before === undefined) {
      this.add(dir);
      this.rename(this.active, title);
    } else this.select(before);
    const view = this.view(this.active);
    view?.run(command, stopped);
    return (
      view &&
      (() => {
        view.interrupt();
      })
    );
  }

  select(number: number): void {
    this.active = number;
    this.save();
  }

  /** Ends a shell and removes its tab. */
  close(number: number): void {
    const index = this.numbers.indexOf(number);
    if (index < 0) return;
    const key = this.key(number);
    views.get(key)?.close();
    views.delete(key);
    const rest = this.numbers.filter((n) => n !== number);
    // The number's next tab is a new one, with its number's title.
    const others = (byNumber: Readonly<Record<number, string>>) =>
      Object.fromEntries(Object.entries(byNumber).filter(([n]) => Number(n) !== number));
    this.names = others(this.names);
    this.dirs = others(this.dirs);
    if (rest.length === 0) {
      this.numbers = [1];
      this.active = 1;
      this.save();
      this.onLastClosed();
      return;
    }
    this.numbers = rest;
    if (this.active === number) this.active = rest[Math.min(index, rest.length - 1)] as number;
    this.save();
  }

  /** Ends every shell, as when the worktree is removed. */
  closeAll(): void {
    for (const number of this.numbers) {
      views.get(this.key(number))?.close();
      views.delete(this.key(number));
    }
    saveShells(this.worktree, undefined);
  }

  private key(number: number): string {
    return `shell:${this.worktree}:${String(number)}`;
  }

  private save(): void {
    saveShells(this.worktree, {
      numbers: this.numbers,
      active: this.active,
      names: this.names,
      dirs: this.dirs,
    });
  }
}

const shells = new Map<string, Shells>();
// Set by the page as it loads, before any shell is closed.
let lastClosed!: () => void;

/** What closing a worktree's last shell does: hides the Terminal tool window. */
export function setLastShellClosed(handler: () => void): void {
  lastClosed = handler;
}

/** The worktree's shells, the Terminal tool window's tabs. */
export function shellsFor(worktree: string): Shells {
  let entry = shells.get(worktree);
  if (!entry) {
    entry = new Shells(worktree, () => {
      lastClosed();
    });
    shells.set(worktree, entry);
  }
  return entry;
}

/**
 * Select In's Terminal target, as IntelliJ's `SelectInTerminal` (read from its source), last by its
 * weight: a new shell of the active worktree (`worktree`) in the file's folder, as IntelliJ's
 * (`LocalOptionsConfigurer.findValidWorkingDirectory`), its tab shown by `show`. Only a file on disk,
 * in a worktree that has terminals.
 */
export function terminalTarget(
  worktree: () => string | undefined,
  show: () => void,
): SelectInTarget {
  return {
    id: 'terminal',
    label: 'Terminal',
    can: () => {
      const path = worktree();
      return (
        window.cerebro?.host !== undefined && path !== undefined && projectOf(path) !== undefined
      );
    },
    show: (path) => {
      shellsFor(worktree() as string).add(path.slice(0, path.lastIndexOf('/')));
      show();
    },
  };
}

/** Ends a worktree's terminals, as when it's removed. */
export function closeTerminals(worktree: string): void {
  shellsFor(worktree).closeAll();
  shells.delete(worktree);
}
