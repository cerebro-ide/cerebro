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
    });
    expect(store.list().map((s) => s.id)).toEqual(['s', 't']);
    // Renamed: kept so; a prompt after it doesn't name it again.
    expect(store.rename('t', 'Mine')?.name).toBe('Mine');
    expect(store.heard(hook({ sessionId: 't', prompt: 'Later' }))?.name).toBe('Mine');
    expect(store.rename('none', 'x')).toBeUndefined();
    await store.saved();
    const again = await SessionStore.open(file);
    expect(again.list()).toEqual(store.list());
  });

  it('are none from a file that can’t be read, and kept while the host runs without one', async () => {
    const file = join(dir, 'bad.json');
    const good = { id: 's', name: '', cwd: '/r', state: 'done', time: 1 };
    writeFileSync(
      file,
      JSON.stringify([
        null,
        { ...good, id: 1 },
        { ...good, name: 1 },
        { ...good, cwd: 1 },
        { ...good, state: 'gone' },
        { ...good, time: 'now' },
        { ...good, id: 'w', state: 'working' },
        { ...good, id: 'a', state: 'waiting' },
        good,
      ]),
    );
    expect((await SessionStore.open(file)).list().map((s) => s.id)).toEqual(['w', 'a', 's']);
    writeFileSync(file, JSON.stringify({ sessions: [] }));
    expect((await SessionStore.open(file)).list()).toEqual([]);
    writeFileSync(file, '{');
    expect((await SessionStore.open(file)).list()).toEqual([]);
    expect((await SessionStore.open(join(dir, 'none.json'))).list()).toEqual([]);
    const store = await SessionStore.open(undefined);
    store.heard(hook({}));
    await store.saved();
    expect(store.list()).toHaveLength(1);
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
