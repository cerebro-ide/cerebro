import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { Transcript, Transcripts, TranscriptWatch, type Chat } from '../src/transcripts.js';

/** A transcript entry, as Claude Code writes them (measured, 2.1.354). */
const user = (uuid: string, content: unknown, extra: object = {}) =>
  JSON.stringify({
    type: 'user',
    uuid,
    timestamp: '2026-12-22T03:00:00.000Z',
    message: { role: 'user', content },
    ...extra,
  });

const dir = mkdtempSync(join(tmpdir(), 'cerebro-transcript-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
let files = 0;
/** A transcript of these lines, and its file. */
function transcript(...lines: string[]) {
  const file = join(dir, `${String(++files)}.jsonl`);
  writeFileSync(file, lines.map((line) => `${line}\n`).join(''));
  return { file, read: new Transcript(file) };
}

describe('a session’s prompts', () => {
  it('are its user’s prompts, in order, not tool results, skills, subagents, commands or tasks', async () => {
    const text = [
      JSON.stringify({ type: 'session-owner' }),
      user('1', 'Fix the bug'),
      JSON.stringify({
        type: 'assistant',
        uuid: 'a',
        message: { content: [{ type: 'text', text: 'Done' }] },
      }),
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
    expect(await transcript(text).read.prompts()).toEqual([
      { id: '1', text: 'Fix the bug', time: Date.parse('2026-12-22T03:00:00.000Z') },
      { id: '7', text: 'Look at this\nand this', time: Date.parse('2026-12-22T03:00:00.000Z') },
    ]);
  });
});

/** A prompt sent while Claude worked, as Claude Code writes one (measured, 2.1.356). */
const queued = (uuid: string, prompt: unknown, extra: object = {}) =>
  JSON.stringify({
    type: 'attachment',
    uuid,
    timestamp: '2026-12-22T03:00:00.000Z',
    attachment: { type: 'queued_command', commandMode: 'prompt', prompt, ...extra },
  });

describe('what a session’s user sent', () => {
  it('is also what was sent while Claude worked, not a compaction’s summary or others’ messages', async () => {
    const { read } = transcript(
      user('1', 'Fix the bug'),
      queued('2', 'and the tests'),
      queued('3', [{ type: 'image' }, { type: 'text', text: 'like this' }]),
      queued('4', '<task-notification>…', { commandMode: 'task-notification' }),
      queued('5', '<agent-message>…', { isMeta: true }),
      queued('6', undefined, { type: 'date' }),
      JSON.stringify({ type: 'attachment', uuid: '7', attachment: null }),
      user('8', 'This session is being continued…', { isCompactSummary: true }),
      user('9', [{ type: 'image' }]),
      user('10', []),
    );
    expect((await read.prompts()).map(({ id, text }) => [id, text])).toEqual([
      ['1', 'Fix the bug'],
      ['2', 'and the tests'],
      ['3', 'like this'],
      ['9', '[image]'],
      ['10', ''],
    ]);
  });
});

describe('a session’s conversation', () => {
  const assistant = (uuid: string, content: unknown[], extra: object = {}) =>
    JSON.stringify({ type: 'assistant', uuid, message: { role: 'assistant', content }, ...extra });
  const result = (uuid: string, id: string, content: unknown, error?: boolean) =>
    user(uuid, [
      { type: 'tool_result', tool_use_id: id, content, ...(error ? { is_error: true } : {}) },
    ]);

  it('says the first line an edit or a write changed, when its result’s patch does', async () => {
    const hunk = (newStart: unknown, lines: unknown) => ({ oldStart: 1, newStart, lines });
    const edited = { oldString: 'b' };
    const results: [unknown, number | undefined][] = [
      [{ ...edited, structuredPatch: [hunk(5, [' a', ' a', '-b', '+c', ' d'])] }, 7],
      [{ ...edited, structuredPatch: [hunk(5, ['+a', ' a'])] }, 6],
      // An edit's with more than the edit in it; a write's.
      [{ ...edited, structuredPatch: [hunk(5, ['-b']), hunk(20, ['-b'])] }, undefined],
      [{ structuredPatch: [hunk(5, ['+b']), hunk(20, ['-b'])] }, 5],
      // A new file's, and other shapes.
      [{ structuredPatch: [] }, undefined],
      [{ structuredPatch: [hunk('5', ['+b'])] }, undefined],
      [{ structuredPatch: [hunk(5, '+b')] }, undefined],
      ['Error: no such file', undefined],
      [undefined, undefined],
    ];
    const text = results
      .flatMap(([toolUseResult], i) => [
        assistant(`a${String(i)}`, [{ type: 'tool_use', id: `t${String(i)}`, name: 'Edit' }]),
        user(
          `r${String(i)}`,
          [{ type: 'tool_result', tool_use_id: `t${String(i)}`, content: '' }],
          {
            toolUseResult,
          },
        ),
      ])
      .join('\n');
    const { entries } = await transcript(text).read.chat();
    expect(entries.map((entry) => 'line' in entry && entry.line)).toEqual(
      results.map(([, line]) => line ?? false),
    );
  });

  it('is its prompts, replies and tool calls with their results, in order; not thinking', async () => {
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
    expect((await transcript(text).read.chat()).entries).toEqual([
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

  it('has a tool’s result without the terminal’s colours', async () => {
    const call = (id: string) => assistant(id, [{ type: 'tool_use', id, name: 'Bash', input: {} }]);
    const { read } = transcript(
      call('1'),
      result('r1', '1', '\u001b[1m\u001b[32m✓\u001b[0m a.test.ts [32m]'),
      call('2'),
      result('r2', '2', [{ type: 'text', text: '\u001b[31mfailed\u001b[39m' }]),
    );
    expect((await read.chat()).entries).toMatchObject([
      { result: '✓ a.test.ts [32m]' },
      { result: 'failed' },
    ]);
  });

  it('notes a turn stopped and a compaction, and marks an answer that failed', async () => {
    const system = (uuid: string, subtype: string, content?: string) =>
      JSON.stringify({ type: 'system', uuid, subtype, content });
    const { read } = transcript(
      user('1', [{ type: 'text', text: '[Request interrupted by user for tool use]' }]),
      system('2', 'compact_boundary', 'Conversation compacted'),
      system('3', 'compact_boundary'),
      system('4', 'turn_duration', '3 s'),
      assistant('5', [{ type: 'text', text: 'You’ve hit your limit' }], {
        isApiErrorMessage: true,
      }),
    );
    expect((await read.chat()).entries).toEqual([
      { kind: 'note', id: '1', text: 'Request interrupted by user for tool use' },
      { kind: 'note', id: '2', text: 'Conversation compacted' },
      { kind: 'reply', id: '5:0', text: 'You’ve hit your limit', error: true },
    ]);
    expect(await read.prompts()).toEqual([]);
  });

  it('is read on as it’s written, giving a page what changed since it read it', async () => {
    const { file, read } = transcript(
      user('p1', 'One'),
      assistant('a1', [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }]),
      assistant('a2', [{ type: 'text', text: 'Meanwhile' }]),
    );
    const texts = (chat: Chat) =>
      chat.entries.map((e) => (e.kind === 'tool' ? `${e.name}: ${e.result ?? '…'}` : e.text));
    const first = await read.chat();
    expect([first.from, texts(first)]).toEqual([0, ['One', 'Bash: …', 'Meanwhile']]);
    // Nothing written since: nothing given.
    const same = await read.chat({ had: first });
    expect([same.from, same.entries]).toEqual([3, []]);
    // A line half written waits for its end, a character of it cut in two; a tool's result changes its call.
    const line = Buffer.from(`${user('p2', 'Deux é')}\n`);
    const cut = line.indexOf('é') + 1;
    appendFileSync(file, `${result('r1', 't1', 'ok')}\n`);
    appendFileSync(file, line.subarray(0, cut));
    const second = await read.chat({ had: same });
    expect([second.from, texts(second)]).toEqual([1, ['Bash: ok', 'Meanwhile']]);
    appendFileSync(file, line.subarray(cut));
    const third = await read.chat({ had: second });
    expect([third.from, texts(third)]).toEqual([3, ['Deux é']]);
    // A page with an earlier reading, or another transcript's, or none.
    expect((await read.chat({ had: first })).from).toBe(1);
    expect((await read.chat({ had: { ...third, of: 'another' } })).from).toBe(0);
    expect(texts(await read.chat())).toEqual(['One', 'Bash: ok', 'Meanwhile', 'Deux é']);
    // Written anew: read from its start.
    writeFileSync(file, `${user('p3', 'New')}\n`);
    const anew = await read.chat({ had: third });
    expect([anew.from, texts(anew)]).toEqual([0, ['New']]);
  });

  it('is given from its end, and earlier entries as asked', async () => {
    const lines = Array.from({ length: 450 }, (_, i) => user(`p${String(i)}`, String(i)));
    const { file, read } = transcript(...lines);
    const given = (chat: Chat) => [chat.first, chat.from, chat.entries.length];
    const end = await read.chat();
    expect(given(end)).toEqual([250, 250, 200]);
    // As it's written: from where the page has it.
    appendFileSync(file, `${user('p450', '450')}\n`);
    const grown = await read.chat({ had: end });
    expect(given(grown)).toEqual([250, 450, 1]);
    // More, up to the first; or from a prompt on, if it's before what the page has.
    const more = await read.chat({ had: grown, earlier: true });
    expect(given(more)).toEqual([50, 50, 401]);
    expect(given(await read.chat({ had: more, earlier: true }))).toEqual([0, 0, 451]);
    expect(given(await read.chat({ had: more, prompt: 'p20' }))).toEqual([20, 20, 431]);
    expect(given(await read.chat({ had: more, prompt: 'p100' }))).toEqual([50, 451, 0]);
    expect(given(await read.chat({ had: more, prompt: 'none' }))).toEqual([50, 451, 0]);
  });

  it('is read however long its lines are, in pieces', async () => {
    const long = 'x'.repeat(3_000_000);
    const { read } = transcript(user('1', long), user('2', 'After'));
    expect((await read.prompts()).map((p) => p.text.length)).toEqual([long.length, 5]);
  });

  it('is none if its file can’t be read, until it can', async () => {
    const file = join(dir, 'late.jsonl');
    const kept = new Transcripts();
    const read = kept.of(file);
    expect(kept.of(file)).toBe(read);
    expect(await read.chat()).toMatchObject({ from: 0, entries: [] });
    writeFileSync(file, `${user('1', 'Hello')}\n`);
    expect((await read.chat()).entries).toHaveLength(1);
  });

  it('has the tokens in its context after its last answer, what was cached included', async () => {
    const contextOf = async (text: string) => (await transcript(text).read.chat()).context;
    const answer = (usage: unknown, more = {}) =>
      JSON.stringify({ type: 'assistant', uuid: 'a', message: { usage }, ...more });
    expect(await contextOf(user('1', 'Hello'))).toBeUndefined();
    // Measured on 2.1.353: 2 + 15,791 + 10,714, the status line's 26,507.
    const first = {
      input_tokens: 2,
      output_tokens: 63,
      cache_creation_input_tokens: 15791,
      cache_read_input_tokens: 10714,
    };
    expect(await contextOf(answer(first))).toBe(26507);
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
    expect(await contextOf(text)).toBe(40);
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
