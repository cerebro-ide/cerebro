import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  fileHistory,
  folderChanges,
  git,
  HISTORY,
  type Git,
  record,
  recordSave,
  recentChanges,
  recording,
  revert,
  revertFolder,
  searchHistory,
  textIn,
} from '../src/index.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-history-')));
const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' });

/** A new repository with a.txt and b.txt committed. */
function repository(name: string): string {
  const repo = join(root, name);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'a.txt'), 'a1');
  writeFileSync(join(repo, 'b.txt'), 'b1');
  run(repo, 'add', '.');
  run(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
  return repo;
}

const read = (repo: string, file: string) => readFileSync(join(repo, file), 'utf8');

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('Local History', () => {
  it('records the files when they change, and lists a file’s versions with what made them', async () => {
    const repo = repository('versions');
    expect(await fileHistory(repo, 'a.txt', git)).toEqual([]);
    let time = 1000;
    const now = () => time;
    // The first record: the files as found, with no label.
    const first = await record(repo, 'External change', git, { now });
    expect(first).toEqual(expect.any(String));
    // Nothing changed: nothing recorded.
    expect(await record(repo, 'External change', git, { now })).toBeUndefined();
    time = 2000;
    writeFileSync(join(repo, 'a.txt'), 'a2');
    await record(repo, '', git, { now });
    time = 3000;
    writeFileSync(join(repo, 'b.txt'), 'b2');
    await record(repo, 'Rollback', git, { now });
    // A label the user puts is recorded though nothing changed, and is in every file's history.
    time = 4000;
    await record(repo, 'Before the refactoring', git, { always: true, now });
    const history = await fileHistory(repo, 'a.txt', git);
    expect(history.map(({ time, label, put }) => ({ time, label, put }))).toEqual([
      { time: 4000, label: 'Before the refactoring', put: true },
      { time: 2000, label: '', put: false },
      { time: 1000, label: '', put: false },
    ]);
    expect((await fileHistory(repo, 'b.txt', git)).map((r) => r.label)).toEqual([
      'Before the refactoring',
      'Rollback',
      '',
    ]);
    // A version's text; none where the file wasn't.
    expect(await textIn(repo, history[2]?.commit as string, 'a.txt', git)).toBe('a1');
    expect(await textIn(repo, history[2]?.commit as string, 'new.txt', git)).toBeUndefined();
    // The records are a chain, kept by one ref.
    expect(run(repo, 'rev-list', '--count', HISTORY).trim()).toBe('4');
  });

  it('records a change Cerebro makes, after what changed outside it', async () => {
    const repo = repository('recording');
    await record(repo, '', git);
    writeFileSync(join(repo, 'a.txt'), 'outside');
    const result = await recording(repo, 'Replace in Files', git, () => {
      writeFileSync(join(repo, 'a.txt'), 'replaced');
      return Promise.resolve(42);
    });
    expect(result).toBe(42);
    expect((await fileHistory(repo, 'a.txt', git)).map((r) => r.label)).toEqual([
      'Replace in Files',
      'External change',
      '',
    ]);
  });

  it('records a save after it, with the text before it if the last record hasn’t that', async () => {
    const repo = repository('saves');
    const labels = async () => (await fileHistory(repo, 'a.txt', git)).map((r) => r.label);
    const save = (text: string, label = '') => {
      const before = read(repo, 'a.txt');
      writeFileSync(join(repo, 'a.txt'), text);
      return recordSave(repo, 'a.txt', { before, after: text }, label, git);
    };
    // No record yet: the file as found, then the save.
    await save('a2');
    expect(await labels()).toEqual(['', '']);
    const [saved, found] = await fileHistory(repo, 'a.txt', git);
    expect(await textIn(repo, found?.commit as string, 'a.txt', git)).toBe('a1');
    expect(await textIn(repo, saved?.commit as string, 'a.txt', git)).toBe('a2');
    // The last record has the text before: just the save.
    await save('a3', 'Replace in Files');
    expect(await labels()).toEqual(['Replace in Files', '', '']);
    // Changed outside Cerebro since: that first.
    writeFileSync(join(repo, 'a.txt'), 'outside');
    await save('a4');
    expect(await labels()).toEqual(['', 'External change', 'Replace in Files', '', '']);
    const [, outside] = await fileHistory(repo, 'a.txt', git);
    expect(await textIn(repo, outside?.commit as string, 'a.txt', git)).toBe('outside');
    // Saved as it was, after a change outside: just that change.
    writeFileSync(join(repo, 'a.txt'), 'again');
    await save('again');
    expect((await labels())[0]).toBe('External change');
    // Nothing changed: nothing recorded.
    await save('again');
    expect(run(repo, 'rev-list', '--count', HISTORY).trim()).toBe('6');
    // A file the last record hasn't: as it was, then as saved.
    writeFileSync(join(repo, 'c.txt'), 'c1');
    writeFileSync(join(repo, 'c.txt'), 'c2');
    await recordSave(repo, 'c.txt', { before: 'c1', after: 'c2' }, '', git);
    expect((await fileHistory(repo, 'c.txt', git)).map((r) => r.label)).toEqual([
      '',
      'External change',
    ]);
  });

  it('records a save of a file git ignores without it', async () => {
    const repo = repository('ignored');
    writeFileSync(join(repo, '.gitignore'), 'secret.txt\n');
    writeFileSync(join(repo, 'secret.txt'), 'new');
    await recordSave(repo, 'secret.txt', { before: 'old', after: 'new' }, '', git);
    // The first record: the files as found, without the ignored one.
    expect(run(repo, 'rev-list', '--count', HISTORY).trim()).toBe('1');
    expect(run(repo, 'ls-tree', '--name-only', HISTORY)).not.toContain('secret.txt');
    // Nothing else changed: nothing recorded.
    await recordSave(repo, 'secret.txt', { before: 'new', after: 'new' }, '', git);
    expect(run(repo, 'rev-list', '--count', HISTORY).trim()).toBe('1');
    writeFileSync(join(repo, 'b.txt'), 'b2');
    await recordSave(repo, 'secret.txt', { before: 'new', after: 'new' }, 'Replace in Files', git);
    expect((await fileHistory(repo, 'b.txt', git)).map((r) => r.label)).toEqual([
      'Replace in Files',
      '',
    ]);
  });

  it('makes the change outside a repository, recording nothing', async () => {
    const folder = join(root, 'plain');
    mkdirSync(folder);
    expect(await recording(folder, 'Save', git, () => Promise.resolve('done'))).toBe('done');
  });

  it('reverts a file to a version, deleting it if it wasn’t there', async () => {
    const repo = repository('revert');
    const before = (await record(repo, '', git)) as string;
    writeFileSync(join(repo, 'a.txt'), 'changed');
    writeFileSync(join(repo, 'new.txt'), 'new');
    await record(repo, '', git);
    await revert(repo, 'a.txt', before, git);
    expect(read(repo, 'a.txt')).toBe('a1');
    await revert(repo, 'new.txt', before, git);
    expect(existsSync(join(repo, 'new.txt'))).toBe(false);
  });

  it('lists a folder’s versions and its files changed since one, and reverts them all', async () => {
    const repo = repository('folder');
    mkdirSync(join(repo, 'src'));
    writeFileSync(join(repo, 'src/x.ts'), 'x1');
    writeFileSync(join(repo, 'src/y.ts'), 'y1');
    const before = (await record(repo, '', git)) as string;
    // Changed under it, added, renamed out of it; and outside it.
    writeFileSync(join(repo, 'src/x.ts'), 'x2');
    writeFileSync(join(repo, 'src/new.ts'), 'new');
    mkdirSync(join(repo, 'lib'));
    renameSync(join(repo, 'src/y.ts'), join(repo, 'lib/y.ts'));
    writeFileSync(join(repo, 'a.txt'), 'a2');
    writeFileSync(join(repo, 'srcs.txt'), 'not under src');
    await record(repo, 'Agent', git);
    // Its versions: the records its files changed in.
    expect((await fileHistory(repo, 'src', git)).map((r) => r.label)).toEqual(['Agent', '']);
    expect(await folderChanges(repo, 'src', before, git)).toEqual([
      { path: 'lib/y.ts', from: 'src/y.ts', status: 'renamed' },
      { path: 'src/new.ts', status: 'added' },
      { path: 'src/x.ts', status: 'modified' },
    ]);
    // The worktree's top: every file; its versions as git names it.
    expect(await folderChanges(repo, '', before, git)).toHaveLength(5);
    expect(await fileHistory(repo, '.', git)).toHaveLength(2);
    // One of the files alone, back under the name it had.
    await revertFolder(repo, 'lib/y.ts', before, git);
    expect(read(repo, 'src/y.ts')).toBe('y1');
    expect(existsSync(join(repo, 'lib/y.ts'))).toBe(false);
    expect(read(repo, 'src/x.ts')).toBe('x2');
    renameSync(join(repo, 'src/y.ts'), join(repo, 'lib/y.ts'));
    await revertFolder(repo, 'src', before, git);
    expect(read(repo, 'src/x.ts')).toBe('x1');
    expect(read(repo, 'src/y.ts')).toBe('y1');
    expect(existsSync(join(repo, 'lib/y.ts'))).toBe(false);
    expect(existsSync(join(repo, 'src/new.ts'))).toBe(false);
    // Outside it, as they were.
    expect(read(repo, 'a.txt')).toBe('a2');
    expect(read(repo, 'srcs.txt')).toBe('not under src');
  });

  it('lists a file’s versions through its renames, each under its name then, and reverts one', async () => {
    const repo = repository('renamed');
    const first = (await record(repo, '', git)) as string;
    writeFileSync(join(repo, 'a.txt'), 'a2');
    await record(repo, 'Edited', git);
    renameSync(join(repo, 'a.txt'), join(repo, 'c.txt'));
    await record(repo, 'Renamed', git);
    writeFileSync(join(repo, 'c.txt'), 'c3');
    await record(repo, 'Edited again', git);
    const versions = await fileHistory(repo, 'c.txt', git);
    expect(versions.map((v) => [v.label, v.name])).toEqual([
      ['Edited again', undefined],
      ['Renamed', undefined],
      ['Edited', 'a.txt'],
      ['', 'a.txt'],
    ]);
    expect(await textIn(repo, (versions[2] as { commit: string }).commit, 'a.txt', git)).toBe('a2');
    // Back as it was then: under its name then.
    await revert(repo, 'c.txt', first, git);
    expect(read(repo, 'a.txt')).toBe('a1');
    expect(existsSync(join(repo, 'c.txt'))).toBe(false);
  });

  it('finds the versions that have a text, under the file’s name then, and a folder’s', async () => {
    const repo = repository('search');
    const at = async (label: string) => (await record(repo, label, git)) as string;
    writeFileSync(join(repo, 'a.txt'), 'the Total: -x\n');
    const had = await at('Added');
    renameSync(join(repo, 'a.txt'), join(repo, 'c.txt'));
    const renamed = await at('Renamed');
    // Another file under its old name has the text; it no longer does.
    writeFileSync(join(repo, 'a.txt'), 'total: -x\n');
    writeFileSync(join(repo, 'c.txt'), 'gone\n');
    const gone = await at('Gone');
    expect(await searchHistory(repo, 'c.txt', 'total: -X', git)).toEqual([renamed, had]);
    expect(await searchHistory(repo, 'c.txt', '-', git)).toEqual([renamed, had]);
    expect(await searchHistory(repo, 'c.txt', 'gone', git)).toEqual([gone]);
    // As it's written, not a pattern.
    expect(await searchHistory(repo, 'c.txt', 't.tal', git)).toEqual([]);
    expect(await searchHistory(repo, '.', 'total', git)).toEqual([gone, renamed, had]);
    // Git failing isn't finding nothing.
    const broken: Git = (cwd, args, ...rest) =>
      git(cwd, args[0] === 'grep' ? ['grep', '--no-such'] : args, ...rest);
    await expect(searchHistory(repo, 'c.txt', 'x', broken)).rejects.toThrow('no-such');
    // None before the first record.
    expect(await searchHistory(repository('unsearched'), 'a.txt', 'a1', git)).toEqual([]);
  });

  it('lists the last records with files changed, each with its own; not the files as found', async () => {
    const repo = repository('recent');
    expect(await recentChanges(repo, git)).toEqual([]);
    let time = 0;
    const at = (label: string, always = false) =>
      record(repo, label, git, { now: () => ++time, always });
    const found = await at('');
    expect(await recentChanges(repo, git)).toEqual([]);
    writeFileSync(join(repo, 'a.txt'), 'a2');
    writeFileSync(join(repo, 'new.txt'), 'new');
    const edited = await at('External change');
    const labelled = await at('Mine', true);
    renameSync(join(repo, 'b.txt'), join(repo, 'c.txt'));
    const renamed = await at('Rename');
    const last = {
      commit: renamed,
      before: labelled,
      time: 4,
      label: 'Rename',
      changes: [{ path: 'c.txt', from: 'b.txt', status: 'renamed' }],
    };
    expect(await recentChanges(repo, git)).toEqual([
      last,
      {
        commit: edited,
        before: found,
        time: 2,
        label: 'External change',
        changes: [
          { path: 'a.txt', status: 'modified' },
          { path: 'new.txt', status: 'added' },
        ],
      },
    ]);
    expect(await recentChanges(repo, git, 1)).toEqual([last]);
  });

  it('records one after another, when asked at once', async () => {
    const repo = repository('queue');
    writeFileSync(join(repo, 'a.txt'), 'x');
    const made = await Promise.all([
      record(repo, 'one', git),
      record(repo, 'two', git, { always: true }),
      record(repo, 'three', git, { always: true }),
    ]);
    expect(made.every((commit) => commit !== undefined)).toBe(true);
    expect(run(repo, 'rev-list', '--count', HISTORY).trim()).toBe('3');
  });
});
