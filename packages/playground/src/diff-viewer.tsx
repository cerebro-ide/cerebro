// A diff with its toolbar, as IntelliJ's diff viewer: Previous and Next Difference (Shift+F7 and
// F7), what a diff window puts after them (Jump to Source, its files), Collapse Unchanged
// Fragments, the viewer (side by side or unified), and the Settings gear with Synchronize
// Scrolling, the policies (Ignore Differences and Highlighting Differences) and Appearance. The
// settings are kept for every diff, as IntelliJ keeps its diff settings, and the diffs open take
// them at once.

import { formatSequence, type Keymap } from '@cerebro-ide/commands';
import { onCleanup, type Child } from '@cerebro-ide/jsx';
import { effect, signal, untracked, type Signal } from '@cerebro-ide/reactive';
import {
  DiffEditor,
  UnifiedDiffEditor,
  HIGHLIGHT_POLICIES,
  IGNORE_POLICIES,
  type DiffControl,
  type DiffNavigation,
  type DiffReading,
  type FileActions,
  type AskProblems,
  type AskScopes,
  type Problem,
  type DiffEditorProps,
  type DiffNotesProps,
  type DiffScroll,
  type HighlightPolicy,
  type IgnorePolicy,
  type Place,
} from '@cerebro-ide/ui-editor';
import { openContextMenu, openMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { ToolbarButton } from '@cerebro-ide/ui-toolbar';
import { tooltip } from '@cerebro-ide/ui-tooltip';
import { ImageDiff, type ImageDiffMode } from '@cerebro-ide/ui-image';
import { icon } from './icons.js';
import { imageType } from './images.js';
import { notesInDiff, settleNotes } from './review-notes.js';
import { globalSettings, pairsTyped } from './settings.js';
import { chooseAction, type ContextAction } from './context-actions.js';
import { lintActions, lintFixed, withLinter } from './linters.js';
import { misspelledIn, typoActions } from './spelling.js';
import { coverageOf } from './test-coverage.js';
import { withEdits } from './tidy.js';
import { todosFound } from './todo-words.js';

/** The settings, kept between sessions. */
const OPTIONS_KEY = 'cerebro.diff';

/** IntelliJ's labels (`DiffBundle`'s `option.ignore.policy.*` and `option.highlighting.policy.*`). */
const IGNORE_LABELS: Record<IgnorePolicy, string> = {
  none: 'None',
  trim: 'Trim whitespaces',
  whitespaces: 'Ignore whitespaces',
  whitespacesAndEmptyLines: 'Ignore whitespaces and empty lines',
};
const HIGHLIGHT_LABELS: Record<HighlightPolicy, string> = {
  lines: 'Lines',
  words: 'Words',
  split: 'Split changes',
  characters: 'Characters',
  none: 'None',
};

/**
 * The gear's Appearance, in IntelliJ's order (`SetEditorSettingsActionGroup`), and its names; the
 * breadcrumbs' place there and its name are Cerebro's.
 */
const APPEARANCE = [
  'whitespace',
  'lineNumbers',
  'indentGuides',
  'softWrap',
  'breadcrumbs',
] as const;
const APPEARANCE_LABELS: Record<(typeof APPEARANCE)[number], string> = {
  whitespace: 'Sh&ow Whitespaces',
  lineNumbers: 'Show L&ine Numbers',
  indentGuides: 'Sh&ow Indent Guides',
  softWrap: 'Soft-Wrap',
  breadcrumbs: 'Show Breadcrumbs',
};

/** IntelliJ's two viewers of a text's diff. */
type Viewer = 'sideBySide' | 'unified';

interface Options {
  viewer: Viewer;
  collapse: boolean;
  syncScroll: boolean;
  align: boolean;
  ignore: IgnorePolicy;
  highlight: HighlightPolicy;
  /** The gear's Appearance. */
  whitespace: boolean;
  lineNumbers: boolean;
  indentGuides: boolean;
  softWrap: boolean;
  breadcrumbs: boolean;
  /** Diffs open as editor tabs, not windows of their own. */
  inTab: boolean;
}

/**
 * Collapsed to start with, as IntelliJ's diffs from the Commit tool window, the Log and a file's
 * history, where Cerebro's open (its default elsewhere is expanded: a claim that one default fits
 * here, open to change); scrolling synchronized, nothing ignored and words highlighted, line
 * numbers alone shown, changes not aligned, as IntelliJ's defaults (`TextDiffSettingsHolder`).
 */
function readOptions(): Options {
  const defaults: Options = {
    viewer: 'sideBySide',
    collapse: true,
    syncScroll: true,
    align: false,
    ignore: 'none',
    highlight: 'words',
    whitespace: false,
    lineNumbers: true,
    indentGuides: false,
    softWrap: false,
    breadcrumbs: false,
    inTab: false,
  };
  try {
    const stored = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '{}') as Record<string, unknown>;
    const one = <T extends string>(values: readonly T[], value: unknown, fallback: T) =>
      values.find((v) => v === value) ?? fallback;
    return {
      viewer: stored.viewer === 'unified' ? 'unified' : 'sideBySide',
      collapse: stored.collapse !== false,
      syncScroll: stored.syncScroll !== false,
      align: stored.align === true,
      ignore: one(IGNORE_POLICIES, stored.ignore, defaults.ignore),
      highlight: one(HIGHLIGHT_POLICIES, stored.highlight, defaults.highlight),
      whitespace: stored.whitespace === true,
      lineNumbers: stored.lineNumbers !== false,
      indentGuides: stored.indentGuides === true,
      softWrap: stored.softWrap === true,
      breadcrumbs: stored.breadcrumbs === true,
      inTab: stored.inTab === true,
    };
  } catch {
    return defaults;
  }
}

