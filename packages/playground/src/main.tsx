import { onCleanup, render } from '@cerebro-ide/jsx';
import { PluginRegistry, ViewRegistry } from '@cerebro-ide/plugin-api';
import { inChosen } from './chosen-encodings.js';
import { installAppScrollbars } from './scrollbars.js';
import { notesPlugin } from './notes-plugin.js';
import { prettierPlugin } from './prettier-plugin.js';
import { lintersIn, setupLinters } from './linters.js';
import { setupActionsOnSave } from './tidy.js';
import { formatSelected, setupTidyFiles, tidyingFiles, tidySelected } from './tidy-files.js';
import { addDiskPlugins, addPlugins } from './plugins-page.js';
import { target, type EditorPopup } from './edit.js';
import { PluginView } from './plugin-view.js';
import {
  type ChangePlaces,
  type Environment,
  Layout,
  type NavigationHistory,
  type Tab,
  type ToolWindow,
  type ToolWindowSpec,
} from '@cerebro-ide/layout';
import '@cerebro-ide/theme/fonts.css';
import '@cerebro-ide/theme/themes.css';
import '@cerebro-ide/theme/base.css';
import {
  EditorAreaView,
  EnvironmentEditors,
  EnvironmentTabs,
  ShellLayout,
  ToolTabs,
} from '@cerebro-ide/ui-layout';
import './bridge.js';
import { MenuBar, openContextMenu, syncNativeMenu } from '@cerebro-ide/ui-menu';
import '@cerebro-ide/ui-menu/styles.css';
import '@cerebro-ide/ui-dialog/styles.css';
import '@cerebro-ide/ui-popup/styles.css';
import '@cerebro-ide/ui-settings/styles.css';
import '@cerebro-ide/ui-keymap/styles.css';
import '@cerebro-ide/ui-tooltip/styles.css';
import { tooltip } from '@cerebro-ide/ui-tooltip';
import '@cerebro-ide/ui-scrollbar/styles.css';
import { StatusBar, StatusBarView, type Progress } from '@cerebro-ide/ui-statusbar';
import '@cerebro-ide/ui-statusbar/styles.css';
import {
  NotificationBalloons,
  NotificationsTimeline,
  type OpenNotificationMenu,
} from '@cerebro-ide/ui-notifications';
import '@cerebro-ide/ui-notifications/styles.css';
import {
  notifications,
  notificationsOf,
  openNotificationMenu,
  setupNotifications,
} from './notifications.js';
import '@cerebro-ide/ui-tree/styles.css';
import '@cerebro-ide/ui-editor/styles.css';
import {
  CodeEditor,
  fileIn,
  formatIn,
  formatLineColumn,
  indentText,
  languageName,
  parseLineColumn,
  positionText,
  reindentIn,
  selectionIn,
  showHintIn,
  type AskFormat,
  type CompletionItem,
  type DiffNavigation,
  type EditorDocument,
  type FileFormat,
  type Indent,
  type InlayKind,
  type LineSeparator,
  type Mark,
  type SoFar,
  type Place,
} from '@cerebro-ide/ui-editor';
import {
  alwaysSelectOpened,
  projectNode,
  projectTarget,
  ProjectTree,
  selectInTree,
  setupOpenInRightSplit,
  setupProjectOptions,
  type FileNode,
} from './project.js';
import { fileStatusClass } from './file-status.js';
import {
  askProblems,
  hasErrors,
  ProblemsTabs,
  ProblemsView,
  setupProblems,
  showProblemsTab,
} from './problems.js';
import { setupProjectErrors } from './project-errors.js';
import { fileManagerLabel, fileManagerName, setupSelectIn } from './select-in.js';
import { CommitTabs, CommitWindow, setupShelf, showCommitTab } from './shelf.js';
import { fetchingRemote, pushing, setupPush } from './push.js';
import { setupUpdate, updating } from './update.js';
import { fetching, pullingFrom, setupFetchPull } from './fetch-pull.js';
import { setupFontSize } from './font-size.js';
import { setupGenerate } from './generate.js';
import { setupOptimizeImports } from './optimize-imports.js';
import { activity, lastWords, notifySystem, setupAtWork, showAtWork } from './at-work.js';
import { annotationFor, setupBlame, type AnnotationActions } from './blame.js';
import { annotatingDiff, setupAnnotateDiff } from './annotate-diff.js';
import { looksOf, setupActiveEditor } from './active-editor.js';
import { setupAnnotateFile } from './annotate-file.js';
import { setupConflicts } from './conflicts.js';
import { setupMergeRebase } from './merge-rebase.js';
import { setupInteractiveRebase } from './interactive-rebase.js';
import { setupRebase } from './rebase.js';
import { setupBranches } from './branches.js';
import { AllDiffs } from './all-diffs.js';
import { CompareBranches, compareRefs, setupCompare } from './compare-branches.js';
import { DiffWithWorkingTree, setupDiffWithWorkingTree } from './diff-with-working-tree.js';
import { setupTag } from './tag.js';
import { resetting, setupReset } from './reset.js';
import { setupCommitEditing } from './commit-editing.js';
import { setupApplyChanges } from './apply-changes.js';
import { setupOpenOnGitHub } from './open-on-github.js';
import { setupRemotes } from './remotes.js';
import { stateOf, watchState } from './repository-state.js';
import { setupHistory } from './history.js';
import { setupEditorGitMenu } from './editor-git-menu.js';
import { encodingName, moveEncodings } from './chosen-encodings.js';
import { setupEncodings } from './encodings.js';
import { setupNewFile } from './new-file.js';
import { setupScratches } from './scratches.js';
import { setupDelete } from './delete-file.js';
import { setupNpmInstall } from './npm-install.js';
import { scriptMarks, setupNpmScripts } from './npm-scripts.js';
import { NpmView, setupNpmWindow } from './npm-window.js';
import { runsOf, setupTestResults } from './test-results.js';
import { coverageOf, setupTestCoverage } from './test-coverage.js';
import { setupTestRuns } from './test-runs.js';
import { setupTestsWindow, TestsView } from './tests-window.js';
import { setupLastRun } from './last-run.js';
import { onMoved, setupRenameFile } from './rename-file.js';
import { committedOf, committedText } from './committed.js';
import { commitOf } from './committing.js';
import { setupCompareFiles } from './compare-files.js';
import { setupGoToTest } from './go-to-test.js';
import { setupRelatedFiles } from './related-files.js';
import { setupFileClipboard } from './file-clipboard.js';
import {
  OPTIONS_MENU as STRUCTURE_OPTIONS,
  setupStructureView,
  StructureView,
  VIEW_MENU as STRUCTURE_VIEW,
} from './structure-view.js';
import { currentBranch } from './git-fields.js';
import { setupLog, showHistory, showInLog } from './git-log.js';
import { acceptWord, misspelledIn, sayRefused, setupSpelling, typoActions } from './spelling.js';
import { todosFound } from './todo-words.js';
import { setupTodos, TODO_FILTER, TodoTabs, TodoView } from './todo.js';
import { GitTabs, GitWindow, setupFileHistory } from './file-history.js';
import { setupSelectionHistory } from './selection-history.js';
import { setupAffectedFiles } from './affected-files.js';
import {
  BREADCRUMBS_MENU,
  breadcrumbsPlace,
  foldedFirst,
  INLAY_MENU,
  inlaysExcluded,
  inlaysShown,
  setupEditorAppearance,
  STICKY_MENU,
  type HintPointed,
  VISION_MENU,
  visionShown,
} from './editor-appearance.js';
import { setupRecentLocations } from './recent-locations.js';
import { setupSwitcher } from './switcher.js';
import {
  AgentChangesView,
  commitTarget,
  fileTab,
  tabIcon,
  tabPath,
  sessionRange,
  setupChanges,
  watchChanges,
  showTurn,
} from './changes.js';
import {
  allDiffsOf,
  allDiffsTab,
  boardTab,
  diffPath,
  diffRange,
  diffTab,
  isBlankDiff,
  isBoard,
  revisionOf,
  type Range,
} from './tab-ids.js';
import { BlankDiff } from './blank-diff.js';
import { Board, setupBoard } from './board.js';
import { RepositoryVersion } from './repository-version.js';
import { setupCredentials } from './credentials.js';
import { terminalLink, type FilePlace } from './links.js';
import { setupStackTrace, StackTraceView } from './stack-trace.js';
import { ChatView, chooseView, showChat, showTerminal, viewOf } from './chat.js';
import { agentLabels, agentSessions, sessionOf, type SessionGroup } from './agents.js';
import { formattedPaste, onPaste, onReformat } from './reformatters.js';
import { setupQuickSwitch } from './quick-switch.js';
import { barHidden, editorFontSize, editorOnly, setupViewing } from './viewing.js';
import { setupEditorTabs, shownTip, shownTitle, tabStyle } from './editor-tabs.js';
import { sessionHistory, showPast, showPrompt } from './session-history.js';
import {
  AgentBadge,
  AgentSessions,
  followSession,
  placeInTab,
  renameSession,
  GROUP_MENU,
  SESSION_MENU,
  activeGroups,
  SESSIONS_VIEW,
  addGroup,
  groupNamed,
  removeGroup,
  renameGroup,
  selectedGroup,
  setSessionGroup,
  byStatus,
  toggleByStatus,
  sessionsRead,
  sessionTab,
  setupFollow,
  setupSessions,
  toggleFollow,
  TaskCount,
  tabTitle,
  type SessionTabShows,
  unseen,
} from './sessions.js';
import {
  carets,
  focusing,
  changePlaces,
  history,
  recentTabs,
  reveals,
  selections,
  setupNavigation,
  tops,
  type Asked,
} from './navigation.js';
import { changesIn, setupServerChanges } from './server-changes.js';
import { progress, setupIndexing } from './indexing.js';
import { setupInspectCode } from './inspect-code.js';
import { MainToolbar, ToolbarButton, ToolbarDropdown } from '@cerebro-ide/ui-toolbar';
import '@cerebro-ide/ui-toolbar/styles.css';
import '@cerebro-ide/ui-image/styles.css';
import {
  diffsInTabs,
  FileDiff,
  otherFile,
  serverAsks,
  setupDiffViewer,
  sidesSwapped,
  sideTitles,
  type AskedAt,
  type DiffSides,
  type DiffViewerProps,
} from './diff-viewer.js';
import { ImageTab, isImage, isSvg, RepositoryImage, setupImages, SvgEditor } from './images.js';
import {
  active,
  activeProject,
  currentHost,
  existingWorktree,
  firstWorktree,
  hostFor,
  loadProject,
  projectOf,
  projects,
  seedFiles,
  setupEnvironments,
  gitRepository,
  useProjects,
  workspace,
  worktreeHolding,
  type Host,
  type ProjectState,
} from './environments.js';
import { openMenu } from '@cerebro-ide/ui-menu';
import { openDialog, prompt } from '@cerebro-ide/ui-dialog';
import { fuzzyFilter, openPicker } from '@cerebro-ide/ui-popup';
import { computed, effect, ObservableMap, signal, untracked } from '@cerebro-ide/reactive';
import { FilePlaces } from './file-places.js';
import { restoreLayout, saveLayout } from './persist.js';
import { applyTheme, followCompact } from './theme.js';
import {
  documentFor,
  documentRead,
  onBeforeSave,
  reloadAll,
  reloadOpen,
  saveAll,
  saveFiles,
  setupSaving,
} from './documents.js';
import { resolveConflict } from './conflict.js';
import { findInFiles } from './find.js';
import {
  FIND_TAB_MENU,
  FindTabs,
  FIND_GROUP_BY,
  FindView,
  setupFindWindow,
  showOccurrences,
  type Occurrences,
} from './find-window.js';
import {
  bookmarkAt,
  bookmarkMarks,
  bookmarksOf,
  BookmarksView,
  setupBookmarksView,
  type BookmarkRowContext,
  bookmarkWith,
  chooseMnemonic,
  goToMnemonic,
  mnemonicChoice,
  MNEMONICS,
  moveBookmarkedFiles,
  moveBookmarks,
  nextBookmark,
  removeMnemonic,
  renameBookmark,
  rewriteAsked,
  showBookmarks,
  toggleBookmark,
  toggleMnemonic,
  type Bookmark,
  type BookmarkPlace,
  type LineBookmark,
} from './bookmarks.js';
import { fileNotes, moveNotedFiles } from './review-notes.js';
import { followNotes, ReviewView, setupReview } from './review.js';
import { DocumentationWindow } from './documentation-window.js';
import { HierarchyView, setupCallHierarchy, showHierarchy } from './hierarchy.js';
import { setupOccurrences } from './occurrences.js';
import {
  closeProject,
  openProject,
  projectAdded,
  projectRemoved,
  setActiveProject,
  setupProjects,
  windowProjects,
} from './projects.js';
import type { DiffAnnotationDoes, DiffSpec, RecentProject } from './bridge.js';
import {
  globalSettings,
  lineSeparatorFor,
  registry as settingsRegistry,
  codeStylePage,
  change as changeSetting,
  settingsFor,
  pairsTyped,
  stickyLinesMost,
  type VisionKind,
} from './settings.js';
import {
  askedTabSize,
  askEditorConfig,
  editorConfig,
  indentFor,
  indentSaid,
  setupEditorConfig,
  tabSizeFor,
  type EditorConfig,
} from './editor-config.js';
import {
  chordFromEvent,
  formatSequence,
  MouseDispatcher,
  type CommandSpec,
} from '@cerebro-ide/commands';
import type { Settings } from '@cerebro-ide/settings';
import { dark, menuVisible, setupCommands, type TabContext } from './commands.js';
import '@cerebro-ide/ui-layout/styles.css';
import { icon, letterIcon } from './icons.js';
import { browse, isMarkdown, MarkdownEditor } from './markdown.js';
import { isPreviewedTab, previewActions, setupPreviews } from './previewed-editor.js';
import { pointedAt } from './editor-actions.js';
import { EDITOR_ACTIONS, editorKeys, editorMouse } from './keymaps.js';
import {
  endSession,
  sessionRunning,
  sendPrompt,
  sessionTerminal,
  setLastShellClosed,
  setTerminalKeys,
  setTerminalLinks,
  setTerminalMenu,
  shellsFor,
  terminalTarget,
  tellName,
} from './terminals.js';
import { terminalIn, type TerminalView } from '@cerebro-ide/ui-terminal';
import '@cerebro-ide/ui-terminal/styles.css';
import './playground.css';

// In the desktop app the toolbar is the title bar: tag the page so its CSS leaves room for the
// window controls.
if (window.cerebro?.app) {
  document.documentElement.classList.add(
    'cerebro-app',
    `cerebro-platform-${window.cerebro.platform}`,
  );
}

// In the desktop app, each project's host lists its real worktrees; a folder that isn't a git
// repository is one environment. Without the hosts (in a browser), the samples stay.
const initial = windowProjects();
/** A project's host, through the app. */
const hostOf = (path: string): Host => ({
  request: (method, params) =>
    (window.cerebro as NonNullable<Window['cerebro']>).host.request(path, method, params),
});
if (window.cerebro && initial.length > 0) {
  useProjects(await Promise.all(initial.map((p) => loadProject(p, hostOf(p.path)))));
}

const layout = new Layout();

const windows: ToolWindowSpec[] = [
  { id: 'project', title: 'Project', anchor: 'left', icon: 'folder' },
  { id: 'commit', title: 'Commit', anchor: 'left', icon: 'commit' },
  { id: 'agentChanges', title: 'Agent Changes', anchor: 'left', icon: 'agent' },
  { id: 'review', title: 'Review', anchor: 'left', icon: 'review' },
  { id: 'agentSessions', title: 'Agent Sessions', anchor: 'left', icon: 'agent' },
  { id: 'structure', title: 'Structure', anchor: 'left', slot: 'secondary', icon: 'structure' },
  { id: 'bookmarks', title: 'Bookmarks', anchor: 'left', slot: 'secondary', icon: 'bookmark' },
  { id: 'terminal', title: 'Terminal', anchor: 'bottom', icon: 'terminal' },
  { id: 'problems', title: 'Problems', anchor: 'bottom', icon: 'problems' },
  { id: 'todo', title: 'TODO', anchor: 'bottom', icon: 'todo' },
  { id: 'git', title: 'Git', anchor: 'bottom', icon: 'git' },
  { id: 'notifications', title: 'Notifications', anchor: 'right', icon: 'bell' },
  { id: 'database', title: 'Database', anchor: 'right', icon: 'database' },
  { id: 'services', title: 'Services', anchor: 'bottom', slot: 'secondary', icon: 'services' },
];
for (const spec of windows) layout.toolWindows.register(spec);
// Notifications, as IntelliJ's: the stripe button shows a dot while some weren't seen, and they're
// seen once the window was shown and hides again.
const notificationsWindow = layout.toolWindows.windows.get('notifications') as ToolWindow;
effect(() => {
  notificationsWindow.icon = notifications.unread.get().length > 0 ? 'bellNew' : 'bell';
  return undefined;
});
let notificationsShown = false;
effect(() => {
  const shown = layout.toolWindows.isVisible('notifications');
  if (notificationsShown && !shown) {
    untracked(() => {
      notifications.markAllRead();
    });
  }
  notificationsShown = shown;
  return undefined;
});
layout.toolWindows.show('project');
layout.toolWindows.show('terminal');
// Closing the last terminal hides the Terminal tool window, as IntelliJ's.
setLastShellClosed(() => {
  layout.toolWindows.hide('terminal');
});

