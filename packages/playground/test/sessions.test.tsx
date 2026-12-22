import { render } from '@cerebro-ide/jsx';
import { userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatCommitDate } from '../src/dates.js';
import { projects, useProjects, workspace } from '../src/environments.js';
import { agentSessions, type Session } from '../src/agents.js';
import { AgentSessions, placeOf, sessionOf, sessionTab, setupSessions } from '../src/sessions.js';
import { FakeHost, project } from './fakes.js';

const session = (id: string, cwd: string, time: number, name = ''): Session => ({
  id,
  name,
  cwd,
  state: 'working',
  time,
});
let listed: Session[] = [session('a', '/r', 1000, 'Fix the bug')];
const host = new FakeHost({ 'sessions.list': () => listed });
const other = new FakeHost({
  'sessions.list': () => {
    throw new Error('gone');
  },
});
useProjects([
  project('/r', host, [
    { id: '/r', branch: 'main' },
    { id: '/r/.claude/worktrees/w', branch: 'worktree-w' },
  ]),
  project('/s', other, [{ id: '/s', branch: '' }]),
]);
workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });

let listener: ((project: string, method: string, params: unknown) => void) | undefined;
setupSessions((l) => {
  listener = l;
  return () => undefined;
});

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
});

const mount = (open: (id: string) => void = () => undefined) => {
  const box = document.createElement('div');
  box.style.height = '300px';
  document.body.append(box);
  const handle = render(() => <AgentSessions open={open} />, box);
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
});

describe('the Agent Sessions window', () => {
  it('lists the project’s sessions, the latest first, as they change', async () => {
    // Heard of before they're read: kept as heard.
    listed = [...listed, session('h', '/r', 500, 'Old')];
    listener?.('/r', 'sessions.changed', session('h', '/r', 900, 'Heard'));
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
    await expect
      .poll(() => failed.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the sessions failed');
    failed.mockRestore();
    // A project without a host has none to read.
    projects.set([...projects.get(), project('/t', undefined)]);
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

  it('takes the session’s name when it gets one, in every environment', () => {
    const env = workspace.get('/r');
    env.editor.open(sessionTab('t'));
    workspace.keep(sessionTab('t'), '/r');
    listener?.('/r', 'sessions.changed', session('t', '/r', 5000));
    expect(env.editor.activeGroup.tabs.find((t) => t.id === 'session:t')?.title).toBe(
      'New session',
    );
    listener?.('/r', 'sessions.changed', session('t', '/r', 6000, 'Named now'));
    expect(env.editor.activeGroup.tabs.find((t) => t.id === 'session:t')?.title).toBe('Named now');
    expect(workspace.kept.find((k) => k.tab.id === 'session:t')?.tab.title).toBe('Named now');
    env.editor.close(env.editor.activeGroup.id, 'session:t');
    agentSessions.delete('t');
  });

  it('opens from its row', async () => {
    const opened: string[] = [];
    const box = mount((id) => opened.push(id));
    await expect.poll(() => rows(box).length).toBeGreaterThan(0);
    await userEvent.dblClick(box.querySelector('.cerebro-tree-row[data-key="a"]') as Element);
    expect(opened).toEqual(['a']);
  });
});
