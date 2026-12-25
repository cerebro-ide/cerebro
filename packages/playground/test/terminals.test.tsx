import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects } from '../src/environments.js';
import {
  closeTerminals,
  endSession,
  sendPrompt,
  sessionRunning,
  sessionTerminal,
  Shells,
  setLastShellClosed,
  setTerminalKeys,
  setTerminalLinks,
  shellsFor,
  tellName,
  terminalTarget,
} from '../src/terminals.js';
import { clipboardHistory } from '../src/paste-history.js';
import { FakeHost, project } from './fakes.js';
import { agentSessions } from '../src/agents.js';

type Bridge = NonNullable<Window['cerebro']>;
type Notify = (project: string, method: string, params: unknown) => void;

/** The desktop app's hosts, by project: each answers as its FakeHost says. */
const hosts = new Map<string, FakeHost>();
const listeners = new Set<Notify>();
let ids = 0;
const terminalHost = () =>
  new FakeHost({
    'terminal.open': () => ({ id: ++ids, buffer: 'started\r\n' }),
    'terminal.write': () => null,
    'terminal.resize': () => null,
    'terminal.close': () => null,
  });
const bridge = {
  platform: 'linux',
  host: {
    request: (path: string, method: string, params?: unknown) =>
      (hosts.get(path) as FakeHost).request(method, params),
    onNotification: (listener: Notify) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  },
} as unknown as Bridge;
const notify: Notify = (from, method, params) => {
  for (const listener of listeners) listener(from, method, params);
};

beforeAll(() => {
  hosts.set('/r', terminalHost());
  hosts.set('/s', terminalHost());
  useProjects([
    project('/r', undefined, [
      { id: '/r', branch: 'main' },
      { id: '/r/w', branch: 'w' },
    ]),
    project('/s', undefined),
  ]);
});

afterEach(() => {
  document.body.replaceChildren();
  delete window.cerebro;
  localStorage.clear();
  vi.restoreAllMocks();
});

const host = (path: string) => hosts.get(path) as FakeHost;

/** A terminal's view, shown so it opens its process; the params it opened with. */
async function shown(element: HTMLElement, path = '/r'): Promise<unknown> {
  const box = document.createElement('div');
  box.style.width = '600px';
  box.style.height = '300px';
  box.style.display = 'flex';
  element.style.flex = '1';
  box.append(element);
  document.body.append(box);
  const before = host(path).params('terminal.open').length;
  await expect.poll(() => host(path).params('terminal.open').length).toBe(before + 1);
  return host(path).params('terminal.open').at(-1);
}

describe('a session’s terminal', () => {
  it('starts claude under the session’s id, then resumes it where it works', async () => {
    window.cerebro = bridge;
    const view = sessionTerminal('n1', '/r/w');
    expect(sessionTerminal('n1', '/r/w')).toBe(view);
    expect(await shown(view?.element as HTMLElement)).toMatchObject({
      key: 'session:n1',
      cwd: '/r/w',
      command: 'claude',
      args: ['--session-id', 'n1'],
      agent: true,
    });
    agentSessions.set('k1', {
      id: 'k1',
      name: 'Known',
      cwd: '/r/.claude/worktrees/x',
      state: 'done',
      time: 0,
      project: '/r',
    });
    expect(
      await shown((sessionTerminal('k1', '/r') as NonNullable<typeof view>).element),
    ).toMatchObject({ key: 'session:k1', cwd: '/r/.claude/worktrees/x', args: ['--resume', 'k1'] });
    agentSessions.delete('k1');
    // Ended: its process closed, and a new one next time.
    expect(sessionRunning('n1')).toBe(true);
    endSession('n1');
    endSession('n1');
    expect(sessionRunning('n1')).toBe(false);
    expect(host('/r').params('terminal.close').length).toBeGreaterThan(0);
    expect(sessionTerminal('n1', '/r/w')).not.toBe(view);
    endSession('n1');
    endSession('k1');
  });
});