const FILES = [
  'README.md',
  'package.json',
  'src/main.ts',
  'src/layout.ts',
  'src/shell.tsx',
  'src/editor.tsx',
  'src/styles.css',
];

const tabOf = (path: string) => ({ id: path, title: path.split('/').at(-1) as string });

/** The active project: a window always has one, the samples or its own. */
const shownProject = () => activeProject() as ProjectState;

/** The active environment's editor area, if an environment is open. */
const editor = () => active()?.editor;

/**
 * Opens a tab in the active environment; in the desktop app a diff opens in a window of its own,
 * as IntelliJ's (Ido: "new window instead of as a tab"), unless chosen to open as a tab.
 */
function openTab(
  tab: Tab,
  chain?: readonly string[],
  line?: number,
  asTab: boolean = diffsInTabs(),
): void {
  const path = diffPath(tab.id);
  const env = active()?.id;
  if (path === undefined || !window.cerebro || env === undefined || asTab) {
    // Taken as the tab's diff or file is made: Show Diff runs from the file's tab, so the diff's
    // isn't the one showing, and is made as it's opened, or made again in its place if it's open
    // already (a tab keeps what it shows while it's open).
    if (line !== undefined) {
      tabLines.set(tab.id, line);
      if (editor()?.groups.some((group) => group.tabs.some((t) => t.id === tab.id))) {
        editor()?.replaceTab(tab.id, { ...tab });
      }
    }
    editor()?.open(tab);
    return;
  }
  const range = diffRange(tab.id);
  const project = shownProject().path;
  void window.cerebro.diff.open({
    project,
    env,
    path,
    ...(range ? { range } : {}),
    ...(range && range.to === undefined ? { branch: currentBranch(env) } : {}),
    ...(chain && chain.length > 1 ? { chain: [...chain] } : {}),
    ...(line === undefined ? {} : { line }),
  });
}

/** Opens a tab from a dialog: a diff in its own window always, as a tab would be behind the dialog. */
const openOverDialog = (tab: Tab, chain?: readonly string[]) => {
  openTab(tab, chain, undefined, false);
};

/** The line the gutter's menu was last opened on, as its editor said, until the menu's opened. */
let gutterLine: number | undefined;

/**
 * An editor's context menu: the sticky lines' or the breadcrumbs', on them; the gutter's, for its tab's file and the line it's opened on (never
 * empty: Annotate, or the bookmarks'); else the text's, where the editor has one.
 */
function editorMenu(event: MouseEvent, file: string, content: string | undefined): void {
  const line = gutterLine;
  gutterLine = undefined;
  // An annotation's own menu opened.
  if (event.defaultPrevented) return;
  const within = (name: string) =>
    event.composedPath().some((e) => e instanceof Element && e.classList.contains(name));
  for (const [name, menu] of [
    ['cerebro-sticky', STICKY_MENU],
    ['cerebro-breadcrumbs', BREADCRUMBS_MENU],
  ] as const) {
    if (!within(name)) continue;
    openContextMenu(services, menu, event);
    return;
  }
  const on = (selector: string) =>
    event
      .composedPath()
      .find((e): e is HTMLElement => e instanceof HTMLElement && e.matches(selector))?.dataset;
  const hint = on('.cerebro-inlay');
  const inlay = hint?.['kind'] as InlayKind | undefined;
  const vision = on('.cerebro-vision__entry')?.['entry'] as VisionKind | undefined;
  if (inlay || vision) {
    const pointed: HintPointed = {
      shownBy: inlay ? `editor.inlays.${inlay}` : `editor.codeVision.${vision as VisionKind}`,
      called: hint?.['called'],
    };
    openContextMenu(services, inlay ? INLAY_MENU : VISION_MENU, event, pointed);
    return;
  }
  const inGutter = within('cm-gutters');
  if (!inGutter && content !== undefined) {
    // The editor put the caret where it was pressed, unless that was in the selection.
    const pressed = event.composedPath()[0];
    const inSelection = pressed instanceof Element && selectionIn(pressed);
    const popup: EditorPopup = { editorPopup: true, inSelection };
    openContextMenu(services, content, event, popup);
  } else if (inGutter) openContextMenu(services, 'editor/gutter', event, { file, line });
  else event.preventDefault();
}

/**
 * The line a tab opened at a line starts at, until it's made: a diff's (Show Diff's), or a
 * repository version's (Annotate Revision's).
 */
const tabLines = new Map<string, number>();

// Navigation by name, through the host's index; Search Everywhere's commands open places with it.
const navigation = setupNavigation(editor);

/**
 * Shows a session in its tab, kept open when switching (decision "Agent sessions"): the active
 * environment's, which runs it if it isn't running.
 */
function openSession(id: string): void {
  const tab = sessionTab(id);
  navigation.open(tab);
  // There's one: New Session needs it, and the list is of its project's sessions.
  workspace.keep(tab, (active() as Environment).id);
}

/**
 * Goes to a session of any of the window's projects: its project shows, then its tab.
 */
function goToSession(id: string): void {
  const project = agentSessions.get(id)?.project;
  if (project !== undefined && project !== activeProject()?.path) environments.showProject(project);
  openSession(id);
}

const services = setupCommands(editor, layout.toolWindows, FILES, tabOf, {
  openAt: navigation.openAt,
  open: navigation.open,
  recent: () => recentTabs()?.tabs ?? [],
  available: navigation.available,
  fileUsages: {
    enabled: (context) => usagesTarget(context) !== undefined,
    run: (context) => void findFileUsages(usagesTarget(context) as FileNode),
  },
});
/**
 * Closes the active project: its tabs, then its host. The window's last closes the window, which
 * saves the files first.
 */
async function closeActiveProject(): Promise<void> {
  const project = shownProject();
  if (projects.get().length > 1) {
    await saveAll().catch(reportSaving);
    environments.removeProject(project.path);
    projectRemoved(project.path);
  }
  await closeProject(project.path);
}
await setupProjects(services.commands, services.menus, closeActiveProject);
setupLog(services, () => {
  layout.toolWindows.show('git');
});
setupFileHistory(services, () => {
  layout.toolWindows.show('git');
});
setupImages(services);
setupPreviews(services.commands, () => editor()?.activeGroup.active);
// In the app, Show Diff in Separate Window from a diff tab: every diff tab closes, and opens in a
// window, as IntelliJ's `reopenDiffEditorsForFiles` moves every diff open; the one it was chosen
// in last, so its window is the one in front.
setupDiffViewer(
  services,
  undefined,
  window.cerebro && {
    to: 'window',
    // A tab's diff, not Local History's.
    // Nor every file's in one tab.
    moves: (button) =>
      button instanceof Element &&
      !!button.closest('.cerebro-editor-group') &&
      !button.closest('.playground-all-diffs'),
    move: (button) => {
      const group = (button as Element).closest<HTMLElement>(
        '.cerebro-editor-group',
      ) as HTMLElement;
      const id = group.dataset['group'] as string;
      const area = editor() as NonNullable<ReturnType<typeof editor>>;
      const chosen = area.group(id).activeTab as Tab;
      const others = area.groups.flatMap((g) =>
        g.tabs
          .filter((tab) => tab !== chosen && diffPath(tab.id) !== undefined)
          .map((tab) => ({ group: g.id, tab })),
      );
      for (const { group: from, tab } of [...others, { group: id, tab: chosen }]) {
        area.close(from, tab.id);
        openTab(tab);
      }
    },
  },
);
setupChanges(services, {
  open: openTab,
  activeTab: () => editor()?.activeGroup.active,
  show: () => {
    showCommitTab();
    layout.toolWindows.show('commit');
  },
  openAt: navigation.openAt,
  showHistory,
  showOccurrences: (found) => {
    inFindWindow(found, true);
  },
  tests: {
    run: (worktree, paths) => runPackage(worktree, paths),
    show: () => {
      layout.toolWindows.show('tests');
    },
  },
});
setupShelf(services, {
  open: openTab,
  openOver: openOverDialog,
  show: () => {
    layout.toolWindows.show('commit');
  },
});
setupPush(services, openOverDialog);
setupUpdate(services);
setupFetchPull(services);
setupFontSize(services.commands);
// In the Code menu after Reformat Code, as IntelliJ's `CodeFormatGroup`.
services.menus.contribute({
  menu: 'main/code',
  item: { command: 'code.optimizeImports' },
  group: 'c',
  order: 1,
});
setupOptimizeImports(
  services.commands,
  async (path) =>
    navigation.organizeImports({
      path,
      // Shown in the editor, so read.
      text: ((await documentFor(path)) as EditorDocument).text.peek().toString(),
    }),
  tidySelected('imports'),
);
setupTidyFiles(services);
setupGenerate(
  services,
  (method, params) => navigation.generating(method, params),
  (path) => {
    const { tabs, size } = (indents.get(path) as { indent: Indent }).indent;
    return tabs ? '\t' : ' '.repeat(size);
  },
);
setupConflicts(services);
setupMergeRebase(services);
setupRebase(services);
setupInteractiveRebase(services, openOverDialog);
setupTag(services);
setupReset(services);
setupCommitEditing(services);
setupApplyChanges(services);
setupOpenOnGitHub(services, { activeTab: () => editor()?.activeGroup.active });
setupRemotes(services);
watchState();
watchChanges();
setupHistory(services, { activeTab: () => editor()?.activeGroup.active });
setupCompareFiles(services, {
  activeTab: () => editor()?.activeGroup.active,
  open: openTab,
  replace: (id, tab) => {
    editor()?.replaceTab(id, tab);
  },
});
setupDelete(services, {
  reload: reloadAll,
  usages: navigation.fileUsages,
  show: (found) => {
    inFindWindow(found, false);
  },
});
setupRenameFile(services, { editor });
setupFileClipboard(services, {
  open: (tab) => {
    navigation.open(tab);
  },
  editor,
});
setupNewFile(services, {
  activeTab: () => editor()?.activeGroup.active,
  open: (tab) => {
    navigation.open(tab);
  },
});
setupScratches(services, { open: navigation.open });
setupOpenInRightSplit(services, editor, navigation.open);
setupEditorTabs(services);
setupViewing(services, layout.toolWindows);
// In the window's middle, by the top, as the app's other popups.
setupQuickSwitch(services, () => ({ x: innerWidth / 2 - 100, y: innerHeight / 4 }));
setupEditorGitMenu(services.menus, () => {
  const env = active();
  return env !== undefined && hostFor(env.id) !== undefined && gitRepository.get();
});
setupActiveEditor(services, () => editor()?.activeGroup.active);
setupAnnotateFile(services, {
  activeTab: () => editor()?.activeGroup.active,
  open: (tab) => {
    openTab(tab);
  },
});
const annotationActions: AnnotationActions = {
  open: (tab, line) => {
    openTab(tab, undefined, line);
  },
  showInLog: (hash, path) => {
    layout.toolWindows.show('git');
    showInLog(hash, path);
  },
  showHistory,
  showTurn: (worktree, turn) => {
    layout.toolWindows.show('agentChanges');
    void showTurn(worktree, turn);
  },
  openSession: (worktree, turn) =>
    showPrompt(projectOf(worktree) as ProjectState, turn, goToSession),
  failed: (message) => {
    notificationsOf('git').notify({
      title: 'Cannot load annotations',
      content: message,
      type: 'error',
    });
  },
};
setupBlame(services, { host: hostFor, ...annotationActions });
setupAnnotateDiff(services);
/** Goes from a word in a diff, or finds its usages. */
const navigateFrom = (action: DiffNavigation, name: string, asked: AskedAt) =>
  void (action === 'findUsages' ? findUsages(name, asked) : navigation[action](name, asked));
/** Renames what's declared at a place in a diff, whose name has a typo. */
const renameTypo = (asked: AskedAt, name: string) =>
  void navigation.rename(asked, name).then(sayRefused);
/** What a diff window does here: its annotations' actions, its navigation, and a typo's. */
const diffWindowActions = {
  ...annotationActions,
  navigate: navigateFrom,
  renameTypo,
  acceptWord,
};
/** Those that show nothing of its worktree. */
const QUIET = ['failed', 'acceptWord'];
// In its worktree, if still open.
window.cerebro?.diff.onAnnotation((does) => {
  const { env, action, given } = does as DiffAnnotationDoes;
  if (!workspace.open.some((e) => e.id === env)) return;
  if (!QUIET.includes(action)) workspace.activate(env);
  const run = diffWindowActions[action as keyof typeof diffWindowActions] as (
    ...given: unknown[]
  ) => void;
  run(...given);
});
setupSelectionHistory(services, {
  open: (tab) => {
    openTab(tab);
  },
  showInLog: (hash, path) => {
    layout.toolWindows.show('git');
    showInLog(hash, path);
  },
});
setupAffectedFiles(services, openOverDialog);
setupEditorAppearance(services);
/** Opens a file at a place with its editor focused: from a list, as IntelliJ's Jump to Source. */
const jumpTo = (at: { path: string; line: number; column: number }) => {
  navigation.openAt(at);
  focusing.set(at.path, {});
};
setupNotifications(services);
setupProblems(services, { openAt: jumpTo });
// Show Diff in Editor Tab from a diff window: its diff as a tab of its worktree, if still open.
window.cerebro?.diff.onTab((spec) => {
  const { env, path, range } = spec as DiffSpec;
  if (!workspace.open.some((e) => e.id === env)) return;
  workspace.activate(env);
  editor()?.open(diffTab(path, range));
});
// A diff window's file as it is: this window's document, as IntelliJ's one document per file. Its
// text is told to the diff windows as it changes (null if it can't be read), and edited from them.
const told = new Set<string>();
window.cerebro?.diff.onDocumentAsked((path, text) => {
  const file = path as string;
  void documentFor(file).then((doc) => {
    const app = window.cerebro as NonNullable<Window['cerebro']>;
    if ('error' in doc) {
      void app.diff.documentText(file, null);
      return;
    }
    if (typeof text === 'string') doc.replace(text);
    // Asked again (another diff window): told as it is.
    else if (told.has(file)) void app.diff.documentText(file, doc.text.peek().toString());
    if (told.has(file)) return;
    told.add(file);
    effect(() => {
      void app.diff.documentText(file, doc.text.get().toString());
      return undefined;
    });
  });
});
// Jump to Source from a diff window: the file, if it's still there, where its caret was.
window.cerebro?.diff.onJump((at) => {
  const { env, path, line, column } = at as {
    env: string;
    path: string;
    line: number;
    column: number;
  };
  const file = `${env}/${path}`;
  void hostFor(env)
    ?.request('fs.exists', { path: file })
    .then((exists) => {
      if (exists) jumpTo({ path: file, line, column });
    });
});

/** Opens a file a link names at its place, in its own worktree, which may not be the one shown. */
function openLinked(at: FilePlace): void {
  const worktree = worktreeHolding(at.path);
  if (worktree === undefined) return;
  environments.open(worktree);
  navigation.openAt(at);
}

/** Shows a folder a link names in its worktree's Project view, as WebStorm does (a claim). */
function showLinkedFolder(path: string): void {
  environments.open(worktreeHolding(path) as string);
  layout.toolWindows.show('project');
  void selectInTree(path, FILES);
}

setTerminalLinks((folder, address) => terminalLink(folder, address, openLinked, showLinkedFolder));

// A terminal's context menu, as WebStorm's (from memory, a claim).
setTerminalMenu((event) => {
  openContextMenu(services, 'terminal/content', event);
});
services.commands.register({
  id: 'terminal.clearBuffer',
  label: 'Clear Buffer',
  enabled: () => terminalIn(target()) !== undefined,
  run: () => {
    (terminalIn(target()) as TerminalView).clear();
  },
});
for (const [group, command] of [
  ['a', 'edit.copy'],
  ['a', 'edit.paste'],
  ['b', EDITOR_ACTIONS.find],
  ['c', 'terminal.clearBuffer'],
] as const) {
  services.menus.contribute({ menu: 'terminal/content', item: { command }, group });
}