/**
 * The lines folds leave by each change, from Settings → Tools → Diff & Merge; undefined when
 * folding is turned off there (Disable). Read reactively.
 */
const contextLines = (): number | undefined => {
  const lines = globalSettings.get('diff.contextLines') as string;
  return lines === 'disable' ? undefined : Number(lines);
};

/** The settings, as kept: read as the commands are set up. */
const viewer = signal<Viewer>('sideBySide');
/** The viewer diffs show in, read reactively. */
export const diffViewer = (): Viewer => viewer.get();
const collapse = signal(true);
const syncScroll = signal(true);
const align = signal(false);
const ignore = signal<IgnorePolicy>('none');
const highlight = signal<HighlightPolicy>('words');
const appearance = {
  whitespace: signal(false),
  lineNumbers: signal(true),
  indentGuides: signal(false),
  softWrap: signal(false),
  breadcrumbs: signal(false),
};
/**
 * Whether diffs open as editor tabs, as chosen in a diff's Settings, in this window or another: read
 * as kept, not as a setting of the window's.
 */
export const diffsInTabs = (): boolean => readOptions().inTab;

/** Keeps the window's settings, and `inTab` if given (else as kept, maybe by another window). */
function saveOptions(inTab = diffsInTabs()): void {
  try {
    const options: Options = {
      viewer: viewer.peek(),
      collapse: collapse.peek(),
      syncScroll: syncScroll.peek(),
      align: align.peek(),
      ignore: ignore.peek(),
      highlight: highlight.peek(),
      whitespace: appearance.whitespace.peek(),
      lineNumbers: appearance.lineNumbers.peek(),
      indentGuides: appearance.indentGuides.peek(),
      softWrap: appearance.softWrap.peek(),
      breadcrumbs: appearance.breadcrumbs.peek(),
      inTab,
    };
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Not kept: the next session starts as before.
  }
}

/** Going on (1) or back (-1). */
type Step = 1 | -1;

/** A diff window's other files, where Next and Previous Difference go on past a file's ends. */
export interface DiffFiles {
  /** Whether there's a file `step` away from the one shown; read reactively. */
  has(step: Step): boolean;
  /** Shows it, the caret at its first change going on, at its last coming back. */
  go(step: Step): void;
}

/**
 * Past a file's last difference (or before its first), the first press says to press again, and
 * the second goes on to the next file, as IntelliJ's diff (`DiffDifferenceNavigationAction`, its
 * Go to next file setting on, as it is by default): which way a press made ready, until a
 * difference is gone to or the diff shown is another.
 */
let ready: Step | undefined;
/** The hint saying to press again, while it's shown: any key or scrolling hides it, as IntelliJ's. */
const pressAgain = signal<Step | undefined>(undefined);

/** What the commands ask of a diff: its differences, or several diffs'. */
export type DiffMoves = Omit<DiffControl, 'focus'>;

/** Each viewer's diff, by its element, for a key pressed in it: the one it shows now. */
const diffs = new WeakMap<Element, () => DiffMoves | undefined>();

/**
 * The diff a command acts on: its toolbar's, or the one `element` is (by default, the one with the
 * keyboard).
 */
function diffOf(
  context: unknown,
  element = document.activeElement?.closest('.playground-diff'),
): DiffMoves | undefined {
  if (context && typeof context === 'object' && 'next' in context) return context as DiffMoves;
  return element ? diffs.get(element)?.() : undefined;
}

/**
 * Where a diff shown moves to, and how: IntelliJ's Show Diff in Editor Tab, from a diff window, and
 * Show Diff in Separate Window, from a tab (`MoveDiffEditorAction`).
 */
export interface DiffMove {
  to: 'tab' | 'window';
  /** Whether the diff whose Settings button this is moves (Local History's diff doesn't). */
  moves(button: unknown): boolean;
  /** Moves that diff; diffs open there from now on. */
  move(button: unknown): void;
}

/**
 * The diff's commands and its Settings menu; their keys are the keymaps'. A diff window gives its
 * `files`, for Next and Previous Difference to go on to; in the app, `move` moves diffs between
 * windows and tabs.
 */