describe('Copy in a terminal', () => {
  it('copies as the app does, so Paste from History has it; a refusal loses only the copy', async () => {
    window.cerebro = bridge;
    setTerminalKeys(() => false);
    const view = sessionTerminal('copying', '/r') as NonNullable<
      ReturnType<typeof sessionTerminal>
    >;
    await shown(view.element);
    const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('no'));
    await expect.poll(() => view.element.textContent).toContain('started');
    const line = view.element.querySelector('.cerebro-terminal__row') as HTMLElement;
    const { x, y } = line.getBoundingClientRect();
    // A double press takes the word.
    line.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        detail: 2,
        clientX: x + 10,
        clientY: y + 5,
      }),
    );
    await userEvent.keyboard('{Control>}{Shift>}c{/Shift}{/Control}');
    await expect.poll(() => write.mock.calls).toEqual([['started']]);
    expect(clipboardHistory()[0]).toBe('started');
    await expect.poll(() => said.mock.calls.length).toBe(1);
    endSession('copying');
  });
});

/** What was written to the terminals of `/r`. */
const written = () =>
  host('/r')
    .params('terminal.write')
    .map((params) => (params as { data: string }).data);

describe('a name given to a session', () => {
  const session = {
    id: 'g1',
    name: 'Mine',
    given: 'Mine',
    cwd: '/r',
    state: 'done' as const,
    time: 0,
    project: '/r',
  };

  it('is told to its agent once its prompt is empty, once each', async () => {
    window.cerebro = bridge;
    const { given, ...unnamed } = session;
    agentSessions.set('g1', unnamed);
    // Not running: nothing to tell it.
    tellName('g1');
    const view = sessionTerminal('g1', '/r') as NonNullable<ReturnType<typeof sessionTerminal>>;
    expect(await shown(view.element)).toMatchObject({ args: ['--resume', 'g1'] });
    const id = ids;
    let at = 0;
    const output = async (data: string) => {
      notify('/r', 'terminal.data', { id, data, at });
      at += data.length;
      const line = view.cursorLine();
      await expect.poll(() => view.cursorLine()).not.toBe(line);
    };
    await expect.poll(() => view.text()).toBe('started');
    const before = written().length;
    const sent = () => written().slice(before);
    const name = (to: object) => {
      agentSessions.set('g1', { ...session, ...to });
      tellName('g1');
    };
    name({});
    // Asking, or something typed.
    await output('\x1b[2J\x1b[H ❯ 1. Yes');
    await output('\x1b[2J\x1b[H❯ half');
    expect(sent()).toEqual([]);
    name({ state: 'waiting' });
    await output('\x1b[2J\x1b[H❯ \x1b[2mTry\x1b[0m');
    expect(sent()).toEqual([]);
    name({ state: 'working' });
    expect(sent()).toEqual(['/rename Mine\r']);
    name({});
    expect(sent()).toHaveLength(1);
    name({ given: 'Other' });
    expect(sent().slice(1)).toEqual(['/rename Other\r']);
    // It has it; given the same again later, told again, as its terminal writes.
    agentSessions.set('g1', unnamed);
    tellName('g1');
    agentSessions.set('g1', { ...session, given: 'Other' });
    await output('\x1b[2J\x1b[Hbusy');
    expect(sent()).toHaveLength(2);
    await output('\x1b[2J\x1b[H❯ ');
    expect(sent().slice(2)).toEqual(['/rename Other\r']);
    expect(given).toBe('Mine');
    endSession('g1');
    agentSessions.delete('g1');
  });

  it('is told to one that isn’t running as it starts', async () => {
    window.cerebro = bridge;
    agentSessions.set('g1', session);
    sendPrompt('g1', 'Go on');
    const before = written().length;
    const view = sessionTerminal('g1', '/r') as NonNullable<ReturnType<typeof sessionTerminal>>;
    expect(await shown(view.element)).toMatchObject({
      args: ['--resume', 'g1', '--name', 'Mine', 'Go on'],
    });
    await expect.poll(() => view.text()).toBe('started');
    notify('/r', 'terminal.data', { id: ids, data: '❯ ', at: 0 });
    await expect.poll(() => view.cursorLine()).toBe('❯');
    expect(written().slice(before)).toEqual([]);
    endSession('g1');
    agentSessions.delete('g1');
  });
});

