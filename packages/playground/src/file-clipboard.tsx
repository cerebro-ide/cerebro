// Cut, Copy and Paste in the Project view, as IntelliJ's there (its CopyPasteDelegator): Cut and
// Copy keep the file or folder selected, and Paste copies or moves it into the folder selected, or
// the selected file's. A copy is asked for first in IntelliJ's Copy dialog
// (CopyFilesOrDirectoriesDialog, RefactoringBundle's words): the new name, its name to start with
// (a file's selected without its extension), the folder to copy it to, made if it isn't there,
// and Open in editor, for a file. A move, in its Move dialog (MoveFilesOrDirectoriesDialog): the
// folder, its last name selected, Search for references and Open in editor; not where it is
// already. A file of that name there already is asked about, Overwrite or Skip
// (SkipOverwriteChoice). What's made or moved is selected in the view, and a file opened; a move
// is Rename's (`moveEntry`): its tabs follow it, and what refers to a file changes with it. They're
// the Edit commands, with their keys, while the view has the focus (edit.ts's `provideClipboard`).
// With several selected, all of them (`projectTargets`): the dialogs say "specified files", Copy
// asks no name, and a name taken is asked about with Overwrite for all and Skip for all too
// (SkipOverwriteChoice); Move moves those not in the folder already, and opens every file moved.

import { signal } from '@cerebro-ide/reactive';
import { mnemonic, openDialog } from '@cerebro-ide/ui-dialog';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { EditorArea, Tab } from '@cerebro-ide/layout';
import { tabFile } from './commands.js';
import { provideClipboard } from './edit.js';
import { active, hostFor, type Host } from './environments.js';
import { notificationsOf } from './notifications.js';
import { kept, projectNode, projectTargets, selectNew, type FileNode } from './project.js';
import { moveEntry, nameEnd } from './rename-file.js';

const notifications = notificationsOf('files');

export interface FileClipboardSetup {
  /** Opens a file with its editor focused. */
  open: (tab: Tab) => void;
  /** The editor area whose tabs follow what's moved. */
  editor: () => EditorArea | undefined;
}

/** What the Copy dialog gives: where to, and whether to open the copy. */
export interface CopyAnswer {
  to: string;
  open: boolean;
}

/** Whether a name is one file name: IntelliJ's `PathUtilRt.isValidFileName`, in part. */
export function validName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !/[/\\]/.test(name);
}

const parent = (path: string) => path.slice(0, path.lastIndexOf('/'));

/** The path as the system writes it, as IntelliJ's `presentableUrl`. */
const shown = (path: string) => tabFile(path, undefined).system as string;

/**
 * What the Copy or Move dialog says it's for, in IntelliJ's words: the one file or folder, or what
 * the several are.
 */
function what(verb: 'Copy' | 'Move', nodes: readonly FileNode[]): string {
  const [node] = nodes as [FileNode];
  if (nodes.length === 1) {
    return `${verb} ${node.kind === 'file' ? 'file' : 'directory'} ${shown(node.path)}`;
  }
  if (nodes.every((entry) => entry.kind === 'file')) return `${verb} specified files`;
  if (nodes.every((entry) => entry.kind === 'directory')) return `${verb} specified directories`;
  return verb === 'Copy' ? 'Copy specified files and directories' : 'Move specified elements';
}

/**
 * IntelliJ's Copy dialog for files or folders, with the folder they're pasted into: `to` is the
 * copy's path for one, the folder for several, which keep their names.
 */
export function askCopy(
  nodes: readonly FileNode[],
  folder: string,
): Promise<CopyAnswer | undefined> {
  const [node] = nodes as [FileNode];
  const one = nodes.length === 1;
  const name = signal(node.name);
  const directory = signal(shown(folder));
  // A file's copy opened, to start with; several's not (`isOpenInEditorEnabledByDefault`).
  const open = signal(one && node.kind === 'file');
  const typedName = () => name.get().trim();
  const typedFolder = () => directory.get().trim().replaceAll('\\', '/').replace(/\/+$/, '');
  return openDialog<CopyAnswer>({
    title: 'Copy',
    width: 520,
    ok: {
      enabled: () => (!one || validName(typedName())) && directory.get().trim() !== '',
      accept: () => ({
        to: one ? `${typedFolder()}/${typedName()}` : typedFolder(),
        open: open.get(),
      }),
    },
    content: () => [
      <p class="cerebro-selectable">{what('Copy', nodes)}</p>,
      one ? (
        <label class="cerebro-dialog-field">
          <span class="cerebro-dialog-field__label">{mnemonic('&New name:')}</span>
          <input
            class="cerebro-dialog-field__input"
            type="text"
            spellcheck={false}
            value={name.get()}
            autofocus
            ref={(input) => {
              queueMicrotask(() => {
                input.setSelectionRange(0, nameEnd(node));
              });
            }}
            on:input={(event) => {
              name.set((event.currentTarget as HTMLInputElement).value);
            }}
          />
        </label>
      ) : null,
      <label class="cerebro-dialog-field">
        <span class="cerebro-dialog-field__label">{mnemonic('To &directory:')}</span>
        <input
          class="cerebro-dialog-field__input"
          type="text"
          spellcheck={false}
          value={directory.get()}
          autofocus={!one}
          on:input={(event) => {
            directory.set((event.currentTarget as HTMLInputElement).value);
          }}
        />
      </label>,
      nodes.some((entry) => entry.kind === 'file') ? option('&Open in editor', open) : null,
    ],
  }).result;
}

