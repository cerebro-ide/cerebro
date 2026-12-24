// The project's own ESLint and Stylelint, which the host runs (its linters.ts), as WebStorm's (from
// memory, a claim): their problems with those of the language server, in editors and diffs; Alt+Enter's fixes, and
// their rules disabled there for a line or the file; and Fix ESLint Problems, by its command and as files are saved. A project's configuration is code, which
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

/** A linter: its settings, requests and command are under its id, as its own comments are. */
interface Linter {
  id: 'eslint' | 'stylelint';
  name: string;
  /** What its command does. */
  fixes: string;
}
const LINTERS: readonly Linter[] = [
  { id: 'eslint', name: 'ESLint', fixes: 'Fix ESLint Problems' },
  { id: 'stylelint', name: 'Stylelint', fixes: 'Fix Stylelint Problems' },
];
const notifications = notificationsOf('files');

/**
 * The linter the settings name for a file, the first where they name both, and whether they say it's
 * run, or to be asked about.
 */
function linterOf(
  path: string,
  worktree = worktreeHolding(path),
): { linter: Linter; run: 'ask' | 'on' | 'off' } | undefined {
  const settings = settingsFor(worktree);
  const linter = LINTERS.find(({ id }) => matchesGlob(settings.get(`${id}.files`) as string, path));
  return linter && { linter, run: settings.get(`${linter.id}.run`) as 'ask' | 'on' | 'off' };
}

/** The linter that's run on a file, if one is. */
function running(path: string, worktree?: string): Linter | undefined {
  const found = linterOf(path, worktree);
  return found?.run === 'on' ? found.linter : undefined;
}

/** Another value once a linter is turned on or off for a worktree. Read reactively. */
export const lintersIn = (worktree: string): string =>
  LINTERS.map(({ id }) => settingsFor(worktree).get(`${id}.run`)).join();

/** What it last said of each file, and of which text: for its fixes. */
const said = new Map<string, { text: string; problems: readonly LintProblem[] }>();
/** Why each last couldn't, in each worktree: said once. */
const refusals = new Map<string, string>();

function refused({ id, name }: Linter, worktree: string, why: string): void {
  const key = `${id} ${worktree}`;
  if (refusals.get(key) === why) return;
  refusals.set(key, why);
  notifications.notify({ type: 'warning', title: name, content: why });
}

const shown = ({ name }: Linter, { from, to, severity, message, rule }: LintProblem): Problem => ({
  from,
  to,
  severity,
  message: `${name}: ${message}${rule === undefined ? '' : ` (${rule})`}`,
  source: name,
  ...(rule === undefined ? {} : { code: rule }),
});

// Set in the project's window: a diff's doesn't ask.
let offer: ((linter: Linter, worktree: string, path: string) => Promise<void>) | undefined;

/**
 * A file's problems from its language `server`, and its linter's where that's run on the file: the
 * server's `soFar`, as a linter may be slow.
 */
export async function withLinter(
  request: Request,
  { worktree, path, text }: { worktree: string; path: string; text: string },
  server: Promise<readonly Problem[] | null>,
  soFar: SoFar,
): Promise<readonly Problem[] | null> {
  const { linter, run } = linterOf(path, worktree) ?? {};
  if (!linter) return server;
  if (run === 'ask') void offer?.(linter, worktree, path);
  if (run !== 'on') return server;
  const lint = request(`${linter.id}.lint`, { path, text }).catch(() => null) as Promise<Answer>;
  const first = server.then((found) => {
    if (found) soFar(found, linter.name);
    return found;
  });
  const [found, answer] = await Promise.all([first, lint]);
  if (!answer) return found;
  if ('refused' in answer) {
    refused(linter, worktree, answer.refused);
    return found;
  }
  refusals.delete(`${linter.id} ${worktree}`);
  // What can't be read is the server's to say, where it does.
  const broken = found?.some(({ severity }) => severity === 'error') === true;
  const problems = answer.problems.filter(({ rule }) => rule !== undefined || !broken);
  said.set(path, { text, problems });
  return [...(found ?? []), ...problems.map((problem) => shown(linter, problem))];
}

const before = (a: Edit['from'], b: Edit['from']) =>
  a.line < b.line || (a.line === b.line && a.column <= b.column);

