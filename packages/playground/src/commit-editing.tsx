// The Log's commit editing, as IntelliJ's (`GitCommitEditingActionBase`, their words in
// `GitBundle`, read from its source), for a commit of the current branch: why it can't be done
// comes first, in an error dialog (`git.editCheck`); the first commit is asked about. Then Edit
// Commit Message… (`GitRewordAction`, `GitNewCommitMessageActionDialog`, `GitRewordService`): the
// dialog "Edit Commit Message", the commit's message to edit, OK off while it's blank;
// "Rewording…" on the status bar while the host makes the commits again (`git.reword`), "Commit
// message changed" after. Or Drop Commit (`GitDropLogAction`): asked first, unless told not to ask
// again; "Dropping commit…" while the host drops it (`git.drop`), "Dropped 1 commit" after.
// Either notification's Undo (`GitCommitEditingNotifications`) puts HEAD back (`git.undoEdit`)
// unless it has moved since, and the notification goes; HEAD's commit reworded, Edit again
// rewords HEAD's commit as it is then (`GitRewordService.launchRewordForHeads`).

import { signal } from '@cerebro-ide/reactive';
import type { Notification } from '@cerebro-ide/ui-notifications';
import { openDialog } from '@cerebro-ide/ui-dialog';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { commitWithMessage, nothingToCommit } from './changes.js';
import { saveBeforeGit } from './documents.js';
import { currentBranch } from './git-fields.js';
import { rebaseInteractively } from './interactive-rebase.js';
import { oneCommit, type LogCommit, type LogCommitContext } from './git-log.js';
import { shortenText } from './log-paths.js';
import { withTypos } from './message-typos.js';
import { notificationsOf } from './notifications.js';
import { PROTECTED } from './push.js';
import { resetting } from './reset.js';
import { refreshAll } from './shelf.js';

const notifications = notificationsOf('commits');

/** What's done: a commit edited, a fixup or squash commit made for it, or a rebase from it. */
type Editing = 'reword' | 'drop' | 'fixup' | 'squash' | 'squashCommits' | 'rebase';

/** IntelliJ's titles for why it can't be done. */
const FAILURE: Record<Editing, string> = {
  reword: 'Could not Edit Commit Message',
  drop: 'Could not Drop Commits',
  fixup: 'Cannot Create Fixup Commit',
  squash: 'Cannot Create Squash Commit',
  squashCommits: 'Could not Squash Commits',
  rebase: 'Cannot Start Rebase',
};

/** IntelliJ's words for an edit's Undo: while it's done, when it can't be, and when it fails. */
const UNDO: Record<
  'reword' | 'drop' | 'squashCommits',
  { progress: string; impossible: string; failed: string }
> = {
  reword: {
    progress: 'Undoing reword…',
    impossible: 'Cannot undo commit message edit',
    failed: 'Undo commit message edit failed',
  },
  drop: { progress: 'Undoing drop…', impossible: 'Cannot undo drop', failed: 'Undo drop failed' },
  squashCommits: {
    progress: 'Undoing squash…',
    impossible: 'Cannot Undo Squash',
    failed: 'Undo Squash Failed',
  },
};

/**
 * Says an edit was done, as IntelliJ's `notifySuccess`, with Undo: HEAD back from `after` to
 * `before`. Done, or found impossible, the notification goes; failed, it stays. With `again`, Edit
 * again, which the notification goes with.
 */
