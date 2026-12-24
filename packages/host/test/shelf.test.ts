import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  acceptSide,
  clearStashes,
  deleteShelf,
  listAllShelves,
  restoreShelf,
  renameShelf,
  dropStash,
  EMPTY_TREE,
  git,
  type Git,
  listChanges,
  listChangesBetween,
  listConflicts,
  listShelves,
  listStashes,
  mergeRevisions,
  shelve,
  stash,
  unshelve,
  unshelved,
  unstash,
} from '../src/index.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-shelf-')));
const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' });
/** Git, as someone to commit as: stashes are commits, and a test machine may have no one set. */
const as: Git = (cwd, args, env, input) =>
  git(
    cwd,
    args,
    {
      ...env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t',
    },
    input,
  );

/** A new repository with a.txt, b.txt and c.txt committed; or none, if `empty`. */
function repository(name: string, empty = false): string {
  const repo = join(root, name);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  if (!empty) {
    for (const file of ['a', 'b', 'c']) writeFileSync(join(repo, `${file}.txt`), file);
    run(repo, 'add', '.');
    run(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
  }
  return repo;
}

const read = (repo: string, file: string) => readFileSync(join(repo, file), 'utf8');

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('the shelf', () => {
  it('shelves the files named, takes them back, and gives them back unshelved', async () => {
    const repo = repository('shelve');
    // Modified; deleted; renamed; added and staged; untracked; and one not shelved, staged.
    writeFileSync(join(repo, 'a.txt'), 'changed');
    rmSync(join(repo, 'b.txt'));
    run(repo, 'mv', 'c.txt', 'moved.txt');
    writeFileSync(join(repo, 'added.txt'), 'added');
    run(repo, 'add', 'added.txt');
    writeFileSync(join(repo, 'new.txt'), 'new');
    writeFileSync(join(repo, 'kept.txt'), 'kept');
    run(repo, 'add', 'kept.txt');
    const changes = (await listChanges(repo)).filter((c) => c.path !== 'kept.txt');
    let time = 1000;
    const id = await shelve(repo, changes, 'Aside', git, () => time);
    // Back as last committed; added and untracked files gone; the other still staged.
    expect(await listChanges(repo)).toEqual([{ path: 'kept.txt', status: 'added' }]);
    expect(existsSync(join(repo, 'new.txt'))).toBe(false);
    expect(read(repo, 'a.txt')).toBe('a');
    const [shelf] = await listShelves(repo, git);
    expect(shelf).toEqual({
      id,
      commit: expect.any(String) as string,
      base: run(repo, 'rev-parse', 'HEAD').trim(),
      message: 'Aside',
      time: 1000,
    });
    const { base, commit } = shelf as NonNullable<typeof shelf>;
    expect(await listChangesBetween(repo, base, commit)).toEqual([
      { path: 'a.txt', status: 'modified' },
      { path: 'added.txt', status: 'added' },
      { path: 'b.txt', status: 'deleted' },
      { path: 'moved.txt', status: 'renamed', from: 'c.txt' },
      { path: 'new.txt', status: 'added' },
    ]);
    // A later one is listed first.
    time = 2000;
    writeFileSync(join(repo, 'a.txt'), 'later');
    await shelve(
      repo,
      await listChanges(repo).then((c) => c.slice(0, 1)),
      'Later',
      git,
      () => time,
    );
    expect((await listShelves(repo, git)).map((s) => s.message)).toEqual(['Later', 'Aside']);
    // Renamed: the same files, on the same commit, in the same place; blank, too.
    const [later] = await listShelves(repo, git);
    await renameShelf(repo, later?.id as string, 'Renamed', git);
    const [renamed] = await listShelves(repo, git);
    expect(renamed).toMatchObject({ id: later?.id, base: later?.base, message: 'Renamed' });
    expect(run(repo, 'rev-parse', `${renamed?.commit as string}^{tree}`)).toBe(
      run(repo, 'rev-parse', `${later?.commit as string}^{tree}`),
    );
    await renameShelf(repo, later?.id as string, '', git);
    expect((await listShelves(repo, git))[0]?.message).toBe('');
    await expect(renameShelf(repo, 'none', 'x', git)).rejects.toThrow('No shelved changes none');
    await deleteShelf(repo, (await listShelves(repo, git))[0]?.id as string, git);
    // Unshelved: the changes again, in the worktree, and the shelf without it.
    await unshelve(repo, id, git);
    expect(read(repo, 'a.txt')).toBe('changed');
    expect(read(repo, 'new.txt')).toBe('new');
    expect(read(repo, 'moved.txt')).toBe('c');
    expect(existsSync(join(repo, 'b.txt'))).toBe(false);
    expect(existsSync(join(repo, 'c.txt'))).toBe(false);
    expect(await listShelves(repo, git)).toEqual([]);
    await expect(unshelve(repo, id, git)).rejects.toThrow(`No shelved changes ${id}`);
  });

  it('merges a list that doesn’t apply, its conflicts left for the dialog, and the list shelved', async () => {
    const repo = repository('conflict');
    run(repo, 'config', 'core.autocrlf', 'false');
    writeFileSync(join(repo, 'a.txt'), 'shelved');
    writeFileSync(join(repo, 'b.txt'), 'b shelved');
    writeFileSync(join(repo, 'new.txt'), 'new shelved');
    const id = await shelve(repo, await listChanges(repo), 'Aside', git);
    // Changed since, uncommitted; and one there untracked that the list adds.
    writeFileSync(join(repo, 'a.txt'), 'changed since');
    writeFileSync(join(repo, 'new.txt'), 'new since');
    writeFileSync(join(repo, 'c.txt'), 'c since');
    expect(await unshelve(repo, id, git)).toBe('conflicts');
    expect((await listConflicts(repo, git)).files).toEqual([
      { path: 'a.txt', yours: 'modified', theirs: 'modified' },
      { path: 'new.txt', yours: 'modified', theirs: 'modified' },
    ]);
    expect(await mergeRevisions(repo, 'a.txt', git)).toEqual({
      binary: false,
      base: 'a',
      yours: 'changed since',
      theirs: 'shelved',
    });
    expect(read(repo, 'a.txt')).toContain('<<<<<<< Local changes');
    expect(read(repo, 'a.txt')).toContain('>>>>>>> Shelved changes');
    // The rest is applied, the index's other files untouched, and the list is still there.
    expect(read(repo, 'b.txt')).toBe('b shelved');
    expect(read(repo, 'c.txt')).toBe('c since');
    expect(run(repo, 'diff', '--cached', '--name-only', '--diff-filter=u')).toBe('');
    expect(await listShelves(repo, git)).toHaveLength(1);
    // Not again before they're resolved.
    await expect(unshelve(repo, id, git)).rejects.toThrow('patch');
    await acceptSide(repo, ['a.txt'], 'yours', git);
    expect(read(repo, 'a.txt')).toBe('changed since');
    await acceptSide(repo, ['new.txt'], 'theirs', git);
    expect(read(repo, 'new.txt')).toBe('new shelved');
    await unshelved(repo, id, git);
    expect(await listShelves(repo, git)).toEqual([]);
  });

  it('merges what doesn’t apply as a patch without conflicts, or some of a list’s files alone', async () => {
    const repo = repository('merges');
    writeFileSync(join(repo, 'a.txt'), 'shelved');
    writeFileSync(join(repo, 'b.txt'), 'b shelved');
    const id = await shelve(repo, await listChanges(repo), 'Aside', git);
    // One is as the list has it already: no patch applies, and there's nothing to merge.
    writeFileSync(join(repo, 'a.txt'), 'shelved');
    writeFileSync(join(repo, 'b.txt'), 'b since');
    expect(await unshelve(repo, id, git, ['a.txt'])).toBe('done');
    expect(read(repo, 'b.txt')).toBe('b since');
    expect(await unshelve(repo, id, git, ['b.txt'])).toBe('conflicts');
    expect((await listConflicts(repo, git)).files.map((f) => f.path)).toEqual(['b.txt']);
  });

  it('keeps the list on the shelf where asked to, all of it', async () => {
    const repo = repository('kept');
    writeFileSync(join(repo, 'a.txt'), 'shelved');
    writeFileSync(join(repo, 'b.txt'), 'b shelved');
    const id = await shelve(repo, await listChanges(repo), 'Aside', git);
    const before = await listShelves(repo, git);
    expect(await unshelve(repo, id, git, ['a.txt'], true)).toBe('done');
    expect(read(repo, 'a.txt')).toBe('shelved');
    expect(await unshelve(repo, id, git, ['b.txt'], true)).toBe('done');
    expect(read(repo, 'b.txt')).toBe('b shelved');
    expect(await listShelves(repo, git)).toEqual(before);
  });

  it('leaves a file deleted since in conflict, as the list has it', async () => {
    const repo = repository('deleted-since');
    writeFileSync(join(repo, 'a.txt'), 'shelved');
    const id = await shelve(repo, await listChanges(repo), 'Aside', git);
    rmSync(join(repo, 'a.txt'));
    expect(await unshelve(repo, id, git)).toBe('conflicts');
    expect((await listConflicts(repo, git)).files).toEqual([
      { path: 'a.txt', yours: 'deleted', theirs: 'modified' },
    ]);
    expect(read(repo, 'a.txt')).toBe('shelved');
  });

  it('keeps what’s deleted for a week, to restore or delete for good', async () => {
    const repo = repository('deleted');
    const DAY = 24 * 60 * 60 * 1000;
    const aside = async (text: string) => {
      writeFileSync(join(repo, 'a.txt'), text);
      return shelve(repo, await listChanges(repo), text, git);
    };
    const all = async () =>
      (await listAllShelves(repo, git)).map((s) => [s.message, s.deleted] as const);
    const one = await aside('one');
    const at = Date.now();
    await deleteShelf(repo, one, git, () => at);
    expect(await all()).toEqual([['one', at]]);
    expect(await listShelves(repo, git)).toEqual([]);
    // Not on the shelf, it can't be unshelved; restored, it can.
    await expect(unshelve(repo, one, git)).rejects.toThrow('No shelved changes');
    await restoreShelf(repo, one, git);
    expect(await all()).toEqual([['one', undefined]]);
    await expect(restoreShelf(repo, one, git)).rejects.toThrow(`No deleted shelved changes ${one}`);
    await unshelve(repo, one, git);
    expect(await all()).toEqual([['one', expect.any(Number)]]);
    // Deleted there, for good.
    await deleteShelf(repo, one, git);
    expect(await all()).toEqual([]);
    await expect(deleteShelf(repo, one, git)).rejects.toThrow(`No shelved changes ${one}`);
    // Older than a week, it goes as another is deleted.
    const old = await aside('old');
    await deleteShelf(repo, old, git, () => at);
    const kept = await aside('kept');
    await deleteShelf(repo, kept, git, () => at + 6 * DAY);
    expect(await all()).toHaveLength(2);
    const last = await aside('last');
    await deleteShelf(repo, last, git, () => at + 8 * DAY);
    expect((await all()).map(([message]) => message).sort()).toEqual(['kept', 'last']);
  });

  it('says why when git can’t merge a list either, nothing changed', async () => {
    const repo = repository('no-merge');
    writeFileSync(join(repo, 'a.txt'), 'shelved');
    const id = await shelve(repo, await listChanges(repo), 'Aside', git);
    writeFileSync(join(repo, 'a.txt'), 'since');
    const failing: Git = (cwd, args, env, input) =>
      args[0] === 'merge-recursive'
        ? Promise.reject(new Error('no merge'))
        : git(cwd, args, env, input);
    await expect(unshelve(repo, id, failing)).rejects.toThrow('no merge');
    expect(read(repo, 'a.txt')).toBe('since');
    expect(await listShelves(repo, git)).toHaveLength(1);
  });

  it('says a stash left conflicts, keeping it; and git’s words when it can’t be applied', async () => {
    const repo = repository('stash-conflict');
    writeFileSync(join(repo, 'a.txt'), 'stashed');
    await stash(repo, 'Aside', { keepIndex: false, includeUntracked: false }, as);
    writeFileSync(join(repo, 'a.txt'), 'since');
    const pop = () => unstash(repo, 'stash@{0}', { pop: true, reinstateIndex: false }, as);
    // Uncommitted changes in its way: git refuses.
    await expect(pop()).rejects.toThrow('overwritten');
    run(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'since');
    expect(await pop()).toBe('conflicts');
    expect(await listStashes(repo, git)).toHaveLength(1);
    // Already in conflict: git's words, not these conflicts as the stash's.
    await expect(pop()).rejects.toThrow();
    await acceptSide(repo, ['a.txt'], 'theirs', git);
    expect(read(repo, 'a.txt')).toBe('stashed');
  });

  it('unshelves a change at a file’s start after lines are added above it', async () => {
    const repo = repository('moved');
    // The lines as written, whatever the machine's git converts them to (Windows' to CRLF).
    run(repo, 'config', 'core.autocrlf', 'false');
    writeFileSync(join(repo, 'b.txt'), 'one\ntwo\nthree\nfour\nfive\n');
    run(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'lines');
    writeFileSync(join(repo, 'b.txt'), 'one\nTWO\nthree\nfour\nfive\n');
    const id = await shelve(repo, await listChanges(repo), 'Aside', git);
    // An update, say, adds a line at the top: the hunk, at line 1, has moved.
    writeFileSync(join(repo, 'b.txt'), 'zero\none\ntwo\nthree\nfour\nfive\n');
    await unshelve(repo, id, git);
    expect(read(repo, 'b.txt')).toBe('zero\none\nTWO\nthree\nfour\nfive\n');
    expect(await listShelves(repo, git)).toEqual([]);
  });

  it('unshelves a change two lines from a file’s start after lines are added above it', async () => {
    const repo = repository('moved-two');
    run(repo, 'config', 'core.autocrlf', 'false');
    writeFileSync(join(repo, 'b.txt'), 'one\ntwo\nthree\nfour\nfive\n');
    run(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'lines');
    // Its hunk is the whole file: from line 1, two lines before the change and two after.
    writeFileSync(join(repo, 'b.txt'), 'one\ntwo\nTHREE\nfour\nfive\n');
    const id = await shelve(repo, await listChanges(repo), 'Aside', git);
    writeFileSync(join(repo, 'b.txt'), 'zero\none\ntwo\nthree\nfour\nfive\n');
    await unshelve(repo, id, git);
    expect(read(repo, 'b.txt')).toBe('zero\none\ntwo\nTHREE\nfour\nfive\n');
    expect(await listShelves(repo, git)).toEqual([]);
  });

  it('shelves before the first commit, against the empty tree', async () => {
    const repo = repository('no-commits', true);
    writeFileSync(join(repo, 'a.txt'), 'a');
    const id = await shelve(repo, await listChanges(repo), 'First', git);
    expect(existsSync(join(repo, 'a.txt'))).toBe(false);
    expect((await listShelves(repo, git))[0]?.base).toBe(EMPTY_TREE);
    // Renamed, still on nothing.
    await renameShelf(repo, id, 'Renamed', git);
    expect((await listShelves(repo, git))[0]).toMatchObject({
      base: EMPTY_TREE,
      message: 'Renamed',
    });
    await unshelve(repo, id, git);
    expect(read(repo, 'a.txt')).toBe('a');
  });

  it('unshelves some of a list’s files, which leave it; the last ones take it off the shelf', async () => {
    const repo = repository('some');
    writeFileSync(join(repo, 'a.txt'), 'changed');
    run(repo, 'mv', 'c.txt', 'moved.txt');
    writeFileSync(join(repo, 'new.txt'), 'new');
    const id = await shelve(repo, await listChanges(repo), 'Aside', git);
    // A rename's both paths, and an added file.
    await unshelve(repo, id, git, ['c.txt', 'moved.txt', 'new.txt']);
    expect(read(repo, 'moved.txt')).toBe('c');
    expect(existsSync(join(repo, 'c.txt'))).toBe(false);
    expect(read(repo, 'new.txt')).toBe('new');
    expect(read(repo, 'a.txt')).toBe('a');
    const [kept] = await listShelves(repo, git);
    expect(kept).toMatchObject({ id, message: 'Aside' });
    const { base, commit } = kept as NonNullable<typeof kept>;
    expect(await listChangesBetween(repo, base, commit)).toEqual([
      { path: 'a.txt', status: 'modified' },
    ]);
    // Those taken are a list of their own, recently deleted.
    const [taken] = (await listAllShelves(repo, git)).filter((s) => s.deleted !== undefined);
    expect(taken).toMatchObject({ message: 'Aside', base });
    expect(
      (await listChangesBetween(repo, base, taken?.commit as string)).map((c) => c.path).sort(),
    ).toEqual(['moved.txt', 'new.txt']);
    await unshelve(repo, id, git, ['a.txt']);
    expect(read(repo, 'a.txt')).toBe('changed');
    expect(await listShelves(repo, git)).toEqual([]);
  });

  it('unshelves some of a list made before the first commit', async () => {
    const repo = repository('some-first', true);
    writeFileSync(join(repo, 'a.txt'), 'a');
    writeFileSync(join(repo, 'b.txt'), 'b');
    const id = await shelve(repo, await listChanges(repo), 'First', git);
    await unshelve(repo, id, git, ['a.txt']);
    expect(read(repo, 'a.txt')).toBe('a');
    expect(existsSync(join(repo, 'b.txt'))).toBe(false);
    await unshelve(repo, id, git, ['b.txt']);
    expect(read(repo, 'b.txt')).toBe('b');
    expect(await listShelves(repo, git)).toEqual([]);
  });

  it('unshelves a list that changes nothing', async () => {
    const repo = repository('nothing');
    const id = await shelve(repo, [], 'Nothing', git);
    await unshelve(repo, id, git);
    expect(await listShelves(repo, git)).toEqual([]);
  });
});

describe('the stash', () => {
  it('stashes, lists, applies, pops, drops and clears, as git does', async () => {
    const repo = repository('stash');
    expect(await listStashes(repo, as)).toEqual([]);
    writeFileSync(join(repo, 'a.txt'), 'first');
    await stash(repo, 'First', { keepIndex: false, includeUntracked: false }, as);
    expect(read(repo, 'a.txt')).toBe('a');
    // Keep index leaves what's staged; Include untracked takes new files too; no message: git's.
    writeFileSync(join(repo, 'b.txt'), 'staged');
    run(repo, 'add', 'b.txt');
    writeFileSync(join(repo, 'new.txt'), 'new');
    await stash(repo, '', { keepIndex: true, includeUntracked: true }, as);
    expect(read(repo, 'b.txt')).toBe('staged');
    expect(existsSync(join(repo, 'new.txt'))).toBe(false);
    const stashes = await listStashes(repo, as);
    expect(stashes.map((s) => [s.ref, s.message])).toEqual([
      ['stash@{0}', expect.stringMatching(/^WIP on main: /) as string],
      ['stash@{1}', 'On main: First'],
    ]);
    const first = stashes[1] as NonNullable<(typeof stashes)[1]>;
    expect(first.parent).toBe(run(repo, 'rev-parse', 'HEAD').trim());
    expect(Math.abs(first.time - Date.now())).toBeLessThan(60_000);
    expect(await listChangesBetween(repo, first.parent, first.hash)).toEqual([
      { path: 'a.txt', status: 'modified' },
    ]);
    // The commits git keeps with each: what was staged, and its untracked files, by their subjects.
    expect(first.parts).toEqual([
      {
        hash: expect.any(String) as string,
        subject: expect.stringMatching(/^index on main: /) as string,
        base: first.parent,
      },
    ]);
    const [index, untracked] = (stashes[0] as NonNullable<(typeof stashes)[0]>).parts;
    expect(index?.subject).toMatch(/^index on main: /);
    expect(untracked?.subject).toMatch(/^untracked files on main: /);
    expect(untracked?.base).toBe(EMPTY_TREE);
    expect(await listChangesBetween(repo, first.parent, index?.hash as string)).toEqual([
      { path: 'b.txt', status: 'modified' },
    ]);
    expect(await listChangesBetween(repo, EMPTY_TREE, untracked?.hash as string)).toEqual([
      { path: 'new.txt', status: 'added' },
    ]);
    // Applied, it stays; popped, it goes; with the index reinstated.
    run(repo, 'reset', '-q', '--hard');
    await unstash(repo, 'stash@{1}', { pop: false, reinstateIndex: false }, as);
    expect(read(repo, 'a.txt')).toBe('first');
    expect(await listStashes(repo, as)).toHaveLength(2);
    run(repo, 'reset', '-q', '--hard');
    await unstash(repo, 'stash@{0}', { pop: true, reinstateIndex: true }, as);
    expect(run(repo, 'diff', '--cached', '--name-only')).toBe('b.txt\n');
    expect(read(repo, 'new.txt')).toBe('new');
    expect(await listStashes(repo, as)).toHaveLength(1);
    // As a new branch, made where it was: its index reinstated, and it's gone.
    run(repo, 'reset', '-q', '--hard');
    writeFileSync(join(repo, 'c.txt'), 'branched');
    run(repo, 'add', 'c.txt');
    await stash(repo, 'Branch me', { keepIndex: false, includeUntracked: false }, as);
    await unstash(repo, 'stash@{0}', { pop: false, reinstateIndex: false, branch: 'aside' }, as);
    expect(run(repo, 'branch', '--show-current')).toBe('aside\n');
    expect(run(repo, 'diff', '--cached', '--name-only')).toBe('c.txt\n');
    expect(await listStashes(repo, as)).toHaveLength(1);
    run(repo, 'reset', '-q', '--hard');
    await dropStash(repo, 'stash@{0}', as);
    expect(await listStashes(repo, as)).toEqual([]);
    writeFileSync(join(repo, 'c.txt'), 'changed');
    await stash(repo, 'Again', { keepIndex: false, includeUntracked: false }, as);
    await clearStashes(repo, as);
    expect(await listStashes(repo, as)).toEqual([]);
  });

  it('lists none outside a repository', async () => {
    expect(await listStashes(join(root, 'nowhere'), as)).toEqual([]);
  });
});
