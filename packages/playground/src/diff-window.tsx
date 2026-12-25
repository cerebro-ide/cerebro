// A diff window's page (boot.ts): a file's diff, as IntelliJ's diff window, with the diff's toolbar
// and keys, and the other files of the list it was opened from: Compare Previous and Next File, and
// Go to Changed File from its count. It names what it shows in its URL's hash, reads it through its
// opener's hosts (the app shares them), takes the settings kept for every window (the theme, the
// keymap, the font), and sends Jump to Source back to its opener. A file as it is is its opener's
// document, as IntelliJ's diff edits the file's one document: told by the opener, and edited there.

import '@cerebro-ide/theme/fonts.css';
import '@cerebro-ide/theme/themes.css';
import '@cerebro-ide/theme/base.css';
import '@cerebro-ide/ui-editor/styles.css';
import '@cerebro-ide/ui-menu/styles.css';
import '@cerebro-ide/ui-toolbar/styles.css';
import '@cerebro-ide/ui-tooltip/styles.css';
import '@cerebro-ide/ui-scrollbar/styles.css';
import './bridge.js';
import {
  chordFromEvent,
  CommandRegistry,
  KeyDispatcher,
  Keymap,
  MenuRegistry,
  MouseDispatcher,
} from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { effect, ObservableMap, signal } from '@cerebro-ide/reactive';
import { diffSource, type DiffScroll, type DiffSide } from '@cerebro-ide/ui-editor';
import { fuzzyFilter, openPicker } from '@cerebro-ide/ui-popup';
import '@cerebro-ide/ui-popup/styles.css';
import { MainToolbar } from '@cerebro-ide/ui-toolbar';
import { tooltip } from '@cerebro-ide/ui-tooltip';
import { inChosen } from './chosen-encodings.js';
import { commitOf } from './committing.js';
import { installAppScrollbars } from './scrollbars.js';
import type { DiffSpec } from './bridge.js';
import { agentSessions, type Session } from './agents.js';
import { annotatingDiff, setupAnnotateDiff } from './annotate-diff.js';
import { setupBlame, type AnnotationActions } from './blame.js';
import {
  comparedName,
  FileDiff,
  isTree,
  setupDiffViewer,
  revisionName,
  serverAsks,
  sidesSwapped,
  sideTitles,
  type DiffDocument,
  type DiffSides,
} from './diff-viewer.js';
import '@cerebro-ide/ui-image/styles.css';
import { setupEdit } from './edit.js';
import { pointedAt, setupEditorActions } from './editor-actions.js';
import { askedTabSize } from './editor-config.js';
import { fileIcon } from './file-icons.js';
import { userKeymaps } from './keymap-page.js';
import { editorMouse, keymapPlatform, PRESETS } from './keymaps.js';
import { browse } from './markdown.js';
import { globalSettings, setSettingsRepository, settingsFor, stickyLinesMost } from './settings.js';
import { acceptWord, setupSpelling } from './spelling.js';
import { followCoverage } from './test-coverage.js';
import { applyTheme, followCompact, themeIsDark } from './theme.js';
import { editorFontSize } from './viewing.js';
import './playground.css';

