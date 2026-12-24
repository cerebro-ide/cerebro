import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import type { Problem } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { documentFor, saveFiles } from '../src/documents.js';
import { useProjects, workspace } from '../src/environments.js';
import { eslintActions, eslintIn, setupEslint, withEslint } from '../src/eslint.js';
import { notifications } from '../src/notifications.js';
import { settingsFor } from '../src/settings.js';
import { FakeHost, project } from './fakes.js';

const at = (line: number, column: number) => ({ line, column });
const PATH = '/r/a.js';
const TEXT = 'var a;\n';
const VAR = {
  from: at(0, 0),
  to: at(0, 6),
  severity: 'error',
  message: 'Unexpected var.',
  rule: 'no-var',
  fix: { from: at(0, 0), to: at(0, 6), text: 'let a;' },
  suggestions: [{ title: 'Say const', edit: { from: at(0, 0), to: at(0, 3), text: 'const' } }],
};
const PARSING = {
  from: at(0, 0),
  to: at(0, 0),
  severity: 'error',
  message: 'Parsing error',
  suggestions: [],
};
const SERVER: Problem = { from: at(0, 4), to: at(0, 5), severity: 'warning', message: 'unused' };

let answer: unknown;
let has: () => boolean = () => true;
const host = new FakeHost({
  'eslint.has': () => has(),
  'eslint.lint': () => {
    if (answer instanceof Error) throw answer;
    return answer;
  },
  'fs.read': () => ({ text: TEXT }),
  'fs.write': () => ({}),
});
const commands = new CommandRegistry();
const menus = new MenuRegistry();
let file: string | undefined;
const set = (id: string, value: string | boolean) => {
  settingsFor('/r').layers.repo.set(id, value);
};
const soFar = vi.fn();
const ask = (path = PATH, server: readonly Problem[] | null = [SERVER], text = TEXT) =>
  withEslint(
    host.request.bind(host),
    { worktree: '/r', path, text },
    Promise.resolve(server),
    soFar,
  );
const balloons = () =>
  Array.from({ length: notifications.all.length }, (_, n) => notifications.all.get(n));

