// View → Quick Switch Scheme…, as IntelliJ's (its words and its order are from memory, a claim): a
// "Switch" popup of what can be switched without opening Settings, numbered: the theme, the keymap,
// and the viewing modes. What's in use is checked; choosing another is kept, as in Settings.

import type { SettingSpec } from '@cerebro-ide/settings';
import { openMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { dark, setDark } from './commands.js';
import { numbered } from './select-in.js';
import { globalSettings, registry, save } from './settings.js';
import { APPEARANCE_MENU } from './viewing.js';

const MENU = 'quickSwitch';

/** A setting's values, as a submenu's commands: `use` takes the one chosen. */
function values(
  { commands, menus }: MenuServices,
  setting: 'appearance.theme' | 'keymap',
  current: () => unknown,
  use: (value: string) => void,
): string {
  const menu = `${MENU}/${setting}`;
  const { options } = registry.settings.get(setting) as Extract<SettingSpec, { type: 'enum' }>;
  options.forEach(({ value, label }, i) => {
    const id = `${menu}/${value}`;
    commands.register<boolean | undefined>({
      id,
      label: numbered(i, label),
      // Only from the popup: outside it, the name alone doesn't say what it does.
      enabled: (popup?: boolean) => popup === true,
      checked: () => current() === value,
      run: () => {
        use(value);
      },
    });
    menus.contribute({ menu, item: { command: id }, order: i });
  });
  return menu;
}

/** `at`: where the popup opens. */
export function setupQuickSwitch(services: MenuServices, at: () => { x: number; y: number }): void {
  const { commands, menus } = services;
  // The theme shown: the system's, when it's followed.
  const theme = values(
    services,
    'appearance.theme',
    () => (dark.get() ? 'dark' : 'light'),
    (value) => {
      setDark(value === 'dark');
    },
  );
  const keymap = values(
    services,
    'keymap',
    () => globalSettings.get('keymap'),
    (value) => {
      globalSettings.layers.global.set('keymap', value);
      save(globalSettings, ['global']);
    },
  );
  menus.contribute({ menu: MENU, item: { heading: 'Switch' } });
  [
    { submenu: theme, label: 'Theme' },
    { submenu: keymap, label: 'Keymap' },
    { submenu: APPEARANCE_MENU, label: 'View Mode' },
  ].forEach(({ submenu, label }, order) => {
    menus.contribute({ menu: MENU, item: { submenu, label: numbered(order, label) }, order });
  });
  commands.register({
    id: 'view.quickSwitch',
    label: '&Quick Switch Scheme',
    dialog: true,
    run: () => {
      openMenu(services, MENU, at(), { context: true, focusFirst: true });
    },
  });
  menus.contribute({ menu: 'main/view', item: { command: 'view.quickSwitch' }, group: 'a' });
}
