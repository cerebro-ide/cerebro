// View → Active Editor, as WebStorm's: Soft-Wrap, Show Whitespaces, Show Line Numbers and Show
// Indent Guides for the active editor alone, in place of what Settings → Editor → General says of
// every one, until its tab is closed. In its gutter's menu too.

import { onCleanup } from '@cerebro-ide/jsx';
import { effect, ObservableMap, untracked } from '@cerebro-ide/reactive';
import type { CodeEditorProps } from '@cerebro-ide/ui-editor';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { workspace } from './environments.js';
import { settingsFor } from './settings.js';

type Look = 'softWrap' | 'whitespace' | 'lineNumbers' | 'indentGuides';

/** How an editor looks: what `CodeEditor` takes. */
export type EditorLooks = Required<Pick<CodeEditorProps, Look>>;

/** By their names in the menus, IntelliJ's. */
const LOOKS: readonly (readonly [Look, string])[] = [
  ['softWrap', 'Soft-&Wrap'],
  ['whitespace', 'Show Wh&itespaces'],
  ['lineNumbers', 'Show &Line Numbers'],
  ['indentGuides', 'Show Indent &Guides'],
];

/** The tabs with an editor in them now, by id: the worktree whose settings it has, and how many. */
const editors = new ObservableMap<string, { worktree: string; count: number }>();
/** What's been chosen for one, by its tab's id. */
const chosen = new ObservableMap<string, Partial<Record<Look, boolean>>>();

const shown = (tab: string, worktree: string, look: Look): boolean =>
  chosen.get(tab)?.[look] ?? (settingsFor(worktree).get(`editor.${look}`) as boolean);

/** How a tab's editor looks, as its props take it, while the component that calls this is there. */
export function looksOf(tab: string, worktree: string): EditorLooks {
  const counted = (by: 1 | -1) => {
    const count = (untracked(() => editors.get(tab)?.count) ?? 0) + by;
    if (count === 0) editors.delete(tab);
    else editors.set(tab, { worktree, count });
  };
  // In two splits, a tab has two.
  counted(1);
  onCleanup(() => {
    counted(-1);
  });
  const look = (name: Look) => () => shown(tab, worktree, name);
  return {
    softWrap: look('softWrap'),
    whitespace: look('whitespace'),
    lineNumbers: look('lineNumbers'),
    indentGuides: look('indentGuides'),
  };
}

export function setupActiveEditor(
  { commands, menus }: MenuServices,
  /** The active editor tab's id. */
  activeTab: () => string | undefined,
): void {
  /** The tab a command is for, with an editor in it: the gutter's its menu's opened on, or the active. */
  const target = (context: unknown) => {
    const tab = (context as { file?: string } | undefined)?.file ?? activeTab();
    const worktree = tab === undefined ? undefined : editors.get(tab)?.worktree;
    return tab === undefined || worktree === undefined ? undefined : { tab, worktree };
  };
  for (const [look, label] of LOOKS) {
    const command = `editor.active.${look}`;
    const on = (context: unknown) => {
      const editor = target(context);
      return editor !== undefined && shown(editor.tab, editor.worktree, look);
    };
    commands.register({
      id: command,
      label,
      enabled: (context) => target(context) !== undefined,
      checked: on,
      run: (context) => {
        const { tab } = target(context) as { tab: string };
        chosen.set(tab, { ...chosen.get(tab), [look]: !on(context) });
      },
    });
    menus.contribute({ menu: 'main/view/activeEditor', item: { command } });
    // Soft-Wrap in the gutter's menu itself, the others in its Appearance, before the rest.
    menus.contribute(
      look === 'softWrap'
        ? { menu: 'editor/gutter', item: { command }, group: 'z', order: -1 }
        : { menu: 'editor/gutter/appearance', item: { command }, group: 'a', order: -1 },
    );
  }
  menus.contribute({
    menu: 'main/view',
    item: { submenu: 'main/view/activeEditor', label: 'Active &Editor' },
    group: 'a',
  });
  // What was chosen for tabs closed since is forgotten.
  effect(() => {
    // Read whether or not there's something to forget, so that this runs as they change.
    const open = new Set(
      workspace.open.flatMap((env) => env.editor.groups.flatMap((g) => g.tabs.map((t) => t.id))),
    );
    for (const tab of untracked(() => [...chosen.keys()])) if (!open.has(tab)) chosen.delete(tab);
    return undefined;
  });
}
