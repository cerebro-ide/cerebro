// Every changed file's diff in one tab, one under another, to read a whole change in one go: the
// uncommitted changes, a commit's, or an agent's turn's or session's. WebStorm has a combined diff
// (a claim, from memory: none of its pages was read); this one's details are Claude's, open to
// change. One toolbar over them all, the diff viewer's: Next Difference goes on to the next file,
// and the settings are every diff's. Each file's name stays at the top as its diff scrolls by, and
// folds it; a session's file can be marked as reviewed there, which folds it too, so what's left to
// read is what's open. A diff is made as it's scrolled near, so many files open at once.

import { onCleanup, render } from '@cerebro-ide/jsx';
import { effect, signal, untracked, type Signal } from '@cerebro-ide/reactive';
import type { DiffControl } from '@cerebro-ide/ui-editor';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { tooltip } from '@cerebro-ide/ui-tooltip';

import { changeContent, isDirectory, REFRESH_MS, type Change } from './changes.js';
import { BEFORE_SESSION, DiffToolbar, diffIn, diffViewer, type DiffMoves } from './diff-viewer.js';
import type { Host } from './environments.js';
import { icon } from './icons.js';
import { flipReviewed, isReviewed, type Reviewed, type SessionChange } from './reviewed.js';
import type { Range } from './tab-ids.js';

/** How far from what shows a diff is made, before it's scrolled to. */
const NEAR = '600px';

/** A file among them. */
interface Section {
  path: string;
  change: Signal<Change>;
  /** Whether a session's is marked as reviewed; no other can be. */
  reviewed: () => boolean;
  element: HTMLElement;
  folded: Signal<boolean>;
  fold: (away: boolean) => void;
  /** Its diff's controls, once it's made; none for a binary file. */
  control: Signal<DiffControl | undefined>;
  /** Makes its diff, if it isn't yet. */
  make: () => void;
  dispose: () => void;
}

/** The session whose changes these are, if they're one's. */
const sessionOf = (range?: Range) =>
  range?.from.startsWith(BEFORE_SESSION) ? range.from.slice(BEFORE_SESSION.length) : undefined;

/** Reads the files that differ: a session's are its own, whatever else changed since it started. */
async function readFiles(host: Host, worktree: string, range?: Range): Promise<Change[]> {
  const session = sessionOf(range);
  const found =
    session !== undefined
      ? host.request('agent.changes', { path: worktree, session })
      : host.request('git.changes', { path: worktree, ...range });
  // A folder git doesn't look in (another repository) has no diff.
  return ((await found) as Change[]).filter((change) => !isDirectory(change));
}

