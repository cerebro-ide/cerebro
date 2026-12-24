import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  acceptSide,
  continueUpdate,
  git,
  type Git,
  listShelves,
  listStashes,
  savedMessage,
  resetToUpstream,
  update,
  type Updated,
} from '../src/index.js';

describe('updating the project, with real git', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-update-')));
  const run = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' });
  const commit = (cwd: string, message: string, file = `${message}.txt`, text = message) => {
    writeFileSync(join(cwd, file), text);
    run(cwd, 'add', '.');
    run(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message);
  };
  /**
   * A repository whose `main` tracks `origin/main`, with a shared file; and another clone, whose
   * pushes are what the update brings.
   */
  let clones = 0;
  const cloned = () => {
    const name = `r${String(++clones)}`;
    const remote = join(root, `${name}.git`);
    const repo = join(root, name);
    const other = join(root, `${name}-other`);
    run(root, 'init', '-q', '--bare', '-b', 'main', remote);
    run(root, 'init', '-q', '-b', 'main', repo);
    // The text as written, on every machine; and someone the update's merges commit as (CI's git
    // has no one).
    run(repo, 'config', 'core.autocrlf', 'false');
    run(repo, 'config', 'user.name', 't');
    run(repo, 'config', 'user.email', 't@t');
    commit(repo, 'first', 'shared.txt', 'one\ntwo\nthree\n');
    run(repo, 'remote', 'add', 'origin', remote);
    run(repo, 'push', '-q', '-u', 'origin', 'main');
    run(root, 'clone', '-q', '-c', 'core.autocrlf=false', remote, other);
    /** A commit pushed from the other clone. */
    const upstream = (message: string, file?: string, text?: string) => {
      commit(other, message, file, text);
      run(other, 'push', '-q', 'origin', 'main');
    };
    return { repo, upstream };
  };
  const merge = { method: 'merge', save: 'shelve' } as const;
  const rebase = { method: 'rebase', save: 'shelve' } as const;
  const subjects = (repo: string) => run(repo, 'log', '--format=%s').trim().split('\n');

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('says when there’s no branch, no upstream, or nothing to bring', async () => {
    const { repo } = cloned();
    expect(await update(repo, merge, git, git)).toEqual({ kind: 'nothing' });
    run(repo, 'checkout', '-q', '-b', 'alone');
    expect(await update(repo, merge, git, git)).toEqual({ kind: 'noUpstream', branch: 'alone' });
    run(repo, 'checkout', '-q', '--detach');
    expect(await update(repo, merge, git, git)).toEqual({ kind: 'detached' });
  });

  it('fetches with the remote commands’ git, and merges what the upstream brings', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs');
    upstream('more');
    commit(repo, 'mine');
    const start = run(repo, 'rev-parse', 'HEAD').trim();
    const remote = vi.fn(git);
    // HEAD before and after, for View Commits.
    expect(await update(repo, merge, git, remote)).toEqual({
      kind: 'updated',
      files: 2,
      commits: 2,
      range: { start, end: run(repo, 'rev-parse', 'HEAD').trim() },
      restored: true,
    });
    expect(remote).toHaveBeenCalledWith(repo, ['fetch', '--quiet', '--end-of-options', 'origin'], {
      GIT_TERMINAL_PROMPT: '0',
    });
    expect(subjects(repo)[0]).toMatch(/^Merge /);
  });

  it('rebases the branch on the upstream', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs');
    commit(repo, 'mine');
    expect(await update(repo, rebase, git, git)).toMatchObject({ kind: 'updated', commits: 1 });
    expect(subjects(repo)).toEqual(['mine', 'theirs', 'first']);
  });

  it('merges or rebases as git’s configuration says, by Branch Default', async () => {
    const { repo, upstream } = cloned();
    const by = { ...merge, method: 'branchDefault' } as const;
    /** Whether it rebased: no merge commit on top. */
    const rebased = async (name: string) => {
      upstream(name);
      commit(repo, `mine ${name}`);
      expect(await update(repo, by, git, git)).toMatchObject({ kind: 'updated' });
      return run(repo, 'log', '-1', '--format=%p').trim().split(' ').length === 1;
    };
    // Set here, whatever the machine's own says.
    run(repo, 'config', 'pull.rebase', 'false');
    expect(await rebased('one')).toBe(false);
    run(repo, 'config', 'pull.rebase', 'true');
    expect(await rebased('two')).toBe(true);
    // The branch's own first.
    run(repo, 'config', 'branch.main.rebase', 'no');
    expect(await rebased('three')).toBe(false);
    run(repo, 'config', 'branch.main.rebase', 'merges');
    run(repo, 'config', 'pull.rebase', 'false');
    expect(await rebased('four')).toBe(true);
    // Neither: a merge, git's own default.
    const bare: Git = (cwd, args, env, input) =>
      args[0] === 'config' ? Promise.reject(new Error('not set')) : git(cwd, args, env, input);
    upstream('five');
    commit(repo, 'mine five');
    await update(repo, by, bare, git);
    expect(run(repo, 'log', '-1', '--format=%p').trim().split(' ')).toHaveLength(2);
  });

  it('updates from another remote branch when asked (Pull’s with --rebase), without an upstream', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs');
    commit(repo, 'mine');
    run(repo, 'checkout', '-q', '-b', 'alone', 'HEAD~1');
    commit(repo, 'alone');
    const from = { remote: 'origin', branch: 'main' };
    expect(await update(repo, { ...rebase, from }, git, git)).toMatchObject({
      kind: 'updated',
      commits: 1,
    });
    expect(subjects(repo)).toEqual(['alone', 'theirs', 'first']);
    expect(await update(repo, { ...rebase, from }, git, git)).toEqual({ kind: 'nothing' });
  });

  it('makes the remote branch chosen the upstream when asked, updating or resetting', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs');
    const tracked = (branch: string) =>
      run(repo, 'for-each-ref', '--format=%(upstream:short)', `refs/heads/${branch}`).trim();
    const from = { remote: 'origin', branch: 'main', track: true };
    run(repo, 'checkout', '-q', '--no-track', '-b', 'alone');
    expect(await update(repo, { ...merge, from }, git, git)).toMatchObject({ kind: 'updated' });
    expect(tracked('alone')).toBe('origin/main');
    run(repo, 'checkout', '-q', '--no-track', '-b', 'other', 'HEAD~1');
    const save = 'shelve' as const;
    expect(
      await resetToUpstream(repo, { save, from: { ...from, track: false } }, git, git),
    ).toMatchObject({ kind: 'reset', upstream: 'origin/main' });
    expect(tracked('other')).toBe('');
    expect(subjects(repo)[0]).toBe('theirs');
  });

  it('merges another remote branch when asked (the branches popup’s Pull into Current Using Merge)', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs');
    run(repo, 'checkout', '-q', '-b', 'alone');
    commit(repo, 'alone');
    const from = { remote: 'origin', branch: 'main' };
    expect(await update(repo, { ...merge, from }, git, git)).toMatchObject({ kind: 'updated' });
    // A merge commit over both.
    expect(run(repo, 'log', '-1', '--format=%p', 'HEAD').trim().split(' ')).toHaveLength(2);
    expect(subjects(repo)).toContain('theirs');
    expect(run(repo, 'branch', '--show-current').trim()).toBe('alone');
  });

  it('saves local changes only when they’re in the way of a merge, and puts them back', async () => {
    const { repo, upstream } = cloned();
    const lines = (...changed: [number, string][]) => {
      const text = ['1', '2', '3', '4', '5', '6', '7', '8'];
      for (const [at, line] of changed) text[at] = line;
      return `${text.join('\n')}\n`;
    };
    upstream('long', 'long.txt', lines());
    // A change to a file the upstream didn't change isn't in the way.
    writeFileSync(join(repo, 'shared.txt'), 'one\ntwo\nthree\nfour\n');
    expect(await update(repo, merge, git, git)).toMatchObject({ kind: 'updated', restored: true });
    expect(await listShelves(repo, git)).toEqual([]);
    // One the upstream changed is: shelved, then unshelved.
    writeFileSync(join(repo, 'long.txt'), lines([7, 'eight']));
    upstream('also', 'long.txt', lines([0, 'one']));
    const at = new Date(2026, 10, 9, 10, 30);
    expect(await update(repo, { ...merge, now: at }, git, git)).toMatchObject({
      kind: 'updated',
      restored: true,
    });
    expect(readFileSync(join(repo, 'long.txt'), 'utf8')).toBe(lines([0, 'one'], [7, 'eight']));
    expect(await listShelves(repo, git)).toEqual([]);
    expect(savedMessage(at)).toBe(`Uncommitted changes before Update at ${at.toLocaleString()}`);
  });

  it('saves them for a merge when the index has changes, in a stash when asked', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs');
    writeFileSync(join(repo, 'staged.txt'), 'staged');
    run(repo, 'add', 'staged.txt');
    expect(await update(repo, { ...merge, save: 'stash' }, git, git)).toMatchObject({
      kind: 'updated',
      restored: true,
    });
    // Put back with the index as it was.
    expect(run(repo, 'status', '--porcelain')).toBe('A  staged.txt\n');
    expect(await listStashes(repo, git)).toEqual([]);
  });

  it('fast-forwards a rebase with local changes without saving them', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs');
    writeFileSync(join(repo, 'shared.txt'), 'changed\n');
    const run = vi.fn(git);
    expect(await update(repo, rebase, run, git)).toMatchObject({ kind: 'updated', commits: 1 });
    expect(run.mock.calls.some(([, args]) => args.includes('rebase'))).toBe(false);
    expect(await listShelves(repo, git)).toEqual([]);
    expect(readFileSync(join(repo, 'shared.txt'), 'utf8')).toBe('changed\n');
  });

  it('saves local changes for a rebase that isn’t a fast-forward; untracked files stay', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs');
    commit(repo, 'mine');
    writeFileSync(join(repo, 'shared.txt'), 'changed\n');
    writeFileSync(join(repo, 'new.txt'), 'new');
    expect(await update(repo, rebase, git, git)).toMatchObject({ kind: 'updated', restored: true });
    expect(subjects(repo)).toEqual(['mine', 'theirs', 'first']);
    expect(run(repo, 'status', '--porcelain')).toBe(' M shared.txt\n?? new.txt\n');
  });

  it('merges the changes back in conflict with the update, keeping them saved', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs', 'shared.txt', 'ONE\ntwo\nthree\n');
    writeFileSync(join(repo, 'shared.txt'), 'uno\ntwo\nthree\n');
    expect(await update(repo, merge, git, git)).toMatchObject({ kind: 'updated', restored: false });
    expect((await listShelves(repo, git)).map((s) => s.message)).toEqual([
      expect.stringMatching(/^Uncommitted changes before Update at /) as string,
    ]);
    // Theirs is what was saved.
    expect(readFileSync(join(repo, 'shared.txt'), 'utf8')).toBe(
      '<<<<<<< Local changes\nONE\n=======\nuno\n>>>>>>> Shelved changes\ntwo\nthree\n',
    );
    expect(run(repo, 'status', '--porcelain')).toBe('UU shared.txt\n');
  });

  it('stops at a merge’s conflicts, then won’t update until they’re resolved', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs', 'shared.txt', 'ONE\ntwo\nthree\n');
    commit(repo, 'mine', 'shared.txt', 'uno\ntwo\nthree\n');
    const before = run(repo, 'rev-parse', 'HEAD').trim();
    const stopped = await update(repo, merge, git, git);
    expect(stopped).toEqual({
      kind: 'conflicts',
      method: 'merge',
      saved: false,
      resume: { method: 'merge', before, commits: 1 },
    });
    expect(await update(repo, merge, git, git)).toEqual({ kind: 'unfinished', state: 'merge' });
    // Resolved, it carries on: the merge committed with git's message.
    await acceptSide(repo, ['shared.txt'], 'theirs', git);
    const { resume } = stopped as Extract<Updated, { kind: 'conflicts' }>;
    expect(await continueUpdate(repo, resume, git)).toEqual({
      kind: 'updated',
      files: 1,
      commits: 1,
      range: { start: before, end: run(repo, 'rev-parse', 'HEAD').trim() },
      restored: true,
    });
    expect(subjects(repo)[0]).toBe("Merge remote-tracking branch 'origin/main'");
    expect(readFileSync(join(repo, 'shared.txt'), 'utf8')).toBe('ONE\ntwo\nthree\n');
  });

  it('stops at a rebase’s conflicts, its local changes kept saved', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs', 'shared.txt', 'ONE\ntwo\nthree\n');
    commit(repo, 'mine', 'shared.txt', 'uno\ntwo\nthree\n');
    writeFileSync(join(repo, 'other.txt'), 'changed');
    run(repo, 'add', 'other.txt');
    const stopped = await update(repo, rebase, git, git);
    expect(stopped).toMatchObject({ kind: 'conflicts', method: 'rebase', saved: true });
    expect(await listShelves(repo, git)).toHaveLength(1);
    expect(await update(repo, rebase, git, git)).toEqual({ kind: 'unfinished', state: 'rebase' });
    // Resolved with mine (yours, during a rebase, is the commit replayed), it carries on, and the
    // changes saved are put back.
    await acceptSide(repo, ['shared.txt'], 'yours', git);
    const { resume } = stopped as Extract<Updated, { kind: 'conflicts' }>;
    // The file is as it was before, mine kept: none changed.
    expect(await continueUpdate(repo, resume, git)).toEqual({
      kind: 'updated',
      files: 0,
      commits: 1,
      range: { start: resume.before, end: run(repo, 'rev-parse', 'HEAD').trim() },
      restored: true,
    });
    expect(subjects(repo).slice(0, 2)).toEqual(['mine', 'theirs']);
    expect(readFileSync(join(repo, 'shared.txt'), 'utf8')).toBe('uno\ntwo\nthree\n');
    expect(await listShelves(repo, git)).toEqual([]);
    expect(readFileSync(join(repo, 'other.txt'), 'utf8')).toBe('changed');
  });

  it('stops again at the rebase’s next conflicts', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs', 'shared.txt', 'ONE\nTWO\nthree\n');
    commit(repo, 'first mine', 'shared.txt', 'uno\ntwo\nthree\n');
    commit(repo, 'second mine', 'shared.txt', 'uno\ndos\nthree\n');
    const stopped = (await update(repo, rebase, git, git)) as Extract<
      Updated,
      { kind: 'conflicts' }
    >;
    expect(stopped.kind).toBe('conflicts');
    // Theirs at the first, so the second's change to the line they changed too conflicts.
    await acceptSide(repo, ['shared.txt'], 'theirs', git);
    expect(await continueUpdate(repo, stopped.resume, git)).toEqual(stopped);
  });

  it('resets to the upstream, the commits it hasn’t lost only once agreed to, local changes kept', async () => {
    const { repo, upstream } = cloned();
    const stash = { save: 'stash' } as const;
    expect(await resetToUpstream(repo, stash, git, git)).toEqual({ kind: 'nothing' });
    // Nothing of its own: at once.
    upstream('theirs', 'shared.txt', 'one\ntwo\nTHREE\n');
    writeFileSync(join(repo, 'mine.txt'), 'untracked');
    expect(await resetToUpstream(repo, stash, git, git)).toEqual({
      kind: 'reset',
      upstream: 'origin/main',
      lost: 0,
      restored: true,
    });
    rmSync(join(repo, 'mine.txt'));
    commit(repo, 'mine: a subject', 'mine.txt');
    commit(repo, 'more');
    upstream('again', 'shared.txt', 'one\ntwo\n3\n');
    // Changed where the upstream did: in the way, and put back.
    writeFileSync(join(repo, 'shared.txt'), 'ONE\ntwo\nTHREE\n');
    const [head, before] = run(repo, 'log', '-2', '--format=%H').trim().split('\n');
    const losing = {
      kind: 'losing',
      upstream: 'origin/main',
      head,
      commits: [
        { hash: head, subject: 'more' },
        { hash: before, subject: 'mine: a subject' },
      ],
    };
    expect(await resetToUpstream(repo, stash, git, git)).toEqual(losing);
    // Agreed to for another HEAD: asked again.
    expect(await resetToUpstream(repo, { ...stash, losing: before as string }, git, git)).toEqual(
      losing,
    );
    expect(run(repo, 'rev-parse', 'HEAD').trim()).toBe(head);
    expect(await resetToUpstream(repo, { ...stash, losing: head as string }, git, git)).toEqual({
      kind: 'reset',
      upstream: 'origin/main',
      lost: 2,
      restored: true,
    });
    expect(subjects(repo)).toEqual(['again', 'theirs', 'first']);
    expect(readFileSync(join(repo, 'shared.txt'), 'utf8')).toBe('ONE\ntwo\n3\n');
    expect(run(repo, 'stash', 'list')).toBe('');
    run(repo, 'checkout', '-q', '--detach');
    expect(await resetToUpstream(repo, stash, git, git)).toEqual({ kind: 'detached' });
  });

  it('won’t update with files unmerged', async () => {
    const { repo } = cloned();
    writeFileSync(join(repo, 'shared.txt'), 'stashed\n');
    run(repo, 'stash', '-q');
    commit(repo, 'mine', 'shared.txt', 'committed\n');
    expect(() => run(repo, 'stash', 'pop', '-q')).toThrow();
    expect(await update(repo, merge, git, git)).toEqual({ kind: 'unfinished', state: 'unmerged' });
  });

  it('fails as git does when the merge can’t start, the changes saved put back', async () => {
    const { repo, upstream } = cloned();
    upstream('theirs', 'theirs.txt', 'theirs');
    writeFileSync(join(repo, 'theirs.txt'), 'untracked here');
    writeFileSync(join(repo, 'staged.txt'), 'staged');
    run(repo, 'add', 'staged.txt');
    await expect(update(repo, merge, git, git)).rejects.toThrow(/untracked working tree files/);
    expect(await listShelves(repo, git)).toEqual([]);
    // Unshelved, an added file is back, though not added (the shelf's way).
    expect(run(repo, 'status', '--porcelain')).toBe('?? staged.txt\n?? theirs.txt\n');
    // With nothing saved, there's nothing to put back.
    const clean = cloned();
    clean.upstream('theirs', 'theirs.txt', 'theirs');
    writeFileSync(join(clean.repo, 'theirs.txt'), 'untracked here');
    await expect(update(clean.repo, merge, git, git)).rejects.toThrow(/untracked working tree/);
  });
});
