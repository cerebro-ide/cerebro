// The npm tool window, as WebStorm's (from memory, a claim): the project's packages, each with its
// scripts and what they run. Enter or a double click runs one, in its tab of the Terminal; F4 goes to
// its line. Show npm Scripts, in Find Action and a package.json's menu, opens it.

import { computed, effect, signal, untracked } from '@cerebro-ide/reactive';
import { onCleanup } from '@cerebro-ide/jsx';
import { openContextMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { TreeModel, TreeView } from '@cerebro-ide/ui-tree';
import { active, currentHost, hostFor } from './environments.js';
import { fileIcon } from './file-icons.js';
import type { OpenLine } from './find-window.js';
import { icon } from './icons.js';
import { isPackage, packagesOf, type Package, type Script } from './npm-scripts.js';
import { projectTargets } from './project.js';
import { changesIn } from './server-changes.js';

type Row =
  | { kind: 'package'; key: string; of: Package }
  | { kind: 'script'; key: string; of: Package; script: Script };

const ROW_MENU = 'npm/item';
/** A command asked for from the window's own menu, which has the focus then. */
const FROM_MENU = { source: 'npm' };

/** The window's tree while it shows, and whether it has the focus. */
const shown = signal<TreeModel<Row> | undefined>(undefined);
const focused = signal(false);

/** The row a command acts on. */
function chosen(context: unknown): Row | undefined {
  if (context !== FROM_MENU && !focused.get()) return undefined;
  const model = shown.get();
  return model?.rows.find(({ key }) => key === model.selected)?.node;
}
const chosenScript = (context: unknown) => {
  const row = chosen(context);
  return row?.kind === 'script' ? row : undefined;
};

type RunScript = (worktree: string, path: string, name: string) => Promise<void>;
const run = (runScript: RunScript, { of, script }: Extract<Row, { kind: 'script' }>) =>
  runScript((active() as { id: string }).id, of.path, script.name);

/** Its commands, key and menus; `show` shows the window. */
export function setupNpmWindow(
  { commands, menus, keymap }: MenuServices,
  { show, open, runScript }: { show: () => void; open: OpenLine; runScript: RunScript },
): void {
  commands.register({
    id: 'npm.showScripts',
    label: 'Show npm Scripts',
    enabled: () => window.cerebro !== undefined && currentHost() !== undefined,
    visible: (context) => {
      const nodes = projectTargets(context as { tabMenu?: true } | undefined);
      return nodes?.length === 1 && nodes.some(({ path }) => isPackage(path));
    },
    run: show,
  });
  menus.contribute({
    menu: 'project/node',
    item: { command: 'npm.showScripts' },
    group: 'e-open',
    order: -1,
  });
  commands.register({
    id: 'npm.run',
    label: 'Run',
    text: (context) => `Run '${chosenScript(context)?.script.name ?? ''}'`,
    enabled: (context) => chosenScript(context) !== undefined,
    visible: (context) => chosenScript(context) !== undefined,
    run: (context) => run(runScript, chosenScript(context) as Extract<Row, { kind: 'script' }>),
  });
  commands.register({
    id: 'npm.jumpToSource',
    label: '&Jump to Source',
    enabled: (context) => chosen(context) !== undefined,
    run: (context) => {
      const row = chosen(context) as Row;
      open({ path: row.of.path, line: row.kind === 'script' ? row.script.line : 0, column: 0 });
    },
  });
  keymap?.bindDefault('F4', 'npm.jumpToSource');
  for (const command of ['npm.run', 'npm.jumpToSource']) {
    menus.contribute({ menu: ROW_MENU, item: { command } });
  }
}

export function NpmView(props: { services: MenuServices; runScript: RunScript }) {
  return (
    <div
      class="playground-occurrences"
      on:focusin={() => {
        focused.set(true);
      }}
      on:focusout={() => {
        focused.set(false);
      }}
    >
      {() => {
        const env = active();
        const host = env && hostFor(env.id);
        if (!env || !host) {
          return <p class="playground-project__empty">npm scripts show in the desktop app.</p>;
        }
        const model = new TreeModel<Row>({
          children: async (row) =>
            row === undefined
              ? (await packagesOf(host, env.id)).map((of) => ({
                  kind: 'package',
                  key: of.path,
                  of,
                }))
              : row.of.scripts.map((script) => ({
                  kind: 'script',
                  key: `${row.of.path}:${script.name}`,
                  of: row.of,
                  script,
                })),
          key: ({ key }) => key,
          isLeaf: ({ kind }) => kind === 'script',
        });
        untracked(() => {
          shown.set(model);
          void model.load(undefined).then(() => model.expandAll());
        });
        // Not read as part of this, which would make another tree.
        let read = untracked(() => changesIn(env.id));
        const following = effect(() => {
          const now = changesIn(env.id);
          if (now !== read) untracked(() => void model.refresh());
          read = now;
          return undefined;
        });
        onCleanup(() => {
          following.dispose();
          shown.set(undefined);
        });
        // The tree's made once, and follows what's read.
        const empty = computed(
          () => model.rows.length === 0 && model.loading.size === 0 && model.errors.size === 0,
        );
        return () =>
          empty.get() ? (
            <p class="playground-project__empty">No scripts</p>
          ) : (
            untracked(() => (
              <TreeView
                model={model}
                label="npm scripts"
                row={(row) =>
                  row.kind === 'package'
                    ? [fileIcon(row.of.path), row.of.file]
                    : [
                        icon('run'),
                        row.script.name,
                        <span class="playground-change__folder">{row.script.command}</span>,
                      ]
                }
                onOpen={(row) => {
                  void run(props.runScript, row as Extract<Row, { kind: 'script' }>);
                }}
                onContextMenu={(event) => {
                  openContextMenu(props.services, ROW_MENU, event, FROM_MENU);
                }}
              />
            ))
          );
      }}
    </div>
  );
}
