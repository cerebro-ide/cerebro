// What the editor's typos are told by (ui-editor's `typos.ts`): the app's spell checker, the words
// every programmer writes, and those accepted in Settings → Editor → Proofreading, everywhere or in
// the file's project. None in a browser, which has no checker a page can ask.

import { computed, signal, untracked, type Computed } from '@cerebro-ide/reactive';
import { typoAt, type Misspelled } from '@cerebro-ide/ui-editor';
import type { ContextAction } from './context-actions.js';
import { notificationsOf } from './notifications.js';
import { globalSettings, save, settingsFor } from './settings.js';

const ACCEPTED = 'editor.spelling.words';

/**
 * Words of programming that the dictionaries lack, in lower case. Those Cerebro's own files have
 * most, and other common ones: Claude's choice, open to change.
 */
const PROGRAMMING = new Set(
  `accessor addon addons allowlist antialias args argv ascii async auth autocomplete autocompletion
  autofocus autoload autosave autosaved autoscroll backend backends backoff backtrace backtraces
  basename bitmask bitwise blockquote bool boolean booleans breakpoints bundler bundlers bytecode
  callee callees callout cancelable changelist changelists changelog charset checkbox checkboxes
  chmod chunked clickable codebase codec codecs codepoint colocated combobox comparator comparators
  config configs configurable const constructable coroutine cron cryptographic ctrl daemon dataset
  datasets datetime deallocate debounce debounced debouncing declaratively dedupe deduped denylist
  deps dereference deserialize deserialized dest dev dialogs diff diffs dirname dirs distro docstring
  docstrings doctype dockerfile downcast dropdown dropdowns editable emoji emojis encodings
  endpoint endpoints enqueue enum enums env envs eslint favicon filesystem filesystems fixme fixup
  fixups focusable foreach formatter formatters frontend func getter getters github gitignore
  gitignored gitlab glyphs goto hardcode hardcoded hashmap hostname href html http https iframe
  iframes immutability impl inlined instantiation interop invariants javascript jsdoc json jsonc
  kebab keydown keymap keymaps keyup keychain kotlin kubernetes lang leftmost lexer lezer lifecycle
  linter linters linux localhost lockfile lookahead lookbehind lookup lookups lowercased macos
  makefile matcher matchers memoize memoized metadata microtask middleware minified minifier mkdir
  mkdtemp monorepo monospace mousedown mousemove mouseup multiline mutex namespace namespaces
  nginx nodelist noop nullable nullish numpad observables onclick opcode opcodes optimizer overridable
  param parameterized params parens parser parsers pathname pathspec plaintext playwright plugin
  plugins pnpm polyfill polyfills popup popups posix postinstall preload preloaded prepend prepended
  prepends preprocess preprocessor prerelease presentational prettierrc proto proxied pyright
  queryable readdir readme readonly realpath rebase rebased rebases rebasing rect redeclare
  refactor refactored refactoring reflog refspec regex regexes regexp reindent renderer renderers
  repo repos rerender rerendered rerun reruns resizable rethrow rethrown reusability rgba ripgrep
  roundtrip runtime runtimes sandboxed schema schemas scrollable scrollback scrollbar scrollbars
  scroller selectable serializable serializer sidebar srgb stacktrace startup stateful stateless
  stderr stdin stdout stringified stringify struct structs stylesheet stylesheets subagent subagents
  subclass subclassed subclasses subcommand subcommands subdirectories subdirectory submenu submenus
  submodule submodules subprocess subprocesses subset substring substrings subtree subtrees subtype
  subtypes sudo superclass superclasses superset supertype supertypes symlink symlinked symlinks
  syntaxes tbody teardown templated templating thead throttled timestamp timestamps todo todos
  tokenize tokenized tokenizer toml tooltip tooltips toolbar toolbars traceback transpile transpiled
  truthy tsconfig tsserver tuple tuples typeof typescript typings unary undoable unescape unescaped
  unindent unlink unlinked unmarshal unmerged unminified unmount unmounted unparsed unpushed unselect
  unshelve unshelved unstage unstaged unstash unsubscribe untracked untyped unversioned upsert
  uppercased uuid uuids validator validators varargs viewport viewports vite vitest vscode wasm
  webhook webhooks webpack webview websocket websockets whitespace whitespaces wildcard wildcards
  workspace workspaces worktree worktrees xhtml yaml zsh`.split(/\s+/),
);

/** Whether each word asked about before is misspelled: the checker takes about 0.1 ms for one. */
const known = new Map<string, boolean>();

/** Set once the checker has its dictionaries: until then it finds nothing wrong with anything. */
const ready = signal(false);

/** How often, and for how long, the checker is tried as its dictionaries load, in ms. */
const EVERY = 1000;
const AT_MOST = 60_000;

/**
 * Waits for the app's checker to have its dictionaries: the American one, which knows this word is
 * wrong, and the British one, which knows the other's right; macOS's is of any language.
 */
