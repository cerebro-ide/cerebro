import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  git,
  listChangesBetween,
  listTurns,
  snapshot,
  bytesAt,
  TurnRecorder,
  TURNS,
  worktreeAt,
} from '../src/index.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-turns-')));
const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' });

/** A new repository; with a first commit, unless `empty`. */
function repository(name: string, empty = false): string {
  const repo = join(root, name);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  if (!empty) {
    writeFileSync(join(repo, 'a.txt'), 'a');
    run(repo, 'add', '.');
    run(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
  }
  return repo;
}

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('snapshots', () => {
  it('commit every file git doesn’t ignore, leaving the index as it was', async () => {
    const repo = repository('snapshot');
    writeFileSync(join(repo, '.gitignore'), 'out/\n');
    writeFileSync(join(repo, 'b.txt'), 'b');
    writeFileSync(join(repo, 'staged.txt'), 's');
    run(repo, 'add', 'staged.txt');
    const head = run(repo, 'rev-parse', 'HEAD').trim();
    const commit = await snapshot(repo, head, 'message', git);
    expect(run(repo, 'ls-tree', '--name-only', commit).split('\n').filter(Boolean)).toEqual([
      '.gitignore',
      'a.txt',
      'b.txt',
      'staged.txt',
    ]);
    expect(run(repo, 'rev-parse', `${commit}^`).trim()).toBe(head);
    expect(run(repo, 'status', '--porcelain')).toBe('A  staged.txt\n?? .gitignore\n?? b.txt\n');
  });

  it('find a file changed as soon as the index was written, keeping its size and time', async () => {
    // Git trusts a file's size and time as the index has them, unless the file's time isn't before
    // the index's own ("racy git"): then it reads it. The index's copy must keep the index's time.
    const repo = repository('racy');
    run(repo, 'config', 'core.trustctime', 'false');
    run(repo, 'config', 'core.checkStat', 'minimal');
    const file = join(repo, 'a.txt');
    const time = 1_700_000_000;
    utimesSync(file, time, time);
    run(repo, 'add', 'a.txt');
    utimesSync(join(repo, '.git', 'index'), time, time);
    writeFileSync(file, 'b');
    utimesSync(file, time, time);
    const commit = await snapshot(repo, undefined, 'message', git);
    expect(run(repo, 'show', `${commit}:a.txt`)).toBe('b');
  });

  it('leave out other worktrees inside it, as Claude Code makes a session’s', async () => {
    const repo = repository('inside');
    run(repo, 'worktree', 'add', '-q', '-b', 'fix', join(repo, '.claude', 'worktrees', 'fix'));
    writeFileSync(join(repo, '.claude', 'b.txt'), 'b');
    const commit = await snapshot(repo, undefined, 'message', git);
    expect(run(repo, 'ls-tree', '-r', '--name-only', commit).split('\n').filter(Boolean)).toEqual([
      '.claude/b.txt',
      'a.txt',
    ]);
  });

  it('work in a repository without commits or an index', async () => {
    const repo = repository('empty', true);
    writeFileSync(join(repo, 'a.txt'), 'a');
    const commit = await snapshot(repo, undefined, 'message', git);
    expect(new TextDecoder().decode(await bytesAt(repo, commit, 'a.txt'))).toBe('a');
    expect(await bytesAt(repo, commit, 'missing.txt')).toBeUndefined();
  });
});

describe('turns', () => {
  it('are kept from a prompt to the turn’s end, the latest first', async () => {
    const repo = repository('turns');
    let time = 1000;
    const recorder = new TurnRecorder(git, () => time);
    await recorder.started('claude', repo, 'First');
    writeFileSync(join(repo, 'a.txt'), 'changed');
    // Another agent's turn ends without having started (the host started after it was sent).
    await recorder.ended('other');
    await recorder.ended('claude');
    time = 2000;
    const long = 'x'.repeat(300);
    await recorder.started('claude', repo, long);
    writeFileSync(join(repo, 'b.txt'), 'new');
    await recorder.ended('claude');
    // Others' refs, under the same name.
    run(repo, 'update-ref', `${TURNS}500-9`, 'HEAD');
    const tree = run(repo, 'rev-parse', 'HEAD^{tree}').trim();
    const other = run(
      repo,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit-tree',
      tree,
      '-m',
      '{}',
    );
    run(repo, 'update-ref', `${TURNS}400-9`, other.trim());

    const turns = await listTurns(repo, git);
    expect(turns.map((t) => [t.id, t.time, t.prompt])).toEqual([
      ['2000-2', 2000, 'x'.repeat(200)],
      ['1000-1', 1000, 'First'],
      ['500-9', 500, ''],
      ['400-9', 400, ''],
    ]);
    const [second, first] = turns as [(typeof turns)[0], (typeof turns)[0]];
    expect(await listChangesBetween(repo, first.start, first.end)).toEqual([
      { path: 'a.txt', status: 'modified' },
    ]);
    // What the second turn changed, not the first.
    expect(await listChangesBetween(repo, second.start, second.end)).toEqual([
      { path: 'b.txt', status: 'added' },
    ]);
    // Only this worktree sees them.
    run(repo, 'worktree', 'add', '-q', '-b', 'other', join(root, 'other'));
    expect(await listTurns(join(root, 'other'), git)).toEqual([]);
  });

  it('keep a turn cut short (no Stop comes after an interrupt) when the next prompt is sent', async () => {
    const repo = repository('interrupted');
    let time = 1000;
    const recorder = new TurnRecorder(git, () => time);
    await recorder.started('claude', repo, 'first prompt');
    writeFileSync(join(repo, 'interrupted.txt'), 'cut short');
    time = 2000;
    await recorder.started('claude', repo, 'second prompt');
    writeFileSync(join(repo, 'second.txt'), 'done');
    time = 3000;
    await recorder.ended('claude');
    const turns = await listTurns(repo, git);
    const [second, first] = turns as [(typeof turns)[0], (typeof turns)[0]];
    expect([first.prompt, second.prompt]).toEqual(['first prompt', 'second prompt']);
    expect(await listChangesBetween(repo, first.start, first.end)).toEqual([
      { path: 'interrupted.txt', status: 'added' },
    ]);
    expect(await listChangesBetween(repo, second.start, second.end)).toEqual([
      { path: 'second.txt', status: 'added' },
    ]);
    // One snapshot is the first's end and the second's start.
    expect(second.start).toBe(first.end);
  });

  it('keep the turns under way when the host stops, as cut short; others’ snapshots finished', async () => {
    const repo = repository('stopping');
    const other = repository('stopping-other');
    let time = 1000;
    const recorder = new TurnRecorder(git, () => time);
    await recorder.started('claude', repo, 'under way');
    await recorder.started('another', other, 'done before');
    writeFileSync(join(repo, 'half.txt'), 'half done');
    time = 2000;
    await recorder.ended('another');
    await recorder.endAll();
    const [turn] = await listTurns(repo, git);
    expect(turn?.prompt).toBe('under way');
    expect(await listChangesBetween(repo, turn?.start as string, turn?.end as string)).toEqual([
      { path: 'half.txt', status: 'added' },
    ]);
    expect(await listTurns(other, git)).toHaveLength(1);
    // Kept once: nothing's under way after.
    await recorder.endAll();
    expect(await listTurns(repo, git)).toHaveLength(1);
  });

  it('say their session, and go on in the worktree it enters, each worktree with its part', async () => {
    const repo = repository('entering');
    const own = join(root, 'entered');
    run(repo, 'worktree', 'add', '-q', '-b', 'entered', own);
    let time = 1000;
    const recorder = new TurnRecorder(git, () => time++);
    await recorder.started('claude', repo, 'Fix it in a worktree', 's1');
    writeFileSync(join(repo, 'before.txt'), 'x');
    // Where it was: nothing to move.
    await recorder.moved('claude', repo);
    await recorder.moved('claude', own);
    writeFileSync(join(own, 'fixed.txt'), 'x');
    await recorder.ended('claude');
    // No turn under way: none to move.
    await recorder.moved('claude', repo);
    for (const [worktree, path] of [
      [repo, 'before.txt'],
      [own, 'fixed.txt'],
    ] as const) {
      const turns = await listTurns(worktree, git);
      expect(turns.map((t) => [t.prompt, t.session])).toEqual([['Fix it in a worktree', 's1']]);
      const [turn] = turns as [(typeof turns)[0]];
      expect(await listChangesBetween(worktree, turn.start, turn.end)).toEqual([
        { path, status: 'added' },
      ]);
    }
    // Sent its next prompt back in the first: the one cut short is kept where it was; one whose own
    // snapshot failed is let go.
    await recorder.started('claude', own, 'Cut short', 's1');
    await recorder.started('claude', repo, 'Back', 's1');
    await recorder.ended('claude');
    expect((await listTurns(own, git)).map((t) => t.prompt)).toContain('Cut short');
    expect((await listTurns(repo, git)).map((t) => t.prompt)).toContain('Back');
    recorder.started('claude', join(root, 'nowhere'), 'Lost').catch(() => undefined);
    await recorder.started('claude', repo, 'After', 's1');
    await recorder.ended('claude');
    expect((await listTurns(repo, git)).map((t) => t.prompt)).toContain('After');
  });

  it('are recorded where a folder is, if in the same repository', async () => {
    const repo = repository('places');
    const own = join(root, 'places-own');
    run(repo, 'worktree', 'add', '-q', '-b', 'own', own);
    mkdirSync(join(own, 'src'));
    // As git writes a path: with /, on Windows too.
    expect(await worktreeAt(join(own, 'src'), repo, git)).toBe(own.replaceAll('\\', '/'));
    expect(await worktreeAt(repository('places-other'), repo, git)).toBeUndefined();
    expect(await worktreeAt(root, repo, git)).toBeUndefined();
  });

  it('go on after a snapshot fails, and are kept however soon they end', async () => {
    const recorder = new TurnRecorder(git);
    const outside = join(root, 'not-a-repository');
    await expect(recorder.started('k', outside, 'p')).rejects.toThrow();
    const repo = repository('after-failure');
    // A turn that ends before its first snapshot is taken.
    void recorder.started('k', repo, 'p');
    await recorder.ended('k');
    expect(await listTurns(repo, git)).toHaveLength(1);
  });
});
