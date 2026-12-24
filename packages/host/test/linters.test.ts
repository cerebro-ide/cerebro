import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Linters } from '../src/index.js';
import { serveLinter, type LintRequest } from '../src/lint-worker.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-linters-')));
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  return join(root, path);
};
/** A project with this repo's ESLint, as `npm install eslint` puts it. */
mkdirSync(join(root, 'flat', 'node_modules'), { recursive: true });
symlinkSync(
  dirname(createRequire(import.meta.url).resolve('eslint/package.json')),
  join(root, 'flat', 'node_modules', 'eslint'),
  'junction',
);
const CONFIG = `export default [
  { ignores: ['ignored.js'] },
  { rules: { 'no-var': 'error', eqeqeq: 'warn', 'no-prototype-builtins': 'error' } },
];
`;
const config = write('flat/eslint.config.mjs', CONFIG);
const file = join(root, 'flat', 'src', 'a.js');

/** A process that isn't one: what it's sent is answered here, by `serve`. */
class Child extends EventEmitter {
  killed = false;
  kill() {
    this.killed = true;
    return true;
  }
  readonly asked = new EventEmitter();
  send(request: LintRequest) {
    this.asked.emit('message', request);
    return true;
  }
}
const children: Child[] = [];
/** The linters in processes run by the worker's own code, or by nothing, for `silent`. */
const lintersOf = (silent = false, patience?: number, idle?: number) =>
  new Linters(
    () => {
      const child = new Child();
      children.push(child);
      if (!silent) {
        serveLinter({
          on: (event, listener) => child.asked.on(event, listener),
          send: (answer) => child.emit('message', answer),
        });
      }
      return child as unknown as ChildProcess;
    },
    patience,
    idle,
  );

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('ESLint', () => {
  it('finds a text’s problems by the project’s package and configuration, and fixes it', async () => {
    const linters = lintersOf();
    const text = 'var a = 1;\nif (a == 2) a.hasOwnProperty("x");\n';
    expect(await linters.has('eslint', file)).toBe(true);
    const answer = await linters.lint('eslint', file, text, false);
    expect(answer).toEqual({
      problems: [
        {
          from: { line: 0, column: 0 },
          to: { line: 0, column: 10 },
          severity: 'error',
          message: 'Unexpected var, use let or const instead.',
          rule: 'no-var',
          fix: {
            from: { line: 0, column: 0 },
            to: { line: 0, column: 10 },
            text: 'let a = 1;',
          },
          suggestions: [],
        },
        expect.objectContaining({ severity: 'warning', rule: 'eqeqeq' }),
        expect.objectContaining({
          rule: 'no-prototype-builtins',
          suggestions: [
            {
              title: expect.stringContaining('Object.prototype.hasOwnProperty') as string,
              edit: {
                from: { line: 1, column: 12 },
                to: { line: 1, column: 29 },
                text: expect.stringContaining('call(a, ') as string,
              },
            },
          ],
        }),
      ],
    });
    const fixed = await linters.lint('eslint', file, text, true);
    expect(fixed).toMatchObject({ fixed: text.replace('var', 'let') });
    // One that can't be read, and one that's ignored.
    expect(await linters.lint('eslint', file, 'let =', false)).toMatchObject({
      problems: [{ message: expect.stringMatching(/^Parsing error/) as string, suggestions: [] }],
    });
    const ignored = join(root, 'flat', 'ignored.js');
    expect(await linters.lint('eslint', ignored, text, false)).toEqual({ problems: [] });
    linters.close();
  });

  it('is started anew once its configuration changes, and says what’s wrong with it', async () => {
    const linters = lintersOf();
    const from = children.length;
    await linters.lint('eslint', file, '', false);
    await linters.lint('eslint', file, '', false);
    expect(children).toHaveLength(from + 1);
    write('flat/eslint.config.mjs', `throw new Error('not today\\nand more');`);
    utimesSync(config, 1, 1);
    expect(await linters.lint('eslint', file, '', false)).toEqual({ refused: 'not today' });
    expect(children).toHaveLength(from + 2);
    expect(children[from]?.killed).toBe(true);
    write('flat/eslint.config.mjs', `throw 'odd';`);
    utimesSync(config, 2, 2);
    expect(await linters.lint('eslint', file, '', false)).toEqual({ refused: 'odd' });
    write('flat/eslint.config.mjs', CONFIG);
    linters.close();
    expect(children.at(-1)?.killed).toBe(true);
  });

  it('is the project’s older kind too, by .eslintrc or the package.json', async () => {
    write(
      'old/node_modules/eslint/index.js',
      `exports.ESLint = class {
        constructor(options) { this.options = options; }
        async lintText(text, { filePath }) {
          return [{ messages: [{ ruleId: null, severity: 1, message: this.options.cwd }] }];
        }
      };`,
    );
    write('old/.eslintrc.json', '{}');
    write('old/a/package.json', '{ "eslintConfig": {} }');
    // One with the name alone, and one that can't be read.
    write('old/b/package.json', '{ "devDependencies": { "eslintConfig": "1" } }');
    write('old/b/c/package.json', '{');
    const linters = lintersOf();
    const cwds = async (path: string) => {
      const answer = await linters.lint('eslint', join(root, path), '', false);
      return answer && 'problems' in answer ? answer.problems.map(({ message }) => message) : [];
    };
    // The closest's folder.
    expect(await cwds('old/a/x.js')).toEqual([join(root, 'old', 'a')]);
    expect(await cwds('old/b/c/x.js')).toEqual([join(root, 'old')]);
    linters.close();
  });

  it('is none without a configuration, or a package', async () => {
    const linters = lintersOf();
    write('none/eslint.config.js', '');
    for (const path of ['none/x.js', 'x.js', 'gone/x.js']) {
      expect(await linters.has('eslint', join(root, path))).toBe(false);
    }
    expect(await linters.lint('eslint', join(root, 'none', 'x.js'), '', false)).toBeNull();
    linters.close();
  });

  it('answers the last asked of each file, one at a time', async () => {
    const linters = lintersOf(true);
    const answers = ['1', '2', '3'].map((text) => linters.lint('eslint', file, text, false));
    const fixed = linters.lint('eslint', file, '3', true);
    const child = await expect
      .poll(() => children.at(-1)?.asked.listenerCount('message'))
      .toBe(0)
      .then(() => children.at(-1) as Child);
    const sent: LintRequest[] = [];
    child.asked.on('message', (request: LintRequest) => sent.push(request));
    // The first is asked before anyone listens here; its answer has the next asked.
    await new Promise((resolve) => setTimeout(resolve, 100));
    child.emit('message', { id: 9, problems: [] });
    child.emit('message', { id: 1, problems: [] });
    expect(sent.map(({ id, fix }) => [id, fix])).toEqual([[2, false]]);
    child.emit('message', { id: 2, problems: [] });
    child.emit('message', { id: 3, problems: [], fixed: '' });
    const said = await Promise.all(answers);
    expect(said.filter((answer) => answer !== null)).toHaveLength(2);
    expect(await fixed).toEqual({ problems: [], fixed: '' });
    // One that answers twice says nothing more.
    child.emit('message', { id: 3, problems: [] });
    linters.close();
  });

  it('refuses one that takes too long, ends, or can’t be started; and ends one unasked', async () => {
    const slow = lintersOf(true, 50);
    expect(await slow.lint('eslint', file, '', false)).toEqual({
      refused: 'ESLint took longer than 0.05 seconds',
    });
    const linters = lintersOf(true);
    const asked = async (then: (child: Child) => void) => {
      const from = children.length;
      const answer = linters.lint('eslint', file, '', false);
      await expect.poll(() => children.length).toBe(from + 1);
      const waiting = linters.lint('eslint', file, '', true);
      await new Promise((resolve) => setTimeout(resolve, 50));
      const child = children.at(-1) as Child;
      then(child);
      // Said again once it's ended: nobody's told twice.
      child.emit('error', new Error('late'));
      return [await answer, await waiting];
    };
    expect(await asked((child) => child.emit('exit', 1))).toEqual([
      { refused: 'ESLint ended before it answered' },
      null,
    ]);
    expect(await asked((child) => child.emit('error', new Error('EAGAIN')))).toEqual([
      { refused: 'ESLint couldn’t be started: EAGAIN' },
      null,
    ]);
    linters.close();
    const idle = lintersOf(false, undefined, 50);
    await idle.lint('eslint', file, '', false);
    const last = children.at(-1) as Child;
    expect(last.killed).toBe(false);
    await expect.poll(() => last.killed).toBe(true);
  });

  it('runs as this host’s own entry point, by Node, in the configuration’s folder', async () => {
    const entry = write(
      'entry.cjs',
      `process.on('message', ({ id }) => process.send({ id, refused: JSON.stringify([
        process.argv[2], process.cwd(), process.env.ELECTRON_RUN_AS_NODE]) }));`,
    );
    const [, before] = process.argv;
    process.argv[1] = entry;
    const linters = new Linters();
    const answer = await linters.lint('eslint', file, '', false);
    process.argv[1] = before as string;
    linters.close();
    expect(answer).toEqual({ refused: JSON.stringify(['lint', join(root, 'flat'), '1']) });
  });
});