describe('ESLint', () => {
  beforeAll(() => {
    useProjects([project('/r', host)]);
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  });
  afterEach(() => {
    soFar.mockClear();
  });

  it('is asked about once for a project that has it, before any of it runs', async () => {
    // Nobody asks where nothing's set up to: a diff's window.
    expect(await ask()).toEqual([SERVER]);
    expect(host.params('eslint.has')).toEqual([]);
    setupEslint({ commands, menus }, () => file);
    has = () => {
      throw new Error('gone');
    };
    await ask();
    has = () => false;
    await ask();
    await expect.poll(() => host.params('eslint.has')).toHaveLength(2);
    expect(balloons()).toEqual([]);
    has = () => true;
    // Two files opened at once are one question; and later ones none.
    await Promise.all([ask(), ask('/r/b.js')]);
    await expect.poll(() => balloons()).toHaveLength(1);
    await ask();
    expect(host.params('eslint.has')).toHaveLength(4);
    // A file of another kind isn't ESLint's.
    await ask('/r/a.md');
    expect(host.params('eslint.has')).toHaveLength(4);
    expect(host.params('eslint.lint')).toEqual([]);
    const [balloon] = balloons();
    expect(balloon?.title).toBe('This project has ESLint');
    const [run, not] = balloon?.actions ?? [];
    expect([run?.label, not?.label]).toEqual(['Run ESLint', 'Don’t Run']);
    not?.run();
    expect(eslintIn('/r')).toBe('off');
    expect(commands.isEnabled('eslint.fix')).toBe(false);
    run?.run();
    expect(eslintIn('/r')).toBe('on');
    // Kept for the project.
    expect(JSON.stringify(localStorage)).toContain('eslint.run');
  });

  it('adds its problems to the server’s, which show first', async () => {
    answer = { problems: [VAR, PARSING] };
    const lint = {
      from: at(0, 0),
      to: at(0, 6),
      severity: 'error',
      message: 'ESLint: Unexpected var. (no-var)',
      source: 'ESLint',
      code: 'no-var',
    };
    const broken = {
      from: at(0, 0),
      to: at(0, 0),
      severity: 'error',
      message: 'ESLint: Parsing error',
      source: 'ESLint',
    };
    expect(await ask()).toEqual([SERVER, lint, broken]);
    expect(soFar.mock.calls).toEqual([[[SERVER], 'ESLint']]);
    // Without a server; and what can't be read said by the server alone.
    expect(await ask(PATH, null)).toEqual([lint, broken]);
    const error: Problem = { ...SERVER, severity: 'error' };
    expect(await ask(PATH, [error])).toEqual([error, lint]);
    // None there, or a question that fails: the server's.
    answer = null;
    expect(await ask()).toEqual([SERVER]);
    answer = new Error('no');
    expect(await ask()).toEqual([SERVER]);
  });

  it('says once why it can’t', async () => {
    const before = balloons().length;
    answer = { refused: 'Cannot find package' };
    expect(await ask()).toEqual([SERVER]);
    await ask();
    expect(balloons()).toHaveLength(before + 1);
    expect(balloons()[0]?.content).toBe('Cannot find package');
    // Said again once it has worked since.
    answer = { problems: [] };
    await ask();
    answer = { refused: 'Cannot find package' };
    await ask();
    expect(balloons()).toHaveLength(before + 2);
  });

  it('offers its fixes at a problem, in the text it was found in', async () => {
    const suppress = ['line', 'file'].map((of) => `ESLint: Suppress 'no-var' for current ${of}`);
    const plain = { ...VAR, from: at(2, 0), to: at(3, 1), fix: undefined, suggestions: [] };
    answer = { problems: [VAR, plain] };
    await ask(PATH);
    const titles = (place = at(0, 6), text = TEXT, path = PATH) =>
      eslintActions({ path, text, ...place }).map(({ title }) => title);
    expect(titles()).toEqual([
      "ESLint: Fix 'no-var'",
      'ESLint: Say const',
      'ESLint: Fix the whole file',
      ...suppress,
    ]);
    // At one it can't fix, the others can be; and none elsewhere, or in another text.
    expect(titles(at(3, 0))).toEqual(['ESLint: Fix the whole file', ...suppress]);
    expect(titles(at(0, 7))).toEqual([]);
    expect(titles(at(1, 9))).toEqual([]);
    expect(titles(at(0, 0), 'other')).toEqual([]);
    expect(titles(at(0, 0), TEXT, '/r/none.js')).toEqual([]);
    expect(eslintActions({ path: PATH, text: TEXT, ...at(0, 1) })[0]).toMatchObject({
      edits: [VAR.fix],
    });
    answer = { problems: [plain] };
    await ask();
    expect(titles(at(2, 0))).toEqual(suppress);
    // A comment of ESLint's that disables nothing breaks no rule, and can be taken out.
    answer = { problems: [{ ...VAR, rule: undefined, suggestions: [] }] };
    await ask();
    expect(titles()).toEqual(['ESLint: Fix this', 'ESLint: Fix the whole file']);
    answer = { problems: [VAR] };
    await ask();
  });

  it('disables a rule for a line, or for the file, by ESLint’s comments', async () => {
    /** The text with the rule broken at a line disabled there, and in the file. */
    const disabled = async (path: string, lines: string[], line: number) => {
      const text = lines.join('\n');
      const broken = {
        ...VAR,
        from: at(line, 1),
        to: at(line, 2),
        fix: undefined,
        suggestions: [],
      };
      answer = { problems: [broken, broken] };
      await ask(path, null, text);
      return eslintActions({ path, text, ...at(line, 1) }).map((action) => {
        const [edit] = 'edits' in action ? action.edits : [];
        if (!edit) throw new Error('no edit');
        const made = [...lines];
        const whole = made[edit.from.line] as string;
        made[edit.from.line] =
          whole.slice(0, edit.from.column) + edit.text + whole.slice(edit.from.column);
        return made.join('\n').split('\n');
      });
    };
    const script = ['#!/usr/bin/env node', '{', '  var a;', '}'];
    expect(await disabled('/r/a.js', script, 2)).toEqual([
      [script[0], '{', '  // eslint-disable-next-line no-var', '  var a;', '}'],
      [script[0], '/* eslint-disable no-var */', '{', '  var a;', '}'],
    ]);
    // Added to the comments there, before the reason they give.
    const next = '// eslint-disable-next-line max-len -- long';
    expect(await disabled('/r/a.js', ['/* eslint-disable eqeqeq */', next, 'var a;'], 2)).toEqual([
      [
        '/* eslint-disable eqeqeq */',
        '// eslint-disable-next-line max-len, no-var -- long',
        'var a;',
      ],
      ['/* eslint-disable eqeqeq, no-var */', next, 'var a;'],
    ]);
    expect((await disabled('/r/a.js', ['var a;'], 0))[0]).toEqual([
      '// eslint-disable-next-line no-var',
      'var a;',
    ]);
    // Among an element's children; and not within a text, nor in another language.
    expect((await disabled('/r/a.jsx', ['x = <a>', '  <b/>', '</a>'], 1))[0]).toEqual([
      'x = <a>',
      '  {/* eslint-disable-next-line no-var */}',
      '  <b/>',
      '</a>',
    ]);
    expect(await disabled('/r/a.js', ['x = `', ' a`'], 1)).toEqual([
      ['/* eslint-disable no-var */', 'x = `', ' a`'],
    ]);
    expect(await disabled('/r/a.vue', ['<p>a</p>'], 0)).toEqual([]);
    answer = { problems: [VAR] };
    await ask();
  });

  it('fixes a file by its command or its action, which undo takes back', async () => {
    const doc = await documentFor(PATH);
    if ('error' in doc) throw new Error(doc.error);
    const now = () => doc.text.peek().toString();
    expect(commands.isEnabled('eslint.fix')).toBe(false);
    file = '/r/a.md';
    expect(commands.get('eslint.fix')?.visible?.(undefined)).toBe(false);
    file = PATH;
    answer = { problems: [], fixed: 'let a;\n' };
    commands.execute('eslint.fix');
    await expect.poll(now).toBe('let a;\n');
    expect(host.params('eslint.lint').at(-1)).toEqual({ path: PATH, text: TEXT, fix: true });
    doc.replace(TEXT);
    const whole = eslintActions({ path: PATH, text: TEXT, ...at(0, 0) }).find(
      ({ title }) => title === 'ESLint: Fix the whole file',
    );
    if (whole && 'run' in whole) whole.run();
    await expect.poll(now).toBe('let a;\n');
    // Nothing to fix, no ESLint any more, and one that fails.
    for (answer of [{ problems: [] }, null]) {
      const asked = host.params('eslint.lint').length;
      commands.execute('eslint.fix');
      await expect.poll(() => host.params('eslint.lint')).toHaveLength(asked + 1);
    }
    const before = balloons().length;
    answer = { refused: 'It broke' };
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    commands.execute('eslint.fix');
    await expect.poll(() => balloons()).toHaveLength(before + 1);
    failed.mockRestore();
    expect(balloons()[0]?.content).toBe('It broke');
    expect(now()).toBe('let a;\n');
  });

  it('fixes files as they’re saved, where the settings say', async () => {
    const doc = await documentFor(PATH);
    if ('error' in doc) throw new Error(doc.error);
    let count = 0;
    /** Whether a text not saved yet was fixed as it was. */
    const saved = async () => {
      const text = `var a${String(++count)};\n`;
      doc.replace(text);
      await saveFiles([PATH]);
      const now = doc.text.peek().toString();
      return now === text ? 'as it is' : now;
    };
    answer = { problems: [], fixed: 'let a;\n' };
    expect(await saved()).toBe('as it is');
    set('eslint.onSave', true);
    expect(await saved()).toBe('let a;\n');
    // One it can't fix is saved as it is.
    answer = { refused: 'It broke' };
    expect(await saved()).toBe('as it is');
    set('eslint.run', 'off');
    answer = { problems: [], fixed: 'let a;\n' };
    expect(await saved()).toBe('as it is');
  });
});