export function setupDiffViewer(services: MenuServices, files?: DiffFiles, move?: DiffMove): void {
  const { commands, menus } = services;
  const options = readOptions();
  viewer.set(options.viewer);
  collapse.set(options.collapse);
  syncScroll.set(options.syncScroll);
  align.set(options.align);
  ignore.set(options.ignore);
  highlight.set(options.highlight);
  for (const name of APPEARANCE) appearance[name].set(options[name]);
  for (const [id, label, step] of [
    ['diff.previousDifference', 'Previous Difference', -1],
    ['diff.nextDifference', 'Next Difference', 1],
  ] as const) {
    /** Whether the diff has a difference that way from its caret. */
    const has = (diff: DiffMoves | undefined) =>
      (step > 0 ? diff?.hasNext() : diff?.hasPrevious()) === true;
    /** The diff acted on: in a diff window, its one diff, wherever the keyboard is. */
    const diffFor = (context: unknown) =>
      diffOf(context) ??
      (files ? diffOf(context, document.querySelector('.playground-diff')) : undefined);
    commands.register({
      id,
      label,
      icon: step > 0 ? 'nextDiff' : 'previousDiff',
      enabled: (context) => has(diffFor(context)) || files?.has(step) === true,
      run: (context) => {
        const diff = diffFor(context);
        if (has(diff)) {
          if (step > 0) diff?.next();
          else diff?.previous();
          ready = undefined;
        } else if (ready === step) {
          files?.go(step);
        } else {
          ready = step;
          pressAgain.set(step);
        }
      },
    });
  }
  commands.register({
    id: 'diff.collapseUnchanged',
    label: 'Collapse Unchanged Fragments',
    icon: 'collapseAll',
    // Nothing to fold with folding turned off in Settings.
    enabled: () => contextLines() !== undefined,
    checked: () => collapse.get(),
    run: () => {
      collapse.set(!collapse.peek());
      saveOptions();
    },
  });
  // The viewers, as IntelliJ's chooser: their names, `DiffBundle`'s `*.viewer`.
  for (const [id, label, which] of [
    ['diff.sideBySide', 'Side-by-side viewer', 'sideBySide'],
    ['diff.unified', 'Unified viewer', 'unified'],
  ] as const) {
    commands.register({
      id,
      label,
      icon: which,
      checked: () => viewer.get() === which,
      run: () => {
        viewer.set(which);
        saveOptions();
      },
    });
  }
  // First in the gear, before Synchronize Scrolling, as IntelliJ's (its name, `ActionsBundle`'s
  // Vcs.Diff.ToggleDiffAligningMode in the gear's popup).
  commands.register({
    id: 'diff.alignChanges',
    label: 'Align Changes Highlighting',
    // The unified viewer has one side.
    visible: () => viewer.get() === 'sideBySide',
    checked: () => align.get(),
    run: () => {
      align.set(!align.peek());
      saveOptions();
    },
  });
  menus.contribute({ menu: 'diff/settings', item: { command: 'diff.alignChanges' }, group: 'a' });
  commands.register({
    id: 'diff.syncScroll',
    label: 'Synchronize Scrolling',
    // One editor scrolls alone.
    visible: () => viewer.get() === 'sideBySide',
    checked: () => syncScroll.get(),
    run: () => {
      syncScroll.set(!syncScroll.peek());
      saveOptions();
    },
  });
  menus.contribute({ menu: 'diff/settings', item: { command: 'diff.syncScroll' }, group: 'a' });
  // After them, as IntelliJ's gear puts its Diff.DiffModes (`SetEditorSettingsActionGroup`); each
  // shown where the diff isn't (its names, `ActionsBundle`'s Vcs.Diff.ShowDiffIn*).
  if (move) {
    const id = move.to === 'tab' ? 'diff.showInEditorTab' : 'diff.showInWindow';
    commands.register({
      id,
      label: move.to === 'tab' ? 'Show Diff in Editor Tab' : 'Show Diff in Separate Window',
      visible: (button) => move.moves(button),
      run: (button) => {
        saveOptions(move.to === 'tab');
        move.move(button);
      },
    });
    menus.contribute({ menu: 'diff/settings', item: { command: id }, group: 'a' });
  }
  // Each policy a choice of one, under its heading, as IntelliJ's gear.
  const policy = <T extends string>(
    group: string,
    heading: string,
    name: string,
    labels: Record<T, string>,
    chosen: Signal<T>,
  ) => {
    menus.contribute({ menu: 'diff/settings', item: { heading }, group });
    for (const value of Object.keys(labels) as T[]) {
      const id = `diff.${name}.${value}`;
      commands.register({
        id,
        label: labels[value],
        checked: () => chosen.get() === value,
        run: () => {
          chosen.set(value);
          saveOptions();
        },
      });
      menus.contribute({ menu: 'diff/settings', item: { command: id }, group });
    }
  };
  policy('b', 'Ignore Differences', 'ignore', IGNORE_LABELS, ignore);
  policy('c', 'Highlighting Differences', 'highlight', HIGHLIGHT_LABELS, highlight);
  // Appearance, under its heading, last, as IntelliJ's (its actions' names, `ActionsBundle`).
  menus.contribute({ menu: 'diff/settings', item: { heading: 'Appearance' }, group: 'd' });
  for (const name of APPEARANCE) {
    const id = `diff.${name}`;
    commands.register({
      id,
      label: APPEARANCE_LABELS[name],
      checked: () => appearance[name].get(),
      run: () => {
        appearance[name].set(!appearance[name].peek());
        saveOptions();
      },
    });
    menus.contribute({ menu: 'diff/settings', item: { command: id }, group: 'd' });
  }
}