// Terminals let the app's shortcuts through, except plain Ctrl+key, which programs use (Ctrl+C).
setTerminalKeys((event) => {
  const keymap = services.keymap;
  const chord = chordFromEvent(event);
  if (chord === undefined) return false;
  const bare = event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
  const commands = keymap.commandsFor(chord);
  // But for Find's, in a shell no program has the screen of: WebStorm's (from memory, a claim).
  if (bare && keymap.platform !== 'mac') {
    const terminal = terminalIn(event.target as Element) as TerminalView;
    return commands.includes(EDITOR_ACTIONS.find) && !terminal.isAgent && !terminal.fullScreen;
  }
  return commands.length > 0 || keymap.isPrefix(chord);
});

/** The file of the editor that has the focus, or had it before a menu took it: IntelliJ's EDITOR. */
function focusedFile(): string | undefined {
  const at = target();
  return at && fileIn(at);
}
// Plugins: the sample Notes plugin, and Prettier, added as any plugin would be; Settings → Plugins
// turns them off. They reach the editor that has the focus (or had it before a menu took it), and
// a file's settings and host.
const views = new ViewRegistry(layout.toolWindows);
const plugins = new PluginRegistry({
  commands: services.commands,
  menus: services.menus,
  keymap: services.keymap,
  views,
  settings: settingsRegistry,
  settingsOf: (path) => settingsFor(worktreeHolding(path)),
  hostOf: hostFor,
  editors: {
    focused: focusedFile,
    // Run only while `focused` is a file: the command is enabled by it.
    format: (formatter, words) => {
      const at = target() as Element;
      formatIn(
        at,
        async (range) => {
          const path = fileIn(at) as string;
          // Shown in the editor, so read.
          const text = ((await documentFor(path)) as EditorDocument).text.peek();
          const offset = (place: Place) => text.line(place.line + 1).from + place.column;
          return formatter({
            path,
            text: text.toString(),
            ...(range ? { range: { from: offset(range.from), to: offset(range.to) } } : {}),
          });
        },
        words,
      );
    },
    beforeSave: (hook) => ({ dispose: onBeforeSave(hook) }),
    onReformat: (reformat) => ({ dispose: onReformat(reformat) }),
    onPaste: (format, name) => ({ dispose: onPaste(format, name) }),
  },
  selectedFiles: {
    any: () => tidySelected('format').enabled(undefined),
    format: (formatter, name) => {
      formatSelected(formatter, name).run(undefined);
    },
  },
});
// Before the plugins' own: Prettier, where it runs on save too, has the last word.
setupActionsOnSave();
setupLinters(services, () => activeFile()?.id);
await addPlugins(plugins, [notesPlugin, prettierPlugin]);
await addDiskPlugins();

// Find in Files and Replace in Files, through the host: Edit → Find, as IntelliJ's. What's found
// can go to the Find tool window, which appears the first time, as IntelliJ's.
setupFindWindow(services);
setupTodos(services);
const inFindWindow = (occurrences: Occurrences, newTab: boolean) => {
  if (!layout.toolWindows.windows.has('find')) {
    layout.toolWindows.register({ id: 'find', title: 'Find', anchor: 'bottom', icon: 'search' });
  }
  showOccurrences(occurrences, newTab);
  layout.toolWindows.show('find');
};
setupStackTrace(services, () => {
  if (!layout.toolWindows.windows.has('stackTrace')) {
    const place = { anchor: 'bottom', icon: 'stackTrace' } as const;
    layout.toolWindows.register({ id: 'stackTrace', title: 'Stack Trace', ...place });
  }
  layout.toolWindows.show('stackTrace');
});
setupInspectCode(services, (found) => {
  inFindWindow(found, false);
});
setupProjectErrors(services, () => {
  showProblemsTab('project');
  layout.toolWindows.show('problems');
});
/** Find Usages: in the Find window, or why there are none, at the caret. */
const findUsages = async (name: string, asked: Asked) => {
  // Run in an editor, by its key or a menu over it.
  const editor = target();
  const found = await navigation.findUsages(name, asked);
  if (found.matches.length > 0) inFindWindow(found, false);
  // From a diff window, this one may have none to say it in.
  else if (!editor || !showHintIn(editor, document.createTextNode(noUsages(name)))) {
    sayNoUsages(name);
  }
};
const noUsages = (name: string) => `No usages of ${name}`;
const sayNoUsages = (name: string) => {
  notificationsOf('files').notify({ content: noUsages(name), type: 'information' });
};
/** The file or folder selected in the Project view, for Find Usages: not the worktree itself. */
function usagesTarget(context: unknown): FileNode | undefined {
  const node = navigation.available() && projectTarget(context as TabContext | undefined);
  return node && node.path !== active()?.id ? node : undefined;
}
async function findFileUsages(node: FileNode): Promise<void> {
  const found = await navigation.fileUsages(node);
  if (found.matches.length > 0) inFindWindow(found, false);
  else sayNoUsages(node.name);
}
services.commands.register({
  id: 'find.recentUsages',
  label: 'Recent Find Usages',
  dialog: true,
  enabled: navigation.available,
  run: async () => {
    const found = await navigation.recentUsages();
    if (found) inFindWindow(found, false);
  },
});
// From the Project view while it has the focus, they search the folder selected, or the file's.
const findFolder = (context: unknown) => {
  const node = projectTarget(context as TabContext | undefined);
  if (!node) return undefined;
  return node.kind === 'directory' ? node.path : node.path.slice(0, node.path.lastIndexOf('/'));
};
services.commands.register({
  id: 'find.inFiles',
  label: 'Find in &Files',
  dialog: true,
  enabled: navigation.available,
  run: (context) =>
    findInFiles({
      open: navigation.openAt,
      showOccurrences: inFindWindow,
      file: editor()?.activeGroup.active,
      folder: findFolder(context),
    }),
});
services.keymap.bindDefault('Mod+Shift+F', 'find.inFiles');
services.menus.contribute({
  menu: 'main/edit',
  item: { submenu: 'main/edit/find', label: '&Find' },
  group: 'f',
});
services.menus.contribute({
  menu: 'main/edit/find',
  item: { command: 'find.inFiles' },
  group: 'c',
});
services.commands.register({
  id: 'replace.inFiles',
  label: '&Replace in Files',
  dialog: true,
  enabled: navigation.available,
  run: (context) =>
    findInFiles({
      open: navigation.openAt,
      showOccurrences: inFindWindow,
      file: editor()?.activeGroup.active,
      folder: findFolder(context),
      replacing: true,
    }),
});
services.keymap.bindDefault('Mod+Shift+R', 'replace.inFiles');
services.menus.contribute({
  menu: 'main/edit/find',
  item: { command: 'replace.inFiles' },
  group: 'c',
});
// After Find Usages and Highlight Usages in File (editor-actions.ts).
services.menus.contribute({
  menu: 'main/edit/find',
  item: { command: 'find.recentUsages' },
  group: 'd',
  order: 1,
});
// In the Project view's menu after Copy Path, as IntelliJ's ProjectViewPopupMenu.
for (const command of ['find.inFiles', 'replace.inFiles']) {
  services.menus.contribute({ menu: 'project/node', item: { command }, group: 'c-find' });
}
// Before them, as in the editor's.
services.menus.contribute({
  menu: 'project/node',
  item: { command: 'editor.findUsages' },
  group: 'c-find',
  order: -1,
});
// Back and Forward through the places the caret was, as IntelliJ's Navigate menu, its shortcuts,
// and the mouse's own back and forward buttons.
services.commands.register({
  id: 'navigate.back',
  label: '&Back',
  enabled: () => history()?.canGoBack ?? false,
  run: () => history()?.goBack(),
});
services.commands.register({
  id: 'navigate.forward',
  label: '&Forward',
  enabled: () => history()?.canGoForward ?? false,
  run: () => history()?.goForward(),
});
// Last and Next Edit Location, as IntelliJ's: back through the places of the latest changes, from
// where the caret is, and on again.
services.commands.register({
  id: 'navigate.lastEdit',
  label: 'Last Edit L&ocation',
  enabled: () => changePlaces()?.canGoBack ?? false,
  // Run only while enabled: there's an environment.
  run: () => {
    (changePlaces() as ChangePlaces).goBack((history() as NavigationHistory).current());
  },
});
services.commands.register({
  id: 'navigate.nextEdit',
  label: 'Next Edit Location',
  enabled: () => changePlaces()?.canGoForward ?? false,
  run: () => {
    (changePlaces() as ChangePlaces).goForward((history() as NavigationHistory).current());
  },
});
const mac = services.keymap.platform === 'mac';
services.keymap.bindDefault(mac ? 'Mod+[' : 'Ctrl+Alt+Left', 'navigate.back');
services.keymap.bindDefault(mac ? 'Mod+]' : 'Ctrl+Alt+Right', 'navigate.forward');
services.menus.contribute({
  menu: 'main',
  item: { submenu: 'main/navigate', label: '&Navigate' },
  order: 4,
});
services.menus.contribute({
  menu: 'main/navigate',
  item: { command: 'navigate.back' },
  group: 'a',
});
services.menus.contribute({
  menu: 'main/navigate',
  item: { command: 'navigate.forward' },
  group: 'a',
});
for (const command of ['navigate.lastEdit', 'navigate.nextEdit']) {
  services.menus.contribute({ menu: 'main/navigate', item: { command }, group: 'a' });
}
setupSwitcher(services, { editor, tools: layout.toolWindows, open: navigation.open });
setupRecentLocations(services, (path, text) => navigation.structure(path, text));
setupStructureView(services);
setupCallHierarchy(services);
setupOccurrences(services);
// Go to Line, as IntelliJ's Navigate → Line/Column: the caret's line:column to start from.
/** The active tab's file, if it's one (not a diff or a comparison). */
const activeFile = () => {
  const tab = editor()?.activeGroup.activeTab;
  return tab && tabPath(tab.id) === tab.id ? tab : undefined;
};
// It needs an editor with the focus, or its find bar, as IntelliJ's GotoLineAction
// (EDITOR_EVEN_IF_INACTIVE): elsewhere, as in the Log, its key is free for others (Cmd+L there is
// Focus Text Filter). The status bar's position runs it on the active editor's file, given as its
// context, focused or not, as IntelliJ's PositionPanel.
const lineFile = (context: unknown) => (typeof context === 'string' ? context : focusedFile());
services.commands.register({
  id: 'navigate.goToLine',
  label: '&Line/Column',
  dialog: true,
  enabled: (context) => lineFile(context) !== undefined,
  run: async (context) => {
    const file = lineFile(context) as string;
    // An editor says where its caret is as it opens.
    const current = carets.get(file) as { line: number; column: number };
    const typed = await prompt({
      title: 'Go to Line:Column',
      label: '[Line] [:column]:',
      value: formatLineColumn(current),
      validate: (text) =>
        parseLineColumn(text, current) === undefined ? 'Not a line or column' : undefined,
    });
    if (typed === undefined) return;
    // The dialog takes only what parses.
    const at = parseLineColumn(typed, current) as NonNullable<ReturnType<typeof parseLineColumn>>;
    history()?.record();
    reveals.set(file, at);
  },
});
services.keymap.bindDefault(mac ? 'Mod+L' : 'Ctrl+G', 'navigate.goToLine');
services.menus.contribute({
  menu: 'main/navigate',
  item: { command: 'navigate.goToLine' },
  group: 'b',
});
// File Structure, as IntelliJ's Navigate → File Structure: the active file's symbols, from its
// language server.
/** Where a file's caret is: at its start until its editor says (a file just opened). */
const caretOf = (path: string) => carets.get(path) ?? { line: 0, column: 0 };
/** A file's text, as it's edited; none unread. */
const textOf = async (path: string): Promise<string | undefined> => {
  const doc = await documentFor(path);
  return 'error' in doc ? undefined : doc.text.peek().toString();
};
/** The active file at its caret, as it's asked about; none unread. */
async function atCaret(): Promise<Asked | undefined> {
  const file = activeFile() as Tab;
  // Where it is when asked: a file just opened says where its caret is while it's read.
  const caret = caretOf(file.id);
  const text = await textOf(file.id);
  return text === undefined ? undefined : { path: file.id, text, ...caret };
}
services.commands.register({
  id: 'navigate.fileStructure',
  label: 'File &Structure',
  dialog: true,
  enabled: () => navigation.available() && activeFile() !== undefined,
  run: async () => {
    const asked = await atCaret();
    if (!asked) return;
    const again = (event: KeyboardEvent) => {
      const chord = chordFromEvent(event);
      return (
        chord !== undefined && services.keymap.commandsFor(chord).includes('navigate.fileStructure')
      );
    };
    const { path, text } = asked;
    await navigation.fileStructure(path, text, asked, again, committedIn(path));
  },
});
services.keymap.bindDefault('Mod+F12', 'navigate.fileStructure');
services.menus.contribute({
  menu: 'main/navigate',
  item: { command: 'navigate.fileStructure' },
  group: 'b',
});
const relatedPlaces = {
  activeFile: () => activeFile()?.id,
  open: (path: string) => {
    navigation.open({ id: path, title: path.slice(path.lastIndexOf('/') + 1) });
  },
};
setupSpelling();
setupGoToTest(services, relatedPlaces);
setupRelatedFiles(services, {
  ...relatedPlaces,
  read: atCaret,
});
// Type Hierarchy and Call Hierarchy, as IntelliJ's, in its order: the Hierarchy tool window, which
// appears the first time, on the right (a claim: where IntelliJ's opens), shows the class or
// interface at the caret, or what calls the function or method there.
for (const [id, label, key, asking] of [
  [
    'navigate.typeHierarchy',
    'Type &Hierarchy',
    'Ctrl+H',
    (asked: Asked) => navigation.typeHierarchy(asked),
  ],
  [
    'navigate.methodHierarchy',
    '&Method Hierarchy',
    'Ctrl+Shift+H',
    (asked: Asked) => navigation.methodHierarchy(asked),
  ],
  [
    'navigate.callHierarchy',
    'Call Hierarch&y',
    'Ctrl+Alt+H',
    (asked: Asked) => navigation.callHierarchy(asked),
  ],
] as const) {
  services.commands.register({
    id,
    label,
    enabled: () => navigation.available() && activeFile() !== undefined,
    run: async () => {
      const editor = target();
      const asked = await atCaret();
      if (!asked) return;
      const hierarchy = await asking(asked);
      if ('refused' in hierarchy) {
        // Why there's none, at the caret, as IntelliJ's hint.
        if (editor) showHintIn(editor, document.createTextNode(hierarchy.refused));
        return;
      }
      if (!layout.toolWindows.windows.has('hierarchy')) {
        layout.toolWindows.register({
          id: 'hierarchy',
          title: 'Hierarchy',
          anchor: 'right',
          icon: 'hierarchy',
        });
      }
      showHierarchy(hierarchy);
      layout.toolWindows.show('hierarchy');
    },
  });
  services.keymap.bindDefault(key, id);
  services.menus.contribute({ menu: 'main/navigate', item: { command: id }, group: 'b' });
}
/**
 * A link in documentation: a web one's page, in the browser; a symbol's (JSDoc's `{@link}`), its
 * documentation in place, as IntelliJ's.
 */
const openLink = (address: string) =>
  browse(address) ? undefined : navigation.linkedDocumentation(address);
/** The Documentation tool window, which appears the first time, on the right, as Hierarchy. */
const showDocumentation = () => {
  if (!layout.toolWindows.windows.has('documentation')) {
    layout.toolWindows.register({
      id: 'documentation',
      title: 'Documentation',
      anchor: 'right',
      icon: 'documentation',
    });
  }
  layout.toolWindows.show('documentation');
};
// What the bookmarks' commands act on, as IntelliJ's `contextBookmark`: the gutter's line, from its
// menu (`LOGICAL_LINE_AT_CURSOR`), none in an editor that doesn't say (a repository version's); the
// Bookmarks window's row's, from its menu, none with several rows selected; a tab's file, from its menu, none for a tab of no file of its own (a diff's); the file or folder
// selected in the Project tool window while it has the focus; else the caret's line, in the active
// file. None with no file.
const bookmarkTarget = (context?: unknown): BookmarkPlace | undefined => {
  const menu = context as ({ file?: string; line?: number } & Partial<TabContext>) | undefined;
  if (menu?.file !== undefined) {
    return menu.line === undefined ? undefined : { path: menu.file, line: menu.line };
  }
  if (menu?.tabMenu) {
    const tab = menu.tab as string;
    return tabPath(tab) === tab ? { path: tab } : undefined;
  }
  if (menu && 'bookmark' in menu) return (context as BookmarkRowContext).bookmark;
  const node = projectNode();
  if (node !== undefined) {
    return node === null
      ? undefined
      : { path: node.path, ...(node.kind === 'directory' ? { folder: true } : {}) };
  }
  const file = activeFile();
  return file && { path: file.id, line: caretOf(file.id).line };
};
/** The worktree's id and the place, when there are both. */
const bookmarkPlace = (context?: unknown) => {
  const env = active();
  const at = bookmarkTarget(context);
  return env && at && { worktree: env.id, at };
};
/**
 * Left out of a menu opened on something (the gutter, a tab) where there's nothing to bookmark, as
 * IntelliJ's; disabled elsewhere, as the Edit menu's.
 */