function notifyEdited(
  at: LogCommitContext,
  editing: keyof typeof UNDO,
  said: { title: string; content?: string },
  before: string,
  after: string,
  again?: () => void,
): void {
  const { host, worktree } = at;
  const words = UNDO[editing];
  const undo = async () => {
    resetting.set(words.progress);
    try {
      await saveBeforeGit();
      const result = (await host.request('git.undoEdit', {
        path: worktree,
        before,
        after,
        protected: PROTECTED,
      })) as { refused: string } | null;
      if (result !== null) {
        notifications.notify({
          title: words.impossible,
          content: result.refused,
          type: 'error',
          display: 'sticky',
        });
      }
      notifications.expire(notification);
    } catch (error) {
      notifications.notify({
        title: words.failed,
        content: (error as Error).message,
        type: 'error',
        display: 'sticky',
      });
    } finally {
      resetting.set(undefined);
    }
    await reread(at, words.progress);
  };
  const notification: Notification = notifications.notify({
    ...said,
    actions: [
      {
        label: 'Undo',
        run: () => {
          void undo();
        },
      },
      ...(again === undefined
        ? []
        : [
            {
              label: 'Edit again',
              run: () => {
                notifications.expire(notification);
                again();
              },
            },
          ]),
    ],
  });
}

/** IntelliJ's Edit again: HEAD's commit as it is now, reworded. */
async function editAgain(at: LogCommitContext): Promise<void> {
  try {
    const [commit] = (await at.host.request('git.log', {
      worktree: at.worktree,
      skip: 0,
      max: 1,
      branches: ['HEAD'],
    })) as LogCommit[];
    if (commit !== undefined) await rewordCommit({ ...at, commit, head: commit.hash });
  } catch (error) {
    console.error('Reading HEAD’s commit for Edit again', error);
  }
}

/** IntelliJ's warning before the first commit is edited; whether to go on. */
async function initialCommitAsked(): Promise<boolean> {
  const answer = await openDialog<true>({
    title: 'Editing Initial Commit',
    ok: { label: 'Continue', accept: () => true },
    content: () => <p>Are you sure you want to edit the initial commit?</p>,
  }).result;
  return answer === true;
}

/** A commit's whole message, its body's trailing line ends left out. */
function fullMessage(commit: LogCommit): string {
  const body = commit.body.trimEnd();
  return body === '' ? commit.subject : `${commit.subject}\n\n${body}`;
}

/**
 * IntelliJ's dialog for a new message (`GitNewCommitMessageActionDialog`), titled `title`, `label`
 * over the field: the message as edited, or undefined if cancelled.
 */
function messageDialog(title: string, label: string, first: string): Promise<string | undefined> {
  const message = signal(first);
  return openDialog<string>({
    title,
    width: 500,
    ok: { label: 'OK', enabled: () => message.get().trim() !== '', accept: () => message.peek() },
    content: () => (
      <label class="playground-git-command__message">
        {label}
        {withTypos(
          (
            <textarea
              class="cerebro-dialog-field__input playground-git-command__message-field"
              spellcheck={false}
              value={message.peek()}
              ref={(field) => {
                // As IntelliJ's, the caret at the start.
                field.setSelectionRange(0, 0);
              }}
              on:input={(event) => {
                message.set((event.currentTarget as HTMLTextAreaElement).value);
              }}
            />
          ) as HTMLTextAreaElement,
          () => message.get(),
        )}
      </label>
    ),
  }).result;
}

/**
 * The host's checks, then the first commit asked about: HEAD's commit to edit from, or undefined
 * when it can't be done (said why) or isn't to be.
 */
async function checked(
  at: LogCommitContext,
  editing: Editing,
  commit = at.commit,
): Promise<string | undefined> {
  const { host, worktree } = at;
  let check: { head: string } | { refused: string };
  try {
    check = (await host.request('git.editCheck', {
      path: worktree,
      hash: commit.hash,
      editing,
      protected: PROTECTED,
    })) as typeof check;
  } catch (error) {
    check = { refused: (error as Error).message };
  }
  if ('refused' in check) {
    const why = check.refused;
    await openDialog({ title: FAILURE[editing], cancelLabel: 'OK', content: () => <p>{why}</p> })
      .result;
    return undefined;
  }
  if (commit.parents.length === 0 && !(await initialCommitAsked())) return undefined;
  return check.head;
}

