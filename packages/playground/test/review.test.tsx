import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { EditorDocument } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { agentSessions, type AgentState } from '../src/agents.js';
import { documentFor } from '../src/documents.js';
import { useProjects, workspace } from '../src/environments.js';
import { followNotes, ReviewView, sessionFor, setupReview, type SendTo } from '../src/review.js';
import {
  addReviewNote,
  notesOf,
  notesSent,
  removeNotes,
  type ReviewNote,
} from '../src/review-notes.js';
import { sessionTab } from '../src/sessions.js';
import {
  closeAll,
  dialogText,
  FakeHost,
  menuItems,
  menuItem,
  popupItems,
  press,
  project,
  fileIcons,
} from './fakes.js';

const files: Record<string, string> = { '/r/src/a.ts': 'one\ntwo\nthree', '/r/b.ts': 'x' };
const host = new FakeHost({
  'fs.read': ({ path }: { path: string }) => ({ text: files[path] ?? '' }),
  'fs.exists': () => true,
});
const services = {
  commands: new CommandRegistry(),
  menus: new MenuRegistry(),
  keymap: new Keymap('other'),
};
const went: ReviewNote[] = [];
const send = vi.fn<SendTo>((session) => session ?? 'made');
let dispose: (() => void) | undefined;

beforeAll(() => {
  setupReview(services);
  useProjects([
    project('/r', host, [
      { id: '/r', branch: 'main' },
      { id: '/r/w', branch: 'w' },
    ]),
  ]);
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  window.addEventListener('keydown', (event) => {
    const command =
      event.key === 'Delete' &&
      ['review.delete', 'review.resolve'].find((id) => services.commands.isEnabled(id));
    if (command) void services.commands.execute(command);
  });
});

afterEach(async () => {
  await closeAll();
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  removeNotes('/r', new Set(notesOf('/r').map((note) => note.id)));
  agentSessions.clear();
  went.length = 0;
  send.mockClear();
});

function mount(): void {
  const handle = render(
    () => <ReviewView go={(note) => void went.push(note)} send={send} services={services} />,
    document.body,
  );
  dispose = () => {
    handle.dispose();
  };
}

const session = (id: string, more: { state?: AgentState; time?: number; cwd?: string } = {}) => {
  agentSessions.set(id, {
    id,
    name: `Name of ${id}`,
    cwd: '/r',
    state: 'done',
    time: 0,
    project: '/r',
    ...more,
  });
};
const add = (path: string, line: number, text: string, quote = 'q') => {
  addReviewNote('/r', path, { line, last: line, quote }, text);
  return (notesOf('/r').at(-1) as ReviewNote).id;
};
const rows = () =>
  [...document.querySelectorAll('.cerebro-tree-row')].map((row) => row.textContent);
const row = (key: string) => document.querySelector(`[data-key="${key}"]`) as HTMLElement;
const buttons = () => [
  ...document.querySelectorAll<HTMLButtonElement>('.playground-review__to button'),
];
const sendButton = () => buttons()[0] as HTMLButtonElement;
const sessionButton = () => buttons()[1] as HTMLButtonElement;
const overall = () => document.querySelector('textarea') as HTMLTextAreaElement;

