// WebStorm's viewing modes, in View → Appearance, by its documentation ("IDE viewing modes"): Full
// Screen, Distraction Free (the editor alone, its text in the middle) and Zen, both at once.

import type { ToolWindows } from '@cerebro-ide/layout';
import { effect, signal } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { globalSettings } from './settings.js';

/** View → Appearance: the modes. */
export const APPEARANCE_MENU = 'main/view/appearance';
const KEY = 'cerebro.viewing';

/** The editor's alone, unless null: having hid the tool windows, to be shown again after, if `HID`. */
const alone = signal<string | null>(localStorage.getItem(KEY));
const HID = 'hid';
const fullScreen = signal(false);

/** What of the window shows with the editor alone, for the shell; undefined when all of it does. */
export const editorOnly = (): 'editor' | 'bare' | undefined =>
  alone.get() === null ? undefined : fullScreen.get() ? 'bare' : 'editor';

/** How wide the text is in the middle, in columns: WebStorm's Hard wrap at, 120 by default. */
const COLUMNS = 120;
/** A column's width, of the font's size (JetBrains Mono's); and what's beside the text, in pixels. */
const COLUMN = 0.6;
const BESIDE = 100;

export function setupViewing({ commands, menus }: MenuServices, tools: ToolWindows): void {
  effect(() => {
    const size = globalSettings.get('editor.fontSize') as number;
    const width = Math.round(COLUMNS * COLUMN * size) + BESIDE;
    document.documentElement.style.setProperty('--cerebro-editor-measure', `${String(width)}px`);
    return undefined;
  });

  const setAlone = (on: boolean) => {
    if (on === (alone.peek() !== null)) return;
    const hid = alone.peek() === HID;
    const now = on ? (tools.anyOpen ? HID : 'alone') : null;
    alone.set(now);
    if (now === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, now);
    // Those shown since stay as they are.
    if (now === HID || (hid && !tools.anyOpen)) tools.toggleAll();
  };

  /** A mode's command, and its item in the menu. */
  const mode = (id: string, name: string, is: () => boolean, set: (on: boolean) => void) => {
    commands.register({
      id: `view.${id}`,
      label: `Enter ${name}`,
      text: () => `${is() ? 'Exit' : 'Enter'} ${name}`,
      run: () => {
        set(!is());
      },
    });
    menus.contribute({ menu: APPEARANCE_MENU, item: { command: `view.${id}` }, group: 'a-modes' });
  };

  mode('distractionFree', 'Distraction Free Mode', () => alone.get() !== null, setAlone);
  // The window's own, in the app alone.
  const own = window.cerebro?.window;
  if (own) {
    const fill = (on?: boolean) => {
      own.fullScreen(on).catch((error: unknown) => {
        console.error('Filling the screen failed', error);
      });
    };
    own.onFullScreen((on) => {
      fullScreen.set(on);
    });
    void own.fullScreen().then((on) => {
      fullScreen.set(on);
    });
    mode('fullScreen', 'Full Screen', () => fullScreen.get(), fill);
    mode(
      'zen',
      'Zen Mode',
      () => editorOnly() === 'bare',
      (on) => {
        setAlone(on);
        fill(on);
      },
    );
  }
  menus.contribute({
    menu: 'main/view',
    item: { submenu: APPEARANCE_MENU, label: '&Appearance' },
    group: 'a',
  });
}