export interface DiffViewerProps {
  services: MenuServices;
  /** Whose project's words aren't typos; undefined with none open. */
  worktree: string | undefined;
  path: string;
  original: string;
  text: string;
  fontSize: () => number;
  tabSize: () => number;
  /** Where the caret starts: the first change, the last, or a line (`DiffEditorProps`). */
  scrollTo?: DiffScroll;
  /** The diff takes the keyboard as it shows, as IntelliJ's diff window gives it to its editor. */
  focus?: boolean;
  /**
   * What goes after Next Difference, as IntelliJ's diff window has Jump to Source and its files
   * there: made with `button`, a command's button as the toolbar's own.
   */
  navigation?: ((button: (command: string) => Node) => Child) | undefined;
  /** Makes the right side editable: called with its text as it's edited. */
  onEdit?: (text: string) => void;
  /** Makes the left side editable too (`DiffEditorProps`). */
  onEditOriginal?: (text: string) => void;
  /** The file's review notes, on the right side. */
  notes?: DiffNotesProps;
  /** The side that's the file as it is (`DiffEditorProps`). */
  fileSide?: 'a' | 'b';
  /** Each side's first line's number in its file, where they're parts of files (`DiffEditorProps`). */
  firstLines?: readonly [number, number];
  /** The symbols of the side that's the file as it is (`DiffEditorProps`). */
  scopes?: AskScopes;
  /** Asks for the problems of the file as it is, and again as what `elsewhere` reads changes. */
  problems?: AskProblems;
  /** What it says of its code at a place. */
  reading?: DiffReading;
  elsewhere?: () => unknown;
  /** The lines of that side the tests ran (`DiffEditorProps`). */
  coverage?: DiffEditorProps['coverage'];
  /** The most sticky lines on that side, read reactively. */
  stickyLines?: (() => number) | undefined;
  /** What of the file goes into the next commit (`DiffEditorProps`). */
  commit?: DiffEditorProps['commit'];
  /** The sides' annotations, and their gutters' menu (`DiffEditorProps`). */
  annotations?: Pick<DiffEditorProps, 'annotate' | 'onGutterMenu'> | undefined;
  /**
   * One of several down a page (all-diffs.tsx), which has the toolbar: as high as its text, its
   * sides' changes lined up, as they scroll with the page; given the diff's controls once it shows.
   */
  within?: ((diff: DiffControl) => void) | undefined;
}

/** A diff's toolbar, for the diff `control` is of; `navigation` goes after Next Difference. */
export function DiffToolbar(props: {
  services: MenuServices;
  control: () => DiffMoves | undefined;
  navigation?: DiffViewerProps['navigation'];
}): Node {
  const { services } = props;
  const shortcut = (command: string) => () => {
    const { keymap } = services;
    const key = keymap?.shortcutsFor(command)[0];
    // A key: there's a keymap.
    return key === undefined ? undefined : formatSequence(key, (keymap as Keymap).platform);
  };
  const button = (command: string) => (
    <ToolbarButton
      commands={services.commands}
      command={command}
      icon={icon(services.commands.get(command)?.icon as string)}
      shortcut={shortcut(command)}
      context={props.control}
    />
  );
  return (
    <div
      class="playground-diff__toolbar"
      role="toolbar"
      aria-label="Diff"
      on:mousedown={(event) => {
        // The diff keeps the keyboard, as IntelliJ gives it back from its toolbar.
        event.preventDefault();
      }}
    >
      {button('diff.previousDifference')}
      {button('diff.nextDifference')}
      {props.navigation?.(button)}
      <span class="playground-diff__separator" />
      {button('diff.collapseUnchanged')}
      <div class="playground-diff__viewers" role="group" aria-label="Viewer">
        {button('diff.sideBySide')}
        {button('diff.unified')}
      </div>
      <button
        type="button"
        class="cerebro-toolbar-button"
        aria-label="Settings"
        data-menu="diff/settings"
        ref={tooltip({ text: () => 'Settings', placement: 'below' })}
        on:click={(event) => {
          const anchor = event.currentTarget as HTMLElement;
          openMenu(
            services,
            'diff/settings',
            { anchor, placement: 'below' },
            { owner: anchor, context: anchor },
          );
        }}
      >
        {icon('settings')}
      </button>
    </div>
  );
}

/** Makes `element` the diff its keys act on: the one `control` is of. */
export function diffIn(element: Element, control: () => DiffMoves | undefined): void {
  diffs.set(element, control);
}

/** The file whose diff, among several, an element is in (all-diffs.tsx). */
export const fileAmong = (element: Element | null): string | undefined =>
  element?.closest<HTMLElement>('.playground-all-diffs__file')?.dataset['path'];