export function AllDiffs(props: {
  services: MenuServices;
  host: Host;
  worktree: string;
  /** What's compared; without it, the uncommitted changes. */
  range?: Range;
  /** Opens a file of the worktree's, as it is. */
  open: (path: string) => void;
  /** A file's diff, as one of several down a page (`DiffViewerProps.within`). */
  diff: (path: string, within: (diff: DiffControl) => void) => Node;
}): Node {
  const { host, worktree, range } = props;
  const session = sessionOf(range);
  const sections = signal<readonly Section[] | undefined>(undefined);
  const failed = signal<string | undefined>(undefined);
  /** The file the keyboard is in, or was last. */
  const current = signal<Section | undefined>(undefined);
  /** The file gone to whose diff isn't made yet: it takes the keyboard once it is. */
  let awaited: Section | undefined;

  /** What makes each file's diff, by its element. */
  const made = new WeakMap<Element, () => void>();
  const near = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) made.get(target)?.();
      }
    },
    { rootMargin: NEAR },
  );

  const section = (change: Change): Section => {
    const { path } = change;
    const now = signal(change);
    /** The mark it can have: a session's file's, for its content as it is. */
    const mark = (): Reviewed | undefined =>
      session === undefined
        ? undefined
        : { session, path, content: (now.get() as SessionChange).content };
    const reviewed = () => {
      const file = mark();
      return file !== undefined && isReviewed(worktree, file);
    };
    // A deleted file's text is all of it: folded to start with, as one reviewed is.
    const folded = signal(change.status === 'deleted' || untracked(reviewed));
    const control = signal<DiffControl | undefined>(undefined);
    let diff: { dispose: () => void } | undefined;
    const body = document.createElement('div');
    // Some room until it's made: with none, every file would be near at once.
    body.className = 'playground-all-diffs__unmade';
    // At once, not in an effect: what's shown again may be given the keyboard next.
    const fold = (away: boolean) => {
      // Read to its middle: it's still at the top, folded, not some file further on.
      const top = (frame.parentElement as HTMLElement).getBoundingClientRect().top;
      const { top: from, bottom: to } = frame.getBoundingClientRect();
      folded.set(away);
      body.hidden = away;
      if (away && from < top && to > top) frame.scrollIntoView({ block: 'start' });
    };
    body.hidden = folded.peek();
    const frame = document.createElement('section');
    frame.className = 'playground-all-diffs__file';
    frame.dataset['path'] = path;
    const drawn = render(
      () => [
        <div class="playground-all-diffs__header">
          <button
            type="button"
            class="playground-all-diffs__name"
            aria-expanded={() => String(!folded.get())}
            on:click={() => {
              fold(!folded.peek());
            }}
          >
            <span
              class={() =>
                folded.get()
                  ? 'playground-all-diffs__fold playground-all-diffs__fold--closed'
                  : 'playground-all-diffs__fold'
              }
            >
              {icon('chevronDown')}
            </span>
            {() => changeContent(now.get(), true)}
          </button>
          {session === undefined ? null : (
            <label class="playground-all-diffs__reviewed">
              <input
                type="checkbox"
                checked={reviewed}
                on:change={() => {
                  flipReviewed(worktree, [mark() as Reviewed]);
                }}
              />
              Reviewed
            </label>
          )}
          {() =>
            now.get().status === 'deleted' ? null : (
              <button
                type="button"
                class="cerebro-toolbar-button"
                aria-label="Jump to Source"
                ref={tooltip({ text: () => 'Jump to Source', placement: 'below' })}
                on:click={() => {
                  props.open(path);
                }}
              >
                {icon('editSource')}
              </button>
            )
          }
        </div>,
        body,
      ],
      frame,
    );
    // Marked, here or in Agent Changes, it folds; changed again, or the mark taken off, it's to be read.
    let was = untracked(reviewed);
    const marking = effect(() => {
      const is = reviewed();
      if (is === was) return undefined;
      was = is;
      untracked(() => {
        fold(is);
      });
      return undefined;
    });
    const self: Section = {
      path,
      change: now,
      reviewed,
      element: frame,
      folded,
      fold,
      control,
      make: () => {
        if (diff) return;
        near.unobserve(frame);
        diff = render(
          () =>
            props.diff(path, (shown) => {
              control.set(shown);
              if (awaited !== self) return;
              awaited = undefined;
              shown.focus();
            }),
          body,
        );
        // Its room kept until its diff's in: with none between, what shows below it would move up.
        body.className = '';
      },
      dispose: () => {
        near.unobserve(frame);
        marking.dispose();
        diff?.dispose();
        drawn.dispose();
      },
    };
    frame.addEventListener('focusin', () => {
      current.set(self);
    });
    made.set(frame, self.make);
    near.observe(frame);
    return self;
  };

  let closed = false;
  const read = () => {
    readFiles(host, worktree, range)
      .then((changes) => {
        // Closed since.
        if (closed) return;
        failed.set(undefined);
        const before = sections.peek() ?? [];
        // A file's section stays as the list changes, its diff and the caret in it with it.
        const next = changes.map((change) => {
          const kept = before.find(({ path }) => path === change.path);
          kept?.change.set(change);
          return kept ?? section(change);
        });
        for (const gone of before.filter((one) => !next.includes(one))) {
          if (current.peek() === gone) current.set(undefined);
          gone.dispose();
        }
        sections.set(next);
      })
      .catch((error: unknown) => {
        failed.set((error as Error).message);
      });
  };
  read();
  // Two commits' never change; the files as they are, as the Commit window's list is read.
  if (range?.to === undefined) {
    const timer = setInterval(read, REFRESH_MS);
    window.addEventListener('focus', read);
    onCleanup(() => {
      clearInterval(timer);
      window.removeEventListener('focus', read);
    });
  }

  /** The next file after the current one, or before it, but those reviewed; the first, with none. */
  const beside = (by: 1 | -1): Section | undefined => {
    const all = sections.get() ?? [];
    const at = current.get();
    let i = (at ? all.indexOf(at) : -1) + by;
    while (all[i]?.reviewed()) i += by;
    return all[i];
  };
  /** The current file's diff, unless it's folded away. */
  const shown = () => {
    const at = current.get();
    return at?.folded.get() ? undefined : at?.control.get();
  };
  const goTo = (to: Section) => {
    to.fold(false);
    to.make();
    to.element.scrollIntoView({ block: 'start' });
    const diff = to.control.peek();
    awaited = diff ? undefined : to;
    // Its name has the keyboard until its diff shows; a binary file's keeps it.
    if (diff) diff.focus();
    else (to.element.querySelector('button') as HTMLElement).focus();
  };
  // Asked to go only where there's something to go to.
  const control: DiffMoves = {
    hasNext: () => shown()?.hasNext() === true || beside(1) !== undefined,
    hasPrevious: () => shown()?.hasPrevious() === true || beside(-1) !== undefined,
    next: () => {
      untracked(() => {
        const diff = shown();
        if (diff?.hasNext()) diff.next();
        else goTo(beside(1) as Section);
      });
    },
    previous: () => {
      untracked(() => {
        const diff = shown();
        if (diff?.hasPrevious()) diff.previous();
        else goTo(beside(-1) as Section);
      });
    },
  };

  const list = (<div class="playground-all-diffs__list" />) as HTMLElement;
  // Put in place one by one: a section moved in the page would lose the keyboard and its scroll.
  const placing = effect(() => {
    const elements = (sections.get() ?? []).map(({ element }) => element);
    for (const child of [...list.children]) {
      if (!elements.includes(child as HTMLElement)) child.remove();
    }
    elements.forEach((element, i) => {
      if (list.children[i] !== element) list.insertBefore(element, list.children[i] ?? null);
    });
    return undefined;
  });
  // The other viewer makes every diff again, and what was scrolled to would be elsewhere (measured:
  // three files on): the file at the top is put back there.
  let top: Element | undefined;
  list.addEventListener('scroll', () => {
    const from = list.getBoundingClientRect().top;
    top = [...list.children].find((file) => file.getBoundingClientRect().bottom > from);
  });
  const switching = effect(() => {
    diffViewer();
    const was = top;
    requestAnimationFrame(() => was?.scrollIntoView({ block: 'start' }));
    return undefined;
  });
  onCleanup(() => {
    closed = true;
    placing.dispose();
    switching.dispose();
    near.disconnect();
    for (const one of sections.peek() ?? []) one.dispose();
  });

  const element = (
    <div class="playground-diff playground-all-diffs">
      <DiffToolbar services={props.services} control={() => control} />
      {() => {
        const error = failed.get();
        const all = sections.get();
        if (error !== undefined) {
          return <p class="playground-code__note">Can’t read the changes: {error}</p>;
        }
        if (!all) return <p class="playground-code__note">Loading…</p>;
        return all.length === 0 ? <p class="playground-code__note">No changes</p> : null;
      }}
      {list}
    </div>
  ) as HTMLElement;
  diffIn(element, () => control);
  return element;
}
