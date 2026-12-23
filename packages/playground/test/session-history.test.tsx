import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { agentSessions } from '../src/agents.js';
import { viewOf } from '../src/chat.js';
import { projects, useProjects, type ProjectState } from '../src/environments.js';
import { sessionHistory, showPast, showPrompt } from '../src/session-history.js';
import { closeAll, FakeHost, popupItems, project } from './fakes.js';

const past = (id: string, cwd: string, more: object = {}) => ({
  id,
  name: `Session ${id}`,
  cwd,
  time: new Date(2020, 0, 2, 3, 4).getTime(),
  ...more,
});
type Asked = { query: string; within?: string[] };
let found: (asked: Asked) => unknown = () => [];
/** The project a folder's in, as the host tells it: none when it's gone. */
let projectOf: string | null = null;
const host = new FakeHost({
  'sessions.history': (asked: Asked) => found(asked),
  'sessions.project': () => projectOf,
  'sessions.prompts': () => [
    { id: 'p1', text: 'Fix it all', time: 10 },
    { id: 'p2', text: 'Fix it again', time: 20 },
    { id: 'p3', text: 'Fix it at last', time: 30 },
  ],
  'sessions.adopt': ({ id }: { id: string }) =>
    id === 'deleted' ? null : { id, name: `Session ${id}`, cwd: '/r', state: 'done', time: 1 },
});
const calls: unknown[][] = [];
const shown: string[] = [];
const go = (id: string) => shown.push(id);

beforeEach(() => {
  useProjects([
    project('/r', host, [
      { id: '/r', branch: 'main' },
      { id: '/r-two', branch: 'two' },
    ]),
  ]);
  host.asked.length = 0;
  calls.length = 0;
  shown.length = 0;
  projectOf = null;
  window.cerebro = {
    project: {
      open: (...args: unknown[]) => {
        calls.push(['open', ...args]);
        return Promise.resolve();
      },
    },
    sessions: {
      show: (...args: unknown[]) => {
        calls.push(['show', ...args]);
        return Promise.resolve();
      },
    },
  } as unknown as NonNullable<Window['cerebro']>;
});

afterEach(async () => {
  await closeAll();
  delete window.cerebro;
  agentSessions.clear();
});

const details = () =>
  [...document.querySelectorAll('.cerebro-popup-item__detail')].map((d) => d.textContent);

describe('Session History', () => {
  it('lists the project’s sessions, or all, and finds them by what was said', async () => {
    found = ({ query, within }) => {
      if (query !== '') {
        return [past('a', '/r', { said: { id: 'm1', text: 'the tooltip is late' } })];
      }
      const own = [past('a', '/r', { branch: 'main' }), past('b', '/r-two/src')];
      return within ? own : [...own, past('c', '/elsewhere/other')];
    };
    const done = sessionHistory(go);
    await expect.poll(popupItems).toEqual(['Session a', 'Session b']);
    expect(host.params('sessions.history')).toEqual([{ query: '', within: ['/r', '/r-two'] }]);
    expect(details()).toEqual(['r · main', 'r']);
    await userEvent.click(
      document.querySelector('.cerebro-popup input[type="checkbox"]') as Element,
    );
    await expect.poll(popupItems).toEqual(['Session a', 'Session b', 'Session c']);
    expect(details()[2]).toBe('other');
    expect(host.params('sessions.history')[1]).toEqual({ query: '' });
    // Typed in the field, which kept the focus.
    await userEvent.keyboard('tooltip');
    await expect.poll(popupItems).toEqual(['Session a']);
    expect(document.querySelector('.playground-history__said')?.textContent).toBe(
      'the tooltip is late',
    );
    await userEvent.keyboard('{Enter}');
    await done;
    expect(shown).toEqual(['a']);
    expect(viewOf('a')).toBe('chat');
    expect(agentSessions.get('a')).toMatchObject({ name: 'Session a', project: '/r' });
    expect(calls).toEqual([]);
  });

  it('shows the latest search’s sessions alone, and keeps them when one fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let first: (sessions: unknown) => void = () => undefined;
    found = ({ query }) => {
      if (query === '') {
        return new Promise((resolve) => {
          first = resolve;
        });
      }
      if (query === 'ab') throw new Error('gone');
      return [past('late', '/r')];
    };
    const done = sessionHistory(go);
    await expect.poll(() => host.params('sessions.history').length).toBe(1);
    await userEvent.keyboard('a');
    await expect.poll(popupItems).toEqual(['Session late']);
    first([past('early', '/r')]);
    await userEvent.keyboard('b');
    await expect.poll(() => logged.mock.calls.length).toBe(1);
    expect(await popupItems()).toEqual(['Session late']);
    await userEvent.keyboard('{Escape}');
    await done;
    expect(shown).toEqual([]);
    logged.mockRestore();
  });

  it('opens one of another project in that project’s window', async () => {
    found = () => [past('c', '/o/src', { said: { id: 'm2', text: 'Session' } })];
    projectOf = '/o';
    const done = sessionHistory(go);
    await expect.poll(popupItems).toEqual(['Session c']);
    await userEvent.keyboard('{Enter}');
    await done;
    expect(host.params('sessions.project')).toEqual([{ folder: '/o/src' }]);
    expect(calls).toEqual([
      ['open', '/o', 'new', undefined],
      ['show', '/o', 'c', { message: 'm2' }],
    ]);
    expect(shown).toEqual([]);
  });

  it('opens one whose folder is gone in the active project', async () => {
    found = () => [past('g', '/gone')];
    const done = sessionHistory(go);
    await expect.poll(popupItems).toEqual(['Session g']);
    await userEvent.keyboard('{Enter}');
    await done;
    expect(shown).toEqual(['g']);
    expect(agentSessions.get('g')?.project).toBe('/r');
  });

  it('lists none where there’s no host', async () => {
    useProjects([project('/n', undefined)]);
    const done = sessionHistory(go);
    await expect
      .poll(() => document.querySelector('.cerebro-popup')?.textContent)
      .toContain('No sessions found');
    await userEvent.keyboard('{Escape}');
    await done;
  });
});

describe('a session shown at a turn’s prompt', () => {
  it('is on its Chat at the prompt sent before the turn’s end that the turn’s starts', async () => {
    const own = projects.get()[0] as ProjectState;
    const turn = { session: 't', prompt: ' Fix it', time: 25 };
    await showPrompt(own, turn, go);
    expect(host.params('sessions.adopt')).toEqual([{ id: 't' }]);
    expect(shown).toEqual(['t']);
    expect(viewOf('t')).toBe('chat');
    // Known now: not taken in again.
    await showPrompt(own, { ...turn, prompt: 'Not there' }, go);
    expect(host.params('sessions.adopt')).toHaveLength(1);
    expect(shown).toEqual(['t', 't']);
    await showPrompt(own, { ...turn, session: 'deleted' }, go);
    expect(shown).toEqual(['t', 't']);
  });
});

describe('a session shown from another window', () => {
  it('waits for its project, being opened, and shows nothing once its transcript is deleted', async () => {
    const opening = showPast('/late', 'x', undefined, go);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(shown).toEqual([]);
    useProjects([...projects.get(), project('/late', host)]);
    await opening;
    expect(shown).toEqual(['x']);
    await showPast('/r', 'deleted', undefined, go);
    expect(shown).toEqual(['x']);
  });
});
