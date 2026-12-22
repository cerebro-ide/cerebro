import { userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { agentSessions, type Session } from '../src/agents.js';
import { activity, lastWords, setupAtWork, showAtWork } from '../src/at-work.js';
import type { SessionAtWork } from '../src/bridge.js';
import { useProjects } from '../src/environments.js';
import { unseen } from '../src/sessions.js';
import { popupItems, project } from './fakes.js';

useProjects([project('/r', undefined), project('/s', undefined)]);

/** What this window told the others last, and what they'd tell it. */
let told: readonly SessionAtWork[] = [];
let others: (sessions: readonly SessionAtWork[]) => void = () => undefined;
let asked: (id: string) => void = () => undefined;
const shown: string[] = [];
setupAtWork(
  {
    tell: (sessions) => {
      told = sessions;
    },
    onOthers: (listener) => {
      others = listener;
      return () => undefined;
    },
    show: () => Promise.resolve(),
    onShow: (listener) => {
      asked = listener;
      return () => undefined;
    },
  },
  (id) => shown.push(id),
);

afterEach(() => {
  agentSessions.clear();
  unseen.clear();
  others([]);
});

const add = (id: string, state: Session['state'], more: Partial<Session> = {}, project = '/r') =>
  agentSessions.set(id, { id, name: id, cwd: project, state, time: 0, project, ...more });

describe('the sessions at work', () => {
  it('are counted in every open project and window: working, needing input, done unseen', () => {
    expect(activity()).toBe('');
    add('w1', 'working');
    add('w2', 'working', {}, '/s');
    add('n1', 'waiting');
    add('d1', 'done');
    // Its project was closed.
    add('closed', 'working', {}, '/closed');
    expect(activity()).toBe('2 working · 1 needs input');
    unseen.add('d1');
    const other = { id: 'o', name: 'o', project: '/o', projectName: 'o', since: 1 };
    others([{ ...other, state: 'waiting' }]);
    expect(activity()).toBe('2 working · 2 need input · 1 done');
    // Told to the others: its own alone.
    expect(told.map((s) => s.id)).toEqual(['w1', 'w2', 'n1', 'd1']);
    asked('n1');
    expect(shown).toEqual(['n1']);
  });

  it('say in a line what they ask, do, or answered', () => {
    const waiting = (tool: string, text = '') =>
      lastWords({ state: 'waiting', last: { tool, text } });
    expect(waiting('Bash', 'npm test')).toBe('Wants to run: npm test');
    expect(waiting('PowerShell')).toBe('Wants to run');
    expect(waiting('Edit', 'a.ts')).toBe('Wants to use Edit: a.ts');
    expect(waiting('AskUserQuestion', 'Red or blue?')).toBe('Red or blue?');
    expect(waiting('AskUserQuestion')).toBe('Wants to use AskUserQuestion');
    expect(waiting('ExitPlanMode')).toBe('Asks you to approve its plan');
    const text = 'Claude needs your permission';
    expect(lastWords({ state: 'waiting', last: { text } })).toBe(text);
    expect(lastWords({ state: 'waiting' })).toBe('Claude is waiting for you');
    expect(lastWords({ state: 'working', last: { tool: 'Read', text: 'a.ts' } })).toBe(
      'Read: a.ts',
    );
    expect(lastWords({ state: 'working', last: { tool: 'Other', text: '' } })).toBe('Other');
    expect(lastWords({ state: 'done', last: { text: 'Fixed.' } })).toBe('Fixed.');
    // Cut short: what it did last isn't its answer.
    expect(lastWords({ state: 'done', last: { tool: 'Read', text: 'a.ts' } })).toBe(
      'Claude is done',
    );
  });

  it('are listed over the status bar, the longest wait first, narrowed by typing, to go to one', async () => {
    const button = document.createElement('button');
    button.style.cssText = 'position: fixed; left: 10px; bottom: 0;';
    document.body.append(button);
    add('late', 'waiting', { since: 20 });
    add('early', 'waiting', { since: 10 }, '/s');
    add('older', 'working', { since: 1 });
    add('newer', 'working', { time: 2 });
    add('finished', 'done', { name: 'x'.repeat(60), last: { text: 'All fixed.' } });
    unseen.add('finished');
    const went: string[] = [];
    const open = () => showAtWork(button, (session) => went.push(session.id));
    open();
    expect(await popupItems()).toEqual(['early', 'late', 'newer', 'older', `${'x'.repeat(31)}…`]);
    const popup = document.querySelector('.cerebro-popup') as HTMLElement;
    expect(popup.textContent).toMatch(/Needs You.*Working.*Finished.*All fixed\./);
    expect(popup.querySelectorAll('.playground-agent--waiting')).toHaveLength(2);
    // It follows them.
    add('late', 'working', { since: 30 });
    await expect
      .poll(popupItems)
      .toEqual(['early', 'late', 'newer', 'older', `${'x'.repeat(31)}…`]);
    expect(popup.querySelectorAll('.playground-agent--waiting')).toHaveLength(1);
    await userEvent.keyboard('old{Enter}');
    await expect.poll(() => went).toEqual(['older']);
    // Closed without a choice.
    open();
    await userEvent.keyboard('{Escape}');
    expect(went).toEqual(['older']);
    button.remove();
    const top = showAtWork(null, () => undefined);
    expect((document.querySelector('.cerebro-popup') as HTMLElement).style.top).not.toBe('');
    top.close();
  });
});
