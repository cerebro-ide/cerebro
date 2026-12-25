import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { agentSessions, type Session } from '../src/agents.js';
import { Board, setupBoard, type BoardActions, type Card } from '../src/board.js';
import { useProjects, workspace } from '../src/environments.js';
import { notifications } from '../src/notifications.js';
import { addReviewNote, notesOf, notesSent, removeNotes } from '../src/review-notes.js';
import { SESSION_MENU, turnsKept } from '../src/sessions.js';
import {
  closeAll,
  dialog,
  dialogText,
  FakeHost,
  menuItem,
  menuItems,
  press,
  project,
} from './fakes.js';
import '../src/playground.css';

const services = {
  commands: new CommandRegistry(),
  menus: new MenuRegistry(),
  keymap: new Keymap('other'),
};
let made = 0;
const actions = {
  start: vi.fn<BoardActions['start']>(() => `made${String(++made)}`),
  open: vi.fn<BoardActions['open']>(),
  end: vi.fn<BoardActions['end']>(),
  changes: vi.fn<BoardActions['changes']>(),
};
const show = vi.fn();
let dispose: (() => void) | undefined;
let host: FakeHost;
let opened = 0;
let path = '';

const heard = (id: string, session: Partial<Session> = {}) => {
  agentSessions.set(id, {
    id,
    name: id,
    cwd: path,
    state: 'working',
    time: 1,
    since: 1,
    project: path,
    ...session,
  });
};

/** Opens a new project, its board with these cards, and shows it. */
async function board(cards: readonly Card[], answers = {}): Promise<void> {
  path = `/p${String(++opened)}`;
  host = new FakeHost({
    'cards.list': () => cards,
    'cards.keep': () => null,
    'agent.changes': () => [{}],
    ...answers,
  });
  useProjects([project(path, host)]);
  workspace.openOrActivate({ id: path, name: path.slice(1), branch: 'main' });
  await view();
}

async function view(): Promise<void> {
  dispose?.();
  const at = document.createElement('div');
  at.style.height = '500px';
  at.style.width = '1000px';
  document.body.append(at);
  const shown = render(() => <Board worktree={path} services={services} />, at);
  dispose = () => {
    shown.dispose();
    at.remove();
  };
  await expect.poll(() => document.querySelector('[data-column="todo"]')).not.toBeNull();
}

const column = (name: string) => document.querySelector(`[data-column="${name}"]`) as HTMLElement;
const card = (id: string) => document.querySelector(`[data-card="${id}"]`) as HTMLElement;
/** Each column's cards. */
const columns = () =>
  Object.fromEntries(
    ['todo', 'progress', 'review', 'done'].map((name) => [
      name,
      [...column(name).querySelectorAll<HTMLElement>('[data-card]')].map((c) => c.dataset['card']),
    ]),
  );
const kept = () => (host.params('cards.keep').at(-1) as { cards: Card[] } | undefined)?.cards;
const lines = (id: string) =>
  [...card(id).querySelectorAll('.playground-board__line')].map((l) => l.textContent);
const container = () => document.querySelector('.playground-board') as HTMLElement;
const selected = () =>
  document.querySelector<HTMLElement>('[data-card][aria-selected="true"]')?.dataset['card'];

beforeAll(() => {
  setupBoard(services, show, actions);
});
beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(async () => {
  await closeAll();
  dispose?.();
  dispose = undefined;
  agentSessions.clear();
});

const todo: Card = { id: 'a', title: 'Retry', text: 'On 503' };

