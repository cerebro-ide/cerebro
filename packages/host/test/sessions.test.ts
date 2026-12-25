import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentStatus } from '../src/agents.js';
import { nameOf, SessionStore } from '../src/sessions.js';

const dir = mkdtempSync(join(tmpdir(), 'cerebro-sessions-'));
afterEach(() => {
  rmSync(join(dir, 'x'), { recursive: true, force: true });
});

const hook = (status: { [K in keyof AgentStatus]?: AgentStatus[K] | undefined }) =>
  ({
    key: 'claude:/r',
    state: 'working',
    sessionId: 's',
    event: 'PostToolUse',
    cwd: '/r',
    ...status,
  }) as AgentStatus;

describe('a session’s name', () => {
  it('is its first prompt’s first line, cut short', () => {
    expect(nameOf('  Fix the bug\nin a.ts')).toBe('Fix the bug');
    expect(nameOf('x'.repeat(150))).toBe(`${'x'.repeat(99)}…`);
    expect(nameOf('')).toBe('');
  });
});

describe('the sessions', () => {
  it('are made and moved by their hooks, the latest first, and kept', async () => {
    let time = 0;
    const file = join(dir, 'x', 'sessions.json');
    const store = await SessionStore.open(file, () => ++time);
    expect(store.list()).toEqual([]);
    // Without a session, or a folder: none.
    expect(store.heard(hook({ sessionId: undefined }))).toBeUndefined();
    expect(store.heard(hook({ cwd: undefined }))).toBeUndefined();
    // Named by its first prompt, not those after it.
    store.heard(hook({ event: 'SessionStart', state: 'done' }));
    store.heard(hook({ event: 'UserPromptSubmit', prompt: 'Fix it' }));
    store.heard(hook({ sessionId: 't', state: 'waiting' }));
    expect(store.heard(hook({ cwd: '/r/.claude/worktrees/w', prompt: 'Then this' }))).toEqual({
      id: 's',
      name: 'Fix it',
      cwd: '/r/.claude/worktrees/w',
      state: 'working',
      time: 4,
      since: 2,
    });
    expect(store.list().map((s) => s.id)).toEqual(['s', 't']);
    // Renamed: kept so; a prompt after it doesn't name it again.
    expect(store.rename('t', 'Mine')?.name).toBe('Mine');
    expect(store.heard(hook({ sessionId: 't', prompt: 'Later' }))?.name).toBe('Mine');
    expect(store.rename('none', 'x')).toBeUndefined();
    // Its model switched: the rest as it was, when it was heard from too.
    const before = store.get('t');
    expect(store.switched('t', 'm2')).toEqual({ ...before, model: 'm2' });
    expect(store.switched('none', 'm2')).toBeUndefined();
    // Its transcript, once told, kept as hooks come without it.
    store.heard(hook({ sessionId: 't', transcript: '/t.jsonl' }));
    expect(store.heard(hook({ sessionId: 't' }))?.transcript).toBe('/t.jsonl');
    expect(store.get('t')?.transcript).toBe('/t.jsonl');
    expect(store.get('none')).toBeUndefined();
    await store.saved();
    const again = await SessionStore.open(file);
    expect(again.list()).toEqual(store.list().map((s) => ({ ...s, state: 'done' })));
  });

  it('are none from a file that can’t be read, and kept while the host runs without one', async () => {
    const file = join(dir, 'bad.json');
    const good = { id: 's', name: '', cwd: '/r', state: 'done', time: 1 };
    writeFileSync(
      file,
      JSON.stringify({
        groups: [null, { id: 1, name: 'x' }, { id: 'g', name: 2 }, { id: 'g', name: 'G' }],
        sessions: [
          null,
          { ...good, id: 1 },
          { ...good, name: 1 },
          { ...good, cwd: 1 },
          { ...good, state: 'gone' },
          { ...good, time: 'now' },
          { ...good, id: 'w', state: 'working' },
          { ...good, group: 1 },
          { ...good, transcript: 1 },
          { ...good, id: 'a', state: 'waiting', group: 'g' },
          good,
        ],
      }),
    );
    const read = await SessionStore.open(file);
    expect(read.list().map((s) => s.id)).toEqual(['w', 'a', 's']);
    // Their agents ended with the last run.
    expect(read.list().map((s) => s.state)).toEqual(['done', 'done', 'done']);
    expect(read.groups()).toEqual([{ id: 'g', name: 'G' }]);
    // Kept by a version that didn't say since when: not said until its state changes.
    expect(read.heard(hook({ state: 'done' }))).not.toHaveProperty('since');
    expect(read.heard(hook({}))).toHaveProperty('since');
    // What it heard is saved first, not over what's written next.
    await read.saved();
    writeFileSync(file, JSON.stringify([good]));
    expect((await SessionStore.open(file)).list()).toEqual([]);
    writeFileSync(file, 'null');
    expect((await SessionStore.open(file)).groups()).toEqual([]);
    writeFileSync(file, '{');
    expect((await SessionStore.open(file)).list()).toEqual([]);
    expect((await SessionStore.open(join(dir, 'none.json'))).list()).toEqual([]);
    const store = await SessionStore.open(undefined);
    store.heard(hook({}));
    await store.saved();
    expect(store.list()).toHaveLength(1);
  });

  it('are kept with the board’s cards, but for those that aren’t cards', async () => {
    const file = join(dir, 'x', 'cards.json');
    const store = await SessionStore.open(file);
    const card = { id: 'a', title: 'A', text: 'Do a' };
    const started = { ...card, id: 'b', session: 's', done: 2 };
    store.keepCards([started, card]);
    await store.saved();
    expect((await SessionStore.open(file)).cards()).toEqual([started, card]);
    const wrong = [null, { ...card, id: 1 }, { ...card, title: 1 }, { ...card, text: 1 }];
    writeFileSync(
      file,
      JSON.stringify({
        cards: [...wrong, { ...card, session: 1 }, { ...card, done: 'yes' }, card],
      }),
    );
    expect((await SessionStore.open(file)).cards()).toEqual([card]);
  });

  it('are put in the user’s groups, in their order, and kept so', async () => {
    const file = join(dir, 'x', 'groups.json');
    const store = await SessionStore.open(file, () => 1);
    store.heard(hook({}));
    const a = store.addGroup('A');
    const b = store.addGroup('B');
    expect(store.groups()).toEqual([a, b]);
    expect(store.setGroup('s', a.id)).toMatchObject({ id: 's', group: a.id });
    // To none, or to a group not kept: none.
    expect(store.setGroup('s', undefined)).not.toHaveProperty('group');
    expect(store.setGroup('s', 'gone')).not.toHaveProperty('group');
    // One not heard of yet: in it from its first hook, and staying there.
    expect(store.setGroup('new', b.id)).toBeUndefined();
    expect(store.heard(hook({ sessionId: 'new' }))?.group).toBe(b.id);
    expect(store.heard(hook({ sessionId: 'new' }))?.group).toBe(b.id);
    // Asked again for none before then: in none.
    store.setGroup('later', b.id);
    store.setGroup('later', undefined);
    expect(store.heard(hook({ sessionId: 'later' }))).not.toHaveProperty('group');
    expect(store.renameGroup(a.id, 'Aa')).toBe(true);
    expect(store.renameGroup('gone', 'x')).toBe(false);
    // Moved among the others: to the start, past the end (last), and back.
    const c = store.addGroup('C');
    expect(store.moveGroup(c.id, 0)).toBe(true);
    expect(store.groups().map((g) => g.name)).toEqual(['C', 'Aa', 'B']);
    store.moveGroup(c.id, 9);
    expect(store.groups().map((g) => g.name)).toEqual(['Aa', 'B', 'C']);
    store.moveGroup(c.id, -1);
    store.moveGroup(c.id, 2);
    expect(store.groups().map((g) => g.name)).toEqual(['Aa', 'B', 'C']);
    expect(store.moveGroup('gone', 0)).toBe(false);
    store.removeGroup(c.id);
    await store.saved();
    const again = await SessionStore.open(file);
    expect(again.groups()).toEqual([{ id: a.id, name: 'Aa' }, b]);
    expect(again.list().find((s) => s.id === 'new')?.group).toBe(b.id);
    // Deleted, its sessions in none.
    expect(store.removeGroup(b.id)).toEqual([expect.objectContaining({ id: 'new' })]);
    expect(store.list().find((s) => s.id === 'new')).not.toHaveProperty('group');
    expect(store.groups()).toEqual([{ id: a.id, name: 'Aa' }]);
    // Saved before the folder's removed: a save still under way would make it again in the next
    // test, where a file goes (CI, on #508: EISDIR there).
    await store.saved();
  });

  it('keep their background tasks running, until they end or the session does; none from a file', async () => {
    const file = join(dir, 'x', 'sessions.json');
    const store = await SessionStore.open(file);
    store.heard(hook({ started: 'b1' }));
    store.heard(hook({ started: 'b2' }));
    expect(store.heard(hook({}))?.tasks).toEqual(['b1', 'b2']);
    expect(store.heard(hook({ ended: 'b1' }))?.tasks).toEqual(['b2']);
    expect(store.heard(hook({ ended: 'gone' }))?.tasks).toEqual(['b2']);
    await store.saved();
    // Kept in the file, but not read back: they ended with the agent.
    expect(readFileSync(file, 'utf8')).toContain('"tasks":["b2"]');
    expect((await SessionStore.open(file)).list()[0]).not.toHaveProperty('tasks');
    // The session ended: its tasks with it.
    expect(store.heard(hook({ event: 'SessionEnd', state: 'done' }))).not.toHaveProperty('tasks');
    store.heard(hook({ started: 'b3' }));
    expect(store.heard(hook({ ended: 'b3' }))).not.toHaveProperty('tasks');
    await store.saved();
  });

  it('have the tasks a turn’s end tells of, whatever was heard of before', async () => {
    const store = await SessionStore.open(join(dir, 'r', 'sessions.json'));
    store.heard(hook({ started: 'b1' }));
    const stop = { event: 'Stop', state: 'done' } as const;
    expect(store.heard(hook({ ...stop, running: ['a1', 'm1'] }))?.tasks).toEqual(['a1', 'm1']);
    // Ended since, as the session is told.
    expect(store.heard(hook({ ended: 'a1' }))?.tasks).toEqual(['m1']);
    expect(store.heard(hook({ ...stop, running: [] }))).not.toHaveProperty('tasks');
    await store.saved();
  });

  it('are as their own agent left them while a subagent works', async () => {
    const store = await SessionStore.open(join(dir, 's', 'sessions.json'));
    const inside = hook({ subagent: true, cwd: undefined });
    // Not heard of yet, without a folder: nothing to keep.
    expect(store.heard(inside)).toBeUndefined();
    const own = store.heard(hook({ event: 'Stop', state: 'done', running: ['a1'] }));
    expect(store.heard(inside)).toMatchObject({ state: 'done', cwd: own?.cwd, tasks: ['a1'] });
    // It asked for leave, was given it, and goes on.
    const asked = { ...inside, event: 'PermissionRequest', state: 'waiting' as const };
    expect(store.heard(asked)?.state).toBe('waiting');
    expect(store.heard(inside)?.state).toBe('working');
    await store.saved();
  });

  it('keep what they ask, and since when, until something else is heard', async () => {
    let time = 0;
    const store = await SessionStore.open(undefined, () => ++time);
    const asks = { tool: 'Bash', text: 'npm test' };
    const request = { event: 'PermissionRequest', state: 'waiting' } as const;
    expect(store.heard(hook({ ...request, last: asks }))).toMatchObject({ last: asks, since: 1 });
    // The same question, six seconds later: its notification says less.
    const told = { event: 'Notification', state: 'waiting', last: { text: 'Permission' } } as const;
    expect(store.heard(hook(told))).toMatchObject({ last: asks, since: 1, time: 2 });
    expect(store.heard(hook({ last: undefined }))).toMatchObject({ last: asks, since: 3 });
    // Not what a subagent does; but what it asks.
    const inside = { subagent: true, last: { tool: 'Read', text: 'a.ts' } } as const;
    expect(store.heard(hook(inside))).toMatchObject({ last: asks, since: 3 });
    expect(store.heard(hook(told))).toMatchObject({ last: told.last, since: 5 });
  });

  it('keep the model, its effort and its window, through a hook that doesn’t tell them', async () => {
    const store = await SessionStore.open(join(dir, 'm', 'sessions.json'));
    expect(store.heard(hook({}))).not.toHaveProperty('model');
    const told = { model: 'claude-haiku-5-5', effort: 'medium', window: 1000000 };
    expect(store.heard(hook(told))).toMatchObject(told);
    expect(store.heard(hook({ event: 'UserPromptSubmit', prompt: 'Go' }))).toMatchObject(told);
    expect(store.heard(hook({ effort: 'high' }))).toMatchObject({ ...told, effort: 'high' });
    await store.saved();
  });

  it('take in one there was before, done; one kept already stays as it is', async () => {
    const file = join(dir, 'a', 'sessions.json');
    const store = await SessionStore.open(file, () => 9);
    const past = { id: 'old', name: 'Old', cwd: '/r', branch: 'main', time: 5, transcript: '/t' };
    const kept = { id: 'old', name: 'Old', cwd: '/r', state: 'done', time: 5, transcript: '/t' };
    expect(store.adopt({ ...past, said: { id: 'p', text: 'x' } })).toEqual(kept);
    store.rename('old', 'Mine');
    expect(store.adopt(past)).toEqual({ ...kept, name: 'Mine', given: 'Mine' });
    await store.saved();
    expect((await SessionStore.open(file)).list()).toEqual([
      { ...kept, name: 'Mine', given: 'Mine' },
    ]);
  });

  it('take the name given in Claude Code once, a name given here since staying', async () => {
    const store = await SessionStore.open(undefined);
    expect(store.titled('s1', { title: 'Not kept' })).toBeUndefined();
    const { sessionId: id } = hook({}) as { sessionId: string };
    store.heard(hook({}));
    expect(store.titled(id, { title: 'Inside' })).toMatchObject({ name: 'Inside' });
    expect(store.titled(id, { title: 'Inside' })).toBeUndefined();
    store.rename(id, 'Mine');
    // Through its hooks too.
    store.heard(hook({}));
    expect(store.titled(id, { title: 'Inside' })).toBeUndefined();
    expect(store.get(id)).toMatchObject({ name: 'Mine', given: 'Mine' });
    expect(store.titled(id, { title: 'Inside again' })).toMatchObject({ name: 'Inside again' });
    expect(store.get(id)).not.toHaveProperty('given');
    // One adopted has had the name it was given.
    store.adopt({ id: 'old', name: 'Old', title: 'Old', cwd: '/r', time: 1, transcript: '/t' });
    store.rename('old', 'New');
    expect(store.titled('old', { title: 'Old' })).toBeUndefined();
  });

  it('keep a name given here for Claude Code until it has it', async () => {
    const file = join(dir, 'given', 'sessions.json');
    const store = await SessionStore.open(file);
    const { id } = store.heard(hook({})) as { id: string };
    store.rename(id, 'Mine');
    await store.saved();
    expect((await SessionStore.open(file)).get(id)).toMatchObject({ given: 'Mine' });
    expect(store.titled(id, { title: 'Mine' })).toMatchObject({ name: 'Mine', title: 'Mine' });
    expect(store.get(id)).not.toHaveProperty('given');
    // Back to the one it still has there, before it was told another: nothing to tell.
    store.rename(id, 'Other');
    expect(store.rename(id, 'Mine')).not.toHaveProperty('given');
    await store.saved();
  });

  it('take the name Claude Code made, in place of the first prompt, not of one the user gave', async () => {
    const store = await SessionStore.open(undefined);
    const { sessionId: id } = hook({}) as { sessionId: string };
    store.heard(hook({ event: 'UserPromptSubmit', prompt: 'Fix the thing that broke' }));
    expect(store.titled(id, {})).toBeUndefined();
    expect(store.titled(id, { summary: 'Broken thing' })).toMatchObject({ name: 'Broken thing' });
    expect(store.titled(id, { summary: 'Broken thing' })).toBeUndefined();
    store.heard(hook({ event: 'UserPromptSubmit', prompt: 'And that' }));
    expect(store.get(id)).toMatchObject({ name: 'Broken thing' });
    store.rename(id, 'Mine');
    expect(store.titled(id, { summary: 'Broken thing' })).toBeUndefined();
    store.titled(id, { title: 'Mine', summary: 'Broken thing' });
    expect(store.titled(id, { title: 'Mine', summary: 'Broken thing' })).toBeUndefined();
    expect(store.get(id)).toMatchObject({ name: 'Mine' });
  });

  it('say why they couldn’t be kept', async () => {
    // A folder where the file goes.
    const file = join(dir, 'x', 'folder');
    const store = await SessionStore.open(file);
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    writeFileSync(join(dir, 'x'), 'a file where the folder goes');
    store.heard(hook({}));
    await store.saved();
    expect(failed).toHaveBeenCalledWith('Keeping the sessions failed', expect.anything());
    failed.mockRestore();
    rmSync(join(dir, 'x'));
    expect(() => readFileSync(file)).toThrow();
  });
});
