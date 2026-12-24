// Annotate with Git Blame in a diff, as IntelliJ's (`AnnotateDiffViewerAction`): from the gutter of
// either side, who last changed each of its lines (blame.tsx), until it's closed, or the diff is; in
// a diff window, kept as it goes on to another file.
// The side that's the file as it is, or an agent's turn's, has the sessions that wrote its lines.

import { onCleanup } from '@cerebro-ide/jsx';
import type { DiffEditorProps, DiffSide } from '@cerebro-ide/ui-editor';
import { openContextMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { annotated, annotationFor, type Annotated } from './blame.js';
import { BEFORE_SESSION, isTree, otherFile } from './diff-viewer.js';
import { EMPTY_TREE } from './git-refs.js';
import { diffTab, type Range } from './tab-ids.js';

const MENU = 'diff/gutter';

/** What the gutter's menu is given: the side it's opened on, by its id among the annotated. */
interface SideContext {
  id: string;
  side: Annotated;
}

/** A diff: of a file of a worktree's, against its last commit, or as `range` says. */
interface DiffOf {
  worktree: string;
  path: string;
  range?: Range | undefined;
}

/**
 * What each side is a version of; undefined for one git has no history of: another file, nothing,
 * the files as they were before a session, or a tree. The left one is of `from`, if it was renamed since.
 */
export function sidesOf(
  { worktree, path, range }: DiffOf,
  from = path,
): Record<DiffSide, Annotated | undefined> {
  const at = (hash: string, file: string) =>
    hash === EMPTY_TREE || isTree(hash) || hash.startsWith(BEFORE_SESSION)
      ? undefined
      : { worktree, path: file, hash };
  const other = range && otherFile(range, path) !== undefined;
  const left = other ? undefined : at(range?.from ?? 'HEAD', from);
  const right = range?.to === undefined ? { worktree, path } : at(range.to, path);
  return range?.swapped ? { a: right, b: left } : { a: left, b: right };
}

/** The annotations of a diff's sides, given their texts, as its editors take them. */
export type DiffAnnotations = (sides: {
  original: string;
  text: string;
  from?: string;
}) => Pick<Required<DiffEditorProps>, 'annotate' | 'onGutterMenu'>;

/**
 * The annotations of a diff's sides, closed as the diff is (where this is called is gone). The sides
 * in `kept` start annotated, and those that are as it closes are left in it, for the diff shown next
 * in its place. A side with nothing to annotate, an added file's, says nothing of the next one's.
 */
export function annotatingDiff(
  services: MenuServices,
  diff: DiffOf,
  kept?: Set<DiffSide>,
): DiffAnnotations {
  const id = (side: DiffSide) => `${side}:${diff.worktree}/${diffTab(diff.path, diff.range).id}`;
  /** What can be annotated, once the diff's read. */
  let read: ReturnType<typeof sidesOf> | undefined;
  onCleanup(() => {
    for (const side of ['a', 'b'] as const) {
      const on = annotated.delete(id(side));
      if (!read?.[side]) continue;
      if (on) kept?.add(side);
      else kept?.delete(side);
    }
  });
  return ({ original, text, from }) => {
    const sides = sidesOf(diff, from);
    // No lines to annotate; and a file git hasn't committed isn't annotated, as IntelliJ's.
    if (original === '') sides.a = undefined;
    if (text === '' || (original === '' && !diff.range)) sides.b = undefined;
    // As it's first read: closed since, a side stays so as it's read again.
    if (!read) {
      for (const side of kept ?? []) {
        const target = sides[side];
        if (target) annotated.set(id(side), target);
      }
    }
    read = sides;
    return {
      annotate: (side) => annotationFor(id(side)),
      onGutterMenu: (which, event) => {
        const side = sides[which];
        if (!side) event.preventDefault();
        else openContextMenu(services, MENU, event, { id: id(which), side } satisfies SideContext);
      },
    };
  };
}

/** Annotate with Git Blame in a diff's gutter's menu. */
export function setupAnnotateDiff({ commands, menus }: MenuServices): void {
  commands.register<SideContext | undefined>({
    id: 'diff.annotate',
    label: 'A&nnotate with Git Blame',
    // Find Action asks with no side.
    enabled: (c) => c !== undefined,
    checked: (c) => c !== undefined && annotated.has(c.id),
    run: (c) => {
      const { id, side } = c as SideContext;
      if (annotated.has(id)) annotated.delete(id);
      else annotated.set(id, side);
    },
  });
  menus.contribute({ menu: MENU, item: { command: 'diff.annotate' } });
}
