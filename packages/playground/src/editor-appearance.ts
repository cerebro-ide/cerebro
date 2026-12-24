// The menus of what the editor shows around the text, as WebStorm's (its documentation, "Sticky
// lines" and "Breadcrumbs"): Appearance in the editor's gutter's menu, with Show Method Separators,
// Show Sticky Lines and Breadcrumbs (Top, Bottom; Don't Show is Cerebro's); on the sticky lines, Configure Sticky Lines…
// and Disable; on the breadcrumbs, the same Appearance → Breadcrumbs. The settings are kept as the
// global ones, as the editors' font size is. On an inlay hint, the menu that hides its kind, or all of
// them (its documentation, "Inlay hints"); on code vision's usages or author, the one that hides those.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { BreadcrumbsPlace, DefaultFold, InlayKind } from '@cerebro-ide/ui-editor';
import type { Settings, SettingSpec, SettingValue } from '@cerebro-ide/settings';
import { active } from './environments.js';
import {
  FOLD_KINDS,
  globalSettings,
  INLAY_KINDS,
  registry,
  save,
  settingsFor,
  VISION_KINDS,
  type VisionKind,
} from './settings.js';

/** The menu a right-click on the sticky lines opens, and on the breadcrumbs. */
export const STICKY_MENU = 'editor/stickyLines';
export const BREADCRUMBS_MENU = 'editor/breadcrumbs';

/** The menus a right-click on an inlay hint and on code vision open, for the setting that shows it. */
export const INLAY_MENU = 'editor/inlay';
export const VISION_MENU = 'editor/codeVision';
export interface HintPointed {
  shownBy: `editor.inlays.${InlayKind}` | `editor.codeVision.${VisionKind}`;
  /** The function a parameter's name is of. */
  called?: string | undefined;
}

const EXCLUDED = 'editor.inlays.exclude';

/** The kinds of inlay hints an editor shows, as the settings say. */
export function inlaysShown(settings: Settings): InlayKind[] {
  if (!settings.get('editor.inlays')) return [];
  return INLAY_KINDS.map(([kind]) => kind).filter((kind) => settings.get(`editor.inlays.${kind}`));
}

/** The functions whose calls show no parameters' names, as the settings say. */
export function inlaysExcluded(settings: Settings): Set<string> {
  return new Set((settings.get(EXCLUDED) as string).match(/[^\s,;]+/g));
}

/** The kinds of parts that fold as a file first opens, as the settings say. */
export function foldedFirst(settings: Settings): DefaultFold[] {
  return FOLD_KINDS.map(([kind]) => kind).filter((kind) => settings.get(`editor.folded.${kind}`));
}

/** What code vision shows over a definition, as the settings say. */
export function visionShown(settings: Settings): VisionKind[] {
  return VISION_KINDS.map(([kind]) => kind).filter((kind) =>
    settings.get(`editor.codeVision.${kind}`),
  );
}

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
  const separated = () => now().get('editor.methodSeparators') as boolean;
  commands.register({
    id: 'editor.showMethodSeparators',
    label: 'Show Method Separators',
    checked: separated,
    run: () => {
      set({ 'editor.methodSeparators': !separated() });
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
  const shownBy = (context: unknown) => (context as HintPointed | undefined)?.shownBy;
  commands.register({
    id: 'editor.hideInlayHints',
    label: 'Hide Inlay Hints of This Kind',
    text: (context) => {
      const { title } = registry.get((context as HintPointed).shownBy) as SettingSpec;
      return `Hide ‘${title}’ Inlay Hints`;
    },
    visible: (context) => shownBy(context) !== undefined,
    // Off with no hint pointed at, as Find Action asks.
    enabled: (context) => shownBy(context) !== undefined,
    run: (context) => {
      set({ [(context as HintPointed).shownBy]: false });
    },
  });
  const called = (context: unknown) => (context as HintPointed | undefined)?.called;
  commands.register({
    id: 'editor.excludeFromInlayHints',
    label: 'Hide Parameter Names of This Function',
    text: (context) => `Hide Parameter Names of ‘${called(context) as string}’`,
    visible: (context) => called(context) !== undefined,
    enabled: (context) => called(context) !== undefined,
    run: (context) => {
      set({ [EXCLUDED]: [...inlaysExcluded(now()), called(context) as string].join(', ') });
    },
  });
  commands.register({
    id: 'editor.toggleInlayHints',
    label: 'Toggle Inlay Hints Globally',
    run: () => {
      set({ 'editor.inlays': !now().get('editor.inlays') });
    },
  });
  commands.register({
    id: 'editor.configureInlayHints',
    label: 'Configure Inlay Hints',
    dialog: true,
    run: () => commands.execute('file.settings', { page: 'editor/inlays' }),
  });
  for (const [menu, command, group, label] of [
    [INLAY_MENU, 'editor.excludeFromInlayHints', 'a', undefined],
    [INLAY_MENU, 'editor.hideInlayHints', 'a', undefined],
    [INLAY_MENU, 'editor.toggleInlayHints', 'a', 'Hide All Inlay Hints'],
    [INLAY_MENU, 'editor.configureInlayHints', 'b', undefined],
    [VISION_MENU, 'editor.hideInlayHints', 'a', undefined],
    [VISION_MENU, 'editor.configureInlayHints', 'b', undefined],
  ] as const) {
    menus.contribute({ menu, item: { command, ...(label && { label }) }, group });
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
  for (const command of ['editor.showMethodSeparators', 'editor.showStickyLines']) {
    menus.contribute({ menu: gutter, item: { command }, group: 'a' });
  }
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
