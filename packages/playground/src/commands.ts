// The playground's commands, menus and shortcuts.

import {
  chordFromEvent,
  displayText,
  formatSequence,
  ModifierTaps,
  CommandRegistry,
  KeyDispatcher,
  Keymap,
  MenuRegistry,
} from '@cerebro-ide/commands';
import type { EditorArea, Tab, ToolWindows } from '@cerebro-ide/layout';
import { computed, effect, signal, type Signal } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { focusToolWindow } from '@cerebro-ide/ui-layout';
import { openSettings } from '@cerebro-ide/ui-settings';
import { tabPath } from './changes.js';
import { carets } from './navigation.js';
import {
  active,
  activeProject,
  currentHost,
  hostFor,
  workspace,
  type ProjectState,
} from './environments.js';
import type { Place } from './find.js';
import { openFolder } from './projects.js';
import { searchEverywhere, type Result, type SearchTab } from './search-everywhere.js';
import { terminalIn, type TerminalView } from '@cerebro-ide/ui-terminal';
import { isTextField, setupEdit, target } from './edit.js';
import { setupEditorActions, type Elsewhere } from './editor-actions.js';
import { tidySelected } from './tidy-files.js';
import { copyText, setupPasteHistory } from './paste-history.js';
import { projectTarget } from './project.js';
import { fileIcon } from './file-icons.js';
import { fileStatusClass } from './file-status.js';
import { icon } from './icons.js';
import { abbreviations, keymapPage, userKeymaps } from './keymap-page.js';
import { pluginsPage } from './plugins-page.js';
import { keymapPlatform, PRESETS } from './keymaps.js';
import { findSettings, type SettingPlace } from './find-setting.js';
import { globalSettings, save, settingsFor } from './settings.js';
import { themeIsDark } from './theme.js';

/** What tab commands act on: the tab a context menu was opened on, or the active one. */
export interface TabContext {
  group: string;
  tab: string;
  /** Opened from the tab's own menu (IntelliJ's `EDITOR_TAB_POPUP` place), not by a key. */
  tabMenu?: true;
}

/** A tab's file, its paths as Copy Path/Reference copies them; none for a tab of no file. */
interface TabFile {
  system: string | undefined;
  name: string | undefined;
  relative: string | undefined;
}

/**
 * The file a tab shows (its diff's too; none for a comparison), from its id: a path, absolute or (as the Commit window
 * opens them) the active worktree's.
 */
export function tabFile(
  tab: string,
  worktree: string | undefined = active()?.id,
  platform: string | undefined = window.cerebro?.platform,
): TabFile {
  const none = { system: undefined, name: undefined, relative: undefined };
  const path = tabPath(tab);
  if (path === undefined) return none;
  const absolute = /^(\/|[A-Za-z]:\/)/.test(path);
  const full = absolute ? path : worktree === undefined ? undefined : `${worktree}/${path}`;
  if (full === undefined || (!absolute && path.startsWith('untitled-'))) return none;
  const root = worktree === undefined ? undefined : `${worktree}/`;
  return {
    system: platform === 'win32' ? full.replaceAll('/', '\\') : full,
    name: full.split('/').at(-1),
    relative: root !== undefined && full.startsWith(root) ? full.slice(root.length) : undefined,
  };
}

/** The theme, from the global settings: chosen, or the system's. */
export const dark = computed(() => themeIsDark(globalSettings));

/** IntelliJ's shortcuts for its tool windows. */
const TOOL_SHORTCUTS: Readonly<Record<string, string>> = {
  project: 'Alt+1',
  bookmarks: 'Alt+2',
  problems: 'Alt+6',
  structure: 'Alt+7',
  services: 'Alt+8',
  git: 'Alt+9',
  commit: 'Alt+0',
  terminal: 'Alt+F12',
};

/** The menu bar is hidden by default, as in IntelliJ's new UI. */
/** The Edit commands a text field's keys run. */
const EDIT_COMMANDS = ['edit.undo', 'edit.redo', 'edit.cut', 'edit.copy', 'edit.paste'];

export const menuVisible = signal(false);

export function setDark(value: boolean): void {
  // Chosen here, it no longer follows the system.
  globalSettings.layers.global.set('appearance.theme', value ? 'dark' : 'light');
  globalSettings.layers.global.reset('appearance.syncWithOs');
  save(globalSettings, ['global']);
}