/** What the Move dialog gives: the folder, and its two options. */
export interface MoveAnswer {
  folder: string;
  references: boolean;
  open: boolean;
}

/** A checkbox of a dialog's options. */
function option(label: string, value: ReturnType<typeof signal<boolean>>) {
  return (
    <label class="playground-rollback__option">
      <input
        type="checkbox"
        checked={value.get()}
        on:change={(event) => {
          value.set((event.currentTarget as HTMLInputElement).checked);
        }}
      />
      {mnemonic(label)}
    </label>
  );
}

/** IntelliJ's Move dialog for files or folders, with the folder they're pasted into. */
export function askMove(
  nodes: readonly FileNode[],
  folder: string,
): Promise<MoveAnswer | undefined> {
  const directory = signal(shown(folder));
  const references = signal(true);
  const open = signal(true);
  const error = signal<string | undefined>(undefined);
  const typed = () => directory.get().trim().replaceAll('\\', '/').replace(/\/+$/, '');
  return openDialog<MoveAnswer>({
    title: 'Move',
    width: 520,
    ok: {
      label: '&Refactor',
      enabled: () => typed() !== '',
      // Not where they all are already, in IntelliJ's words, said in the dialog.
      check: () => {
        const here = nodes.every((node) => typed() === parent(node.path));
        error.set(here ? 'Already in this directory. Choose another one.' : undefined);
        return Promise.resolve(!here);
      },
      accept: () => ({ folder: typed(), references: references.get(), open: open.get() }),
    },
    content: () => [
      <p class="cerebro-selectable">{what('Move', nodes)}</p>,
      <label class="cerebro-dialog-field">
        <span class="cerebro-dialog-field__label">{mnemonic('To &directory:')}</span>
        <input
          class={() =>
            error.get() === undefined
              ? 'cerebro-dialog-field__input'
              : 'cerebro-dialog-field__input cerebro-dialog-field__input--invalid'
          }
          type="text"
          spellcheck={false}
          value={directory.get()}
          autofocus
          ref={(input) => {
            queueMicrotask(() => {
              // Its last folder's name, as IntelliJ's.
              const text = input.value;
              const last = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
              input.setSelectionRange(last + 1, text.length);
            });
          }}
          on:input={(event) => {
            directory.set((event.currentTarget as HTMLInputElement).value);
            error.set(undefined);
          }}
        />
        <span class="cerebro-dialog-field__error" role="alert">
          {() => error.get() ?? ''}
        </span>
      </label>,
      option('Search for re&ferences', references),
      option('&Open in editor', open),
    ],
  }).result;
}

/** An answer to `askOverwrite`, and whether it's for every file after this one too. */
interface Overwrite {
  over: boolean;
  all: boolean;
}

/**
 * IntelliJ's question for a file's name taken where it's pasted: whether to go over it; with
 * several pasted, for all of them too. Undefined is Skip.
 */
function askOverwrite(
  to: string,
  title: 'Copy' | 'Move',
  several: boolean,
): Promise<Overwrite | undefined> {
  const name = to.slice(to.lastIndexOf('/') + 1);
  return openDialog<Overwrite>({
    title,
    ok: { label: 'Overwrite', accept: () => ({ over: true, all: false }) },
    ...(several
      ? {
          choices: [
            { label: 'Overwrite for all', accept: () => ({ over: true, all: true }) },
            { label: 'Skip for all', accept: () => ({ over: false, all: true }) },
          ],
        }
      : {}),
    cancelLabel: 'Skip',
    content: () => (
      <p class="cerebro-selectable">
        {`File '${name}' already exists in directory '${shown(parent(to))}'`}
      </p>
    ),
  }).result;
}

