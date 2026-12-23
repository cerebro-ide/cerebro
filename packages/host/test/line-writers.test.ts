import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { git, type Git } from '../src/git.js';
import { inOrder, lineWriters } from '../src/line-writers.js';
import { listTurns, TurnRecorder, type Turn } from '../src/turns.js';

const OPTIONS = { ignoreWhitespace: true, movements: 'none' } as const;

describe('the snapshots, in the order they were taken', () => {
  /** A turn from `started` to `time`, in seconds; one with no end is under way. */
  const turn = (id: string, started: number, time?: number, start = `${id}-start`) => ({
    turn: { id, start, prompt: id, started: Math.floor(started) * 1000 },
    end: time === undefined ? undefined : `${id}-end`,
    time: time === undefined ? Infinity : time * 1000,
  });
  const told = (...turns: ReturnType<typeof turn>[]) =>
    [...inOrder(turns)].map(([hash, { turn, time }]) => [hash, turn?.id, time / 1000]);

  it('gives what’s in a turn’s end to the turn, and in a start to nobody', () => {
    expect(told(turn('b', 30, 40), turn('a', 10, 20))).toEqual([
      ['a-start', undefined, 10],
      ['a-end', 'a', 20],
      ['b-start', undefined, 30],
      ['b-end', 'b', 40],
    ]);
  });

  it('puts a start after an end in the same second, whose snapshot may be the same', () => {
    expect(told(turn('a', 10.1, 20.2), turn('b', 20.5, 20.9)).map(([hash]) => hash)).toEqual([
      'a-start',
      'a-end',
      'b-start',
      'b-end',
    ]);
    expect(told(turn('a', 10, 20.2), turn('b', 20.2, 30, 'a-end'))).toEqual([
      ['a-start', undefined, 10],
      ['a-end', 'a', 20.2],
      ['b-end', 'b', 30],
    ]);
    // Told a second after it was taken: still the first's.
    expect(told(turn('a', 10, 21), turn('b', 20.9, 30, 'a-end'))[1]).toEqual(['a-end', 'a', 21]);
  });

  it('keeps turns within one second in the order they ended', () => {
    const quick = [turn('c', 10.7, 10.8), turn('b', 10.4, 10.5), turn('a', 10.1, 10.2)];
    expect(told(...quick).map(([hash, by]) => [hash, by])).toEqual([
      ['a-start', undefined],
      ['a-end', 'a'],
      ['b-start', undefined],
      ['b-end', 'b'],
      ['c-start', undefined],
      ['c-end', 'c'],
    ]);
  });

  it('gives what changed before a start to the turn under way then, the last started of them', () => {
    expect(told(turn('a', 10, 50), turn('b', 20, 40), turn('c', 30, 45), turn('d', 60))).toEqual([
      ['a-start', undefined, 10],
      ['b-start', 'a', 50],
      ['c-start', 'b', 40],
      ['b-end', 'b', 40],
      ['c-end', 'c', 45],
      ['a-end', 'a', 50],
      ['d-start', undefined, 60],
    ]);
  });
});

describe('who wrote each line, with real git', () => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-writers-')));
  afterAll(() => {
    rmSync(repo, { recursive: true, force: true });
  });
  /** The time, in seconds: git's and the recorder's. */
  let clock = 1000;
  const run: Git = (cwd, args, env, input) =>
    git(cwd, args, { ...env, GIT_COMMITTER_DATE: `@${String(clock)} +0000` }, input);
  const turns = new TurnRecorder(run, () => clock * 1000);
  let text = '';
  const write = (added: string) => {
    clock += 10;
    text += `${added}\n`;
    writeFileSync(join(repo, 'f.txt'), text);
  };
  const ask = async (worktree = repo) =>
    lineWriters(
      worktree,
      'f.txt',
      text,
      await turns.underWay(worktree),
      run,
      OPTIONS,
      clock * 1000,
    );
  /** Each line with the prompt it came from, or none, and when. */
  const said = async () => {
    const found = await ask();
    const lines = text.trimEnd().split('\n');
    return found?.lines.map((place, i) => {
      const { turn, time } = found.writers[place] as (typeof found.writers)[number];
      return [lines[i], turn?.prompt, time / 1000];
    });
  };

  it('is the turn it was first seen after, the one under way, or none', async () => {
    execFileSync('git', ['init', '-q', repo]);
    write('first');
    await run(repo, ['add', '.']);
    await run(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first']);
    // No turns: nothing to say.
    expect(await ask()).toBeNull();
    clock = 2000;
    await turns.started('k', repo, 'One', 's1');
    write('one');
    // Under way: so far.
    expect(await said()).toEqual([
      ['first', undefined, 2000],
      ['one', 'One', 2010],
    ]);
    expect((await ask())?.writers[1]?.turn).toEqual({
      start: expect.any(String) as string,
      prompt: 'One',
      session: 's1',
      started: 2_000_000,
    });
    await turns.ended('k');
    write('mine');
    clock = 3000;
    await turns.started('k', repo, 'Two');
    write('two');
    // Another session's, at the same time: a line's the last one started's.
    await turns.started('j', repo, 'Three', 's3');
    write('three');
    expect((await said())?.slice(1)).toEqual([
      ['one', 'One', 2010],
      ['mine', undefined, 3000],
      ['two', 'Two', 3020],
      ['three', 'Three', 3020],
    ]);
    await turns.ended('j');
    clock += 5;
    await turns.ended('k');
    write('last\nlater');
    const found = await ask();
    expect(await said()).toEqual([
      ['first', undefined, 2000],
      ['one', 'One', 2010],
      ['mine', undefined, 3000],
      ['two', 'Two', 3025],
      ['three', 'Three', 3020],
      ['last', undefined, 3035],
      ['later', undefined, 3035],
    ]);
    expect(found?.writers[1]?.turn).toMatchObject({ id: '2010000-1', session: 's1' });
  });

  it('is as it was at a turn’s snapshot, asked for one; nothing at another commit', async () => {
    const [one] = (await listTurns(repo, run)).filter((turn) => turn.prompt === 'One');
    const at = (hash: string, then: string) =>
      lineWriters(repo, 'f.txt', then, [], run, OPTIONS, clock * 1000, hash);
    const { start, end } = one as Turn;
    const said = (found: Awaited<ReturnType<typeof at>>) =>
      found?.lines.map((place) => found.writers[place]?.turn?.prompt);
    expect(said(await at(start, 'first\n'))).toEqual([undefined]);
    expect(said(await at(end, 'first\none\n'))).toEqual([undefined, 'One']);
    expect(await at((await run(repo, ['rev-parse', 'HEAD'])).trim(), 'first\n')).toBeNull();
  });

  it('leaves out a turn whose start failed', async () => {
    await turns.started('x', join(repo, 'gone'), 'Lost').catch(() => undefined);
    expect(await turns.underWay(join(repo, 'gone'))).toEqual([]);
  });
});
