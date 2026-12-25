import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { Connection, ErrorCodes } from '@cerebro-ide/protocol';
import type { Linters } from '../src/linters.js';
import { repoFile } from '../src/host.js';
import { encodeFile } from '../src/encoding.js';
import { describe, expect, it, onTestFailed, vi, type Mock } from 'vitest';
import {
  SESSIONS,
  defaultHookCommand,
  defaultRebaseEditorCommand,
  git as runGit,
  gitBytes as realBytes,
  GitError,
  listTurns,
  hookSettings,
  makeSpawnHelperExecutable,
  nodePty,
  PROTOCOL_VERSION,
  STOP_WITHIN,
  serve,
  sendHook,
  serveOn,
  shellWord,
  type Git,
  type GitBytes,
  MAX_FILE_SIZE,
  type LanguageServers,
  type Pty,
  type Turn,
} from '../src/index.js';
import { askPassClient } from '../src/askpass.js';

type Env = Record<string, string>;

const PORCELAIN = 'worktree /repo\nHEAD abc\nbranch refs/heads/main\n\n';

/** What the host's remote commands run with: git's credential helpers left out, asking the page. */
const HELPERLESS = ['-c', 'credential.helper='];
const ASKING = expect.objectContaining({
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: expect.stringMatching(/git\.(sh|bat)$/) as string,
  SSH_ASKPASS: expect.stringMatching(/ssh\.(sh|bat)$/) as string,
  SSH_ASKPASS_REQUIRE: 'force',
}) as Env;
/** A remote command's own arguments. */
const bare = (args: readonly string[]) => (args[0] === '-c' ? args.slice(2) : args);

/** A mocked git whose `diff` writes `patch` where it's told, `answer` answering the rest. */
const diffing = (patch: string, answer: Git = () => Promise.resolve('')) =>
  vi.fn<Git>((cwd, args, env, input) => {
    const file = args[0] === 'diff' ? args[1]?.replace('--output=', '') : undefined;
    if (file === undefined) return answer(cwd, args, env, input);
    writeFileSync(file, patch);
    return Promise.resolve('');
  });
/** `git diff`'s arguments, into a file. */
const diffArgs = (...args: string[]): unknown[] => [
  'diff',
  expect.stringMatching(/^--output=/),
  '--binary',
  '-M',
  ...args,
];

/** A UI-side connection to a host served on another connection. */
function connect(
  git: Mock<Git> = vi.fn(() => Promise.resolve(PORCELAIN)),
  pty?: () => Pty,
  languageServers?: LanguageServers,
  rg?: string,
  // A file at a commit: the mocked git's text, as bytes.
  gitBytes: GitBytes = async (cwd, args) => new TextEncoder().encode(await git(cwd, args)),
  linters?: Linters,
) {
  // eslint-disable-next-line prefer-const -- the two refer to each other
  let host: Connection;
  const ui = new Connection((line) => {
    host.receive(line);
  });
  host = new Connection((line) => {
    ui.receive(line);
  });
  // Where a test that fails had got to: one timed out in CI, stuck at a step not known (backlog).
  onTestFailed(() => {
    const { calls, settledResults } = git.mock;
    const last = calls.slice(-5).map(([, args], index) => {
      const settled = settledResults[Math.max(0, calls.length - 5) + index];
      return `git ${args.join(' ')}: ${settled?.type ?? 'not called'}`;
    });
    console.log(['The last of git’s commands:', ...last].join('\n  '));
  });
  const stop = serveOn(host, {
    repo: '/default',
    git,
    gitBytes,
    ...(pty ? { pty } : {}),
    ...(languageServers ? { languageServers } : {}),
    ...(rg ? { rg } : {}),
    ...(linters ? { linters } : {}),
  });
  return { ui, git, stop };
}

describe('the host’s methods', () => {
  it('answers a ping with the protocol’s version', async () => {
    expect(await connect().ui.request('host.ping')).toEqual({ version: PROTOCOL_VERSION });
  });

  it('lists worktrees of the repository asked for, or its own', async () => {
    const { ui, git } = connect();
    expect(await ui.request('git.worktrees', { repo: '/other' })).toEqual([
      { path: '/repo', head: 'abc', branch: 'main', main: true, bare: false },
    ]);
    expect(git).toHaveBeenCalledWith('/other', ['worktree', 'list', '--porcelain']);
    await ui.request('git.worktrees');
    await ui.request('git.worktrees', null);
    expect(git).toHaveBeenLastCalledWith('/default', ['worktree', 'list', '--porcelain']);
  });

  it('refuses a repository that isn’t a path, and passes git’s failures on', async () => {
    const { ui } = connect(vi.fn(() => Promise.reject(new Error('not a git repository'))));
    await expect(ui.request('git.worktrees', { repo: 5 })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
    await expect(ui.request('git.worktrees')).rejects.toMatchObject({
      message: 'not a git repository',
    });
  });
});

describe('test reports', () => {
  it('gives a run a file to write its report to, and tells of it; stopped, its folder goes', async () => {
    const { ui, stop } = connect();
    const told: unknown[] = [];
    ui.onNotification('tests.reported', (params) => {
      told.push(params);
    });
    ui.onNotification('tests.covered', (params) => {
      told.push(params);
    });
    const { report } = (await ui.request('tests.report')) as { report: string };
    writeFileSync(
      report,
      JSON.stringify({ testResults: [{ name: '/r/a', assertionResults: [] }] }),
    );
    await expect.poll(() => told).toEqual([{ report, files: [{ path: '/r/a', tests: [] }] }]);
    const asked = await ui.request('tests.report', { coverage: true });
    const { report: second, coverage } = asked as { report: string; coverage: string };
    mkdirSync(coverage);
    writeFileSync(join(coverage, 'coverage-final.json'), '{}');
    writeFileSync(second, '{"testResults":[]}');
    await expect.poll(() => told.at(-1)).toEqual({ report: second, files: [] });
    await stop();
    expect(existsSync(dirname(report))).toBe(false);
  });
});

describe('language servers', () => {
  it('asks them about a file as the UI has it, and checks what it’s given', async () => {
    const servers = {
      open: vi.fn(),
      definitions: vi.fn(() => Promise.resolve([{ path: '/w/a.ts', line: 1, column: 2 }])),
      usages: vi.fn(() => Promise.resolve(null)),
      definitionSpans: vi.fn(() => Promise.resolve(null)),
      prepareCalls: vi.fn(() => Promise.resolve(null)),
      incomingCalls: vi.fn(() => Promise.resolve([])),
      outgoingCalls: vi.fn(() => Promise.resolve([])),
      implementations: vi.fn(() => Promise.resolve([])),
      typeDefinitions: vi.fn(() => Promise.resolve(null)),
      organizeImports: vi.fn(() => Promise.resolve([])),
      trying: vi.fn(
        async (_: string, file: { path: string; text: string }, ask: (a: unknown) => unknown) =>
          (await ask({ ...file, symbols: () => Promise.resolve([]) })) ?? null,
      ),
      highlights: vi.fn(() => Promise.resolve([])),
      markers: vi.fn(() => Promise.resolve([])),
      structure: vi.fn(() => Promise.resolve(null)),
      inherited: vi.fn(() => Promise.resolve([])),
      folds: vi.fn(() => Promise.resolve(null)),
      inlays: vi.fn(() => Promise.resolve(null)),
      format: vi.fn(() => Promise.resolve([])),
      problems: vi.fn(() => Promise.resolve(null)),
      contextActions: vi.fn(() => Promise.resolve([])),
      completions: vi.fn(() => Promise.resolve(null)),
      hover: vi.fn(() => Promise.resolve(null)),
      signatures: vi.fn(() => Promise.resolve(null)),
      renaming: vi.fn(() => Promise.resolve(null)),
      rename: vi.fn(() => Promise.resolve(null)),
      willRename: vi.fn(() => Promise.resolve(null)),
      fileUsages: vi.fn(() => Promise.resolve(null)),
      completionDetails: vi.fn(() => Promise.resolve({ edits: [] })),
      codeVision: vi.fn(() => Promise.resolve([])),
      prepareTypes: vi.fn(() => Promise.resolve([])),
      supertypes: vi.fn(() => Promise.resolve(null)),
      subtypes: vi.fn(() => Promise.resolve([])),
      prepareMethod: vi.fn(() => Promise.resolve([])),
      methodSubtypes: vi.fn(() => Promise.resolve(null)),
      dispose: vi.fn(() => Promise.resolve()),
    };
    const { ui, stop } = connect(undefined, undefined, servers as unknown as LanguageServers);
    // Files changed on disk, which the servers were told of: said, for the UI to ask again.
    const changed = new Promise((resolve) => {
      ui.onNotification('lsp.changed', resolve);
    });
    (servers as unknown as LanguageServers).told?.('/w');
    expect(await changed).toEqual({ worktree: '/w' });
    const file = { worktree: '/w', path: '/w/b.ts', text: 'x' };
    expect(await ui.request('lsp.open', file)).toBeNull();
    expect(servers.open).toHaveBeenCalledWith('/w', { path: '/w/b.ts', text: 'x' });
    expect(await ui.request('lsp.definitions', { ...file, line: 3, column: 4 })).toEqual([
      { path: '/w/a.ts', line: 1, column: 2 },
    ]);
    expect(servers.definitions).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 3, column: 4 },
    );
    expect(await ui.request('lsp.usages', { ...file, line: 0, column: 0 })).toBeNull();
    expect(await ui.request('lsp.implementations', { ...file, line: 1, column: 5 })).toEqual([]);
    expect(servers.implementations).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 1, column: 5 },
    );
    expect(await ui.request('lsp.definitionSpans', { ...file, line: 2, column: 1 })).toBeNull();
    expect(servers.definitionSpans).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 2, column: 1 },
    );
    expect(await ui.request('lsp.prepareCalls', { ...file, line: 2, column: 3 })).toBeNull();
    expect(servers.prepareCalls).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 2, column: 3 },
    );
    expect(
      await ui.request('lsp.incomingCalls', { worktree: '/w', path: '/w/a.ts', item: { n: 1 } }),
    ).toEqual([]);
    expect(servers.incomingCalls).toHaveBeenCalledWith('/w', '/w/a.ts', { n: 1 });
    expect(
      await ui.request('lsp.outgoingCalls', { worktree: '/w', path: '/w/a.ts', item: { n: 2 } }),
    ).toEqual([]);
    expect(servers.outgoingCalls).toHaveBeenCalledWith('/w', '/w/a.ts', { n: 2 });
    expect(await ui.request('lsp.typeDefinitions', { ...file, line: 1, column: 6 })).toBeNull();
    expect(servers.typeDefinitions).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 1, column: 6 },
    );
    expect(await ui.request('lsp.highlights', { ...file, line: 2, column: 1 })).toEqual([]);
    expect(servers.highlights).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 2, column: 1 },
    );
    expect(await ui.request('lsp.markers', file)).toEqual([]);
    expect(await ui.request('lsp.inherited', file)).toEqual([]);
    expect(servers.inherited).toHaveBeenCalledWith('/w', { path: '/w/b.ts', text: 'x' });
    for (const usages of [true, false]) {
      expect(await ui.request('lsp.codeVision', { ...file, usages })).toEqual([]);
      expect(servers.codeVision).toHaveBeenLastCalledWith(
        '/w',
        { path: '/w/b.ts', text: 'x' },
        usages,
      );
    }
    expect(await ui.request('lsp.prepareTypes', { ...file, line: 1, column: 7 })).toEqual([]);
    expect(servers.prepareTypes).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 1, column: 7 },
    );
    const type = { worktree: '/w', path: '/w/a.ts', line: 3, column: 6 };
    expect(await ui.request('lsp.supertypes', type)).toBeNull();
    expect(servers.supertypes).toHaveBeenCalledWith('/w', { path: '/w/a.ts', line: 3, column: 6 });
    expect(await ui.request('lsp.subtypes', type)).toEqual([]);
    expect(servers.subtypes).toHaveBeenCalledWith('/w', { path: '/w/a.ts', line: 3, column: 6 });
    expect(await ui.request('lsp.prepareMethod', { ...file, line: 1, column: 7 })).toEqual([]);
    expect(servers.prepareMethod).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 1, column: 7 },
    );
    expect(await ui.request('lsp.methodSubtypes', { ...type, method: 'area' })).toBeNull();
    expect(servers.methodSubtypes).toHaveBeenCalledWith(
      '/w',
      { path: '/w/a.ts', line: 3, column: 6 },
      'area',
    );
    await expect(ui.request('lsp.subtypes', { ...type, line: 'x' })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
    await expect(ui.request('lsp.supertypes', { ...type, path: 1 })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
    expect(await ui.request('lsp.structure', file)).toBeNull();
    expect(await ui.request('lsp.organizeImports', file)).toEqual([]);
    expect(servers.organizeImports).toHaveBeenCalledWith('/w', { path: '/w/b.ts', text: 'x' });
    expect(servers.structure).toHaveBeenCalledWith('/w', { path: '/w/b.ts', text: 'x' });
    expect(await ui.request('lsp.folds', file)).toBeNull();
    expect(servers.folds).toHaveBeenCalledWith('/w', { path: '/w/b.ts', text: 'x' });
    expect(await ui.request('lsp.inlays', file)).toBeNull();
    expect(servers.inlays).toHaveBeenCalledWith('/w', { path: '/w/b.ts', text: 'x' });
    const options = { tabSize: 2, insertSpaces: true };
    expect(await ui.request('lsp.format', { ...file, ...options })).toEqual([]);
    expect(servers.format).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      options,
      undefined,
    );
    const range = { from: { line: 0, column: 1 }, to: { line: 2, column: 0 } };
    await ui.request('lsp.format', { ...file, ...options, ...range });
    expect(servers.format).toHaveBeenLastCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      options,
      range,
    );
    for (const bad of [
      { tabSize: 'two', insertSpaces: true },
      { tabSize: 2, insertSpaces: 'yes' },
      { ...options, from: range.from },
      { ...options, to: range.to },
    ]) {
      await expect(ui.request('lsp.format', { ...file, ...bad })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    expect(servers.markers).toHaveBeenCalledWith('/w', { path: '/w/b.ts', text: 'x' });
    expect(await ui.request('lsp.problems', file)).toBeNull();
    expect(servers.problems).toHaveBeenCalledWith('/w', { path: '/w/b.ts', text: 'x' }, false);
    await ui.request('lsp.problems', { ...file, once: true });
    expect(servers.problems).toHaveBeenLastCalledWith('/w', { path: '/w/b.ts', text: 'x' }, true);
    expect(await ui.request('lsp.contextActions', { ...file, line: 1, column: 0 })).toEqual([]);
    for (const method of ['lsp.class', 'lsp.inheritedMembers', 'lsp.generate']) {
      const what = { what: 'getters', names: ['a'], indent: '  ' };
      expect(await ui.request(method, { ...file, ...what, line: 0, column: 0 })).toBeNull();
    }
    expect(await ui.request('lsp.smartCompletions', { ...file, line: 0, column: 0 })).toBeNull();
    expect(servers.trying).toHaveBeenCalledTimes(4);
    for (const bad of [{ what: 'other' }, { names: 'a' }, { names: [1] }]) {
      const params = { ...file, what: 'getters', names: [], indent: '  ', line: 0, column: 0 };
      await expect(ui.request('lsp.generate', { ...params, ...bad })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    expect(await ui.request('lsp.hover', { ...file, line: 0, column: 2 })).toBeNull();
    expect(servers.hover).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 0, column: 2 },
    );
    expect(await ui.request('lsp.signatures', { ...file, line: 0, column: 3 })).toBeNull();
    expect(await ui.request('lsp.renaming', { ...file, line: 0, column: 3 })).toBeNull();
    expect(await ui.request('lsp.rename', { ...file, line: 0, column: 3, name: 'y' })).toBeNull();
    expect(servers.rename).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 0, column: 3 },
      'y',
    );
    expect(
      await ui.request('lsp.willRename', { worktree: '/w', path: '/w/a.ts', to: '/w/b.ts' }),
    ).toBeNull();
    expect(servers.willRename).toHaveBeenCalledWith('/w', '/w/a.ts', '/w/b.ts');
    expect(await ui.request('lsp.fileUsages', { worktree: '/w', path: '/w/a.ts' })).toBeNull();
    expect(servers.fileUsages).toHaveBeenCalledWith('/w', '/w/a.ts');
    expect(servers.signatures).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 0, column: 3 },
    );
    expect(await ui.request('lsp.completions', { ...file, line: 0, column: 1 })).toBeNull();
    expect(servers.completions).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 0, column: 1 },
    );
    const item = { label: 'a', data: 1 };
    expect(
      await ui.request('lsp.completionDetails', { worktree: '/w', path: '/w/b.ts', item }),
    ).toEqual({ edits: [] });
    expect(servers.completionDetails).toHaveBeenCalledWith('/w', '/w/b.ts', item);
    expect(servers.contextActions).toHaveBeenCalledWith(
      '/w',
      { path: '/w/b.ts', text: 'x' },
      { path: '', line: 1, column: 0 },
    );
    await expect(ui.request('lsp.usages', { ...file, line: 'a', column: 0 })).rejects.toMatchObject(
      { code: ErrorCodes.InvalidParams },
    );
    await expect(ui.request('lsp.open', { ...file, text: 3 })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
    await stop();
    expect(servers.dispose).toHaveBeenCalled();
  });
});

