import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { agentArgs, agentStates } from '../src/agents.js';
import { useProjects } from '../src/environments.js';
import {
  agentTerminal,
  closeTerminals,
  endSession,
  runningAgent,
  sendPrompt,
  sessionRunning,
  sessionTerminal,
  Shells,
  setLastShellClosed,
  setTerminalKeys,
  setTerminalLinks,
  shellsFor,
  terminalTarget,
} from '../src/terminals.js';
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

describe('a prompt sent', () => {
  const written = () =>
    host('/r')
      .params('terminal.write')
      .map((params) => (params as { data: string }).data);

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

  it('goes to the Claude tool window’s agent while it runs', async () => {
    window.cerebro = bridge;
    expect(runningAgent('/r')).toBeUndefined();
    const view = agentTerminal('/r');
    // Not shown yet: it hasn't started.
    expect(runningAgent('/r')).toBeUndefined();
    await shown(view?.element as HTMLElement);
    const before = written().length;
    runningAgent('/r')?.('Do it');
    await expect.poll(() => written().slice(before)).toEqual(['Do it\r']);
    notify('/r', 'terminal.exit', { id: ids, exitCode: 0 });
    expect(runningAgent('/r')).toBeUndefined();
    closeTerminals('/r');
  });
});

describe('the agent’s terminal', () => {
  it('is only in the desktop app, for a worktree of a project open', () => {
    expect(agentTerminal('/r')).toBeUndefined();
    window.cerebro = bridge;
    expect(agentTerminal('/elsewhere')).toBeUndefined();
  });

  it('runs claude in the worktree, resuming its session, the same view each time', async () => {
    window.cerebro = bridge;
    localStorage.setItem('cerebro.agentSessions', JSON.stringify({ '/r/w': 's1' }));
    const view = agentTerminal('/r/w');
    expect(agentTerminal('/r/w')).toBe(view);
    expect(await shown(view?.element as HTMLElement)).toMatchObject({
      key: 'claude:/r/w',
      cwd: '/r/w',
      command: 'claude',
      args: ['--resume', 's1'],
      agent: true,
    });
    const id = ids;
    // Output of the same id from another project's host is that project's terminal's.
    notify('/s', 'terminal.data', { id, data: 'not mine' });
    notify('/r', 'terminal.data', { id, data: 'hello' });
    await expect.poll(() => view?.text()).toBe('started\nhello');
    agentStates.set('/r/w', 'working');
    notify('/s', 'terminal.exit', { id, exitCode: 1 });
    expect(agentStates.get('/r/w')).toBe('working');
    // A failed agent starts a new session next time.
    notify('/r', 'terminal.exit', { id, exitCode: 1 });
    expect(agentStates.has('/r/w')).toBe(false);
    expect(agentArgs('/r/w')).toEqual([]);
    closeTerminals('/r/w');
    expect(agentTerminal('/r/w')).not.toBe(view);
    closeTerminals('/r/w');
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
    const views = [agentTerminal('/r'), sessionTerminal('ln', '/r'), sessionTerminal('lm', '/r')];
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
    const view = agentTerminal('/r') as NonNullable<ReturnType<typeof agentTerminal>>;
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
    closeTerminals('/r');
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
