// An agent's turns, kept as snapshots of the worktree: one when a prompt is sent, one when the turn
// ends, so what the turn changed is the difference between them, whoever else touched the files.
// A snapshot is a commit of every file git doesn't ignore, made through a copy of the worktree's
// index (the real one, and so what's staged, is untouched), and kept by a ref in the worktree's own
// namespace (refs/worktree/), so git keeps it and other worktrees don't see it.

import { copyFile, rm, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Git } from './git.js';

/** Where a worktree's turns are kept, a ref each. */
export const TURNS = 'refs/worktree/cerebro/turns/';

/** Snapshots are commits; git wants a name for them, whoever the user is. */
export const IDENTITY = ['-c', 'user.name=Cerebro', '-c', 'user.email=cerebro@localhost'];

/** The longest prompt kept with a turn, in characters. */
const PROMPT_LIMIT = 200;

export interface Turn {
  /** The turn's ref, under TURNS. */
  id: string;
  /** The snapshots before and after it. */
  start: string;
  end: string;
  /** The prompt that started it, cut short. */
  prompt: string;
  /** The session it's of (Claude Code's id); none for one kept before turns said so. */
  session?: string;
  /** When it ended, in milliseconds. */
  time: number;
}

/** A turn under way: its snapshot before it is taken, or being taken, by its worktree's queue. */
interface Open {
  worktree: string;
  commit: Promise<string>;
  prompt: string;
  session: string | undefined;
}

let indexes = 0;

/**
 * The repository's other worktrees inside the one at `top`, relative to it: Claude Code makes a
 * session's in `.claude/worktrees` (measured, 2.1.356). Git would add each as a submodule.
 */
async function worktreesInside(worktree: string, top: string, run: Git): Promise<string[]> {
  const listed = await run(worktree, ['worktree', 'list', '--porcelain']);
  const root = `worktree ${top}/`;
  return listed
    .split('\n')
    .filter((line) => line.startsWith(root))
    .map((line) => line.slice(root.length));
}

/**
 * A commit of the worktree's files as they are, after `parent` (if any); other worktrees inside it
 * aren't its files.
 */
export async function snapshot(
  worktree: string,
  parent: string | undefined,
  message: string,
  run: Git,
): Promise<string> {
  const said = await run(worktree, ['rev-parse', '--show-toplevel', '--git-path', 'index']);
  const [top, own] = said.trim().split('\n') as [string, string];
  const index = resolve(worktree, own);
  const inside = await worktreesInside(worktree, top, run);
  const temp = join(tmpdir(), `cerebro-index-${String(process.pid)}-${String(++indexes)}`);
  // A repository with nothing added yet has no index: the copy starts empty. The copy keeps the
  // index's time, down to the second: git reads a file changed as late as the index was written
  // rather than trust its size and time ("racy git"), which a copy made later would hide.
  await copyFile(index, temp).then(
    async () => {
      const { atime, mtimeMs } = await stat(index);
      await utimes(temp, atime, Math.floor(mtimeMs / 1000));
    },
    () => undefined,
  );
  try {
    const env = { GIT_INDEX_FILE: temp };
    const others = inside.map((path) => `:(top,exclude,literal)${path}`);
    await run(
      worktree,
      ['add', '--all', ...(others.length > 0 ? ['--', ':/', ...others] : [])],
      env,
    );
    const tree = (await run(worktree, ['write-tree'], env)).trim();
    const parents = parent === undefined ? [] : ['-p', parent];
    return (
      await run(worktree, [...IDENTITY, 'commit-tree', tree, ...parents, '-m', message])
    ).trim();
  } finally {
    await rm(temp, { force: true });
  }
}

/** The worktree's last commit; undefined before the first. */
async function head(worktree: string, run: Git): Promise<string | undefined> {
  try {
    return (await run(worktree, ['rev-parse', '--verify', 'HEAD'])).trim();
  } catch {
    return undefined;
  }
}

/** The worktree's turns, the latest first. */
export async function listTurns(worktree: string, run: Git): Promise<Turn[]> {
  const output = await run(worktree, [
    'for-each-ref',
    '--format=%(refname)%09%(objectname)%09%(parent)%09%(subject)',
    TURNS,
  ]);
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [ref, end, start, subject] = line.split('\t') as [string, string, string, string];
      const id = ref.slice(TURNS.length);
      let said: { prompt?: string; session?: string } = {};
      try {
        said = JSON.parse(subject) as typeof said;
      } catch {
        // Not one of ours: no prompt to show.
      }
      const { prompt = '', session } = said;
      const time = Number(id.split('-')[0]);
      return { id, start, end, prompt, ...(session === undefined ? {} : { session }), time };
    })
    .sort((a, b) => b.time - a.time);
}

/**
 * The worktree `folder` is in, if it's one of the repository `known` is in; undefined for a folder
 * elsewhere, or in no repository.
 */