describe('the board', () => {
  it('has each card in the column its session’s state says, but for Done', async () => {
    await board([
      todo,
      { id: 'b', title: 'Plain', text: '' },
      { id: 'c', title: 'Working', text: '', session: 'w' },
      { id: 'd', title: 'Asking', text: '', session: 'q' },
      { id: 'e', title: 'Finished', text: '', session: 'f' },
      { id: 'f', title: 'Tasks', text: '', session: 't' },
      { id: 'g', title: 'Rounding', text: '', session: 'gone', done: 5 },
      { id: 'h', title: 'Never began', text: '', session: 'lost' },
    ]);
    heard('w', { last: { tool: 'Bash', text: 'npm test' } });
    heard('q', { state: 'waiting', last: { tool: 'Bash', text: 'npm test' } });
    heard('f', { state: 'done' });
    heard('t', { state: 'done', tasks: [{ id: 't', type: 'shell' }] as never });
    await expect.poll(columns).toEqual({
      todo: ['a', 'b', 'h'],
      progress: ['d', 'c', 'f'],
      review: ['e'],
      done: ['g'],
    });
    expect(card('a').textContent).toBe('RetryOn 503');
    expect(card('b').textContent).toBe('Plain');
    expect(card('g').textContent).toBe('Rounding');
    expect(lines('d')[0]).toBe('Wants to run: npm test');
    expect(lines('d')[1]).toBe(`${path.slice(1)} · main`);
    expect(card('d').querySelector('.playground-agent--waiting')).not.toBeNull();
    await expect.poll(() => lines('e')[0]).toBe('1 file');
    expect(host.params('agent.changes')).toEqual([{ path, session: 'f' }]);
    expect(
      [...document.querySelectorAll('.playground-board__count')].map((c) => c.textContent),
    ).toEqual(['3', '3', '1', '1']);
  });

  it('says how many files a session changed, as each turn is kept, and its review notes', async () => {
    const answers: (() => unknown)[] = [
      () => new Promise((resolve) => setTimeout(resolve, 100, [])),
      () => [{}, {}],
      () => Promise.reject(new Error('no')),
    ];
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let slow: Promise<unknown> | undefined;
    await board([{ id: 'e', title: 'Finished', text: '', session: 'f' }], {
      'agent.changes': () => {
        const answered = (answers.shift() as () => unknown)();
        slow ??= answered as Promise<unknown>;
        return answered;
      },
    });
    heard('f', { state: 'done' });
    await expect.poll(() => host.params('agent.changes').length).toBe(1);
    // The later answer stays, whichever comes first.
    turnsKept.set('f', 1);
    await expect.poll(() => lines('e')[0]).toBe('2 files');
    await slow;
    expect(lines('e')[0]).toBe('2 files');
    turnsKept.set('f', 2);
    await expect.poll(() => failed.mock.calls.length).toBe(1);
    expect(lines('e')[0]).toBe('2 files');
    failed.mockRestore();
    addReviewNote(path, `${path}/a.ts`, { line: 0, last: 0 } as never, 'Why?');
    const ids = new Set(notesOf(path).map((note) => note.id));
    expect(lines('e')[0]).toBe('2 files');
    notesSent(path, ids, 'f');
    await expect.poll(() => lines('e')[0]).toBe('2 files · 1 review note');
    removeNotes(path, ids);
    // A session in no worktree known: nothing to count.
    heard('f', { state: 'done', cwd: '/elsewhere' });
    await expect.poll(() => lines('e')[1]).toContain('elsewhere');
  });

  it('makes cards, edits them and deletes them', async () => {
    await board([]);
    await userEvent.click(column('todo').querySelector('button') as HTMLElement);
    const fields = async () => {
      const shown = await dialog();
      return {
        title: shown.querySelector('input') as HTMLInputElement,
        text: shown.querySelector('textarea') as HTMLTextAreaElement,
      };
    };
    let { title, text } = await fields();
    await userEvent.type(title, ' Retry ');
    await userEvent.type(text, 'On 503');
    await press('Create');
    await expect
      .poll(kept)
      .toEqual([{ id: expect.any(String) as string, title: 'Retry', text: 'On 503' }]);
    const { id } = (kept() as [Card])[0];
    expect(columns()['todo']).toEqual([id]);
    // Cancelled: none made.
    void services.commands.execute('board.newCard');
    await dialog();
    await press('Cancel');
    expect(columns()['todo']).toEqual([id]);
    // Its own: its text, to edit.
    await userEvent.dblClick(card(id));
    ({ title, text } = await fields());
    expect([title.value, text.value]).toEqual(['Retry', 'On 503']);
    await userEvent.clear(text);
    await press('OK');
    await expect.poll(kept).toEqual([{ id, title: 'Retry', text: '' }]);
    void services.commands.execute('board.edit', { project: path, id });
    await dialog();
    await press('Cancel');
    expect(host.params('cards.keep')).toHaveLength(2);
    // Deleted, once agreed.
    await userEvent.click(card(id));
    await userEvent.keyboard('{Delete}');
    expect(await dialogText()).toBe('Delete “Retry”? Its session stays.');
    await press('Cancel');
    expect(columns()['todo']).toEqual([id]);
    await userEvent.keyboard('{Delete}');
    await press('Delete');
    await expect.poll(kept).toEqual([]);
    // One whose column was read since the card was drawn: a session heard of, not the card's.
    await board([todo, { id: 'c', title: 'Working', text: '', session: 'w' }]);
    heard('w');
    await expect.poll(() => columns()['progress']).toEqual(['c']);
    void services.commands.execute('board.delete', { project: path, id: 'a' });
    await press('Delete');
    await expect.poll(() => columns()['todo']).toEqual([]);
  });

  it('starts a card in a session, which its menu then opens, and is done when the user says', async () => {
    await board([todo, { id: 'b', title: 'Plain', text: '' }]);
    await userEvent.click(card('a'), { button: 'right' });
    expect(await menuItems()).toEqual([
      'Start',
      'Open Session',
      'Show Changes',
      'Edit…',
      'Done',
      'Reopen',
      'Delete…',
    ]);
    await userEvent.click(menuItem('Start'));
    expect(actions.start).toHaveBeenLastCalledWith(path, 'Retry\n\nOn 503');
    const session = `made${String(made)}`;
    await expect.poll(() => columns()['progress']).toEqual(['a']);
    expect(kept()?.[0]).toEqual({ ...todo, session });
    expect(lines('a')).toEqual(['Starting…', '']);
    // Opened though not heard of yet; no changes to show.
    await userEvent.dblClick(card('a'));
    expect(actions.open).toHaveBeenLastCalledWith(session);
    expect(services.commands.isEnabled('board.showChanges', { project: path, id: 'a' })).toBe(
      false,
    );
    heard(session);
    services.commands.execute('board.showChanges', { project: path, id: 'a' });
    expect(actions.changes).toHaveBeenLastCalledWith(session, path);
    // The title says it all: it's the prompt. By the card's own button.
    await userEvent.click(card('b').querySelector('button') as HTMLElement);
    expect(actions.start).toHaveBeenLastCalledWith(path, 'Plain');
    // Still at work: asked first.
    await userEvent.click(card('a').querySelector('button') as HTMLElement);
    expect(await dialogText()).toContain('is still at work on it');
    await press('Cancel');
    expect(actions.end).not.toHaveBeenCalled();
    heard(session, { state: 'waiting' });
    void services.commands.execute('board.done', { project: path, id: 'a' });
    expect(await dialogText()).toContain('is waiting for you');
    await press('End Session');
    await expect.poll(() => columns()['done']).toEqual(['a']);
    expect(actions.end).toHaveBeenLastCalledWith(session);
    // Reopened: where its session says, and done at once now it's finished.
    heard(session, { state: 'done' });
    services.commands.execute('board.reopen', { project: path, id: 'a' });
    await expect.poll(() => columns()['review']).toEqual(['a']);
    services.commands.execute('board.done', { project: path, id: 'a' });
    await expect.poll(() => columns()['done']).toEqual(['a']);
    // Given more to do since: taken up again by itself.
    heard(session, { since: Date.now() + 1000 });
    await expect.poll(() => columns()['progress']).toContain('a');
    expect(kept()?.find((c) => c.id === 'a')).not.toHaveProperty('done');
  });

  it('is gone through with the keyboard', async () => {
    await board([
      todo,
      { id: 'b', title: 'Plain', text: '' },
      { id: 'c', title: 'Working', text: '', session: 'w' },
    ]);
    heard('w');
    await expect.poll(() => columns()['progress']).toEqual(['c']);
    container().focus();
    // Nothing selected: nothing to open; an arrow selects the first.
    await userEvent.keyboard('{Enter}');
    expect(selected()).toBeUndefined();
    await userEvent.keyboard('{ArrowUp}');
    expect(selected()).toBe('a');
    expect(container().getAttribute('aria-activedescendant')).toBe('board-a');
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(selected()).toBe('b');
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(selected()).toBe('c');
    await userEvent.keyboard('{Enter}');
    expect(actions.open).toHaveBeenLastCalledWith('w');
    await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}x');
    expect(selected()).toBe('c');
    await userEvent.keyboard('{ArrowLeft}{ArrowUp}');
    expect(selected()).toBe('a');
    // A button's keys are its own.
    const last = actions.open.mock.calls.length;
    (card('c').querySelector('button') as HTMLElement).focus();
    await userEvent.keyboard('{Delete}');
    expect(document.querySelector('.cerebro-dialog')).toBeNull();
    expect(actions.open).toHaveBeenCalledTimes(last);
    // No cards: none to select.
    await board([]);
    container().focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(selected()).toBeUndefined();
  });

  it('has its cards dragged: for their order, to start them, and to Done', async () => {
    await board([
      todo,
      { id: 'b', title: 'Plain', text: '' },
      { id: 'c', title: 'Third', text: '' },
    ]);
    const drag = (id: string, to: HTMLElement, y: number) =>
      userEvent.dragAndDrop(card(id), to, { targetPosition: { x: 40, y } });
    await drag('c', card('a'), 3);
    await expect.poll(() => columns()['todo']).toEqual(['c', 'a', 'b']);
    await drag('c', column('todo'), 400);
    await expect.poll(() => columns()['todo']).toEqual(['a', 'b', 'c']);
    expect(document.querySelector('.playground-board__card--dragged')).toBeNull();
    // Not to In review: its session says so.
    await drag('a', column('review'), 200);
    expect(columns()['todo']).toEqual(['a', 'b', 'c']);
    await drag('a', column('progress'), 200);
    await expect.poll(() => columns()['progress']).toEqual(['a']);
    expect(actions.start).toHaveBeenCalledTimes(1);
    await drag('b', column('done'), 200);
    await expect.poll(() => columns()['done']).toEqual(['b']);
    expect(actions.end).not.toHaveBeenCalled();
  });

  it('shows where a dragged card would go, and takes nothing else dragged', async () => {
    await board([todo, { id: 'b', title: 'Plain', text: '' }]);
    const fire = (at: Element, type: string, y = 0, to: Element | null = null) => {
      const event = new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        clientY: y,
        relatedTarget: to,
        dataTransfer: new DataTransfer(),
      });
      at.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const line = () => document.querySelector('.playground-board__card--before');
    const area = () => document.querySelector<HTMLElement>('.playground-board__column--drop');
    // A file, say.
    expect(fire(column('done'), 'dragover')).toBe(false);
    fire(card('b'), 'dragstart');
    expect(fire(column('todo'), 'dragover', 0)).toBe(true);
    expect(line()).toBe(card('a'));
    fire(column('todo'), 'dragleave', 0, card('a'));
    expect(line()).toBe(card('a'));
    fire(column('todo'), 'dragleave', 0, column('done'));
    expect(line()).toBeNull();
    expect(fire(column('done'), 'dragover')).toBe(true);
    expect(area()).toBe(column('done'));
    expect(fire(column('review'), 'dragover')).toBe(false);
    expect(area()).toBeNull();
    fire(column('review'), 'drop');
    expect(columns()['todo']).toEqual(['a', 'b']);
    expect(document.querySelector('.playground-board__card--dragged')).toBeNull();
  });

  it('takes a session started without a card', async () => {
    await board([{ id: 'c', title: 'Working', text: '', session: 'w' }]);
    heard('w');
    heard('x', { name: 'Other' });
    const can = (ids?: string[]) =>
      services.commands.isEnabled('agentSessions.toBoard', ids && { ids });
    expect(can()).toBe(false);
    expect(can(['w'])).toBe(false);
    expect(can(['w', 'x'])).toBe(true);
    expect(services.menus.entries(SESSION_MENU, { ids: ['x'] })).toHaveLength(1);
    services.commands.execute('agentSessions.toBoard', { ids: ['w', 'x'] });
    expect(kept()?.slice(1)).toEqual([
      { id: expect.any(String) as string, title: 'Other', text: '', session: 'x' },
    ]);
  });

  it('says when it can’t be read, or kept, and reads it again as it’s next shown', async () => {
    const titles = () => [...notifications.all].map((n) => n.title);
    let fails = true;
    const answers = {
      'cards.list': () => {
        if (fails) throw new Error('no');
        return [todo];
      },
      'cards.keep': () => {
        throw new Error('no');
      },
    };
    const shown = board([], answers).catch(() => undefined);
    await expect.poll(titles).toContain('The Board Couldn’t Be Read');
    expect(services.commands.isEnabled('board.newCard')).toBe(false);
    expect(document.querySelector('[data-column]')).toBeNull();
    await shown;
    fails = false;
    await view();
    expect(columns()['todo']).toEqual(['a']);
    services.commands.execute('board.done', { project: path, id: 'a' });
    await expect.poll(titles).toContain('The Board Couldn’t Be Saved');
  });

  it('is the desktop app’s', async () => {
    useProjects([project('/plain', undefined)]);
    workspace.openOrActivate({ id: '/plain', name: 'plain', branch: 'main' });
    const shown = render(() => <Board worktree="/plain" services={services} />, document.body);
    expect(document.body.textContent).toContain('The board shows in the desktop app.');
    shown.dispose();
    expect(services.commands.isEnabled('board.open')).toBe(false);
    await board([]);
    services.commands.execute('board.open');
    expect(show).toHaveBeenCalledOnce();
  });
});
