// What an agent's session changed in a worktree, as one: every file its turns changed, each from
// before the first of them that did to the file as it is (docs/design-agent-changes.md). "Before" is
// a commit of its own, under a ref named for the session, so a diff has one place to start from
// whichever turn first changed the file.

import { existsSync } from 'node:fs';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseNameStatus, type Change, type Git } from './git.js';
import { IDENTITY, listTurns, type Turn } from './turns.js';

/** Where the files as they were before each session are kept, a ref each, in the worktree's own. */
export const SESSIONS = 'refs/worktree/cerebro/sessions/';

/** A file a session changed. */
export interface SessionChange extends Change {
  /** Its content now, as git names it (zeros for one deleted): it's another once it changes. */
  content: string;
}

/** What each session's turns changed, as last asked: turns only add up, so it's kept by them. */
interface Before {
  turns: string;
  paths: string[];
}
const known = new Map<string, Before>();

/** Runs `task` with an index of its own, the repository's untouched. */
async function withIndex<T>(task: (env: Record<string, string>) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), 'cerebro-session-'));
  try {
    return await task({ GIT_INDEX_FILE: join(folder, 'index') });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * The files `turns` (the oldest first) changed, each as it was before the first that did, committed
 * under the session's ref. A rename is a file gone and another added: renames are found against now.
 */
async function before(worktree: string, session: string, turns: Turn[], run: Git): Promise<Before> {
  const said = await run(
    worktree,
    ['diff-tree', '--stdin', '--no-commit-id', '-r', '-z', '--no-renames'],
    undefined,
    // Each against its parent: the snapshot before the turn.
    turns.map((turn) => `${turn.end}\n`).join(''),
  );
  const fields = said.split('\0');
  const entries = new Map<string, string>();
  for (let i = 0; i + 1 < fields.length; i += 2) {
    // ":mode mode blob blob status", then the path. No mode (zeros) takes it out of the index.
    const [mode, , blob] = (fields[i] as string).slice(1).split(' ') as [string, string, string];
    const path = fields[i + 1] as string;
    if (!entries.has(path)) entries.set(path, `${mode} ${blob}\t${path}\0`);
  }
  await withIndex(async (env) => {
    await run(worktree, ['read-tree', (turns[0] as Turn).start], env);
    await run(
      worktree,
      ['update-index', '--replace', '-z', '--index-info'],
      env,
      [...entries.values()].join(''),
    );
    const tree = (await run(worktree, ['write-tree'], env)).trim();
    const message = 'Cerebro: before a session';
    const commit = await run(worktree, [...IDENTITY, 'commit-tree', tree, '-m', message]);
    await run(worktree, ['update-ref', `${SESSIONS}${session}`, commit.trim()]);
  });
  return { turns: turns.map((turn) => turn.id).join(), paths: [...entries.keys()] };
}

/**
 * Those of `paths` that something else took the place of: a folder is there now, or a link where a
 * folder on the way was. Git refuses them as files, and all the others with them. A folder that's a
 * repository (a submodule) is git's to say.
 */
async function replacedAmong(worktree: string, paths: readonly string[]): Promise<Set<string>> {
  const kinds = new Map<string, Promise<'folder' | 'link' | undefined>>();
  const kindOf = (path: string) => {
    const known = kinds.get(path);
    if (known) return known;
    const kind = lstat(join(worktree, path)).then(
      (found) => (found.isDirectory() ? 'folder' : found.isSymbolicLink() ? 'link' : undefined),
      () => undefined,
    );
    kinds.set(path, kind);
    return kind;
  };
  const replaced = await Promise.all(
    paths.map(async (path) => {
      const parts = path.split('/');
      const above = parts.slice(1).map((_, i) => kindOf(parts.slice(0, i + 1).join('/')));
      if ((await Promise.all(above)).includes('link')) return true;
      return (await kindOf(path)) === 'folder' && !existsSync(join(worktree, path, '.git'));
    }),
  );
  return new Set(paths.filter((_, i) => replaced[i]));
}

/** What `session` changed in the worktree, as the files are now; none of what's as it was. */
export async function sessionChanges(
  worktree: string,
  session: string,
  run: Git,
): Promise<SessionChange[]> {
  const turns = (await listTurns(worktree, run))
    .filter((turn) => turn.session === session)
    .reverse();
  if (turns.length === 0) return [];
  const key = JSON.stringify([worktree, session]);
  let kept = known.get(key);
  if (kept?.turns !== turns.map((turn) => turn.id).join()) {
    kept = await before(worktree, session, turns, run);
    known.set(key, kept);
  }
  const { paths } = kept;
  return withIndex(async (env) => {
    const from = `${SESSIONS}${session}`;
    await run(worktree, ['read-tree', from], env);
    // Those there now, whether git tracks them or not; those gone, out.
    const update = (how: string[], files: readonly string[]) =>
      run(
        worktree,
        ['update-index', ...how, '-z', '--stdin'],
        env,
        files.map((path) => `${path}\0`).join(''),
      );
    const replaced = await replacedAmong(worktree, paths);
    await update(['--force-remove'], [...replaced]);
    await update(
      ['--add', '--remove', '--replace'],
      paths.filter((path) => !replaced.has(path)),
    );
    const fields = (await run(worktree, ['diff-index', '--cached', '-z', '-M', from], env)).split(
      '\0',
    );
    const names: string[] = [];
    const contents = new Map<string, string>();
    for (let i = 0; i + 1 < fields.length;) {
      const [, , , content, status] = (fields[i++] as string).split(' ');
      const count = (status as string).startsWith('R') ? 2 : 1;
      const paths = fields.slice(i, i + count);
      i += count;
      names.push(status as string, ...paths);
      contents.set(paths.at(-1) as string, content as string);
    }
    return parseNameStatus([...names, ''].join('\0')).map((change) => ({
      ...change,
      content: contents.get(change.path) as string,
    }));
  });
}
