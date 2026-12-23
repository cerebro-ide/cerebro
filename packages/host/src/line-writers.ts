// Which agent's turn wrote each line of a file (docs/design-line-authors.md): the turns' snapshots
// (turns.ts), one after the other, given to `git blame` as the history to follow (`-S`). A line
// first seen in the snapshot after a turn was written in that turn; one first seen in the snapshot
// before a turn was changed since the one before it, outside a turn unless another was under way.

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blameArgs, parseBlame, type BlameOptions } from './blame.js';
import type { Git } from './git.js';
import { listTurns, type Turn } from './turns.js';

/** A turn that isn't over: its snapshot before it, its prompt, and the session it's of. */
export type OpenTurn = Pick<Turn, 'start' | 'prompt' | 'session'>;

/** A turn that wrote some line. */
export interface WritingTurn extends OpenTurn {
  /** Its id; none while it's under way. */
  id?: string;
  /** When its snapshot before it was taken, in ms (whole seconds). */
  started: number;
}

/** Where some line came from: a turn, or, without one, a change outside them. */
export interface Writer {
  turn?: WritingTurn;
  /** When: the turn's end, else when the line was first seen (now, if in no snapshot). */
  time: number;
}

export interface LineWriters {
  writers: Writer[];
  /** Each line's, by its place among them. */
  lines: number[];
}

/** A turn as it's placed among the others: under way, it ends last. */
interface Placed {
  turn: WritingTurn;
  end: string | undefined;
  time: number;
}

/**
 * The snapshots in the order they were taken, each with what a line first seen in it came from. A
 * snapshot that ends a turn and starts the next is the end.
 */
export function inOrder(turns: readonly Placed[]): Map<string, Writer> {
  // Those under way end alike: in the order they started.
  const ended = [...turns].sort((a, b) => a.time - b.time || a.turn.started - b.turn.started);
  // A start's time is in whole seconds: it's after an end within the same second, as snapshots are
  // taken one at a time, and before its own.
  const second = (time: number) => Math.floor(time / 1000);
  const before = (start: Placed, end: Placed) => second(start.turn.started) < second(end.time);
  // Started in the same second: as they ended.
  const waiting = [...ended].sort((a, b) => a.turn.started - b.turn.started);
  const open: Placed[] = [];
  const order = new Map<string, Writer>();
  const start = (placed: Placed) => {
    const { turn } = placed;
    // Two under way: the last one started.
    const during = open.at(-1);
    if (!order.has(turn.start)) {
      order.set(turn.start, {
        ...(during ? { turn: during.turn } : {}),
        time: during?.time ?? turn.started,
      });
    }
    open.push(placed);
  };
  for (const end of ended) {
    while (waiting.includes(end) || (waiting[0] && before(waiting[0], end))) {
      start(waiting.shift() as Placed);
    }
    if (end.end === undefined) continue;
    open.splice(open.indexOf(end), 1);
    if (!order.has(end.end)) order.set(end.end, { turn: end.turn, time: end.time });
  }
  return order;
}

/**
 * Who wrote each line of a file's text, by the worktree's turns and those under way; null when it
 * has had none. With `at`, a snapshot of theirs, the text is the file's then: null for another
 * commit. Git's options as for the file's blame, so both follow lines alike.
 */
export async function lineWriters(
  worktree: string,
  path: string,
  text: string | Uint8Array,
  underWay: readonly OpenTurn[],
  run: Git,
  options: BlameOptions,
  now = Date.now(),
  at?: string,
): Promise<LineWriters | null> {
  const kept = await listTurns(worktree, run);
  const starts = [...new Set([...kept, ...underWay].map((turn) => turn.start))];
  if (starts.length === 0) return null;
  const said = await run(
    worktree,
    ['log', '--no-walk=unsorted', '--format=%H %ct', '--stdin'],
    undefined,
    starts.map((hash) => `${hash}\n`).join(''),
  );
  const times = new Map(
    said
      .trim()
      .split('\n')
      .map((line) => line.split(' ') as [string, string])
      .map(([hash, seconds]) => [hash, Number(seconds) * 1000]),
  );
  const placed = (turn: OpenTurn & { id?: string }, end?: string, time = Infinity): Placed => {
    const { id, start, prompt, session } = turn;
    const started = times.get(start) as number;
    return {
      turn: {
        ...(id === undefined ? {} : { id }),
        start,
        prompt,
        ...(session === undefined ? {} : { session }),
        started,
      },
      end,
      time,
    };
  };
  const open = underWay.map((turn) => placed(turn));
  const snapshots = inOrder([...kept.map((turn) => placed(turn, turn.end, turn.time)), ...open]);
  const taken = [...snapshots.keys()];
  const chain = at === undefined ? taken : taken.slice(0, taken.indexOf(at) + 1);
  if (chain.length === 0) return null;
  const folder = await mkdtemp(join(tmpdir(), 'cerebro-lines-'));
  let output: string;
  try {
    // Each with the one before it as its parent; the first with none.
    const history = join(folder, 'history');
    await writeFile(
      history,
      chain.map((hash, i) => `${[hash, ...chain.slice(i - 1, i)].join(' ')}\n`).join(''),
    );
    output = await run(
      worktree,
      [...blameArgs(options), '-S', history, '--contents', '-', chain.at(-1) as string, '--', path],
      undefined,
      text,
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  // In none of them: the turn under way's, or since the last.
  const latest = open.sort((a, b) => a.turn.started - b.turn.started).at(-1)?.turn;
  const since: Writer = { ...(latest ? { turn: latest } : {}), time: now };
  const writers: Writer[] = [];
  const places = new Map<Writer, number>();
  const lines = parseBlame(output, path).lines.map((hash) => {
    const found = hash === null ? since : (snapshots.get(hash) as Writer);
    let place = places.get(found);
    if (place === undefined) {
      place = writers.length;
      places.set(found, place);
      // One under way ends last: now, so far.
      writers.push({ ...found, time: Math.min(found.time, now) });
    }
    return place;
  });
  return { writers, lines };
}