describe('Stylelint', () => {
  // As 18.3 answers (measured), and no more than is asked of it.
  write(
    'styles/node_modules/stylelint/index.mjs',
    `export default { async lint({ code, codeFilename, cwd, fix, computeEditInfo }) {
      if (codeFilename.includes('ignored')) return { results: [] };
      if (code === 'a {') {
        return { results: [{ invalidOptionWarnings: [], warnings: [{ line: 1, column: 1,
          rule: 'CssSyntaxError', severity: 'error', text: 'Unclosed block (CssSyntaxError)' }] }] };
      }
      const at = code.indexOf('RED');
      const wrong = at < 0 ? [] : [{ line: 2, column: 10, endLine: 2, endColumn: 13,
        rule: 'value-keyword-case', severity: 'error',
        text: 'Expected "RED" to be "red" (value-keyword-case)',
        ...(computeEditInfo ? { fix: { range: [at, at + 3], text: 'red' } } : {}) }];
      return { ...(fix ? { code: code.replace('RED', 'red') } : {}),
        results: [{ warnings: fix ? [] : wrong, invalidOptionWarnings: [{ text: cwd }] }] };
    } };`,
  );
  write(
    'styles/node_modules/stylelint/package.json',
    '{ "name": "stylelint", "exports": { ".": { "default": "./index.mjs" } } }',
  );
  write('styles/package.json', '{ "devDependencies": { "stylelint": "18.3.0" } }');

  it('finds a style sheet’s problems, by the closest of its configurations, and fixes it', async () => {
    const linters = lintersOf();
    const path = join(root, 'styles', 'app', 'a.css');
    // The package alone, named in the manifest, is no configuration.
    expect(await linters.has('stylelint', path)).toBe(false);
    write('styles/.stylelintrc.json', '{}');
    expect(await linters.has('stylelint', path)).toBe(true);
    expect(await linters.has('eslint', path)).toBe(false);
    const text = 'a {\n  color: RED;\n}\n';
    const top = { line: 0, column: 0 };
    const place = { from: { line: 1, column: 9 }, to: { line: 1, column: 12 } };
    expect(await linters.lint('stylelint', path, text, false)).toEqual({
      problems: [
        {
          ...place,
          severity: 'error',
          message: 'Expected "RED" to be "red"',
          rule: 'value-keyword-case',
          fix: { ...place, text: 'red' },
          suggestions: [],
        },
        // What's wrong with the configuration; here, the folder it's run in.
        {
          from: top,
          to: top,
          severity: 'warning',
          message: join(root, 'styles'),
          suggestions: [],
        },
      ],
    });
    const fixed = text.replace('RED', 'red');
    expect(await linters.lint('stylelint', path, text, true)).toMatchObject({ fixed });
    expect(await linters.lint('stylelint', path, fixed, true)).not.toHaveProperty('fixed');
    // One that can't be read, and one that's ignored.
    expect(await linters.lint('stylelint', path, 'a {', false)).toEqual({
      problems: [
        { from: top, to: top, severity: 'error', message: 'Unclosed block', suggestions: [] },
      ],
    });
    const ignored = join(root, 'styles', 'ignored.css');
    expect(await linters.lint('stylelint', ignored, text, false)).toEqual({ problems: [] });
    write('styles/app/package.json', '{ "stylelint": {} }');
    expect(await linters.lint('stylelint', path, '', false)).toMatchObject({
      problems: [{ message: join(root, 'styles', 'app') }],
    });
    linters.close();
  });
});