/** Reads the Log and the worktree again after an edit; the commit it made selected, if it made one. */
async function reread(at: LogCommitContext, what: string, made?: string): Promise<void> {
  try {
    await Promise.all([at.refresh(), refreshAll(at.worktree)]);
    // As IntelliJ focuses it.
    if (made !== undefined) await at.select(made);
  } catch (error) {
    console.error(`Reading again after ${what}`, error);
  }
}

/** Edit Commit Message…: the checks, the dialog, then the message given. */
async function rewordCommit(at: LogCommitContext): Promise<void> {
  const { host, worktree, commit } = at;
  const head = await checked(at, 'reword');
  if (head === undefined) return;
  const message = await messageDialog(
    'Edit Commit Message',
    `Edit message for commit ${commit.hash.slice(0, 8)} by ${commit.author}`,
    fullMessage(commit),
  );
  if (message === undefined) return;
  resetting.set('Rewording…');
  let reworded: string | undefined;
  try {
    const made = (await host.request('git.reword', {
      path: worktree,
      hash: commit.hash,
      message,
      head,
    })) as { commit: string; head: string };
    reworded = made.commit;
    // HEAD's commit: Edit again.
    const again =
      commit.hash === head
        ? () => {
            void editAgain(at);
          }
        : undefined;
    notifyEdited(at, 'reword', { title: 'Commit message changed' }, head, made.head, again);
  } catch (error) {
    // IntelliJ's in-memory reword's title, its words under it.
    notifications.notify({
      title: 'Failed to reword',
      content: (error as Error).message,
      type: 'error',
      display: 'sticky',
    });
  } finally {
    resetting.set(undefined);
  }
  await reread(at, 'Edit Commit Message', reworded);
}

/** Interactively Rebase from Here…: the checks, then the commits from it on in the dialog. */
async function rebaseFrom(at: LogCommitContext, autosquash: boolean): Promise<void> {
  if ((await checked(at, 'rebase')) === undefined) return;
  const { host, worktree, commit } = at;
  await rebaseInteractively({ host, worktree, from: { hash: commit.hash }, autosquash });
  await reread(at, 'Interactive Rebase');
}

/**
 * Fixup… and Squash Into…: the checks, then the Commit window with every change going in and the
 * message git's `rebase --autosquash` takes for the commit (IntelliJ's `GitAutoSquashCommitAction`);
 * its Commit and Rebase… then rebases from the commit, those so marked put in place.
 */
async function autoSquash(at: LogCommitContext, editing: 'fixup' | 'squash'): Promise<void> {
  if ((await checked(at, editing)) === undefined) return;
  await commitWithMessage(at.worktree, `${editing}! ${at.commit.subject}`, () =>
    rebaseFrom(at, true),
  );
}

/** Where "Don't ask again" before a drop is kept, as IntelliJ's `isShowDropCommitDialog`. */
const DROP_ASKS = 'cerebro.drop.ask';

/** "1 commit" or "2 commits", as IntelliJ's words count them. */
const counted = (count: number) => `${String(count)} ${count === 1 ? 'commit' : 'commits'}`;

/** IntelliJ's question before a drop, unless told not to ask again; whether to go on. */
async function dropAsked(worktree: string, count: number): Promise<boolean> {
  try {
    if (localStorage.getItem(DROP_ASKS) === 'false') return true;
  } catch {
    // Not read: asked.
  }
  const branch = currentBranch(worktree);
  const again = signal(false);
  const answer = await openDialog<true>({
    title: count === 1 ? 'Drop Commit' : 'Drop Commits',
    ok: { label: 'OK', accept: () => true },
    content: () => (
      <div class="playground-question">
        <p>
          {branch === undefined ? (
            `The repository is in the detached HEAD state. Do you want to drop ${counted(count)}?`
          ) : (
            <>
              Do you want to drop {counted(count)} from the <b>{branch}</b> branch?
            </>
          )}
        </p>
        <label class="playground-checkbox">
          <input
            type="checkbox"
            checked={() => again.get()}
            on:change={(event) => {
              again.set((event.currentTarget as HTMLInputElement).checked);
            }}
          />
          Don’t ask again
        </label>
      </div>
    ),
  }).result;
  // As IntelliJ's: kept whichever button was pressed.
  if (again.peek()) {
    try {
      localStorage.setItem(DROP_ASKS, 'false');
    } catch {
      // Not kept: asked next time.
    }
  }
  return answer === true;
}