const shownFor = (context?: unknown) => {
  const menu = context as { file?: string; tabMenu?: true } | undefined;
  return (menu?.file === undefined && !menu?.tabMenu) || bookmarkPlace(context) !== undefined;
};
/** The bookmark on that line, if there's one. */
const lineBookmark = (context?: unknown) => {
  const place = bookmarkPlace(context);
  return place && bookmarkAt(place.worktree, place.at);
};
type Bookmarking = { worktree: string; at: BookmarkPlace };
/**
 * Goes to a bookmark, as IntelliJ's navigator (`FileNavigatorImpl`): its line; its file, opened; a
 * folder, selected in the Project tool window.
 */
function goToBookmark(bookmark: Bookmark): void {
  if (bookmark.line !== undefined) {
    navigation.openAt({ path: bookmark.path, line: bookmark.line, column: 0 });
  } else if (bookmark.folder) {
    layout.toolWindows.show('project');
    void selectInTree(bookmark.path, FILES);
  } else {
    navigation.open({
      id: bookmark.path,
      title: bookmark.path.slice(bookmark.path.lastIndexOf('/') + 1),
    });
  }
}
// Toggle Bookmark, as IntelliJ's (F11): a bookmark on the line, or none there; or on the file or
// folder selected in the Project tool window.
services.commands.register({
  id: 'bookmarks.toggle',
  label: 'Toggle &Bookmark',
  visible: shownFor,
  enabled: (context) => bookmarkPlace(context) !== undefined,
  run: (context) => {
    const { worktree, at } = bookmarkPlace(context) as Bookmarking;
    toggleBookmark(worktree, at);
  },
});
services.keymap.bindDefault('F11', 'bookmarks.toggle');
setupBookmarksView(services);
setupReview(services);
followNotes();
// In IntelliJ's Edit menu, after Macros (`EditBookmarksGroup`), which Cerebro hasn't: after Find.
services.menus.contribute({
  menu: 'main/edit',
  item: { submenu: 'main/edit/bookmarks', label: 'Book&marks' },
  group: 'g',
});
// Toggle Bookmark Mnemonic, as IntelliJ's (Ctrl+F11): its chooser, for the line; menus say what it
// does there.
services.commands.register({
  id: 'bookmarks.toggleMnemonic',
  label: 'Toggle Bookmark &Mnemonic',
  text: (context) => {
    const place = bookmarkPlace(context);
    return place ? mnemonicChoice(place.worktree, place.at) : 'Toggle Bookmark &Mnemonic';
  },
  dialog: true,
  visible: shownFor,
  enabled: (context) => bookmarkPlace(context) !== undefined,
  run: (context) => {
    const { worktree, at } = bookmarkPlace(context) as Bookmarking;
    return chooseMnemonic(worktree, at, rewriteAsked);
  },
});
services.keymap.bindDefault('Ctrl+F11', 'bookmarks.toggleMnemonic');
// Rename Bookmark and Remove Mnemonic, as IntelliJ's (`EditBookmarkAction`,
// `DeleteBookmarkTypeAction`): shown for the line's bookmark, the second when it has a mnemonic.
// No keys in IntelliJ's.
services.commands.register({
  id: 'bookmarks.rename',
  label: 'Rename Bookmark',
  dialog: true,
  visible: (context) => lineBookmark(context) !== undefined,
  enabled: (context) => lineBookmark(context) !== undefined,
  run: (context) => {
    const { worktree, at } = bookmarkPlace(context) as Bookmarking;
    return renameBookmark(worktree, at);
  },
});
services.commands.register({
  id: 'bookmarks.removeMnemonic',
  label: 'Remove Mnemonic',
  visible: (context) => lineBookmark(context)?.mnemonic !== undefined,
  enabled: (context) => lineBookmark(context)?.mnemonic !== undefined,
  run: (context) => {
    const { worktree, at } = bookmarkPlace(context) as Bookmarking;
    removeMnemonic(worktree, at);
  },
});
// IntelliJ's `popup@BookmarkContextMenu`, in its Edit menu's Bookmarks and in the gutter's menu,
// after the version control's (Annotate).
for (const [menu, group] of [
  ['main/edit/bookmarks', 'a'],
  ['editor/gutter', 'b'],
] as const) {
  for (const [command, order] of [
    ['bookmarks.rename', -1],
    ['bookmarks.toggle', 0],
    ['bookmarks.removeMnemonic', 1],
    ['bookmarks.toggleMnemonic', 2],
  ] as const) {
    services.menus.contribute({ menu, item: { command }, group, order });
  }
}
// IntelliJ's `popup@ExpandableBookmarkContextMenu`, Bookmarks in an editor tab's menu, after its
// Reopen Closed Tab, for the tab's file: Rename Bookmark… and Toggle Bookmark.
services.menus.contribute({
  menu: 'editor/tab',
  item: { submenu: 'bookmarks/expandable', label: 'Bookmarks' },
  group: 'g-bookmarks',
});
// Open In, as IntelliJ's in the Project view's menu (`RevealGroup`, after Bookmarks): the system's
// file manager, by its short name there (`RevealFileAction` in its `REVEAL_IN_POPUP` place:
// IdeBundle's Finder, Explorer, or File Manager, where IntelliJ may name the one it finds, a
// claim), showing the file or folder selected. In the desktop app only, as Select In's.
if (window.cerebro) {
  services.commands.register({
    id: 'project.openIn.fileManager',
    label: fileManagerName(window.cerebro.platform),
    enabled: () => (projectNode() ?? undefined) !== undefined,
    run: () => {
      window.cerebro?.shell.reveal((projectNode() as FileNode).path);
    },
  });
  services.menus.contribute({
    menu: 'project/node',
    item: { submenu: 'project/node/openIn', label: 'Open In' },
    group: 'e-open',
  });
  services.menus.contribute({
    menu: 'project/node/openIn',
    item: { command: 'project.openIn.fileManager' },
  });
}
// And in the Project view's menu (`ProjectViewPopupMenu`, after its Refactoring group), for the
// file or folder it's opened on: the row's selected, so the commands take it there.
services.menus.contribute({
  menu: 'project/node',
  item: { submenu: 'bookmarks/expandable', label: 'Bookmarks' },
  group: 'd-bookmarks',
});
for (const command of ['bookmarks.rename', 'bookmarks.toggle']) {
  services.menus.contribute({ menu: 'bookmarks/expandable', item: { command }, group: 'a' });
}
// Next and Previous Line Bookmark, as IntelliJ's: through all the worktree's, from the caret's line.
// IntelliJ's own keymap gives them no keys.
for (const forward of [false, true]) {
  const next = () => {
    const env = active();
    const file = activeFile();
    return (
      env && nextBookmark(env.id, file && { path: file.id, line: caretOf(file.id).line }, forward)
    );
  };
  services.commands.register({
    id: forward ? 'bookmarks.next' : 'bookmarks.previous',
    label: forward ? 'Next Line Bookmark' : 'Previous Line Bookmark',
    enabled: () => next() !== undefined,
    run: () => {
      navigation.openAt({ ...(next() as LineBookmark), column: 0 });
    },
  });
  services.menus.contribute({
    menu: 'main/edit/bookmarks',
    item: { command: forward ? 'bookmarks.next' : 'bookmarks.previous' },
    group: 'b',
  });
}
// Next and Previous Line Bookmark in Editor, as IntelliJ's (`NextBookmarkInEditor`): through the
// focused editor's file's alone, from its caret, which is moved there, not gone to through the
// history. In no menu and with no keys, as IntelliJ's: Find Action lists them.
for (const forward of [false, true]) {
  const next = () => {
    const env = active();
    const file = focusedFile();
    return (
      env && file && nextBookmark(env.id, { path: file, line: caretOf(file).line }, forward, file)
    );
  };
  services.commands.register({
    id: forward ? 'bookmarks.nextInEditor' : 'bookmarks.previousInEditor',
    label: forward ? 'Next Line Bookmark in Editor' : 'Previous Line Bookmark in Editor',
    enabled: () => next() !== undefined,
    run: () => {
      const bookmark = next() as LineBookmark;
      reveals.set(bookmark.path, { line: bookmark.line, column: 0 });
    },
  });
}
// Show Bookmarks, as IntelliJ's: a popup of the worktree's bookmarks.
services.commands.register({
  id: 'bookmarks.show',
  label: 'Show Bookmarks',
  dialog: true,
  enabled: () => active() !== undefined,
  run: () => showBookmarks(active() as { id: string; name: string }, goToBookmark),
});
services.keymap.bindDefault('Shift+F11', 'bookmarks.show');
services.menus.contribute({
  menu: 'main/edit/bookmarks',
  item: { command: 'bookmarks.show' },
  group: 'c',
});
// Go to Mnemonic, as IntelliJ's (Ctrl+Shift+F11): a popup of the bookmarks with mnemonics.
services.commands.register({
  id: 'bookmarks.goToMnemonic',
  label: 'Go to Mnemonic',
  dialog: true,
  enabled: () => {
    const env = active();
    return env !== undefined && bookmarksOf(env.id).some((b) => b.mnemonic !== undefined);
  },
  run: () => goToMnemonic(active() as { id: string; name: string }, goToBookmark),
});
services.keymap.bindDefault('Ctrl+Shift+F11', 'bookmarks.goToMnemonic');
services.menus.contribute({
  menu: 'main/edit/bookmarks',
  item: { command: 'bookmarks.goToMnemonic' },
  group: 'c',
});
// Mnemonic bookmarks, as IntelliJ's Toggle Bookmark and Go to Bookmark 0 to 9 and A to Z: the
// digits' on Ctrl+Shift and Ctrl, the letters' with no keys.
for (const mnemonic of MNEMONICS) {
  services.commands.register({
    id: `bookmarks.toggle.${mnemonic}`,
    label: `Toggle Bookmark ${mnemonic}`,
    enabled: () => bookmarkPlace() !== undefined,
    run: () => {
      const { worktree, at } = bookmarkPlace() as Bookmarking;
      return toggleMnemonic(worktree, at, mnemonic, rewriteAsked);
    },
  });
  services.commands.register({
    id: `bookmarks.goTo.${mnemonic}`,
    label: `Go to Bookmark ${mnemonic}`,
    enabled: () => {
      const env = active();
      return env !== undefined && bookmarkWith(env.id, mnemonic) !== undefined;
    },
    run: () => {
      goToBookmark(bookmarkWith(active()?.id as string, mnemonic) as Bookmark);
    },
  });
  if (mnemonic <= '9') {
    services.keymap.bindDefault(`Ctrl+Shift+${mnemonic}`, `bookmarks.toggle.${mnemonic}`);
    services.keymap.bindDefault(`Ctrl+${mnemonic}`, `bookmarks.goTo.${mnemonic}`);
  }
}
// Select Opened File, as IntelliJ's button in the Project tool window's header.
services.commands.register({
  id: 'project.selectOpenedFile',
  label: 'Select Opened File',
  icon: 'locate',
  enabled: () => activeFile() !== undefined,
  run: async () => {
    const file = activeFile() as Tab;
    layout.toolWindows.show('project');
    await selectInTree(file.id, FILES);
  },
});
/**
 * Below the focused editor's caret, for a popup shown at it, as IntelliJ shows Select In; else at the
 * window's upper middle.
 */
function caretPoint(): { x: number; y: number } {
  const cursor = document.activeElement?.shadowRoot?.querySelector('.cm-cursor-primary');
  if (!cursor) return { x: window.innerWidth / 2, y: window.innerHeight / 3 };
  const { left, bottom } = cursor.getBoundingClientRect();
  return { x: left, y: bottom };
}
// Select In (select-in.ts): the Project tool window, and in the app the system's file manager.
setupSelectIn(
  services,
  [
    {
      id: 'project',
      label: 'Project',
      can: () => true,
      show: async (path) => {
        layout.toolWindows.show('project');
        await selectInTree(path, FILES);
      },
    },
    commitTarget(() => {
      showCommitTab();
      layout.toolWindows.show('commit');
    }),
    ...(window.cerebro
      ? [
          {
            id: 'fileManager',
            label: fileManagerLabel(window.cerebro.platform),
            // A project's file, on disk: not a sample.
            can: () => currentHost() !== undefined,
            show: (path: string) => {
              window.cerebro?.shell.reveal(path);
            },
          },
        ]
      : []),
    terminalTarget(
      () => active()?.id,
      () => {
        layout.toolWindows.show('terminal');
      },
    ),
  ],
  () => activeFile()?.id,
  caretPoint,
);
services.keymap.bindDefault('Alt+F1', 'navigate.selectIn');
services.menus.contribute({
  menu: 'main/navigate',
  item: { command: 'navigate.selectIn' },
  group: 'b',
});
// The Project tool window's Options: its Behavior choices (project.tsx). With Always Select Opened
// File on, the active editor's file is selected in the tree as tabs change.
setupProjectOptions(services);
effect(() => {
  const file = alwaysSelectOpened.get() ? activeFile() : undefined;
  // The tree's own state, read as it opens folders, isn't what this follows.
  if (file) untracked(() => void selectInTree(file.id, FILES));
  return undefined;
});
// The keymap's mouse shortcuts, as IntelliJ's IdeMouseEventDispatcher runs them: Back and Forward
// on the mouse's own buttons, Go to Declaration on Ctrl+click at the caret the editor put there.
const mouseShortcuts = new MouseDispatcher(services.keymap, services.commands);
/** The keymap's mouse shortcuts for the editors, made again as the keymap changes. */
const editorMouseNow = computed(() => editorMouse(services.keymap));
window.addEventListener('mousedown', (event) => {
  if (mouseShortcuts.press(event, pointedAt(event))) event.preventDefault();
});
window.addEventListener('mouseup', (event) => {
  if (mouseShortcuts.release(event, pointedAt(event))) event.preventDefault();
});
// Not passive: a turn a shortcut takes doesn't scroll, or zoom. Listened for only while the keymap has
// one, which none of the ready-made do: with it, every scroll in the window waits for the page's
// scripts (measured: decision "Smooth scrolling").
const turned = (event: WheelEvent) => {
  if (mouseShortcuts.wheel(event)) event.preventDefault();
};
effect(() => {
  if (!services.keymap.usesWheel) return undefined;
  window.addEventListener('wheel', turned, { passive: false });
  return () => {
    window.removeEventListener('wheel', turned);
  };
});
// Saving, on its own as IntelliJ's (documents.ts), and when the window closes (the app asks,
// through cerebroSaveAll, before it closes or reloads the window); Save All saves at once.
const reportSaving = (error: unknown) => {
  openDialog({
    title: 'Couldn’t Save',
    content: () => <p class="cerebro-selectable">{(error as Error).message}</p>,
  });
};
services.commands.register({
  id: 'file.saveAll',
  label: 'Save &All',
  run: () => saveAll().catch(reportSaving),
});
services.keymap.bindDefault('Mod+S', 'file.saveAll');
services.menus.contribute({ menu: 'main/file', item: { command: 'file.saveAll' }, group: 'b' });
(globalThis as { cerebroSaveAll?: () => Promise<void> }).cerebroSaveAll = () =>
  saveAll().catch((error: unknown) => {
    console.error(error);
  });
