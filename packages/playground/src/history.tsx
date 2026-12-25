// Local History, as IntelliJ's: File → Local History, and the editor's and its tabs' menus, have
// Show History, for the file's versions as the host recorded them (when, and what changed it),
// each compared with the file as it is, a search for those with a text, and Revert; and Put Label…, which records the files with a
// name to find them by. Show History for Selection has the selected lines' versions, followed back
// through the file's, and puts back those lines alone. The Project view's has it for a folder too: its versions, and under each
// the folder's files changed since. View → Recent Changes has the last changes of the whole worktree,
// each with its files, as they were before it and after (WebStorm's is a tab of a tool window). The host records what Cerebro changes; changes made outside it (an agent,
// git in a terminal) are recorded when the window gets the focus, and every half minute while it
// has it.

import type { Environment } from '@cerebro-ide/layout';
import { openContextMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { signal } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { selectedLines, type EditorDocument } from '@cerebro-ide/ui-editor';
import { inChosen } from './chosen-encodings.js';
import { diffPath } from './tab-ids.js';
import { DiffViewer } from './diff-viewer.js';
import type { TabContext } from './commands.js';
import { applyFiles } from './apply-files.js';
import { documentFor, editFiles, reloadAll, saveBeforeGit } from './documents.js';
import { target as focused } from './edit.js';
import { askedTabSize } from './editor-config.js';
import { active, currentHost, gitRepository, hostFor, type Host } from './environments.js';
import { projectTarget } from './project.js';
import { blockBefore, changedRevisions, linesIn, type Lines } from './selection-history.js';
import { settingsFor } from './settings.js';
import { editorFontSize } from './viewing.js';

/** A file's or a folder's version, as the host gives it. */
interface Revision {
  commit: string;
  time: number;
  label: string;
  put: boolean;
  /** The file's name then, where it's been renamed since. */
  name?: string;
}

/** A record and the files changed in it, since the one before it, as the host gives it. */
interface RecentChange extends Pick<Revision, 'commit' | 'time' | 'label'> {
  before: string;
  changes: Change[];
}

/** The menu on a file changed since a folder's version, and on a recent change and its files. */
const CHANGE_MENU = 'localHistory/change';

/** What's done from it, where it can be. */
interface ChangeMenu {
  revert?: () => void;
  undo?: () => void;
}

/** How often changes made outside Cerebro are recorded, while the window has the focus. */
const RECORD_EVERY = 30_000;

/** How long typing in the search field pauses before it's searched for. */
const SEARCH_DELAY = 200;

/** A file or a folder in a worktree, and the host it's on. */
interface HistoryFile {
  host: Host;
  worktree: string;
  /** From the worktree's top, which is "" (a folder). */
  path: string;
  folder?: true;
}

/** A file's lines, from 0, `last` included, as its editor has them. */
interface Selection extends HistoryFile {
  first: number;
  last: number;
}

/** A file changed since a version, as the host lists a folder's. */
interface Change {
  path: string;
  status: 'modified' | 'added' | 'deleted' | 'renamed';
  from?: string;
}

/**
 * The file or folder at `path` (a tab's, or the Project view's), or a diff tab's file; in the
 * active worktree, where its top is "".
 */
function historyOf(path: string | undefined, folder = false): HistoryFile | undefined {
  const env = active();
  const host = env && hostFor(env.id);
  if (!env || !host || path === undefined || !gitRepository.get()) return undefined;
  const at = (inside: string): HistoryFile =>
    folder
      ? { host, worktree: env.id, path: inside, folder: true }
      : { host, worktree: env.id, path: inside };
  const diff = diffPath(path);
  if (diff !== undefined) return at(diff);
  if (folder && path === env.id) return at('');
  const prefix = `${env.id}/`;
  return path.startsWith(prefix) ? at(path.slice(prefix.length)) : undefined;
}

/** When a version was recorded, as IntelliJ lists it: the date and time. */
const when = (time: number) =>
  new Date(time).toLocaleString([], { dateStyle: 'short', timeStyle: 'medium' });

const fail = (title: string) => (error: unknown) => {
  openDialog({
    title,
    content: () => <p class="cerebro-selectable">{(error as Error).message}</p>,
  });
};

export interface HistorySetup {
  /** The active editor tab's id. */
  activeTab: () => string | undefined;
}

/** Local History's commands and menus, and recording changes made outside Cerebro. */
export function setupHistory(services: MenuServices, setup: HistorySetup): void {
  const { commands, menus } = services;
  // The Project view's file or folder while it has the focus; else the tab's.
  const target = (c: unknown) => {
    const tab = c as TabContext | undefined;
    const node = projectTarget(tab);
    if (node === null || node?.kind === 'group') return undefined;
    if (node) return historyOf(node.path, node.kind === 'directory');
    return historyOf(tab?.tab ?? setup.activeTab());
  };

  commands.register({
    id: 'history.show',
    label: 'Show &History',
    enabled: (c) => target(c) !== undefined,
    // Enabled only with a file to show.
    run: (c) => {
      showHistory(services, target(c) as HistoryFile).catch(fail('Couldn’t Read the History'));
    },
  });
  /** The selected lines of the file's editor, while it has the keyboard; not from a tab's menu. */
  const selection = (c: unknown) => {
    const file = (c as TabContext | undefined)?.tabMenu ? undefined : target(c);
    const editor = focused();
    // The last line too where the selection ends at its start, as git's.
    const lines = file && editor && selectedLines(editor, `${file.worktree}/${file.path}`, true);
    return lines && { ...file, ...lines };
  };
  commands.register({
    id: 'history.showForSelection',
    label: 'Show History for Selection',
    dialog: true,
    visible: (c) => selection(c) !== undefined,
    run: (c) => {
      showSelection(services, selection(c) as Selection).catch(fail('Couldn’t Read the History'));
    },
  });
  commands.register({
    id: 'history.putLabel',
    label: 'Put &Label',
    dialog: true,
    enabled: () => active() !== undefined && currentHost() !== undefined && gitRepository.get(),
    run: () => putLabel(active() as Environment),
  });

  commands.register({
    id: 'history.recentChanges',
    label: 'Recent C&hanges',
    dialog: true,
    enabled: () => historyOf(active()?.id, true) !== undefined,
    run: () => {
      const project = historyOf(active()?.id, true) as HistoryFile;
      showRecent(services, project).catch(fail('Couldn’t Read the History'));
    },
  });
  services.keymap?.bindDefault('Alt+Shift+C', 'history.recentChanges');
  // After Recent Files and Recent Locations.
  menus.contribute({
    menu: 'main/view',
    item: { command: 'history.recentChanges' },
    group: 'c',
  });

  // On a file under a folder's version, or a recent change's: what puts it back alone. On a recent
  // change too: what undoes it, those after it kept.
  commands.register<ChangeMenu | undefined>({
    id: 'history.revertSelection',
    label: 'Revert Selection',
    visible: (c) => c?.revert !== undefined,
    // Nor listed in Find Action.
    enabled: (c) => c?.revert !== undefined,
    run: (c) => {
      c?.revert?.();
    },
  });
  commands.register<ChangeMenu | undefined>({
    id: 'history.undoChange',
    label: 'Undo This Change Only',
    visible: (c) => c?.undo !== undefined,
    enabled: (c) => c?.undo !== undefined,
    run: (c) => {
      c?.undo?.();
    },
  });
  for (const command of ['history.revertSelection', 'history.undoChange']) {
    menus.contribute({ menu: CHANGE_MENU, item: { command }, group: 'a' });
  }

  // In the File menu before Settings and Exit, as IntelliJ's; last in the editor's menus.
  for (const [menu, group] of [
    ['main/file', 'b'],
    ['editor/content', 'h-history'],
    ['editor/tab', 'h-history'],
    // The Project view's, first of its version control's (IntelliJ's `VersionControlsGroup`).
    ['project/node', 'f-vcs'],
  ] as const) {
    menus.contribute({ menu, item: { submenu: 'localHistory', label: 'Local &History' }, group });
  }
  menus.contribute({ menu: 'localHistory', item: { command: 'history.show' }, group: 'a' });
  menus.contribute({
    menu: 'localHistory',
    item: { command: 'history.showForSelection' },
    group: 'a',
  });
  menus.contribute({ menu: 'localHistory', item: { command: 'history.putLabel' }, group: 'a' });

  // Changes made outside Cerebro: recorded when the window gets the focus, and now and then; not
  // again while a worktree's record is under way.
  const recording = new Set<string>();
  const record = () => {
    const env = active();
    if (!env || !currentHost() || !gitRepository.get() || recording.has(env.id)) return;
    recording.add(env.id);
    hostFor(env.id)
      ?.request('history.record', { path: env.id })
      .catch((error: unknown) => {
        console.error('Recording the Local History failed', error);
      })
      .finally(() => recording.delete(env.id));
  };
  window.addEventListener('focus', record);
  setInterval(() => {
    if (document.hasFocus()) record();
  }, RECORD_EVERY);
}

/** The versions listed, the latest first; the selected one's shown beside. */
function Versions(props: {
  revisions: () => readonly Revision[];
  selected: ReturnType<typeof signal<Revision | undefined>>;
  /** Said at the end of the list: what's still read, or that there's none. */
  note: () => string | undefined;
  /** Opens a version's menu, the version selected; none without it. */
  onMenu?: (event: MouseEvent, revision: Revision) => void;
}) {
  const { revisions, selected, note } = props;
  return (
    <ul class="playground-history__revisions" role="listbox" aria-label="Versions">
      {() =>
        revisions().map((revision) => (
          <li
            role="option"
            class={() =>
              selected.get() === revision
                ? 'playground-history__revision playground-history__revision--selected'
                : 'playground-history__revision'
            }
            aria-selected={() => String(selected.get() === revision)}
            data-commit={revision.commit}
            on:click={() => {
              selected.set(revision);
            }}
            on:contextmenu={(event: MouseEvent) => {
              if (!props.onMenu) return;
              selected.set(revision);
              props.onMenu(event, revision);
            }}
          >
            <span class="playground-history__time">{when(revision.time)}</span>
            <span
              class={
                revision.put
                  ? 'playground-history__label playground-history__label--put'
                  : 'playground-history__label'
              }
            >
              {revision.label}
            </span>
          </li>
        ))
      }
      {() => {
        const text = note();
        return text === undefined ? null : <li class="playground-history__none">{text}</li>;
      }}
    </ul>
  );
}

/** A version's text, as `read` gives it, shown against the file as it is once it's read. */
function Compared(props: {
  services: MenuServices;
  worktree: string;
  path: string;
  read: () => Promise<string | null>;
  now: () => Promise<string>;
  /** Where the texts start in the file, when they're some of its lines. */
  firstLines?: [number, number];
}) {
  const shown = signal<{ original: string; text: string } | undefined>(undefined);
  void Promise.all([props.read().catch(() => null), props.now()]).then(([original, text]) => {
    shown.set({ original: original ?? '', text });
  });
  const settings = settingsFor(props.worktree);
  return () => {
    const texts = shown.get();
    if (!texts) return <p class="playground-code__note">Loading…</p>;
    return (
      <DiffViewer
        services={props.services}
        worktree={props.worktree}
        path={props.path}
        original={texts.original}
        text={texts.text}
        {...(props.firstLines ? { firstLines: props.firstLines } : {})}
        fontSize={() => editorFontSize(settings)}
        tabSize={askedTabSize(`${props.worktree}/${props.path}`, settings)}
      />
    );
  };
}

/** What there's none of. */
const NONE = 'No local history yet';

/** A file's or a folder's versions, the latest first, and a file's text in one. */
async function versionsOf(target: HistoryFile) {
  const { host, worktree, path } = target;
  // What's changed outside Cerebro since: recorded first, so it's listed.
  await host.request('history.record', { path: worktree });
  const revisions = (await host.request('history.file', {
    path: worktree,
    // The worktree's top, as git names it.
    file: path === '' ? '.' : path,
  })) as Revision[];
  return { revisions, textOf: textsOf(target) };
}

/** Files' texts in records, each read once: null where the file wasn't. */
function textsOf({ host, worktree }: HistoryFile) {
  const texts = new Map<string, Promise<string | null>>();
  return (file: string, { commit }: { commit: string }) => {
    const key = `${commit}:${file}`;
    let text = texts.get(key);
    if (!text) {
      text = host
        .request('history.text', {
          path: worktree,
          file,
          commit,
          ...inChosen(`${worktree}/${file}`),
        })
        .then((result) => (result as { text: string | null }).text);
      texts.set(key, text);
    }
    return text;
  };
}

/** A record's files' names, the first few, and what made it. */
function described({ changes, label }: RecentChange): string {
  const names = changes.slice(0, 2).map(({ path }) => path.slice(path.lastIndexOf('/') + 1));
  const more = changes.length - names.length;
  const files = `${names.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`;
  return label === '' ? files : `${files} · ${label}`;
}

/**
 * Recent Changes: the last records of the whole worktree, whoever made them, each with the files
 * changed in it, compared with what they were before it. One, or a file's part of it, can be undone
 * with the changes after it kept.
 */
async function showRecent(services: MenuServices, project: HistoryFile): Promise<void> {
  const { host, worktree } = project;
  const revisions = signal<readonly (Revision & { change: RecentChange })[]>([]);
  const selected = signal<Revision | undefined>(undefined);
  /** Reads them, the one selected kept. */
  const read = async () => {
    await host.request('history.record', { path: worktree });
    const recent = (await host.request('history.recent', { path: worktree })) as RecentChange[];
    const listed = recent.map((change) => ({
      commit: change.commit,
      time: change.time,
      label: described(change),
      put: false,
      change,
    }));
    const commit = selected.peek()?.commit;
    revisions.set(listed);
    selected.set(listed.find((revision) => revision.commit === commit) ?? listed[0]);
  };
  await read();
  /** Undoes what a change did in some of its files, as the files are now. */
  const undo = async ({ before, commit }: RecentChange, changes: readonly Change[]) => {
    await saveBeforeGit();
    try {
      await applyFiles(host, worktree, {
        from: before,
        to: commit,
        // A rename's both, undone as one.
        files: changes.flatMap(({ path, from }) => (from === undefined ? [path] : [from, path])),
        reverse: true,
      });
      await reloadAll();
      await read();
    } catch (error) {
      fail('Couldn’t Undo the Change')(error);
    }
  };
  const textOf = textsOf(project);
  openDialog({
    title: 'Recent Changes',
    width: 1100,
    content: () => (
      <div class="playground-history">
        <Versions
          revisions={() => revisions.get()}
          selected={selected}
          note={() => (revisions.get().length === 0 ? NONE : undefined)}
          onMenu={(event, revision) => {
            const { change } = revision as Revision & { change: RecentChange };
            openContextMenu(services, CHANGE_MENU, event, {
              undo: () => void undo(change, change.changes),
            });
          }}
        />
        <div class="playground-history__diff">
          {() => {
            const change = revisions.get().find((one) => one === selected.get())?.change;
            if (!change) return null;
            const before = { commit: change.before };
            return (
              <ChangedFiles
                services={services}
                host={host}
                worktree={worktree}
                files={() => Promise.resolve(change.changes)}
                commit={change.before}
                before={(file) => textOf(file, before)}
                after={(file) => textOf(file, change).then((text) => text ?? '')}
                undo={(file) => void undo(change, [file])}
                onReverted={() => void read()}
              />
            );
          }}
        </div>
      </div>
    ),
  });
}

/**
 * The versions in which the selected lines changed, each followed back from the one after it as
 * git's Show History for Selection follows them, and compared with the lines as they are. Revert
 * puts back those lines alone, in the file's document, as IntelliJ's.
 */
async function showSelection(services: MenuServices, target: Selection): Promise<void> {
  const { worktree, path, first, last } = target;
  const file = `${worktree}/${path}`;
  // Its editor shows it: it was read.
  const doc = (await documentFor(file)) as EditorDocument;
  const opened = doc.text.peek();
  const { revisions, textOf } = await versionsOf(target);
  const now = linesIn(opened.toString(), { start: first, end: last + 1 }) as NonNullable<Lines>;
  const blocks = signal<readonly Lines[]>([now]);
  const reading = signal(true);
  const failed = signal<string | undefined>(undefined);
  const changed = () =>
    changedRevisions([undefined, ...revisions], blocks.get()).filter((r) => r !== undefined);
  const selected = signal<Revision | undefined>(undefined);
  const read = async () => {
    let after = opened.toString();
    let block = { start: first, end: last + 1 };
    for (const revision of revisions) {
      const before = await textOf(revision.name ?? path, revision);
      block = blockBefore(after, before, block);
      after = before ?? '';
      blocks.set([...blocks.peek(), linesIn(after, block)]);
      selected.set(selected.peek() ?? changed()[0]);
      // Not there: nor in the versions before.
      if (block.start === block.end) return;
    }
  };
  void read()
    .catch((error: unknown) => {
      failed.set(`Couldn’t read a version: ${(error as Error).message}`);
    })
    .finally(() => {
      reading.set(false);
    });
  const text = now.lines.join('\n');
  /** A version listed, its lines there. */
  const linesAt = (revision: Revision) => {
    const { lines, start } = blocks.peek()[revisions.indexOf(revision) + 1] as NonNullable<Lines>;
    return { text: lines.join('\n'), start };
  };
  const revert = await openDialog<Revision>({
    title: `Local History for Selection: ${path.slice(path.lastIndexOf('/') + 1)}`,
    width: 1100,
    ok: {
      label: 'Revert',
      // With something to put back.
      enabled: () => {
        const revision = selected.get();
        return revision !== undefined && linesAt(revision).text !== text;
      },
      accept: () => selected.peek() as Revision,
    },
    cancelLabel: '&Close',
    content: () => (
      <div class="playground-history">
        <Versions
          revisions={changed}
          selected={selected}
          note={() =>
            reading.get()
              ? 'Loading…'
              : (failed.get() ?? (changed().length === 0 ? NONE : undefined))
          }
        />
        <div class="playground-history__diff">
          {() => {
            const revision = selected.get();
            if (!revision) return null;
            const then = linesAt(revision);
            // IntelliJ's words, as the file history's.
            if (then.text === text)
              return <p class="playground-code__note">Contents are identical</p>;
            return (
              <Compared
                services={services}
                worktree={worktree}
                path={path}
                read={() => Promise.resolve(then.text)}
                now={() => Promise.resolve(text)}
                firstLines={[then.start, now.start]}
              />
            );
          }}
        </div>
      </div>
    ),
  }).result;
  if (!revert) return;
  try {
    // By an agent, say: the lines may be elsewhere now.
    if (!doc.text.peek().eq(opened)) {
      throw new Error('The file has changed since its history was opened.');
    }
    await editFiles(
      [
        {
          path: file,
          edits: [
            {
              from: { line: first, column: 0 },
              to: { line: last, column: opened.line(last + 1).length },
              text: linesAt(revert).text,
            },
          ],
        },
      ],
      'Revert',
    );
  } catch (error) {
    fail('Couldn’t Revert')(error);
  }
}

/**
 * IntelliJ's Local History window for a file, as a dialog: its versions, the latest first, and the
 * selected one compared with the file as it is. Revert puts the file back as it was then.
 */
async function showHistory(services: MenuServices, target: HistoryFile): Promise<void> {
  const { host, worktree, path } = target;
  const { revisions, textOf } = await versionsOf(target);
  const selected = signal<Revision | undefined>(revisions[0]);
  /** The versions listed: those with the text searched for, if any is. */
  const listed = signal<readonly Revision[]>(revisions);
  const failed = signal<string | undefined>(undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = '';
  const search = async (query: string) => {
    let found: readonly Revision[] = revisions;
    let error: string | undefined;
    if (query !== '') {
      try {
        const commits = (await host.request('history.search', {
          path: worktree,
          file: path === '' ? '.' : path,
          query,
        })) as string[];
        found = revisions.filter((revision) => commits.includes(revision.commit));
      } catch (reason) {
        found = [];
        error = `Couldn’t search: ${(reason as Error).message}`;
      }
      // Typed on since.
      if (asked !== query) return;
    }
    failed.set(error);
    listed.set(found);
    const shown = selected.peek();
    if (shown === undefined || !found.includes(shown)) selected.set(found[0]);
  };
  const onSearch = (event: Event) => {
    asked = (event.currentTarget as HTMLInputElement).value;
    clearTimeout(timer);
    timer = setTimeout(() => void search(asked), SEARCH_DELAY);
  };
  /** A file's text as it is: empty where it isn't. */
  const now = (file: string) =>
    host.request('fs.read', { path: `${worktree}/${file}` }).then(
      (result) => (result as { text: string }).text,
      () => '',
    );
  const current = target.folder ? undefined : now(path);
  const name =
    path === ''
      ? worktree.slice(worktree.lastIndexOf('/') + 1)
      : path.slice(path.lastIndexOf('/') + 1);
  const revert = await openDialog<Revision>({
    title: `Local History: ${name}`,
    width: 1100,
    ok: {
      label: 'Revert',
      enabled: () => selected.get() !== undefined,
      accept: () => selected.peek() as Revision,
    },
    cancelLabel: '&Close',
    content: () => (
      <div class="playground-history">
        <div class="playground-history__found">
          <input
            type="search"
            class="playground-history__search"
            placeholder="Search in versions"
            aria-label="Search in versions"
            on:input={onSearch}
          />
          <Versions
            revisions={() => listed.get()}
            selected={selected}
            note={() => {
              if (revisions.length === 0) return NONE;
              return (
                failed.get() ?? (listed.get().length === 0 ? 'No versions with it' : undefined)
              );
            }}
          />
        </div>
        <div class="playground-history__diff">
          {() => {
            const revision = selected.get();
            if (!revision) return null;
            if (target.folder) {
              return (
                <ChangedFiles
                  {...{ services, host, worktree }}
                  files={async () =>
                    (await host.request('history.folderChanges', {
                      path: worktree,
                      folder: path,
                      commit: revision.commit,
                    })) as Change[]
                  }
                  commit={revision.commit}
                  before={(file) => textOf(file, revision)}
                  after={now}
                />
              );
            }
            return (
              <Compared
                services={services}
                worktree={worktree}
                path={path}
                read={() => textOf(revision.name ?? path, revision)}
                now={() => current as Promise<string>}
              />
            );
          }}
        </div>
      </div>
    ),
  }).result;
  if (!revert) return;
  try {
    await (target.folder
      ? host.request('history.revertFolder', {
          path: worktree,
          folder: path,
          commit: revert.commit,
        })
      : host.request('history.revert', { path: worktree, file: path, commit: revert.commit }));
    await reloadAll();
  } catch (error) {
    fail('Couldn’t Revert')(error);
  }
}

/**
 * Files changed, as IntelliJ's directory history lists them under a version: a folder's since it, or
 * those of a recent change. The one selected is compared as it was and as it became.
 */
function ChangedFiles(props: {
  services: MenuServices;
  host: Host;
  worktree: string;
  files: () => Promise<Change[]>;
  /** The record they changed after, which Revert Selection puts one back to. */
  commit: string;
  before: (file: string) => Promise<string | null>;
  after: (file: string) => Promise<string>;
  /** Undoes the change to one alone, where that can be. */
  undo?: (change: Change) => void;
  /** Told once one's been put back. */
  onReverted?: () => void;
}) {
  const { host, worktree, commit } = props;
  /** The files, and the one chosen among them: the first to start with. */
  const changes = signal<
    { listed: Change[]; chosen: ReturnType<typeof signal<Change | undefined>> } | undefined
  >(undefined);
  const read = async () => {
    const listed = await props.files();
    changes.set({ listed, chosen: signal(listed[0]) });
  };
  void read();
  /** Puts one of them back as it was then, the others as they are: it's no longer listed. */
  const revert = async (change: Change) => {
    try {
      // A file as a folder of itself, which takes in the name it had.
      await host.request('history.revertFolder', {
        path: worktree,
        folder: change.path,
        commit,
      });
      await reloadAll();
      await read();
      props.onReverted?.();
    } catch (error) {
      fail('Couldn’t Revert')(error);
    }
  };
  return () => {
    const read = changes.get();
    if (!read) return <p class="playground-code__note">Loading…</p>;
    const { listed, chosen } = read;
    if (listed.length === 0) return <p class="playground-code__note">No changes since</p>;
    return (
      <div class="playground-history__folder">
        <ul class="playground-history__changes" role="listbox" aria-label="Changed Files">
          {listed.map((change) => (
            <li
              role="option"
              class={() =>
                chosen.get() === change
                  ? `playground-history__change playground-change--${change.status} playground-history__revision--selected`
                  : `playground-history__change playground-change--${change.status}`
              }
              aria-selected={() => String(chosen.get() === change)}
              data-path={change.path}
              on:click={() => {
                chosen.set(change);
              }}
              on:contextmenu={(event: MouseEvent) => {
                event.preventDefault();
                chosen.set(change);
                const { undo } = props;
                openContextMenu(props.services, CHANGE_MENU, event, {
                  revert: () => void revert(change),
                  ...(undo && {
                    undo: () => {
                      undo(change);
                    },
                  }),
                });
              }}
            >
              {change.from === undefined ? change.path : `${change.from} → ${change.path}`}
            </li>
          ))}
        </ul>
        <div class="playground-history__diff">
          {() => {
            const change = chosen.get() as Change;
            return (
              <Compared
                services={props.services}
                worktree={worktree}
                path={change.path}
                read={() => props.before(change.from ?? change.path)}
                now={() => props.after(change.path)}
              />
            );
          }}
        </div>
      </div>
    );
  };
}

/** IntelliJ's Put Label dialog: the files recorded as they are, under a name. */
async function putLabel(env: Environment): Promise<void> {
  const label = signal('');
  const name = await openDialog<string>({
    title: 'Put Label',
    width: 400,
    ok: { enabled: () => label.get().trim() !== '', accept: () => label.peek().trim() },
    content: () => (
      <label class="playground-shelf__field">
        Label name:
        <input
          type="text"
          class="playground-shelf__message-field"
          autofocus
          on:input={(event) => {
            label.set((event.currentTarget as HTMLInputElement).value);
          }}
        />
      </label>
    ),
  }).result;
  if (name === undefined) return;
  await hostFor(env.id)
    ?.request('history.label', { path: env.id, label: name })
    .catch(fail('Couldn’t Put the Label'));
}
