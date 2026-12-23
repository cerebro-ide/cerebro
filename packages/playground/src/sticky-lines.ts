// The sticky lines' menus, as WebStorm's (its documentation, "Sticky lines"): Show Sticky Lines under
// Appearance in the editor's gutter's menu, and on the lines themselves Configure Sticky Lines… and
// Disable. The setting is kept as the global one, as the editors' font size is.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import { active } from './environments.js';
import { globalSettings, save, settingsFor } from './settings.js';

/** The menu a right-click on the sticky lines opens. */
export const STICKY_MENU = 'editor/stickyLines';

const APPEARANCE = 'editor/gutter/appearance';

const shown = () => settingsFor(active()?.id).get('editor.stickyLines') as boolean;

function show(on: boolean): void {
  globalSettings.layers.global.set('editor.stickyLines', on);
  save(globalSettings, ['global']);
}

export function setupStickyLines({ commands, menus }: MenuServices): void {
  commands.register({
    id: 'editor.showStickyLines',
    label: 'Show Sticky Lines',
    checked: shown,
    run: () => {
      show(!shown());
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
    visible: shown,
    run: () => {
      show(false);
    },
  });
  menus.contribute({
    menu: 'editor/gutter',
    item: { submenu: APPEARANCE, label: 'Appearance' },
    group: 'z',
  });
  menus.contribute({ menu: APPEARANCE, item: { command: 'editor.showStickyLines' } });
  menus.contribute({
    menu: STICKY_MENU,
    item: { command: 'editor.configureStickyLines' },
    group: 'a',
  });
  menus.contribute({
    menu: STICKY_MENU,
    item: { command: 'editor.disableStickyLines', label: 'Disable' },
    group: 'a',
  });
}
