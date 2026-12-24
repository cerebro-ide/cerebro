// The files of a session's changes a person has marked as reviewed, in Agent Changes or over their
// diffs in one tab: a mark is for the file's content, so it's off once the file changes, and on again
// if it's put back. Kept by worktree, as review notes are.

import type { Change } from './changes.js';
import { KeptLists } from './kept-lists.js';

/** A file a session changed, with its content as it is now, as git names it. */
export interface SessionChange extends Change {
  content: string;
}

/** A session's file, as reviewed: with that content, so not once it changes again. */
export interface Reviewed {
  session: string;
  path: string;
  content: string;
}

/** Each worktree's files reviewed. */
const reviewed = new KeptLists<Reviewed>('cerebro.reviewed');

export const isReviewed = (worktree: string, { session, path, content }: Reviewed): boolean =>
  reviewed
    .of(worktree)
    .some((r) => r.session === session && r.path === path && r.content === content);

/** Marks the files as reviewed, or not if they all are. */
export function flipReviewed(worktree: string, files: readonly Reviewed[]): void {
  if (files.length === 0) return;
  const mark = !files.every((file) => isReviewed(worktree, file));
  const others = reviewed
    .of(worktree)
    .filter((r) => !files.some((file) => file.session === r.session && file.path === r.path));
  // Each once: a folder's selected with its files.
  const once = files.filter((file, i) => files.findIndex((f) => f.path === file.path) === i);
  reviewed.keep(worktree, mark ? [...others, ...once] : others);
}