describe('a prompt sent', () => {
  it('starts a session that isn’t running, once, and is typed into one that is', async () => {
    window.cerebro = bridge;
    const before = written().length;
    sendPrompt('p1', 'Fix\nthis');
    const view = sessionTerminal('p1', '/r');
    expect(await shown(view?.element as HTMLElement)).toMatchObject({
      args: ['--session-id', 'p1', 'Fix\nthis'],
    });
    const id = ids;
    await expect.poll(() => view?.text()).toBe('started');
    expect(written().slice(before)).toEqual([]);
    sendPrompt('p1', 'Then that');
    await expect.poll(() => written().slice(before)).toEqual(['Then that\r']);
    // Ended in its tab: started again with it, and with none the next time.
    const opened = () => host('/r').params('terminal.open').length;
    const starts = opened();
    notify('/r', 'terminal.exit', { id, exitCode: 0 });
    sendPrompt('p1', 'Again');
    await expect.poll(opened).toBe(starts + 1);
    expect(host('/r').params('terminal.open').at(-1)).toMatchObject({
      args: ['--session-id', 'p1', 'Again'],
    });
    await expect.poll(() => view?.running).toBe(true);
    notify('/r', 'terminal.exit', { id: ids, exitCode: 0 });
    view?.restart();
    await expect.poll(opened).toBe(starts + 2);
    expect(host('/r').params('terminal.open').at(-1)).toMatchObject({
      args: ['--session-id', 'p1'],
    });
    endSession('p1');
  });

  it('is typed in once the agent’s prompt shows, when it’s too long to start with', async () => {
    window.cerebro = bridge;
    const before = written().length;
    const long = 'x'.repeat(15_001);
    sendPrompt('p3', long);
    const view = sessionTerminal('p3', '/r') as NonNullable<ReturnType<typeof sessionTerminal>>;
    expect(await shown(view.element)).toMatchObject({ args: ['--session-id', 'p3'] });
    await expect.poll(() => view.text()).toBe('started');
    const id = ids;
    let at = 0;
    const output = async (data: string, line: string) => {
      notify('/r', 'terminal.data', { id, data, at });
      at += data.length;
      await expect.poll(() => view.cursorLine()).toBe(line);
    };
    // Its question whether the folder's trusted isn't answered with it.
    await output('\x1b[2J\x1b[H❯ No, exit', '❯ No, exit');
    expect(written().slice(before)).toEqual([]);
    await output('\x1b[2J\x1b[H❯ ', '❯');
    expect(written().slice(before)).toEqual([`${long}\r`]);
    // Once.
    await output('\x1b[2J\x1b[Hbusy', 'busy');
    await output('\x1b[2J\x1b[H❯ ', '❯');
    expect(written().slice(before)).toHaveLength(1);
    endSession('p3');
  });

  it('starts one opened on its Chat, its terminal never shown', async () => {
    window.cerebro = bridge;
    const view = sessionTerminal('p2', '/r');
    expect(view?.running).toBe(false);
    sendPrompt('p2', 'Go on');
    await expect.poll(() => view?.running).toBe(true);
    expect(host('/r').params('terminal.open').at(-1)).toMatchObject({
      key: 'session:p2',
      args: ['--session-id', 'p2', 'Go on'],
    });
    endSession('p2');
  });
});