setupSaving(
  reportSaving,
  resolveConflict,
  (path) => {
    // In every environment's editor, every group.
    for (const env of workspace.open) {
      for (const group of env.editor.groups) {
        if (group.tabs.some((tab) => tab.id === path)) env.editor.close(group.id, path, true);
      }
    }
  },
  // Settings → System Settings, as IntelliJ's autosave.
  () =>
    globalSettings.get('system.saveWhenIdle') === true
      ? Number(globalSettings.get('system.idleSeconds')) * 1000
      : undefined,
  // Its .editorconfig's, or the file's worktree's, as Code Style's other settings (`fileSettings`, set
  // up by the time a file is read); only the app reads files.
  async (path) =>
    lineSeparatorFor(
      (await askEditorConfig(path))?.endOfLine ?? fileSettings(path).get('editor.lineSeparator'),
      (window.cerebro as NonNullable<Window['cerebro']>).platform,
    ),
);
// A file's read again as its tab is shown, a diff's too, not only every 2 seconds: switched to just
// after an agent wrote it, it showed its old text for up to 1.7 s (measured).
effect(() => {
  const tab = editor()?.activeGroup.activeTab;
  const path = tab && tabPath(tab.id);
  if (path !== undefined) {
    untracked(() => {
      void reloadOpen(path);
      void askEditorConfig(path);
    });
  }
  return undefined;
});
window.addEventListener('focus', () => {
  const path = activePath();
  if (path !== undefined) void askEditorConfig(path);
});
setupEditorConfig((path) => {
  if (!document.hasFocus()) return undefined;
  const root = editorShowing(path)?.getRootNode() as ShadowRoot | undefined;
  return root?.activeElement ? carets.get(path)?.line : undefined;
});
// The samples open with sample files; a real project with none.
const environments = setupEnvironments(services.commands, services.menus, (env) => {
  if (initial.length === 0) seedFiles(env, tabOf);
});
const branches = setupBranches(services, { ...environments, openTab: openOverDialog });
setupFollow(environments.open);
setupCompare(services, (tab) => editor()?.open(tab));
// Show Diff with Working Tree's Changes tool window, on the left, which appears the first time, as
// IntelliJ's `ChangesBrowserToolWindow`.
setupDiffWithWorkingTree(services, () => {
  if (!layout.toolWindows.windows.has('vcsChanges')) {
    layout.toolWindows.register({
      id: 'vcsChanges',
      title: 'Changes',
      anchor: 'left',
      icon: 'diff',
    });
  }
  layout.toolWindows.show('vcsChanges');
});
// A project that joins the window shows at once; one asked to open again comes to the front.
window.cerebro?.project.onAdded(({ replaces, ...project }) => {
  projectAdded(project);
  // One opened in This Window takes the active project's place, whose files are saved first.
  if (replaces !== undefined) projectRemoved(replaces);
  void (replaces === undefined ? Promise.resolve() : saveAll().catch(reportSaving))
    .then(() => loadProject(project, hostOf(project.path)))
    .then((state) => {
      environments.addProject(state, replaces);
    });
});
// This Window replaces the active project.
setActiveProject(() => activeProject()?.path);
window.cerebro?.project.onShow((path) => {
  environments.showProject(path);
});
/** Where what a window keeps between runs is kept: each its own, by its first project. */
const keptAs = (name: string) => (initial[0] ? `${name}:${initial[0].path}` : name);
const filePlaces = new FilePlaces(keptAs('cerebro.places'));
onMoved((worktree, moved) => {
  moveBookmarkedFiles(worktree, moved);
  moveNotedFiles(worktree, moved);
  filePlaces.renamed(moved);
  moveEncodings(moved);
});
// The layout as it was left, else the defaults: one environment open.
const persisted = {
  key: keptAs('cerebro.layout'),
  tools: layout.toolWindows,
  workspace,
  resolve: existingWorktree,
  // A repository's files are read again from disk (one that's gone says so); of the samples,
  // untitled files' contents aren't kept, so neither are their tabs.
  keepTab: (tab: { id: string }) => currentHost() !== undefined || FILES.includes(tab.id),
};
if (!restoreLayout(persisted)) environments.open(firstWorktree());
saveLayout(persisted);

/** What tab commands from the main menu act on: the active tab. */
function activeTab(): TabContext | undefined {
  const group = editor()?.activeGroup;
  return group?.active === undefined ? undefined : { group: group.id, tab: group.active };
}

/** A sample status bar: what really goes on it is still to be decided. */
const status = new StatusBar();
// The index's progress, from the host in the app; a sample task in a browser.
const indexing = signal<Progress>(0);
if (currentHost()) {
  // Indexing and agents are known by their worktree, whichever host they come from.
  // Only the app's projects have hosts.
  const app = window.cerebro as NonNullable<Window['cerebro']>;
  const fromHosts = (listener: (method: string, params: unknown) => void) =>
    app.host.onNotification((_project, method, params) => {
      listener(method, params);
    });
  setupIndexing(fromHosts);
  setupServerChanges(fromHosts);
  setupTestCoverage(services.commands, fromHosts);
  setupTestResults(fromHosts, showTests);
  setupSessions((listener) => app.host.onNotification(listener), {
    moved: (project) => void environments.readWorktrees(project),
    running: sessionRunning,
    turned: (session) => {
      notifySystem(app.sessions, session);
    },
    // A balloon, as IntelliJ's for a session that needs you.
    calls: (session) =>
      notificationsOf('sessions').notify({
        title: sessionTab(session.id).title,
        content: lastWords(session),
        group: `agentSessions:${session.id}`,
        actions: [
          {
            label: 'Open',
            run: () => {
              goToSession(session.id);
            },
          },
        ],
      }),
  }); // A name given here, told to the session's agent.
  effect(() => {
    for (const id of agentSessions.keys()) tellName(id);
    return undefined;
  });

  setupAtWork(app.sessions, goToSession, (project, id, message) => {
    void showPast(project, id, message, goToSession);
  });
  setupCredentials(app);
} else {
  const timer = setInterval(() => {
    const value = indexing.get();
    if (typeof value === 'number' && value < 1) indexing.set(Math.min(1, value + 0.025));
    else {
      indexing.set(undefined);
      clearInterval(timer);
    }
  }, 200);
}
/** The active worktree's indexing, as a fraction done; undefined when it's done or not started. */
const indexProgress = (): Progress => {
  if (!currentHost()) return indexing.get();
  const env = active();
  const state = env ? progress.get(env.id) : undefined;
  return state && state.done < state.total ? state.done / state.total : undefined;
};
/** The active tab's file: a diff tab's too. */
const activePath = () => {
  const id = editor()?.activeGroup.active;
  return id === undefined ? undefined : tabPath(id);
};
status.add({
  id: 'env',
  side: 'left',
  icon: 'git',
  text: () => {
    const env = active();
    if (!env) return 'No environment';
    // A folder without git has no branch.
    return env.branch === '' ? env.name : `${env.name} · ${env.branch}`;
  },
  tooltip: () => 'Environment: worktree and branch (sample)',
});
status.add({
  id: 'file',
  side: 'left',
  order: 1,
  text: () => activePath() ?? 'No file open',
  tooltip: () => 'The active file',
});
status.add({
  id: 'indexing',
  side: 'left',
  order: 2,
  text: () => {
    const env = active();
    const state = env ? progress.get(env.id) : undefined;
    if (currentHost() && state && state.done < state.total) {
      return `Indexing… ${state.done.toLocaleString()} / ${state.total.toLocaleString()}`;
    }
    return indexProgress() === undefined ? 'Indexed' : 'Indexing…';
  },
  tooltip: () =>
    currentHost()
      ? 'The worktree’s sources, indexed for navigation by name'
      : 'A background task (sample)',
  progress: indexProgress,
});
// A push under way, as IntelliJ's background task "Pushing…".
status.add({
  id: 'push',
  side: 'left',
  order: 2,
  text: () => 'Pushing…',
  tooltip: () => 'Pushing the branch',
  hidden: () => !pushing.get(),
  progress: () => 'indeterminate',
});
// An update under way, as IntelliJ's "Updating…".
status.add({
  id: 'update',
  side: 'left',
  order: 2,
  text: () => 'Updating…',
  tooltip: () => 'Updating the project',
  hidden: () => !updating.get(),
  progress: () => 'indeterminate',
});
// Git → Fetch under way, as IntelliJ's "Fetching…".
status.add({
  id: 'fetch',
  side: 'left',
  order: 2,
  text: () => 'Fetching…',
  tooltip: () => 'Fetching every remote',
  hidden: () => !fetching.get(),
  progress: () => 'indeterminate',
});
// Git → Reset HEAD… under way, as IntelliJ's "Resetting HEAD…"; the Log's, "Git Reset".
status.add({
  id: 'reset',
  side: 'left',
  order: 2,
  text: () => resetting.get() ?? '',
  tooltip: () => 'Resetting the branch',
  hidden: () => resetting.get() === undefined,
  progress: () => 'indeterminate',
});
// A pull under way, as IntelliJ's "Pulling changes from origin".
status.add({
  id: 'pull',
  side: 'left',
  order: 2,
  text: () => `Pulling changes from ${pullingFrom.get() ?? ''}`,
  tooltip: () => 'Pulling the branch',
  hidden: () => pullingFrom.get() === undefined,
  progress: () => 'indeterminate',
});
// Reformat Code or Optimize Imports in a folder, under way: how far, and a click stops it.
status.add({
  id: 'tidy',
  side: 'left',
  order: 2,
  text: () => tidyingFiles.get()?.name ?? '',
  tooltip: () => {
    const under = tidyingFiles.get();
    return under ? `${String(under.done)} of ${String(under.total)} files; click to stop` : '';
  },
  command: 'project.stopTidying',
  hidden: () => tidyingFiles.get() === undefined,
  progress: () => {
    const under = tidyingFiles.get();
    return under && under.done / Math.max(under.total, 1);
  },
});
// The Push dialog's Fetch, as IntelliJ's "Fetching Remote Commits…".
status.add({
  id: 'push-fetch',
  side: 'left',
  order: 2,
  text: () => 'Fetching Remote Commits…',
  tooltip: () => 'Fetching the remote’s commits, to count what a push replaces',
  hidden: () => !fetchingRemote.get(),
  progress: () => 'indeterminate',
});
// The sessions at work in every open project, as IntelliJ's Agent Activity counts; listed over it.
status.add({
  id: 'sessions',
  side: 'left',
  order: 3,
  icon: 'agent',
  text: activity,
  tooltip: () => 'The agent sessions at work, in every open project',
  command: 'agentSessions.atWork',
  hidden: () => activity() === '',
});
// The active editor's file, as IntelliJ's widgets for it: shown for a text editor's file once it's
// read (PositionPanel, LineSeparatorPanel, EncodingPanel, the indent's CodeStyleStatusBarWidget),
// not for a diff's or an image's. Files are indented as their editor says.
/** The active tab's file, when it's shown as text. */
const activeText = () => {
  const tab = activeFile();
  return tab && !isImage(tab.id) ? tab.id : undefined;
};
const activeDocument = () => {
  const path = activeText();
  return path === undefined ? undefined : documentRead(path);
};
/** The indent each open file's editor uses, by path, and whether it's the file's own. */
const indents = new ObservableMap<string, { indent: Indent; detected: boolean }>();
status.add({
  id: 'position',
  order: 1,
  text: () => {
    const path = activeText();
    const at = path === undefined ? undefined : carets.get(path);
    return at ? positionText(at, selections.get(path as string)) : '';
  },
  tooltip: () => 'Go to Line',
  command: 'navigate.goToLine',
  context: activeText,
  // Until its editor says where its caret is, as it opens.
  hidden: () => {
    const path = activeText();
    return path === undefined || carets.get(path) === undefined;
  },
});
status.add({
  id: 'separator',
  order: 2,
  // Read while it's hidden too, before a file is; its tooltip only while it's shown.
  text: () => SEPARATORS[activeDocument()?.lineSeparator ?? '\n'].name,
  tooltip: () =>
    `Line Separator: ${SEPARATORS[(activeDocument() as EditorDocument).lineSeparator].escaped}`,
  menu: 'status/separator',
  context: activeText,
  hidden: () => activeDocument() === undefined,
});
status.add({
  id: 'encoding',
  order: 3,
  // Read while it's hidden too, before a file is.
  text: () => encodingName(activeDocument()?.format.get().encoding ?? 'utf-8'),
  tooltip: () =>
    `File Encoding: ${encodingName((activeDocument() as EditorDocument).format.get().encoding)}`,
  menu: 'status/encoding',
  context: activeText,
  hidden: () => activeDocument() === undefined,
});
status.add({
  id: 'indent',
  order: 4,
  text: () => {
    const used = indents.get(activeText() as string);
    return used ? indentText(used.indent) : '';
  },
  // Asked while it's shown. IntelliJ's hint, Detected, is grey beside it.
  tooltip: () => {
    const used = indents.get(activeText() as string) as { indent: Indent; detected: boolean };
    const from = indentSaid(activeText() as string) ? ' (EditorConfig)' : '';
    return `Indent: ${indentText(used.indent)}${used.detected ? ' (detected)' : from}`;
  },
  menu: 'status/indent',
  context: activeText,
  hidden: () => activeDocument() === undefined || indents.get(activeText() as string) === undefined,
});
status.add({
  id: 'type',
  order: 5,
  text: () => languageName(activePath() ?? ''),
  tooltip: () => 'File Type',
});

// The status bar's menus, as IntelliJ's widgets' popups, for the active editor's file, given as
// their context. The line separator and the byte order mark change as IntelliJ's
// (AbstractConvertLineSeparatorsAction, RemoveBomAction): the file is saved with them at once.
/** IntelliJ's names for line separators, and how its tooltip writes them. */
const SEPARATORS: Record<LineSeparator, { name: string; label: string; escaped: string }> = {
  '\r\n': { name: 'CRLF', label: 'CRLF - Windows (\\r\\n)', escaped: '\\r\\n' },
  '\n': { name: 'LF', label: 'LF - Unix and macOS (\\n)', escaped: '\\n' },
  '\r': { name: 'CR', label: 'CR - Classic Mac OS (\\r)', escaped: '\\r' },
};
/** The file a status bar menu acts on: its context, when that's a file that's been read. */
const formatted = (context: unknown) =>
  typeof context === 'string' ? documentRead(context) : undefined;
/** Writes the file `context` names, as `format` says. */
const reformat = (context: unknown, format: Partial<FileFormat>) => {
  const doc = formatted(context) as EditorDocument;
  doc.format.set({ ...doc.format.peek(), ...format });
  saveFiles([context as string]).catch(reportSaving);
};
services.menus.contribute({ menu: 'status/separator', item: { heading: 'Line Separator' } });
for (const [separator, { name, label }] of Object.entries(SEPARATORS)) {
  services.commands.register({
    id: `file.lineSeparator.${name}`,
    label,
    enabled: (context) => {
      const doc = formatted(context);
      return doc !== undefined && doc.lineSeparator !== separator;
    },
    run: (context) => {
      reformat(context, { lineSeparator: separator as LineSeparator });
    },
  });
  services.menus.contribute({
    menu: 'status/separator',
    item: { command: `file.lineSeparator.${name}` },
  });
}
services.menus.contribute({
  menu: 'status/encoding',
  item: { heading: 'File Encoding' },
  group: 'a',
});
for (const [id, label, bom] of [
  ['file.removeBom', 'Remove BOM', false],
  ['file.addBom', 'Add BOM', true],
] as const) {
  services.commands.register({
    id,
    label,
    // Shown where it applies, as IntelliJ's.
    enabled: (context) => formatted(context) !== undefined,
    // UTF-16's stays: it's what tells it.
    visible: (context) => {
      const format = formatted(context)?.format.get();
      return format?.encoding === 'utf-8' && format.bom !== bom;
    },
    run: (context) => {
      reformat(context, { bom });
    },
  });
  services.menus.contribute({ menu: 'status/encoding', item: { command: id }, group: 'a' });
}
setupEncodings(services, reportSaving);

// The indent's menu, as IntelliJ's IndentStatusBarUIContributor's: while a file's own indent is
// used, new lines can be indented as the settings say instead, for that file until the window is
// reloaded, or the file reindented that way; while it's not, its own is offered again. Detection
// is turned off or on for every file, and Configure Indents opens Code Style in Settings.
/** Files whose own indent was turned down, by path, with that indent. */
const declined = new ObservableMap<string, Indent>();
/** The settings of the file at `path`: its worktree's. */
const fileSettings = (path: string) => settingsFor(worktreeHolding(path));
/** An indent in a menu item, as IntelliJ's: `4 Spaces`, `Tab`. */
const indentTitle = (indent: Indent) =>
  indentText(indent).replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
/** The indent the file `context` names uses, when its editor has said. */
const usedIndent = (context: unknown) =>
  typeof context === 'string' ? indents.get(context) : undefined;
/** Whether the file `context` names has an indent of its own, used or turned down. */
const hasOwnIndent = (context: unknown) =>
  usedIndent(context)?.detected === true || declined.has(context as string);
/** The editing area of the editor showing `path`, when one does. */
const editorShowing = (path: string) =>
  [...document.querySelectorAll('.cerebro-editor-code')]
    .map((host) => (host.shadowRoot as ShadowRoot).querySelector('.cm-content') as Element)
    .find((content) => fileIn(content) === path);
