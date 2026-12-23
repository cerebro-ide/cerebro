import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { git, sessionChanges, SESSIONS, TurnRecorder } from '../src/index.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-session-changes-')));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' });

/** A repository, and a way to make a turn in it: what it does to the files. */
function repository(name: string, files: Record<string, string>) {
  const repo = join(root, name);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  run(repo, 'config', 'core.autocrlf', 'false');
  const write = (path: string, text: string) => {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  run(repo, 'add', '.');
  run(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
  let time = 0;
  const recorder = new TurnRecorder(git, () => ++time);
  const turn = async (session: string, change: () => void) => {
    await recorder.started(session, repo, 'Do it', session);
    change();
    await recorder.ended(session);
  };
  const remove = (path: string) => {
    rmSync(join(repo, path), { recursive: true });
  };
  const changes = async (session: string) =>
    (await sessionChanges(repo, session, git)).map(({ content, ...change }) => {
      expect(content).toMatch(/^[0-9a-f]{40}$/);
      return change;
    });
  const was = (session: string, path: string) => run(repo, 'show', `${SESSIONS}${session}:${path}`);
  return { repo, write, remove, turn, changes, was };
}

describe('a session’s changes as one', () => {
  it('are each file its turns changed, from before the first that did to the file as it is', async () => {
    const { repo, write, turn, changes, was } = repository('one', { 'a.ts': '1', 'b.ts': '1' });
    expect(await changes('s')).toEqual([]);
    // Yours, not in git: before the session, not its.
    write('mine.ts', 'mine');
    await turn('s', () => {
      write('a.ts', '2');
      write('new.ts', 'new');
    });
    // Another's, and yours, between its turns.
    await turn('other', () => {
      write('b.ts', '2');
    });
    write('c.ts', 'yours');
    await turn('s', () => {
      write('a.ts', '3');
      write('b.ts', '3');
      write('mine.ts', 'changed');
    });
    expect(await changes('s')).toEqual([
      { path: 'a.ts', status: 'modified' },
      { path: 'b.ts', status: 'modified' },
      { path: 'mine.ts', status: 'modified' },
      { path: 'new.ts', status: 'added' },
    ]);
    expect(['a.ts', 'b.ts', 'mine.ts'].map((path) => was('s', path))).toEqual(['1', '2', 'mine']);
    expect(await changes('other')).toEqual([{ path: 'b.ts', status: 'modified' }]);
    // As the files are: one put back isn't changed; committed, they still are.
    write('a.ts', '1');
    run(repo, 'add', '.');
    run(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'second');
    expect((await changes('s')).map((change) => change.path)).toEqual([
      'b.ts',
      'mine.ts',
      'new.ts',
    ]);
    // Nothing's staged by looking.
    expect(run(repo, 'status', '--porcelain')).toBe('');
  });

  it('find renames and files gone, and a file made a folder; another content each time one changes', async () => {
    const long = Array.from({ length: 20 }, (_, i) => `line ${String(i)}`).join('\n');
    const { repo, write, remove, turn, changes } = repository('renames', {
      'old name.ts': long,
      'gone.ts': 'gone',
      thing: 'a file',
    });
    await turn('s', () => {
      remove('old name.ts');
      write('נייד/new.ts', long);
      remove('gone.ts');
      remove('thing');
      write('thing/inside.ts', 'inside');
      write('made.ts', 'made');
    });
    // Made and taken away again: nothing.
    await turn('s', () => {
      remove('made.ts');
    });
    expect(await changes('s')).toEqual([
      { path: 'gone.ts', status: 'deleted' },
      { path: 'thing', status: 'deleted' },
      { path: 'thing/inside.ts', status: 'added' },
      { path: 'נייד/new.ts', status: 'renamed', from: 'old name.ts' },
    ]);
    const contentOf = async (path: string) =>
      (await sessionChanges(repo, 's', git)).find((change) => change.path === path)?.content;
    const first = await contentOf('thing/inside.ts');
    expect(await contentOf('thing/inside.ts')).toBe(first);
    write('thing/inside.ts', 'changed');
    expect(await contentOf('thing/inside.ts')).not.toBe(first);
  });

  it('leave out a file of its own that a folder or a link took the place of since', async () => {
    const { repo, write, remove, turn, changes } = repository('replaced', { 'a.ts': '1' });
    await turn('s', () => {
      write('config', 'a file');
      write('src/lib/deep.ts', 'deep');
      write('stays.ts', 'stays');
      // A repository inside, which git adds as one.
      write('inner/file.ts', 'inner');
      run(join(repo, 'inner'), 'init', '-q');
      run(join(repo, 'inner'), 'add', '.');
      const as = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
      run(join(repo, 'inner'), ...as, 'commit', '-qm', 'inner');
    });
    remove('config');
    write('config/main.ts', 'yours');
    remove('src/lib');
    write('elsewhere/deep.ts', 'another');
    symlinkSync(join(repo, 'elsewhere'), join(repo, 'src/lib'), 'junction');
    expect(await changes('s')).toEqual([
      { path: 'inner', status: 'added' },
      { path: 'stays.ts', status: 'added' },
    ]);
  });
});