describe('a session’s terminal', () => {
  it('is only in the desktop app, for a worktree of a project open', () => {
    expect(sessionTerminal('d', '/r')).toBeUndefined();
    window.cerebro = bridge;
    expect(sessionTerminal('d', '/elsewhere')).toBeUndefined();
  });

  it('shows its own host’s output, the same view until it’s ended', async () => {
    window.cerebro = bridge;
    const view = sessionTerminal('o', '/r/w');
    expect(sessionTerminal('o', '/r/w')).toBe(view);
    await shown(view?.element as HTMLElement);
    const id = ids;
    // Output of the same id from another project's host is that project's terminal's.
    notify('/s', 'terminal.data', { id, data: 'not mine' });
    notify('/r', 'terminal.data', { id, data: 'hello' });
    await expect.poll(() => view?.text()).toBe('started\nhello');
    notify('/s', 'terminal.exit', { id, exitCode: 1 });
    expect(view?.running).toBe(true);
    notify('/r', 'terminal.exit', { id, exitCode: 1 });
    expect(view?.running).toBe(false);
    endSession('o');
    expect(sessionTerminal('o', '/r/w')).not.toBe(view);
    endSession('o');
  });

  it('asks what opens a link in it, from the folder its program works in', async () => {
    window.cerebro = bridge;
    const asked: string[][] = [];
    setTerminalLinks((folder, address) => {
      asked.push([folder, address]);
      return Promise.resolve(undefined);
    });
    agentSessions.set('ln', {
      id: 'ln',
      name: '',
      cwd: '/r/w',
      state: 'done',
      time: 1,
      project: '/r',
    });
    const views = [
      shellsFor('/r').view(1),
      sessionTerminal('ln', '/r'),
      sessionTerminal('lm', '/r'),
    ];
    for (const view of views) {
      const { element } = view as NonNullable<typeof view>;
      await shown(element);
      await expect.poll(() => element.textContent).toContain('started');
      notify('/r', 'terminal.data', { id: ids, data: 'a.ts', at: 9 });
      await expect.poll(() => element.textContent).toContain('a.ts');
      const row = [...element.querySelectorAll('.cerebro-terminal__row span')].find((span) =>
        span.textContent.startsWith('a.ts'),
      ) as Element;
      await userEvent.hover(row, { position: { x: 4, y: 4 } });
      element.parentElement?.remove();
    }
    await expect
      .poll(() => asked)
      .toEqual([
        ['/r', 'a.ts'],
        ['/r/w', 'a.ts'],
        ['/r', 'a.ts'],
      ]);
    agentSessions.delete('ln');
    closeTerminals('/r');
    endSession('ln');
    endSession('lm');
  });

  it('sends what’s typed and its size to the host, and lets the app’s shortcuts through', async () => {
    window.cerebro = bridge;
    const passed: string[] = [];
    setTerminalKeys((event) => {
      if (event.key === 'F12') passed.push(event.key);
      return event.key === 'F12';
    });
    const before = host('/r').params('terminal.write').length;
    const view = sessionTerminal('k', '/r') as NonNullable<ReturnType<typeof sessionTerminal>>;
    await shown(view.element);
    view.focus();
    await userEvent.keyboard('{F12}x');
    expect(passed).toEqual(['F12']);
    await expect
      .poll(() =>
        host('/r')
          .params('terminal.write')
          .slice(before)
          .map((p) => (p as { data: string }).data),
      )
      .toEqual(['x']);
    // A size of its own once it's open.
    (view.element.parentElement as HTMLElement).style.width = '400px';
    await expect.poll(() => host('/r').params('terminal.resize').length).toBe(1);
    // A request that fails is logged.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    hosts.set('/r', new FakeHost({}));
    await userEvent.keyboard('y');
    await expect.poll(() => logged.mock.calls[0]?.[0] as unknown).toBe('terminal.write failed');
    hosts.set('/r', terminalHost());
    endSession('k');
  });
});