services.menus.contribute({
  menu: 'status/indent',
  group: 'a',
  order: -1,
  item: {
    heading: (context) =>
      hasOwnIndent(context) ? 'Indents Detection' : `${languageName(context as string)} Code Style`,
  },
});
/** An item on the indent's menu, shown once the file's editor has said how it indents. */
const indentItem = (command: CommandSpec, group: string) => {
  services.commands.register({
    ...command,
    enabled: (context) => usedIndent(context) !== undefined,
  });
  services.menus.contribute({ menu: 'status/indent', item: { command: command.id }, group });
};
indentItem(
  {
    id: 'codeStyle.indentNewLines',
    label: 'Indent New Lines with Settings',
    text: (context) =>
      `Indent New Lines with ${indentTitle(indentFor(context as string, fileSettings(context as string)))}`,
    visible: (context) => usedIndent(context)?.detected === true,
    run: (context) => {
      const path = context as string;
      declined.set(path, (indents.get(path) as { indent: Indent }).indent);
    },
  },
  'a',
);
indentItem(
  {
    id: 'codeStyle.reindentFile',
    label: 'Reindent File with Settings',
    text: (context) =>
      `Reindent File with ${indentTitle(indentFor(context as string, fileSettings(context as string)))}`,
    visible: (context) => usedIndent(context)?.detected === true,
    run: (context) => {
      const path = context as string;
      // Its editor indents as the settings say while it's reindented, then looks again.
      declined.set(path, (indents.get(path) as { indent: Indent }).indent);
      // The active editor's file: it's showing.
      reindentIn(editorShowing(path) as Element, 'Reindent File');
      declined.delete(path);
    },
  },
  'a',
);
indentItem(
  {
    id: 'codeStyle.indentDetected',
    label: 'Indent New Lines as Detected',
    text: (context) =>
      `Indent New Lines with ${indentTitle(declined.get(context as string) as Indent)} (detected)`,
    visible: (context) => declined.has(context as string),
    run: (context) => {
      declined.delete(context as string);
    },
  },
  'a',
);
// Below a line, as IntelliJ's.
indentItem(
  {
    id: 'codeStyle.configureIndents',
    label: 'Configure Indents…',
    text: (context) => `Configure Indents for ${languageName(context as string)}…`,
    run: (context) =>
      services.commands.execute('file.settings', {
        page: codeStylePage(languageName(context as string)),
      }),
  },
  'b',
);
indentItem(
  {
    id: 'codeStyle.detectIndents',
    label: 'Indents Detection',
    text: (context) =>
      `${detecting(fileSettings(context as string)) ? 'Disable' : 'Enable'} Indents Detection`,
    // Turned off only while it's done something, as IntelliJ's.
    visible: (context) => !detecting(fileSettings(context as string)) || hasOwnIndent(context),
    run: (context) => {
      const settings = fileSettings(context as string);
      changeSetting(settings, 'editor.detectIndent', !detecting(settings));
    },
  },
  'b',
);
// While an .editorconfig says something of the file, as WebStorm's widget: the closest one to edit,
// and none of them any more, where Settings turn it off or on.
const editorConfigItem = (command: CommandSpec) => {
  indentItem(
    {
      ...command,
      visible: (context) => editorConfig(context as string) !== undefined,
    },
    'c',
  );
};
editorConfigItem({
  id: 'codeStyle.openEditorConfig',
  label: 'Open .editorconfig',
  run: (context) => {
    const { file } = editorConfig(context as string) as EditorConfig;
    navigation.open({ id: file, title: '.editorconfig' });
  },
});
editorConfigItem({
  id: 'codeStyle.disableEditorConfig',
  label: 'Disable EditorConfig',
  run: (context) => {
    changeSetting(fileSettings(context as string), 'editor.editorConfig', false);
  },
});
/** Whether files' own indents are used, as `settings` say. */
function detecting(settings: Settings): boolean {
  return settings.get('editor.detectIndent') as boolean;
}

/**
 * An environment's name on its tab: with its project's once the window has two, unless it's the
 * project's own folder.
 */
function envName(id: string, name: string): string {
  const project = projectOf(id);
  return projects.get().length < 2 || !project || project.name === name
    ? name
    : `${project.name} · ${name}`;
}

// The window is named after the active project.
effect(() => {
  if (window.cerebro) document.title = shownProject().name;
  return undefined;
});

/** The recent projects, read again each time the Project popup opens. */
const recentProjects = signal<RecentProject[]>([]);

/**
 * The toolbar's Project popup, as IntelliJ's project widget: Open…, the window's projects, and the
 * recent ones, which open as the "Open project in" setting says.
 */
function pickProject(button: HTMLElement) {
  void window.cerebro?.project.recent().then((recent) => {
    recentProjects.set(recent);
  });
  type Choice = { label: string; detail?: string; group?: string; run: () => void };
  const handle = openPicker<Choice & { icon?: () => Node }>({
    label: 'Projects',
    placeholder: 'Search',
    position: { below: button },
    owner: button,
    items: (query) => {
      const open = projects.get();
      return [
        ...fuzzyFilter(
          [{ label: 'Open…', run: () => services.commands.execute('file.open') }],
          query,
        ),
        ...fuzzyFilter(
          open.map((p) => ({
            label: p.name,
            ...(p.path === '' ? {} : { detail: p.path }),
            group: 'This Window',
            ...(activeProject() === p ? { icon: () => icon('check') } : {}),
            run: () => {
              environments.showProject(p.path);
            },
          })),
          query,
        ),
        ...fuzzyFilter(
          recentProjects
            .get()
            .filter((r) => r.exists && !open.some((p) => p.path === r.path))
            .map((r) => ({
              label: r.name,
              detail: r.path,
              group: 'Recent Projects',
              run: () => void openProject(r.path),
            })),
          query,
        ),
      ];
    },
  });
  void handle.result.then((choice) => choice?.run());
  return handle;
}

/** The shortcut bound to a command, formatted for this platform. */
function shortcutOf(command: string): string | undefined {
  const key = services.keymap.shortcutsFor(command)[0];
  return key === undefined ? undefined : formatSequence(key, services.keymap.platform);
}

/** On macOS the desktop app shows the menu in the system menu bar, not in the window. */
const nativeMenu = window.cerebro?.platform === 'darwin' ? window.cerebro.menu : undefined;
if (nativeMenu) syncNativeMenu(services, nativeMenu, { context: activeTab });

function Header() {
  // Changes with the active project, not with each of its worktrees.
  const git = computed(() => gitRepository.get());
  return (
    <MainToolbar
      left={() => [
        nativeMenu ? null : (
          <MenuBar services={services} visible={() => menuVisible.get()} context={activeTab} />
        ),
        <ToolbarDropdown
          services={services}
          popup={pickProject}
          label="Project"
          badge={() => shownProject().name}
          text={() => shownProject().name}
        />,
        <ToolbarDropdown
          services={services}
          popup={environments.pickWorktree}
          label="Worktree"
          icon={icon('folder')}
          text={() => active()?.name ?? 'No worktree'}
        />,
        // A folder without git has no branches.
        () =>
          git.get() ? (
            <ToolbarDropdown
              services={services}
              // The samples' branches are pretend.
              popup={currentHost() ? branches.pick : environments.pickBranch}
              label="Branch"
              icon={icon('git')}
              text={() => active()?.branch ?? '—'}
            />
          ) : null,
      ]}
      right={() => [
        <ToolbarButton
          commands={services.commands}
          command="search.everywhere"
          icon={icon('search')}
          shortcut={() => shortcutOf('search.everywhere')}
        />,
        <ToolbarButton
          commands={services.commands}
          command="file.settings"
          icon={icon('services')}
          shortcut={() => shortcutOf('file.settings')}
        />,
      ]}
    />
  );
}

/**
 * A session's tab's icon: the agent's, with a dot while its session works or needs input, or is done
 * and not yet seen; then the count of its background tasks running.
 */
function SessionIcon(props: { id: string }) {
  return (
    <span class="playground-session-icon">
      {icon('agent')}
      {() => {
        const state = agentSessions.get(props.id)?.state;
        if (state === undefined || (state === 'done' && !unseen.has(props.id))) return null;
        return (
          <span
            class={`playground-agent playground-agent--${state}`}
            role="img"
            aria-label={agentLabels[state]}
          />
        );
      }}
      <TaskCount id={props.id} />
    </span>
  );
}

function Files() {
  return (
    <div class="playground-files">
      <ProjectTree
        samples={FILES}
        open={(tab, focus = true) => {
          if (focus) navigation.open(tab);
          else editor()?.open(tab);
        }}
        preview={(tab) => editor()?.preview(tab)}
        menu={(event) => {
          openContextMenu(services, 'project/node', event);
        }}
      />
    </div>
  );
}

// The sessions at work, over the status bar's count of them, if there are any.
services.commands.register({
  id: 'agentSessions.atWork',
  label: 'Sessions at Work',
  run: () => {
    const button = document.querySelector('.cerebro-statusbar__item[data-id="sessions"]');
    showAtWork(activity() === '' ? null : button, ({ project, id }) => {
      if (agentSessions.has(id)) goToSession(id);
      else void window.cerebro?.sessions.show(project, id);
    });
  },
});

// Session History: every session there has been, found by what was said in it.
services.commands.register({
  id: 'agentSessions.history',
  label: 'Session History',
  dialog: true,
  enabled: () => activeProject()?.host !== undefined,
  run: () => sessionHistory(goToSession),
});

// New Session: an agent in the active worktree, under an id of Cerebro's, so its tab knows it from
// the start.
services.commands.register({
  id: 'agentSessions.new',
  label: 'New Session',
  enabled: () => active() !== undefined,
  run: () => {
    newSession(selectedGroup.peek());
  },
});

/**
 * A new session, in its own tab, in a group of the user's if given (Ido: "sessions are created
 * within the selected group, unless no group is selected then they are ungrouped").
 */
function newSession(group: string | undefined): void {
  const id = crypto.randomUUID();
  // Asked before the session starts, so the host has it in the group from its first prompt.
  if (group !== undefined) void setSessionGroup(id, group);
  openSession(id);
}

/** Sends a review, or a card's task, to a session, or a new one, and shows it there; gives the session's id. */
function sendReview(session: string | undefined, text: string): string {
  const id = session ?? crypto.randomUUID();
  sendPrompt(id, text);
  openSession(id);
  return id;
}

/** A new group of sessions, named by the user. */
async function newGroup(): Promise<string | undefined> {
  const name = await prompt({ title: 'New Group', label: 'Group name:', value: '' });
  return name ? (await addGroup(name))?.id : undefined;
}

/**
 * The sessions selected, for their menu's commands, and the row it's opened on, which Move to
 * Group's list shows under.
 */
interface SessionContext {
  ids: readonly string[];
  row: Element;
}
/** Ends a session's agent, if it runs, and closes its tabs. */
function end(session: string): void {
  endSession(session);
  const tab = sessionTab(session).id;
  for (const env of workspace.open) {
    for (const group of env.editor.groups) env.editor.close(group.id, tab, true);
  }
}
// The menu of the sessions selected in the Agent Sessions window: Open shows each one's tab,
// resuming it if it isn't running; Rename asks for one's name, as the Terminal's Rename Session; End
// Session ends the agents of those running and closes their tabs. Only with a session: Find Action
// lists them without one.
services.commands.register<SessionContext | undefined>({
  id: 'agentSessions.open',
  label: 'Open',
  enabled: (c) => c !== undefined,
  run: (c) => {
    for (const id of (c as SessionContext).ids) openSession(id);
  },
});
services.commands.register<SessionContext | undefined>({
  id: 'agentSessions.rename',
  label: 'Rename',
  dialog: true,
  enabled: (c) => c?.ids.length === 1,
  run: async (c) => {
    const [id] = (c as SessionContext).ids as [string];
    const name = await prompt({
      title: 'Rename Session',
      label: 'Session name:',
      value: sessionTab(id).title,
    });
    if (name !== undefined) await renameSession(id, name);
  },
});
services.commands.register<SessionContext | undefined>({
  id: 'agentSessions.end',
  label: 'End Session',
  enabled: (c) => c?.ids.some(sessionRunning) === true,
  run: (c) => {
    for (const id of (c as SessionContext).ids.filter(sessionRunning)) end(id);
  },
});
// Move to Group, as IntelliJ's Move to Another Changelist: the groups, none, or a new one; not one
// they're all in already.
services.commands.register<SessionContext | undefined>({
  id: 'agentSessions.moveToGroup',
  label: 'Move to Group…',
  enabled: (c) => c !== undefined,
  run: async (c) => {
    const { ids, row } = c as SessionContext;
    const inAll = (group: string | undefined) =>
      ids.every((id) => agentSessions.get(id)?.group === group);
    const groups = activeGroups();
    const chosen = await openPicker<{ label: string; to: string | null | undefined }>({
      label: 'Move to Group',
      position: { below: row },
      placeholder: 'Filter',
      items: (query) =>
        fuzzyFilter(
          [
            ...groups.filter((g) => !inAll(g.id)).map((g) => ({ label: g.name, to: g.id })),
            ...(inAll(undefined) ? [] : [{ label: 'No Group', to: null }]),
            { label: 'New Group…', to: undefined },
          ],
          query,
        ),
    }).result;
    if (!chosen) return;
    const group = chosen.to === undefined ? await newGroup() : chosen.to;
    if (group === undefined) return;
    for (const id of ids) await setSessionGroup(id, group ?? undefined);
  },
});
for (const [command, group] of [
  ['agentSessions.open', 'a'],
  ['agentSessions.rename', 'b'],
  ['agentSessions.moveToGroup', 'b'],
  ['agentSessions.end', 'c'],
] as const) {
  services.menus.contribute({ menu: SESSION_MENU, item: { command }, group });
}
// The board (docs/design-board.md), in a tab kept open when switching, as it's the project's: a
// session it starts may move the window to a worktree of its own.
setupBoard(
  services,
  () => {
    const env = active() as Environment;
    const tab = boardTab((projectOf(env.id) as ProjectState).path);
    navigation.open(tab);
    workspace.keep(tab, env.id);
  },
  {
    start: (project, prompt) => {
      if (project !== activeProject()?.path) environments.showProject(project);
      return sendReview(undefined, prompt);
    },
    open: goToSession,
    end,
    changes: (session, worktree) => {
      environments.open(worktree);
      navigation.open(allDiffsTab(sessionRange(session)));
    },
  },
);

/** A group of the user's, for its menu's commands. */
interface GroupContext {
  group: string;
}
// A group's menu: New Session in it, New Group, Rename Group, Delete Group (its sessions left in
// none, as IntelliJ's changelist's changes go to another).
services.commands.register<GroupContext | undefined>({
  id: 'agentSessions.newInGroup',
  label: 'New Session',
  enabled: (c) => c !== undefined,
  run: (c) => {
    newSession((c as GroupContext).group);
  },
});
services.commands.register({
  id: 'agentSessions.newGroup',
  label: 'New Group',
  dialog: true,
  enabled: () => activeProject() !== undefined,
  run: async () => {
    await newGroup();
  },
});
services.commands.register<GroupContext | undefined>({
  id: 'agentSessions.renameGroup',
  label: 'Rename Group',
  dialog: true,
  enabled: (c) => c !== undefined,
  run: async (c) => {
    const { group } = c as GroupContext;
    const name = await prompt({
      title: 'Rename Group',
      label: 'Group name:',
      // Its menu's, from its row, so known.
      value: (groupNamed(group) as SessionGroup).name,
    });
    if (name) await renameGroup(group, name);
  },
});
services.commands.register<GroupContext | undefined>({
  id: 'agentSessions.deleteGroup',
  label: 'Delete Group',
  enabled: (c) => c !== undefined,
  run: async (c) => {
    await removeGroup((c as GroupContext).group);
  },
});
for (const [command, group] of [
  ['agentSessions.newInGroup', 'a'],
  ['agentSessions.newGroup', 'a'],
  ['agentSessions.renameGroup', 'b'],
  ['agentSessions.deleteGroup', 'b'],
] as const) {
  services.menus.contribute({ menu: GROUP_MENU, item: { command }, group });
}

// A session tab's views, as a Markdown file's layouts: its terminal, or its Chat.
for (const [view, label] of [
  ['terminal', 'Terminal'],
  ['chat', 'Chat'],
] as const) {
  services.commands.register<TabContext | undefined>({
    id: `agentSessions.view.${view}`,
    label,
    enabled: (c) => c !== undefined && sessionOf(c.tab) !== undefined,
    checked: (c) => c !== undefined && viewOf(sessionOf(c.tab) as string) === view,
    run: (c) => {
      chooseView(sessionOf((c as TabContext).tab) as string, view);
    },
  });
}

// View Options: Group by Status, off by default.
services.commands.register({
  id: 'agentSessions.byStatus',
  label: 'Status',
  checked: () => byStatus.get(),
  run: toggleByStatus,
});
services.menus.contribute({ menu: SESSIONS_VIEW, item: { heading: 'Group By' }, group: 'a' });
services.menus.contribute({
  menu: SESSIONS_VIEW,
  item: { command: 'agentSessions.byStatus' },
  group: 'a',
});

// Follow Session, as the Project view's Always Select Opened File: a toggle, on by default.
services.commands.register({
  id: 'agentSessions.follow',
  label: 'Follow Session',
  checked: () => followSession.get(),
  run: toggleFollow,
});

/** The active worktree's shell, the tab shown. */
function TerminalPane() {
  return () => {
    const env = active();
    if (!env) return <p class="playground-project__empty">No environment open</p>;
    const shells = shellsFor(env.id);
    const view = shells.view(shells.active);
    if (!view) {
      return <p class="playground-project__empty">Terminals run in the desktop app.</p>;
    }
    return view.element;
  };
}

