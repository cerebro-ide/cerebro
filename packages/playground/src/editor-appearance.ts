// The menus of what the editor shows around the text, as WebStorm's (its documentation, "Sticky
// lines" and "Breadcrumbs"): Appearance in the editor's gutter's menu, with Show Sticky Lines and
// Breadcrumbs (Top, Bottom; Don't Show is Cerebro's); on the sticky lines, Configure Sticky Lines…
// and Disable; on the breadcrumbs, the same Appearance → Breadcrumbs. The settings are kept as the
// global ones, as the editors' font size is.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { BreadcrumbsPlace } from '@cerebro-ide/ui-editor';
import type { Settings, SettingValue } from '@cerebro-ide/settings';
import { active } from './environments.js';
import { globalSettings, save, settingsFor } from './settings.js';

/** The menu a right-click on the sticky lines opens, and on the breadcrumbs. */
export const STICKY_MENU = 'editor/stickyLines';
export const BREADCRUMBS_MENU = 'editor/breadcrumbs';

/** Where an editor's breadcrumbs go, as the settings say; undefined when they aren't shown. */
export function breadcrumbsPlace(settings: Settings): BreadcrumbsPlace | undefined {
  return settings.get('editor.breadcrumbs')
    ? (settings.get('editor.breadcrumbsPlacement') as BreadcrumbsPlace)
    : undefined;
}

const now = () => settingsFor(active()?.id);
const stickyShown = () => now().get('editor.stickyLines') as boolean;

function set(values: Record<string, SettingValue>): void {
  for (const [id, value] of Object.entries(values)) globalSettings.layers.global.set(id, value);
  save(globalSettings, ['global']);
}

export function setupEditorAppearance({ commands, menus }: MenuServices): void {
  commands.register({
    id: 'editor.showStickyLines',
    label: 'Show Sticky Lines',
    checked: stickyShown,
    run: () => {
      set({ 'editor.stickyLines': !stickyShown() });
    },
  });
  commands.register({
    id: 'editor.configureStickyLines',
    label: 'Configure Sticky Lines',
    dialog: true,
    run: () => commands.execute('file.settings', { page: 'editor/stickyLines' }),
  });
  commands.register({
    id: 'editor.disableStickyLines',
    label: 'Disable Sticky Lines',
    visible: stickyShown,
    run: () => {
      set({ 'editor.stickyLines': false });
    },
  });
  for (const [command, label] of [
    ['editor.configureStickyLines', undefined],
    ['editor.disableStickyLines', 'Disable'],
  ] as const) {
    menus.contribute({ menu: STICKY_MENU, item: { command, ...(label && { label }) }, group: 'a' });
  }
  // The gutter's and the breadcrumbs' Appearance.
  const gutter = 'editor/gutter/appearance';
  const crumbs = 'editor/breadcrumbs/appearance';
  for (const [menu, appearance] of [
    ['editor/gutter', gutter],
    [BREADCRUMBS_MENU, crumbs],
  ] as const) {
    menus.contribute({ menu, item: { submenu: appearance, label: 'Appearance' }, group: 'z' });
    menus.contribute({
      menu: appearance,
      item: { submenu: 'editor/appearance/breadcrumbs', label: 'Breadcrumbs' },
      group: 'b',
    });
  }
  menus.contribute({ menu: gutter, item: { command: 'editor.showStickyLines' }, group: 'a' });
  for (const [place, label] of [
    ['top', 'Top'],
    ['bottom', 'Bottom'],
    [undefined, 'Don’t Show'],
  ] as const) {
    const command = `editor.breadcrumbs.${place ?? 'none'}`;
    commands.register({
      id: command,
      label: `Breadcrumbs: ${label}`,
      checked: () => breadcrumbsPlace(now()) === place,
      run: () => {
        set({
          'editor.breadcrumbs': place !== undefined,
          ...(place && { 'editor.breadcrumbsPlacement': place }),
        });
      },
    });
    menus.contribute({
      menu: 'editor/appearance/breadcrumbs',
      item: { command, label },
      group: 'a',
    });
  }
}
