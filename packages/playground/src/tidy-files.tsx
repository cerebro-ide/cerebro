// Reformat Code and Optimize Imports on what's selected in the Project view, as IntelliJ's there:
// the editor's own commands and keys, which take the view's files and folders while it has the
// focus. A dialog asks first which files, since a folder's may be many; then each file's language
// server is asked what the editor's actions ask it (`tidyFiles`), the status bar says how far it
// is, and a click there stops it. What changed is saved, and undone in every file as one
// (`shareEdit`).

import { signal } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { Change } from './changes.js';
import type { TabContext } from './commands.js';
import { saveFiles } from './documents.js';
import type { Elsewhere } from './editor-actions.js';
import { active, hostFor, projectOf, type Host } from './environments.js';
import { EDITOR_ACTIONS } from './keymaps.js';
import { notifications } from './notifications.js';
import { projectTargets, type FileNode } from './project.js';
import { shareEdit } from './shared-edits.js';
import { nameOf, tidyFiles, type Tidying } from './tidy.js';

/** The files being tidied: what's done to them, and how many are done. */
export const tidyingFiles = signal<{ name: string; done: number; total: number } | undefined>(
  undefined,
);

/** Set by Stop, for the files being tidied. */
let stopped = false;
const going = () => !stopped;

/** What the dialog asks. */
interface Asked {
  what: Tidying;
  /** Whether a folder's files are those in its folders too. */
  deep: boolean;
  /** Whether only files changed since the last commit are, and the lines changed in them formatted. */
  changed: boolean;
}

/** "1 file", "2 files". */
const counted = (count: number) => `${String(count)} ${count === 1 ? 'file' : 'files'}`;

/** What's selected, in words: one by name, several counted. */
function selection(nodes: readonly FileNode[]): string {
  const [node] = nodes as [FileNode];
  if (nodes.length > 1) return `${String(nodes.length)} selected files and directories`;
  return `${node.kind === 'file' ? 'File' : 'Directory'} '${node.name}'`;
}

/** Asks which of the selection's files are tidied, and how; undefined if cancelled. */
function ask(
  kind: 'format' | 'imports',
  nodes: readonly FileNode[],
  git: boolean,
): Promise<Asked | undefined> {
  const imports = signal(kind === 'imports');
  const deep = signal(true);
  const changed = signal(false);
  const check = (label: string, value: typeof deep) => (
    <label class="playground-form__check">
      <input
        type="checkbox"
        checked={() => value.get()}
        on:change={(event) => {
          value.set((event.currentTarget as HTMLInputElement).checked);
        }}
      />
      {label}
    </label>
  );
  return openDialog<Asked>({
    title: kind === 'format' ? 'Reformat Code' : 'Optimize Imports',
    ok: {
      label: 'Run',
      accept: () => ({
        what: {
          format: kind === 'format',
          imports: imports.peek(),
          changedLines: changed.peek(),
        },
        deep: deep.peek(),
        changed: changed.peek(),
      }),
    },
    content: () => (
      <div class="playground-form">
        <p>{selection(nodes)}</p>
        {nodes.some((node) => node.kind === 'directory')
          ? check('Include subdirectories', deep)
          : null}
        {git ? check('Only changes since the last commit', changed) : null}
        {kind === 'format' ? check('Optimize imports', imports) : null}
      </div>
    ),
  }).result;
}

/** The files asked for, in full: a folder's as Go to File lists them, without what git ignores. */
async function filesOf(
  host: Host,
  worktree: string,
  nodes: readonly FileNode[],
  { deep, changed }: Asked,
): Promise<string[]> {
  const files = new Set(nodes.filter((node) => node.kind === 'file').map((node) => node.path));
  const folders = nodes.filter((node) => node.kind === 'directory').map((node) => `${node.path}/`);
  if (!changed && folders.length === 0) return [...files];
  const listed = changed
    ? ((await host.request('git.changes', { path: worktree })) as Change[])
        .filter((change) => change.status !== 'deleted')
        .map((change) => change.path)
    : ((await host.request('git.files', { path: worktree })) as string[]);
  const inFolder = (path: string) =>
    folders.some(
      (folder) => path.startsWith(folder) && (deep || !path.slice(folder.length).includes('/')),
    );
  const found = listed
    .map((path) => `${worktree}/${path}`)
    .filter((path) => files.has(path) || inFolder(path));
  // One selected by itself is tidied whether or not it's listed (an ignored one).
  return changed ? found : [...new Set([...files, ...found])];
}

/** Tidies the files, saves those it changed, and says how it went. */
async function run(paths: readonly string[], what: Tidying): Promise<void> {
  const name = nameOf(what);
  stopped = false;
  let done = 0;
  tidyingFiles.set({ name, done, total: paths.length });
  try {
    const { before, failed } = await tidyFiles(paths, what, going, () => {
      tidyingFiles.set({ name, done: ++done, total: paths.length });
    });
    await saveFiles([...before.keys()], name);
    shareEdit(name, before);
    const [first] = failed;
    notifications.notify({
      title: going() ? name : `${name} stopped`,
      content:
        `${before.size === 0 ? 'No files' : counted(before.size)} changed, of ${String(done)}.` +
        (first ? ` ${counted(failed.length)} failed; ${first.path}: ${first.error}` : ''),
      type: first ? 'warning' : 'information',
    });
  } finally {
    tidyingFiles.set(undefined);
  }
}

/** Reformat Code or Optimize Imports on the Project view's selection, while it has the focus. */
export function tidySelected(kind: 'format' | 'imports'): Elsewhere {
  const target = (context: unknown) => {
    const env = active();
    const host = env && hostFor(env.id);
    const nodes = projectTargets(context as TabContext | undefined) ?? [];
    // In the worktree, whose language servers are asked: not a scratch.
    return host &&
      nodes.length > 0 &&
      nodes.every((node) => node.path === env.id || node.path.startsWith(`${env.id}/`))
      ? { worktree: env.id, host, nodes }
      : undefined;
  };
  return {
    // One at a time: two would each change what the other asked about.
    enabled: (context) => target(context) !== undefined && tidyingFiles.get() === undefined,
    run: (context) => {
      const { worktree, host, nodes } = target(context) as NonNullable<ReturnType<typeof target>>;
      void (async () => {
        const asked = await ask(kind, nodes, projectOf(worktree)?.git === true);
        if (!asked) return;
        try {
          await run(await filesOf(host, worktree, nodes, asked), asked.what);
        } catch (error) {
          notifications.notify({
            title: `Cannot ${nameOf(asked.what)}`,
            content: (error as Error).message,
            type: 'error',
          });
        }
      })();
    },
  };
}

/** Their places in the Project view's menu, and what stops them. */
export function setupTidyFiles({ commands, menus }: MenuServices): void {
  commands.register({
    id: 'project.stopTidying',
    label: 'Stop Reformatting Files',
    enabled: () => tidyingFiles.get() !== undefined,
    run: () => {
      stopped = true;
    },
  });
  // Above Rename and Bookmarks. A dialog here, not in the editor: so the ellipsis is the menu's.
  for (const [command, label] of [
    [EDITOR_ACTIONS.format, '&Reformat Code…'],
    ['code.optimizeImports', 'Optimi&ze Imports…'],
  ] as const) {
    menus.contribute({ menu: 'project/node', item: { command, label }, group: 'c-tidy' });
  }
}
