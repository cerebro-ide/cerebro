// WebStorm's viewing modes, in View → Appearance, by its documentation ("IDE viewing modes"): Full
// Screen, Distraction Free (the editor alone, its text in the middle), Zen, both at once, and
// Presentation, Zen in a larger font. And the tool window bars and the status bar, each shown or not, and
// Compact Mode, all of them lower.

import type { ToolWindows } from '@cerebro-ide/layout';
import { effect, signal } from '@cerebro-ide/reactive';
import type { Settings } from '@cerebro-ide/settings';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { globalSettings, save } from './settings.js';

/** View → Appearance: the modes. */
export const APPEARANCE_MENU = 'main/view/appearance';
const KEY = 'cerebro.viewing';

/** The editor's alone, unless null: having hid the tool windows, to be shown again after, if `HID`. */
const alone = signal<string | null>(localStorage.getItem(KEY));
const HID = 'hid';
const fullScreen = signal(false);
/** Presentation Mode, till the editor's no longer alone. */
const PRESENTING = 'cerebro.viewing.presenting';
const presenting = signal(localStorage.getItem(PRESENTING) !== null);

/** The setting with the editors' font size: Presentation Mode has its own. */
export const fontSizeSetting = (): string =>
  presenting.get() ? 'appearance.presentationFontSize' : 'editor.fontSize';

/** The editors' font size. */
export const editorFontSize = (settings: Settings): number =>
  settings.get(fontSizeSetting()) as number;

/** What of the window shows with the editor alone, for the shell; undefined when all of it does. */
export const editorOnly = (): 'editor' | 'bare' | undefined =>
  alone.get() === null ? undefined : fullScreen.get() ? 'bare' : 'editor';

/** The parts of the window hidden by themselves, by the settings that show them. */
const BARS = {
  stripes: {
    setting: 'appearance.toolWindowBars',
    id: 'toolWindowBars',
    label: 'Tool Window Bars',
  },
  footer: { setting: 'appearance.statusBar', id: 'statusBar', label: 'Status Bar' },
} as const;

/** What's on or off by a setting, in the menu: the bars, and Compact Mode (theme.ts). */
const TOGGLES = [
  ...Object.values(BARS),
  { setting: 'appearance.compactMode', id: 'compactMode', label: 'Compact Mode' },
];

/** Whether a part of the window is hidden, for the shell. */
export const barHidden = (part: keyof typeof BARS): boolean =>
  globalSettings.get(BARS[part].setting) === false;

/** How wide the text is in the middle, in columns: WebStorm's Hard wrap at, 120 by default. */
const COLUMNS = 120;
/** A column's width, of the font's size (JetBrains Mono's); and what's beside the text, in pixels. */
const COLUMN = 0.6;
const BESIDE = 100;

export function setupViewing({ commands, menus }: MenuServices, tools: ToolWindows): void {
  effect(() => {
    const size = editorFontSize(globalSettings);
    const width = Math.round(COLUMNS * COLUMN * size) + BESIDE;
    document.documentElement.style.setProperty('--cerebro-editor-measure', `${String(width)}px`);
    return undefined;
  });

  const present = (on: boolean) => {
    presenting.set(on);
    if (on) localStorage.setItem(PRESENTING, '');
    else localStorage.removeItem(PRESENTING);
  };
  const setAlone = (on: boolean) => {
    if (!on) present(false);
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
    mode(
      'presentation',
      'Presentation Mode',
      () => presenting.get(),
      (on) => {
        setAlone(on);
        present(on);
        fill(on);
      },
    );
  }
  for (const { setting, id, label } of TOGGLES) {
    commands.register({
      id: `view.${id}`,
      label,
      checked: () => globalSettings.get(setting) === true,
      run: () => {
        globalSettings.layers.global.set(setting, globalSettings.get(setting) !== true);
        save(globalSettings, ['global']);
      },
    });
    menus.contribute({ menu: APPEARANCE_MENU, item: { command: `view.${id}` }, group: 'b-bars' });
  }
  menus.contribute({
    menu: 'main/view',
    item: { submenu: APPEARANCE_MENU, label: '&Appearance' },
    group: 'a',
  });
}
