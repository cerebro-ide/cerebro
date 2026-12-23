import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { toSlashes } from '../src/files.js';
import { git } from '../src/git.js';
import { claudeTranscripts, projectAt, SessionHistory, titlesIn } from '../src/session-history.js';

const folder = mkdtempSync(join(tmpdir(), 'cerebro-history-'));
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

const line = (entry: object) => `${JSON.stringify(entry)}\n`;
const user = (uuid: string, content: unknown, extra: object = {}) =>
  line({
    type: 'user',
    uuid,
    timestamp: '2026-12-22T03:00:00.000Z',
    message: { role: 'user', content },
    ...extra,
  });
const reply = (uuid: string, content: unknown, extra: object = {}) =>
  line({ type: 'assistant', uuid, message: { role: 'assistant', content }, ...extra });
const words = (text: string) => ({ type: 'text', text });

/** A session's transcript, last written at `time` (in seconds). */
function write(id: string, time: number, text: string, project = 'p'): string {
  const file = join(folder, project, `${id}.jsonl`);
  mkdirSync(join(folder, project), { recursive: true });
  writeFileSync(file, text);
  utimesSync(file, time, time);
  return file;
}

const at = { cwd: '/r/shop', gitBranch: 'main' };
const promo = write(
  'promo',
  300,
  user('p1', 'Fix the total', at) +
    reply('a1', [words('Looking.'), { type: 'tool_use', id: 't', name: 'Bash', input: {} }]) +
    user('r1', [{ type: 'tool_result', tool_use_id: 't', content: 'a Promo Code in a file' }]) +
    reply('a2', [
      { type: 'thinking', thinking: 'the promo code' },
      words(`Done:\n${'so '.repeat(30)}the PROMO “code” is applied first\nThat’s all`),
    ]) +
    user('p2', 'And the promo “code” again?', { ...at, cwd: '/r/shop/.claude/worktrees/x' }) +
    line({ type: 'ai-title', aiTitle: 'Total off by one' }),
);
write(
  'named',
  200,
  user('n1', 'Something', { cwd: '/r/shopping' }) +
    line({ type: 'custom-title', customTitle: 'Promo “code” rounding' }),
  'q',
);
const plain = write('plain', 100, user('q1', 'Rename it\nplease', at));
write('empty', 400, line({ type: 'ai-title', aiTitle: 'Nothing said' }));
write('no-name', 400, line({ type: 'system', cwd: '/r' }) + 'not json\nnull\n');
writeFileSync(join(folder, 'p', 'notes.txt'), 'promo');
writeFileSync(join(folder, 'a file'), 'promo');
// Can't be read as a transcript.
mkdirSync(join(folder, 'p', 'folder.jsonl'));

const ids = (sessions: { id: string }[]) => sessions.map((session) => session.id);

