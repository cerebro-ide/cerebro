// How the editor's tabs look, as Settings' Editor Tabs says: a file's name with or without its
// extension, and with the folders that tell it from another of its name open beside it.

import type { EditorArea, Tab } from '@cerebro-ide/layout';
import { effect, untracked } from '@cerebro-ide/reactive';
import type { TabStyle } from '@cerebro-ide/ui-layout';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { workspace } from './environments.js';
import { globalSettings, tabPolicy } from './settings.js';
import { tabTip, tabTitle } from './sessions.js';

/** Whether a tab is a file's: its id is the file's path. */
const isFile = (tab: Tab) => tabTip(tab) === tab.id;

/** A file's path in parts, whichever way its separators lean. */
const parts = (id: string) => id.split(/[\\/]/);

/** The end of a file's path that no other file of its name open in `area` has: its name, if unique. */
function uniqueName(tab: Tab, area: EditorArea): string {
  const own = parts(tab.id);
  const others = area.groups
    .flatMap((group) => group.tabs)
    .filter((t) => t.id !== tab.id && t.title === tab.title && isFile(t))
    .map((t) => parts(t.id));
  let shown = 1;
  const end = (path: string[]) => path.slice(-shown).join('/');
  while (shown < own.length && others.some((other) => end(other) === end(own))) shown++;
  return end(own);
}

/** A tab's title as its settings say. Read reactively. */
export function shownTitle(tab: Tab, area: EditorArea): string {
  if (!isFile(tab)) return tabTitle(tab);
  const name = globalSettings.get('editor.tabs.directories') ? uniqueName(tab, area) : tab.title;
  // `.gitignore` is all name.
  return globalSettings.get('editor.tabs.extensions')
    ? name
    : name.replace(/(?<=[^/])\.[^./]+$/, '');
}

/** A tab's tooltip; none for a file's, if its settings say so. */
export const shownTip = (tab: Tab): string =>
  isFile(tab) && !globalSettings.get('editor.tabs.paths') ? '' : tabTip(tab);

/** Where the tabs are, those that don't fit, and their close buttons. Read reactively. */
export const tabStyle = (): TabStyle => ({
  placement: globalSettings.get('editor.tabs.placement') as TabStyle['placement'],
  rows: globalSettings.get('editor.tabs.rows') as TabStyle['rows'],
  close: globalSettings.get('editor.tabs.close') as TabStyle['close'],
});

/**
 * Configure Editor Tabs… in a tab's menu, last, as WebStorm's; and the tabs open put in order, or
 * closed down to the limit, as those settings change.
 */
export function setupEditorTabs({ commands, menus }: MenuServices): void {
  effect(() => {
    tabPolicy();
    untracked(() => {
      for (const env of workspace.open) env.editor.settle();
    });
    return undefined;
  });
  commands.register({
    id: 'editor.configureTabs',
    label: 'Configure Editor Tabs',
    dialog: true,
    run: () => commands.execute('file.settings', { page: 'editor/tabs' }),
  });
  menus.contribute({
    menu: 'editor/tab',
    item: { command: 'editor.configureTabs' },
    group: 'z-tabs',
  });
}