/** A diff and its toolbar. */
export function DiffViewer(props: DiffViewerProps): Node {
  const { services, within } = props;
  const control = signal<DiffControl | undefined>(undefined);
  const { onEdit, onEditOriginal } = props;
  /** The two texts as edited here: what another viewer starts with. */
  const texts = { original: props.original, text: props.text };
  const editors = () => {
    // The viewer chosen, made again when another is.
    const shared = {
      path: props.path,
      ...texts,
      fontSize: props.fontSize,
      tabSize: props.tabSize,
      todos: todosFound,
      typos: () => misspelledIn(props.worktree),
      ...(props.coverage ? { coverage: props.coverage } : {}),
      pairs: () => pairsTyped(globalSettings),
      collapse: () => collapse.get() && contextLines() !== undefined,
      context: () => contextLines() ?? 0,
      ignore: () => ignore.get(),
      highlight: () => highlight.get(),
      whitespace: () => appearance.whitespace.get(),
      lineNumbers: () => appearance.lineNumbers.get(),
      indentGuides: () => appearance.indentGuides.get(),
      softWrap: () => appearance.softWrap.get(),
      breadcrumbs: () => appearance.breadcrumbs.get(),
      ...(within ? { still: true } : {}),
      control: (diff: DiffControl) => {
        control.set(diff);
        within?.(diff);
        if (props.focus) diff.focus();
      },
      ...(props.scrollTo ? { scrollTo: props.scrollTo } : {}),
      ...(onEdit
        ? {
            onEdit: (text: string) => {
              texts.text = text;
              onEdit(text);
            },
          }
        : {}),
      ...(onEditOriginal
        ? {
            onEditOriginal: (text: string) => {
              texts.original = text;
              onEditOriginal(text);
            },
          }
        : {}),
      ...(props.fileSide ? { fileSide: props.fileSide } : {}),
      ...(props.scopes ? { scopes: props.scopes } : {}),
      ...(props.problems ? { problems: props.problems } : {}),
      ...(props.reading ? { reading: props.reading } : {}),
      ...(props.elsewhere ? { elsewhere: props.elsewhere } : {}),
      ...(props.stickyLines ? { stickyLines: props.stickyLines } : {}),
      ...props.notes,
      ...props.annotations,
      commit: props.commit,
    };
    return viewer.get() === 'unified' ? (
      <UnifiedDiffEditor {...shared} />
    ) : (
      <DiffEditor
        {...shared}
        syncScroll={() => syncScroll.get()}
        align={() => within !== undefined || align.get()}
        {...(props.firstLines ? { firstLines: props.firstLines } : {})}
      />
    );
  };
  /** The text's menu: what to do with its lines, where some may go into the commit. */
  const textMenu = (event: MouseEvent) => {
    const inGutter = event
      .composedPath()
      .some((e) => e instanceof Element && e.classList.contains('cm-gutters'));
    if (props.commit && !inGutter) openContextMenu(services, 'diff/content', event);
  };
  if (within) {
    return (
      <div class="playground-diff__within" on:contextmenu={textMenu}>
        {editors}
      </div>
    );
  }
  const element = (
    <div class="playground-diff">
      <DiffToolbar
        services={services}
        control={() => control.get()}
        navigation={props.navigation}
      />
      <div class="playground-diff__body" on:contextmenu={textMenu}>
        {editors}
        {() => {
          const step = pressAgain.get();
          if (step === undefined) return null;
          // Over the diff, near its end the way it goes, as IntelliJ's (its words, `DiffBundle`).
          return (
            <div
              class={`playground-diff__hint playground-diff__hint--${step > 0 ? 'next' : 'previous'}`}
              role="status"
            >
              {step > 0
                ? 'Press again to go to the next file'
                : 'Press again to go to the previous file'}
            </div>
          );
        }}
      </div>
    </div>
  ) as HTMLElement;
  diffIn(element, () => control.peek());
  // Any key or scrolling hides the hint; the next press still goes on.
  const hide = () => {
    pressAgain.set(undefined);
  };
  window.addEventListener('keydown', hide, true);
  window.addEventListener('scroll', hide, true);
  onCleanup(() => {
    window.removeEventListener('keydown', hide, true);
    window.removeEventListener('scroll', hide, true);
    // Another diff shown: what a press made ready is forgotten, as IntelliJ's.
    ready = undefined;
    hide();
  });
  return element;
}

/**
 * The text a diff's right side edits, as IntelliJ's diff of a file as it is edits the file's
 * document: read reactively, and edited from the diff.
 */
export interface DiffDocument {
  /** Undefined if it can't be read (a file deleted): the diff then shows what `read` gives. */
  text(): string | undefined;
  edit(text: string): void;
  /** Its symbols and its problems, from its language server, for its side (`serverAsks`). */
  scopes: AskScopes;
  problems: AskProblems;
  /** What it says of its code at a place. */
  reading: DiffReading;
  /** Read reactively: the problems are asked for again as what it reads changes. */
  elsewhere(): unknown;
}

/** A place in a file, as the host is asked about it: with the file's text. */
export type AskedAt = Place & { path: string; text: string };

/** Asks a file's language server through `request`: none without one. */
const asking =
  (
    request: (method: string, params: unknown) => Promise<unknown>,
    file: { worktree: string; path: string },
  ) =>
  (method: string, params: object) =>
    request(method, { ...file, ...params }).catch(() => null);

/**
 * What can be done at a place in a file, from its language server, its linter and the spell checker,
 * of the `text` it has where it's shown: an editor other than its own.
 */