export async function worktreeAt(
  folder: string,
  known: string,
  run: Git,
): Promise<string | undefined> {
  const at = async (path: string) => {
    const said = await run(path, [
      'rev-parse',
      '--path-format=absolute',
      '--show-toplevel',
      '--git-common-dir',
    ]);
    return said.trim().split('\n') as [string, string];
  };
  try {
    const [[top, repository], [, own]] = await Promise.all([at(folder), at(known)]);
    return repository === own ? top : undefined;
  } catch {
    return undefined;
  }
}

/** Records each agent's turns: a snapshot when it's sent a prompt, another when it's done. */
export class TurnRecorder {
  /** Each agent's turn under way. */
  private readonly starts = new Map<string, Open>();
  /** Each worktree's snapshots, one after the other. */
  private readonly queues = new Map<string, Promise<unknown>>();
  private count = 0;

  constructor(
    private readonly run: Git,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * The agent `key`, in `worktree`, was sent `prompt`, in `session`. A turn of its still open was cut short: no
   * Stop comes after an interrupt (Claude Code's hooks reference), so it ends here, under its own
   * prompt, and that snapshot is the new turn's start too. If it can't be ended (its own start
   * failed), or was in another worktree, the new turn starts from a snapshot of its own.
   */
  started(key: string, worktree: string, prompt: string, session?: string): Promise<void> {
    const last = this.starts.get(key);
    const open = last?.worktree === worktree ? last : undefined;
    // Not ended if its start failed, as below.
    const elsewhere = last && !open ? this.ended(key).catch(() => undefined) : undefined;
    // One task: a fallback queued once the end has failed would wait behind a turn ending after.
    const commit = this.queue(worktree, async () => {
      if (open) {
        try {
          return await this.keepNow(open);
        } catch {
          // Its start failed: this turn's own.
        }
      }
      return snapshot(worktree, await head(worktree, this.run), 'Cerebro: before a turn', this.run);
    });
    // Known at once, so a turn that ends before its snapshot is taken is still kept.
    this.starts.set(key, { worktree, commit, prompt: prompt.slice(0, PROMPT_LIMIT), session });
    return Promise.all([commit, elsewhere]).then(() => undefined);
  }

  /**
   * The agent `key` is working in `worktree` now: a turn under way in another (it entered one with
   * Claude Code's EnterWorktree) is kept there as far as it got, and goes on here.
   */
  async moved(key: string, worktree: string): Promise<void> {
    const open = this.starts.get(key);
    if (!open || open.worktree === worktree) return;
    await this.started(key, worktree, open.prompt, open.session);
  }

  /** The agent `key` is done with its turn: kept, if it was seen starting. */
  async ended(key: string): Promise<void> {
    const start = this.starts.get(key);
    if (!start) return;
    this.starts.delete(key);
    await this.queue(start.worktree, () => this.keepNow(start));
  }

  /**
   * Keeps a turn: a snapshot after its start, under a ref of its own. Gives the snapshot. Run in
   * its worktree's queue.
   */
  private async keepNow(start: Open): Promise<string> {
    const message = JSON.stringify({ prompt: start.prompt, session: start.session });
    const end = await snapshot(start.worktree, await start.commit, message, this.run);
    const id = `${String(this.now())}-${String(++this.count)}`;
    await this.run(start.worktree, ['update-ref', `${TURNS}${id}`, end]);
    return end;
  }

  /**
   * Keeps every turn under way, as the host stops: its agent stops with it, cutting the turn short
   * as an interrupt does. Then once every snapshot is taken (or has failed).
   */
  async endAll(): Promise<void> {
    await Promise.allSettled([...this.starts.keys()].map((key) => this.ended(key)));
    await this.settled();
  }

  /**
   * A worktree's turns under way, as far as its snapshots are taken: one whose start failed isn't
   * kept, so it's none.
   */
  async underWay(worktree: string): Promise<{ start: string; prompt: string; session?: string }[]> {
    await this.queues.get(worktree);
    const open = [...this.starts.values()].filter((turn) => turn.worktree === worktree);
    const taken = await Promise.allSettled(open.map((turn) => turn.commit));
    return open.flatMap(({ prompt, session }, i) => {
      const start = taken[i] as PromiseSettledResult<string>;
      if (start.status === 'rejected') return [];
      return [{ start: start.value, prompt, ...(session === undefined ? {} : { session }) }];
    });
  }

  /** Once the snapshots under way, in every worktree, are taken (or have failed). */
  async settled(): Promise<void> {
    await Promise.all(this.queues.values());
  }

  private queue<T>(worktree: string, task: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(worktree) ?? Promise.resolve()).then(task);
    // A failed snapshot doesn't stop the next.
    this.queues.set(
      worktree,
      next.catch(() => undefined),
    );
    return next;
  }
}