const openTerminal = () => {
  layout.toolWindows.show('terminal');
};
const { runScript } = setupNpmScripts(services, openTerminal);
setupNpmInstall(services, openTerminal);
setupNpmWindow(services, {
  show: () => {
    if (!layout.toolWindows.windows.has('npm')) {
      // With Structure and Bookmarks, so the Project view stays.
      const place = { anchor: 'left', slot: 'secondary' } as const;
      layout.toolWindows.register({ id: 'npm', title: 'npm', ...place, icon: 'run' });
    }
    layout.toolWindows.show('npm');
  },
  open: jumpTo,
  runScript,
});
setupLastRun(services);
setupTestsWindow(services);
/** Shows the Tests tool window as a run in the active worktree begins, and as it ends. */
function showTests(worktree: string): void {
  if (workspace.active?.id !== worktree) return;
  if (!layout.toolWindows.windows.has('tests')) {
    // Beside the Terminal, which the tests run in.
    const place = { anchor: 'bottom', slot: 'secondary' } as const;
    layout.toolWindows.register({ id: 'tests', title: 'Tests', ...place, icon: 'tests' });
  }
  layout.toolWindows.show('tests');
}
const { testMarks, runTests, runPackage } = setupTestRuns(services, {
  activeFile: () => activeFile()?.id,
  caretLine: (path) => caretOf(path).line,
  show: openTerminal,
  begun: showTests,
});

/** A Terminal tab, for its context menu's commands. */
interface ShellTab {
  worktree: string;
  number: number;
}
/** Nothing to act on in Find Action, which gives no tab. */
const onTab = (tab: ShellTab | undefined) => tab !== undefined;
// The Terminal tab's context menu, as IntelliJ's: Rename Session asks for a name, as its dialog
// ("Session name:").
services.commands.register<ShellTab>({
  id: 'terminal.renameSession',
  label: 'Rename Session',
  dialog: true,
  enabled: onTab,
  run: async ({ worktree, number }) => {
    const shells = shellsFor(worktree);
    const name = await prompt({
      title: 'Rename Session',
      label: 'Session name:',
      value: shells.titleOf(number),
    });
    if (name !== undefined) shells.rename(number, name);
  },
});
services.commands.register<ShellTab>({
  id: 'terminal.closeTab',
  label: 'Close Tab',
  enabled: onTab,
  run: ({ worktree, number }) => {
    shellsFor(worktree).close(number);
  },
});
services.menus.contribute({ menu: 'terminal/tab', item: { command: 'terminal.renameSession' } });
services.commands.register<ShellTab>({
  id: 'terminal.closeAllTabs',
  label: 'Close All Tabs',
  enabled: onTab,
  run: ({ worktree }) => {
    const shells = shellsFor(worktree);
    for (const n of shells.numbers) shells.close(n);
  },
});
services.commands.register<ShellTab>({
  id: 'terminal.closeOtherTabs',
  label: 'Close Other Tabs',
  enabled: (tab) => onTab(tab) && shellsFor(tab.worktree).numbers.length > 1,
  run: ({ worktree, number }) => {
    const shells = shellsFor(worktree);
    for (const n of shells.numbers) if (n !== number) shells.close(n);
  },
});
for (const command of ['terminal.closeTab', 'terminal.closeAllTabs', 'terminal.closeOtherTabs']) {
  services.menus.contribute({ menu: 'terminal/tab', item: { command }, group: 'b' });
}

/** The Terminal tool window's tabs: the active worktree's shells. */
function TerminalTabs() {
  return () => {
    const env = active();
    // In a plain browser there are no terminals to show tabs for.
    if (!env || !window.cerebro) return null;
    const shells = shellsFor(env.id);
    // At once, not a frame later: keys typed meanwhile went to the + button, whose Space opened
    // yet another tab.
    const focus = () => {
      shells.view(shells.active)?.focus();
    };
    return (
      <ToolTabs
        tabs={() =>
          shells.numbers.map((number) => ({
            id: String(number),
            title: shells.titleOf(number),
            active: shells.active === number,
            select: () => {
              shells.select(number);
              focus();
            },
            close: () => {
              shells.close(number);
            },
            contextMenu: (event: MouseEvent) => {
              openContextMenu(services, 'terminal/tab', event, { worktree: env.id, number });
            },
          }))
        }
        add={{
          label: 'New Tab',
          run: () => {
            shells.add();
            focus();
          },
        }}
      />
    );
  };
}

const notificationMenu: OpenNotificationMenu = (notification, anchor) => {
  openNotificationMenu(services, notification, anchor);
};

/** A tool window's title button that opens a menu below it: Options, IntelliJ's gear, say. */
function menuButton(label: string, menu: string, name: string) {
  return (
    <button
      type="button"
      class="cerebro-toolbar-button"
      aria-label={label}
      data-menu={menu}
      ref={tooltip({ text: () => label, placement: 'below' })}
      on:click={(event) => {
        const anchor = event.currentTarget as HTMLElement;
        openMenu(services, menu, { anchor, placement: 'below' }, { owner: anchor });
      }}
    >
      {icon(name)}
    </button>
  );
}

/** A file's path from its worktree's top; none for one that isn't the worktree's, a scratch file say. */
const pathIn = (worktree: string, path: string) =>
  path.startsWith(`${worktree}/`) ? path.slice(worktree.length + 1) : undefined;

/** A file of the active worktree as last committed; none for one that isn't in it. */
function committedIn(path: string) {
  const env = (active() as Environment).id;
  const inside = pathIn(env, path);
  return inside === undefined ? undefined : committedText(env, inside);
}

/** A tool window's content for the active environment: switching environments switches it. */
function Content(props: { id: string }) {
  if (props.id === 'project') return <Files />;
  if (props.id === 'commit') return <CommitWindow services={services} open={openTab} />;
  if (props.id === 'agentChanges') return <AgentChangesView services={services} open={openTab} />;
  if (props.id === 'git') return <GitWindow services={services} open={openTab} />;
  if (props.id === 'terminal') return <TerminalPane />;
  if (props.id === 'find') return <FindView open={navigation.openAt} />;
  if (props.id === 'todo') {
    return <TodoView file={() => activeFile()?.id} open={navigation.openAt} />;
  }
  if (props.id === 'hierarchy') {
    return <HierarchyView services={services} open={navigation.openAt} />;
  }
  if (props.id === 'stackTrace') return <StackTraceView open={navigation.openAt} />;
  if (props.id === 'npm') return <NpmView services={services} runScript={runScript} />;
  if (props.id === 'tests') return <TestsView services={services} open={navigation.openAt} />;
  if (props.id === 'documentation') {
    return (
      <DocumentationWindow
        file={() => activeFile()?.id}
        caret={() => {
          const file = activeFile();
          return file && carets.get(file.id);
        }}
        document={documentFor}
        documentation={(asked) => navigation.documentation(asked)}
        link={openLink}
      />
    );
  }
  if (props.id === 'structure') {
    const view = (
      <StructureView
        file={() => activeFile()?.id}
        document={documentFor}
        symbols={(path, text) => navigation.structure(path, text)}
        inherited={(path, text) => navigation.inherited(path, text)}
        committed={committedIn}
        show={(at, focus) => {
          if (focus) jumpTo(at);
          else navigation.openAt(at, false);
        }}
        caret={() => {
          const file = activeFile();
          return file && carets.get(file.id);
        }}
      />
    );
    return (
      <div class="playground-occurrences">
        {() => {
          const env = active();
          return env && !hostFor(env.id) ? (
            <p class="playground-project__empty">The structure shows in the desktop app.</p>
          ) : (
            view
          );
        }}
      </div>
    );
  }
  if (props.id === 'bookmarks') {
    return <BookmarksView go={goToBookmark} services={services} />;
  }
  if (props.id === 'review') {
    return (
      <ReviewView
        go={(note) => {
          navigation.openAt({ path: note.path, line: note.line, column: 0 });
        }}
        send={sendReview}
        services={services}
      />
    );
  }
  if (props.id === 'vcsChanges') return <DiffWithWorkingTree services={services} open={openTab} />;
  if (props.id === 'agentSessions')
    return (
      <AgentSessions
        open={(id, prompt) => {
          if (prompt !== undefined) showChat(id, prompt);
          openSession(id);
        }}
        menu={(event, ids) => {
          // Its menu's event, from inside its row.
          const row = (event.target as Element).closest('.cerebro-tree-row') as Element;
          openContextMenu(services, SESSION_MENU, event, { ids, row });
        }}
        groupMenu={(event, group) => {
          openContextMenu(services, GROUP_MENU, event, { group });
        }}
      />
    );
  if (props.id === 'notifications') {
    return <NotificationsTimeline notifications={notifications} onMenu={notificationMenu} />;
  }
  if (props.id === 'problems') {
    return (
      <ProblemsView
        services={services}
        file={() => editor()?.activeGroup.active}
        openAt={jumpTo}
        vertical={() => {
          const anchor = layout.toolWindows.windows.get('problems')?.anchor;
          return anchor === 'left' || anchor === 'right';
        }}
        problems={(path, text) =>
          askProblems(path, (soFar) => navigation.problems(path, text, soFar))
        }
      />
    );
  }
  const view = views.get(props.id);
  if (view) return <PluginView view={view} />;
  // Content is drawn only for the windows registered.
  const { title } = layout.toolWindows.windows.get(props.id) as ToolWindowSpec;
  return () => (
    <ul class="playground-list">
      {Array.from({ length: 12 }, (_, i) => (
        <li>
          {active()?.name ?? 'none'} · {title} item {i + 1}
        </li>
      ))}
    </ul>
  );
}

// The desktop app keeps the display scale chosen, for its next start.
effect(() => {
  window.cerebro?.display.setScale(String(globalSettings.get('appearance.displayScale')));
  return undefined;
});

// The theme follows its setting.
effect(() => {
  applyTheme(dark.get());
  return undefined;
});
followCompact(globalSettings);

installAppScrollbars(mac);

/** A file's document in the editor, as the environment's settings say. */
function Code(props: { path: string; env: string }) {
  const settings = settingsFor(props.env);
  const indent = () => indentFor(props.path, settings);
  void askEditorConfig(props.path);
  const loaded = signal<EditorDocument | { error: string } | undefined>(undefined);
  /** The editor's top line, which a Markdown file's preview follows. */
  const topLine = signal(0);
  const inside = pathIn(props.env, props.path);
  const looks = looksOf(props.path, props.env);
  const marked = inside === undefined ? undefined : committedOf(props.env, inside, settings);
  onCleanup(() => marked?.dispose());
  void documentFor(props.path, () => sampleText(props.path)).then((result) => {
    if (!('error' in result)) result.start = filePlaces.placeOf(props.path, result);
    loaded.set(result);
    if (!('error' in result) && navigation.available()) {
      navigation.opened(props.path, result.text.peek().toString());
    }
  });
  return (
    <div
      class="playground-code"
      on:contextmenu={(event) => {
        editorMenu(event, props.path, 'editor/content');
      }}
      on:focusout={() => {
        // The editor's file is saved when the focus leaves it, for the window or somewhere else in
        // it. A move inside the editor stays in its shadow root: it doesn't come out as a focusout.
        saveFiles([props.path]).catch(reportSaving);
      }}
    >
      {() => {
        const state = loaded.get();
        if (!state) return <p class="playground-code__note">Loading…</p>;
        if ('error' in state) {
          return (
            <p class="playground-code__note">
              Can’t open {props.path}: {state.error}
            </p>
          );
        }
        const asked = (doc: EditorDocument, at: { line: number; column: number }) => ({
          path: props.path,
          text: doc.text.peek().toString(),
          ...at,
        });
        const code = (
          <CodeEditor
            path={props.path}
            document={state}
            reveal={() => reveals.get(props.path)}
            focus={() => focusing.get(props.path)}
            onCaret={(at, selected) => {
              carets.set(props.path, at);
              filePlaces.moved(props.path, state, { caret: at });
              if (selected) selections.set(props.path, selected);
              else selections.delete(props.path);
            }}
            // A click or the text's start or end, as IntelliJ's: a place left, for Back. The
            // editor's tab is the active one: a click focuses it first.
            onLeave={(from) => {
              history()?.record(from);
            }}
            onScroll={(top) => {
              tops.set(props.path, top);
              topLine.set(top);
              filePlaces.moved(props.path, state, { top });
            }}
            onFold={(folds) => {
              filePlaces.moved(props.path, state, { folds });
            }}
            annotate={() => annotationFor(props.path)}
            bookmarks={() => bookmarkMarks(props.env, props.path)}
            coverage={() => coverageOf(props.env, props.path)}
            onGutterMenu={(line) => {
              gutterLine = line;
            }}
            onBookmarksMoved={(lines) => {
              moveBookmarks(props.env, props.path, lines);
            }}
            {...(marked
              ? {
                  committed: marked.committed,
                  commit: commitOf(props.env, inside as string),
                  onShowDiff: (line: number) => {
                    openTab(diffTab(inside as string), undefined, line);
                  },
                }
              : {})}
            {...fileNotes(props.env, props.path)}
            {...(navigation.available()
              ? {
                  onGoToDefinition: (name: string, at: { line: number; column: number }) =>
                    void navigation.goToDefinition(name, asked(state, at)),
                  onGoToImplementation: (name: string, at: { line: number; column: number }) =>
                    void navigation.goToImplementation(name, asked(state, at)),
                  onGoToTypeDeclaration: (name: string, at: { line: number; column: number }) =>
                    void navigation.goToTypeDeclaration(name, asked(state, at)),
                  onGoToSuperMethod: (at: { line: number; column: number }) =>
                    void navigation.goToSuperMethod(asked(state, at)),
                  onMethod: (at: { line: number; column: number }, down: boolean) =>
                    void navigation.goToMethod(asked(state, at), down),
                  onFindUsages: (name: string, at: { line: number; column: number }) =>
                    void findUsages(name, asked(state, at)),
                  onShowUsages: (name: string, at: { line: number; column: number }) =>
                    void navigation.showUsages(name, asked(state, at)),
                  onContextActions: (
                    at: { line: number; column: number },
                    caret: Pick<Element, 'getBoundingClientRect'>,
                  ) => {
                    const here = asked(state, at);
                    void navigation.contextActions(
                      here,
                      caret,
                      state,
                      typoActions(here, props.env, (at, name) => navigation.rename(at, name)),
                    );
                  },
                  hasContextActions: (at: { line: number; column: number }) => {
                    const here = asked(state, at);
                    return navigation.hasContextActions(here, typoActions(here, props.env));
                  },
                  usages: (at: { line: number; column: number }) =>
                    navigation.usages(asked(state, at)),
                  documentation: (at: { line: number; column: number }) =>
                    navigation.documentation(asked(state, at)),
                  onLink: openLink,
                  onPinDocumentation: showDocumentation,
                  quickDefinition: (at: { line: number; column: number }) =>
                    navigation.quickDefinition(asked(state, at)),
                  parameterInfo: (text: string, at: { line: number; column: number }) =>
                    navigation.signatures({ path: props.path, text, ...at }),
                  renaming: (at: { line: number; column: number }) =>
                    navigation.renaming(asked(state, at)),
                  onRename: (at: { line: number; column: number }, name: string) =>
                    navigation.rename(asked(state, at), name),
                  // The whole file as the settings say, a part as the file's indent, as IntelliJ's
                  // (DetectableIndentOptionsProvider.useOnFullReformat); its editor says which as
                  // it opens.
                  formatPasted: (text: string, range: { from: number; to: number }) =>
                    formattedPaste({ path: props.path, text, range }),
                  format: (range?: Parameters<AskFormat>[0]) =>
                    navigation.format(
                      { path: props.path, text: state.text.peek().toString() },
                      range ? (indents.get(props.path) as { indent: Indent }).indent : indent(),
                      tabSizeFor(props.path, settings),
                      range,
                    ),
                  completions: (
                    text: string,
                    at: { line: number; column: number },
                    matching: boolean,
                  ) => navigation.completions({ path: props.path, text, ...at }, matching),
                  completionIcon: letterIcon,
                  resolveCompletion: (item: CompletionItem) =>
                    navigation.completionDetails(props.path, item),
                  canGoToDefinition: (name: string, at: { line: number; column: number }) =>
                    navigation.hasDefinition(name, asked(state, at)),
                  marks: (text: string) => {
                    const scripts = scriptMarks(props.path, text);
                    if (scripts) return Promise.resolve(scripts);
                    return Promise.all([
                      testMarks(props.env, props.path, text),
                      navigation.markers(props.path, text),
                    ]).then(([tests, others]) => [...tests, ...(others ?? [])]);
                  },
                  codeVision: () => {
                    const kinds = visionShown(settings);
                    return kinds.length === 0
                      ? undefined
                      : (text: string) => navigation.codeVision(props.path, text, kinds);
                  },
                  elsewhere: () =>
                    [changesIn(props.env), runsOf(props.path), lintersIn(props.env)].join(),
                  inlays: () => {
                    const kinds = inlaysShown(settings);
                    return kinds.length === 0
                      ? undefined
                      : (text: string) => navigation.inlays(props.path, text, kinds);
                  },
                  inlaysExcluded: () => inlaysExcluded(settings),
                  onInlayLink: jumpTo,
                  // As IntelliJ's click on a definition's author: Annotate.
                  onCodeAuthor: () => void services.commands.execute('vcs.annotate'),
                  folds: (text: string) => navigation.folds(props.path, text),
                  foldedFirst: () => foldedFirst(settings),
                  scopes: (text: string) => navigation.structure(props.path, text),
                  onMark: (mark: Mark) => {
                    if (mark.kind !== 'run') void navigation.goToMarked(mark);
                    else if (scriptMarks(props.path, '')) {
                      void runScript(props.env, props.path, mark.name);
                    } else void runTests(props.env, props.path, mark.line);
                  },
                  problems: (text: string, soFar: SoFar) =>
                    askProblems(
                      props.path,
                      (soFar) => navigation.problems(props.path, text, soFar),
                      soFar,
                    ),
                  onShowProblems: () => {
                    showProblemsTab('file');
                    layout.toolWindows.show('problems');
                  },
                }
              : {})}
            fontSize={() => editorFontSize(settings)}
            {...looks}
            breadcrumbs={() => breadcrumbsPlace(settings)}
            methodSeparators={() => settings.get('editor.methodSeparators') as boolean}
            pairs={() => pairsTyped(settings)}
            colourPreviews={() => settings.get('editor.colorPreview') as boolean}
            stickyLines={() => stickyLinesMost(settings)}
            tabSize={() => tabSizeFor(props.path, settings)}
            todos={todosFound}
            typos={() => misspelledIn(props.env)}
            indent={indent}
            detectIndent={() =>
              detecting(settings) && !declined.has(props.path) && !indentSaid(props.path)
            }
            onIndent={(used, detected) => indents.set(props.path, { indent: used, detected })}
            keys={() => editorKeys(services.keymap)}
            mouse={() => editorMouseNow.get()}
          />
        );
        return isMarkdown(props.path) ? (
          <MarkdownEditor
            path={props.path}
            editor={code}
            text={() => state.text.get().toString()}
            line={() => topLine.get()}
            open={navigation.open}
            openAt={navigation.openAt}
            textOf={textOf}
          />
        ) : isSvg(props.path) ? (
          <SvgEditor
            path={props.path}
            editor={code}
            text={() => state.text.get().toString()}
            services={services}
          />
        ) : (
          code
        );
      }}
    </div>
  );
}