export const fileActions = (
  request: (method: string, params: unknown) => Promise<unknown>,
  { worktree, path, text }: { worktree: string; path: string; text: () => string | undefined },
  {
    rename,
    accept,
  }: {
    /** For a typo in a name where it's declared: renames it, everywhere. Default: changed there. */
    rename?: (asked: AskedAt, name: string) => void;
    /** For a typo: takes a word for right, in the worktree's project alone if given. Default: here. */
    accept?: (word: string, worktree?: string) => void;
  } = {},
): FileActions => {
  // Shown, it's read.
  const at = (place: Place): AskedAt => ({ path, text: untracked(text) as string, ...place });
  const ask = asking(request, { worktree, path });
  const found = async (asked: AskedAt) =>
    ((await ask('lsp.contextActions', asked)) ?? []) as ContextAction[];
  const renames =
    rename &&
    ((asked: AskedAt, name: string) => {
      rename(asked, name);
      return Promise.resolve(undefined);
    });
  return {
    hasContextActions: async (place) => {
      const asked = at(place);
      if (typoActions(asked, worktree).length > 0 || lintActions(asked, worktree).length > 0)
        return true;
      return (await found(asked)).length > 0;
    },
    // As the file's own editor lists them (navigation.tsx), made in this one.
    contextActions: async (place, caret, edit) => {
      const asked = at(place);
      /** Made in the text it was found for. */
      const make = (made: string) => {
        if (untracked(text) === asked.text) edit(made);
      };
      const action = await chooseAction(
        [
          ...(await found(asked)),
          ...lintActions(asked, worktree, async () => {
            make(await lintFixed(path, asked.text, request));
          }),
          ...typoActions(asked, worktree, renames, accept),
        ],
        caret,
      );
      if (action && 'run' in action) action.run();
      else if (action) make(withEdits(asked.text, action.edits));
    },
  };
};

/**
 * What a diff asks of its document's language server, through `request`, of the document's `text`:
 * none without one. The rest of reading it is the window's.
 */
export const serverAsks = (
  request: (method: string, params: unknown) => Promise<unknown>,
  { worktree, path, text }: { worktree: string; path: string; text: () => string | undefined },
  own: Pick<DiffReading, 'link' | 'mouse'> & {
    navigate: (action: DiffNavigation, word: string, asked: AskedAt) => void;
    /** For a typo: renames what's declared at a place, everywhere; and takes a word for right. */
    rename: (asked: AskedAt, name: string) => void;
    accept: (word: string, worktree?: string) => void;
  },
): Pick<DiffDocument, 'scopes' | 'problems' | 'reading'> => {
  const ask = asking(request, { worktree, path });
  // The diff shows it: it's read.
  const at = (place: Place) => ({ text: untracked(text) as string, ...place });
  return {
    scopes: (text) => ask('lsp.structure', { text }) as ReturnType<AskScopes>,
    problems: (text, soFar) =>
      withLinter(
        request,
        { worktree, path, text },
        ask('lsp.problems', { text }) as Promise<Problem[] | null>,
        soFar,
      ),
    reading: {
      link: own.link,
      mouse: own.mouse,
      usages: (place) => ask('lsp.highlights', at(place)) as ReturnType<DiffReading['usages']>,
      documentation: (place) =>
        ask('lsp.hover', at(place)) as ReturnType<DiffReading['documentation']>,
      // Its server's, or without one, a name's match in the index.
      hasDefinition: async (name, place) => {
        const found =
          (await ask('lsp.definitions', at(place))) ??
          (await request('index.definitions', { worktree, name }).catch(() => null)) ??
          [];
        return (found as unknown[]).length > 0;
      },
      navigate: (action, word, place) => {
        own.navigate(action, word, { path, ...at(place) });
      },
      ...fileActions(request, { worktree, path, text }, own),
    },
  };
};

/**
 * A file's diff as `read` gives its two texts: "Loading…" until they're read, why if they can't
 * be, then the diff and its toolbar. Read again when `version` changes (the window getting the
 * focus back), it's shown again only if they've changed, so the caret stays where it was. With a
 * `document`, the right side is its text, and edits it: shown again when it's changed elsewhere.
 */
/**
 * What the host's `git.diff` gives: the two sides' texts, and the file's path on the other side,
 * where it was renamed; or a binary file's bytes, in base64, null
 * for a side it isn't on.
 */
export type DiffSides =
  | { original: string; text: string; from?: string }
  | { binary: true; original: string | null; text: string | null };

