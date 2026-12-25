// The editor tabs' ids that name what a tab shows besides a file: a diff's, against a commit or
// between two, and a repository version's. The tabs are reopened from them between runs.

import type { Tab } from '@cerebro-ide/layout';
import { BEFORE_SESSION, comparedName, isTree, revisionName } from './diff-viewer.js';

/**
 * Two commits to compare (a turn's snapshots), or two trees (`treeRevision`); or a commit, a branch or a tag (named in full, as
 * `refs/tags/v1`) with the file as it is: Compare with Branch or Tag, or a session's changes. The
 * file as it is, is on the right, or on the left if `swapped` (Swap Branches). Or, with another
 * file's path after `file:` (`FILE`), that file and this one, both as they are; or two folders
 * (`foldersRange`).
 */
export interface Range {
  from: string;
  to?: string;
  swapped?: true;
}

/**
 * A diff tab's id: the file's path in the worktree, marked as a diff, against its last commit
 * (`diff:path`), between two commits (`diff@from..to:path`), or against a branch or tag as it is
 * (`diff@refs/heads/b..:path`), or as it is against one (`diff@..refs/heads/b:path`). A ref's name has neither `..` nor `:` (git check-ref-format).
 * Another file's path after `diff@` may have both: it's encoded.
 */
const DIFF = 'diff';

const encoded = (from: string) =>
  from.includes(':') ? encodeURIComponent(from).replaceAll('.', '%2E') : from;
/** Encoded, a file's or folders' is still no commit's hash or full ref, by its start. */
const decoded = (from: string) =>
  /^(?:file|folders)%3A/.test(from) ? decodeURIComponent(from) : from;

const rangeId = ({ from, to, swapped }: Range) =>
  swapped ? `..${encoded(from)}` : `${encoded(from)}..${to ?? ''}`;

export const diffTab = (path: string, range?: Range): Tab => ({
  id: range ? `${DIFF}@${rangeId(range)}:${path}` : `${DIFF}:${path}`,
  title: comparedName(range, path) ?? (path.split('/').at(-1) as string),
});

const DIFF_ID = /^diff(?:@([^:]*?)\.\.([^:]*))?:(.*)$/s;

/** The file a diff tab shows, if it's one. */
export function diffPath(tabId: string): string | undefined {
  return DIFF_ID.exec(tabId)?.[3];
}

/**
 * A file as it was at a commit, read-only: IntelliJ's Open Repository Version, its tab named as
 * IntelliJ's (`AbstractVcsVirtualFile.getPresentableName`), the file's name and the revision.
 */
export const revisionTab = (path: string, hash: string): Tab => ({
  id: `rev@${hash}:${path}`,
  title: `${path.split('/').at(-1) as string} (${hash})`,
});

const REVISION_ID = /^rev@([^:]+):(.*)$/s;

/** The file and commit a repository version's tab shows, if it's one. */
export function revisionOf(tabId: string): { path: string; hash: string } | undefined {
  const match = REVISION_ID.exec(tabId);
  return match ? { hash: match[1] as string, path: match[2] as string } : undefined;
}

/**
 * A tab with every file's diff, one under another (all-diffs.tsx): the uncommitted changes, or what
 * differs in a range. Its id is a diff's, of no one file.
 */
export const allDiffsTab = (range?: Range): Tab => ({
  id: `diffs@${range ? rangeId(range) : ''}`,
  title: !range
    ? 'Uncommitted Changes'
    : range.from.startsWith(BEFORE_SESSION)
      ? 'Session’s Changes'
      : range.to === undefined
        ? `Changes from ${revisionName(range.from)}`
        : isTree(range.to)
          ? 'Changes in several commits'
          : `Changes in ${revisionName(range.to)}`,
});

/** What a tab with every file's diff shows, if it's one: a range's, or with none, the uncommitted. */
export function allDiffsOf(tabId: string): { range?: Range } | undefined {
  if (!tabId.startsWith('diffs@')) return undefined;
  const range = diffRange(`${DIFF}${tabId.slice('diffs'.length)}:`);
  return range ? { range } : {};
}

/**
 * A diff of no files, IntelliJ's blank diff window: what's typed or pasted on its sides (blank-diff.tsx). Each
 * is its own, so one opens however many there are.
 */
export const blankDiffTab = (): Tab => ({
  id: `blank-diff:${crypto.randomUUID()}`,
  title: 'Blank Diff',
});

export const isBlankDiff = (tabId: string): boolean => tabId.startsWith('blank-diff:');

/** A project's board (board.tsx), the same in each of its worktrees. */
export const boardTab = (project: string): Tab => ({ id: `board:${project}`, title: 'Board' });

export const isBoard = (tabId: string): boolean => tabId.startsWith('board:');

/** What a diff tab compares its file with or between, if not with its last commit. */
export function diffRange(tabId: string): Range | undefined {
  const match = DIFF_ID.exec(tabId);
  if (match?.[1] === undefined) return undefined;
  const [left, right] = [decoded(match[1]), decoded(match[2] as string)];
  if (left === '') return { from: right, swapped: true };
  return right ? { from: left, to: right } : { from: left };
}