/** Search Everywhere's commands: not listed among its own actions. */
const EVERYWHERE = new Set([
  'search.everywhere',
  'class.goTo',
  'file.goTo',
  'symbol.goTo',
  'action.find',
]);

export function setupCommands(
  activeEditor: () => EditorArea | undefined,
  tools: ToolWindows,
  files: readonly string[],
  tabOf: (path: string) => Tab,
  navigation: {
    /** Opens a file at a place, as a step Back can return from. */
    openAt: (at: Place) => void;
    /** Opens a file with its editor focused, as after choosing it from a list. */
    open: (tab: Tab) => void;
    /** The active environment's Recent Files, most recent first. */
    recent: () => readonly Tab[];
    /** Whether the host's index can be searched. */
    available: () => boolean;
    /** Find Usages on the Project view's selection: a file's or a folder's. */
    fileUsages: Elsewhere;
  },
): MenuServices & { keymap: Keymap } {
  const platform = keymapPlatform(navigator.platform);
  const commands = new CommandRegistry();
  const menus = new MenuRegistry();
  const keymap = new Keymap(platform);
  const ed = activeEditor;
  const group = (c: TabContext) => (ed() as EditorArea).group(c.group);

  /**
   * Files as popup items: the name, with its directory after it; `open` opens the path. With
   * `absolute`, the file's own path, for a preview.
   */
  const toItems = (
    paths: readonly string[],
    open: (path: string) => void,
    absolute?: (path: string) => string,
  ) =>
    paths.map((path): Result => {
      const slash = path.lastIndexOf('/');
      return {
        label: path.slice(slash + 1),
        ...(slash < 0 ? {} : { detail: path.slice(0, slash) }),
        group: 'Files',
        icon: () => fileIcon(path),
        ...(absolute
          ? {
              at: { path: absolute(path), line: 0, column: 0 },
              labelClass: () => fileStatusClass(absolute(path)),
            }
          : {}),
        run: () => {
          open(path);
        },
      };
    });
  /** A worktree's files, by their paths in it, as items. */
  const itemsIn = (worktree: string, paths: readonly string[]) =>
    toItems(
      paths,
      (path) => {
        navigation.open({ id: `${worktree}/${path}`, title: path.split('/').at(-1) as string });
      },
      (path) => `${worktree}/${path}`,
    );
  const sampleItems = toItems(files, (path) => {
    navigation.open(tabOf(path));
  });
  /** Each worktree's files from the host, as items; refreshed each time a popup opens. */
  const worktreeItems = new Map<string, Signal<Result[]>>();
  const refreshFiles = () => {
    const env = active();
    if (!env) return;
    const host = hostFor(env.id);
    if (!host) return;
    let items = worktreeItems.get(env.id);
    if (!items) {
      items = signal<Result[]>([]);
      worktreeItems.set(env.id, items);
    }
    const target = items;
    host.request('git.files', { path: env.id }).then(
      (paths) => {
        target.set(itemsIn(env.id, paths as string[]));
      },
      () => undefined,
    );
  };
  /** The files to search: the active worktree's in the app (none with none open), the samples in a browser. */
  const fileItems = () => {
    if (!currentHost()) return sampleItems;
    const env = active();
    return (env && worktreeItems.get(env.id)?.get()) ?? [];
  };
  /** What's in the active worktree's folder and isn't its file; in a browser, nothing. */
  const otherItems = async (): Promise<Result[]> => {
    const env = active();
    const host = env && hostFor(env.id);
    if (!host) return [];
    return itemsIn(env.id, (await host.request('files.others', { path: env.id })) as string[]);
  };
  /** Enabled commands as popup items, by what they'd do now, with their shortcuts. */
  const actionItems = () =>
    [...commands.commands.values()]
      .filter((c) => !EVERYWHERE.has(c.id) && commands.isEnabled(c.id))
      .map((c): Result => {
        const key = keymap.shortcutsFor(c.id)[0];
        const words = abbreviations.get()[c.id];
        return {
          ...(words === undefined ? {} : { abbreviations: words }),
          label: displayText(c.text?.(undefined) ?? c.label, c.dialog),
          group: 'Actions',
          ...(key === undefined ? {} : { shortcut: formatSequence(key, platform) }),
          ...(c.icon === undefined ? {} : { icon: () => icon(c.icon as string) }),
          run: () => commands.execute(c.id),
        };
      });

  commands.register<TabContext>({
    id: 'editor.close',
    label: '&Close',
    enabled: (c?: TabContext) => c !== undefined,
    run: (c) => {
      ed()?.close(c.group, c.tab);
    },
  });
  /** Closes the tabs of a group that `closes`; the others stay. */
  const closeTabs = (c: TabContext, closes: (tab: Tab) => boolean) => {
    for (const t of group(c).tabs.filter(closes)) ed()?.close(c.group, t.id);
  };
  const isKept = (t: Tab) => workspace.keptIn(t.id) !== undefined;
  // Tabs kept open when switching stay, as IntelliJ's pinned ones do
  // (`CloseAllEditorsButActiveAction`), but not with Close All Tabs, which takes them too.
  const isOther = (c: TabContext) => (t: Tab) => t.id !== c.tab && !isKept(t);
  commands.register<TabContext>({
    id: 'editor.closeOthers',
    label: 'Close &Others',
    enabled: (c?: TabContext) => c !== undefined && group(c).tabs.some(isOther(c)),
    run: (c) => {
      closeTabs(c, isOther(c));
    },
  });
  // WebStorm's Close Tabs to the Left and to the Right.
  for (const [id, label, beyond] of [
    ['editor.closeLeft', 'Close Tabs to the Left', (at: number, own: number) => at < own],
    ['editor.closeRight', 'Close Tabs to the Right', (at: number, own: number) => at > own],
  ] as const) {
    const closes = (c: TabContext) => {
      const { tabs } = group(c);
      const own = tabs.findIndex((t) => t.id === c.tab);
      return (t: Tab) => beyond(tabs.indexOf(t), own) && !isKept(t);
    };
    commands.register<TabContext>({
      id,
      label,
      enabled: (c?: TabContext) => c !== undefined && group(c).tabs.some(closes(c)),
      run: (c) => {
        closeTabs(c, closes(c));
      },
    });
  }
  commands.register<TabContext>({
    id: 'editor.closeAll',
    label: 'Close &All Tabs',
    enabled: (c?: TabContext) => c !== undefined,
    run: (c) => {
      closeTabs(c, () => true);
    },
  });
  // IntelliJ's Close All but Pinned, in a tab's menu only with tabs of both kinds
  // (`CloseAllUnpinnedEditorsAction`).
  commands.register<TabContext>({
    id: 'editor.closeAllButKept',
    label: 'Close All but Kept Open',
    enabled: (c?: TabContext) => c !== undefined,
    visible: (c?: TabContext) =>
      c !== undefined && group(c).tabs.some(isKept) && group(c).tabs.some((t) => !isKept(t)),
    run: (c) => {
      closeTabs(c, (t) => !isKept(t));
    },
  });
  // IntelliJ's Reopen Closed Tab: the last closed in the active environment's editor area.
  commands.register({
    id: 'editor.reopenClosed',
    label: 'Reopen Closed Tab',
    enabled: () => (ed()?.reopenable ?? []).length > 0,
    run: () => {
      ed()?.reopen();
    },
  });
  // Keep Open When Switching (decision "Tabs kept open when switching"): the tab in every
  // environment's editor area, first, so switching worktrees never closes it. Where IntelliJ's tab
  // menu has Pin Tab, after its close group.
  commands.register<TabContext>({
    id: 'editor.keepOpen',
    label: 'Keep Open When Switching',
    enabled: (c?: TabContext) => c !== undefined,
    checked: (c?: TabContext) => c !== undefined && workspace.keptIn(c.tab) !== undefined,
    run: (c) => {
      if (workspace.keptIn(c.tab) !== undefined) workspace.release(c.tab);
      else workspace.keep(group(c).tabs.find((t) => t.id === c.tab) as Tab, active()?.id as string);
    },
  });
  for (const [direction, label] of [
    ['right', '&Right'],
    ['down', '&Down'],
    ['left', '&Left'],
    ['up', '&Up'],
  ] as const) {
    commands.register<TabContext>({
      id: `editor.split.${direction}`,
      label,
      enabled: (c?: TabContext) => c !== undefined,
      run: (c) => {
        ed()?.split(c.group, direction, c.tab);
      },
    });
    menus.contribute({ menu: 'editor/tab/split', item: { command: `editor.split.${direction}` } });
  }
  // Split and Move: the tab in the new split alone. A group's only tab would stay where it is.
  for (const [direction, label] of [
    ['right', 'Split and Move Right'],
    ['down', 'Split and Move Down'],
  ] as const) {
    const id = `editor.splitAndMove.${direction}`;
    commands.register<TabContext>({
      id,
      label,
      enabled: (c?: TabContext) => c !== undefined && group(c).tabs.length > 1,
      run: (c) => {
        ed()?.moveToSplit(c.tab, c.group, c.group, direction);
      },
    });
    menus.contribute({ menu: 'editor/tab/split', item: { command: id }, group: 'b' });
  }
  // The other groups', in a tab's menu only with some.
  const isSplit = () => (ed()?.groups.length ?? 0) > 1;
  const splits: [string, string, (area: EditorArea, c: TabContext) => void][] = [
    [
      'editor.moveToOpposite',
      'Move To Opposite Group',
      (area, c) => {
        area.move(c.tab, c.group, area.neighbour(c.group).id);
      },
    ],
    [
      'editor.openInOpposite',
      'Open In Opposite Group',
      (area, c) => {
        area.open(group(c).tabs.find((t) => t.id === c.tab) as Tab, area.neighbour(c.group).id);
      },
    ],
    [
      'editor.unsplit',
      'Unsplit',
      (area, c) => {
        area.unsplit(c.group);
      },
    ],
    [
      'editor.unsplitAll',
      'Unsplit All',
      (area, c) => {
        area.unsplit(c.group, true);
      },
    ],
  ];
  for (const [id, label, act] of splits) {
    commands.register<TabContext>({
      id,
      label,
      enabled: (c?: TabContext) => c !== undefined && isSplit(),
      visible: isSplit,
      run: (c) => {
        act(ed() as EditorArea, c);
      },
    });
    menus.contribute({ menu: 'editor/tab', item: { command: id }, group: 'b-split', order: 1 });
  }
  // The splits' space for one group, and back: a tab's, or by a key, the active one.
  commands.register<TabContext | undefined>({
    id: 'editor.maximizeInSplit',
    label: 'Maximize Editor in Split',
    text: (c) =>
      ed()?.maximized?.group === (c?.group ?? ed()?.activeGroupId) && isSplit()
        ? 'Normalize Splits'
        : 'Maximize Editor in Split',
    enabled: isSplit,
    visible: isSplit,
    run: (c) => {
      const area = ed() as EditorArea;
      area.toggleMaximized(c?.group ?? area.activeGroupId);
    },
  });
  menus.contribute({
    menu: 'editor/tab',
    item: { command: 'editor.maximizeInSplit' },
    group: 'b-split',
    order: 2,
  });
  for (const [id, label, by] of [
    ['editor.nextSplitter', 'Goto Next Splitter', 1],
    ['editor.previousSplitter', 'Goto Previous Splitter', -1],
  ] as const) {
    commands.register({
      id,
      label,
      enabled: isSplit,
      run: () => {
        const area = ed() as EditorArea;
        const next = area.neighbour(area.activeGroupId, by);
        area.activeGroupId = next.id;
        // Its editor takes the keyboard.
        if (next.activeTab) navigation.open(next.activeTab);
      },
    });
  }
  // Copy Path/Reference, as IntelliJ's (CopyReferencePopupGroup): the file's absolute path, as the
  // system writes it (`presentableUrl`), its name, or its path from the worktree's root, with `/`
  // (`VfsUtilCore.getRelativePath`). Absolute Path has the keys Copy Path had, as IntelliJ's takes
  // CopyPaths' (`use-shortcut-of`). Path with Line Number is that path and the caret's line,
  // counted from 1 (`CopyFileWithLineNumberPathProvider`): a tab's alone, an editor's caret.
  const copies = [
    ['editor.copyPath', '&Absolute Path', (file: TabFile) => file.system],
    ['editor.copyFileName', '&File Name', (file: TabFile) => file.name],
    [
      'editor.copyPathWithLineNumber',
      'Path with &Line Number',
      (file: TabFile, tab?: string) => {
        const caret = tab === undefined ? undefined : carets.get(tab);
        return file.relative === undefined || caret === undefined
          ? undefined
          : `${file.relative}:${String(caret.line + 1)}`;
      },
    ],
    ['editor.copyContentRootPath', 'Path from &Content Root', (file: TabFile) => file.relative],
  ] as const;
  // Of the tab its menu's opened on; else, while the Project view has the focus, of the file or
  // folder selected there, as IntelliJ's actions take the focused view's (its menu's included);
  // else of the tab a key's for.
  const copied = (c?: TabContext): { file: TabFile; tab?: string } | undefined => {
    const node = projectTarget(c);
    if (node !== undefined) return node === null ? undefined : { file: tabFile(node.path) };
    return c && { file: tabFile(c.tab), tab: c.tab };
  };
  const copyOf = (text: (file: TabFile, tab?: string) => string | undefined, c?: TabContext) => {
    const target = copied(c);
    return target && text(target.file, target.tab);
  };
  for (const [id, label, text] of copies) {
    commands.register<TabContext | undefined>({
      id,
      label,
      enabled: (c?: TabContext) => copyOf(text, c) !== undefined,
      run: (c) => copyText(copyOf(text, c) as string),
    });
  }
  commands.register({
    id: 'view.darkTheme',
    label: 'Dark &Theme',
    checked: () => dark.get(),
    run: () => {
      setDark(!dark.get());
    },
  });

  // The main menu.
  let untitled = 0;
  commands.register({
    id: 'file.new',
    label: '&New File',
    run: () => {
      untitled++;
      ed()?.open({ id: `untitled-${String(untitled)}`, title: `untitled-${String(untitled)}` });
    },
  });
  commands.register({
    id: 'file.open',
    label: '&Open',
    dialog: true,
    icon: 'folder',
    // In the app, a folder to open as a project, as IntelliJ's; in a browser, a sample file.
    run: () => (window.cerebro ? openFolder() : commands.execute('file.goTo')),
  });
  // One from anywhere: the Project view shows one from outside the project under External Files.
  if (window.cerebro) {
    commands.register({
      id: 'file.openFile',
      label: 'Open &File',
      dialog: true,
      run: async () => {
        const path = await window.cerebro?.project.pick(true);
        if (path) navigation.open(tabOf(path.replaceAll('\\', '/')));
      },
    });
  }
  // The app lists recent projects there instead (projects.tsx).
  if (!window.cerebro)
    files.forEach((path, i) => {
      commands.register({
        id: `file.recent.${String(i)}`,
        label: `&${String(i + 1)} ${path}`,
        run: () => {
          navigation.open(tabOf(path));
        },
      });
      menus.contribute({ menu: 'main/file/recent', item: { command: `file.recent.${String(i)}` } });
    });
  commands.register<TabContext | undefined>({
    id: 'file.closeTab',
    label: '&Close Tab',
    enabled: (c?: TabContext) => c !== undefined,
    run: (c) => {
      if (c) ed()?.close(c.group, c.tab);
    },
  });
  commands.register({
    id: 'file.settings',
    label: 'Se&ttings',
    dialog: true,
    icon: 'services',
    // At a page when one's given, as the status bar's Configure Indents opens Code Style.
    run: (context?: SettingPlace) => {
      const env = active();
      const settings = settingsFor(env?.id);
      openSettings({
        settings,
        ...(context?.page === undefined ? {} : { page: context.page }),
        ...(context?.setting === undefined ? {} : { setting: context.setting }),
        ...(env
          ? {
              scopeLabels: {
                // There's always a project: the samples, without the window's own.
                repo: `Repository: ${(activeProject() as ProjectState).name}`,
                worktree: `Worktree: ${env.name}`,
              },
            }
          : { scopes: ['global'] }),
        onApply: (scopes) => {
          save(settings, scopes);
        },
        pages: { keymap: keymapPage(keymap, commands, menus), plugins: pluginsPage() },
      });
    },
  });
  commands.register({
    id: 'file.exit',
    label: 'E&xit',
    enabled: () => false,
    run: () => undefined,
  });
  setupEdit(commands);
  setupPasteHistory(commands, platform);
  setupEditorActions(commands, menus, {
    format: tidySelected('format'),
    findUsages: navigation.fileUsages,
    // A terminal's own bar.
    find: {
      enabled: () => terminalIn(target()) !== undefined,
      run: () => {
        (terminalIn(target()) as TerminalView).find();
      },
    },
  });
  for (const id of ['undo', 'redo', 'cut', 'copy']) {
    menus.contribute({
      menu: 'main/edit',
      item: { command: `edit.${id}` },
      group: id === 'undo' || id === 'redo' ? 'a' : 'b',
    });
  }
  // IntelliJ's `PasteGroup`: Paste, Paste from History and Paste as Plain Text.
  menus.contribute({
    menu: 'main/edit',
    item: { submenu: 'main/edit/paste', label: 'Paste' },
    group: 'b',
  });
  for (const id of ['paste', 'pasteFromHistory', 'pastePlain']) {
    menus.contribute({ menu: 'main/edit/paste', item: { command: `edit.${id}` } });
  }
  // In IntelliJ's EditSmartGroup, after Find.
  for (const id of ['duplicate', 'sortLines', 'reverseLines']) {
    menus.contribute({ menu: 'main/edit', item: { command: `edit.${id}` }, group: 's' });
  }
  commands.register({
    id: 'view.mainMenu',
    label: 'Show Main &Menu',
    checked: () => menuVisible.get(),
    run: () => {
      menuVisible.set(!menuVisible.get());
    },
  });
  for (const tool of tools.windows.values()) {
    commands.register({
      id: `view.tool.${tool.id}`,
      label: tool.title,
      ...(tool.icon === undefined ? {} : { icon: tool.icon }),
      checked: () => tools.isVisible(tool.id),
      // IntelliJ's ActivateToolWindowAction: shown, its content taking the keyboard; hidden if it
      // has the keyboard already, the editor taking it back.
      run: () => {
        if (target()?.closest(`.cerebro-tool-window[data-id="${tool.id}"]`)) {
          tools.hide(tool.id);
          const group = ed()?.activeGroup;
          const tab = group?.tabs.find((t) => t.id === group.active);
          if (tab) navigation.open(tab);
        } else {
          tools.show(tool.id);
          void focusToolWindow(tool.id);
        }
      },
    });
    menus.contribute({ menu: 'main/view/tools', item: { command: `view.tool.${tool.id}` } });
    const key = TOOL_SHORTCUTS[tool.id];
    if (key) keymap.bindDefault(key, `view.tool.${tool.id}`);
  }
  // WebStorm's (Ctrl+Shift+F12, "Maximize editor pane"), and a double click on a tab.
  commands.register({
    id: 'view.hideToolWindows',
    label: 'Hide All Tool Windows',
    text: () => (tools.anyOpen ? 'Hide All Tool Windows' : 'Restore Tool Windows'),
    enabled: () => tools.canToggleAll,
    run: () => {
      // The editor takes the keyboard back from one hidden with it.
      const tab = target()?.closest('.cerebro-tool-window')
        ? ed()?.activeGroup.activeTab
        : undefined;
      tools.toggleAll();
      if (tab) navigation.open(tab);
    },
  });
  menus.contribute({
    menu: 'main/view/tools',
    item: { command: 'view.hideToolWindows' },
    group: 'z',
  });
  // Search Everywhere, and the commands that open it on one of its tabs, as IntelliJ's.
  /** The active environment's Recent Files, as results. */
  const recentItems = () => {
    const env = active();
    const tabs = navigation.recent();
    if (!env || !currentHost())
      return toItems(
        tabs.map((tab) => tab.id),
        (path) => {
          navigation.open(tabOf(path));
        },
      );
    const prefix = `${env.id}/`;
    return toItems(
      tabs.filter((tab) => tab.id.startsWith(prefix)).map((tab) => tab.id.slice(prefix.length)),
      (path) => {
        navigation.open({ id: `${prefix}${path}`, title: path.split('/').at(-1) as string });
      },
      (path) => `${prefix}${path}`,
    );
  };
  const everywhere = (tab: SearchTab, text?: string) => {
    refreshFiles();
    return searchEverywhere(
      {
        files: fileItems,
        others: otherItems,
        recent: recentItems,
        actions: actionItems,
        settings: (query) =>
          findSettings(settingsFor(active()?.id), query, (at) => {
            commands.execute('file.settings', at);
          }),
        open: navigation.openAt,
        toRight: () => ed()?.activateRight(),
      },
      tab,
      text,
    );
  };
  const entries: { id: string; label: string; tab: SearchTab; index?: boolean; icon?: string }[] = [
    { id: 'search.everywhere', label: '&Search Everywhere', tab: 'all', icon: 'search' },
    { id: 'class.goTo', label: 'Go to &Class', tab: 'classes', index: true },
    { id: 'file.goTo', label: '&Go to File', tab: 'files' },
    { id: 'symbol.goTo', label: 'Go to S&ymbol', tab: 'symbols', index: true },
    { id: 'action.find', label: 'Find &Action', tab: 'actions' },
  ];
  for (const entry of entries) {
    commands.register({
      id: entry.id,
      label: entry.label,
      dialog: true,
      ...(entry.icon === undefined ? {} : { icon: entry.icon }),
      // Classes and Symbols are the host's index's: the app's only.
      ...(entry.index ? { enabled: navigation.available } : {}),
      // Started with a text (Recent Files' typed, as IntelliJ's `PREDEFINED_TEXT`), or none.
      run: (context?: { text?: string }) => everywhere(entry.tab, context?.text),
    });
  }
  commands.register({
    id: 'help.about',
    label: '&About Cerebro IDE',
    dialog: true,
    run: () => {
      window.alert('Cerebro IDE: an IDE for inspecting code and managing AI agents’ work.');
    },
  });

  const main = (label: string, submenu: string, order: number) =>
    menus.contribute({ menu: 'main', item: { submenu, label }, order });
  main('&File', 'main/file', 1);
  main('&Edit', 'main/edit', 2);
  main('&View', 'main/view', 3);
  main('&Help', 'main/help', 9);
  const add = (menu: string, command: string, group: string) =>
    menus.contribute({ menu, item: { command }, group });
  add('main/file', 'file.new', 'a');
  add('main/file', 'file.newScratch', 'a');
  add('main/file', 'file.scratchFromSelection', 'a');
  add('main/file', 'file.open', 'a');
  if (window.cerebro) add('main/file', 'file.openFile', 'a');
  menus.contribute({
    menu: 'main/file',
    item: { submenu: 'main/file/recent', label: 'Open &Recent' },
    group: 'a',
  });
  add('main/file', 'file.closeTab', 'b');
  add('main/file', 'file.settings', 'c');
  add('main/file', 'file.exit', 'd');
  add('main/view', 'view.mainMenu', 'a');
  add('main/view', 'view.darkTheme', 'a');
  menus.contribute({
    menu: 'main/view',
    item: { submenu: 'main/view/tools', label: '&Tool Windows' },
    group: 'b',
  });
  add('main/help', 'help.about', 'a');

  menus.contribute({ menu: 'editor/tab', item: { command: 'editor.close' }, group: 'a-close' });
  menus.contribute({
    menu: 'editor/tab',
    item: { command: 'editor.closeOthers' },
    group: 'a-close',
  });
  for (const id of ['editor.closeLeft', 'editor.closeRight', 'editor.closeAll']) {
    menus.contribute({ menu: 'editor/tab', item: { command: id }, group: 'a-close' });
  }
  menus.contribute({
    menu: 'editor/tab',
    item: { command: 'editor.closeAllButKept' },
    group: 'a-close',
  });
  menus.contribute({ menu: 'editor/tab', item: { command: 'editor.keepOpen' }, group: 'a-pin' });
  menus.contribute({
    menu: 'editor/tab',
    item: { command: 'editor.reopenClosed' },
    group: 'f-reopen',
  });
  menus.contribute({
    menu: 'editor/tab',
    item: { submenu: 'editor/tab/split', label: '&Split' },
    group: 'b-split',
  });
  menus.contribute({
    menu: 'editor/tab',
    item: { submenu: 'editor/tab/copyPath', label: 'Copy Path/Reference…' },
    group: 'c-path',
  });
  // And in the Project view's, after where its Cut, Copy and Paste go (IntelliJ's
  // `CutCopyPasteGroup`).
  menus.contribute({
    menu: 'project/node',
    item: { submenu: 'editor/tab/copyPath', label: 'Copy Path/Reference…' },
    group: 'b-copy',
  });
  menus.contribute({
    menu: 'editor/tab/copyPath',
    item: { command: 'editor.copyPath' },
    group: 'a',
  });
  menus.contribute({
    menu: 'editor/tab/copyPath',
    item: { command: 'editor.copyFileName' },
    group: 'a',
  });
  menus.contribute({
    menu: 'editor/tab/copyPath',
    item: { command: 'editor.copyPathWithLineNumber' },
    group: 'b',
  });
  menus.contribute({
    menu: 'editor/tab/copyPath',
    item: { command: 'editor.copyContentRootPath' },
    group: 'b',
  });
  menus.contribute({ menu: 'main/file', item: { command: 'symbol.goTo' }, group: 'a' });

  keymap.bindDefault('Ctrl+F4', 'editor.close');
  keymap.bindDefault('Mod+Alt+N', 'file.new');
  keymap.bindDefault('Mod+Alt+S', 'file.settings');
  keymap.bindDefault('Shift Shift', 'search.everywhere');
  keymap.bindDefault('Mod+Shift+A', 'action.find');
  keymap.bindDefault('Mod+N', 'class.goTo');
  keymap.bindDefault('Mod+Alt+Shift+N', 'symbol.goTo');
  keymap.bindDefault('Mod+Z', 'edit.undo');
  keymap.bindDefault('Mod+Shift+Z', 'edit.redo');
  keymap.bindDefault('Mod+X', 'edit.cut');
  keymap.bindDefault('Mod+C', 'edit.copy');
  keymap.bindDefault('Mod+V', 'edit.paste');
  // Before Show Diff's Mod+D: in a code editor, its key, as IntelliJ's editor actions come first.
  keymap.bindDefault('Mod+D', 'edit.duplicate');
  keymap.bindDefault('Mod+Shift+N', 'file.goTo');
  keymap.bindDefault('Ctrl+K Ctrl+T', 'view.darkTheme');
  keymap.bindDefault('Ctrl+Shift+C', 'editor.copyPath');
  // The keymap chosen in Settings → Keymap, with the user's changes to it, as they change.
  effect(() => {
    const id = globalSettings.get('keymap') as string;
    keymap.setPreset(PRESETS.find((preset) => preset.id === id));
    keymap.setUser(userKeymaps.get()[id] ?? []);
    return undefined;
  });

  // Shortcuts act on the active tab. Keys an open menu handles never get here.
  const dispatcher = new KeyDispatcher(keymap, commands);
  // A modifier tapped twice on its own: IntelliJ's double Shift.
  const taps = new ModifierTaps();
  window.addEventListener('keyup', (event) => {
    const sequence = taps.keyup(event);
    if (sequence !== undefined) dispatcher.press(sequence);
  });
  // A text field's editing keys (Undo, Cut, Copy, Paste…) are the Edit commands', in any field, as
  // a field's own are in IntelliJ: before popups, dialogs and the find bar, which keep the app's
  // other shortcuts from their fields. On macOS a field has no editing keys of its own without an
  // Edit menu of Electron's roles, which the app doesn't have (Ido: Cmd+V didn't paste in the
  // search popup).
  window.addEventListener(
    'keydown',
    (event) => {
      const chord = chordFromEvent(event);
      if (chord === undefined || dispatcher.waiting || !isTextField(event.composedPath()[0])) {
        return;
      }
      const edit = keymap.commandsFor(chord).filter((id) => EDIT_COMMANDS.includes(id));
      if (edit.some((id) => commands.execute(id))) {
        event.preventDefault();
        event.stopPropagation();
        taps.reset();
      }
    },
    true,
  );
  window.addEventListener('keydown', (event) => {
    taps.keydown(event);
    const chord = chordFromEvent(event);
    if (chord === undefined) return;
    const active = ed()?.activeGroup;
    const context: TabContext | undefined =
      active?.active === undefined ? undefined : { group: active.id, tab: active.active };
    if (dispatcher.press(chord, context) !== 'unhandled') event.preventDefault();
  });
  // Leaving the window abandons a started sequence.
  window.addEventListener('blur', () => {
    taps.reset();
    dispatcher.cancel();
  });

  return { commands, menus, keymap, icon };
}