export function FileDiff(props: {
  services: MenuServices;
  path: string;
  read: () => Promise<DiffSides>;
  /** A binary file's sides' names: the revision, or "Your version". */
  titles: readonly [string, string];
  document?: DiffDocument;
  /**
   * The document is the left side: shown, not edited, and without its review notes, which are left
   * on the right one.
   */
  swapped?: boolean | undefined;
  /** The worktree the file's in, for its review notes. */
  worktree: string;
  /** The file as it is, read reactively, where neither side is it: the notes are on its lines. */
  now?: () => string | undefined;
  /** The most sticky lines on the document's side, read reactively. */
  stickyLines?: () => number;
  /** What of the file goes into the next commit, where the diff is of its uncommitted changes. */
  commit?: DiffViewerProps['commit'];
  /** The sides' annotations, given what's read of them (annotate-diff.ts). */
  annotations?: (
    sides: Extract<DiffSides, { original: string; text: string }>,
  ) => DiffViewerProps['annotations'];
  version?: () => unknown;
  fontSize: () => number;
  tabSize: () => number;
  scrollTo?: DiffViewerProps['scrollTo'];
  focus?: boolean;
  navigation?: DiffViewerProps['navigation'];
  within?: DiffViewerProps['within'];
}): Node {
  type Loaded = DiffSides | { error: string };
  const loaded = signal<Loaded | undefined>(undefined);
  const { worktree } = props;
  const file = `${worktree}/${props.path}`;
  /** What's typed in a note's field stays as the diff's made again. */
  const noteDraft = {};
  /** What's shown, as the diff's editors have it: an edit there isn't news. */
  let shown = '';
  const show = (next: Loaded) => {
    const key = JSON.stringify(next);
    if (key === shown) return;
    shown = key;
    // Its notes on their lines, in a text no editor followed them to.
    if (document && 'text' in next && !('binary' in next)) {
      settleNotes(worktree, file, props.swapped ? next.original : next.text);
    }
    loaded.set(next);
  };
  const { document } = props;
  /** The two sides, the document's text in its place, if it has one. */
  const sides = (
    read: { original: string; text: string; from?: string },
    now: string | undefined,
  ) =>
    props.swapped
      ? { ...read, original: now ?? read.original }
      : { ...read, text: now ?? read.text };
  const watch = effect(() => {
    props.version?.();
    untracked(() => {
      props.read().then(
        (read) => {
          show('binary' in read ? read : sides(read, document?.text()));
        },
        (error: unknown) => {
          show({ error: (error as Error).message });
        },
      );
    });
    return undefined;
  });
  // The document changed elsewhere (its file's tab): shown as it is.
  const following = effect(() => {
    const text = document?.text();
    untracked(() => {
      const now = loaded.peek();
      if (text !== undefined && now && !('error' in now) && !('binary' in now)) {
        show(sides(now, text));
      }
    });
    return undefined;
  });
  const edit = (text: string) => {
    const now = loaded.peek() as { original: string; text: string };
    shown = JSON.stringify({ ...now, text });
    document?.edit(text);
  };
  /** The file's notes, for the texts shown: its right side the document, if there's one. */
  const notesFor = ({ original, text }: { original: string; text: string }) => {
    const edited = () => document?.text();
    const asIs = untracked(edited) !== undefined;
    return notesInDiff(worktree, file, {
      original,
      text: () => (asIs ? untracked(edited) : undefined) ?? text,
      ...(asIs ? {} : { now: () => props.now?.() }),
    });
  };
  onCleanup(() => {
    watch.dispose();
    following.dispose();
  });
  return (
    <div class="playground-code">
      {() => {
        const state = loaded.get();
        if (!state) return <p class="playground-code__note">Loading…</p>;
        if ('error' in state) {
          return (
            <p class="playground-code__note">
              Can’t show the changes to {props.path}: {state.error}
            </p>
          );
        }
        if ('binary' in state)
          return <BinaryDiff path={props.path} sides={state} titles={props.titles} />;
        return (
          <DiffViewer
            services={props.services}
            worktree={worktree}
            path={props.path}
            original={state.original}
            text={state.text}
            fontSize={props.fontSize}
            tabSize={props.tabSize}
            {...(props.navigation ? { navigation: props.navigation } : {})}
            {...(props.scrollTo ? { scrollTo: props.scrollTo } : {})}
            {...(props.focus ? { focus: true } : {})}
            {...(document && untracked(() => document.text()) !== undefined
              ? {
                  scopes: document.scopes,
                  problems: document.problems,
                  reading: document.reading,
                  elsewhere: () => document.elsewhere(),
                }
              : {})}
            coverage={() => coverageOf(worktree, file)}
            stickyLines={props.stickyLines}
            within={props.within}
            annotations={props.annotations?.(state)}
            // By its lines, where it's a file that's committed and is still there.
            commit={
              state.original !== '' && untracked(() => document?.text()) !== undefined
                ? props.commit
                : undefined
            }
            {...(props.swapped
              ? { fileSide: 'a' as const }
              : {
                  notes: { ...notesFor(state), noteDraft },
                  ...(untracked(() => document?.text()) === undefined ? {} : { onEdit: edit }),
                })}
          />
        );
      }}
    </div>
  );
}

/**
 * A diff's sides' names: at two commits, theirs, shortened; against a branch or a tag, its name and
 * the current `branch`'s, as local; against a commit, its hash and "Local"; else the last commit's
 * and "Your version", as IntelliJ names a file as it is (a claim, from memory). Swapped, the other
 * way round. Compared with another file, the two files' names (`path` is the one's that's shown).
 */
export const sideTitles = (
  range: { from: string; to?: string; swapped?: true } | undefined,
  branch?: string,
  path = '',
): [string, string] => {
  if (range?.swapped) {
    const [theirs, local] = sideTitles({ from: range.from }, branch, path);
    return [local, theirs];
  }
  const other = range && otherFile(range, path);
  if (other !== undefined) return filesNamed(other, path);
  if (!range) return ['HEAD', 'Your version'];
  // IntelliJ's `DvcsCompareWithAction` and `VcsDiffUtil.getRevisionTitle`, read in its source.
  if (range.to === undefined) {
    if (range.from.startsWith(BEFORE_SESSION)) return [revisionName(range.from), 'Your version'];
    // A commit's, or a branch's or tag's: the current branch's as local only beside a ref.
    const ref = range.from.startsWith('refs/');
    const local = ref && branch !== undefined ? `${branch} (Local)` : 'Local';
    return [revisionName(range.from), local];
  }
  if (isTree(range.to)) return ['Before the commits', 'After the commits'];
  return [range.from.slice(0, 8), range.to.slice(0, 8)];
};

