import { render } from '@cerebro-ide/jsx';
import { userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compareTab } from '../src/compare-branches.js';
import { formatCommitDate } from '../src/dates.js';
import { projects, useProjects, workspace, type ProjectState } from '../src/environments.js';
import { agentSessions, sessionGroups, sessionOf, type Session } from '../src/agents.js';
import {
  addGroup,
  AgentBadge,
  AgentSessions,
  byStatus,
  followSession,
  groupNamed,
  moveGroup,
  placeInTab,
  placeOf,
  removeGroup,
  renameGroup,
  renameSession,
  selectedGroup,
  sessionsRead,
  sessionTab,
  setSessionGroup,
  setupFollow,
  setupSessions,
  tabTip,
  turnsKept,
  tabTitle,
  toggleByStatus,
  toggleFollow,
  unseen,
  written,
} from '../src/sessions.js';
import { allDiffsTab, boardTab, diffTab, revisionTab } from '../src/tab-ids.js';
import type { Tab } from '@cerebro-ide/layout';
import { FakeHost, project } from './fakes.js';

const session = (id: string, cwd: string, time: number, name = ''): Session => ({
  id,
  name,
  cwd,
  state: 'working',
  time,
});
/** The host's answer waits until it's `answered`. */
let answered: () => void = () => undefined;
const reading = new Promise<void>((resolve) => {
  answered = resolve;
});
let listed: Session[] = [session('a', '/r', 1000, 'Fix the bug')];
/** Each session's prompts, as its host reads them from its transcript. */
const prompted: Record<string, { id: string; text: string; time: number }[]> = {};
const host = new FakeHost({
  'sessions.list': () => reading.then(() => listed),
  'groups.list': () => [],
  'groups.add': (params: { name: string }) => ({ id: 'new', name: params.name }),
  'groups.rename': () => null,
  'groups.remove': () => null,
  'groups.move': () => null,
  'sessions.prompts': (params: { id: string }) => prompted[params.id] ?? [],
  'sessions.group': () => null,
});
const other = new FakeHost({ 'sessions.list': () => [], 'groups.list': () => [] });
useProjects([
  project('/r', host, [
    { id: '/r', branch: 'main' },
    { id: '/r/.claude/worktrees/w', branch: 'worktree-w' },
  ]),
  project('/s', other, [{ id: '/s', branch: '' }]),
  project('/t', undefined),
]);
workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });

let listener: ((project: string, method: string, params: unknown) => void) | undefined;
/** The projects told their sessions moved. */
const moved: string[] = [];
/** The sessions that called for attention, and why. */
const calls: string[] = [];
/** The sessions that turned to need input or to be done, whatever shows. */
const turned: string[] = [];
setupSessions(
  (l) => {
    listener = l;
    return () => undefined;
  },
  {
    moved: (project) => moved.push(project),
    calls: (session) => calls.push(`${session.id} ${session.state}`),
    turned: (session) => turned.push(`${session.project} ${session.id} ${session.state}`),
    running: (id) => id !== 'untabbed',
  },
);

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
});

const mount = (
  open: (id: string, prompt?: string) => void = () => undefined,
  menu: (event: MouseEvent, ids: readonly string[]) => void = () => undefined,
  groupMenu: (event: MouseEvent, group: string) => void = () => undefined,
) => {
  const box = document.createElement('div');
  box.style.height = '300px';
  document.body.append(box);
  const handle = render(() => <AgentSessions open={open} menu={menu} groupMenu={groupMenu} />, box);
  dispose = () => {
    handle.dispose();
    box.remove();
  };
  return box;
};
const rows = (box: HTMLElement) =>
  [...box.querySelectorAll('.cerebro-tree-row')].map((row) =>
    [
      row.querySelector('.playground-agent')?.getAttribute('aria-label'),
      ...[...row.querySelectorAll('[class^="playground-sessions__"]')].map((e) => e.textContent),
    ].join('|'),
  );

describe('where a session works', () => {
  it('is its worktree and branch, else its folder', () => {
    expect(placeOf(session('x', '/r/src', 0))).toBe('r · main');
    expect(placeOf(session('x', '/r/.claude/worktrees/w', 0))).toBe('w · worktree-w');
    expect(placeOf(session('x', '/s', 0))).toBe('s');
    expect(placeOf(session('x', '/elsewhere/t', 0))).toBe('t');
  });

  it('is said in its tab as Settings say, by default only of another worktree', () => {
    const inTab = (cwd: string, at: string) =>
      (['elsewhere', 'worktree', 'branch', 'both', 'none'] as const).map((shows) =>
        placeInTab(session('x', cwd, 0), shows, at),
      );
    expect(inTab('/r/src', '/r')).toEqual([undefined, 'r', 'main', 'r · main', undefined]);
    const w = '/r/.claude/worktrees/w';
    expect(inTab(w, '/r')).toEqual(['w', 'w', 'worktree-w', 'w · worktree-w', undefined]);
    expect(inTab('/elsewhere/t', '/r')).toEqual(['t', 't', 't', 't', undefined]);
  });
});