describe('the Review window', () => {
  it('lists the notes by file, goes to one, and says how to add the first', async () => {
    mount();
    expect(document.body.textContent).toContain('No review notes.');
    const why = add('/r/src/a.ts', 2, 'Why?\nReally');
    add('/r/b.ts', 0, 'Say');
    add('/r/src/a.ts', 0, 'First');
    await expect.poll(rows).toEqual(['b.ts', 'Sayline 1', 'a.tssrc', 'Firstline 1', 'Why?line 3']);
    expect(fileIcons()).toEqual(['typeScript', 'typeScript']);
    await userEvent.dblClick(row(why));
    expect(went.map((note) => note.id)).toEqual([why]);
    // A file folds, and stays so as its notes change.
    await userEvent.dblClick(row('/r/src/a.ts'));
    await expect.poll(rows).toEqual(['b.ts', 'Sayline 1', 'a.tssrc']);
    expect(went).toHaveLength(1);
    add('/r/src/a.ts', 1, 'Second');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rows()).toEqual(['b.ts', 'Sayline 1', 'a.tssrc']);
  });

  it('sends them to the session chosen, then lists them under it', async () => {
    add('/r/src/a.ts', 0, 'First', 'one');
    session('old', { time: 1 });
    session('last', { time: 2 });
    session('other', { time: 3, cwd: '/r/w' });
    mount();
    // The last active in this worktree.
    expect(sessionButton().textContent).toBe('Name of last');
    expect(sendButton().textContent).toBe('Send 1 Note');
    await userEvent.click(sessionButton());
    expect(await popupItems()).toEqual([
      'Name of other',
      'Name of last',
      'Name of old',
      'New Session',
    ]);
    await userEvent.keyboard('old{Enter}');
    await expect.poll(() => sessionButton().textContent).toBe('Name of old');
    await userEvent.click(overall());
    await userEvent.keyboard('Keep it small. ');
    add('/r/b.ts', 0, 'Say', 'x');
    await expect.poll(() => sendButton().textContent).toBe('Send 2 Notes');
    await userEvent.click(sendButton());
    await expect.poll(() => send.mock.calls.length).toBe(1);
    expect(send).toHaveBeenCalledWith(
      'old',
      'Review notes on b.ts and a.ts: please address them.\n\n1. b.ts, line 1:\n> x\nSay\n\n2. src/a.ts, line 1:\n> one\nFirst\n\nKeep it small.',
    );
    expect(overall().value).toBe('');
    expect(sendButton().textContent).toBe('Send');
    expect(sendButton().disabled).toBe(true);
    await expect
      .poll(rows)
      .toEqual(['Sent to “Name of old”', 'Sayb.ts · line 1', 'Firsta.ts · line 1']);
    // Something about it all, alone.
    await userEvent.click(overall());
    await userEvent.keyboard('More');
    await userEvent.click(sendButton());
    await expect.poll(() => send.mock.lastCall).toEqual(['old', 'More']);
  });

  it('sends to a new session where there’s none, or when it’s chosen', async () => {
    add('/r/b.ts', 0, 'Say', 'x');
    mount();
    // One chosen before, gone since: as if none was.
    expect(sessionButton().textContent).toBe('New Session');
    session('mine');
    await expect.poll(() => sessionButton().textContent).toBe('Name of mine');
    await userEvent.click(sessionButton());
    await popupItems();
    await userEvent.keyboard('new{Enter}');
    await expect.poll(() => sessionButton().textContent).toBe('New Session');
    await userEvent.click(sendButton());
    await expect.poll(() => send.mock.calls.length).toBe(1);
    expect(send.mock.lastCall?.[0]).toBeUndefined();
    expect(notesOf('/r')[0]?.sent).toEqual({ session: 'made', quote: 'x' });
    // The active tab's session comes before the worktree's last.
    const env = workspace.active as NonNullable<typeof workspace.active>;
    env.editor.open(sessionTab('made'));
    expect(sessionFor('/r')).toBe('made');
    env.editor.close(env.editor.activeGroup.id, sessionTab('made').id);
    expect(sessionFor('/r')).toBe('mine');
    // Closed without choosing: as it was.
    await userEvent.click(sessionButton());
    await popupItems();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
    expect(sessionFor('/r')).toBe('mine');
  });

  it('asks before sending to a session waiting for you', async () => {
    add('/r/b.ts', 0, 'Say', 'x');
    session('asks', { state: 'waiting' });
    mount();
    await userEvent.click(sendButton());
    expect(await dialogText()).toContain('“Name of asks” is asking a question');
    await press('Cancel');
    expect(send).not.toHaveBeenCalled();
    expect(notesOf('/r')[0]?.sent).toBeUndefined();
    await userEvent.click(sendButton());
    await press('Send Anyway');
    await expect.poll(() => send.mock.calls.length).toBe(1);
  });

  it('deletes notes, and resolves or sends again those sent, by its menu and Delete', async () => {
    const first = add('/r/src/a.ts', 0, 'First', 'one');
    const second = add('/r/src/a.ts', 1, 'Second', 'two');
    const third = add('/r/b.ts', 0, 'Third', 'x');
    notesSent('/r', new Set([first, second]), 'gone');
    mount();
    await expect.poll(() => row(first)).not.toBeNull();
    // One whose lines say something else now.
    expect(services.commands.isEnabled('review.delete')).toBe(false);
    await userEvent.click(row(first), { button: 'right' });
    expect(await menuItems()).toEqual(['Send Again', 'Resolve']);
    await userEvent.click(menuItem('Send Again'));
    expect(
      notesOf('/r')
        .filter((note) => note.sent)
        .map((note) => note.id),
    ).toEqual([second]);
    await expect.poll(rows).toContain('Firstline 1');
    await userEvent.click(row('sent:gone'), { button: 'right' });
    await menuItems();
    await userEvent.click(menuItem('Resolve'));
    await expect.poll(() => row('sent:gone')).toBeNull();
    // A file's with it.
    await userEvent.click(row('/r/src/a.ts'));
    await userEvent.keyboard('{Delete}');
    await expect.poll(() => notesOf('/r').map((note) => note.id)).toEqual([third]);
    // Not with the keyboard elsewhere.
    (document.activeElement as HTMLElement).blur();
    expect(services.commands.isEnabled('review.delete')).toBe(false);
  });

  it('says when a sent note’s lines have changed, or gone, as an agent changes the file', async () => {
    const id = add('/r/src/a.ts', 1, 'Why?', 'two');
    notesSent('/r', new Set([id]), 'gone');
    const stop = followNotes();
    mount();
    const shown = () => row(id).textContent;
    await expect.poll(() => row(id)).not.toBeNull();
    const doc = (await documentFor('/r/src/a.ts')) as EditorDocument;
    expect(shown()).toBe('Why?a.ts · line 2');
    doc.changedOnDisk('zero\none\ntwo\nthree');
    await expect.poll(shown).toBe('Why?a.ts · line 3');
    doc.changedOnDisk('zero\none\n2\nthree');
    await expect.poll(shown).toBe('Why?changed since · a.ts · line 3');
    doc.changedOnDisk('zero');
    await expect.poll(shown).toBe('Why?a.ts · lines removed');
    stop();
  });

  it('shows nothing with no worktree open', () => {
    const { id } = workspace.active as { id: string };
    workspace.close(id);
    const stop = followNotes();
    mount();
    expect(document.querySelector('.playground-review')?.textContent).toBe('');
    stop();
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  });
});
