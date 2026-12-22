import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { promptsOf, readPrompts } from '../src/transcripts.js';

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
