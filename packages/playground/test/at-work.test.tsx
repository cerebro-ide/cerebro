import { userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { agentSessions, type Session } from '../src/agents.js';
import { activity, lastWords, notifySystem, setupAtWork, showAtWork } from '../src/at-work.js';
import type { PastShown, SessionAtWork } from '../src/bridge.js';
import { useProjects } from '../src/environments.js';
import { notifications } from '../src/notifications.js';
import { unseen } from '../src/sessions.js';
import { globalSettings } from '../src/settings.js';
import { popupItems, project } from './fakes.js';

useProjects([project('/r', undefined), project('/s', undefined)]);

/** What this window told the others last, and what they'd tell it. */
let told: readonly SessionAtWork[] = [];
let others: (sessions: readonly SessionAtWork[]) => void = () => undefined;
const notified: string[][] = [];
let refused: Error | undefined;
let asked: (id: string, project: string, past?: PastShown) => void = () => undefined;
const shown: string[] = [];
const before: unknown[][] = [];
const sessions: NonNullable<Window['cerebro']>['sessions'] = {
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
  notify: (...args: string[]) => {
    notified.push(args);
    return refused ? Promise.reject(refused) : Promise.resolve();
  },
};
setupAtWork(
  sessions,
  (id) => shown.push(id),
  (...past) => before.push(past),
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
    asked('n1', '/r');
    expect(shown).toEqual(['n1']);
    // One there was before, found in another window.
    asked('old', '/r', { message: 'm1' });
    asked('old', '/r', {});
    expect(before).toEqual([
      ['/r', 'old', 'm1'],
      ['/r', 'old', undefined],
    ]);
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

  it('have the system tell what they ask and answered, as the settings say, and why it can’t', async () => {
    const tell = (state: Session['state'], more: Partial<Session> = {}) => {
      const session = {
        id: 't',
        name: 'Fix it',
        cwd: '/r',
        state,
        time: 0,
        project: '/r',
        ...more,
      };
      agentSessions.set('t', session);
      notifySystem(sessions, session);
    };
    const asks = { tool: 'Bash', text: 'npm test' };
    tell('waiting', { last: asks });
    tell('done', { last: { text: 'Fixed.' } });
    // Not while its background tasks run; what it asks is told all the same.
    tell('done', { tasks: ['b1'] });
    const both = [
      ['/r', 't', 'Fix it', 'Wants to run: npm test'],
      ['/r', 't', 'Fix it', 'Fixed.'],
    ];
    expect(notified).toEqual(both);
    globalSettings.layers.global.set('notifications.needsYou', false);
    tell('waiting', { last: asks });
    expect(notified).toHaveLength(2);
    tell('done');
    expect(notified).toHaveLength(3);
    globalSettings.layers.global.set('notifications.needsYou', true);
    globalSettings.layers.global.set('notifications.finished', false);
    tell('done');
    expect(notified).toHaveLength(3);
    refused = new Error('not signed');
    tell('waiting', { tasks: ['b1'] });
    await expect
      .poll(() => notifications.all.toArray().map((n) => [n.title, n.content]))
      .toContainEqual(['The System Can’t Show Notifications', 'not signed']);
    // Once.
    tell('waiting', { tasks: ['b1'] });
    await new Promise((resolve) => setTimeout(resolve));
    expect(notifications.all.toArray()).toHaveLength(1);
    refused = undefined;
    globalSettings.layers.global.set('notifications.finished', true);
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
