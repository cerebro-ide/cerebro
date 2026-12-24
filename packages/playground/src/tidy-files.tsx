// Reformat Code and Optimize Imports on what's selected in the Project view, as IntelliJ's there:
// the editor's own commands and keys, which take the view's files and folders while it has the
// focus. A dialog asks first which files, since a folder's may be many; then each file's language
// server is asked what the editor's actions ask it (`tidyFiles`), the status bar says how far it
// is, and a click there stops it. What changed is saved, and undone in every file as one
// (`shareEdit`). A plugin's formatter is run on them the same way (Reformat with Prettier).

import type { Formatter } from '@cerebro-ide/plugin-api';
import { signal } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { Change } from './changes.js';
import type { TabContext } from './commands.js';
import { saveFiles } from './documents.js';
import type { Elsewhere } from './editor-actions.js';
import { active, hostFor, projectOf, type Host } from './environments.js';
import { EDITOR_ACTIONS } from './keymaps.js';
import { notificationsOf } from './notifications.js';
import { projectTargets, type FileNode } from './project.js';
import { shareEdit } from './shared-edits.js';
import { changeFiles, tidying, type Changing } from './tidy.js';

const notifications = notificationsOf('files');

/** The files being tidied: what's done to them, and how many are done. */
export const tidyingFiles = signal<{ name: string; done: number; total: number } | undefined>(
  undefined,
);

/** Set by Stop, for the files being tidied. */
let stopped = false;
const going = () => !stopped;

/** What the dialog asks. */
interface Asked {
  /** Whether imports are optimized too, where that's asked. */
  imports: boolean;
  /** Whether a folder's files are those in its folders too. */
  deep: boolean;
  /** Whether only what changed since the last commit is changed. */
  changed: boolean;
}

/** What's done to the files selected. */
interface Job {
  title: string;
  /** Whether it can be done to the lines changed alone, or only to the files changed. */
  lines: boolean;
  /** Whether it can optimize imports too, asked in the dialog. */
  withImports: boolean;
  changing: (asked: Asked) => Changing;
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
  { title, lines, withImports }: Job,
  nodes: readonly FileNode[],
  git: boolean,
): Promise<Asked | undefined> {
  const imports = signal(false);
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
    title,
    ok: {
      label: 'Run',
      accept: () => ({
        imports: imports.peek(),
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
        {git
          ? check(`Only ${lines ? 'changes' : 'files changed'} since the last commit`, changed)
          : null}
        {withImports ? check('Optimize imports', imports) : null}
      </div>
    ),
  }).result;
}

/** The files asked for, in full: a folder's as Go to File lists them, without what git ignores. */
export async function filesOf(
  host: Host,
  worktree: string,
  nodes: readonly FileNode[],
  { deep, changed }: Pick<Asked, 'deep' | 'changed'>,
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

/**
 * Goes through files, the status bar saying what's done and how far it is, until a click there stops
 * it: `going` says whether it hasn't, and `step` that one's done.
 */
export async function goingThrough<T>(
  name: string,
  total: number,
  work: (going: () => boolean, step: () => void) => Promise<T>,
): Promise<{ result: T; done: number; stopped: boolean }> {
  stopped = false;
  let done = 0;
  tidyingFiles.set({ name, done, total });
  try {
    const result = await work(going, () => {
      tidyingFiles.set({ name, done: ++done, total });
    });
    return { result, done, stopped };
  } finally {
    tidyingFiles.set(undefined);
  }
}

/** Changes the files, saves those it changed, and says how it went. */
async function run(paths: readonly string[], changing: Changing): Promise<void> {
  const { name } = changing;
  const { result, done, stopped } = await goingThrough(name, paths.length, async (going, step) => {
    const changed = await changeFiles(paths, changing, going, step);
    await saveFiles([...changed.before.keys()], name);
    return changed;
  });
  const { before, failed } = result;
  shareEdit(name, before);
  const [first] = failed;
  notifications.notify({
    title: stopped ? `${name} stopped` : name,
    content:
      `${before.size === 0 ? 'No files' : counted(before.size)} changed, of ${String(done)}.` +
      (first ? ` ${counted(failed.length)} failed; ${first.path}: ${first.error}` : ''),
    type: first ? 'warning' : 'information',
  });
}

/** Reformat Code or Optimize Imports on the Project view's selection, while it has the focus. */
export const tidySelected = (kind: 'format' | 'imports'): Elsewhere =>
  onSelected({
    title: kind === 'format' ? 'Reformat Code' : 'Optimize Imports',
    lines: kind === 'format',
    withImports: kind === 'format',
    changing: ({ imports, changed }) =>
      tidying(
        kind === 'format'
          ? { format: true, imports, changedLines: changed }
          : { format: false, imports: true },
      ),
  });

/** A plugin's formatter, on the same. */
export const formatSelected = (formatter: Formatter, title: string): Elsewhere =>
  onSelected({
    title,
    lines: false,
    withImports: false,
    changing: () => ({
      name: title,
      change: async (path, text) => {
        const answer = await formatter({ path, text });
        if ('text' in answer) return answer.text;
        if (answer.skip) return text;
        throw new Error(answer.refused);
      },
    }),
  });

/** What's selected in the Project view, where it's all in the worktree, whose language servers are asked: not a scratch. */
export function selectedFiles(
  context: unknown,
): { worktree: string; host: Host; nodes: readonly FileNode[] } | undefined {
  const env = active();
  const host = env && hostFor(env.id);
  const nodes = projectTargets(context as TabContext | undefined) ?? [];
  return host &&
    nodes.length > 0 &&
    nodes.every((node) => node.path === env.id || node.path.startsWith(`${env.id}/`))
    ? { worktree: env.id, host, nodes }
    : undefined;
}

function onSelected(job: Job): Elsewhere {
  return {
    // One at a time: two would each change what the other asked about.
    enabled: (context) => selectedFiles(context) !== undefined && tidyingFiles.get() === undefined,
    run: (context) => {
      const { worktree, host, nodes } = selectedFiles(context) as NonNullable<
        ReturnType<typeof selectedFiles>
      >;
      void (async () => {
        const asked = await ask(job, nodes, projectOf(worktree)?.git === true);
        if (!asked) return;
        try {
          await run(await filesOf(host, worktree, nodes, asked), job.changing(asked));
        } catch (error) {
          notifications.notify({
            title: `Cannot ${job.title}`,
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
    text: () => {
      const under = tidyingFiles.get();
      return under ? `Stop ${under.name}` : 'Stop Reformatting Files';
    },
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