describe('a worktree’s shells', () => {
  it('are numbered with the lowest number free, titled as IntelliJ titles them', () => {
    const shells = new Shells('/t1', () => undefined);
    expect([shells.numbers, shells.active]).toEqual([[1], 1]);
    shells.add();
    shells.add();
    shells.close(2);
    shells.add();
    expect([shells.numbers, shells.active]).toEqual([[1, 3, 2], 2]);
    expect(shells.numbers.map((n) => shells.titleOf(n))).toEqual([
      'Local',
      'Local (3)',
      'Local (2)',
    ]);
    shells.rename(3, 'build');
    expect(shells.titleOf(3)).toBe('build');
    // A number closed and opened again is a new tab, with its number's title.
    shells.close(3);
    shells.add();
    expect(shells.titleOf(3)).toBe('Local (3)');
    shells.close(9);
    expect(shells.numbers).toEqual([1, 2, 3]);
  });

  it('show the next tab when the active one closes, or the one before at the end', () => {
    const shells = new Shells('/t2', () => undefined);
    shells.add();
    shells.add();
    shells.select(2);
    shells.close(2);
    expect(shells.active).toBe(3);
    shells.close(3);
    expect(shells.active).toBe(1);
    shells.add();
    shells.select(1);
    shells.close(2);
    expect(shells.active).toBe(1);
  });

  it('open a new one when the last closes, and say so', () => {
    let closed = 0;
    const shells = new Shells('/t3', () => closed++);
    shells.rename(1, 'mine');
    shells.close(1);
    expect([shells.numbers, shells.active, closed, shells.titleOf(1)]).toEqual([
      [1],
      1,
      1,
      'Local',
    ]);
    let hidden = 0;
    setLastShellClosed(() => hidden++);
    const kept = shellsFor('/t3');
    expect(shellsFor('/t3')).toBe(kept);
    kept.close(1);
    expect(hidden).toBe(1);
  });

  it('run a command in its own tab, the same one each time', () => {
    const shells = new Shells('/t8', () => undefined);
    // None here to run it in, without a host.
    shells.run('build', '/t8/a', 'npm run build');
    shells.run('build', '/t8/b', 'npm run build');
    shells.select(1);
    shells.run('build', '/t8/a', 'npm run build');
    expect([shells.numbers, shells.active]).toEqual([[1, 2, 3], 2]);
    expect(shells.titleOf(3)).toBe('build');
  });

  it('stop a command they run, as Ctrl+C', async () => {
    window.cerebro = bridge;
    const stopped = vi.fn();
    const before = written().length;
    const shells = shellsFor('/r');
    const stop = shells.run('build', '/r', 'npm run build', stopped);
    // Started as it shows.
    await shown(shells.view(shells.active)?.element as HTMLElement);
    await expect.poll(() => written().slice(before).join('')).toContain('npm run build');
    expect(stopped).not.toHaveBeenCalled();
    stop?.();
    expect(stopped).toHaveBeenCalledOnce();
    await expect.poll(() => written().at(-1)).toBe('\x03');
    shells.close(shells.active);
  });

  it('are kept between runs, unless storage can’t be read or written', () => {
    const shells = new Shells('/t4', () => undefined);
    shells.add();
    shells.rename(2, 'tests');
    new Shells('/t5', () => undefined).add();
    const again = new Shells('/t4', () => undefined);
    expect([again.numbers, again.active, again.titleOf(2)]).toEqual([[1, 2], 2, 'tests']);
    // An active tab that isn't there is the first.
    localStorage.setItem(
      'cerebro.terminals',
      JSON.stringify({ '/t4': { numbers: [4, 5], active: 9 }, '/t6': { numbers: [], active: 1 } }),
    );
    expect(new Shells('/t4', () => undefined).active).toBe(4);
    expect(new Shells('/t6', () => undefined).numbers).toEqual([1]);
    localStorage.setItem('cerebro.terminals', '{unreadable');
    expect(new Shells('/t4', () => undefined).numbers).toEqual([1]);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    const unsaved = new Shells('/t7', () => undefined);
    unsaved.add();
    expect(unsaved.numbers).toEqual([1, 2]);
  });

  it('run each tab’s shell, which closes its tab when it ends, and end them all', async () => {
    window.cerebro = bridge;
    const shells = shellsFor('/s');
    shells.add();
    expect(shells.view(1)).toBe(shells.view(1));
    expect(await shown(shells.view(1)?.element as HTMLElement, '/s')).toMatchObject({
      key: 'shell:/s:1',
      cwd: '/s',
    });
    const first = ids;
    await shown(shells.view(2)?.element as HTMLElement, '/s');
    notify('/s', 'terminal.exit', { id: first, exitCode: 0 });
    expect(shells.numbers).toEqual([2]);
    localStorage.setItem(
      'cerebro.terminals',
      JSON.stringify({ '/s': { numbers: [2], active: 2 } }),
    );
    closeTerminals('/s');
    expect(host('/s').params('terminal.close')).toEqual([{ id: ids }]);
    expect(localStorage.getItem('cerebro.terminals')).toBe('{}');
    expect(shellsFor('/s')).not.toBe(shells);
  });
});

describe('Select In’s Terminal target', () => {
  it('opens a shell of the worktree in the file’s folder, kept between runs', async () => {
    let worktree: string | undefined = '/r/w';
    let showed = 0;
    const target = terminalTarget(
      () => worktree,
      () => showed++,
    );
    expect([target.id, target.label]).toEqual(['terminal', 'Terminal']);
    // Only in the desktop app, for a worktree of a project open.
    expect(target.can('/r/w/src/a.ts')).toBe(false);
    window.cerebro = bridge;
    expect(target.can('/r/w/src/a.ts')).toBe(true);
    worktree = '/elsewhere';
    expect(target.can('/r/w/src/a.ts')).toBe(false);
    worktree = undefined;
    expect(target.can('/r/w/src/a.ts')).toBe(false);
    worktree = '/r/w';
    await target.show('/r/w/src/a.ts');
    const shells = shellsFor('/r/w');
    expect([shells.numbers, shells.active, showed]).toEqual([[1, 2], 2, 1]);
    expect(await shown(shells.view(2)?.element as HTMLElement)).toMatchObject({
      key: 'shell:/r/w:2',
      cwd: '/r/w/src',
    });
    expect(new Shells('/r/w', () => undefined).view(2)).toBe(shells.view(2));
    // Its number's next tab starts in the worktree.
    shells.close(2);
    shells.add();
    expect(await shown(shells.view(2)?.element as HTMLElement)).toMatchObject({ cwd: '/r/w' });
    closeTerminals('/r/w');
  });
});
