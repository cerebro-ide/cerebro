// The project's own ESLint, which the host runs (its eslint.ts), as WebStorm's (from memory, a claim):
// its problems with those of the language server, in editors and diffs; Alt+Enter's fixes, and its
// rules disabled there for a line or the file; and Fix ESLint Problems, by its command and as files are saved. A project's configuration is code, which
// would run as a file's opened: so the project's asked about first, once, by a balloon.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import { commentPlace, type Problem, type SoFar } from '@cerebro-ide/ui-editor';
import type { ContextAction } from './context-actions.js';
import { onBeforeSave } from './documents.js';
import { hostFor, projectOf, worktreeHolding, type ProjectState } from './environments.js';
import { notificationsOf } from './notifications.js';
import { matchesGlob } from './prettier-plugin.js';
import { save, settingsFor } from './settings.js';
import { changeFiles, inTime } from './tidy.js';

type Edit = Extract<ContextAction, { edits: unknown }>['edits'][number];

/** A problem as the host tells of it. */
interface LintProblem {
  from: Edit['from'];
  to: Edit['to'];
  severity: 'error' | 'warning';
  message: string;
  rule?: string;
  fix?: Edit;
  suggestions: readonly { title: string; edit: Edit }[];
}

type Answer = { problems: readonly LintProblem[]; fixed?: string } | { refused: string } | null;
type Request = (method: string, params: unknown) => Promise<unknown>;

const SOURCE = 'ESLint';
const NAME = 'Fix ESLint Problems';
const notifications = notificationsOf('files');

/** Whether the settings say ESLint is run on a file, or that it's to be asked about. */
function runs(path: string, worktree = worktreeHolding(path)): 'ask' | 'on' | 'off' {
  const settings = settingsFor(worktree);
  return matchesGlob(settings.get('eslint.files') as string, path)
    ? (settings.get('eslint.run') as 'ask' | 'on' | 'off')
    : 'off';
}

/** Another value once ESLint is turned on or off for a worktree. Read reactively. */
export const eslintIn = (worktree: string): unknown => settingsFor(worktree).get('eslint.run');

/** What it last said of each file, and of which text: for its fixes. */
const said = new Map<string, { text: string; problems: readonly LintProblem[] }>();
/** Why it last couldn't, in each worktree: said once. */
const refusals = new Map<string, string>();

function refused(worktree: string, why: string): void {
  if (refusals.get(worktree) === why) return;
  refusals.set(worktree, why);
  notifications.notify({ type: 'warning', title: SOURCE, content: why });
}

const shown = ({ from, to, severity, message, rule }: LintProblem): Problem => ({
  from,
  to,
  severity,
  message: `ESLint: ${message}${rule === undefined ? '' : ` (${rule})`}`,
  source: SOURCE,
  ...(rule === undefined ? {} : { code: rule }),
});

// Set in the project's window: a diff's doesn't ask.
let offer: ((worktree: string, path: string) => Promise<void>) | undefined;

/**
 * A file's problems from its language `server`, and ESLint's where it's run on the file: the server's
 * `soFar`, as ESLint may be slow.
 */
export async function withEslint(
  request: Request,
  { worktree, path, text }: { worktree: string; path: string; text: string },
  server: Promise<readonly Problem[] | null>,
  soFar: SoFar,
): Promise<readonly Problem[] | null> {
  const run = runs(path, worktree);
  if (run === 'ask') void offer?.(worktree, path);
  if (run !== 'on') return server;
  const lint = request('eslint.lint', { path, text }).catch(() => null) as Promise<Answer>;
  const first = server.then((found) => {
    if (found) soFar(found, SOURCE);
    return found;
  });
  const [found, answer] = await Promise.all([first, lint]);
  if (!answer) return found;
  if ('refused' in answer) {
    refused(worktree, answer.refused);
    return found;
  }
  refusals.delete(worktree);
  // What can't be read is the server's to say, where it does.
  const broken = found?.some(({ severity }) => severity === 'error') === true;
  const problems = answer.problems.filter(({ rule }) => rule !== undefined || !broken);
  said.set(path, { text, problems });
  return [...(found ?? []), ...problems.map(shown)];
}

const before = (a: Edit['from'], b: Edit['from']) =>
  a.line < b.line || (a.line === b.line && a.column <= b.column);

