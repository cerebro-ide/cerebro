import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  chatOf,
  contextOf,
  promptsOf,
  readChat,
  readPrompts,
  TranscriptWatch,
} from '../src/transcripts.js';

/** A transcript entry, as Claude Code writes them (measured, 2.1.354). */
const user = (uuid: string, content: unknown, extra: object = {}) =>
  JSON.stringify({
    type: 'user',
    uuid,
    timestamp: '2026-12-22T03:00:00.000Z',
    message: { role: 'user', content },
    ...extra,
  });

describe('a session’s prompts', () => {
  it('are its user’s prompts, in order, not tool results, skills, subagents, commands or tasks', () => {
    const text = [
      JSON.stringify({ type: 'session-owner' }),
      user('1', 'Fix the bug'),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Done' }] } }),
      user('2', [{ type: 'tool_result', content: 'ok' }]),
      user('3', [{ type: 'text', text: 'Base directory for this skill' }], { isMeta: true }),
      user('4', 'A subagent’s task', { isSidechain: true }),
      user('5', '<local-command-caveat>Caveat</local-command-caveat>', { isMeta: true }),
      user('6', '<command-name>/usage</command-name>'),
      user('6b', '<task-notification>\n<task-id>b1</task-id>', {
        origin: { kind: 'task-notification' },
      }),
      user('7', [
        { type: 'text', text: 'Look at this' },
        { type: 'image', source: {} },
        { type: 'text', text: 'and this' },
      ]),
      user('8', 7),
      user(9 as unknown as string, 'No id'),
      JSON.stringify({ type: 'user', uuid: '10', message: { content: 'No time' } }),
      JSON.stringify({ type: 'user', uuid: '11', timestamp: 'x', message: null }),
      'not json',
      '',
    ].join('\n');
    expect(promptsOf(text)).toEqual([
      { id: '1', text: 'Fix the bug', time: Date.parse('2026-12-22T03:00:00.000Z') },
      { id: '7', text: 'Look at this\nand this', time: Date.parse('2026-12-22T03:00:00.000Z') },
    ]);
  });

  it('are read from its file; none if it can’t be read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cerebro-transcript-'));
    const file = join(dir, 's.jsonl');
    writeFileSync(file, `${user('1', 'Hello')}\n`);
    expect((await readPrompts(file)).map((p) => p.text)).toEqual(['Hello']);
    expect(await readPrompts(join(dir, 'none.jsonl'))).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('a session’s conversation', () => {
  const assistant = (uuid: string, content: unknown[], extra: object = {}) =>
    JSON.stringify({ type: 'assistant', uuid, message: { role: 'assistant', content }, ...extra });
  const result = (uuid: string, id: string, content: unknown, error?: boolean) =>
    user(uuid, [
      { type: 'tool_result', tool_use_id: id, content, ...(error ? { is_error: true } : {}) },
    ]);

  it('is its prompts, replies and tool calls with their results, in order; not thinking', () => {
    const time = Date.parse('2026-12-22T03:00:00.000Z');
    const text = [
      user('p1', 'Fix it'),
      assistant('a1', [{ type: 'thinking', thinking: 'Hmm' }]),
      assistant('a2', [
        { type: 'text', text: 'Looking **now**.' },
        { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } },
      ]),
      result('r1', 't1', 'a.ts'),
      assistant('a3', [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/x' } }]),
      result(
        'r2',
        't2',
        [{ type: 'text', text: 'line' }, { type: 'image' }, { type: 'other' }],
        true,
      ),
      assistant('a4', [{ type: 'tool_use', id: 't3', name: 'Write', input: {} }]),
      result('r3', 'unknown', 'lost'),
      result('r4', 't3', 7),
      assistant('a5', [{ type: 'text', text: 'Done.' }]),
      // A subagent's, entries without an id, and other shapes: not shown.
      assistant('s1', [{ type: 'text', text: 'Sub' }], { isSidechain: true }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'x' }] } }),
      assistant('a6', [
        { type: 'text', text: 1 },
        { type: 'tool_use', id: 1, name: 'X' },
      ]),
      JSON.stringify({ type: 'system', uuid: 'y', message: { content: 'not a list' } }),
      user('u9', [{ type: 'text', text: 'A prompt in blocks' }]),
      'not json',
    ].join('\n');
    expect(chatOf(text)).toEqual([
      { kind: 'prompt', id: 'p1', text: 'Fix it', time },
      { kind: 'reply', id: 'a2:0', text: 'Looking **now**.' },
      { kind: 'tool', id: 't1', name: 'Bash', input: { command: 'ls' }, result: 'a.ts' },
      {
        kind: 'tool',
        id: 't2',
        name: 'Read',
        input: { file_path: '/x' },
        result: 'line\n[image]',
        error: true,
      },
      { kind: 'tool', id: 't3', name: 'Write', input: {}, result: '' },
      { kind: 'reply', id: 'a5:0', text: 'Done.' },
      { kind: 'prompt', id: 'u9', text: 'A prompt in blocks', time },
    ]);
  });

  it('is read from its file; none if it can’t be read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cerebro-chat-'));
    const file = join(dir, 's.jsonl');
    writeFileSync(file, `${user('1', 'Hello')}\n`);
    expect(await readChat(file)).toEqual({
      entries: [expect.objectContaining({ kind: 'prompt' })],
    });
    const usage = { input_tokens: 2, cache_creation_input_tokens: 5, cache_read_input_tokens: 3 };
    appendFileSync(file, `${JSON.stringify({ type: 'assistant', message: { usage } })}\n`);
    expect((await readChat(file)).context).toBe(10);
    expect(await readChat(join(dir, 'none.jsonl'))).toEqual({ entries: [] });
    rmSync(dir, { recursive: true, force: true });
  });

  it('has the tokens in its context after its last answer, what was cached included', () => {
    const answer = (usage: unknown, more = {}) =>
      JSON.stringify({ type: 'assistant', uuid: 'a', message: { usage }, ...more });
    expect(contextOf(user('1', 'Hello'))).toBeUndefined();
    // Measured on 2.1.353: 2 + 15,791 + 10,714, the status line's 26,507.
    const first = {
      input_tokens: 2,
      output_tokens: 63,
      cache_creation_input_tokens: 15791,
      cache_read_input_tokens: 10714,
    };
    expect(contextOf(answer(first))).toBe(26507);
    // The last answer's; not a subagent's, nor one without counts; the cache's counts if any.
    const text = [
      answer(first),
      answer({ input_tokens: 40 }),
      answer({ input_tokens: 9000 }, { isSidechain: true }),
      answer(null),
      answer({ input_tokens: 'x' }),
      'garbled',
      JSON.stringify({ type: 'assistant' }),
    ].join('\n');
    expect(contextOf(text)).toBe(40);
  });
});

