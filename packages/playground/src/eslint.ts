// The project's own ESLint, which the host runs (its eslint.ts), as WebStorm's (from memory, a claim):
// its problems with those of the language server, in editors and diffs; Alt+Enter's fixes; and Fix
// ESLint Problems, by its command and as files are saved. A project's configuration is code, which
// would run as a file's opened: so the project's asked about first, once, by a balloon.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { Problem, SoFar } from '@cerebro-ide/ui-editor';
import { onBeforeSave } from './documents.js';
import { hostFor, projectOf, worktreeHolding, type ProjectState } from './environments.js';
import { notificationsOf } from './notifications.js';
import { matchesGlob } from './prettier-plugin.js';
import { save, settingsFor } from './settings.js';
import type { TypoAction } from './spelling.js';
import { changeFiles, inTime } from './tidy.js';

type Edit = Extract<TypoAction, { edits: unknown }>['edits'][number];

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

/** What ESLint can do about its problems at a place, in the text it found them in. */
export function eslintActions(
  at: { path: string; text: string } & Edit['from'],
): readonly TypoAction[] {
  const { path, text } = at;
  const last = said.get(path);
  if (last?.text !== text || runs(path) !== 'on') return [];
  const here = last.problems.filter(({ from, to }) => before(from, at) && before(at, to));
  const actions = here.flatMap(({ rule, fix, suggestions }): TypoAction[] => [
    ...(fix ? [{ title: `ESLint: Fix '${rule as string}'`, edits: [fix] }] : []),
    ...suggestions.map(({ title, edit }) => ({ title: `ESLint: ${title}`, edits: [edit] })),
  ]);
  if (here.length === 0 || !last.problems.some(({ fix }) => fix)) return actions;
  return [...actions, { title: 'ESLint: Fix the whole file', run: () => void fixFiles([path]) }];
}

/** A text with what ESLint can fix by itself fixed. */
async function fixed(path: string, text: string): Promise<string> {
  const answer = (await hostFor(path)?.request('eslint.lint', { path, text, fix: true })) as Answer;
  if (answer && 'refused' in answer) throw new Error(answer.refused);
  return answer?.fixed ?? text;
}

/** Fixes what ESLint can in files, in their documents: undo takes it back. */
async function fixFiles(paths: readonly string[]): Promise<void> {
  const { failed } = await changeFiles(paths, { name: NAME, change: fixed }, () => true);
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
    const made = await inTime(fixed(path, text).catch(() => undefined));
    return made === undefined ? undefined : { text: made, name: NAME };
  });
}