/** A comment that disables rules for the line after it, or the file it's first in: up to its rules' end. */
const NEXT_LINE =
  /^\s*(?:\/\/|\{?\s*\/\*)\s*eslint-disable-next-line\s+\S.*?(?=\s+--\s|\s*\*\/|\s*$)/;
const WHOLE_FILE = /^\s*\/\*\s*eslint-disable\s+\S.*?(?=\s+--\s|\s*\*\/)/;

/** What disables a rule for the line it's broken on, or for the file, by ESLint's own comments. */
function disabling(path: string, text: string, rule: string, line: number): ContextAction[] {
  const lines = text.split('\n');
  const insert = (line: number, column: number, text: string): Edit => {
    const at = { line, column };
    return { from: at, to: at, text };
  };
  /** Added to the comment that's there, or else a new line. */
  const edit = (there: number, comment: RegExp, at: number, made: string): Edit => {
    const already = comment.exec(lines[there] ?? '');
    return already ? insert(there, already[0].length, `, ${rule}`) : insert(at, 0, `${made}\n`);
  };
  const place = commentPlace(path, text, lines.slice(0, line).join('\n').length + (line && 1));
  const indent = (/^\s*/.exec(lines[line] as string) as RegExpExecArray)[0];
  const directive = `eslint-disable-next-line ${rule}`;
  const made = place === 'jsx' ? `{/* ${directive} */}` : `// ${directive}`;
  // A script's first line, which says what runs it, stays the first.
  const top = text.startsWith('#!') ? 1 : 0;
  return [
    ...(place
      ? [
          {
            title: `ESLint: Suppress '${rule}' for current line`,
            edits: [edit(line - 1, NEXT_LINE, line, indent + made)],
          },
        ]
      : []),
    ...(commentPlace(path, text, 0)
      ? [
          {
            title: `ESLint: Suppress '${rule}' for current file`,
            edits: [edit(top, WHOLE_FILE, top, `/* eslint-disable ${rule} */`)],
          },
        ]
      : []),
  ];
}

/**
 * What ESLint can do about its problems at a place, in the text it found them in; `fixWhole` fixes
 * the file's others too.
 */
export function eslintActions(
  at: { path: string; text: string } & Edit['from'],
  worktree = worktreeHolding(at.path),
  fixWhole: () => unknown = () => fixFiles([at.path]),
): readonly ContextAction[] {
  const { path, text } = at;
  const last = said.get(path);
  if (last?.text !== text || runs(path, worktree) !== 'on') return [];
  const here = last.problems.filter(({ from, to }) => before(from, at) && before(at, to));
  const actions = here.flatMap(({ rule, fix, suggestions }): ContextAction[] => [
    ...(fix
      ? [{ title: rule === undefined ? 'ESLint: Fix this' : `ESLint: Fix '${rule}'`, edits: [fix] }]
      : []),
    ...suggestions.map(({ title, edit }) => ({ title: `ESLint: ${title}`, edits: [edit] })),
  ]);
  if (here.length > 0 && last.problems.some(({ fix }) => fix)) {
    actions.push({ title: 'ESLint: Fix the whole file', run: () => void fixWhole() });
  }
  const broken = new Map(here.map(({ rule, from }) => [rule, from.line]));
  for (const [rule, line] of broken) {
    if (rule !== undefined) actions.push(...disabling(path, text, rule, line));
  }
  return actions;
}

/** A text with what ESLint can fix by itself fixed. */
export async function eslintFixed(
  path: string,
  text: string,
  request: Request = async (method, params) => hostFor(path)?.request(method, params),
): Promise<string> {
  const answer = (await request('eslint.lint', { path, text, fix: true })) as Answer;
  if (answer && 'refused' in answer) throw new Error(answer.refused);
  return answer?.fixed ?? text;
}

/** Fixes what ESLint can in files, in their documents: undo takes it back. */
async function fixFiles(paths: readonly string[]): Promise<void> {
  const { failed } = await changeFiles(
    paths,
    { name: NAME, change: (path, text) => eslintFixed(path, text) },
    () => true,
  );
  const [first] = failed;
  if (first) notifications.notify({ type: 'warning', title: SOURCE, content: first.error });
}

/** Its command, its turn as files are saved, and what asks about a project. */
export function setupEslint(
  { commands, menus }: Pick<MenuServices, 'commands' | 'menus'>,
  activeFile: () => string | undefined,
): void {
  /** The projects asked about. */
  const offered = new Set<string>();
  offer = async (worktree, path) => {
    const project = (projectOf(worktree) as ProjectState).path;
    if (offered.has(project)) return;
    const there = await hostFor(worktree)
      ?.request('eslint.has', { path })
      .catch(() => false);
    if (there !== true || offered.has(project)) return;
    offered.add(project);
    const say = (run: 'on' | 'off') => () => {
      const settings = settingsFor(worktree);
      settings.layers.repo.set('eslint.run', run);
      save(settings, ['repo']);
    };
    notifications.notify({
      type: 'information',
      title: 'This project has ESLint',
      content:
        'Run it on the files you open? Its configuration is code of the project’s, which runs then.',
      actions: [
        { label: 'Run ESLint', run: say('on') },
        { label: 'Don’t Run', run: say('off') },
      ],
    });
  };
  const target = () => {
    const file = activeFile();
    return file !== undefined && runs(file) === 'on' ? file : undefined;
  };
  commands.register({
    id: 'eslint.fix',
    label: NAME,
    enabled: () => target() !== undefined,
    visible: () => target() !== undefined,
    run: () => fixFiles([target() as string]),
  });
  menus.contribute({ menu: 'editor/content', item: { command: 'eslint.fix' }, group: 'z' });
  onBeforeSave(async ({ path, text }) => {
    if (runs(path) !== 'on' || settingsFor(worktreeHolding(path)).get('eslint.onSave') !== true) {
      return undefined;
    }
    // One that can't be fixed, or takes long, is saved as it is.
    const made = await inTime(eslintFixed(path, text).catch(() => undefined));
    return made === undefined ? undefined : { text: made, name: NAME };
  });
}