/**
 * A changed file's diff, read through the host: as last committed against as it is, or at two
 * commits (an agent's turn's snapshots). As it is, its right side is the file's document, as
 * IntelliJ's: its edits, unsaved too, and edited there.
 */
function Diff(props: {
  path: string;
  env: string;
  range: Range | undefined;
  /** The line of the file as it is the caret starts at, if not the first change. */
  line?: number | undefined;
  /** One of several down a page (`DiffViewerProps`). */
  within?: DiffViewerProps['within'];
}) {
  const settings = settingsFor(props.env);
  const host = hostFor(props.env);
  if (!host) return <p class="playground-code__note">Diffs show in the desktop app.</p>;
  const file = `${props.env}/${props.path}`;
  // The file as it is, but for a diff between two commits.
  const text = () => documentRead(file)?.text.get().toString();
  const document =
    props.range?.to !== undefined
      ? undefined
      : {
          text,
          edit: (text: string) => {
            documentRead(file)?.replace(text);
          },
          ...serverAsks(
            (method, params) => host.request(method, params),
            { worktree: props.env, path: file, text },
            {
              navigate: navigateFrom,
              rename: renameTypo,
              accept: acceptWord,
              link: openLink,
              mouse: () => editorMouseNow.get(),
            },
          ),
          elsewhere: () => [changesIn(props.env), lintersIn(props.env)].join(),
        };
  // Read again as a commit's made, whoever made it, for HEAD's side; and with the focus back, as in a
  // diff's window, for a file that's no document: an image an agent wrote over.
  const refs = computed(() => stateOf(props.env).refs);
  /** The other file, where it's compared with one: read again once its edits are saved. */
  const other = props.range && otherFile(props.range, props.path);
  const otherEdited = () => other !== undefined && documentRead(other)?.modified.get();
  const focused = signal(0);
  const refocus = () => {
    focused.set(focused.peek() + 1);
  };
  if (document) {
    window.addEventListener('focus', refocus);
    onCleanup(() => {
      window.removeEventListener('focus', refocus);
    });
  }
  return (
    <FileDiff
      services={services}
      path={props.path}
      {...(document ? { version: () => [refs.get(), focused.get(), otherEdited()] } : {})}
      read={async () => {
        const diff = host.request('git.diff', {
          path: props.env,
          file: props.path,
          ...inChosen(file),
          ...props.range,
        });
        // The document read first, if it can be; between commits, for the notes alone.
        const read = documentFor(file);
        if (document) await read;
        return (await diff) as DiffSides;
      }}
      titles={sideTitles(props.range, currentBranch(props.env), props.path)}
      {...(props.line === undefined ? {} : { scrollTo: { line: props.line } })}
      {...(document ? { document } : { now: () => documentRead(file)?.text.get().toString() })}
      stickyLines={() => stickyLinesMost(settings)}
      swapped={props.range?.swapped}
      commit={props.range ? undefined : commitOf(props.env, props.path)}
      {...(props.within || !sidesSwapped(props.env, props.path, props.range)
        ? {}
        : { navigation: (button) => button('diff.swapSides') })}
      within={props.within}
      annotations={annotatingDiff(services, {
        worktree: props.env,
        path: props.path,
        range: props.range,
      })}
      worktree={props.env}
      fontSize={() => editorFontSize(settings)}
      tabSize={askedTabSize(file, settings)}
    />
  );
}

/** Pretend contents for a sample file: code-like lines, long enough to show soft wrapping. */
function sampleText(path: string): string {
  return Array.from({ length: 60 }, (_, i) =>
    i === 0
      ? `// ${path}`
      : `${i % 5 === 0 ? '\t' : ''}const value${String(i)} = compute(${String(i)}, '${path}', 'a long argument that shows soft wrapping');`,
  ).join('\n');
}

function NoEnvironment() {
  return (
    <div class="playground-editor">
      <h1>No environment open</h1>
      <p>Open a worktree with the + after the environment tabs, or from the toolbar.</p>
    </div>
  );
}

function Empty() {
  return (
    <div class="playground-editor">
      <h1>No files open</h1>
      <p>
        Open one from the Project tool window. Drag tabs to reorder them, move them to another
        group, or drop them near a group's edge to split it.
      </p>
    </div>
  );
}

/** A session's tab: its terminal, or its Chat. */
function SessionPane({ session, worktree }: { session: string; worktree: string }) {
  const terminal = sessionTerminal(session, worktree)?.element;
  if (!terminal) {
    return <p class="playground-project__empty">Sessions run in the desktop app.</p>;
  }
  const toTerminal = () => {
    showTerminal(session);
    // Shown by now: what's asked there is answered with the keyboard.
    sessionTerminal(session, worktree)?.focus();
  };
  // Opened from a list or as a new one, it takes the keyboard, as a file's editor does: once a time.
  const { id: tab } = sessionTab(session);
  const focus = effect(() => {
    if (focusing.get(tab) === undefined) return undefined;
    // After the current task: a new tab isn't in the document yet.
    queueMicrotask(() => {
      focusing.delete(tab);
      if (viewOf(session) !== 'chat') sessionTerminal(session, worktree)?.focus();
      else {
        document
          .querySelector<HTMLElement>('.cerebro-editor-tab-content--active .playground-chat__field')
          ?.focus();
      }
    });
    return undefined;
  });
  onCleanup(() => {
    focus.dispose();
  });
  // Its terminal, kept as the view switches.
  return () =>
    viewOf(session) === 'chat' ? (
      <ChatView
        id={session}
        send={(text) => {
          sendPrompt(session, text);
        }}
        pick={(command) => {
          sendPrompt(session, command);
          toTerminal();
        }}
        answer={toTerminal}
        open={openLinked}
      />
    ) : (
      terminal
    );
}

render(
  () => (
    <ShellLayout
      layout={layout}
      only={editorOnly}
      hides={barHidden}
      content={(id) => <Content id={id} />}
      editor={() => (
        <EnvironmentEditors
          environments={workspace}
          editor={(env) => (
            <EditorAreaView
              area={env.editor}
              title={(tab) => shownTitle(tab, env.editor)}
              tip={shownTip}
              content={(tab) => {
                // A kept tab's own worktree's, in every environment.
                const at = workspace.keptIn(tab.id) ?? env.id;
                const session = sessionOf(tab.id);
                if (session !== undefined) {
                  const known = computed(() => sessionsRead(at));
                  return () => known.get() && <SessionPane session={session} worktree={at} />;
                }
                const compared = compareRefs(tab.id);
                if (compared) {
                  return (
                    <CompareBranches
                      worktree={at}
                      {...compared}
                      services={services}
                      open={openTab}
                    />
                  );
                }
                const all = allDiffsOf(tab.id);
                if (all) {
                  const host = hostFor(at);
                  return host ? (
                    <AllDiffs
                      services={services}
                      host={host}
                      worktree={at}
                      {...all}
                      open={(path) => {
                        navigation.open(fileTab(at, path));
                      }}
                      diff={(path, within) => (
                        <Diff path={path} env={at} range={all.range} within={within} />
                      )}
                    />
                  ) : (
                    <p class="playground-code__note">Diffs show in the desktop app.</p>
                  );
                }
                if (isBlankDiff(tab.id)) {
                  return <BlankDiff services={services} id={tab.id} worktree={at} />;
                }
                if (isBoard(tab.id)) return <Board worktree={at} services={services} />;
                const diff = diffPath(tab.id);
                if (diff !== undefined) {
                  const line = tabLines.get(tab.id);
                  tabLines.delete(tab.id);
                  return <Diff path={diff} env={at} range={diffRange(tab.id)} line={line} />;
                }
                const version = revisionOf(tab.id);
                if (version && isImage(version.path)) {
                  return (
                    <RepositoryImage
                      host={hostFor(at)}
                      worktree={at}
                      {...version}
                      tab={tab.id}
                      services={services}
                    />
                  );
                }
                if (version) {
                  const settings = settingsFor(at);
                  const line = tabLines.get(tab.id);
                  tabLines.delete(tab.id);
                  return (
                    <RepositoryVersion
                      host={hostFor(at)}
                      worktree={at}
                      {...version}
                      line={line}
                      annotate={() => annotationFor(tab.id)}
                      onContextMenu={(event) => {
                        editorMenu(event, tab.id, undefined);
                      }}
                      fontSize={() => editorFontSize(settings)}
                      tabSize={askedTabSize(`${at}/${version.path}`, settings)}
                      looks={looksOf(tab.id, at)}
                    />
                  );
                }
                return isImage(tab.id) ? (
                  <ImageTab path={tab.id} services={services} />
                ) : (
                  <Code path={tab.id} env={at} />
                );
              }}
              icon={(tab) =>
                sessionOf(tab.id) !== undefined ? (
                  <SessionIcon id={sessionOf(tab.id) as string} />
                ) : (
                  () => (globalSettings.get('editor.tabs.icons') ? tabIcon(tab.id) : null)
                )
              }
              tabStyle={tabStyle}
              hasErrors={(tab) => hasErrors(tab.id)}
              titleClass={(tab) => fileStatusClass(tab.id)}
              detail={(tab) => {
                // A session's: where it's working.
                const session = agentSessions.get(sessionOf(tab.id) ?? '');
                if (session) {
                  const shows = globalSettings.get('editor.sessionTabs') as SessionTabShows;
                  return placeInTab(session, shows, env.id);
                }
                const at = workspace.keptIn(tab.id);
                const owner = workspace.open.find((e) => e.id === at);
                return owner && owner !== env ? envName(owner.id, owner.name) : undefined;
              }}
              tabActions={(tab, group) =>
                isPreviewedTab(tab.id)
                  ? previewActions(services.commands, { group: group.id, tab: tab.id })
                  : sessionOf(tab.id) !== undefined
                    ? (['terminal', 'chat'] as const).map((view) => (
                        <ToolbarButton
                          commands={services.commands}
                          command={`agentSessions.view.${view}`}
                          icon={() => icon(view)}
                          context={() => ({ group: group.id, tab: tab.id })}
                        />
                      ))
                    : null
              }
              empty={() => <Empty />}
              // As WebStorm's: the editor alone, and the tool windows back.
              onTabDoubleClick={() => void services.commands.execute('view.hideToolWindows')}
              onTabContextMenu={(event, group, tab) =>
                openContextMenu(services, 'editor/tab', event, {
                  group: group.id,
                  tab: tab.id,
                  tabMenu: true,
                })
              }
            />
          )}
          empty={() => <NoEnvironment />}
        />
      )}
      icon={icon}
      header={() => [
        <Header />,
        <EnvironmentTabs
          environments={workspace}
          badge={(env) => <AgentBadge worktree={env.id} />}
          label={(env) => () => {
            const tab = env.editor.activeGroup.activeTab;
            const file = tab && tabTitle(tab);
            const name = envName(env.id, env.name);
            return file === undefined ? name : `${name} – ${file}`;
          }}
          onAdd={(button) => {
            openMenu(
              services,
              'toolbar/environments',
              { anchor: button, placement: 'below' },
              { owner: button },
            );
          }}
          onContextMenu={(event, env) => openContextMenu(services, 'env/tab', event, env)}
        />,
      ]}
      footer={() => (
        <StatusBarView
          bar={status}
          commands={services.commands}
          openMenu={(menu, anchor, context) => {
            openMenu(services, menu, { anchor, placement: 'below' }, { context });
          }}
          icon={icon}
          shortcut={shortcutOf}
        />
      )}
      tabs={(id) =>
        id === 'terminal' ? (
          <TerminalTabs />
        ) : id === 'commit' ? (
          <CommitTabs />
        ) : id === 'git' ? (
          <GitTabs services={services} />
        ) : id === 'todo' ? (
          <TodoTabs />
        ) : id === 'problems' ? (
          <ProblemsTabs file={() => editor()?.activeGroup.active} />
        ) : id === 'find' ? (
          <FindTabs
            contextMenu={(event, tab) => {
              openContextMenu(services, FIND_TAB_MENU, event, tab);
            }}
          />
        ) : null
      }
      actions={(id) =>
        id === 'project'
          ? [
              <ToolbarButton
                commands={services.commands}
                command="project.selectOpenedFile"
                icon={icon('locate')}
              />,
              menuButton('Options', 'project/options', 'more'),
            ]
          : id === 'find' || id === 'todo'
            ? [
                // Before Preview Source, as IntelliJ's usage view toolbar.
                id === 'todo' && menuButton('Filter TODO Items', TODO_FILTER, 'filter'),
                id === 'find' && (
                  <ToolbarButton
                    commands={services.commands}
                    command="find.rerun"
                    icon={icon('refresh')}
                  />
                ),
                menuButton('Group By', FIND_GROUP_BY, 'groupBy'),
                <ToolbarButton
                  commands={services.commands}
                  command="find.preview"
                  icon={icon('previewDetails')}
                />,
                <ToolbarButton
                  commands={services.commands}
                  command="find.autoscrollToSource"
                  icon={icon('autoscroll')}
                />,
              ]
            : id === 'agentSessions'
              ? [
                  <ToolbarButton
                    commands={services.commands}
                    command="agentSessions.new"
                    icon={icon('add')}
                  />,
                  <ToolbarButton
                    commands={services.commands}
                    command="agentSessions.history"
                    icon={icon('history')}
                  />,
                  <ToolbarButton
                    commands={services.commands}
                    command="board.open"
                    icon={icon('board')}
                  />,
                  <ToolbarButton
                    commands={services.commands}
                    command="agentSessions.follow"
                    icon={icon('locate')}
                  />,
                  menuButton('View Options', SESSIONS_VIEW, 'groupBy'),
                ]
              : id === 'structure'
                ? [
                    menuButton('View Options', STRUCTURE_VIEW, 'groupBy'),
                    menuButton('Options', STRUCTURE_OPTIONS, 'more'),
                  ]
                : null
      }
      shortcut={(id) => shortcutOf(`view.tool.${id}`)}
    />
  ),
  document.getElementById('app') as HTMLElement,
);
// Balloons show over the window, in its bottom right corner.
render(
  () => <NotificationBalloons notifications={notifications} onMenu={notificationMenu} />,
  document.body,
);