describe('Prettier', () => {
  it('formats a file as the UI has it, or a part, and checks what it’s given', async () => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-host-prettier-')));
    // A package that says what it was asked.
    writeFileSync(join(folder, 'package.json'), '{ "main": "index.mjs" }');
    writeFileSync(
      join(folder, 'index.mjs'),
      [
        'export const format = (text, o) => JSON.stringify([text, o.rangeStart, o.rangeEnd]);',
        'export const resolveConfig = () => Promise.resolve(null);',
        "export const getFileInfo = () => Promise.resolve({ ignored: false, inferredParser: 'x' });",
      ].join('\n'),
    );
    const { ui, stop } = connect();
    const file = { path: join(folder, 'a.ts'), text: 'x', package: folder };
    expect(await ui.request('prettier.format', file)).toEqual({ text: '["x",null,null]' });
    expect(await ui.request('prettier.format', { ...file, from: 0, to: 1 })).toEqual({
      text: '["x",0,1]',
    });
    // Without a package, the closest above the file: none here.
    expect(await ui.request('prettier.format', { ...file, package: undefined })).toEqual({
      refused: 'Prettier: package is not installed',
      missing: true,
    });
    for (const bad of [{ from: 0 }, { to: 'end' }, { package: 3 }, { text: 3 }]) {
      await expect(ui.request('prettier.format', { ...file, ...bad })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    await stop();
    rmSync(folder, { recursive: true, force: true });
  });
});

describe('ESLint and Stylelint', () => {
  it('is asked whether a file’s project has it, and of a text', async () => {
    const linters = {
      has: vi.fn<Linters['has']>(() => Promise.resolve(true)),
      lint: vi.fn<Linters['lint']>(() => Promise.resolve({ problems: [] })),
      close: vi.fn(),
    };
    const { ui, stop } = connect(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      linters as unknown as Linters,
    );
    const file = { path: '/r/a.js', text: 'x' };
    expect(await ui.request('eslint.has', file)).toBe(true);
    expect(await ui.request('eslint.lint', file)).toEqual({ problems: [] });
    await ui.request('eslint.lint', { ...file, fix: true });
    const sheet = { path: '/r/a.css', text: 'y' };
    expect(await ui.request('stylelint.has', sheet)).toBe(true);
    await ui.request('stylelint.lint', sheet);
    expect(linters.has.mock.calls).toEqual([
      ['eslint', '/r/a.js'],
      ['stylelint', '/r/a.css'],
    ]);
    expect(linters.lint.mock.calls).toEqual([
      ['eslint', '/r/a.js', 'x', false],
      ['eslint', '/r/a.js', 'x', true],
      ['stylelint', '/r/a.css', 'y', false],
    ]);
    await stop();
    expect(linters.close).toHaveBeenCalled();
  });
});

describe('adding and removing worktrees', () => {
  it('runs git with what the request says, answering with the worktrees after', async () => {
    const { ui, git } = connect();
    expect(
      await ui.request('git.addWorktree', {
        path: '/w',
        branch: 'feat/x',
        create: true,
        from: 'main',
      }),
    ).toHaveLength(1);
    expect(git).toHaveBeenCalledWith('/default', ['worktree', 'add', '-b', 'feat/x', '/w', 'main']);
    await ui.request('git.addWorktree', { path: '/w2', branch: 'old', repo: '/r' });
    expect(git).toHaveBeenCalledWith('/r', ['worktree', 'add', '/w2', 'old']);
    await ui.request('git.removeWorktree', { path: '/w', force: true });
    expect(git).toHaveBeenCalledWith('/default', ['worktree', 'remove', '--force', '/w']);
    await ui.request('git.removeWorktree', { path: '/w2' });
    expect(git).toHaveBeenCalledWith('/default', ['worktree', 'remove', '/w2']);
  });

  it('refuses requests without a path or branch', async () => {
    const { ui } = connect();
    for (const [method, params] of [
      ['git.addWorktree', { branch: 'b' }],
      ['git.addWorktree', { path: '/w', branch: '' }],
      ['git.addWorktree', null],
      ['git.removeWorktree', { path: 3 }],
    ] as const) {
      await expect(ui.request(method, params)).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });
});

describe('source maps', () => {
  it('are found, and say where places come from', async () => {
    const { ui } = connect();
    const folder = mkdtempSync(join(tmpdir(), 'cerebro-maps-'));
    const path = join(folder, 'a.js.map');
    writeFileSync(path, JSON.stringify({ version: 3, sources: ['x:a.ts'], mappings: 'AAAA' }));
    expect(await ui.request('sourceMaps.files', { path: folder })).toEqual(['a.js.map']);
    const places = [{ line: 0, column: 3 }];
    expect(await ui.request('sourceMaps.places', { path, places })).toHaveLength(1);
    for (const wrong of [undefined, [null], [{ line: 1 }], [{ line: 'a', column: 1 }]])
      await expect(ui.request('sourceMaps.places', { path, places: wrong })).rejects.toThrow(
        'Not places',
      );
    rmSync(folder, { recursive: true });
  });
});

describe('git files', () => {
  it('lists a worktree’s files', async () => {
    const { ui, git } = connect(vi.fn(() => Promise.resolve('b.ts\0a.ts\0a.ts\0')));
    expect(await ui.request('git.files', { path: '/w' })).toEqual(['a.ts', 'b.ts']);
    const others = (await ui.request('files.others', { path: import.meta.dirname })) as string[];
    expect(others).toContain('host.test.ts');
    expect(git).toHaveBeenCalledWith('/w', [
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '-z',
    ]);
  });
});

describe('changes', () => {
  it('lists a worktree’s changes', async () => {
    const { ui, git } = connect(vi.fn(() => Promise.resolve(' M b.ts\0?? a.ts\0')));
    expect(await ui.request('git.changes', { path: '/w' })).toEqual([
      { path: 'a.ts', status: 'untracked' },
      { path: 'b.ts', status: 'modified' },
    ]);
    expect(git).toHaveBeenCalledWith('/w', [
      'status',
      '--porcelain=v1',
      '-z',
      '--untracked-files=all',
    ]);
  });

  it('lists a merge’s changes against all its parents, and checks them', async () => {
    const { ui, git } = connect(vi.fn(() => Promise.resolve('M\0a.ts\0')));
    expect(
      await ui.request('git.changes', { path: '/w', from: 'aaaa', to: 'cccc', merged: ['bbbb'] }),
    ).toEqual([{ path: 'a.ts', status: 'modified' }]);
    expect(git).toHaveBeenCalledWith('/w', ['diff', '--name-status', '-z', '-M', 'bbbb', 'cccc']);
    for (const params of [
      { from: 'aaaa', merged: ['bbbb'] },
      { from: 'aaaa', to: 'cccc', merged: 'bbbb' },
      { from: 'aaaa', to: 'cccc', merged: ['--x'] },
    ]) {
      await expect(ui.request('git.changes', { path: '/w', ...params })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('says which files git tracks, and checks the list it’s given', async () => {
    const { ui, git } = connect(vi.fn(() => Promise.resolve('a.ts\0')));
    expect(await ui.request('git.tracked', { path: '/w', files: ['a.ts', 'b.ts'] })).toEqual([
      'a.ts',
    ]);
    expect(git).toHaveBeenCalledWith('/w', ['ls-files', '-z', '--', 'a.ts', 'b.ts']);
    for (const files of [undefined, 'a.ts', [1]]) {
      await expect(ui.request('git.tracked', { path: '/w', files })).rejects.toThrow(
        'files must be a list of paths',
      );
    }
  });

  it('lists a page of the log, and checks what it’s given', async () => {
    const { ui, git } = connect(
      vi.fn(() => Promise.resolve('a\x1f\x1fAnn\x1fa@x\x1fAnn\x1fa@x\x1f1\x1f2\x1f\x1fone\0')),
    );
    expect(await ui.request('git.log', { worktree: '/w', skip: 0, max: 5 })).toEqual([
      {
        hash: 'a',
        parents: [],
        author: 'Ann',
        email: 'a@x',
        time: 1000,
        committed: 2000,
        subject: 'one',
        body: '',
        refs: [],
      },
    ]);
    expect(git).toHaveBeenCalledWith(
      '/w',
      expect.arrayContaining(['--skip=0', '--max-count=5']),
      undefined,
      undefined,
    );
    await ui.request('git.log', { worktree: '/w', skip: 0, max: 5, branches: ['HEAD'] });
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      expect.arrayContaining(['--end-of-options', 'HEAD']),
      undefined,
      undefined,
    );
    // In the graph's order, as given.
    await ui.request('git.log', { worktree: '/w', skip: 0, max: 5, graph: 'topological' });
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      expect.arrayContaining(['--topo-order']),
      undefined,
      undefined,
    );
    // Filtered: by the text, as given.
    const filter = {
      text: { text: 'fix', regex: true, matchCase: true },
      after: 0,
      paths: ['src'],
      noMerges: true,
    };
    await ui.request('git.log', { worktree: '/w', skip: 0, max: 5, filter });
    expect(git).toHaveBeenCalledWith(
      '/w',
      expect.arrayContaining([
        '--grep=fix',
        '--extended-regexp',
        '--after=@0',
        '--no-merges',
        ':(literal)src',
      ]),
      undefined,
      undefined,
    );
    for (const bad of [
      { skip: 0 },
      { skip: 'a', max: 1 },
      { skip: 0, max: 1, branches: 'main' },
      { skip: 0, max: 1, branches: [''] },
      { skip: 0, max: 1, filter: { text: { text: ' ', regex: false, matchCase: false } } },
      { skip: 0, max: 1, filter: { text: { text: 'a', regex: 'no', matchCase: false } } },
      { skip: 0, max: 1, filter: { text: { text: 'a', regex: false } } },
      { skip: 0, max: 1, filter: { text: { regex: false, matchCase: false } } },
      { skip: 0, max: 1, filter: { authors: 'Ann' } },
      { skip: 0, max: 1, filter: { authors: [''] } },
      { skip: 0, max: 1, filter: { paths: 'src' } },
      { skip: 0, max: 1, filter: { paths: [''] } },
      { skip: 0, max: 1, filter: { after: 1.5 } },
      { skip: 0, max: 1, filter: { before: '1' } },
      { skip: 0, max: 1, filter: { noMerges: 'yes' } },
      { skip: 0, max: 1, filter: { paths: ['a'], follow: 'yes' } },
      { skip: 0, max: 1, graph: 'bek' },
    ]) {
      await expect(ui.request('git.log', { worktree: '/w', ...bad })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('gives the Log’s whole graph, and checks what it’s given', async () => {
    const { ui, git } = connect(
      vi.fn(() => Promise.resolve('b\x1fa\x1fHEAD -> refs/heads/main\0')),
    );
    expect(await ui.request('git.graph', { worktree: '/w', graph: 'topological' })).toEqual({
      commits: ['b a'],
      refs: { b: ['HEAD -> refs/heads/main'] },
    });
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      expect.arrayContaining(['--topo-order', '--format=%H%x1f%P%x1f%D']),
      undefined,
      undefined,
    );
    for (const bad of [{ branches: 'main' }, { filter: { authors: 'Ann' } }, { graph: 'bek' }]) {
      await expect(ui.request('git.graph', { worktree: '/w', ...bad })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('gives commits by their hashes, and checks what it’s given', async () => {
    const { ui, git } = connect(
      vi.fn(() => Promise.resolve('a\x1f\x1fAnn\x1fa@x\x1fAnn\x1fa@x\x1f1\x1f2\x1f\x1fone\0')),
    );
    expect(await ui.request('git.commits', { worktree: '/w', hashes: ['a'] })).toMatchObject([
      { hash: 'a', subject: 'one' },
    ]);
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      expect.arrayContaining(['--no-walk', '--stdin']),
      undefined,
      'a',
    );
    for (const hashes of [undefined, 'a', ['main'], [1]]) {
      await expect(ui.request('git.commits', { worktree: '/w', hashes })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('gives a file’s names through its renames, from a revision', async () => {
    // b.txt's one commit renamed it from a.txt, which has none before it.
    const { ui, git } = connect(
      vi.fn((_cwd: string, args: readonly string[]) =>
        Promise.resolve(
          args[0] !== 'log'
            ? 'R100\ta.txt\tb.txt\n'
            : args.includes(':(literal)b.txt')
              ? 'c1\n'
              : '',
        ),
      ),
    );
    expect(
      await ui.request('git.fileNames', { worktree: '/w', revision: 'main', path: 'b.txt' }),
    ).toEqual(['b.txt', 'a.txt']);
    expect(git).toHaveBeenCalledWith(
      '/w',
      ['log', '--format=%H', '--end-of-options', 'main', '--', ':(literal)b.txt'],
      undefined,
      undefined,
    );
  });

  it('lists the authors, and who commits', async () => {
    const { ui } = connect(
      vi.fn((_cwd: string, args: readonly string[]) =>
        Promise.resolve(args[0] === 'config' ? 'x\n' : 'Ann\x1fa@x\nAnn\x1fa@x\n'),
      ),
    );
    expect(await ui.request('git.authors', { worktree: '/w' })).toEqual({
      authors: [{ name: 'Ann', email: 'a@x' }],
      me: { name: 'x', email: 'x' },
    });
  });

  it('finds the commits not cherry-picked, of branches', async () => {
    const { ui } = connect(
      vi.fn<Git>((_cwd, args) =>
        Promise.resolve(bare(args)[0] === 'rev-parse' ? 'refs/heads/main\n' : 'abc\n'),
      ),
    );
    const asked = (branches: unknown) => ui.request('git.notPicked', { path: '/w', branches });
    expect(await asked(['refs/heads/one'])).toEqual(['abc']);
    for (const wrong of ['refs/heads/one', [''], [1]]) {
      await expect(asked(wrong)).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    }
  });

  it('finds the branches’ exclusive authors, for Show My Branches', async () => {
    const { ui } = connect(
      vi.fn<Git>((_cwd, args) => {
        const [command] = bare(args);
        if (command === 'config') return Promise.reject(new Error('unset'));
        if (command === 'for-each-ref') return Promise.resolve('refs/heads/main\tabc\t*\t\t\n');
        return Promise.resolve('abc\x1f\x1fAnn\x1fa@x\0');
      }),
    );
    expect(await ui.request('git.exclusiveAuthors', { path: '/w' })).toEqual({
      branches: { 'refs/heads/main': [{ name: 'Ann', email: 'a@x' }] },
      me: undefined,
    });
  });

  it('lists the branches', async () => {
    const { ui, git } = connect(
      vi.fn(() => Promise.resolve('refs/heads/main\tabc\t*\t\nrefs/heads/b\tdef\t \t\n')),
    );
    expect(await ui.request('git.branches', { worktree: '/w' })).toEqual([
      { ref: 'refs/heads/main', hash: 'abc', current: true },
      { ref: 'refs/heads/b', hash: 'def', current: false },
    ]);
    expect(git).toHaveBeenCalledWith('/w', expect.arrayContaining(['for-each-ref']));
  });

  it('gives a file’s two sides: as committed, where it was, and as it is', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cerebro-diff-'));
    writeFileSync(join(dir, 'new.ts'), 'now');
    writeFileSync(join(dir, 'same.ts'), 'same');
    writeFileSync(join(dir, 'b.bin'), new Uint8Array([0, 1]));
    const git = vi.fn((_cwd: string, args: readonly string[]) => {
      if (args[0] === 'status') return Promise.resolve('R  new.ts\0old.ts\0 D gone.ts\0');
      return Promise.resolve(`committed ${String(args[1])}`);
    });
    const { ui } = connect(git);
    expect(await ui.request('git.diff', { path: dir, file: 'new.ts' })).toEqual({
      original: 'committed HEAD:old.ts',
      text: 'now',
      from: 'old.ts',
    });
    expect(await ui.request('git.diff', { path: dir, file: 'gone.ts' })).toEqual({
      original: 'committed HEAD:gone.ts',
      text: '',
    });
    expect(await ui.request('git.diff', { path: dir, file: 'same.ts' })).toEqual({
      original: 'committed HEAD:same.ts',
      text: 'same',
    });
    // Binary on either side: both, in base64, not compared as text (which took tens of seconds).
    expect(await ui.request('git.diff', { path: dir, file: 'b.bin' })).toEqual({
      binary: true,
      original: Buffer.from('committed HEAD:b.bin').toString('base64'),
      text: 'AAE=',
    });
    // Too large to read, it says so.
    writeFileSync(join(dir, 'huge.bin'), '');
    truncateSync(join(dir, 'huge.bin'), MAX_FILE_SIZE + 1);
    await expect(ui.request('git.diff', { path: dir, file: 'huge.bin' })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
      data: { reason: 'too large' },
    });
    rmSync(dir, { recursive: true });
  });

  it('gives a file as it was at a commit: its text, that it’s binary, or null', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) => {
      if (args[1] === 'c0ffee:a.ts') return Promise.resolve('then');
      if (args[1] === 'c0ffee:b.bin') return Promise.resolve('\0\x01');
      return Promise.reject(new Error(`fatal: path '${String(args[1])}' does not exist`));
    });
    const { ui } = connect(git);
    const at = (file: string) => ui.request('git.fileAt', { path: '/w', hash: 'c0ffee', file });
    expect(await at('a.ts')).toEqual({ text: 'then' });
    expect(await at('b.bin')).toEqual({ binary: true });
    expect(
      await ui.request('git.fileAt', { path: '/w', hash: 'c0ffee', file: 'b.bin', bytes: true }),
    ).toEqual({ data: 'AAE=' });
    expect(await at('gone.ts')).toBeNull();
    expect(git).toHaveBeenCalledWith('/w', ['show', 'c0ffee:a.ts']);
    await expect(
      ui.request('git.fileAt', { path: '/w', hash: '-x', file: 'a.ts' }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
  });

  it('lists the changes between two commits, and gives a file’s sides at each', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) => {
      if (args[0] === 'diff') return Promise.resolve('R100\0old.ts\0new.ts\0M\0b.ts\0');
      return Promise.resolve(`at ${String(args[1])}`);
    });
    const { ui } = connect(git);
    const range = { path: '/w', from: 'c1', to: 'c2' };
    expect(await ui.request('git.changes', range)).toEqual([
      { path: 'b.ts', status: 'modified' },
      { path: 'new.ts', status: 'renamed', from: 'old.ts' },
    ]);
    expect(git).toHaveBeenCalledWith('/w', ['diff', '--name-status', '-z', '-M', 'c1', 'c2']);
    expect(await ui.request('git.diff', { ...range, file: 'new.ts' })).toEqual({
      original: 'at c1:old.ts',
      text: 'at c2:new.ts',
      from: 'old.ts',
    });
    expect(await ui.request('git.diff', { ...range, file: 'b.ts' })).toEqual({
      original: 'at c1:b.ts',
      text: 'at c2:b.ts',
    });
  });

  it('swaps the sides when asked: what was added is deleted, a renamed file found by the same path', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(
        args[0] === 'diff'
          ? 'A\0a.ts\0D\0b.ts\0M\0c.ts\0R100\0old.ts\0new.ts\0'
          : `at ${String(args[1])}`,
      ),
    );
    const { ui } = connect(git);
    const range = { path: '/w', from: 'c1', to: 'c2', swapped: true };
    expect(await ui.request('git.changes', range)).toEqual([
      { path: 'a.ts', status: 'deleted' },
      { path: 'b.ts', status: 'added' },
      { path: 'c.ts', status: 'modified' },
      { path: 'new.ts', status: 'renamed', from: 'old.ts' },
    ]);
    expect(await ui.request('git.diff', { ...range, file: 'new.ts' })).toEqual({
      original: 'at c2:new.ts',
      text: 'at c1:old.ts',
      from: 'old.ts',
    });
  });

  it('gives another file and it as they are, without git; binary in base64, either way round', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-host-two-')));
    writeFileSync(join(dir, 'a.ts'), 'a\n');
    writeFileSync(join(dir, 'b.ts'), 'b\n');
    writeFileSync(join(dir, 'c.bin'), Buffer.from([0, 1]));
    const git = vi.fn<Git>();
    const { ui } = connect(git);
    const sides = (other: string, more = {}) =>
      ui.request('git.diff', {
        path: dir,
        file: 'b.ts',
        from: `file:${join(dir, other)}`,
        ...more,
      });
    expect(await sides('a.ts')).toEqual({ original: 'a\n', text: 'b\n' });
    expect(await sides('a.ts', { swapped: true })).toEqual({ original: 'b\n', text: 'a\n' });
    expect(await sides('c.bin')).toEqual({ binary: true, original: 'AAE=', text: 'Ygo=' });
    await expect(sides('gone.ts')).rejects.toThrow();
    expect(git).not.toHaveBeenCalled();
    // Two folders: what differs, then each file by its name in the right one.
    mkdirSync(join(dir, 'x'));
    mkdirSync(join(dir, 'y'));
    writeFileSync(join(dir, 'x', 'a.ts'), 'left\n');
    writeFileSync(join(dir, 'y', 'a.ts'), 'right\n');
    writeFileSync(join(dir, 'x', 'gone.ts'), 'gone\n');
    git.mockImplementation((cwd) =>
      Promise.resolve(cwd.endsWith('x') ? 'a.ts\0gone.ts\0' : 'a.ts\0'),
    );
    const from = `folders:y:${join(dir, 'x')}`;
    expect(await ui.request('git.changes', { path: dir, from })).toEqual([
      { path: 'y/a.ts', status: 'modified' },
      { path: 'y/gone.ts', status: 'deleted' },
    ]);
    const inFolders = (file: string) => ui.request('git.diff', { path: dir, file, from });
    expect(await inFolders('y/a.ts')).toEqual({ original: 'left\n', text: 'right\n' });
    expect(await inFolders('y/gone.ts')).toEqual({ original: 'gone\n', text: '' });
    rmSync(dir, { recursive: true });
  });

  it('gives a file’s sides in a branch or tag and as it is, saying when it isn’t in it', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-host-ref-')));
    const run = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir });
    run('init', '-q', '-b', 'main');
    writeFileSync(join(dir, 'old.ts'), 'old\n');
    writeFileSync(join(dir, 'b.ts'), 'b\n');
    writeFileSync(join(dir, 'gone.ts'), 'gone\n');
    run('add', '.');
    run('commit', '-qm', 'first');
    run('branch', 'other');
    run('tag', 'v1.0');
    run('mv', 'old.ts', 'new.ts');
    writeFileSync(join(dir, 'added.ts'), 'added\n');
    run('add', '.');
    run('commit', '-qm', 'second');
    writeFileSync(join(dir, 'b.ts'), 'b changed\n');
    writeFileSync(join(dir, 'untracked.ts'), 'u\n');
    rmSync(join(dir, 'gone.ts'));
    const { ui, stop } = connect(vi.fn<Git>(runGit), undefined, undefined, undefined, realBytes);
    const sides = (from: string, file: string) => ui.request('git.diff', { path: dir, from, file });
    // Where it was, if renamed since; as it is now, unsaved edits aside.
    expect(await sides('refs/heads/other', 'new.ts')).toEqual({
      from: 'old.ts',
      original: 'old\n',
      text: 'old\n',
    });
    expect(await sides('refs/heads/other', 'b.ts')).toEqual({
      original: 'b\n',
      text: 'b changed\n',
    });
    expect(await sides('refs/tags/v1.0', 'added.ts')).toEqual({ original: '', text: 'added\n' });
    expect(await sides('refs/heads/other', 'gone.ts')).toEqual({ original: 'gone\n', text: '' });
    await expect(sides('refs/heads/other', 'untracked.ts')).rejects.toMatchObject({
      message: "File untracked.ts doesn't exist in branch 'other'",
    });
    await expect(sides('refs/tags/v1.0', 'untracked.ts')).rejects.toMatchObject({
      message: "File untracked.ts doesn't exist in tag 'v1.0'",
    });
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads a file that isn’t Unicode in the encoding chosen for it, in every version', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-chosen-')));
    const run = (...args: string[]) =>
      execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
    run('init', '-q', '-b', 'main');
    run('config', 'user.name', 'Test');
    run('config', 'user.email', 'test@example.com');
    const put = (text: string) => {
      writeFileSync(join(dir, 'a.txt'), encodeFile(text, 'windows-1255'));
    };
    put('שלום\nאחד\n');
    run('add', '.');
    run('commit', '-qm', 'first');
    const hash = run('rev-parse', 'HEAD');
    put('שלום\nשתיים\n');
    const { ui, stop } = connect(vi.fn<Git>(runGit), undefined, undefined, undefined, realBytes);
    const file = { path: dir, file: 'a.txt', chosen: 'windows-1255' };
    expect(await ui.request('git.diff', file)).toEqual({
      original: 'שלום\nאחד\n',
      text: 'שלום\nשתיים\n',
    });
    expect(await ui.request('git.committed', file)).toBe('שלום\nאחד\n');
    expect(await ui.request('git.fileAt', { ...file, hash })).toEqual({ text: 'שלום\nאחד\n' });
    expect(await ui.request('history.text', { ...file, commit: hash })).toEqual({
      text: 'שלום\nאחד\n',
    });
    // The first line as it's committed, so the commit's.
    const blamed = (await ui.request('git.blame', { ...file, contents: 'שלום\nשתיים\n' })) as {
      lines: string[];
    };
    expect(blamed.lines.map((line) => line === hash)).toEqual([true, false]);
    await expect(ui.request('git.diff', { ...file, chosen: 'x' })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
    // In conflict: its versions, and what they're resolved with.
    run('commit', '-qam', 'second');
    run('checkout', '-q', '-b', 'side', hash);
    put('שלום\nשלוש\n');
    run('commit', '-qam', 'third');
    expect(() => run('merge', 'main')).toThrow();
    expect(await ui.request('git.mergeRevisions', file)).toMatchObject({
      yours: 'שלום\nשלוש\n',
      theirs: 'שלום\nשתיים\n',
    });
    await ui.request('git.resolve', { ...file, text: 'שלום\nארבע\n' });
    expect(readFileSync(join(dir, 'a.txt'))).toEqual(
      Buffer.from(encodeFile('שלום\nארבע\n', 'windows-1255')),
    );
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('gives a binary file’s sides at two commits, one missing as null', async () => {
    const png = new Uint8Array([0x89, 0x50, 0, 1]);
    // Added: nothing before.
    const bytes = vi.fn((_cwd: string, args: readonly string[]) =>
      args[1] === 'c1:p.png' ? Promise.reject(new Error('not there')) : Promise.resolve(png),
    );
    const { ui: binary } = connect(
      vi.fn((_cwd: string, args: readonly string[]) =>
        Promise.resolve(args[0] === 'diff' ? 'A\0p.png\0' : ''),
      ),
      undefined,
      undefined,
      undefined,
      bytes,
    );
    expect(
      await binary.request('git.diff', { path: '/w', from: 'c1', to: 'c2', file: 'p.png' }),
    ).toEqual({ binary: true, original: null, text: Buffer.from(png).toString('base64') });
  });
});

describe('ignored files and rolling back', () => {
  it('lists ignored files', async () => {
    const { ui, git } = connect(vi.fn(() => Promise.resolve('out/\0a.log\0')));
    expect(await ui.request('git.ignored', { path: '/w' })).toEqual(['a.log', 'out/']);
    expect(git).toHaveBeenCalledWith('/w', [
      'ls-files',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--directory',
      '-z',
    ]);
  });

  it('rolls back the files named, as changed now, and gives the changes left', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(args[0] === 'status' ? ' M a.ts\0A  n.ts\0?? u.ts\0' : ''),
    );
    const { ui } = connect(git);
    await ui.request('git.rollback', { path: '/w', files: ['a.ts', 'n.ts', 'gone.ts'] });
    expect(git).toHaveBeenCalledWith('/w', ['restore', '--staged', '--', 'n.ts']);
    expect(git).toHaveBeenCalledWith('/w', [
      'restore',
      '--source=HEAD',
      '--staged',
      '--worktree',
      '--',
      'a.ts',
    ]);
    git.mockClear();
    expect(
      await ui.request('git.rollback', { path: '/w', files: ['n.ts'], deleteAdded: true }),
    ).toHaveLength(3);
    expect(git).toHaveBeenCalledWith('/w', [
      'restore',
      '--source=HEAD',
      '--staged',
      '--worktree',
      '--',
      'n.ts',
    ]);
    for (const files of [undefined, 'a.ts', [3]]) {
      await expect(ui.request('git.rollback', { path: '/w', files })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('gives the repository’s exclude file, from git', async () => {
    const git = vi.fn(() => Promise.resolve('.git/info/exclude\n'));
    const { ui } = connect(git);
    expect(await ui.request('git.excludeFile', { path: '/w' })).toBe('/w/.git/info/exclude');
    expect(git).toHaveBeenCalledWith('/w', ['rev-parse', '--git-path', 'info/exclude']);
  });

  it('adds the untracked files of those named, and nothing tracked', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(args[0] === 'status' ? ' M a.ts\0?? u.ts\0?? v.ts\0' : ''),
    );
    const { ui } = connect(git);
    expect(await ui.request('git.add', { path: '/w', files: ['a.ts', 'u.ts', 'gone.ts'] })).toBe(
      null,
    );
    expect(git).toHaveBeenCalledWith('/w', ['add', '--', ':(literal)u.ts']);
    // None untracked: git add isn't run.
    git.mockClear();
    await ui.request('git.add', { path: '/w', files: ['a.ts'] });
    expect(git.mock.calls.map(([, args]) => args[0])).not.toContain('add');
    for (const files of [undefined, 'u.ts', [3]]) {
      await expect(ui.request('git.add', { path: '/w', files })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('writes a file only over what the writer expects there, else says what’s there', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-host-expected-')));
    const { ui } = connect();
    const file = join(dir, 'a.txt');
    writeFileSync(file, 'read');
    const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
    // An agent wrote it since it was read.
    writeFileSync(file, 'the agent’s');
    expect(
      await ui.request('fs.write', { path: file, text: 'saved', expected: hash('read') }),
    ).toEqual({ changed: 'the agent’s' });
    expect(readFileSync(file, 'utf8')).toBe('the agent’s');
    expect(
      await ui.request('fs.write', { path: file, text: 'saved', expected: hash('the agent’s') }),
    ).toBeNull();
    expect(readFileSync(file, 'utf8')).toBe('saved');
    await expect(
      ui.request('fs.write', { path: file, text: 'saved', expected: 1 }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads and writes a file in its encoding, or the one chosen, and records its bytes', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-host-encoding-')));
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    const git = vi.fn<Git>(runGit);
    const { ui, stop } = connect(git, undefined, undefined, undefined, realBytes);
    const file = join(dir, 'a.txt');
    const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
    writeFileSync(file, Buffer.from('caf\xe9', 'latin1'));
    await ui.request('history.record', { path: dir });
    const encoding = 'windows-1252';
    expect(await ui.request('fs.read', { path: file })).toEqual({ text: 'café', encoding });
    const write = { path: file, text: 'cafés', encoding, expected: hash('café') };
    expect(await ui.request('fs.write', write)).toBeNull();
    expect(readFileSync(file).toString('latin1')).toBe('cafés');
    // Its record has its bytes: reverted to, they're as they were.
    const versions = (await ui.request('history.file', { path: dir, file: 'a.txt' })) as {
      commit: string;
    }[];
    expect(versions).toHaveLength(2);
    const commit = versions[1]?.commit;
    expect(await ui.request('history.text', { path: dir, file: 'a.txt', commit })).toEqual({
      text: 'café',
    });
    // One chosen: what's there is read in it, before it's written over.
    const chosen = 'windows-1251';
    expect(await ui.request('fs.read', { path: file, chosen })).toEqual({
      text: 'cafйs',
      encoding: chosen,
    });
    expect(
      await ui.request('fs.write', { ...write, text: 'я', encoding: 'utf-8', chosen }),
    ).toEqual({ changed: 'cafйs' });
    // A character its encoding hasn't: nothing's written.
    await expect(ui.request('fs.write', { path: file, text: '→', encoding })).rejects.toThrow(
      /isn't in windows-1252/,
    );
    expect(readFileSync(file).toString('latin1')).toBe('cafés');
    for (const bad of [{ chosen: 'nonsense' }, { chosen: 1 }]) {
      await expect(ui.request('fs.read', { path: file, ...bad })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('records saves and replacing in the Local History, and lists, shows and reverts a file’s versions', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-host-history-')));
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    const { ui, stop } = connect(vi.fn<Git>(runGit));
    const file = join(dir, 'a.txt');
    writeFileSync(file, 'first');
    await ui.request('history.record', { path: dir });
    await ui.request('fs.write', { path: file, text: 'saved' });
    await ui.request('fs.write', { path: file, text: 'replaced', label: 'Replace in Files' });
    await ui.request('history.label', { path: dir, label: 'Mine' });
    // Outside a repository: written, with nothing recorded.
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-host-plain-')));
    writeFileSync(join(outside, 'x.txt'), '');
    await ui.request('fs.write', { path: join(outside, 'x.txt'), text: 'x' });
    expect(readFileSync(join(outside, 'x.txt'), 'utf8')).toBe('x');
    rmSync(outside, { recursive: true, force: true });
    type Version = { commit: string; label: string };
    const versions = (await ui.request('history.file', { path: dir, file: 'a.txt' })) as Version[];
    expect(versions.map((v) => v.label)).toEqual(['Mine', 'Replace in Files', '', '']);
    const first = versions.at(-1) as Version;
    expect(
      await ui.request('history.text', { path: dir, file: 'a.txt', commit: first.commit }),
    ).toEqual({
      text: 'first',
    });
    expect(
      await ui.request('history.text', { path: dir, file: 'b.txt', commit: first.commit }),
    ).toEqual({
      text: null,
    });
    expect(
      await ui.request('history.search', { path: dir, file: 'a.txt', query: 'FIRST' }),
    ).toEqual([first.commit]);
    expect(await ui.request('history.recent', { path: dir })).toMatchObject([
      { label: 'Replace in Files', changes: [{ path: 'a.txt', status: 'modified' }] },
      { label: '', changes: [{ path: 'a.txt', status: 'modified' }] },
    ]);
    await ui.request('history.revert', { path: dir, file: 'a.txt', commit: first.commit });
    expect(readFileSync(file, 'utf8')).toBe('first');
    expect(
      ((await ui.request('history.file', { path: dir, file: 'a.txt' })) as Version[])[0]?.label,
    ).toBe('Revert');
    // A folder's, the worktree's top: its files changed since a version, and reverting them all.
    writeFileSync(file, 'again');
    await ui.request('history.record', { path: dir });
    expect(
      await ui.request('history.folderChanges', { path: dir, folder: '', commit: first.commit }),
    ).toEqual([{ path: 'a.txt', status: 'modified' }]);
    await ui.request('history.revertFolder', { path: dir, folder: '', commit: first.commit });
    expect(readFileSync(file, 'utf8')).toBe('first');
    for (const [method, params] of [
      ['history.folderChanges', { path: dir, commit: first.commit }],
      ['history.revertFolder', { path: dir, folder: 1, commit: first.commit }],
      ['history.text', { path: dir, file: 'a.txt', commit: 'HEAD' }],
      ['history.revert', { path: dir, file: 'a.txt', commit: '--help' }],
      ['history.label', { path: dir }],
      ['fs.write', { path: file, text: '', label: 1 }],
    ] as const) {
      await expect(ui.request(method, params)).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('answers a save before recording it in the Local History, which comes after', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-host-save-')));
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    const file = join(dir, 'a.txt');
    writeFileSync(file, 'first');
    // Git held up until the save's answer: a save that waited for its record wouldn't answer.
    let release: (value: undefined) => void = () => undefined;
    const held = new Promise<undefined>((resolve) => {
      release = resolve;
    });
    const { ui, stop } = connect(
      vi.fn<Git>(async (...args) => {
        await held;
        return runGit(...args);
      }),
    );
    await ui.request('fs.write', { path: file, text: 'saved' });
    expect(readFileSync(file, 'utf8')).toBe('saved');
    release(undefined);
    type Version = { commit: string; label: string };
    const versions = (await ui.request('history.file', { path: dir, file: 'a.txt' })) as Version[];
    expect(versions.map((v) => v.label)).toEqual(['', '']);
    expect(
      await ui.request('history.text', { path: dir, file: 'a.txt', commit: versions[1]?.commit }),
    ).toEqual({ text: 'first' });
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  /** A repository with a.txt changed and b.txt new, and a host that can stash there. */
  const changed = () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-host-shelf-')));
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    writeFileSync(join(dir, 'a.txt'), 'a');
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first'], {
      cwd: dir,
    });
    // Someone to stash as: a test machine may have no one set.
    const git = vi.fn<Git>((cwd, args, env, input) =>
      runGit(cwd, args, { ...env, GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }, input),
    );
    const { ui, stop } = connect(git);
    writeFileSync(join(dir, 'a.txt'), 'changed');
    writeFileSync(join(dir, 'b.txt'), 'b');
    return { dir, ui, stop };
  };

  it('shelves, lists, unshelves and deletes shelved changes', async () => {
    const { dir, ui, stop } = changed();
    // Only the files named; what's left is given back.
    expect(
      await ui.request('git.shelve', { path: dir, files: ['a.txt'], message: 'Aside' }),
    ).toEqual([{ path: 'b.txt', status: 'untracked' }]);
    /** Those on the shelf, not the recently deleted. */
    const lists = async () =>
      (
        (await ui.request('git.shelves', { path: dir })) as { id: string; deleted?: number }[]
      ).filter((s) => s.deleted === undefined);
    const [shelf] = await lists();
    await ui.request('git.unshelve', { path: dir, id: shelf?.id, files: ['a.txt'] });
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('changed');
    await ui.request('git.shelve', { path: dir, files: ['a.txt'], message: 'Again' });
    const [again] = await lists();
    await ui.request('git.renameShelf', { path: dir, id: again?.id, message: 'Renamed' });
    expect(await lists()).toMatchObject([{ message: 'Renamed' }]);
    // Without files, all of it; kept on the shelf where asked to.
    const kept = { path: dir, id: again?.id, keep: true };
    expect(await ui.request('git.unshelve', kept)).toBe('done');
    expect(await lists()).toMatchObject([{ message: 'Renamed' }]);
    expect(await ui.request('git.unshelve', { path: dir, id: again?.id })).toBe('done');
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('changed');
    expect(await lists()).toEqual([]);
    await ui.request('git.shelve', { path: dir, files: ['a.txt'], message: 'Third' });
    const [third] = await lists();
    // In conflict with the file as it is: on the shelf until said to be resolved.
    writeFileSync(join(dir, 'a.txt'), 'since');
    expect(await ui.request('git.unshelve', { path: dir, id: third?.id })).toBe('conflicts');
    expect(await lists()).toHaveLength(1);
    await ui.request('git.acceptSide', { path: dir, files: ['a.txt'], side: 'theirs' });
    expect(await ui.request('git.unshelved', { path: dir, id: third?.id })).toBeNull();
    expect(await lists()).toEqual([]);
    await ui.request('git.shelve', { path: dir, files: ['a.txt'], message: 'Fourth' });
    const [fourth] = await lists();
    await ui.request('git.deleteShelf', { path: dir, id: fourth?.id });
    expect(await lists()).toEqual([]);
    expect(await ui.request('git.restoreShelf', { path: dir, id: fourth?.id })).toBeNull();
    expect(await lists()).toMatchObject([{ message: 'Fourth' }]);
    await ui.request('git.deleteShelf', { path: dir, id: fourth?.id });
    for (const [method, params] of [
      ['git.shelve', { path: dir, files: 'a.txt', message: 'm' }],
      ['git.unshelve', { path: dir, id: '../x' }],
      ['git.unshelve', { path: dir, id: '1-1', files: [] }],
      ['git.deleteShelf', { path: dir }],
      ['git.renameShelf', { path: dir, id: 'x' }],
      ['git.renameShelf', { path: dir, id: '../x', message: 'm' }],
    ] as const) {
      await expect(ui.request(method, params)).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('stashes, unstashes, on a new branch too, and drops stashes', async () => {
    const { dir, ui, stop } = changed();
    // With and without a message.
    writeFileSync(join(dir, 'a.txt'), 'stashed');
    await ui.request('git.stash', { path: dir, message: 'Mine', includeUntracked: true });
    expect(existsSync(join(dir, 'b.txt'))).toBe(false);
    writeFileSync(join(dir, 'a.txt'), 'stashed again');
    await ui.request('git.stash', { path: dir, keepIndex: true });
    const stashes = (await ui.request('git.stashes', { path: dir })) as { message: string }[];
    expect(stashes.map((s) => s.message)).toEqual([
      expect.stringMatching(/^WIP on main/) as string,
      'On main: Mine',
    ]);
    await ui.request('git.dropStash', { path: dir, ref: 'stash@{0}' });
    await ui.request('git.unstash', {
      path: dir,
      ref: 'stash@{0}',
      pop: true,
      reinstateIndex: false,
    });
    expect(readFileSync(join(dir, 'b.txt'), 'utf8')).toBe('b');
    // As a new branch.
    await ui.request('git.stash', { path: dir, message: 'Branched' });
    await ui.request('git.unstash', { path: dir, ref: 'stash@{0}', branch: 'from-stash' });
    expect(execFileSync('git', ['branch', '--show-current'], { cwd: dir, encoding: 'utf8' })).toBe(
      'from-stash\n',
    );
    await ui.request('git.stash', { path: dir, message: 'Last' });
    await ui.request('git.clearStashes', { path: dir });
    expect(await ui.request('git.stashes', { path: dir })).toEqual([]);
    for (const [method, params] of [
      ['git.unstash', { path: dir, ref: 'HEAD' }],
      ['git.unstash', { path: dir, ref: 'stash@{0}', branch: '' }],
      ['git.dropStash', { path: dir, ref: 'stash@{x}' }],
    ] as const) {
      await expect(ui.request(method, params)).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('commits the files named, as changed now, and gives the changes left', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      // No merge under way: git finds no MERGE_HEAD.
      args[0] === 'rev-parse'
        ? Promise.reject(new Error('exit 1'))
        : Promise.resolve(
            args[0] === 'status'
              ? ' M a.ts\0R  n.ts\0o.ts\0?? u.ts\0'
              : args[0] === 'log'
                ? 'Last\n\n'
                : '',
          ),
    );
    const { ui } = connect(git);
    const left = await ui.request('git.commit', {
      path: '/w',
      files: ['a.ts', 'n.ts', 'u.ts', 'gone.ts'],
      message: 'Message',
      amend: true,
    });
    expect(left).toHaveLength(3);
    const literal = { GIT_LITERAL_PATHSPECS: '1' };
    expect(git).toHaveBeenCalledWith('/w', ['add', '--', 'u.ts'], literal);
    expect(git).toHaveBeenCalledWith(
      '/w',
      ['commit', '--only', '--file=-', '--amend', '--', 'a.ts', 'o.ts', 'n.ts', 'u.ts'],
      literal,
      'Message',
    );
    expect(await ui.request('git.lastMessage', { path: '/w' })).toBe('Last');
    const author = 'Ada <ada@x>';
    await ui.request('git.commit', { path: '/w', files: ['a.ts'], message: 'm', author });
    expect(git).toHaveBeenCalledWith(
      '/w',
      ['commit', '--only', '--file=-', `--author=${author}`, '--', 'a.ts'],
      literal,
      'm',
    );
    // A part of a file: as it's written, here in UTF-8, as there's none to read.
    git.mockClear();
    const answered = git.getMockImplementation() as typeof git;
    git.mockImplementation((cwd, args) =>
      args[0] === 'ls-files' && args[1] === '-s'
        ? Promise.resolve('100644 abc 0\ta.ts\n')
        : answered(cwd, args),
    );
    const part = { path: 'a.ts', text: '', chosen: 'utf-8' };
    await ui.request('git.commit', { path: '/w', files: ['a.ts'], message: 'm', parts: [part] });
    expect(git).toHaveBeenCalledWith(
      '/w',
      ['hash-object', '-w', '--stdin', '--path=a.ts'],
      undefined,
      '',
    );
    const whole = { path: '/w', files: ['a.ts'], message: 'm' };
    for (const params of [
      { ...whole, parts: 'a.ts' },
      { ...whole, parts: [{ path: 'a.ts' }] },
      { ...whole, parts: [{ path: 'u.ts', text: '' }] },
      { path: '/w', files: ['a.ts'] },
      { path: '/w', files: 'a.ts', message: 'm' },
      { path: '/w', message: 'm' },
      { path: '/w', files: ['a.ts'], message: 'm', author: 1 },
    ]) {
      await expect(ui.request('git.commit', params)).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('checks for a diverged remote, and fetches the push’s target', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(
        bare(args)[0] === 'rev-parse' ? 'abc\n' : bare(args)[0] === 'rev-list' ? '1\t2\n' : '',
      ),
    );
    const { ui } = connect(git);
    const to = { path: '/w', remote: 'origin', target: 'main' };
    expect(await ui.request('git.divergence', to)).toEqual({
      kind: 'diverged',
      remoteCommits: 2,
      lease: 'abc',
    });
    // Not asked unless told.
    expect(git.mock.calls.some(([, args]) => bare(args)[0] === 'ls-remote')).toBe(false);
    await ui.request('git.divergence', { ...to, checkRemote: true });
    expect(git).toHaveBeenCalledWith(
      '/w',
      [...HELPERLESS, 'ls-remote', '--end-of-options', 'origin', 'refs/heads/main'],
      ASKING,
    );
    await ui.request('git.fetchTarget', to);
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      [
        ...HELPERLESS,
        'fetch',
        '--quiet',
        '--end-of-options',
        'origin',
        '+refs/heads/main:refs/remotes/origin/main',
      ],
      ASKING,
    );
    for (const method of ['git.divergence', 'git.fetchTarget']) {
      await expect(ui.request(method, { path: '/w', remote: 'origin' })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('updates the project, fetching with credentials asked for', async () => {
    const answers: Record<string, string> = {
      'rev-parse': '/nowhere/state\n',
      'symbolic-ref': 'main\n',
      'for-each-ref': 'origin\n',
      'rev-list': '0\n',
    };
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(answers[bare(args)[0] as string] ?? ''),
    );
    const { ui } = connect(git);
    expect(await ui.request('git.update', { path: '/w', method: 'merge', save: 'shelve' })).toEqual(
      { kind: 'nothing' },
    );
    expect(git).toHaveBeenCalledWith(
      '/w',
      [...HELPERLESS, 'fetch', '--quiet', '--end-of-options', 'origin'],
      ASKING,
    );
    // Pull's with --rebase: from the branch asked for.
    expect(
      await ui.request('git.update', {
        path: '/w',
        method: 'rebase',
        save: 'stash',
        from: { remote: 'up', branch: 'dev' },
      }),
    ).toEqual({ kind: 'nothing' });
    expect(git).toHaveBeenCalledWith(
      '/w',
      [...HELPERLESS, 'fetch', '--quiet', '--end-of-options', 'up'],
      ASKING,
    );
    for (const params of [
      { path: '/w', method: 'pull', save: 'shelve' },
      { path: '/w', method: 'rebase', save: 'drawer' },
      { path: '/w', method: 'rebase', save: 'stash', from: { remote: 'up' } },
    ]) {
      await expect(ui.request('git.update', params)).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('resets to the upstream, its remote fetched with the remote commands’ git', async () => {
    const answers: Record<string, string> = {
      'for-each-ref': 'origin\n',
      'symbolic-ref': 'main\n',
      'rev-parse': '/nowhere/state\n',
    };
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(answers[bare(args)[0] as string] ?? ''),
    );
    const { ui } = connect(git);
    const params = { path: '/w', save: 'stash' };
    // HEAD where the upstream is.
    expect(await ui.request('git.resetToUpstream', params)).toEqual({ kind: 'nothing' });
    expect(await ui.request('git.resetToUpstream', { ...params, losing: 'a1' })).toEqual({
      kind: 'nothing',
    });
    expect(git).toHaveBeenCalledWith(
      '/w',
      [...HELPERLESS, 'fetch', '--quiet', '--end-of-options', 'origin'],
      ASKING,
    );
    await expect(ui.request('git.resetToUpstream', { path: '/w' })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
  });

  it('fetches every remote, pulls with the options asked, and says where a pull comes from', async () => {
    const answers: Record<string, string> = {
      remote: 'origin\n',
      'rev-parse': '/nowhere/state\n',
      'symbolic-ref': 'main\n',
      'rev-list': '0\n',
    };
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(answers[bare(args)[0] as string] ?? ''),
    );
    const { ui } = connect(git);
    expect(await ui.request('git.fetch', { path: '/w' })).toEqual({ pruned: [], failed: [] });
    expect(git).toHaveBeenCalledWith(
      '/w',
      [...HELPERLESS, 'fetch', '--prune', '--quiet', '--end-of-options', 'origin'],
      ASKING,
    );
    // The Log's Update Selected: a branch fetched into, from what it tracks.
    answers['for-each-ref'] = 'origin\trefs/heads/main\n';
    git.mockClear();
    expect(await ui.request('git.updateBranch', { path: '/w', branch: 'side' })).toEqual({});
    expect(git).toHaveBeenCalledWith(
      '/w',
      [...HELPERLESS, 'fetch', '--end-of-options', 'origin', 'refs/heads/main:refs/heads/side'],
      ASKING,
    );
    delete answers['for-each-ref'];
    // One remote, as the Pull dialog asks.
    git.mockClear();
    await ui.request('git.fetch', { path: '/w', remote: 'upstream' });
    expect(git).toHaveBeenCalledWith(
      '/w',
      [...HELPERLESS, 'fetch', '--prune', '--quiet', '--end-of-options', 'upstream'],
      ASKING,
    );
    expect(git.mock.calls.some(([, args]) => bare(args)[0] === 'remote')).toBe(false);
    expect(await ui.request('git.tracking', { path: '/w' })).toEqual({
      branch: 'main',
      remotes: ['origin'],
      upstream: undefined,
    });
    expect(
      await ui.request('git.pull', {
        path: '/w',
        remote: 'origin',
        branch: 'main',
        options: ['--ff-only'],
      }),
    ).toEqual({ kind: 'merged', files: 0, commits: 0 });
    expect(await ui.request('git.pull', { path: '/w', remote: 'origin', branch: 'main' })).toEqual({
      kind: 'merged',
      files: 0,
      commits: 0,
    });
    for (const options of ['--ff-only', ['--exec=x']]) {
      await expect(
        ui.request('git.pull', { path: '/w', remote: 'origin', branch: 'main', options }),
      ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    }
  });

  it('merges with the options and message asked, and lists the branches not merged', async () => {
    const answers: Record<string, string> = {
      'rev-parse': '/nowhere/state\n',
      'rev-list': '0\n',
      branch: 'refs/heads/side []\n',
    };
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(answers[bare(args)[0] as string] ?? ''),
    );
    const { ui } = connect(git);
    expect(await ui.request('git.unmerged', { path: '/w' })).toEqual(['refs/heads/side']);
    expect(
      await ui.request('git.merge', {
        path: '/w',
        branch: 'side',
        options: ['--no-ff'],
        message: 'Merged',
      }),
    ).toEqual({ kind: 'merged', files: 0, commits: 0 });
    expect(git.mock.calls.map((c) => bare(c[1]))).toContainEqual([
      'merge',
      '--no-ff',
      '-m',
      'Merged',
      '--end-of-options',
      'side',
    ]);
    expect(await ui.request('git.merge', { path: '/w', branch: 'side' })).toMatchObject({
      kind: 'merged',
    });
    for (const params of [{ options: ['--rebase'] }, { options: '--no-ff' }, { message: 1 }]) {
      await expect(
        ui.request('git.merge', { path: '/w', branch: 'side', ...params }),
      ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    }
  });

  it('carries on with an update given back what it gave, and nothing else', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(bare(args)[0] === 'rev-parse' ? '/nowhere/state\n' : ''),
    );
    const { ui } = connect(git);
    const before = 'a'.repeat(40);
    for (const saved of [undefined, { how: 'stash' }, { how: 'shelve', id: '1-2' }]) {
      const resume = { method: 'merge', before, commits: 2, ...(saved ? { saved } : {}) };
      expect(await ui.request('git.continueUpdate', { path: '/w', resume })).toMatchObject({
        kind: 'updated',
        commits: 2,
      });
    }
    for (const resume of [
      undefined,
      { method: 'pull', before, commits: 2 },
      { method: 'rebase', before: 3, commits: 2 },
      { method: 'rebase', before: 'HEAD', commits: 2 },
      { method: 'rebase', before, commits: 'two' },
      { method: 'rebase', before, commits: 2, saved: { how: 'drawer' } },
      { method: 'rebase', before, commits: 2, saved: { how: 'shelve', id: '../x' } },
      { method: 'rebase', before, commits: 2, saved: { how: 'shelve', id: 7 } },
    ]) {
      await expect(ui.request('git.continueUpdate', { path: '/w', resume })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('blames a file’s text, as given', async () => {
    const git = vi.fn<Git>(() => Promise.resolve(''));
    const { ui } = connect(git);
    expect(
      await ui.request('git.blame', { path: '/w', file: 'a.txt', contents: 'edited' }),
    ).toEqual({ lines: [], origins: [], commits: [] });
    expect(git.mock.calls[0]?.[3]).toBe('edited');
    // IntelliJ's defaults: whitespace ignored, no movements looked for; else as asked.
    expect(git.mock.calls[0]?.[1]).toContain('-w');
    await ui.request('git.blame', {
      path: '/w',
      file: 'a.txt',
      contents: '',
      ignoreWhitespace: false,
      movements: 'across',
    });
    expect(git.mock.calls.at(-1)?.[1]).toContain('-C');
    expect(git.mock.calls.at(-1)?.[1]).not.toContain('-w');
    for (const bad of [
      { contents: 3 },
      { ignoreWhitespace: 'yes' },
      { movements: 'far' },
      { hash: 'abcd1234' },
      { contents: undefined, hash: '--output=x' },
      { contents: undefined },
    ]) {
      await expect(
        ui.request('git.blame', { path: '/w', file: 'a.txt', contents: '', ...bad }),
      ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    }
  });

  it('gives a file’s text as last committed', async () => {
    const { ui } = connect(
      vi.fn<Git>((_cwd, args) => Promise.resolve(args.includes('status') ? '' : 'was\n')),
    );
    expect(await ui.request('git.committed', { path: '/w', file: 'a.txt' })).toBe('was\n');
  });

  it('says a file’s last commit on HEAD: an annotation’s base', async () => {
    const git = vi.fn<Git>(() => Promise.resolve('abcd\n'));
    const { ui } = connect(git);
    expect(await ui.request('git.lastCommit', { path: '/w', file: 'a.txt' })).toBe('abcd');
    expect(git.mock.calls[0]?.[1]).toEqual([
      'log',
      '-n1',
      '--format=%H',
      'HEAD',
      '--',
      ':(literal)a.txt',
    ]);
  });

  it('blames a file at a commit, as Annotate Revision does', async () => {
    const git = vi.fn<Git>(() => Promise.resolve(''));
    const { ui } = connect(git);
    await ui.request('git.blame', { path: '/w', file: 'a.txt', hash: 'abcd1234' });
    expect(git.mock.calls[0]?.[1].slice(-3)).toEqual(['abcd1234', '--', 'a.txt']);
    expect(git.mock.calls[0]?.[1]).not.toContain('--contents');
    expect(git.mock.calls[0]?.[3]).toBeUndefined();
    // As a diff's side is: the last commit, or a branch or a tag by its full name.
    for (const hash of ['HEAD', 'refs/heads/feat/x']) {
      await ui.request('git.blame', { path: '/w', file: 'a.txt', hash });
      expect(git.mock.calls.at(-1)?.[1].slice(-3)).toEqual([hash, '--', 'a.txt']);
    }
    await expect(
      ui.request('git.blame', { path: '/w', file: 'a.txt', hash: 'refs/heads/a b' }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
  });

  it('lists conflicts, gives their versions, and resolves them, as told', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(bare(args)[0] === 'rev-parse' ? '/nowhere/state\n' : ''),
    );
    const { ui } = connect(git);
    expect(await ui.request('git.conflicts', { path: '/w' })).toEqual({ files: [] });
    expect(await ui.request('git.mergeRevisions', { path: '/w', file: 'a.txt' })).toEqual({
      binary: false,
      base: '',
      yours: '',
      theirs: '',
    });
    for (const side of ['yours', 'theirs']) {
      expect(await ui.request('git.acceptSide', { path: '/w', files: ['a.txt'], side })).toBe(null);
    }
    await expect(
      ui.request('git.acceptSide', { path: '/w', files: ['a.txt'], side: 'both' }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    // Not in conflict, so not written.
    await expect(
      ui.request('git.resolve', { path: '/w', file: 'a.txt', text: 'merged' }),
    ).rejects.toThrow(/isn't in conflict/);
    await expect(
      ui.request('git.resolve', { path: '/w', file: 'a.txt', text: 3 }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams }); // In conflict, it's written and added.
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-host-resolve-')));
    git.mockImplementation((_cwd, args) =>
      Promise.resolve(bare(args)[0] === 'ls-files' ? '100644 abc 2\ta.txt\0' : '/nowhere/state\n'),
    );
    expect(await ui.request('git.resolve', { path: dir, file: 'a.txt', text: 'merged' })).toBe(
      null,
    );
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('merged');
    expect(git).toHaveBeenCalledWith(dir, ['add', '--', 'a.txt'], { GIT_LITERAL_PATHSPECS: '1' });
    rmSync(dir, { recursive: true, force: true });
  });

  it('gives the repository’s state, and continues, skips or aborts what’s under way', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(bare(args)[0] === 'rev-parse' ? '/nowhere/state\n' : ''),
    );
    const { ui } = connect(git);
    expect(await ui.request('git.state', { path: '/w' })).toEqual({
      conflicts: false,
      remotes: false,
      remoteUrls: [],
      // What git gave (no refs, and `rev-parse`'s answer), as a fingerprint.
      refs: createHash('sha1').update('\n/nowhere/state\n').digest('hex'),
    });
    expect(await ui.request('git.continue', { path: '/w' })).toBe('done');
    expect(await ui.request('git.skipCommit', { path: '/w' })).toBe('done');
    // A rebase carried on with the interactive rebase's editor for its messages.
    expect(git).toHaveBeenCalledWith(
      '/w',
      ['rebase', '--skip'],
      expect.objectContaining({ GIT_EDITOR: `${defaultRebaseEditorCommand()} message` }),
    );
    for (const operation of ['merge', 'rebase', 'cherry-pick', 'revert']) {
      expect(await ui.request('git.abort', { path: '/w', operation })).toBe(null);
      expect(git).toHaveBeenCalledWith('/w', [operation, '--abort']);
    }
    await expect(
      ui.request('git.abort', { path: '/w', operation: 'bisect' }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
  });

  it('cherry-picks or reverts a commit by its hash, from the Log, and continues either', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(
        bare(args)[0] === 'for-each-ref'
          ? 'origin/main\n'
          : bare(args)[0] === 'rev-parse'
            ? '/w\n'
            : '',
      ),
    );
    const { ui } = connect(git);
    expect(
      await ui.request('git.cherryPick', { path: '/w', hash: 'abc1234', protected: ['main'] }),
    ).toBe('picked');
    expect(git).toHaveBeenCalledWith('/w', ['cherry-pick', '-x', 'abc1234'], {
      GIT_TERMINAL_PROMPT: '0',
      GIT_EDITOR: 'true',
    });
    expect(await ui.request('git.continueApplying', { path: '/w', operation: 'cherry-pick' })).toBe(
      'picked',
    );
    // Revert Commit, and on once its conflicts are resolved.
    expect(await ui.request('git.revert', { path: '/w', hash: 'abc1234' })).toBe('picked');
    expect(git).toHaveBeenCalledWith('/w', ['revert', 'abc1234'], {
      GIT_TERMINAL_PROMPT: '0',
      GIT_EDITOR: 'true',
    });
    expect(await ui.request('git.continueApplying', { path: '/w', operation: 'revert' })).toBe(
      'picked',
    );
    await expect(
      ui.request('git.continueApplying', { path: '/w', operation: 'merge' }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    await expect(ui.request('git.revert', { path: '/w', hash: '-n' })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
    // Not a hash, as an option would be taken; not a list of names.
    for (const params of [
      { hash: '--abort', protected: [] },
      { hash: 'abc1234', protected: 'main' },
      { hash: 'abc1234', protected: [1] },
    ]) {
      await expect(ui.request('git.cherryPick', { path: '/w', ...params })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('gets a file as a commit, a branch or a tag has it, and not from what isn’t one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cerebro-get-'));
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(bare(args)[0] === 'ls-tree' ? 'a.ts\n' : 'then'),
    );
    const { ui } = connect(git);
    expect(await ui.request('git.getVersion', { path: dir, hash: 'abc1234', file: 'a.ts' })).toBe(
      null,
    );
    expect(readFileSync(join(dir, 'a.ts'), 'utf8')).toBe('then');
    // From where the commit has it.
    await ui.request('git.getVersion', {
      path: dir,
      hash: 'abc1234',
      file: 'b.ts',
      source: 'a.ts',
    });
    expect(git).toHaveBeenCalledWith(dir, ['ls-tree', '--name-only', 'abc1234', '--', 'a.ts']);
    expect(readFileSync(join(dir, 'b.ts'), 'utf8')).toBe('then');
    // Or a branch's or a tag's, named in full.
    await ui.request('git.getVersion', { path: dir, ref: 'refs/heads/side', file: 'c.ts' });
    expect(git).toHaveBeenCalledWith(dir, [
      'ls-tree',
      '--name-only',
      'refs/heads/side',
      '--',
      'c.ts',
    ]);
    for (const params of [{ hash: '--all' }, { ref: '--all' }, { ref: 'side' }]) {
      await expect(
        ui.request('git.getVersion', { path: dir, file: 'a.ts', ...params }),
      ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    }
    rmSync(dir, { recursive: true });
  });

  it('applies or reverts a commit’s files named, as a patch or reversed, and not with none named', async () => {
    const git = diffing('the patch');
    const { ui } = connect(git);
    expect(
      await ui.request('git.applyChanges', {
        path: '/w',
        from: 'abc1234',
        to: 'def5678',
        files: ['a.ts'],
        reverse: true,
      }),
    ).toBe('done');
    expect(git).toHaveBeenCalledWith('/w', diffArgs('def5678', 'abc1234', '--', 'a.ts'), {
      GIT_LITERAL_PATHSPECS: '1',
    });
    const patch = expect.stringMatching(/patch$/) as string;
    expect(git).toHaveBeenCalledWith('/w', ['apply', '-C1', patch]);
    await ui.request('git.applyChanges', {
      path: '/w',
      from: 'abc1234',
      to: 'def5678',
      files: ['a.ts'],
      reverse: false,
    });
    expect(git).toHaveBeenCalledWith('/w', diffArgs('abc1234', 'def5678', '--', 'a.ts'), {
      GIT_LITERAL_PATHSPECS: '1',
    });
    for (const params of [
      { from: '-p', to: 'def5678', files: ['a.ts'], reverse: true },
      { from: 'abc1234', to: '--all', files: ['a.ts'], reverse: true },
      { from: 'abc1234', to: 'def5678', files: [], reverse: true },
      { from: 'abc1234', to: 'def5678', files: 'a.ts' },
      { from: 'abc1234', to: 'def5678', files: ['a.ts'], reverse: 'yes' },
    ]) {
      await expect(ui.request('git.applyChanges', { path: '/w', ...params })).rejects.toMatchObject(
        { code: ErrorCodes.InvalidParams },
      );
    }
  });

  it('creates a patch: answered for the clipboard, or written to its file', async () => {
    const git = diffing('the diff');
    const { ui } = connect(git);
    const params = { path: '/w', from: 'abc1234', to: 'def5678', reverse: false, base: '/w' };
    expect(await ui.request('git.createPatch', { ...params, message: 'Fix' })).toEqual({
      text: 'Subject: [PATCH] Fix\n---\nthe diff',
    });
    expect(git).toHaveBeenCalledWith(
      '/w',
      diffArgs('--no-color', '--no-ext-diff', 'abc1234', 'def5678', '--'),
      undefined,
    );
    const file = join(mkdtempSync(join(tmpdir(), 'cerebro-patch-')), 'a', 'x.patch');
    expect(
      await ui.request('git.createPatch', { ...params, files: ['a.ts'], reverse: true, file }),
    ).toBe(null);
    expect(readFileSync(file, 'utf8')).toBe('the diff');
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      diffArgs('--no-color', '--no-ext-diff', 'def5678', 'abc1234', '--', 'a.ts'),
      undefined,
    );
    // The working tree's changes: since HEAD, or before the first commit, since nothing.
    await ui.request('git.createPatch', { path: '/w', reverse: false, base: '/w', untracked: [] });
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      diffArgs('--no-color', '--no-ext-diff', 'HEAD', '--'),
      undefined,
    );
    // Since a commit.
    await ui.request('git.createPatch', {
      path: '/w',
      from: 'abc1234',
      reverse: false,
      base: '/w',
    });
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      expect.arrayContaining(['abc1234', '--']),
      undefined,
    );
    expect(git).not.toHaveBeenLastCalledWith('/w', expect.arrayContaining(['def5678']), undefined);
    const fresh = diffing('', () => Promise.reject(new Error('no HEAD')));
    await connect(fresh).ui.request('git.createPatch', { path: '/w', reverse: false, base: '/w' });
    expect(fresh).toHaveBeenLastCalledWith(
      '/w',
      expect.arrayContaining(['4b825dc642cb6eb9a060e54bf8d69288fbee4904']),
      undefined,
    );
    for (const bad of [
      { from: '-p' },
      { files: 'a.ts' },
      { reverse: 'yes' },
      { message: 1 },
      { base: 1 },
      { file: 1 },
      { untracked: 'new.ts' },
      { to: '--all' },
      { hashes: [] },
      { hashes: ['--all'] },
    ]) {
      await expect(ui.request('git.createPatch', { ...params, ...bad })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('creates a patch of several commits, their changes zipped between two trees', async () => {
    const git: Mock<Git> = diffing('the diff', (_cwd, args) =>
      Promise.resolve(
        args[0] === 'rev-list'
          ? `${String(args.at(-1))} p0\n`
          : args[0] === 'write-tree'
            ? `tree-${String(git.mock.calls.filter(([, a]) => a[0] === 'write-tree').length)}\n`
            : '',
      ),
    );
    const { ui } = connect(git);
    expect(
      await ui.request('git.createPatch', {
        path: '/w',
        hashes: ['abc1234', 'def5678'],
        reverse: false,
        base: '/w',
      }),
    ).toEqual({ text: 'the diff' });
    expect(git.mock.calls.map(([, args]) => args.slice(0, 2))).toContainEqual(['diff-tree', '-r']);
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      diffArgs('--no-color', '--no-ext-diff', 'tree-1', 'tree-2', '--'),
      undefined,
    );
  });

  it('gives the two trees several commits’ changes are between', async () => {
    let trees = 0;
    const { ui } = connect(
      vi.fn((_cwd: string, args: readonly string[]) =>
        Promise.resolve(
          args[0] === 'rev-list'
            ? `${String(args.at(-1))} p0\n`
            : args[0] === 'write-tree'
              ? `tree-${String(++trees)}\n`
              : '',
        ),
      ),
    );
    expect(
      await ui.request('git.zippedRange', { path: '/w', hashes: ['abc1234', 'def5678'] }),
    ).toEqual({ from: 'tree-1', to: 'tree-2' });
    await expect(ui.request('git.zippedRange', { path: '/w', hashes: [] })).rejects.toMatchObject({
      message: 'hashes must be a list of commit hashes',
    });
  });

  it('undoes HEAD’s commit, unless a protected branch on a remote has it', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(
        bare(args)[0] === 'for-each-ref'
          ? 'origin/main\n'
          : bare(args)[0] === 'rev-parse'
            ? 'abc1234\n'
            : '',
      ),
    );
    const { ui } = connect(git);
    expect(
      await ui.request('git.undoCommit', { path: '/w', hash: 'abc1234', protected: ['main'] }),
    ).toBe('origin/main');
    expect(git).not.toHaveBeenCalledWith('/w', expect.arrayContaining(['reset']));
    expect(await ui.request('git.undoCommit', { path: '/w', hash: 'abc1234', protected: [] })).toBe(
      null,
    );
    expect(git).toHaveBeenCalledWith('/w', ['reset', '--soft', 'abc1234^', '--']);
    for (const params of [
      { hash: '--abort', protected: [] },
      { hash: 'abc1234', protected: 'main' },
    ]) {
      await expect(ui.request('git.undoCommit', { path: '/w', ...params })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('checks a commit can be edited, then edits its message or drops it, as asked', async () => {
    const git = vi.fn<Git>((_cwd, args) => {
      const [command] = bare(args);
      if (command === 'merge-base' || command === 'config') {
        return Promise.reject(new Error('exit 1'));
      }
      if (command === 'rev-list') return Promise.resolve('');
      if (command === 'cat-file') {
        return Promise.resolve(
          'tree t\nauthor A <a@x> 1 +0000\ncommitter A <a@x> 1 +0000\n\nold\n',
        );
      }
      return Promise.resolve(command === 'rev-parse' ? 'abc1234\n' : 'made\n');
    });
    const { ui } = connect(git);
    expect(
      await ui.request('git.editCheck', {
        path: '/w',
        hash: 'abc1234',
        editing: 'drop',
        protected: ['main'],
      }),
    ).toEqual({ refused: 'The commit is not in the current branch' });
    await expect(
      ui.request('git.editCheck', {
        path: '/w',
        hash: 'abc1234',
        editing: 'edit',
        protected: [],
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    await ui.request('git.reword', {
      path: '/w',
      hash: 'abc1234',
      message: 'new',
      head: 'abc1234',
    });
    expect(git).toHaveBeenCalledWith('/w', [
      'update-ref',
      '-m',
      'reword abc1234 by Cerebro',
      'HEAD',
      'made',
      'abc1234',
    ]);
    for (const params of [
      { hash: 'abc1234', message: 'new', head: '--x' },
      { hash: 'abc1234', head: 'abc1234' },
    ]) {
      await expect(ui.request('git.reword', { path: '/w', ...params })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    // The only commit dropped (the fake's has no parent): reset to an empty one made for it.
    await ui.request('git.drop', { path: '/w', hashes: ['abc1234'], head: 'abc1234' });
    expect(git).toHaveBeenCalledWith('/w', ['reset', '--keep', 'made'], {
      GIT_REFLOG_ACTION: 'drop abc1234 by Cerebro',
    });
    for (const params of [
      { hashes: ['abc1234'], head: 'HEAD' },
      { hashes: [], head: 'abc1234' },
      { hashes: ['--all'], head: 'abc1234' },
      { hash: 'abc1234', head: 'abc1234' },
    ]) {
      await expect(ui.request('git.drop', { path: '/w', ...params })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    await ui.request('git.squash', {
      path: '/w',
      hashes: ['abc1234'],
      message: 'both',
      head: 'abc1234',
    });
    expect(git).toHaveBeenCalledWith('/w', ['reset', '--keep', expect.any(String)], {
      GIT_REFLOG_ACTION: 'squash abc1234 by Cerebro',
    });
    for (const params of [
      { hashes: ['abc1234'], head: 'abc1234' },
      { hashes: ['abc1234'], message: 'both', head: 'HEAD' },
      { hashes: [], message: 'both', head: 'abc1234' },
    ]) {
      await expect(ui.request('git.squash', { path: '/w', ...params })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    // Undone: HEAD is still where the edit left it, and it made no commit.
    expect(
      await ui.request('git.undoEdit', {
        path: '/w',
        before: 'def5678',
        after: 'abc1234',
        protected: ['main'],
      }),
    ).toBeNull();
    expect(git).toHaveBeenCalledWith('/w', ['reset', '--keep', 'def5678']);
    await expect(
      ui.request('git.undoEdit', { path: '/w', before: 'HEAD', after: 'abc1234', protected: [] }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
  });

  it('lists tags, checks a revision and makes a tag, as asked', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      bare(args)[0] === 'rev-parse'
        ? Promise.reject(new Error('fatal: Needed a single revision'))
        : Promise.resolve(bare(args)[0] === 'for-each-ref' ? 'v1\nv2\n' : ''),
    );
    const { ui } = connect(git);
    expect(await ui.request('git.tags', { path: '/w' })).toEqual(['v1', 'v2']);
    expect(await ui.request('git.recentCheckouts', { path: '/w' })).toEqual([]);
    expect(await ui.request('git.validRevision', { path: '/w', revision: 'nope' })).toBe(false);
    expect(await ui.request('git.resolveRevision', { path: '/w', revision: 'nope' })).toBe(null);
    expect(await ui.request('git.createTag', { path: '/w', name: 'v3' })).toBe(null);
    expect(
      await ui.request('git.createTag', {
        path: '/w',
        name: 'v1',
        commit: 'side',
        message: 'One',
        force: true,
      }),
    ).toBe(null);
    expect(git).toHaveBeenCalledWith('/w', ['tag', '--', 'v3'], undefined, undefined);
    expect(git).toHaveBeenCalledWith(
      '/w',
      ['tag', '-a', '-f', '-F', '-', '--', 'v1', 'side'],
      undefined,
      'One',
    );
    await expect(ui.request('git.createTag', { path: '/w' })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
  });

  it('deletes a tag and restores it, as asked', async () => {
    const git = vi.fn<Git>((_cwd, args) =>
      Promise.resolve(bare(args)[0] === 'rev-parse' ? 'abc1234\n' : ''),
    );
    const { ui } = connect(git);
    expect(await ui.request('git.deleteTag', { path: '/w', name: 'v1' })).toEqual({
      hash: 'abc1234',
      remotes: 0,
    });
    // On the remotes, those that have it (none, here).
    expect(
      await ui.request('git.deleteRemoteTag', { path: '/w', name: 'v1', hash: 'abc1234' }),
    ).toEqual({ deleted: [], failed: [] });
    expect(git).toHaveBeenCalledWith('/w', ['tag', '--delete', '--', 'v1']);
    // Pushed, as the branches popup's Push to: with the remote commands' git, which asks.
    expect(await ui.request('git.pushTag', { path: '/w', name: 'v1', remote: 'origin' })).toBe(
      true,
    );
    const pushed = git.mock.calls.find(([, args]) => bare(args)[0] === 'push');
    expect(bare(pushed?.[1] ?? [])).toEqual([
      'push',
      '--porcelain',
      '--end-of-options',
      'origin',
      'refs/tags/v1:refs/tags/v1',
    ]);
    expect(pushed?.[2]).toMatchObject({
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: expect.any(String) as string,
    });
    expect(await ui.request('git.restoreTag', { path: '/w', name: 'v1', hash: 'abc1234' })).toBe(
      null,
    );
    expect(git).toHaveBeenCalledWith('/w', ['tag', '--', 'v1', 'abc1234']);
    await expect(ui.request('git.restoreTag', { path: '/w', name: 'v1' })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
  });

  it('resets HEAD, as asked', async () => {
    const git = vi.fn<Git>(() => Promise.resolve(''));
    const { ui } = connect(git);
    const asked = () => git.mock.calls.map(([, args]) => bare(args).join(' '));
    expect(await ui.request('git.reset', { path: '/w', mode: 'hard', commit: 'HEAD~1' })).toBe(
      null,
    );
    expect(await ui.request('git.reset', { path: '/w', mode: 'soft' })).toBe(null);
    // The Log's Keep.
    expect(await ui.request('git.reset', { path: '/w', mode: 'keep', commit: 'abc' })).toBe(null);
    expect(asked()).toEqual(
      expect.arrayContaining(['reset --hard HEAD~1 --', 'reset --soft --', 'reset --keep abc --']),
    );
    await expect(ui.request('git.reset', { path: '/w', mode: 'merge' })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
  });

  it('checks out, makes, renames, deletes, restores, merges and rebases branches, as asked', async () => {
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      Promise.resolve(bare(args)[0] === 'rev-parse' ? 'abc\n' : ''),
    );
    const { ui } = connect(git);
    const asked = () => git.mock.calls.map(([, args]) => bare(args).join(' '));
    expect(await ui.request('git.checkout', { path: '/w', branch: 'side' })).toBe(null);
    expect(await ui.request('git.checkout', { path: '/w', branch: 'origin/x', remote: true })).toBe(
      null,
    );
    expect(await ui.request('git.checkoutRevision', { path: '/w', reference: 'v1' })).toBe(null);
    // Commits of its own: none counted here.
    expect(
      await ui.request('git.hasCommitsNotIn', { path: '/w', branch: 'x', of: 'origin/x' }),
    ).toBe(false);
    expect(git).toHaveBeenCalledWith('/w', [
      'rev-list',
      '--count',
      'refs/remotes/origin/x..refs/heads/x',
    ]);
    // Force Checkout, and Smart Checkout, which says whether the changes went back (none here).
    expect(await ui.request('git.checkout', { path: '/w', branch: 'side', force: true })).toBe(
      null,
    );
    expect(asked()).toContain('checkout -f side --');
    expect(await ui.request('git.checkout', { path: '/w', branch: 'side', save: 'stash' })).toEqual(
      { restored: true },
    );
    expect(
      await ui.request('git.checkout', { path: '/w', branch: 'side', save: 'shelve' }),
    ).toEqual({ restored: true });
    // The same for a tag or revision, and a new branch checked out.
    expect(
      await ui.request('git.checkoutRevision', { path: '/w', reference: 'v1', force: true }),
    ).toBe(null);
    expect(
      await ui.request('git.createBranch', { path: '/w', name: 'n', checkout: true, force: true }),
    ).toBe(null);
    expect(asked()).toEqual(
      expect.arrayContaining(['checkout -f --detach v1 --', 'checkout -f -b n HEAD']),
    );
    expect(
      await ui.request('git.createBranch', {
        path: '/w',
        name: 'n',
        checkout: true,
        save: 'stash',
      }),
    ).toEqual({ restored: true });
    // Show Diff with Working Tree's Get from Branch.
    expect(
      await ui.request('git.getFrom', { path: '/w', ref: 'side', checkout: ['a'], remove: ['b'] }),
    ).toBe(null);
    expect(asked()).toEqual(
      expect.arrayContaining(['rm -q -f -- b', 'restore --source=side --staged --worktree -- a']),
    );
    await expect(
      ui.request('git.getFrom', { path: '/w', ref: 'side', checkout: 'a', remove: [] }),
    ).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
      message: 'checkout must be a list of paths',
    });
    expect(await ui.request('git.createBranch', { path: '/w', name: 'n' })).toBe(null);
    expect(
      await ui.request('git.createBranch', {
        path: '/w',
        name: 'm',
        from: 'side',
        checkout: true,
        overwrite: true,
      }),
    ).toBe(null);
    expect(await ui.request('git.renameBranch', { path: '/w', from: 'n', to: 'o' })).toBe(null);
    expect(await ui.request('git.deleteBranch', { path: '/w', name: 'o' })).toEqual({
      hash: 'abc',
      unmerged: false,
    });
    expect(await ui.request('git.restoreBranch', { path: '/w', name: 'o', hash: 'abc' })).toBe(
      null,
    );
    expect(await ui.request('git.deleteRemoteBranch', { path: '/w', name: 'origin/x' })).toBe(null);
    for (const name of ['x', 'origin/', '/x']) {
      await expect(
        ui.request('git.deleteRemoteBranch', { path: '/w', name }),
      ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    }
    expect(await ui.request('git.mergeBranch', { path: '/w', branch: 'side' })).toBe('upToDate');
    expect(await ui.request('git.rebaseOnto', { path: '/w', onto: 'side' })).toBe('upToDate');
    expect(
      await ui.request('git.rebase', {
        path: '/w',
        options: ['--update-refs'],
        onto: 'main',
        upstream: 'old',
        branch: 'side',
      }),
    ).toBe('upToDate');
    expect(await ui.request('git.rebase', { path: '/w', upstream: '' })).toBe('upToDate');
    await expect(
      ui.request('git.rebase', { path: '/w', options: ['--interactive'] }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    expect(asked()).toEqual(
      expect.arrayContaining([
        'checkout side --',
        'checkout --track origin/x',
        'checkout --detach v1 --',
        'branch n HEAD',
        'checkout -B m side',
        'branch --move n o',
        'branch --delete o',
        'branch o abc',
        'push --end-of-options origin :refs/heads/x',
        'merge --no-edit side',
        'rebase --autostash side',
        'rebase --autostash --update-refs --onto main old side',
        'rebase --autostash --root',
      ]),
    );
    await expect(ui.request('git.checkout', { path: '/w' })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
  });

  it('says what a push would send, and pushes, where it’s told', async () => {
    // No branch checked out: there's nothing to push.
    const git = vi.fn((_cwd: string, args: readonly string[]) =>
      bare(args)[0] === 'symbolic-ref'
        ? Promise.reject(new Error('detached'))
        : Promise.resolve(bare(args)[0] === 'remote' ? 'origin\n' : ''),
    );
    const { ui } = connect(git);
    expect(await ui.request('git.outgoing', { path: '/w' })).toEqual({
      branch: undefined,
      remote: undefined,
      target: undefined,
      isNew: false,
      commits: [],
      remotes: ['origin'],
      upstream: undefined,
    });
    await expect(
      ui.request('git.push', { path: '/w', remote: 'origin', target: 't', setUpstream: true }),
    ).rejects.toMatchObject({
      code: ErrorCodes.InternalError,
      message: 'No branch is checked out',
    });
    await expect(ui.request('git.push', {})).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
    // Up to a commit: nothing either, with no branch; a hash only.
    expect(await ui.request('git.outgoing', { path: '/w', upTo: 'abc1234' })).toMatchObject({
      commits: [],
    });
    for (const upTo of ['HEAD', 7]) {
      await expect(ui.request('git.outgoing', { path: '/w', upTo })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
        message: 'upTo must be a commit hash',
      });
    }
    // Another branch than the one checked out: by its name, which can't be an option.
    for (const source of ['-f', 7]) {
      await expect(ui.request('git.outgoing', { path: '/w', source })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
        message: 'source must be a branch name',
      });
    }
    expect(await ui.request('git.outgoing', { path: '/w', source: 'feature' })).toMatchObject({
      branch: 'feature',
    });
    expect(git).toHaveBeenCalledWith(
      '/w',
      expect.arrayContaining(['for-each-ref', 'refs/heads/feature']),
    );
    // A branch: where it's told.
    git.mockImplementation((_cwd: string, args: readonly string[]) =>
      Promise.resolve(
        bare(args)[0] === 'remote' ? 'origin\n' : bare(args)[0] === 'symbolic-ref' ? 'main\n' : '',
      ),
    );
    expect(
      await ui.request('git.outgoing', { path: '/w', remote: 'origin', target: 'review' }),
    ).toMatchObject({ remote: 'origin', target: 'review', isNew: true });
    expect(await ui.request('git.push', { path: '/w' })).toMatchObject({ target: 'main' });
    expect(git).toHaveBeenCalledWith(
      '/w',
      [
        ...HELPERLESS,
        'push',
        '--porcelain',
        '--set-upstream',
        '--end-of-options',
        'origin',
        'HEAD:refs/heads/main',
      ],
      ASKING,
    );
    await ui.request('git.push', { path: '/w', remote: 'origin', target: 'main', tags: 'follow' });
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      [
        ...HELPERLESS,
        'push',
        '--porcelain',
        '--set-upstream',
        '--follow-tags',
        '--end-of-options',
        'origin',
        'HEAD:refs/heads/main',
      ],
      ASKING,
    );
    await expect(
      ui.request('git.push', { path: '/w', remote: 'origin', target: 'main', tags: 'some' }),
    ).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
      message: 'tags must be all or follow',
    });
    // A force push, expecting the remote's branch where it's told, else where it was fetched.
    await ui.request('git.push', {
      path: '/w',
      remote: 'origin',
      target: 'main',
      force: true,
      lease: 'abc',
    });
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      [
        ...HELPERLESS,
        'push',
        '--porcelain',
        '--set-upstream',
        '--force-with-lease=refs/heads/main:abc',
        '--end-of-options',
        'origin',
        'HEAD:refs/heads/main',
      ],
      ASKING,
    );
    await ui.request('git.push', { path: '/w', remote: 'origin', target: 'main', force: true });
    expect(git.mock.lastCall?.[1]).toContain('--force-with-lease=refs/heads/main:');
    // Failing: the refs it refused, from its output, before its words; else its words alone.
    for (const [error, message] of [
      [
        new GitError(
          'error: failed to push',
          'To r\n!\tHEAD:refs/heads/main\t[rejected] (fetch first)\nDone\n',
        ),
        '!\tHEAD:refs/heads/main\t[rejected] (fetch first)\nerror: failed to push',
      ],
      [new GitError('fatal: no access', ''), 'fatal: no access'],
      [new Error('spawn git ENOENT'), 'spawn git ENOENT'],
    ] as const) {
      git.mockImplementation((_cwd: string, args: readonly string[]) =>
        bare(args)[0] === 'push'
          ? Promise.reject(error)
          : Promise.resolve(
              bare(args)[0] === 'remote'
                ? 'origin\n'
                : bare(args)[0] === 'symbolic-ref'
                  ? 'main\n'
                  : '',
            ),
      );
      await expect(ui.request('git.push', { path: '/w' })).rejects.toMatchObject({ message });
    }
  });

  it('checks, adds, lists, changes and removes remotes, fetched when asked', async () => {
    const git = vi.fn<Git>(() => Promise.resolve(''));
    const { ui } = connect(git);
    await ui.request('git.checkRemote', { path: '/w', url: 'u' });
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      [...HELPERLESS, 'ls-remote', '--heads', '--end-of-options', 'u'],
      ASKING,
    );
    await ui.request('git.addRemote', { path: '/w', name: 'n', url: 'u' });
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      [...HELPERLESS, 'remote', 'add', '--end-of-options', 'n', 'u'],
      ASKING,
    );
    await ui.request('git.addRemote', { path: '/w', name: 'f', url: 'u', fetch: true });
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      [...HELPERLESS, 'fetch', '--quiet', '--end-of-options', 'f'],
      ASKING,
    );
    await ui.request('git.removeRemote', { path: '/w', name: 'n' });
    expect(git).toHaveBeenLastCalledWith('/w', ['remote', 'remove', '--end-of-options', 'n']);
    await ui.request('git.changeRemote', {
      path: '/w',
      fromName: 'n',
      fromUrl: 'u',
      name: 'n',
      url: 'v',
      fetch: true,
    });
    expect(git).toHaveBeenCalledWith(
      '/w',
      [...HELPERLESS, 'remote', 'set-url', '--end-of-options', 'n', 'v'],
      ASKING,
    );
    expect(git).toHaveBeenLastCalledWith(
      '/w',
      [...HELPERLESS, 'fetch', '--quiet', '--end-of-options', 'n'],
      ASKING,
    );
    git.mockImplementation((_cwd: string, args: readonly string[]) =>
      Promise.resolve(args[0] === 'remote' && args.length === 1 ? 'origin\n' : 'u\n'),
    );
    expect(await ui.request('git.remotes', { path: '/w' })).toEqual([{ name: 'origin', url: 'u' }]);
    for (const [method, params] of [
      ['git.checkRemote', { path: '/w' }],
      ['git.addRemote', { path: '/w', url: 'u' }],
      ['git.changeRemote', { path: '/w', name: 'n', url: 'u' }],
    ] as const) {
      await expect(ui.request(method, params)).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });
});

describe('files', () => {
  it('reads a file, refusing a binary one with its reason', async () => {
    const { ui } = connect();
    const read = (await ui.request('fs.read', { path: import.meta.filename })) as { text: string };
    expect(read.text).toContain('reads a file');
    const dir = mkdtempSync(join(tmpdir(), 'cerebro-read-'));
    writeFileSync(join(dir, 'b.bin'), new Uint8Array([0, 1]));
    await expect(ui.request('fs.read', { path: join(dir, 'b.bin') })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
      data: { reason: 'binary' },
    });
    await expect(ui.request('fs.read', { path: join(dir, 'none') })).rejects.toMatchObject({
      code: ErrorCodes.InternalError,
    });
    // An image's bytes, in base64.
    const bytes = { path: join(dir, 'b.bin') };
    const first = (await ui.request('fs.readBytes', bytes)) as { data: string; stamp: string };
    expect(first.data).toBe('AAE=');
    // Asked again: nothing until it's written.
    expect(await ui.request('fs.readBytes', { ...bytes, unless: first.stamp })).toBeNull();
    writeFileSync(bytes.path, new Uint8Array([0, 1, 2]));
    expect(await ui.request('fs.readBytes', { ...bytes, unless: first.stamp })).toMatchObject({
      data: 'AAEC',
    });
    await expect(ui.request('fs.readBytes', { path: join(dir, 'none') })).rejects.toMatchObject({
      code: ErrorCodes.InternalError,
    });
    expect(await ui.request('fs.exists', { path: join(dir, 'b.bin') })).toBe(true);
    expect(await ui.request('fs.kind', { path: join(dir, 'b.bin') })).toBe('file');
    expect(await ui.request('fs.kind', { path: dir })).toBe('folder');
    expect(await ui.request('fs.kind', { path: join(dir, 'none') })).toBeNull();
    const none = { path: join(dir, 'none'), lines: [0] };
    expect(await ui.request('fs.lines', { files: [none] })).toEqual([['']]);
    for (const files of [undefined, [{ path: 1, lines: [0] }], [{ ...none, lines: ['0'] }]]) {
      await expect(ui.request('fs.lines', { files })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    expect(await ui.request('fs.exists', { path: join(dir, 'none') })).toBe(false);
    expect(await ui.request('npm.lacking', { path: dir })).toBeNull();
    writeFileSync(join(dir, '.editorconfig'), 'root = true\n[*.bin]\nindent_size = 2\n');
    expect(await ui.request('editorconfig.of', { path: join(dir, 'b.bin') })).toEqual({
      file: join(dir, '.editorconfig'),
      indentSize: 2,
    });
    await ui.request('fs.create', { path: join(dir, 'new', 'n.ts') });
    await ui.request('fs.create', { path: join(dir, 'folder'), directory: true });
    await ui.request('fs.rename', { path: join(dir, 'folder'), to: join(dir, 'renamed') });
    await ui.request('fs.rename', { path: join(dir, 'renamed'), to: join(dir, 'folder') });
    await ui.request('fs.create', { path: join(dir, 'over.ts') });
    await ui.request('fs.create', { path: join(dir, 'under.ts') });
    await ui.request('fs.rename', {
      path: join(dir, 'over.ts'),
      to: join(dir, 'under.ts'),
      over: true,
    });
    expect(await ui.request('fs.exists', { path: join(dir, 'over.ts') })).toBe(false);
    await ui.request('fs.copy', { path: join(dir, 'new', 'n.ts'), to: join(dir, 'copied.ts') });
    await ui.request('fs.copy', {
      path: join(dir, 'new', 'n.ts'),
      to: join(dir, 'copied.ts'),
      over: true,
    });
    await expect(
      ui.request('fs.copy', { path: join(dir, 'new', 'n.ts'), to: join(dir, 'copied.ts') }),
    ).rejects.toThrow('EEXIST');
    expect(await ui.request('fs.list', { path: dir })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'folder', kind: 'directory' }),
        expect.objectContaining({ name: 'new', kind: 'directory' }),
        expect.objectContaining({ name: 'copied.ts', kind: 'file' }),
      ]),
    );
    expect(await ui.request('fs.read', { path: join(dir, 'new', 'n.ts') })).toMatchObject({
      text: '',
    });
    rmSync(dir, { recursive: true });
  });

  it('records the Local History after a save under way, not while it writes', async () => {
    // Git reading a file while it's written over fails on Windows ("mmap failed", measured).
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-host-during-')));
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    const git = vi.fn<Git>(runGit);
    const { ui } = connect(git);
    const file = join(dir, 'a.txt');
    writeFileSync(file, 'first');
    await Promise.all([
      ui.request('fs.write', { path: file, text: 'saved' }),
      ui.request('history.record', { path: dir }),
    ]);
    // The save's record finds its worktree first.
    expect(git.mock.calls[0]?.[1]).toEqual(['rev-parse', '--show-toplevel']);
    rmSync(dir, { recursive: true });
  });

  it('saves a file that exists, all of it, refusing to make one', async () => {
    const { ui } = connect();
    const dir = mkdtempSync(join(tmpdir(), 'cerebro-write-'));
    const file = join(dir, 'a.ts');
    writeFileSync(file, 'a longer text than what replaces it');
    expect(await ui.request('fs.write', { path: file, text: 'short' })).toBeNull();
    expect(readFileSync(file, 'utf8')).toBe('short');
    await expect(
      ui.request('fs.write', { path: join(dir, 'none'), text: '' }),
    ).rejects.toMatchObject({
      code: ErrorCodes.InternalError,
    });
    expect(existsSync(join(dir, 'none'))).toBe(false);
    for (const params of [{ path: file }, { path: file, text: 3 }, { text: 'x' }]) {
      await expect(ui.request('fs.write', params)).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    rmSync(dir, { recursive: true });
  });

  it('searches a folder’s files, refusing a bad pattern', async () => {
    const { ui } = connect();
    const found = (await ui.request('search.text', {
      path: import.meta.dirname,
      query: 'searches a folder’s files',
      matchCase: true,
      words: false,
      regex: false,
    })) as { matches: { path: string }[] };
    // This test's name and its query.
    expect(found.matches.map((m) => m.path.split('/').at(-1))).toEqual([
      'host.test.ts',
      'host.test.ts',
    ]);
    await expect(
      ui.request('search.text', { path: import.meta.dirname, query: '(', regex: true }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    // The files with a TODO's words: this one, for the next line's.
    const todos = (await ui.request('search.todos', {
      path: import.meta.dirname,
      words: ['TODO'],
    })) as {
      files: { path: string }[];
    };
    expect(todos.files.map((f) => f.path.split('/').at(-1))).toContain('host.test.ts');
    for (const words of [undefined, ['']]) {
      await expect(
        ui.request('search.todos', { path: import.meta.dirname, words }),
      ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    }
    // Only the files the masks keep.
    const masked = (await ui.request('search.text', {
      path: import.meta.dirname,
      // Not written whole, or this line would be found too.
      query: ['searches a', 'folder’s files'].join(' '),
      matchCase: true,
      masks: ['*.ts', '!host.*'],
    })) as { matches: unknown[] };
    expect(masked.matches).toEqual([]);
    await expect(
      ui.request('search.text', { path: import.meta.dirname, query: 'x', masks: [1] }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    await expect(
      ui.request('search.text', { path: import.meta.dirname, query: 'x', masks: '*.ts' }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    // Replacements, and a limit, when asked.
    const replacing = (await ui.request('search.text', {
      path: import.meta.dirname,
      query: ['searches a', 'folder’s files'].join(' '),
      matchCase: true,
      replace: 'X',
      limit: 1,
    })) as { matches: { replacements: string[] }[]; limited: boolean };
    expect(replacing.matches.map((m) => m.replacements)).toEqual([['X']]);
    expect(replacing.limited).toBe(true);
    for (const bad of [{ replace: 1 }, { limit: 0 }, { limit: 1.5 }]) {
      await expect(
        ui.request('search.text', { path: import.meta.dirname, query: 'x', ...bad }),
      ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    }
    // A Directory typed that isn't there: said so, as a bad query.
    await expect(
      ui.request('search.text', { path: join(import.meta.dirname, 'none'), query: 'x' }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams, message: /No such folder/ });
    // ripgrep that can't start: the host's own failure.
    const broken = connect(undefined, undefined, undefined, join(import.meta.dirname, 'no-rg')).ui;
    await expect(
      broken.request('search.text', { path: import.meta.dirname, query: 'x' }),
    ).rejects.toMatchObject({ code: ErrorCodes.InternalError });
  });

  it('resets with local changes in the way saved and put back (Smart Reset), with real git', async () => {
    const { ui } = connect(vi.fn(runGit));
    const repo = mkdtempSync(join(tmpdir(), 'cerebro-host-smart-reset-'));
    const run = (...args: string[]) =>
      execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
    const file = join(repo, 'five.txt');
    run('init', '-q', '-b', 'main');
    run('config', 'core.autocrlf', 'false');
    run('config', 'user.name', 't');
    run('config', 'user.email', 't@t');
    writeFileSync(file, 'a\nb\nc\nd\ne\n');
    run('add', '.');
    run('commit', '-qm', 'first');
    writeFileSync(file, 'a\nb\nc\nd\nE\n');
    run('commit', '-qam', 'second');
    const [first, second] = [run('rev-parse', 'HEAD~1'), run('rev-parse', 'HEAD')];
    writeFileSync(file, 'A\nb\nc\nd\nE\n');
    const keep = { path: repo, mode: 'keep', commit: first };
    // What the page tells it by, and nothing's changed.
    await expect(ui.request('git.reset', keep)).rejects.toThrow("Entry 'five.txt' not uptodate");
    expect(run('rev-parse', 'HEAD')).toBe(second);
    expect(await ui.request('git.reset', { ...keep, save: 'stash' })).toEqual({ restored: true });
    expect(run('rev-parse', 'HEAD')).toBe(first);
    expect(readFileSync(file, 'utf8')).toBe('A\nb\nc\nd\ne\n');
    expect(run('stash', 'list')).toBe('');
  });

  it('merges with local changes in the way saved and put back (Smart Merge), with real git', async () => {
    const { ui } = connect(vi.fn(runGit));
    const repo = mkdtempSync(join(tmpdir(), 'cerebro-host-smart-merge-'));
    const run = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: repo,
        encoding: 'utf8',
      });
    const read = () => readFileSync(join(repo, 'five.txt'), 'utf8');
    run('init', '-q', '-b', 'main');
    run('config', 'core.autocrlf', 'false');
    // The merge the host commits needs an identity: CI's runners have none (measured).
    run('config', 'user.name', 't');
    run('config', 'user.email', 't@t');
    writeFileSync(join(repo, 'five.txt'), 'a\nb\nc\nd\ne\n');
    writeFileSync(join(repo, 'other.txt'), 'o\n');
    run('add', '.');
    run('commit', '-qm', 'first');
    // feature changes five's last line, and other.txt as main does: a conflict there.
    run('checkout', '-q', '-b', 'feature');
    writeFileSync(join(repo, 'five.txt'), 'a\nb\nc\nd\nE\n');
    run('commit', '-qam', 'feature');
    run('checkout', '-q', '-b', 'clash');
    writeFileSync(join(repo, 'other.txt'), 'feature\n');
    run('commit', '-qam', 'clash');
    run('checkout', '-q', 'main');
    writeFileSync(join(repo, 'other.txt'), 'main\n');
    run('commit', '-qam', 'main');
    // Nothing to save: merged, nothing saved.
    run('branch', 'side', 'HEAD~1');
    expect(
      await ui.request('git.mergeBranch', { path: repo, branch: 'side', save: 'stash' }),
    ).toEqual({ result: 'upToDate', restored: true });
    // In the way: git's error, then saved and put back.
    writeFileSync(join(repo, 'five.txt'), 'A\nb\nc\nd\ne\n');
    await expect(ui.request('git.mergeBranch', { path: repo, branch: 'feature' })).rejects.toThrow(
      /would be overwritten by merge:\n\tfive\.txt/,
    );
    expect(
      await ui.request('git.mergeBranch', { path: repo, branch: 'feature', save: 'stash' }),
    ).toEqual({ result: 'done', restored: true });
    expect(read()).toBe('A\nb\nc\nd\nE\n');
    // At conflicts: kept saved, given back, and put back once the merge is committed.
    const smart = (await ui.request('git.mergeBranch', {
      path: repo,
      branch: 'clash',
      save: 'stash',
    })) as { result: string; saved: unknown };
    expect(smart).toEqual({ result: 'conflicts', saved: { how: 'stash' } });
    expect(read()).toBe('a\nb\nc\nd\nE\n');
    writeFileSync(join(repo, 'other.txt'), 'both\n');
    run('commit', '-qam', 'merged');
    expect(await ui.request('git.restoreSaved', { path: repo, saved: smart.saved })).toBe(true);
    expect(read()).toBe('A\nb\nc\nd\nE\n');
    // A merge that fails: put back, git's words; nothing saved, the same.
    await expect(
      ui.request('git.mergeBranch', { path: repo, branch: 'nowhere', save: 'stash' }),
    ).rejects.toThrow(/nowhere/);
    expect(read()).toBe('A\nb\nc\nd\nE\n');
    run('stash', '-q');
    await expect(
      ui.request('git.mergeBranch', { path: repo, branch: 'nowhere', save: 'stash' }),
    ).rejects.toThrow(/nowhere/);
    await expect(
      ui.request('git.restoreSaved', { path: repo, saved: { how: 'shelve' } }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    rmSync(repo, { recursive: true, force: true });
  });

  it('lists a folder', async () => {
    const { ui } = connect();
    const entries = (await ui.request('fs.list', { path: import.meta.dirname })) as {
      name: string;
    }[];
    expect(entries.map((e) => e.name)).toContain('host.test.ts');
    // This repository ignores nothing in its tests' folder.
    expect(entries.some((e) => 'ignored' in e)).toBe(false);
    // A repository that ignores some, with real git: they say so.
    const real = connect(vi.fn(runGit)).ui;
    const repo = mkdtempSync(join(tmpdir(), 'cerebro-host-ignored-'));
    execFileSync('git', ['init', '-q', repo]);
    writeFileSync(join(repo, '.gitignore'), '*.log\n');
    writeFileSync(join(repo, 'debug.log'), '');
    writeFileSync(join(repo, 'kept.ts'), '');
    expect(await real.request('fs.list', { path: repo })).toEqual([
      expect.objectContaining({ name: '.gitignore' }),
      expect.objectContaining({ name: 'debug.log', ignored: true }),
      { name: 'kept.ts', path: `${repo.replaceAll('\\', '/')}/kept.ts`, kind: 'file' },
    ]);
    // Their sizes and times, asked for.
    expect(await real.request('fs.list', { path: repo, details: true })).toContainEqual(
      expect.objectContaining({ name: 'kept.ts', size: 0, modified: expect.any(Number) as number }),
    );
    await expect(ui.request('fs.list', {})).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
  });
});

describe('scratch files', () => {
  const serving = (scratches?: string) => {
    // eslint-disable-next-line prefer-const -- the two refer to each other
    let host: Connection;
    const ui = new Connection((line) => {
      host.receive(line);
    });
    host = new Connection((line) => {
      ui.receive(line);
    });
    serveOn(host, { repo: '/r', ...(scratches === undefined ? {} : { scratches }) });
    return ui;
  };

  it('keeps them in the app’s folder, made when asked for, each new one named as IntelliJ’s', async () => {
    const folder = join(mkdtempSync(join(tmpdir(), 'cerebro-scratches-')), 'scratches');
    const ui = serving(folder);
    expect(await ui.request('scratches.folder')).toBe(folder);
    expect(statSync(folder).isDirectory()).toBe(true);
    expect(await ui.request('scratches.create', { extension: 'ts' })).toBe(`${folder}/scratch.ts`);
    expect(await ui.request('scratches.create', { extension: 'md' })).toBe(
      `${folder}/scratch_1.md`,
    );
    const selected = await ui.request('scratches.create', { extension: 'ts', text: 'a();\n' });
    expect(selected).toBe(`${folder}/scratch_2.ts`);
    expect(readFileSync(selected as string, 'utf8')).toBe('a();\n');
    await expect(ui.request('scratches.create', {})).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
    await expect(
      ui.request('scratches.create', { extension: 'ts', text: 1 }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
  });

  it('has none without a folder for them', async () => {
    const ui = serving();
    expect(await ui.request('scratches.folder')).toBeNull();
    await expect(ui.request('scratches.create', { extension: 'ts' })).rejects.toMatchObject({
      message: 'No folder for scratch files',
    });
  });
});

describe('serve', () => {
  it('speaks one message per line over streams, and closes when the input ends', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    output.setEncoding('utf8');
    const { connection, stop } = serve(input, output, { repo: '/r' });
    input.write('{"jsonrpc":"2.0","id":1,"me');
    input.write('thod":"host.ping"}\n');
    const line = await new Promise<string>((resolve) => output.once('data', resolve));
    expect(JSON.parse(line)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: { version: PROTOCOL_VERSION },
    });
    expect(line.endsWith('\n')).toBe(true);
    input.end();
    await new Promise((resolve) => setTimeout(resolve));
    await expect(connection.request('x')).rejects.toMatchObject({
      code: ErrorCodes.ConnectionClosed,
    });
    // Stopped once, however often it's told.
    expect(stop()).toBe(stop());
    await stop();
  });

  it('stops regardless once what’s under way takes too long', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-stop-')));
    // A git that hangs: the save's record never ends.
    const git = vi.fn(() => new Promise<string>(() => undefined));
    const { ui, stop } = connect(git);
    writeFileSync(join(dir, 'a.txt'), 'before');
    await ui.request('fs.write', { path: join(dir, 'a.txt'), text: 'saved' });
    vi.useFakeTimers();
    const stopped = vi.fn();
    void stop().then(stopped);
    await vi.advanceTimersByTimeAsync(STOP_WITHIN - 1);
    expect(stopped).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(stopped).toHaveBeenCalled();
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('terminals', () => {
  function fake() {
    let output: (data: string) => void = () => undefined;
    const pty = {
      onData: (listener: (data: string) => void) => (output = listener),
      onExit: vi.fn(),
      write: vi.fn(),
      resize: vi.fn(),
      kill: vi.fn(),
    };
    return {
      pty,
      output: (data: string) => {
        output(data);
      },
    };
  }

  it('opens, writes, resizes and closes, the output arriving as notifications', async () => {
    const { pty, output } = fake();
    const spawn = vi.fn(() => pty);
    const { ui, stop } = connect(undefined, spawn);
    const data = vi.fn();
    ui.onNotification('terminal.data', data);
    expect(
      await ui.request('terminal.open', {
        key: 'agent:/w',
        cwd: '/w',
        command: 'claude',
        args: ['--continue', 1],
        cols: 100.6,
        rows: 30,
      }),
    ).toEqual({ id: 1, buffer: '', end: 0 });
    expect(spawn).toHaveBeenCalledWith(
      'claude',
      ['--continue', '1'],
      expect.objectContaining({ cwd: '/w', cols: 100, rows: 30 }),
    );
    output('hello');
    await vi.waitFor(() => {
      expect(data).toHaveBeenCalledWith({ id: 1, data: 'hello', at: 0 });
    });
    await ui.request('terminal.write', { id: 1, data: 'x' });
    expect(pty.write).toHaveBeenCalledWith('x');
    // A size that isn't one is the default.
    await ui.request('terminal.resize', { id: 1, cols: 0, rows: 'big' });
    expect(pty.resize).toHaveBeenCalledWith(80, 24);
    await ui.request('terminal.close', { id: 1 });
    expect(pty.kill).toHaveBeenCalledTimes(1);
    // Another program is run as it's named.
    await ui.request('terminal.open', { key: 'p', cwd: '/w', command: 'python3' });
    expect(spawn).toHaveBeenLastCalledWith('python3', [], expect.anything());
    await ui.request('terminal.close', { id: 2 });
    expect(pty.kill).toHaveBeenCalledTimes(2);
    await ui.request('terminal.open', { key: 'k', cwd: '/w' });
    expect(spawn).toHaveBeenLastCalledWith(
      expect.any(String),
      [],
      expect.objectContaining({ cols: 80, rows: 24 }),
    );
    // Ending the connection ends its terminals.
    await stop();
    expect(pty.kill).toHaveBeenCalledTimes(3);
  });

  it('runs an agent with Cerebro’s hooks, telling the UI its status', async () => {
    const { pty, output } = fake();
    const spawn = vi.fn(() => pty);
    // eslint-disable-next-line prefer-const -- the two refer to each other
    let host: Connection;
    const ui = new Connection((line) => {
      host.receive(line);
    });
    host = new Connection((line) => {
      ui.receive(line);
    });
    const versions = vi.fn(() => Promise.resolve('2.1.356'));
    const stop = serveOn(host, {
      repo: '/r',
      pty: spawn,
      hookCommand: 'hook-client',
      claudeVersion: versions,
    });
    await ui.request('terminal.open', {
      key: 'claude:/w',
      cwd: '/w',
      command: 'claude',
      args: ['--resume', 's'],
      agent: true,
    });
    const [, args, options] = spawn.mock.calls[0] as unknown as [
      string,
      string[],
      { env: Record<string, string> },
    ];
    expect(args.slice(0, 2)).toEqual(['--settings', hookSettings('hook-client', '2.1.356')]);
    expect(args.slice(2)).toEqual(['--resume', 's']);
    expect(options.env['CEREBRO_AGENT_KEY']).toBe('claude:/w');
    const told = vi.fn();
    ui.onNotification('sessions.changed', told);
    // A title before it asks anything answers nothing.
    output('\x1b]0;✳ Claude Code\x07\x1b]0;◐ Claude Code\x07');
    await sendHook(options.env['CEREBRO_HOOK_SOCKET'] as string, {
      key: 'claude:/w',
      event: 'PermissionRequest',
      input: { session_id: 's', cwd: '/w', tool_name: 'Bash', tool_input: { command: 'npm test' } },
    });
    const asked = { id: 's', state: 'waiting', last: { tool: 'Bash', text: 'npm test' } };
    await vi.waitFor(() => {
      expect(told.mock.calls).toEqual([[expect.objectContaining(asked)]]);
    });
    // Its title tells the answer.
    output('\x1b]0;✳ Claude Code\x07');
    output('\x1b]0;◐ Claude Code\x07');
    await vi.waitFor(() => {
      expect(told).toHaveBeenLastCalledWith(
        expect.objectContaining({ ...asked, state: 'working' }),
      );
    });
    // An agent without arguments of its own.
    await ui.request('terminal.open', { key: 'claude:/v', cwd: '/v', agent: true });
    expect((spawn.mock.calls[1] as unknown as [string, string[]])[1]).toHaveLength(2);
    // Asked once.
    expect(versions).toHaveBeenCalledTimes(1);
    await stop();
  });

  it('has a session done when its agent’s process ends without a hook, told before its end', async () => {
    const { pty } = fake();
    const spawn = vi.fn(() => pty);
    const { ui, stop } = connect(undefined, spawn);
    const told: unknown[] = [];
    ui.onNotification('sessions.changed', (session) => {
      const { id, state, cwd } = session as { id: string; state: string; cwd: string };
      told.push({ id, state, cwd });
    });
    ui.onNotification('terminal.exit', () => told.push('terminal.exit'));
    const open = async (key: string) => {
      await ui.request('terminal.open', { key, cwd: '/w', agent: true });
      const { env } = (spawn.mock.lastCall as unknown as [string, string[], { env: object }])[2];
      const ended = pty.onExit.mock.lastCall?.[0] as (event: { exitCode: number }) => void;
      const hook = (event: string) =>
        sendHook((env as Record<string, string>)['CEREBRO_HOOK_SOCKET'] as string, {
          key,
          event,
          input: { session_id: key, cwd: '/w' },
        });
      return { hook, ended };
    };
    const asking = await open('asking');
    await asking.hook('PermissionRequest');
    asking.ended({ exitCode: 1 });
    const now = (state: string) => ({ id: 'asking', state, cwd: '/w' });
    await vi.waitFor(() => {
      expect(told).toEqual([now('waiting'), 'terminal.exit', now('done')]);
    });
    // One that said it's done, or nothing at all, has nothing more to say.
    const done = await open('done');
    await done.hook('Stop');
    told.length = 0;
    done.ended({ exitCode: 0 });
    (await open('silent')).ended({ exitCode: 1 });
    await ui.request('sessions.list');
    expect(told).toEqual(['terminal.exit', 'terminal.exit']);
    await stop();
  });

  it('gives a session’s prompts, from the transcript its hooks tell', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'cerebro-host-prompts-'));
    const transcript = join(folder, 's.jsonl');
    writeFileSync(
      transcript,
      `${JSON.stringify({
        type: 'user',
        uuid: 'u1',
        timestamp: '2026-12-22T03:00:00.000Z',
        message: { content: 'Fix it' },
      })}\n`,
    );
    const spawn = vi.fn(() => fake().pty);
    // eslint-disable-next-line prefer-const -- the two refer to each other
    let host: Connection;
    const ui = new Connection((line) => {
      host.receive(line);
    });
    host = new Connection((line) => {
      ui.receive(line);
    });
    const stop = serveOn(host, { repo: '/r', pty: spawn, hookCommand: 'h' });
    await ui.request('terminal.open', { key: 'claude:/r', cwd: '/r', agent: true });
    const socket = (spawn.mock.calls[0] as unknown as [string, string[], { env: Env }])[2].env[
      'CEREBRO_HOOK_SOCKET'
    ] as string;
    const changed = vi.fn();
    ui.onNotification('sessions.changed', changed);
    await sendHook(socket, {
      key: 'claude:/r',
      event: 'UserPromptSubmit',
      input: { session_id: 's', cwd: '/r', prompt: 'Fix it', transcript_path: transcript },
    });
    await vi.waitFor(() => {
      expect(changed).toHaveBeenCalled();
    });
    expect(await ui.request('sessions.prompts', { id: 's' })).toEqual([
      { id: 'u1', text: 'Fix it', time: Date.parse('2026-12-22T03:00:00.000Z') },
    ]);
    const chat = (await ui.request('sessions.chat', { id: 's' })) as object;
    expect(chat).toMatchObject({
      from: 0,
      entries: [
        { kind: 'prompt', id: 'u1', text: 'Fix it', time: Date.parse('2026-12-22T03:00:00.000Z') },
      ],
    });
    // Read already: nothing new.
    expect(await ui.request('sessions.chat', { id: 's', had: chat })).toMatchObject({
      from: 1,
      entries: [],
    });
    expect(await ui.request('sessions.chat', { id: 'none' })).toBeNull();
    // Its transcript watched: a reply written after its Stop hook is told of, and a `/rename`, which
    // runs no hook, renames it here.
    const written = vi.fn();
    ui.onNotification('sessions.transcript', written);
    const title = (name: string) => {
      const entry = { type: 'custom-title', customTitle: name, sessionId: 's' };
      appendFileSync(transcript, `${JSON.stringify(entry)}\n`);
    };
    // Named by Claude Code first, which runs none either.
    appendFileSync(transcript, `${JSON.stringify({ type: 'ai-title', aiTitle: 'A fix' })}\n`);
    await vi.waitFor(() => {
      expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'A fix' }));
    });
    title('Sub-agent');
    await vi.waitFor(() => {
      expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Sub-agent' }));
    });
    // Renamed here since: that stays as Claude Code writes its own again, until it's another.
    await ui.request('sessions.rename', { id: 's', name: 'Mine' });
    written.mockClear();
    title('Sub-agent');
    await vi.waitFor(() => {
      expect(written).toHaveBeenCalledWith({ id: 's' });
    });
    const names = async () =>
      ((await ui.request('sessions.list', {})) as { name: string }[]).map((one) => one.name);
    expect(await names()).toEqual(['Mine']);
    title('Another');
    await vi.waitFor(async () => {
      expect(await names()).toEqual(['Another']);
    });
    // Its model switched: told, and nothing for one not kept.
    changed.mockClear();
    const switched = (id: string) =>
      sendHook(socket, {
        key: 'claude:/r',
        event: 'PostModelSwitch',
        input: { session_id: id, to_model: 'claude-sonnet-5-6' },
      });
    await switched('none');
    await switched('s');
    await vi.waitFor(() => {
      expect(changed.mock.calls).toEqual([
        [expect.objectContaining({ id: 's', model: 'claude-sonnet-5-6' })],
      ]);
    });
    // Its turn ended: told once what it changed is kept.
    const turned = vi.fn();
    ui.onNotification('sessions.turned', turned);
    await sendHook(socket, {
      key: 'claude:/r',
      event: 'Stop',
      input: { session_id: 's', cwd: '/r' },
    });
    await vi.waitFor(() => {
      expect(turned.mock.calls).toEqual([[{ id: 's' }]]);
    });
    await stop();
    rmSync(folder, { recursive: true, force: true });
  });

  it('finds the sessions there have been, and takes one in', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'cerebro-host-history-'));
    mkdirSync(join(folder, 'p'));
    writeFileSync(
      join(folder, 'p', 'old.jsonl'),
      JSON.stringify({
        type: 'user',
        uuid: 'p1',
        cwd: folder,
        timestamp: '2026-12-22T03:00:00.000Z',
        message: { content: 'Fix it' },
      }),
    );
    // eslint-disable-next-line prefer-const -- the two refer to each other
    let host: Connection;
    const ui = new Connection((line) => {
      host.receive(line);
    });
    host = new Connection((line) => {
      ui.receive(line);
    });
    const stop = serveOn(host, { repo: '/r', transcripts: folder });
    const changed = vi.fn();
    ui.onNotification('sessions.changed', changed);
    const old = expect.objectContaining({ id: 'old', name: 'Fix it' }) as object;
    expect(await ui.request('sessions.history', { query: '' })).toEqual([old]);
    expect(await ui.request('sessions.history', { query: 'fix' })).toEqual([
      expect.objectContaining({ said: { id: 'p1', text: 'Fix it' } }),
    ]);
    expect(await ui.request('sessions.history', { query: '', within: ['/r'] })).toEqual([]);
    await expect(ui.request('sessions.history', {})).rejects.toThrow('query must be a string');
    for (const within of ['/r', [1]]) {
      await expect(ui.request('sessions.history', { query: '', within })).rejects.toThrow(
        'within must be strings',
      );
    }
    expect(await ui.request('sessions.adopt', { id: 'none' })).toBeNull();
    expect(changed).not.toHaveBeenCalled();
    const adopted = await ui.request('sessions.adopt', { id: 'old' });
    expect(adopted).toMatchObject({ id: 'old', state: 'done' });
    expect(changed).toHaveBeenCalledWith(adopted);
    expect(await ui.request('sessions.list')).toEqual([adopted]);
    expect(await ui.request('sessions.project', { folder })).toBe(folder);
    expect(await ui.request('sessions.project', { folder: join(folder, 'gone') })).toBeNull();
    await stop();
    rmSync(folder, { recursive: true, force: true });
  });

  it('keeps the project’s sessions from their hooks, in its file, and lists them', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'cerebro-host-sessions-'));
    const spawn = vi.fn(() => fake().pty);
    // eslint-disable-next-line prefer-const -- the two refer to each other
    let host: Connection;
    const ui = new Connection((line) => {
      host.receive(line);
    });
    host = new Connection((line) => {
      ui.receive(line);
    });
    const stop = serveOn(host, { repo: '/r', pty: spawn, hookCommand: 'h', sessions: folder });
    await ui.request('terminal.open', { key: 'claude:/r', cwd: '/r', agent: true });
    const socket = (spawn.mock.calls[0] as unknown as [string, string[], { env: Env }])[2].env[
      'CEREBRO_HOOK_SOCKET'
    ] as string;
    const changed = vi.fn();
    ui.onNotification('sessions.changed', changed);
    await sendHook(socket, {
      key: 'claude:/r',
      event: 'PermissionRequest',
      input: { session_id: 's', cwd: '/r/w' },
    });
    // One not known, without a folder: no session.
    await sendHook(socket, { key: 'claude:/r', event: 'Stop', input: { session_id: 't' } });
    const session = {
      id: 's',
      name: '',
      cwd: '/r/w',
      state: 'waiting',
      time: expect.any(Number) as number,
      since: expect.any(Number) as number,
    };
    await vi.waitFor(() => {
      expect(changed).toHaveBeenCalledWith(session);
    });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(await ui.request('sessions.list', {})).toEqual([session]);
    // Its prompts: none until a hook tells its transcript; none for one not kept.
    expect(await ui.request('sessions.prompts', { id: 's' })).toEqual([]);
    expect(await ui.request('sessions.prompts', { id: 'none' })).toEqual([]);
    // Renamed, and told; one not kept, neither.
    const renamed = { ...session, name: 'Mine', given: 'Mine' };
    expect(await ui.request('sessions.rename', { id: 's', name: 'Mine' })).toEqual(renamed);
    expect(changed).toHaveBeenLastCalledWith(renamed);
    expect(await ui.request('sessions.rename', { id: 'none', name: 'x' })).toBeNull();
    expect(changed).toHaveBeenCalledTimes(2);
    // Groups: made, named, a session put in one and out, and deleted, each change told.
    const groups = vi.fn();
    ui.onNotification('groups.changed', groups);
    const group = (await ui.request('groups.add', { name: 'A' })) as { id: string; name: string };
    expect(group).toEqual({ id: expect.any(String) as string, name: 'A' });
    expect(groups).toHaveBeenLastCalledWith([group]);
    expect(await ui.request('groups.list', {})).toEqual([group]);
    await ui.request('groups.rename', { id: group.id, name: 'B' });
    expect(groups).toHaveBeenLastCalledWith([{ ...group, name: 'B' }]);
    await ui.request('groups.rename', { id: 'none', name: 'C' });
    expect(groups).toHaveBeenCalledTimes(2);
    // Moved: told; one not kept, not; a place that isn't a number, refused.
    const other = (await ui.request('groups.add', { name: 'O' })) as { id: string };
    await ui.request('groups.move', { id: other.id, index: 0 });
    expect(groups).toHaveBeenLastCalledWith([other, { ...group, name: 'B' }]);
    await ui.request('groups.move', { id: 'none', index: 0 });
    expect(groups).toHaveBeenCalledTimes(4);
    await expect(ui.request('groups.move', { id: other.id, index: 0.5 })).rejects.toThrow(
      'index must be an integer',
    );
    await expect(ui.request('groups.move', { id: other.id })).rejects.toThrow(
      'index must be an integer',
    );
    await ui.request('groups.remove', { id: other.id });
    const grouped = { ...renamed, group: group.id };
    expect(await ui.request('sessions.group', { id: 's', group: group.id })).toEqual(grouped);
    expect(changed).toHaveBeenLastCalledWith(grouped);
    expect(await ui.request('sessions.group', { id: 'later', group: group.id })).toBeNull();
    expect(changed).toHaveBeenCalledTimes(3);
    await expect(ui.request('sessions.group', { id: 's', group: 1 })).rejects.toThrow(
      'group must be a non-empty string',
    );
    await ui.request('groups.remove', { id: group.id });
    expect(groups).toHaveBeenLastCalledWith([]);
    expect(changed).toHaveBeenLastCalledWith(renamed);
    await ui.request('sessions.group', { id: 's', group: null });
    expect(changed).toHaveBeenCalledTimes(5);
    // The board's cards: kept whole, as they're given; what isn't cards, refused.
    expect(await ui.request('cards.list', {})).toEqual([]);
    const card = { id: 'c', title: 'Retry on 503', text: '', session: 's', done: 1 };
    await ui.request('cards.keep', { cards: [card] });
    expect(await ui.request('cards.list', {})).toEqual([card]);
    for (const params of [null, { cards: card }, { cards: [{ ...card, title: 1 }] }]) {
      await expect(ui.request('cards.keep', params)).rejects.toThrow('cards must be cards');
    }
    await stop();
    expect(JSON.parse(readFileSync(repoFile(folder, '/r'), 'utf8'))).toEqual({
      sessions: [renamed],
      groups: [],
      cards: [card],
    });
    rmSync(folder, { recursive: true, force: true });
  });

  it('names the sessions it kept as Claude Code has them, once it starts', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'cerebro-host-kept-'));
    const transcript = join(folder, 's.jsonl');
    writeFileSync(transcript, `${JSON.stringify({ type: 'ai-title', aiTitle: 'A fix' })}\n`);
    const kept = { name: 'Fix it', cwd: '/r', state: 'done', time: 1 };
    const file = repoFile(folder, '/r');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({
        sessions: [
          { ...kept, id: 's', transcript },
          { ...kept, id: 'untold' },
        ],
      }),
    );
    // eslint-disable-next-line prefer-const -- the two refer to each other
    let host: Connection;
    const ui = new Connection((line) => {
      host.receive(line);
    });
    host = new Connection((line) => {
      ui.receive(line);
    });
    const changed = vi.fn();
    ui.onNotification('sessions.changed', changed);
    const stop = serveOn(host, { repo: '/r', sessions: folder });
    await vi.waitFor(() => {
      expect(changed.mock.calls).toEqual([[expect.objectContaining({ id: 's', name: 'A fix' })]]);
    });
    await stop();
    rmSync(folder, { recursive: true, force: true });
  });

  it('keeps each agent turn’s snapshots, and lists the turns', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-turns-')));
    execFileSync('git', ['init', '-q', dir]);
    writeFileSync(join(dir, 'a.txt'), 'before');
    const spawn = vi.fn(() => fake().pty);
    // eslint-disable-next-line prefer-const -- the two refer to each other
    let host: Connection;
    const ui = new Connection((line) => {
      host.receive(line);
    });
    host = new Connection((line) => {
      ui.receive(line);
    });
    const stop = serveOn(host, { repo: dir, git: runGit, pty: spawn, hookCommand: 'h' });
    await ui.request('terminal.open', { key: 'claude:a', cwd: dir, agent: true });
    await ui.request('terminal.open', { key: 'claude:b', cwd: tmpdir(), agent: true });
    const socket = (spawn.mock.calls[0] as unknown as [string, string[], { env: Env }])[2].env[
      'CEREBRO_HOOK_SOCKET'
    ] as string;
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // The hook returns once the snapshot before the turn is taken.
    await sendHook(socket, {
      key: 'claude:a',
      event: 'UserPromptSubmit',
      input: { prompt: 'Change a' },
    });
    // Not an agent the host started; and one outside a repository, which can't be kept.
    await sendHook(socket, { key: 'other', event: 'UserPromptSubmit', input: {} });
    await sendHook(socket, { key: 'claude:b', event: 'UserPromptSubmit', input: {} });
    await vi.waitFor(() => {
      expect(failed).toHaveBeenCalled();
    });
    failed.mockRestore();
    writeFileSync(join(dir, 'a.txt'), 'after');
    await sendHook(socket, { key: 'claude:a', event: 'Stop', input: {} });
    const turns = await vi.waitFor(async () => {
      const listed = (await ui.request('agent.turns', { path: dir })) as Turn[];
      expect(listed).toHaveLength(1);
      return listed;
    });
    const [turn] = turns as [Turn];
    expect(turn.prompt).toBe('Change a');
    expect(
      await ui.request('git.diff', { path: dir, file: 'a.txt', from: turn.start, to: turn.end }),
    ).toEqual({
      original: 'before',
      text: 'after',
    });
    // Who wrote each line of a file, once git has it in a commit.
    const commit = ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one'];
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', commit, { cwd: dir });
    const asked = { path: dir, file: 'a.txt', text: 'after\nsince' };
    expect(await ui.request('agent.writers', asked)).toMatchObject({
      writers: [
        { turn: { prompt: 'Change a', id: turn.id } },
        { time: expect.any(Number) as number },
      ],
      lines: [0, 1],
    });
    // At the turn's snapshot before it: nobody's yet.
    expect(
      await ui.request('agent.writers', { ...asked, text: 'before', at: turn.start }),
    ).toMatchObject({ writers: [{ time: expect.any(Number) as number }], lines: [0] });
    for (const bad of [{ text: 1 }, { file: '' }, { movements: 'all' }, { at: '--x' }]) {
      await expect(ui.request('agent.writers', { ...asked, ...bad })).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it(
    'keeps a session’s turn in the worktree it enters, from its hooks’ folder',
    { timeout: 20_000 },
    async () => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-entering-')));
      const repo = join(dir, 'repo');
      const own = join(dir, 'own');
      const run = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
      execFileSync('git', ['init', '-q', repo]);
      run(
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'one',
      );
      const spawn = vi.fn(() => fake().pty);
      // eslint-disable-next-line prefer-const -- the two refer to each other
      let host: Connection;
      const ui = new Connection((line) => {
        host.receive(line);
      });
      host = new Connection((line) => {
        ui.receive(line);
      });
      const stop = serveOn(host, { repo, git: runGit, pty: spawn, hookCommand: 'h' });
      await ui.request('terminal.open', { key: 'k', cwd: repo, agent: true });
      const socket = (spawn.mock.calls[0] as unknown as [string, string[], { env: Env }])[2].env[
        'CEREBRO_HOOK_SOCKET'
      ] as string;
      const hook = (event: string, cwd: string, prompt?: string) =>
        sendHook(socket, { key: 'k', event, input: { session_id: 's', cwd, prompt } });
      await hook('UserPromptSubmit', repo, 'In a worktree');
      run('worktree', 'add', '-q', '-b', 'own', own);
      await hook('PostToolUse', own);
      writeFileSync(join(own, 'a.txt'), 'a');
      writeFileSync(join(own, 'b.txt'), 'b');
      await hook('Stop', own);
      // Several of git's commands: 55 ms, and up to 725 ms on a busy machine (measured); 1 s, the default,
      // was passed once.
      const [turn] = await vi.waitFor(async () => {
        const listed = (await ui.request('agent.turns', { path: own })) as Turn[];
        expect(listed).toHaveLength(1);
        return listed as [Turn];
      }, 15_000);
      expect(turn).toMatchObject({ prompt: 'In a worktree', session: 's' });
      expect(
        await ui.request('git.changes', { path: own, from: turn.start, to: turn.end }),
      ).toEqual([
        { path: 'a.txt', status: 'added' },
        { path: 'b.txt', status: 'added' },
      ]);
      // All it changed, as one, and a file's diff from before it, though git doesn't track it.
      writeFileSync(join(own, 'a.txt'), 'a since');
      expect(await ui.request('agent.changes', { path: own, session: 's' })).toMatchObject([
        { path: 'a.txt', status: 'added' },
        { path: 'b.txt', status: 'added' },
      ]);
      const from = `${SESSIONS}s`;
      expect(await ui.request('git.diff', { path: own, file: 'a.txt', from })).toEqual({
        original: '',
        text: 'a since',
      });
      // Rolled back: not where the file changed since, then where it didn't.
      const rollBack = (file: string) =>
        ui.request('agent.rollBack', { path: own, from: turn.start, to: turn.end, files: [file] });
      expect(await rollBack('a.txt')).toEqual(['a.txt']);
      expect(await rollBack('b.txt')).toEqual([]);
      expect(existsSync(join(own, 'a.txt'))).toBe(true);
      expect(existsSync(join(own, 'b.txt'))).toBe(false);
      await stop();
      rmSync(dir, { recursive: true, force: true });
    },
  );

  it('ends a turn on StopFailure (an API error) and SessionEnd, as on Stop', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-ends-')));
    execFileSync('git', ['init', '-q', dir]);
    writeFileSync(join(dir, 'a.txt'), 'before');
    const spawn = vi.fn(() => fake().pty);
    const { ui, stop } = (() => {
      // eslint-disable-next-line prefer-const -- the two refer to each other
      let host: Connection;
      const page = new Connection((line) => {
        host.receive(line);
      });
      host = new Connection((line) => {
        page.receive(line);
      });
      return {
        ui: page,
        stop: serveOn(host, { repo: dir, git: runGit, pty: spawn, hookCommand: 'h' }),
      };
    })();
    await ui.request('terminal.open', { key: 'claude:a', cwd: dir, agent: true });
    const socket = (spawn.mock.calls[0] as unknown as [string, string[], { env: Env }])[2].env[
      'CEREBRO_HOOK_SOCKET'
    ] as string;
    for (const [n, event] of [
      [1, 'StopFailure'],
      [2, 'SessionEnd'],
    ] as const) {
      await sendHook(socket, {
        key: 'claude:a',
        event: 'UserPromptSubmit',
        input: { prompt: event },
      });
      writeFileSync(join(dir, 'a.txt'), event);
      await sendHook(socket, { key: 'claude:a', event, input: {} });
      await vi.waitFor(async () => {
        expect(await listTurns(dir, runGit)).toHaveLength(n);
      });
    }
    expect((await listTurns(dir, runGit)).map((turn) => turn.prompt).sort()).toEqual([
      'SessionEnd',
      'StopFailure',
    ]);
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('finishes a turn’s snapshot under way before it stops', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-stop-')));
    execFileSync('git', ['init', '-q', dir]);
    writeFileSync(join(dir, 'a.txt'), 'before');
    // The turn's ref is written a moment after it's asked for.
    const git: Git = async (cwd, args, ...rest) => {
      if (args[0] === 'update-ref') await new Promise((resolve) => setTimeout(resolve, 200));
      return runGit(cwd, args, ...rest);
    };
    const spawn = vi.fn(() => fake().pty);
    const input = new PassThrough();
    const output = new PassThrough();
    output.setEncoding('utf8');
    const { stop } = serve(input, output, { repo: dir, git, pty: spawn, hookCommand: 'h' });
    const answered = new Promise((resolve) => output.once('data', resolve));
    input.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'terminal.open', params: { key: 'claude:a', cwd: dir, agent: true } })}\n`,
    );
    await answered;
    const socket = (spawn.mock.calls[0] as unknown as [string, string[], { env: Env }])[2].env[
      'CEREBRO_HOOK_SOCKET'
    ] as string;
    await sendHook(socket, { key: 'claude:a', event: 'UserPromptSubmit', input: { prompt: 'p' } });
    writeFileSync(join(dir, 'a.txt'), 'after');
    await sendHook(socket, { key: 'claude:a', event: 'Stop', input: {} });
    input.end();
    await stop();
    expect(await listTurns(dir, runGit)).toHaveLength(1);
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps a turn under way when it stops: its agent stops with it', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-stop-')));
    execFileSync('git', ['init', '-q', dir]);
    writeFileSync(join(dir, 'a.txt'), 'before');
    const spawn = vi.fn(() => fake().pty);
    const input = new PassThrough();
    const output = new PassThrough();
    output.setEncoding('utf8');
    const { stop } = serve(input, output, { repo: dir, git: runGit, pty: spawn, hookCommand: 'h' });
    const answered = new Promise((resolve) => output.once('data', resolve));
    input.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'terminal.open', params: { key: 'claude:a', cwd: dir, agent: true } })}\n`,
    );
    await answered;
    const socket = (spawn.mock.calls[0] as unknown as [string, string[], { env: Env }])[2].env[
      'CEREBRO_HOOK_SOCKET'
    ] as string;
    await sendHook(socket, { key: 'claude:a', event: 'UserPromptSubmit', input: { prompt: 'p' } });
    writeFileSync(join(dir, 'a.txt'), 'half way');
    // No Stop: the app quits as it works.
    input.end();
    await stop();
    const turns = await listTurns(dir, runGit);
    expect(turns.map((turn) => turn.prompt)).toEqual(['p']);
    rmSync(dir, { recursive: true, force: true });
  });

  it('lists the commits for an interactive rebase, and rebases with the list it’s given', async () => {
    const git = vi.fn<Git>((_cwd, args) => {
      if (args[0] === 'rev-list') return Promise.resolve('abc1234 0123abc\n');
      if (args[0] === 'log') return Promise.resolve('\0abc1234\0Subject\0Subject\n\n');
      if (args.includes('--absolute-git-dir')) return Promise.resolve('/w/.git\n');
      if (args.includes('--git-path')) return Promise.resolve('/nowhere\n');
      return Promise.resolve('Subject\n');
    });
    const { ui } = connect(git);
    expect(await ui.request('git.rebaseCommits', { path: '/w', hash: 'abc1234' })).toEqual([
      { hash: 'abc1234', subject: 'Subject', message: 'Subject\n' },
    ]);
    const asked = {
      path: '/w',
      hash: 'abc1234',
      expected: ['abc1234'],
      entries: [{ action: 'reword', hash: 'abc1234', message: 'New' }],
    };
    expect(await ui.request('git.interactiveRebase', asked)).toBe('done');
    const rebase = git.mock.calls.find(([, args]) => args.includes('--interactive'));
    expect(rebase?.[1]).toEqual([
      '-c',
      'rebase.updateRefs=false',
      'rebase',
      '--interactive',
      '--autostash',
      '--no-autosquash',
      '0123abc',
    ]);
    expect(rebase?.[2]?.['GIT_SEQUENCE_EDITOR']).toBe(`${defaultRebaseEditorCommand()} sequence`);
    // As Git → Rebase… chose, in place of a commit.
    git.mockClear();
    const from = {
      ...asked,
      hash: undefined,
      options: ['--keep-empty'],
      upstream: 'main',
      onto: 'new',
      branch: 'b',
    };
    expect(await ui.request('git.interactiveRebase', from)).toBe('done');
    expect(git.mock.calls.find(([, args]) => args.includes('--interactive'))?.[1].slice(5)).toEqual(
      ['--keep-empty', '--no-autosquash', '--onto', 'new', 'main', 'b'],
    );
    expect(await ui.request('git.autoSquashes', { path: '/w' })).toBe(false);
    for (const wrong of [
      { expected: 'abc1234' },
      { expected: ['--all'] },
      { entries: 'pick abc1234' },
      { entries: [null] },
      { entries: [{ action: 'exec', hash: 'abc1234' }] },
      { entries: [{ action: 'pick', hash: '-x' }] },
      { entries: [{ action: 'reword', hash: 'abc1234', message: 3 }] },
    ]) {
      await expect(
        ui.request('git.interactiveRebase', { ...asked, ...wrong }),
      ).rejects.toMatchObject({
        code: ErrorCodes.InvalidParams,
      });
    }
  });

  it('runs git’s editors in a rebase with this host’s entry, as Node', () => {
    expect(defaultRebaseEditorCommand('/opt/My App/electron', '/main.js')).toBe(
      `ELECTRON_RUN_AS_NODE=1 '/opt/My App/electron' '/main.js' rebase-editor`,
    );
    const argv = process.argv;
    process.argv = [argv[0] as string];
    expect(defaultRebaseEditorCommand('/node')).toBe(
      `ELECTRON_RUN_AS_NODE=1 '/node' '' rebase-editor`,
    );
    process.argv = argv;
  });

  it('runs hooks with this host’s entry, as Node, quoted for the shell', () => {
    expect(defaultHookCommand('/opt/My App/electron', "/it's/main.js")).toBe(
      `ELECTRON_RUN_AS_NODE=1 '/opt/My App/electron' '/it'\\''s/main.js' hook`,
    );
    // cmd.exe's.
    const own = ['C:\\Cerebro IDE\\app.exe', 'C:\\Cerebro IDE\\main.js'] as const;
    expect(defaultHookCommand(...own, 'win32')).toBe(
      `set "ELECTRON_RUN_AS_NODE=1"&& "${own[0]}" "${own[1]}" hook`,
    );
    expect(defaultHookCommand()).toContain(shellWord(process.execPath));
    const argv = process.argv;
    process.argv = [argv[0] as string];
    expect(defaultHookCommand('/node')).toBe(`ELECTRON_RUN_AS_NODE=1 '/node' '' hook`);
    process.argv = argv;
  });

  it('refuses requests without an id', async () => {
    const { ui } = connect(undefined, () => fake().pty);
    await expect(ui.request('terminal.write', { data: 'x' })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
    await expect(ui.request('terminal.close', null)).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
  });

  it.runIf(process.platform !== 'win32')('runs a real process on a pseudo-terminal', async () => {
    const pty = nodePty('/bin/sh', ['-c', 'echo $TERM'], {
      cwd: tmpdir(),
      cols: 80,
      rows: 24,
      env: process.env,
    });
    let output = '';
    pty.onData((data) => (output += data));
    const code = await new Promise<number>((resolve) => {
      pty.onExit(({ exitCode }) => {
        resolve(exitCode);
      });
    });
    expect(code).toBe(0);
    expect(output.trim()).toBe('xterm-256color');
  });

  it('makes node-pty’s macOS helper executable, which its package leaves unexecutable', () => {
    const root = dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
    const helper = join(root, 'prebuilds', 'darwin-x64', 'spawn-helper');
    const mode = statSync(helper).mode & 0o777;
    try {
      chmodSync(helper, 0o644);
      makeSpawnHelperExecutable('linux', 'x64');
      expect(statSync(helper).mode & 0o777).toBe(0o644);
      makeSpawnHelperExecutable('darwin', 'x64');
      expect(statSync(helper).mode & 0o777).toBe(0o755);
      // No prebuild for the architecture: nothing to do.
      expect(() => {
        makeSpawnHelperExecutable('darwin', 'mips');
      }).not.toThrow();
    } finally {
      chmodSync(helper, mode);
    }
  });
});

describe('credentials', () => {
  it('asks the page for what git asks, and tells it how the command ended', async () => {
    // Git, asking through the askpass client as git's own would.
    const git = vi.fn(async (_cwd: string, args: readonly string[], env?: Env) => {
      if (bare(args)[0] === 'config') return 'store\n';
      const out: string[] = [];
      await askPassClient(
        ['git', "Password for 'https://h': "],
        env ?? {},
        {
          write: (text: string) => out.push(text),
        },
        { write: () => true },
      );
      return out.join('');
    });
    // The scripts run this host's entry: none here, as Node runs from standard input.
    const argv = process.argv;
    process.argv = [argv[0] as string];
    const { ui, stop } = connect(git);
    process.argv = argv;
    const done: unknown[] = [];
    ui.onNotification('askpass.done', (params) => done.push(params));
    ui.onNotification('askpass.prompt', (params) => {
      const { id } = params as { id: string };
      expect(params).toMatchObject({
        kind: 'git',
        prompt: "Password for 'https://h': ",
        silent: false,
        helper: true,
      });
      // Answered twice: the second finds nobody waiting.
      void ui.request('askpass.answer', { id, answer: 'secret' });
      void ui.request('askpass.answer', { id, answer: 'again' });
    });
    await ui.request('git.checkRemote', { path: '/w', url: 'u' });
    expect(await git.mock.results[0]?.value).toBe('secret\n');
    const script = (git.mock.calls[0]?.[2] as Env)['GIT_ASKPASS'] as string;
    expect(readFileSync(script, 'utf8')).toContain(`"${process.execPath}" "" askpass git`);
    expect(done).toEqual([{ session: expect.any(String) as string, failed: false }]);
    // Git's helper, when the page says so.
    await ui.request('askpass.configure', { useCredentialHelper: true });
    git.mockClear();
    await ui.request('git.checkRemote', { path: '/w', url: 'u' });
    expect(git.mock.calls[0]?.[1]).toEqual(['ls-remote', '--heads', '--end-of-options', 'u']);
    await ui.request('askpass.configure', {});
    git.mockClear();
    await ui.request('git.checkRemote', { path: '/w', url: 'u' });
    expect(git.mock.calls[0]?.[1].slice(0, 2)).toEqual(HELPERLESS);
    await expect(ui.request('askpass.answer', { id: '1', answer: 1 })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
    await stop();
  });
});
