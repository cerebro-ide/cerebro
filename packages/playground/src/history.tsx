// Local History, as IntelliJ's: File → Local History, and the editor's and its tabs' menus, have
// Show History, for the file's versions as the host recorded them (when, and what changed it),
// each compared with the file as it is, and Revert; and Put Label…, which records the files with a
// name to find them by. The Project view's has it for a folder too: its versions, and under each
// the folder's files changed since. The host records what Cerebro changes; changes made outside it (an agent,
// git in a terminal) are recorded when the window gets the focus, and every half minute while it
// has it.

import type { Environment } from '@cerebro-ide/layout';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { signal } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { diffPath } from './changes.js';
import { DiffViewer } from './diff-viewer.js';
import type { TabContext } from './commands.js';
import { reloadAll } from './documents.js';
import { askedTabSize } from './editor-config.js';
import { active, currentHost, gitRepository, hostFor, type Host } from './environments.js';
import { projectTarget } from './project.js';
import { settingsFor } from './settings.js';

/** A file's or a folder's version, as the host gives it. */
interface Revision {
  commit: string;
  time: number;
  label: string;
  put: boolean;
  /** The file's name then, where it's been renamed since. */
  name?: string;
}

/** How often changes made outside Cerebro are recorded, while the window has the focus. */
const RECORD_EVERY = 30_000;

/** A file or a folder in a worktree, and the host it's on. */
interface HistoryFile {
  host: Host;
  worktree: string;
  /** From the worktree's top, which is "" (a folder). */
  path: string;
  folder?: true;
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
  commands.register({
    id: 'history.putLabel',
    label: 'Put &Label',
    dialog: true,
    enabled: () => active() !== undefined && currentHost() !== undefined && gitRepository.get(),
    run: () => putLabel(active() as Environment),
  });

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
  revisions: Revision[];
  selected: ReturnType<typeof signal<Revision | undefined>>;
}) {
  const { revisions, selected } = props;
  return (
    <ul class="playground-history__revisions" role="listbox" aria-label="Versions">
      {revisions.length === 0 ? (
        <li class="playground-history__none">No local history yet</li>
      ) : null}
      {revisions.map((revision) => (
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
      ))}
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
        path={props.path}
        original={texts.original}
        text={texts.text}
        fontSize={() => settings.get('editor.fontSize') as number}
        tabSize={askedTabSize(`${props.worktree}/${props.path}`, settings)}
      />
    );
  };
}

/**
 * IntelliJ's Local History window for a file, as a dialog: its versions, the latest first, and the
 * selected one compared with the file as it is. Revert puts the file back as it was then.
 */
async function showHistory(services: MenuServices, target: HistoryFile): Promise<void> {
  const { host, worktree, path } = target;
  // What's changed outside Cerebro since: recorded first, so it's listed.
  await host.request('history.record', { path: worktree });
  const revisions = (await host.request('history.file', {
    path: worktree,
    // The worktree's top, as git names it.
    file: path === '' ? '.' : path,
  })) as Revision[];
  const selected = signal<Revision | undefined>(revisions[0]);
  /** A file's text as it is: empty where it isn't. */
  const now = (file: string) =>
    host.request('fs.read', { path: `${worktree}/${file}` }).then(
      (result) => (result as { text: string }).text,
      () => '',
    );
  /** A file's text in a version, read once: null where the file wasn't. */
  const texts = new Map<string, Promise<string | null>>();
  const textOf = (file: string, revision: Revision) => {
    const key = `${revision.commit}:${file}`;
    let text = texts.get(key);
    if (!text) {
      text = host
        .request('history.text', { path: worktree, file, commit: revision.commit })
        .then((result) => (result as { text: string | null }).text);
      texts.set(key, text);
    }
    return text;
  };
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
    cancelLabel: 'Close',
    content: () => (
      <div class="playground-history">
        <Versions revisions={revisions} selected={selected} />
        <div class="playground-history__diff">
          {() => {
            const revision = selected.get();
            if (!revision) return null;
            if (target.folder) {
              return (
                <FolderChanges {...{ services, host, worktree, path, revision, textOf, now }} />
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
 * A folder's files changed since a version, as IntelliJ's directory history lists them under it;
 * the one selected is compared with the file as it is.
 */
function FolderChanges(props: {
  services: MenuServices;
  host: Host;
  worktree: string;
  path: string;
  revision: Revision;
  textOf: (file: string, revision: Revision) => Promise<string | null>;
  now: (file: string) => Promise<string>;
}) {
  const { host, worktree, path, revision } = props;
  const changes = signal<Change[] | undefined>(undefined);
  const chosen = signal<Change | undefined>(undefined);
  void host
    .request('history.folderChanges', { path: worktree, folder: path, commit: revision.commit })
    .then((result) => {
      const listed = result as Change[];
      // Chosen first: the list shows one.
      chosen.set(listed[0]);
      changes.set(listed);
    });
  return () => {
    const listed = changes.get();
    if (!listed) return <p class="playground-code__note">Loading…</p>;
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
                read={() => props.textOf(change.from ?? change.path, revision)}
                now={() => props.now(change.path)}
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