/** Where the host keeps the files as they were before each agent's session: a ref each. */
export const BEFORE_SESSION = 'refs/worktree/cerebro/sessions/';

/** Before a file's path, where a diff's other side is another file, not a revision: no ref has a `:`. */
export const FILE = 'file:';

/**
 * Two folders in place of a revision, as the host reads them (`foldersIn`): the right one's path in
 * the worktree, whose files the diffs are of, and the left one's whole path.
 */
export const foldersRange = (left: string, right: string) => ({
  from: `folders:${encodeURIComponent(right)}:${left}`,
});
const FOLDERS = /^folders:([^:]+):(.+)$/s;

/** The other file's whole path, where a diff of `path` is with one: given, or in another folder. */
export function otherFile(range: { from: string }, path: string): string | undefined {
  if (range.from.startsWith(FILE)) return range.from.slice(FILE.length);
  const [, right, left] = FOLDERS.exec(range.from) ?? [];
  return right === undefined || left === undefined
    ? undefined
    : left + path.slice(decodeURIComponent(right).length);
}

/**
 * A diff of two files the other way round, as IntelliJ's Swap Sides: the file and the range of it;
 * none for any other diff. The one on the right is edited, if it's in the worktree.
 */
export function sidesSwapped(
  worktree: string,
  path: string,
  range: { from: string; swapped?: true } | undefined,
): { path: string; range: { from: string; swapped?: true } } | undefined {
  if (!range?.from.startsWith(FILE)) return undefined;
  const { from } = range;
  if (range.swapped) return { path, range: { from } };
  const other = from.slice(FILE.length);
  return other.startsWith(`${worktree}/`)
    ? { path: other.slice(worktree.length + 1), range: { from: `${FILE}${worktree}/${path}` } }
    : { path, range: { from, swapped: true } };
}

/** Two files' names to tell them apart: where they're the same, with their folders' up to the first that isn't. */
const filesNamed = (a: string, b: string): [string, string] => {
  const last = (path: string, parts: number) => path.split('/').slice(-parts).join('/');
  const most = Math.max(...[a, b].map((path) => path.split('/').length));
  let parts = 1;
  while (parts < most && last(a, parts) === last(b, parts)) parts++;
  return [last(a, parts), last(b, parts)];
};

/** A diff's name, where it's of two files: IntelliJ's "a.ts vs b.ts" (a claim, from memory). */
export const comparedName = (
  range: { from: string; swapped?: true } | undefined,
  path: string,
): string | undefined =>
  range && otherFile(range, path) !== undefined
    ? sideTitles(range, undefined, path).join(' vs ')
    : undefined;

/**
 * A tree as a revision, as git writes one: a side of what several commits that don't follow one
 * another changed together (the host's `git.zippedRange`). It has files, but no history.
 */
const TREE = '^{tree}';
export const treeRevision = (hash: string) => `${hash}${TREE}`;
export const isTree = (revision: string | undefined) => revision?.endsWith(TREE) === true;
/** A commit's or a tree's hash. */
export const hashIn = (revision: string) => revision.replace(TREE, '');

/** A revision's name to show: a branch's or a tag's (`refs/tags/v1` is `v1`), or a short hash. */
export const revisionName = (revision: string): string => {
  if (revision.startsWith(BEFORE_SESSION)) return 'Before the session';
  const ref = /^refs\/(?:heads|remotes|tags)\/(.+)$/.exec(revision);
  return ref ? (ref[1] as string) : revision.slice(0, 8);
};

/**
 * The image diff's mode last chosen, each image diff opened in it: kept while the app runs, not
 * saved (Claude's choice, open to change).
 */
let imageMode: ImageDiffMode = 'sideBySide';

/** A side's bytes, from base64. */
const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/**
 * A binary file's diff: an image's in the image diff; another's, as IntelliJ's, whether its
 * contents differ (its `DiffBundle`'s words), with neither shown.
 */
export function BinaryDiff(props: {
  path: string;
  sides: Extract<DiffSides, { binary: true }>;
  titles: readonly [string, string];
}): Child {
  const { original, text } = props.sides;
  const [left, right] = props.titles;
  const type = imageType(props.path);
  if (type !== undefined) {
    return (
      <ImageDiff
        before={original === null ? undefined : { bytes: bytesOf(original), title: left }}
        after={text === null ? undefined : { bytes: bytesOf(text), title: right }}
        type={type}
        label={props.path}
        mode={imageMode}
        onMode={(mode) => {
          imageMode = mode;
        }}
      />
    );
  }
  return (
    <p class="playground-code__note">
      {original === text ? 'Files contents are identical' : 'Files contents are different'}
    </p>
  );
}