/** A comment that disables rules for the line after it, or the file it's first in: up to its rules' end. */
const DISABLING = {
  eslint: {
    line: /^\s*(?:\/\/|\{?\s*\/\*)\s*eslint-disable-next-line\s+\S.*?(?=\s+--\s|\s*\*\/|\s*$)/,
    file: /^\s*\/\*\s*eslint-disable\s+\S.*?(?=\s+--\s|\s*\*\/)/,
  },
  stylelint: {
    line: /^\s*\/[/*]\s*stylelint-disable-next-line\s+\S.*?(?=\s+--\s|\s*\*\/|\s*$)/,
    file: /^\s*\/\*\s*stylelint-disable\s+\S.*?(?=\s+--\s|\s*\*\/)/,
  },
};

/** What disables a rule for the line it's broken on, or for the file, by the linter's own comments. */
function disabling(
  { id, name }: Linter,
  path: string,
  text: string,
  rule: string,
  line: number,
): ContextAction[] {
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
  const directive = `${id}-disable-next-line ${rule}`;
  const made = {
    jsx: `{/* ${directive} */}`,
    style: `/* ${directive} */`,
    code: `// ${directive}`,
  };
  // A script's first line, which says what runs it, stays the first.
  const top = text.startsWith('#!') ? 1 : 0;
  return [
    ...(place
      ? [
          {
            title: `${name}: Suppress '${rule}' for current line`,
            edits: [edit(line - 1, DISABLING[id].line, line, indent + made[place])],
          },
        ]
      : []),
    ...(commentPlace(path, text, 0)
      ? [
          {
            title: `${name}: Suppress '${rule}' for current file`,
            edits: [edit(top, DISABLING[id].file, top, `/* ${id}-disable ${rule} */`)],
          },
        ]
      : []),
  ];
}

/**
 * What a file's linter can do about its problems at a place, in the text it found them in; `fixWhole` fixes
 * the file's others too.
 */
export function lintActions(
  at: { path: string; text: string } & Edit['from'],
  worktree = worktreeHolding(at.path),
  fixWhole: () => unknown = () => fixFile(at.path),
): readonly ContextAction[] {
  const { path, text } = at;
  const last = said.get(path);
  const linter = running(path, worktree);
  if (last?.text !== text || !linter) return [];
  const { name } = linter;
  const here = last.problems.filter(({ from, to }) => before(from, at) && before(at, to));
  const actions = here.flatMap(({ rule, fix, suggestions }): ContextAction[] => [
    ...(fix
      ? [
          {
            title: rule === undefined ? `${name}: Fix this` : `${name}: Fix '${rule}'`,
            edits: [fix],
          },
        ]
      : []),
    ...suggestions.map(({ title, edit }) => ({ title: `${name}: ${title}`, edits: [edit] })),
  ]);
  if (here.length > 0 && last.problems.some(({ fix }) => fix)) {
    actions.push({ title: `${name}: Fix the whole file`, run: () => void fixWhole() });
  }
  const broken = new Map(here.map(({ rule, from }) => [rule, from.line]));
  for (const [rule, line] of broken) {
    if (rule !== undefined) actions.push(...disabling(linter, path, text, rule, line));
  }
  return actions;
}

/** A file's text with what its linter can fix by itself fixed, for one that's run on it. */
export async function lintFixed(
  path: string,
  text: string,
  request: Request = async (method, params) => hostFor(path)?.request(method, params),
): Promise<string> {
  const { id } = (linterOf(path) as { linter: Linter }).linter;
  const answer = (await request(`${id}.lint`, { path, text, fix: true })) as Answer;
  if (answer && 'refused' in answer) throw new Error(answer.refused);
  return answer?.fixed ?? text;
}

/** Fixes what its linter can in a file, in its document: undo takes it back. */
async function fixFile(path: string): Promise<void> {
  const { name, fixes } = (linterOf(path) as { linter: Linter }).linter;
  const { failed } = await changeFiles(
    [path],
    { name: fixes, change: (path, text) => lintFixed(path, text) },
    () => true,
  );
  const [first] = failed;
  if (first) notifications.notify({ type: 'warning', title: name, content: first.error });
}

/** Their commands, their turn as files are saved, and what asks about a project. */
export function setupLinters(
  { commands, menus }: Pick<MenuServices, 'commands' | 'menus'>,
  activeFile: () => string | undefined,
): void {
  /** What's been asked about: a linter, in a project. */
  const offered = new Set<string>();
  offer = async ({ id, name }, worktree, path) => {
    const asked = `${id} ${(projectOf(worktree) as ProjectState).path}`;
    if (offered.has(asked)) return;
    const there = await hostFor(worktree)
      ?.request(`${id}.has`, { path })
      .catch(() => false);
    if (there !== true || offered.has(asked)) return;
    offered.add(asked);
    const say = (run: 'on' | 'off') => () => {
      const settings = settingsFor(worktree);
      settings.layers.repo.set(`${id}.run`, run);
      save(settings, ['repo']);
    };
    notifications.notify({
      type: 'information',
      title: `This project has ${name}`,
      content:
        'Run it on the files you open? Its configuration is code of the project’s, which runs then.',
      actions: [
        { label: `Run ${name}`, run: say('on') },
        { label: 'Don’t Run', run: say('off') },
      ],
    });
  };
  for (const linter of LINTERS) {
    const isRun = () => {
      const file = activeFile();
      return file !== undefined && running(file) === linter;
    };
    const command = `${linter.id}.fix`;
    commands.register({
      id: command,
      label: linter.fixes,
      enabled: isRun,
      visible: isRun,
      run: () => fixFile(activeFile() as string),
    });
    menus.contribute({ menu: 'editor/content', item: { command }, group: 'z' });
  }
  onBeforeSave(async ({ path, text }) => {
    const linter = running(path);
    if (!linter || settingsFor(worktreeHolding(path)).get(`${linter.id}.onSave`) !== true) {
      return undefined;
    }
    // One that can't be fixed, or takes long, is saved as it is.
    const made = await inTime(lintFixed(path, text).catch(() => undefined));
    return made === undefined ? undefined : { text: made, name: linter.fixes };
  });
}