describe('a tab’s tooltip', () => {
  it('says what it shows, never its id', () => {
    agentSessions.set('x', { ...session('x', '/r/src', 0, 'Named'), project: '/r' });
    expect(tabTip(sessionTab('x'))).toBe('Named\nr · main');
    expect(tabTip(sessionTab('unheard'))).toBe('New session');
    agentSessions.delete('x');
    expect(tabTip(revisionTab('src/a.ts', 'c0ffee'))).toBe('src/a.ts (c0ffee)');
    expect(tabTip(diffTab('src/a.ts'))).toBe('src/a.ts');
    expect(tabTip(diffTab('src/a.ts', { from: 'c0ffee' }))).toBe('src/a.ts');
    const files = diffTab('/r/src/a.ts', { from: 'file:/r/src/b.ts' });
    expect(tabTip(files)).toBe(files.title);
    expect(tabTip(compareTab('main', 'x'))).toBe('Compare: x and main');
    expect(tabTip(allDiffsTab())).toBe('Uncommitted Changes');
    expect(tabTip(boardTab('/r'))).toBe('Board');
    expect(tabTip({ id: '/r/a.ts', title: 'a.ts' })).toBe('/r/a.ts');
  });
});

describe('the Agent Sessions window', () => {
  it('lists the project’s sessions, the latest first, as they change', async () => {
    // Heard of before they're read: kept as heard.
    listed = [...listed, session('h', '/r', 500, 'Old')];
    listener?.('/r', 'sessions.changed', session('h', '/r', 900, 'Heard'));
    // So are its groups.
    listener?.('/r', 'groups.changed', []);
    // A transcript written, counted.
    listener?.('/r', 'sessions.transcript', { id: 'h' });
    listener?.('/r', 'sessions.transcript', { id: 'h' });
    listener?.('/r', 'sessions.turned', { id: 'h' });
    listener?.('/r', 'sessions.turned', { id: 'h' });
    expect(turnsKept.get('h')).toBe(2);
    expect(written.get('h')).toBe(2);
    // A tab of its project's waits for them; another's, or one's without a host, doesn't.
    await expect.poll(() => sessionsRead('/s')).toBe(true);
    expect(['/r', '/t'].map(sessionsRead)).toEqual([false, true]);
    answered();
    await expect.poll(() => sessionsRead('/r')).toBe(true);
    const box = mount();
    await expect
      .poll(() => rows(box))
      .toEqual([
        `Claude is working|Fix the bug|r · main|${formatCommitDate(1000)}`,
        `Claude is working|Heard|r · main|${formatCommitDate(900)}`,
      ]);
    expect(box.querySelector('.playground-code__note')).toBeNull();
    // Heard of: a new one first, and one moved into a worktree.
    listener?.('/r', 'sessions.changed', session('b', '/r', 3000));
    listener?.('/r', 'sessions.changed', {
      ...session('a', '/r/.claude/worktrees/w', 2000, 'Fix the bug'),
      state: 'waiting',
    });
    // One that moved has its project's worktrees read again; not one heard of for the first time.
    expect(moved).toEqual(['/r']);
    // Another project's, and another notification: not here.
    listener?.('/s', 'sessions.changed', session('c', '/s', 4000));
    listener?.('/r', 'agent.status', {});
    await expect
      .poll(() => rows(box))
      .toEqual([
        `Claude is working|New session|r · main|${formatCommitDate(3000)}`,
        `Claude is waiting for you|Fix the bug|w · worktree-w|${formatCommitDate(2000)}`,
        `Claude is working|Heard|r · main|${formatCommitDate(900)}`,
      ]);
    // Asked for once: those heard of since stay.
    listed = [];
    dispose?.();
    const again = mount();
    await expect.poll(() => rows(again)).toHaveLength(3);
    expect(host.params('sessions.list')).toHaveLength(1);
  });

  it('says there are none, and why it couldn’t read them', async () => {
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    agentSessions.delete('c');
    workspace.openOrActivate({ id: '/s', name: 's', branch: '' });
    const box = mount();
    await expect
      .poll(() => box.querySelector('.playground-code__note')?.textContent)
      .toBe('No sessions yet');
    const failing = new FakeHost({
      'sessions.list': () => {
        throw new Error('gone');
      },
    });
    projects.set([...projects.get(), project('/u', failing)]);
    await expect
      .poll(() => failed.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the sessions failed');
    // Its tabs show all the same.
    expect(sessionsRead('/u')).toBe(true);
    failed.mockRestore();
    // A project without a host has none to read.
    workspace.openOrActivate({ id: '/t', name: 't', branch: 'main' });
    await expect.poll(() => rows(box)).toEqual([]);
    workspace.activate('/r');
  });
});

describe('a session’s row', () => {
  it('cuts where it works short before its name, and keeps its dot', async () => {
    listener?.('/r', 'sessions.changed', session('long', '/r/.claude/worktrees/w', 9000, 'Named'));
    const box = mount();
    box.style.width = '270px';
    const row = () => box.querySelector('.cerebro-tree-row[data-key="long"]');
    await expect.poll(row).not.toBeNull();
    const width = (part: string) =>
      (row()?.querySelector(part) as HTMLElement).getBoundingClientRect().width;
    // Measured without the rules: the name was 0 pixels wide (the dot too, 50 pixels narrower).
    expect(width('.playground-agent')).toBeGreaterThan(0);
    // The name whole (a width in fractions of a pixel, the text's in whole ones).
    expect(
      (row()?.querySelector('.playground-sessions__name') as HTMLElement).scrollWidth,
    ).toBeLessThanOrEqual(Math.ceil(width('.playground-sessions__name')));
    expect(width('.playground-sessions__place')).toBeLessThan(
      (row()?.querySelector('.playground-sessions__place') as HTMLElement).scrollWidth,
    );
    // Not shown when it's gone: nothing removes a session yet.
    dispose?.();
    dispose = undefined;
    agentSessions.delete('long');
  });
});

describe('a session’s tab', () => {
  it('is known by its id, and named as the session, once it has a name', () => {
    expect(sessionTab('a')).toEqual({ id: 'session:a', title: 'Fix the bug' });
    expect(sessionTab('none')).toEqual({ id: 'session:none', title: 'New session' });
    expect(sessionOf('session:a')).toBe('a');
    expect(sessionOf('/r/a.ts')).toBeUndefined();
  });

  it('takes the session’s name when it gets one, the same tab kept', () => {
    const env = workspace.get('/r');
    env.editor.open(sessionTab('t'));
    const tab = () => env.editor.activeGroup.tabs.find((t) => t.id === 'session:t') as Tab;
    const opened = tab();
    listener?.('/r', 'sessions.changed', session('t', '/r', 5000));
    expect(tabTitle(tab())).toBe('New session');
    listener?.('/r', 'sessions.changed', session('t', '/r', 6000, 'Named now'));
    expect(tabTitle(tab())).toBe('Named now');
    // The same tab, so its content (a Chat, a half-typed prompt) is kept.
    expect(tab()).toBe(opened);
    expect(tabTitle({ id: '/r/a.ts', title: 'a.ts' })).toBe('a.ts');
    env.editor.close(env.editor.activeGroup.id, 'session:t');
    agentSessions.delete('t');
  });

  it('counts a session’s background tasks running after its name', async () => {
    const box = mount();
    const row = () => box.querySelector('.cerebro-tree-row[data-key="b"]') as HTMLElement;
    const count = () => row().querySelector('.playground-tasks');
    await expect.poll(row).not.toBeNull();
    expect(count()).toBeNull();
    const before = agentSessions.get('b') as Session & { project: string };
    agentSessions.set('b', { ...before, tasks: ['t1'] });
    await expect.poll(() => count()?.textContent).toBe('1');
    expect(count()?.getAttribute('aria-label')).toBe('1 background task running');
    agentSessions.set('b', { ...before, tasks: ['t1', 't2', 't3'] });
    await expect.poll(() => count()?.getAttribute('title')).toBe('3 background tasks running');
    agentSessions.set('b', before);
    await expect.poll(count).toBeNull();
  });

  it('opens from its row, which has a menu', async () => {
    const opened: string[] = [];
    const menus: (readonly string[])[] = [];
    const box = mount(
      (id) => opened.push(id),
      (_event, ids) => menus.push(ids),
    );
    await expect.poll(() => rows(box).length).toBeGreaterThan(0);
    const row = box.querySelector('.cerebro-tree-row[data-key="a"]') as Element;
    await userEvent.dblClick(row);
    expect(opened).toEqual(['a']);
    await userEvent.click(row, { button: 'right' });
    expect(menus).toEqual([['a']]);
    // Of every session selected.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(box.querySelector('.cerebro-tree-row[data-key="b"]') as Element);
    await userEvent.keyboard('{/Control}');
    await userEvent.click(row, { button: 'right' });
    expect([...(menus[1] ?? [])].sort()).toEqual(['a', 'b']);
  });

  it('is renamed through its host', async () => {
    host.answers['sessions.rename'] = () => null;
    await renameSession('a', 'Mine');
    expect(host.params('sessions.rename')).toEqual([{ id: 'a', name: 'Mine' }]);
  });
});

describe('Follow Session', () => {
  it('takes the window to the worktree of the session whose tab shows, and with it as it moves', () => {
    expect(followSession.get()).toBe(true);
    const opened: string[] = [];
    setupFollow((id) => {
      opened.push(id);
      workspace.openOrActivate({ id, name: id, branch: '' });
    });
    const w = '/r/.claude/worktrees/w';
    workspace.activate('/r');
    listener?.('/r', 'sessions.changed', session('f', w, 7000, 'Follow me'));
    const tab = sessionTab('f');
    workspace.get('/r').editor.open(tab);
    workspace.keep(tab, '/r');
    expect(workspace.activeId).toBe(w);
    expect(opened).toEqual([w]);
    // Shown there too.
    expect(workspace.get(w).editor.activeGroup.active).toBe(tab.id);
    // It moves: the window with it.
    listener?.('/r', 'sessions.changed', session('f', '/r', 7100, 'Follow me'));
    expect(workspace.activeId).toBe('/r');
    expect(workspace.get('/r').editor.activeGroup.active).toBe(tab.id);
    // Into a worktree it made: there once it's known, the window after it.
    const made = '/r/.claude/worktrees/made';
    listener?.('/r', 'sessions.changed', session('f', made, 7150, 'Follow me'));
    expect(workspace.activeId).toBe('/r');
    const r = projects.get()[0] as ProjectState;
    r.worktrees.set([...r.worktrees.get(), { id: made, name: 'made', branch: 'worktree-made' }]);
    expect(workspace.activeId).toBe(made);
    workspace.activate('/r');
    workspace.close(made);
    r.worktrees.set(r.worktrees.get().filter((x) => x.id !== made));
    listener?.('/r', 'sessions.changed', session('f', '/r', 7160, 'Follow me'));
    expect(workspace.activeId).toBe('/r');
    // Somewhere no worktree is: nowhere to go.
    listener?.('/r', 'sessions.changed', session('f', '/elsewhere', 7200, 'Follow me'));
    expect(workspace.activeId).toBe('/r');
    // Off: nothing switches, and it's kept off.
    toggleFollow();
    expect(localStorage.getItem('cerebro.sessions.follow')).toBe('false');
    listener?.('/r', 'sessions.changed', session('f', w, 7300, 'Follow me'));
    expect(workspace.activeId).toBe('/r');
    // On again: it follows at once; a tab no longer kept opens there.
    workspace.release(tab.id);
    toggleFollow();
    expect(localStorage.getItem('cerebro.sessions.follow')).toBe('true');
    expect(workspace.activeId).toBe(w);
    expect(workspace.get(w).editor.activeGroup.active).toBe(tab.id);
    // Back where its tab still shows, released: switching worktrees doesn't send the window back.
    workspace.activate('/r');
    expect(workspace.activeId).toBe('/r');
    // Chosen again, after another tab: it follows.
    const editor = workspace.get('/r').editor;
    editor.open({ id: '/r/a.ts', title: 'a.ts' });
    expect(workspace.activeId).toBe('/r');
    editor.activate(editor.activeGroup.id, tab.id);
    expect(workspace.activeId).toBe(w);
    workspace.activate('/r');
    editor.close(editor.activeGroup.id, tab.id);
    editor.close(editor.activeGroup.id, '/r/a.ts');
    workspace.close(w);
    agentSessions.delete('f');
    toggleFollow();
  });
});

describe('a worktree’s tab', () => {
  it('has a dot for the sessions working there: one needs input, else one works, else one is done unseen', () => {
    const saved = [...agentSessions.entries()];
    agentSessions.clear();
    const w = '/r/.claude/worktrees/w';
    const handle = render(() => <AgentBadge worktree={w} />, document.body);
    const dot = () => document.querySelector('.playground-agent');
    const states: (string | null | undefined)[] = [];
    const set = (id: string, cwd: string, state: Session['state']) => {
      agentSessions.set(id, { ...session(id, cwd, 1), state, project: '/r' });
      states.push(dot()?.getAttribute('aria-label'));
    };
    // The main worktree's isn't its; one done was seen.
    set('b1', '/r', 'waiting');
    set('b2', w, 'done');
    unseen.add('b2');
    set('b3', `${w}/src`, 'working');
    set('b4', w, 'waiting');
    set('b4', w, 'done');
    set('b3', `${w}/src`, 'done');
    expect(states).toEqual([
      undefined,
      undefined,
      'Claude is working',
      'Claude is waiting for you',
      'Claude is working',
      'Claude is done',
    ]);
    unseen.delete('b2');
    expect(dot()).toBeNull();
    handle.dispose();
    agentSessions.clear();
    for (const [id, s] of saved) agentSessions.set(id, s);
  });
});

describe('a session that calls for attention', () => {
  it('says so when it needs input or finishes while its tab doesn’t show; done, it stays unseen until it shows', async () => {
    calls.length = 0;
    turned.length = 0;
    workspace.activate('/r');
    listener?.('/r', 'sessions.changed', session('i', '/r', 8000, 'Ind'));
    // Working: nothing to say.
    expect(calls).toEqual([]);
    listener?.('/r', 'sessions.changed', { ...session('i', '/r', 8100, 'Ind'), state: 'waiting' });
    // The same again: said once.
    listener?.('/r', 'sessions.changed', { ...session('i', '/r', 8150, 'Ind'), state: 'waiting' });
    listener?.('/r', 'sessions.changed', { ...session('i', '/r', 8200, 'Ind'), state: 'done' });
    expect(calls).toEqual(['i waiting', 'i done']);
    // One without a tab of its own (run elsewhere): its worktree's tab says so.
    listener?.('/r', 'sessions.changed', session('untabbed', '/r', 8250));
    listener?.('/r', 'sessions.changed', { ...session('untabbed', '/r', 8260), state: 'done' });
    expect(calls).toHaveLength(2);
    expect(unseen.has('untabbed')).toBe(false);
    expect(turned).toEqual(['/r i waiting', '/r i done', '/r untabbed done']);
    agentSessions.delete('untabbed');
    // First heard of as it ends: never at work.
    listener?.('/r', 'sessions.changed', { ...session('untabbed', '/r', 8270), state: 'done' });
    expect(turned).toHaveLength(3);
    agentSessions.delete('untabbed');
    expect(unseen.has('i')).toBe(true);
    // Its row in bold.
    const box = mount();
    await expect
      .poll(() =>
        box
          .querySelector('.cerebro-tree-row[data-key="i"] .playground-sessions__name')
          ?.classList.contains('playground-sessions__name--unseen'),
      )
      .toBe(true);
    // Seen once its tab shows; while it shows, nothing is said.
    const env = workspace.get('/r');
    env.editor.open(sessionTab('i'));
    expect(unseen.has('i')).toBe(false);
    listener?.('/r', 'sessions.changed', { ...session('i', '/r', 8300, 'Ind'), state: 'waiting' });
    expect(calls).toHaveLength(2);
    env.editor.close(env.editor.activeGroup.id, sessionTab('i').id);
    dispose?.();
    dispose = undefined;
    agentSessions.delete('i');
  });
});

describe('Group by Status', () => {
  it('groups the sessions under their status, what needs you first, each group open until closed', async () => {
    const saved = [...agentSessions.entries()];
    agentSessions.clear();
    workspace.activate('/r');
    const add = (id: string, state: Session['state'], time: number) =>
      agentSessions.set(id, { ...session(id, '/r', time, id), state, project: '/r' });
    add('w1', 'working', 3);
    add('d1', 'done', 2);
    add('n1', 'waiting', 1);
    const menus: string[] = [];
    const box = mount(undefined, (_event, ids) => menus.push(...ids));
    const names = () => rows(box).map((r) => r.split('|')[1]);
    await expect.poll(names).toEqual(['w1', 'd1', 'n1']);
    expect(byStatus.get()).toBe(false);
    toggleByStatus();
    expect(localStorage.getItem('cerebro.sessions.byStatus')).toBe('true');
    await expect.poll(names).toEqual(['Needs Input', 'n1', 'Working', 'w1', 'Done', 'd1']);
    expect(rows(box)[0]).toBe('|Needs Input|1');
    // As one's status changes, it moves; a group left empty goes.
    add('n1', 'working', 1);
    await expect.poll(names).toEqual(['Working', 'w1', 'n1', 'Done', 'd1']);
    expect(rows(box)[0]).toBe('|Working|2');
    // A group has no menu; a session in it has.
    const group = box.querySelector('.cerebro-tree-row[data-key="status:working"]') as Element;
    await userEvent.click(group, { button: 'right' });
    await userEvent.click(box.querySelector('.cerebro-tree-row[data-key="w1"]') as Element, {
      button: 'right',
    });
    expect(menus).toEqual(['w1']);
    // Closed, its sessions don't show.
    await userEvent.click(group);
    await userEvent.keyboard('{ArrowLeft}');
    await expect.poll(names).toEqual(['Working', 'Done', 'd1']);
    // Turned off, the sessions without groups.
    toggleByStatus();
    await expect.poll(names).toEqual(['w1', 'd1', 'n1']);
    dispose?.();
    dispose = undefined;
    agentSessions.clear();
    for (const [id, s] of saved) agentSessions.set(id, s);
  });
});

describe('the user’s groups', () => {
  it('are read with the sessions, and changed through the host', async () => {
    workspace.activate('/r');
    const box = mount();
    expect(sessionGroups.get('/r')).toEqual([]);
    await expect.poll(() => host.params('groups.list')).toHaveLength(1);
    listener?.('/r', 'groups.changed', [{ id: 'g0', name: 'Kept' }]);
    expect(groupNamed('g0')?.name).toBe('Kept');
    expect(groupNamed('none')).toBeUndefined();
    expect(await addGroup('A')).toEqual({ id: 'new', name: 'A' });
    await renameGroup('new', 'B');
    await removeGroup('new');
    await moveGroup('g0', 0);
    expect(host.params('groups.move')).toEqual([{ id: 'g0', index: 0 }]);
    await setSessionGroup('a', 'g0');
    await setSessionGroup('a', undefined);
    expect(host.params('groups.add')).toEqual([{ name: 'A' }]);
    expect(host.params('groups.rename')).toEqual([{ id: 'new', name: 'B' }]);
    expect(host.params('groups.remove')).toEqual([{ id: 'new' }]);
    expect(host.params('sessions.group')).toEqual([
      { id: 'a', group: 'g0' },
      { id: 'a', group: null },
    ]);
    box.remove();
  });

  it('come first, each with its sessions and their count, the sessions in none after them', async () => {
    const saved = [...agentSessions.entries()];
    agentSessions.clear();
    workspace.activate('/r');
    const add = (id: string, state: Session['state'], time: number, group?: string) =>
      agentSessions.set(id, {
        ...session(id, '/r', time, id),
        state,
        project: '/r',
        ...(group === undefined ? {} : { group }),
      });
    listener?.('/r', 'groups.changed', [
      { id: 'g1', name: 'Front' },
      { id: 'g2', name: 'Empty' },
    ]);
    add('a1', 'working', 4, 'g1');
    add('a2', 'done', 3, 'g1');
    add('b1', 'waiting', 2);
    const menus: string[] = [];
    const box = mount(
      undefined,
      (_event, ids) => menus.push(`session ${ids.join()}`),
      (_event, id) => menus.push(`group ${id}`),
    );
    const names = () => rows(box).map((r) => r.split('|')[1]);
    await expect.poll(names).toEqual(['Front', 'a1', 'a2', 'Empty', 'b1']);
    expect(rows(box)[0]).toBe('|Front|2');
    expect(rows(box)[3]).toBe('|Empty|0');
    // Grouped by status: within each group, as IntelliJ's Group By within its changelists.
    toggleByStatus();
    await expect
      .poll(names)
      .toEqual(['Front', 'Working', 'a1', 'Done', 'a2', 'Empty', 'Needs Input', 'b1']);
    const row = (key: string) =>
      box.querySelector(`.cerebro-tree-row[data-key="${key}"]`) as HTMLElement;
    // Selected, a group is where New Session starts; so is one a selected session or status is in.
    await userEvent.click(row('group:g2'));
    await expect.poll(() => selectedGroup.get()).toBe('g2');
    await userEvent.click(row('a1'));
    await expect.poll(() => selectedGroup.get()).toBe('g1');
    await userEvent.click(row('status:done:g1'));
    await expect.poll(() => selectedGroup.get()).toBe('g1');
    await userEvent.click(row('status:waiting'));
    await expect.poll(() => selectedGroup.get()).toBeUndefined();
    await userEvent.click(row('b1'));
    await expect.poll(() => selectedGroup.get()).toBeUndefined();
    // Menus: a group's, a session's; a status has none.
    await userEvent.click(row('group:g1'), { button: 'right' });
    await userEvent.click(row('status:working:g1'), { button: 'right' });
    await userEvent.click(row('a2'), { button: 'right' });
    expect(menus).toEqual(['group g1', 'session a2']);
    // Closed, a group stays closed as its sessions change.
    await userEvent.click(row('group:g1'));
    await userEvent.keyboard('{ArrowLeft}');
    add('a3', 'working', 5, 'g1');
    await expect.poll(names).toEqual(['Front', 'Empty', 'Needs Input', 'b1']);
    // A new group: open.
    listener?.('/r', 'groups.changed', [
      { id: 'g1', name: 'Front' },
      { id: 'g2', name: 'Empty' },
      { id: 'g3', name: 'Later' },
    ]);
    add('c1', 'done', 1, 'g3');
    await expect
      .poll(names)
      .toEqual(['Front', 'Empty', 'Later', 'Done', 'c1', 'Needs Input', 'b1']);
    toggleByStatus();
    dispose?.();
    expect(selectedGroup.get()).toBeUndefined();
    // Without sessions, groups still show; no words for none.
    agentSessions.clear();
    const empty = mount();
    await expect
      .poll(() => rows(empty).map((r) => r.split('|')[1]))
      .toEqual(['Front', 'Empty', 'Later']);
    expect(empty.querySelector('.playground-code__note')).toBeNull();
    dispose?.();
    // A project without a host (the browser): none.
    workspace.openOrActivate({ id: '/t', name: 't', branch: 'main' });
    const none = mount();
    await expect.poll(() => sessionGroups.get('/t')).toEqual([]);
    expect(none.querySelector('.playground-code__note')?.textContent).toBe('No sessions yet');
    dispose?.();
    dispose = undefined;
    workspace.activate('/r');
    sessionGroups.set('/r', []);
    for (const [id, s] of saved) agentSessions.set(id, s);
  });
});

describe('dragging in the Agent Sessions window', () => {
  it('moves sessions into a group and out, and a group among the others', async () => {
    const saved = [...agentSessions.entries()];
    agentSessions.clear();
    workspace.activate('/r');
    const add = (id: string, time: number, group?: string) =>
      agentSessions.set(id, {
        ...session(id, '/r', time, id),
        project: '/r',
        ...(group === undefined ? {} : { group }),
      });
    listener?.('/r', 'groups.changed', [
      { id: 'g1', name: 'Front' },
      { id: 'g2', name: 'Back' },
    ]);
    add('a1', 3, 'g1');
    add('b1', 2);
    add('b2', 1);
    const box = mount();
    const row = (key: string) =>
      box.querySelector(`.cerebro-tree-row[data-key="${key}"]`) as HTMLElement;
    await expect
      .poll(() => rows(box).map((r) => r.split('|')[1]))
      .toEqual(['Front', 'a1', 'Back', 'b1', 'b2']);
    const grouped = () => host.params('sessions.group');
    const moved = () => host.params('groups.move');
    const before = grouped().length;
    const drag = (from: string, to: Element, y = 12) =>
      userEvent.dragAndDrop(row(from), to, { targetPosition: { x: 60, y } });
    // Onto a group: into it; onto a session in none, or below the rows: out of all.
    await drag('b1', row('group:g1'));
    await drag('a1', row('b2'));
    await drag('a1', box.querySelector('.cerebro-tree') as Element, 250);
    // Where it is already: nothing.
    await drag('a1', row('group:g1'));
    await drag('b2', row('b1'));
    expect(grouped().slice(before)).toEqual([
      { id: 'b1', group: 'g1' },
      { id: 'a1', group: null },
      { id: 'a1', group: null },
    ]);
    // A group before or after another; not into one, onto itself, or onto a session.
    await drag('group:g2', row('group:g1'), 3);
    await drag('group:g1', row('group:g2'), 21);
    await drag('group:g1', row('group:g2'));
    await drag('group:g1', row('group:g1'), 3);
    await drag('group:g1', row('b1'), 3);
    expect(moved().slice(-2)).toEqual([
      { id: 'g2', index: 0 },
      { id: 'g1', index: 1 },
    ]);
    expect(moved()).toHaveLength(3);
    // A group with a session, or with another group: nowhere.
    await userEvent.click(row('a1'));
    await userEvent.click(row('group:g2'), { modifiers: ['Control'] });
    await drag('a1', row('b1'));
    await userEvent.click(row('group:g1'));
    await userEvent.click(row('group:g2'), { modifiers: ['Control'] });
    await drag('group:g1', row('group:g2'), 3);
    expect(grouped()).toHaveLength(before + 3);
    expect(moved()).toHaveLength(3);
    // A status can't be dragged.
    toggleByStatus();
    await expect.poll(() => row('status:working')).not.toBeNull();
    expect(row('status:working').draggable).toBe(false);
    toggleByStatus();
    dispose?.();
    dispose = undefined;
    sessionGroups.set('/r', []);
    agentSessions.clear();
    for (const [id, s] of saved) agentSessions.set(id, s);
  });
});

describe('a session’s prompts', () => {
  it('show under it, expanded, read again as it changes; a prompt opens its session', async () => {
    const saved = [...agentSessions.entries()];
    agentSessions.clear();
    workspace.activate('/r');
    listener?.('/r', 'groups.changed', [{ id: 'g1', name: 'Front' }]);
    agentSessions.set('p', { ...session('p', '/r', 2, 'Asked'), project: '/r', group: 'g1' });
    agentSessions.set('q', { ...session('q', '/r', 1, 'Other'), project: '/r' });
    prompted['p'] = [{ id: 'u1', text: 'Fix the bug\nin a.ts', time: 5000 }];
    const opened: string[] = [];
    const menus: string[] = [];
    const box = mount(
      (id, at) => opened.push(at === undefined ? id : `${id} at ${at}`),
      (_event, ids) => menus.push(...ids),
    );
    const row = (key: string) =>
      box.querySelector(`.cerebro-tree-row[data-key="${key}"]`) as HTMLElement;
    const names = () => rows(box).map((r) => r.split('|')[1]);
    await expect.poll(names).toEqual(['Front', 'Asked', 'Other']);
    // A double click opens a session, not expanding it; its arrow expands it.
    await userEvent.dblClick(row('p'));
    expect(opened).toEqual(['p']);
    await userEvent.click(row('p').querySelector('.cerebro-tree-row__arrow') as Element);
    await expect.poll(names).toEqual(['Front', 'Asked', 'Fix the bug', 'Other']);
    expect(rows(box)[2]).toBe(`|Fix the bug|${formatCommitDate(5000)}`);
    // A prompt opens its session there; it has no menu, can't be dragged, and is in its session's
    // group.
    const prompt = 'prompt:p:u1';
    await userEvent.dblClick(row(prompt));
    expect(opened).toEqual(['p', 'p at u1']);
    await userEvent.click(row(prompt), { button: 'right' });
    expect(menus).toEqual([]);
    expect(row(prompt).draggable).toBe(false);
    await expect.poll(() => selectedGroup.get()).toBe('g1');
    // A new prompt: read again as the session changes.
    prompted['p'] = [...(prompted['p'] ?? []), { id: 'u2', text: 'Then this', time: 6000 }];
    listener?.('/r', 'sessions.changed', { ...session('p', '/r', 3, 'Asked'), group: 'g1' });
    await expect.poll(names).toEqual(['Front', 'Asked', 'Fix the bug', 'Then this', 'Other']);
    // None yet: nothing under it.
    await userEvent.click(row('q').querySelector('.cerebro-tree-row__arrow') as Element);
    await expect.poll(() => row('q').getAttribute('aria-expanded')).toBe('true');
    expect(names()).toEqual(['Front', 'Asked', 'Fix the bug', 'Then this', 'Other']);
    expect(host.params('sessions.prompts')).toContainEqual({ id: 'q' });
    dispose?.();
    // A session whose project has no host: none.
    workspace.openOrActivate({ id: '/t', name: 't', branch: 'main' });
    agentSessions.set('t1', { ...session('t1', '/t', 1, 'Here'), project: '/t' });
    const none = mount();
    const there = () => none.querySelector('.cerebro-tree-row[data-key="t1"]') as HTMLElement;
    await expect.poll(there).not.toBeNull();
    await userEvent.click(there().querySelector('.cerebro-tree-row__arrow') as Element);
    await expect.poll(() => there().getAttribute('aria-expanded')).toBe('true');
    expect(rows(none)).toHaveLength(1);
    dispose?.();
    dispose = undefined;
    workspace.activate('/r');
    sessionGroups.set('/r', []);
    agentSessions.clear();
    for (const [id, s] of saved) agentSessions.set(id, s);
  });
});