export function setupSpelling(): void {
  const app = window.cerebro;
  if (!app) return;
  const tried = () => {
    const wrong = app.spelling.misspelled(['speling', 'colour']);
    ready.set(wrong[0] === 'speling' && (app.platform === 'darwin' || wrong.length === 1));
    return ready.peek();
  };
  if (tried()) return;
  let waited = 0;
  const timer = setInterval(() => {
    waited += EVERY;
    if (tried() || waited >= AT_MOST) clearInterval(timer);
  }, EVERY);
}

/** Where a word is accepted: everywhere, or in a repository's worktrees. */
type Level = 'global' | 'repo';

const acceptedIn = (worktree: string | undefined, level: Level): string[] =>
  ((settingsFor(worktree).layers[level].values.get(ACCEPTED) ?? '') as string)
    .toLowerCase()
    .match(/\p{L}+(?:['’]\p{L}+)*/gu) ?? [];

/** What tells the typos in each worktree's files. */
const checks = new Map<string | undefined, Computed<Misspelled | undefined>>();

/**
 * What tells the typos in a worktree's files, or in none's, while there's a checker and Settings say
 * to; the same one until they change. Read reactively.
 */
export function misspelledIn(worktree: string | undefined): Misspelled | undefined {
  let check = checks.get(worktree);
  if (!check) {
    check = computed(() => checkOf(worktree));
    checks.set(worktree, check);
  }
  return check.get();
}

function checkOf(worktree: string | undefined): Misspelled | undefined {
  if (!ready.get() || !(globalSettings.get('editor.spelling.check') as boolean)) return undefined;
  // Both: a project's words are added to the person's, not instead of them.
  const mine = new Set([...acceptedIn(worktree, 'global'), ...acceptedIn(worktree, 'repo')]);
  const { spelling } = window.cerebro as NonNullable<Window['cerebro']>;
  return (words) => {
    const fresh = words.filter((word) => !known.has(word));
    if (fresh.length > 0) {
      const wrong = new Set(spelling.misspelled(fresh));
      for (const word of fresh) known.set(word, wrong.has(word));
    }
    return new Set(
      words.filter((word) => {
        const lower = word.toLowerCase();
        return known.get(word) === true && !PROGRAMMING.has(lower) && !mine.has(lower);
      }),
    );
  };
}

interface Position {
  line: number;
  column: number;
}

/** Takes a word for right from now on: in every project, or in a worktree's alone. */
export function acceptWord(word: string, worktree?: string): void {
  const level = worktree === undefined ? 'global' : 'repo';
  const settings = settingsFor(worktree);
  const words = untracked(() => acceptedIn(worktree, level));
  settings.layers[level].set(ACCEPTED, [...words, word.toLowerCase()].join(', '));
  save(settings, [level]);
}

/** Says why a name couldn't be changed, if it couldn't. */
export function sayRefused(refused: string | undefined): void {
  if (refused) notificationsOf('files').notify({ content: refused, type: 'warning' });
}

/**
 * As WebStorm's among its context actions (their words from memory, a claim), in a file of the
 * `worktree`, if it's in one; none at no typo. A
 * typo in a name where it's declared is renamed, everywhere, where there's a `rename`, and a balloon
 * says why if it can't be.
 */
export function typoActions<Asked extends { path: string; text: string } & Position>(
  asked: Asked,
  worktree: string | undefined,
  rename?: (asked: Asked, name: string) => Promise<string | undefined>,
  accept: (word: string, worktree?: string) => void = acceptWord,
): ContextAction[] {
  const { path, text, line, column } = asked;
  const check = untracked(() => misspelledIn(worktree));
  if (!check) return [];
  const start = text.split('\n', line).reduce((sum, each) => sum + each.length + 1, 0);
  const typo = typoAt(path, text, start + column, check);
  if (!typo) return [];
  const { word, name } = typo;
  const at = (offset: number) => ({ line, column: offset - start });
  const { spelling } = window.cerebro as NonNullable<Window['cerebro']>;
  const change = (right: string): ContextAction => ({
    title: `Typo: Change to '${right}'`,
    edits: [{ from: at(typo.from), to: at(typo.to), text: right }],
  });
  const renames = (
    { text: old, from }: NonNullable<typeof name>,
    rename: NonNullable<Parameters<typeof typoActions<Asked>>[2]>,
  ): ContextAction[] =>
    spelling
      .suggestions(word)
      // Two words, or one with an apostrophe, aren't a name.
      .filter((right) => /^\p{L}+$/u.test(right))
      .map((right) => {
        const whole = old.slice(0, typo.from - from) + right + old.slice(typo.to - from);
        return {
          title: `Typo: Rename to '${whole}'`,
          run: () => void rename(asked, whole).then(sayRefused),
        };
      });
  return [
    ...(name && rename ? renames(name, rename) : spelling.suggestions(word).map(change)),
    {
      title: `Save '${word}' to dictionary`,
      run: () => {
        accept(word);
      },
    },
    ...(worktree === undefined
      ? []
      : [
          {
            title: `Save '${word}' to project dictionary`,
            run: () => {
              accept(word, worktree);
            },
          },
        ]),
  ];
}