describe('every session there has been', () => {
  const history = new SessionHistory(folder);

  it('is listed, the last written first, with the name, folder and branch it last had', async () => {
    expect(await history.find(' ')).toEqual([
      {
        id: 'promo',
        name: 'Total off by one',
        cwd: '/r/shop/.claude/worktrees/x',
        branch: 'main',
        time: 300_000,
        transcript: promo,
      },
      expect.objectContaining({ id: 'named', name: 'Promo “code” rounding', cwd: '/r/shopping' }),
      {
        id: 'plain',
        name: 'Rename it',
        cwd: '/r/shop',
        branch: 'main',
        time: 100_000,
        transcript: plain,
      },
    ]);
    expect(ids(await history.list(['/r/shop']))).toEqual(['promo', 'plain']);
    expect(ids(await history.list([]))).toEqual([]);
    expect(await history.get('plain')).toMatchObject({ name: 'Rename it' });
    expect(await history.get('none')).toBeUndefined();
  });

  it('is found by its name and what was said, in any case, at the first message that has it', async () => {
    const [first, second, ...none] = await history.find('promo “code”');
    expect(none).toEqual([]);
    // Neither the tool's output nor the thinking; the line it's in, cut short before it.
    expect(first).toMatchObject({ id: 'promo', said: { id: 'a2:1' } });
    expect(first?.said?.text).toMatch(/^…(so |o )+the PROMO “code” is applied first$/);
    expect(second).toMatchObject({ id: 'named' });
    expect(second).not.toHaveProperty('said');
    expect(ids(await history.find('promo “code”', ['/r/shopping']))).toEqual(['named']);
    expect((await history.find('looking.'))[0]?.said).toEqual({ id: 'a1:0', text: 'Looking.' });
    expect((await history.find('it\nplease'))[0]?.said).toEqual({ id: 'q1', text: 'Rename it' });
    // A tool's output alone; a regular expression's signs.
    expect(await history.find('in a file')).toEqual([]);
    expect(await history.find('Look.ng')).toEqual([]);
  });

  it('is read again when it’s written to, and lines longer than what’s read at once', async () => {
    const long = 'x'.repeat(600_000);
    const file = write('grows', 500, user('g1', 'First', at));
    expect((await history.list())[0]?.name).toBe('First');
    appendFileSync(
      file,
      reply('g2', [words(`${long} needle ${long}`)]) +
        line({ type: 'ai-title', aiTitle: 'Named since' }) +
        reply('g3', [words('And'), words('the end’s word')]).trimEnd(),
    );
    const [grown] = await history.find('needle');
    expect(grown).toMatchObject({ id: 'grows', name: 'Named since', cwd: '/r/shop' });
    expect(grown?.said?.id).toBe('g2:0');
    expect(grown?.said?.text).toHaveLength(201);
    expect((await history.find('end’s word'))[0]?.said?.id).toBe('g3:1');
    rmSync(file);
    expect(ids(await history.list())).not.toContain('grows');
  });

  it('stops a search for the next', async () => {
    const [before, after] = await Promise.all([history.find('Looking'), history.find('please')]);
    expect(before.filter((session) => session.said)).toEqual([]);
    expect(ids(after)).toEqual(['plain']);
  });

  it('is none without the folder, and says when it can’t search', async () => {
    const none = new SessionHistory(join(folder, 'none'));
    expect(await none.find('')).toEqual([]);
    await expect(none.find('x')).resolves.toEqual([]);
    await expect(new SessionHistory(folder, join(folder, 'no-rg')).find('x')).rejects.toThrow(
      'ENOENT',
    );
  });

  it('is in Claude Code’s folder, where it’s said to be', () => {
    expect(claudeTranscripts({ CLAUDE_CONFIG_DIR: '/c' })).toBe(join('/c', 'projects'));
    expect(claudeTranscripts({})).toBe(join(homedir(), '.claude', 'projects'));
  });
});

describe('the project a session’s folder is in', () => {
  it('is its repository’s main worktree, the folder outside one, none once it’s gone', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-project-')));
    const run = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b.c', ...args], {
        cwd: join(root, 'repo'),
      });
    mkdirSync(join(root, 'repo', 'src'), { recursive: true });
    mkdirSync(join(root, 'plain'));
    run('init', '-q');
    run('commit', '-q', '--allow-empty', '-m', 'x');
    run('worktree', 'add', '-q', '../linked');
    const repo = toSlashes(join(root, 'repo'));
    expect(await projectAt(join(root, 'repo', 'src'), git)).toBe(repo);
    expect(await projectAt(join(root, 'linked'), git)).toBe(repo);
    expect(await projectAt(join(root, 'plain'), git)).toBe(join(root, 'plain'));
    expect(await projectAt(join(root, 'gone'), git)).toBeUndefined();
    // A repository whose git folder is elsewhere: its worktree.
    mkdirSync(join(root, 'apart'));
    execFileSync('git', [
      'init',
      '-q',
      '--separate-git-dir',
      join(root, 'store'),
      join(root, 'apart'),
    ]);
    expect(await projectAt(join(root, 'apart'), git)).toBe(toSlashes(join(root, 'apart')));
    rmSync(root, { recursive: true, force: true });
  });
});

it('tells the names given and made in Claude Code from a transcript’s end, none from one without', async () => {
  expect(await titlesIn(join(folder, 'q', 'named.jsonl'))).toEqual({
    title: 'Promo “code” rounding',
  });
  expect(await titlesIn(promo)).toEqual({ summary: 'Total off by one' });
  expect(await titlesIn(plain)).toEqual({});
  expect(await titlesIn(join(folder, 'p', 'gone.jsonl'))).toEqual({});
});
