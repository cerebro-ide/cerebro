// The theme on the page, and the window's own colours with it: its background, in the app on
// Windows and Linux the window controls drawn over the toolbar, and on macOS the grey of the window
// buttons in full screen, which the page's CSS can't reach. And Compact Mode, its sizes the theme's.

import { computed, effect, signal, type Disposable } from '@cerebro-ide/reactive';
import type { Settings } from '@cerebro-ide/settings';
import { treeRowHeight } from '@cerebro-ide/ui-tree';

const system = window.matchMedia('(prefers-color-scheme: dark)');
/** Whether the system's appearance is dark, as it changes. */
const systemDark = signal(system.matches);
system.addEventListener('change', (event) => {
  systemDark.set(event.matches);
});

/** Whether the theme is dark: the system's appearance with Sync with OS, else the one chosen. */
export function themeIsDark(settings: Settings): boolean {
  if (settings.get('appearance.syncWithOs') === true) return systemDark.get();
  return settings.get('appearance.theme') !== 'light';
}

/** Shows the dark or light theme, and colours the window as it. */
export function applyTheme(dark: boolean): void {
  const root = document.documentElement;
  root.dataset['cerebroTheme'] = dark ? 'dark' : 'light';
  const style = getComputedStyle(root);
  const colour = (name: string) => style.getPropertyValue(name).trim();
  window.cerebro?.window.setColours(
    colour('--cerebro-frame'),
    colour('--cerebro-text'),
    colour('--cerebro-fullscreen-button'),
  );
}

/** Puts Compact Mode on or off, as set, now and as that changes: not as every setting does. */
export function followCompact(settings: Pick<Settings, 'get'>): Disposable {
  const compact = computed(() => settings.get('appearance.compactMode') === true);
  return effect(() => {
    applyCompact(compact.get());
    return undefined;
  });
}

/** Compact Mode, on or off: what the page's CSS doesn't size itself is told its size. */
function applyCompact(compact: boolean): void {
  const root = document.documentElement;
  root.classList.toggle('cerebro-compact', compact);
  const style = getComputedStyle(root);
  const size = (name: string) => parseInt(style.getPropertyValue(name), 10);
  treeRowHeight.set(size('--cerebro-tree-row'));
  // The window's controls are drawn over the toolbar.
  window.cerebro?.window.setToolbarHeight(size('--cerebro-toolbar-height'));
}