/** What the window shows, from its hash (`diff=` and the spec, as the app writes it). */
export function specOf(hash: string): DiffSpec {
  return JSON.parse(decodeURIComponent(hash.replace(/^#diff=/, ''))) as DiffSpec;
}

/**
 * The window's title: the file's name, and the commits it's between if it's a range's, or the
 * branch or tag it's against; or the two files it's of.
 */
export function titleOf(spec: DiffSpec): string {
  const name = spec.path.split('/').at(-1) as string;
  const { range } = spec;
  if (!range) return name;
  const compared = comparedName(range, spec.path);
  if (compared !== undefined) return compared;
  if (range.to === undefined) return `${name} (${revisionName(range.from)})`;
  if (isTree(range.to)) return `${name} (several commits)`;
  return `${name} (${range.from.slice(0, 8)}..${range.to.slice(0, 8)})`;
}

const app = window.cerebro as NonNullable<Window['cerebro']>;
const spec = specOf(location.hash);
/** The files it goes through, and the one it shows. */
const chain = spec.chain ?? [spec.path];
/** The file shown, and where its caret starts: its last change, come back to by Previous Difference. */
const current = signal<{ path: string; range: DiffSpec['range']; scrollTo?: DiffScroll }>({
  path: spec.path,
  range: spec.range,
  ...(spec.line === undefined ? {} : { scrollTo: { line: spec.line } }),
});
const at = () => chain.indexOf(current.get().path);
/** The file `step` away from the one shown, if there's one. */
const beside = (step: 1 | -1) => chain[at() + step];
const title = () => {
  const { path, range } = current.get();
  return titleOf({ project: spec.project, env: spec.env, path, ...(range ? { range } : {}) });
};

document.documentElement.classList.add('cerebro-app', `cerebro-platform-${app.platform}`);
effect(() => {
  document.title = title();
  return undefined;
});
effect(() => {
  applyTheme(themeIsDark(globalSettings));
  return undefined;
});
followCompact(globalSettings);
setupSpelling();
followCoverage();
installAppScrollbars(app.platform === 'darwin');

// The keymap chosen in Settings → Keymap, with the user's changes, as the project's window has it.
const keymap = new Keymap(keymapPlatform(navigator.platform));
effect(() => {
  const id = globalSettings.get('keymap') as string;
  keymap.setPreset(PRESETS.find((preset) => preset.id === id));
  keymap.setUser(userKeymaps.get()[id] ?? []);
  return undefined;
});
const services = { commands: new CommandRegistry(), menus: new MenuRegistry(), keymap };
/** Shows the file shown as a tab of the opener, and closes; `all`: the opener's other diffs too. */
function toTab(all: boolean): void {
  // The file shown, not the list: a tab shows one file.
  const { project, env } = spec;
  const { path, range } = current.peek();
  void app.diff.toTab({ project, env, path, ...(range ? { range } : {}) }, all);
}
// Next and Previous Difference go on to the list's files past a file's ends, as IntelliJ's. Show
// Diff in Editor Tab shows the file shown as a tab in the opener, and closes the window; the
// opener's other diff windows move too.
setupDiffViewer(
  services,
  {
    // Unless turned off in Settings → Tools → Diff & Merge, as IntelliJ's.
    has: (step) =>
      (globalSettings.get('diff.goToNextFile') as boolean) && beside(step) !== undefined,
    go: (step) => {
      current.set({
        path: beside(step) as string,
        range: spec.range,
        ...(step < 0 ? { scrollTo: 'lastChange' as const } : {}),
      });
    },
  },
  {
    to: 'tab',
    moves: () => true,
    move: () => {
      toTab(true);
    },
  },
);
// Told to by another diff window that moved, as IntelliJ moves every diff open.
app.diff.onMove(() => {
  toTab(false);
});
// The sides' annotations: what they do, they do in the opener.
const inOpener =
  <A extends keyof AnnotationActions>(action: A, shows = true): AnnotationActions[A] =>
  (...given: unknown[]) => {
    void app.diff.annotation({ env: spec.env, action, given }, shows);
  };
setupBlame(services, {
  host: () => ({
    request: (method, params) => app.host.request(spec.project, method, params),
  }),
  open: inOpener('open'),
  showInLog: inOpener('showInLog'),
  showHistory: inOpener('showHistory'),
  showTurn: inOpener('showTurn'),
  openSession: inOpener('openSession'),
  failed: inOpener('failed', false),
});
setupAnnotateDiff(services);
// The sessions' names, for the lines they wrote.
app.host
  .request(spec.project, 'sessions.list')
  .then((sessions) => {
    for (const session of sessions as Session[]) {
      agentSessions.set(session.id, { ...session, project: spec.project });
    }
  })
  .catch((error: unknown) => {
    console.error('Reading the sessions failed', error);
  });
/** Where the window's diff's caret is, on the side last focused; undefined until it shows. */
const source = () => {
  const diff = document.querySelector('.cerebro-editor-diff');
  return diff ? diffSource(diff) : undefined;
};
// Jump to Source, as from a diff tab: back in the opener, where the caret is. The toolbar's button
// is told the diff (its context) once it shows.
services.commands.register({
  id: 'changes.jumpToSource',
  label: 'Jump to Source',
  icon: 'editSource',
  enabled: () => source() !== undefined,
  run: () => {
    const at = source() as { line: number; column: number };
    void app.diff.jump({ env: spec.env, path: current.peek().path, ...at });
  },
});
// What its editors do of an editor's actions (Find, the next problem, a review note), as in the app.
setupEditorActions(services.commands, services.menus);
setupEdit(services.commands);
// The list's files, as IntelliJ's Diff.PrevChange and Diff.NextChange (its names, `ActionsBundle`).
for (const [id, label, step] of [
  ['diff.previousFile', 'Compare Previous File', -1],
  ['diff.nextFile', 'Compare Next File', 1],
] as const) {
  services.commands.register({
    id,
    label,
    icon: id.replace('diff.', ''),
    enabled: () => beside(step) !== undefined,
    run: () => {
      current.set({ path: beside(step) as string, range: spec.range });
    },
  });
}
/** The diff of two files the other way round, if it's one. */
const swapped = () => sidesSwapped(spec.env, current.get().path, current.get().range);
services.commands.register({
  id: 'diff.swapSides',
  label: 'Swap Sides',
  icon: 'swapSides',
  enabled: () => swapped() !== undefined,
  run: () => {
    current.set(swapped() as NonNullable<ReturnType<typeof swapped>>);
  },
});
/** Go to Changed File: the list's files, by name and folder, the one shown chosen. */
async function goToFile(anchor: Element): Promise<void> {
  const items = chain.map((path) => {
    const slash = path.lastIndexOf('/');
    return {
      label: path.slice(slash + 1),
      ...(slash < 0 ? {} : { detail: path.slice(0, slash) }),
      icon: () => fileIcon(path),
      path,
    };
  });
  const chosen = await openPicker({
    label: 'Go to Changed File',
    position: { below: anchor },
    placeholder: 'Filter',
    items: (query) => fuzzyFilter(items, query),
    initial: at(),
    owner: anchor,
  }).result;
  if (chosen) current.set({ path: chosen.path, range: spec.range });
}
const mouseShortcuts = new MouseDispatcher(keymap, services.commands);
window.addEventListener('mousedown', (event) => {
  mouseShortcuts.press(event, pointedAt(event));
});
window.addEventListener('mouseup', (event) => {
  if (mouseShortcuts.release(event, pointedAt(event))) event.preventDefault();
});
const dispatcher = new KeyDispatcher(keymap, services.commands);
window.addEventListener('keydown', (event) => {
  const chord = chordFromEvent(event);
  if (chord !== undefined && dispatcher.press(chord) !== 'unhandled') event.preventDefault();
  // Escape closes it, as IntelliJ's diff window (a dialog), unless something in it took the key:
  // a popup, a shortcut, or the editor (its search, its carets).
  if (event.key === 'Escape' && !event.defaultPrevented) window.close();
});

/** The opener's documents' texts, by file, as it tells them: null for one that can't be read. */
const texts = new ObservableMap<string, string | null>();
/** Each file's edits sent, not yet told back: told back, they aren't news. */
const sent = new Map<string, string[]>();
/** What waits for a file's text to be told. */
const waiting = new Map<string, (() => void)[]>();
app.diff.onDocument((path, text) => {
  const file = path as string;
  const mine = sent.get(file) ?? [];
  const echo = mine.indexOf(text as string);
  if (echo >= 0) mine.splice(0, echo + 1);
  // Not while an edit sent is still to be told back: the document will be what it says.
  else if (mine.length === 0) texts.set(file, text as string | null);
  for (const resolve of waiting.get(file) ?? []) resolve();
  waiting.delete(file);
});
/** A file of the worktree, as it is: its opener's document. */
function documentOf(path: string): { document: DiffDocument; read: () => Promise<void> } {
  const file = `${spec.env}/${path}`;
  const text = () => texts.get(file) ?? undefined;
  return {
    document: {
      text,
      edit: (text) => {
        sent.set(file, [...(sent.get(file) ?? []), text]);
        texts.set(file, text);
        void app.diff.document(file, text);
      },
      ...serverAsks(
        (method, params) => app.host.request(spec.project, method, params),
        { worktree: spec.env, path: file, text },
        {
          navigate: (...given) => {
            void app.diff.annotation({ env: spec.env, action: 'navigate', given }, true);
          },
          rename: (...given) => {
            void app.diff.annotation({ env: spec.env, action: 'renameTypo', given }, false);
          },
          // Here too: a window has settings of its own once it's open.
          accept: (...given) => {
            acceptWord(...given);
            void app.diff.annotation({ env: spec.env, action: 'acceptWord', given }, false);
          },
          // A symbol's, in documentation, isn't followed here: its file's document is the opener's.
          link: (address) => void browse(address),
          mouse: () => editorMouse(keymap),
        },
      ),
      elsewhere: () => version.get(),
    },
    // Asked for the first time it's shown; then told as it changes.
    read: () =>
      texts.has(file)
        ? Promise.resolve()
        : new Promise((resolve) => {
            waiting.set(file, [...(waiting.get(file) ?? []), resolve]);
            void app.diff.document(file, null);
          }),
  };
}

/** The sides annotated, kept from a file to the next. */
const annotatedSides = new Set<DiffSide>();

// The project's own too, not only the worktree's.
setSettingsRepository(() => spec.project);
const settings = settingsFor(spec.env);
// The file may have changed while the window was in the background: read again with the focus
// back, as the Log does.
const version = signal(0);
window.addEventListener('focus', () => {
  version.set(version.peek() + 1);
});
render(
  () => (
    <div class="playground-diff-window">
      <MainToolbar left={() => <span class="playground-diff-window__title">{title}</span>} />
      {() => {
        // Made again for each file, as IntelliJ's window shows the next.
        const { path, range, scrollTo } = current.get();
        const file = documentOf(path);
        // The file as it is, but for a diff between two commits: there, nothing to edit, and it's
        // read for the notes alone.
        const asIs = range?.to === undefined;
        return (
          <FileDiff
            services={services}
            path={path}
            read={async () => {
              const diff = app.host.request(spec.project, 'git.diff', {
                path: spec.env,
                file: path,
                ...inChosen(`${spec.env}/${path}`),
                ...range,
              });
              const read = file.read();
              if (asIs) await read;
              return (await diff) as DiffSides;
            }}
            titles={sideTitles(range, spec.branch, path)}
            {...(asIs ? { document: file.document } : { now: () => file.document.text() })}
            stickyLines={() => stickyLinesMost(settings)}
            swapped={range?.swapped}
            commit={range ? undefined : commitOf(spec.env, path)}
            annotations={annotatingDiff(
              services,
              { worktree: spec.env, path, range },
              annotatedSides,
            )}
            worktree={spec.env}
            version={() => version.get()}
            {...(scrollTo ? { scrollTo } : {})}
            focus
            fontSize={() => editorFontSize(settings)}
            tabSize={askedTabSize(`${spec.env}/${path}`, settings, {
              request: (method, params) => app.host.request(spec.project, method, params),
            })}
            navigation={(button) => [
              button('changes.jumpToSource'),
              ...(swapped() ? [button('diff.swapSides')] : []),
              ...(chain.length > 1
                ? [
                    button('diff.previousFile'),
                    <button
                      type="button"
                      class="cerebro-toolbar-button playground-diff-window__count"
                      ref={tooltip({ text: () => 'Go to Changed File', placement: 'below' })}
                      on:click={(event) => {
                        void goToFile(event.currentTarget as Element);
                      }}
                    >
                      {() => `${String(at() + 1)}/${String(chain.length)}`}
                    </button>,
                    button('diff.nextFile'),
                  ]
                : []),
            ]}
          />
        );
      }}
    </div>
  ),
  document.getElementById('app') as HTMLElement,
);