/** Cut, Copy and Paste for the Project view, while it has the focus. */
export function setupFileClipboard(services: MenuServices, setup: FileClipboardSetup): void {
  const { menus } = services;
  const host = () => {
    const env = active();
    const found = env && hostFor(env.id);
    return env && found ? { worktree: env.id, host: found } : undefined;
  };
  const opened = (path: string) => {
    setup.open({ id: path, title: path.slice(path.lastIndexOf('/') + 1) });
  };
  /**
   * Whether to go over a file there already, asked once a file, or once for all of them after a
   * "for all" answer: false when skipped.
   */
  const overwriting = (title: 'Copy' | 'Move', several: boolean) => {
    let always: boolean | undefined;
    return async (request: Host, to: string): Promise<boolean | undefined> => {
      if (!((await request.request('fs.exists', { path: to })) as boolean)) return false;
      if (always !== undefined) return always ? true : undefined;
      const answer = await askOverwrite(to, title, several);
      if (answer?.all) always = answer.over;
      return answer?.over === true ? true : undefined;
    };
  };
  const copy = async (worktree: string, request: Host, sources: FileNode[], folder: string) => {
    const answer = await askCopy(sources, folder);
    if (!answer) return;
    const one = sources.length === 1;
    const over = overwriting('Copy', !one);
    const copied: { path: string; kind: FileNode['kind'] }[] = [];
    for (const source of sources) {
      const to = one ? answer.to : `${answer.to}/${source.name}`;
      if (to === source.path) continue;
      const going = await over(request, to);
      if (going === undefined) continue;
      try {
        await request.request('fs.copy', { path: source.path, to, over: going });
      } catch (error) {
        notifications.notify({
          title: 'Cannot Copy',
          content: (error as Error).message,
          type: 'error',
        });
        return;
      }
      copied.push({ path: to, kind: source.kind });
    }
    // The first copy selected, and opened if it's a file (`copyImpl`).
    const [first] = copied;
    if (!first) return;
    if (first.path.startsWith(`${worktree}/`)) await selectNew(worktree, first.path);
    if (answer.open && first.kind === 'file') opened(first.path);
  };
  const move = async (worktree: string, request: Host, sources: FileNode[], folder: string) => {
    const answer = await askMove(sources, folder);
    if (!answer) return;
    const over = overwriting('Move', sources.length > 1);
    let any = false;
    const moved: string[] = [];
    for (const source of sources) {
      // Those in the folder already stay (`doMove`).
      if (parent(source.path) === answer.folder) continue;
      const to = `${answer.folder}/${source.name}`;
      // A folder there already is the host's to refuse.
      const going = source.kind === 'file' ? await over(request, to) : false;
      if (going === undefined) continue;
      const done = await moveEntry({
        worktree,
        host: request,
        node: source,
        to,
        editor: setup.editor() as EditorArea,
        title: 'Move',
        references: answer.references,
        over: going,
      });
      if (!done) return;
      any = true;
      if (source.kind === 'file') moved.push(to);
    }
    if (!any) return;
    // Pasted once, as IntelliJ's cut.
    kept.set(undefined);
    // Every file moved opened (`openFilesInEditor`).
    if (answer.open) moved.forEach(opened);
  };
  // Run only while enabled: what's kept is of this worktree, and something's selected.
  const paste = () => {
    const { worktree, host: request } = host() as { worktree: string; host: Host };
    const node = projectNode() as FileNode;
    const { nodes: sources, cut } = kept.get() as { nodes: FileNode[]; cut: boolean };
    const folder = node.kind === 'directory' ? node.path : parent(node.path);
    return cut
      ? move(worktree, request, sources, folder)
      : copy(worktree, request, sources, folder);
  };
  provideClipboard({
    focused: () => projectNode() !== undefined,
    enabled: (action) => {
      const env = host();
      const node = projectNode();
      if (!env || node == null) return false;
      if (action === 'paste') return kept.get()?.worktree === env.worktree;
      return node.path !== env.worktree;
    },
    run: (action) => {
      if (action === 'paste') {
        void paste();
        return;
      }
      const { worktree } = host() as { worktree: string };
      kept.set({ nodes: projectTargets() as FileNode[], worktree, cut: action === 'cut' });
    },
  });
  // Around Copy Path, as IntelliJ's CutCopyPasteGroup: Cut and Copy before it, Paste after.
  for (const [command, order] of [
    ['edit.cut', -2],
    ['edit.copy', -1],
    ['edit.paste', 1],
  ] as const) {
    menus.contribute({ menu: 'project/node', item: { command }, group: 'b-copy', order });
  }
}