describe('watching transcripts', () => {
  it('tells of a transcript’s writes, gathered, and of the new one once it moves', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'cerebro-transcripts-'));
    const first = join(folder, 'a.jsonl');
    const moved = join(folder, 'b.jsonl');
    writeFileSync(first, '');
    writeFileSync(moved, '');
    const changed = vi.fn();
    const watch = new TranscriptWatch(changed);
    watch.watch('s', first);
    watch.watch('s', first);
    appendFileSync(first, 'one\n');
    appendFileSync(first, 'two\n');
    await vi.waitFor(() => {
      expect(changed).toHaveBeenCalledWith('s');
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(changed).toHaveBeenCalledTimes(1);
    // Moved: the old one no longer watched.
    watch.watch('s', moved);
    appendFileSync(first, 'three\n');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(changed).toHaveBeenCalledTimes(1);
    appendFileSync(moved, 'one\n');
    await vi.waitFor(() => {
      expect(changed).toHaveBeenCalledTimes(2);
    });
    // Not there: nothing watched, nothing thrown.
    watch.watch('t', join(folder, 'none.jsonl'));
    // Closed while gathering: nothing told after.
    appendFileSync(moved, 'two\n');
    await new Promise((resolve) => setTimeout(resolve, 20));
    watch.closeAll();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(changed).toHaveBeenCalledTimes(2);
    rmSync(folder, { recursive: true, force: true });
  });
});