/** At most this many dropped commits are named, as IntelliJ's `MAX_COMMITS_IN_NOTIFICATION`. */
const NAMED_DROPPED = 10;

/**
 * Drop Commit, or Drop Commits for several, as IntelliJ's `GitDropLogAction`: the checks for each,
 * the question, then the commits dropped.
 */
async function dropCommits(at: LogCommitContext): Promise<void> {
  const { host, worktree, commits } = at;
  let head: string | undefined;
  for (const commit of commits) {
    head = await checked(at, 'drop', commit);
    if (head === undefined) return;
  }
  if (!(await dropAsked(worktree, commits.length))) return;
  resetting.set(commits.length === 1 ? 'Dropping commit…' : 'Dropping commits…');
  try {
    await saveBeforeGit();
    const made = (await host.request('git.drop', {
      path: worktree,
      hashes: commits.map((commit) => commit.hash),
      head,
    })) as string;
    const named = commits
      .slice(0, NAMED_DROPPED)
      .map((commit) => `"${shortenText(commit.subject)}"`);
    if (commits.length > NAMED_DROPPED) named.push('...');
    const said = { title: `Dropped ${counted(commits.length)}`, content: named.join('\n') };
    notifyEdited(at, 'drop', said, head as string, made);
  } catch (error) {
    notifications.notify({
      title: FAILURE.drop,
      content: (error as Error).message,
      type: 'error',
      display: 'sticky',
    });
  } finally {
    resetting.set(undefined);
  }
  await reread(at, 'Drop Commit');
}

const AUTOSQUASH = /^(?:fixup|squash|amend)! (.+)/;

/**
 * Several commits' messages as one, as IntelliJ's `GitSquashedCommitsMessage.prettySquash`: each
 * once, two blank lines between; a fixup!, squash! or amend! one for a commit among them without
 * that subject line, and left out if that's all it had.
 */
export function prettySquash(messages: readonly string[]): string {
  const subjectOf = (message: string) => message.split('\n', 1)[0] as string;
  const targets = messages.map((message) => AUTOSQUASH.exec(subjectOf(message))?.[1]);
  const subjects = new Set(
    messages.filter((_, index) => targets[index] === undefined).map(subjectOf),
  );
  const kept = new Set<string>();
  for (const [index, message] of messages.entries()) {
    const target = targets[index];
    if (target === undefined || !subjects.has(target)) kept.add(message);
    else {
      const rest = message.includes('\n') ? message.slice(message.indexOf('\n') + 1).trim() : '';
      if (rest !== '') kept.add(rest);
    }
  }
  return [...kept].join('\n\n\n');
}

/**
 * Squash Commits, as IntelliJ's `GitSquashLogAction`: the checks for each, the messages put
 * together to edit, then the commits made one.
 */
async function squashCommits(at: LogCommitContext): Promise<void> {
  const { host, worktree, commits } = at;
  let head: string | undefined;
  for (const commit of commits) {
    head = await checked(at, 'squashCommits', commit);
    if (head === undefined) return;
  }
  const message = await messageDialog(
    'Squashed Commit Message',
    'Edit message for squashed commit',
    prettySquash(commits.map(fullMessage)),
  );
  if (message === undefined) return;
  resetting.set('Squashing…');
  try {
    await saveBeforeGit();
    const made = (await host.request('git.squash', {
      path: worktree,
      hashes: commits.map((commit) => commit.hash),
      message,
      head,
    })) as string;
    notifyEdited(at, 'squashCommits', { title: 'Commits Squashed' }, head as string, made);
  } catch (error) {
    notifications.notify({
      title: FAILURE.squashCommits,
      content: (error as Error).message,
      type: 'error',
      display: 'sticky',
    });
  } finally {
    resetting.set(undefined);
  }
  await reread(at, 'Squash Commits');
}

export function setupCommitEditing(services: MenuServices): void {
  const { commands, menus } = services;
  // After Undo Commit, as IntelliJ's; a merge only at HEAD (its `checkNotMergeCommit`, overridden).
  commands.register<LogCommitContext>({
    id: 'log.reword',
    label: 'Edit Commit Message',
    dialog: true,
    enabled: (at?: LogCommitContext) =>
      oneCommit(at) &&
      resetting.get() === undefined &&
      (at.commit.parents.length <= 1 || at.head === at.commit.hash),
    run: rewordCommit,
  });
  menus.contribute({ menu: 'log/commit', item: { command: 'log.reword' }, group: 'g', order: 3 });
  // After it, IntelliJ's Fixup… and Squash Into…: not for a merge (`checkNotMergeCommit`), nor
  // where there's nothing to commit (`GitAutoSquashCommitAction.update`).
  for (const [id, label, editing, order] of [
    ['log.fixup', 'Fixup', 'fixup', 4],
    ['log.squashInto', 'Squash Into', 'squash', 5],
  ] as const) {
    commands.register<LogCommitContext>({
      id,
      label,
      dialog: true,
      enabled: (at?: LogCommitContext) =>
        oneCommit(at) && at.commit.parents.length <= 1 && !nothingToCommit(at.worktree),
      run: (at: LogCommitContext) => autoSquash(at, editing),
    });
    menus.contribute({ menu: 'log/commit', item: { command: id }, group: 'g', order });
  }
  // Then Drop Commit; not for a merge.
  commands.register<LogCommitContext>({
    id: 'log.drop',
    label: 'Drop Commit',
    // "Drop Commits" for several, as IntelliJ's (`rebase.log.drop.action.custom.text`).
    text: (at) => (at.commits.length > 1 ? 'Drop Commits' : 'Drop Commit'),
    enabled: (at?: LogCommitContext) =>
      at !== undefined &&
      resetting.get() === undefined &&
      at.commits.every((commit) => commit.parents.length <= 1),
    run: dropCommits,
  });
  menus.contribute({ menu: 'log/commit', item: { command: 'log.drop' }, group: 'g', order: 6 });
  // Then Squash Commits: only for several, and not with a merge among them.
  const several = (at?: LogCommitContext): at is LogCommitContext =>
    at !== undefined && at.commits.length > 1;
  commands.register<LogCommitContext>({
    id: 'log.squashCommits',
    label: 'Squash Commits',
    dialog: true,
    visible: several,
    enabled: (at?: LogCommitContext) =>
      several(at) &&
      resetting.get() === undefined &&
      at.commits.every((commit) => commit.parents.length <= 1),
    run: squashCommits,
  });
  menus.contribute({
    menu: 'log/commit',
    item: { command: 'log.squashCommits' },
    group: 'g',
    order: 7,
  });
  // Then IntelliJ's Interactively Rebase from Here…; a merge too (it doesn't check for one).
  commands.register<LogCommitContext>({
    id: 'log.interactiveRebase',
    label: 'Interactively Rebase from Here',
    dialog: true,
    enabled: (at?: LogCommitContext) => oneCommit(at) && resetting.get() === undefined,
    run: (at: LogCommitContext) => rebaseFrom(at, false),
  });
  menus.contribute({
    menu: 'log/commit',
    item: { command: 'log.interactiveRebase' },
    group: 'g',
    order: 8,
  });
}
