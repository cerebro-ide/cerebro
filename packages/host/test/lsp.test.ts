import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  bashServer,
  pythonServer,
  ruffServer,
  typescriptServer,
  webServer,
  type ServerSpec,
} from '@cerebro-ide/servers';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
  LanguageServer,
  LanguageServers,
  actionsOf,
  completionDetailsOf,
  completionsOf,
  hoverOf,
  highlighted,
  callsOf,
  defined,
  located,
  pathOf,
  problemsOf,
  referencesIn,
  signaturesOf,
  renamingOf,
  fileEditsOf,
  filtered,
  foldsOf,
  inlaysOf,
  structureOf,
  symbolsOf,
  NO_FORMATTING,
  NO_RANGE_FORMATTING,
  uriOf,
  type CompletionDetails,
  type FileEdits,
  type FileSymbol,
  type Located,
  watchTree,
  type Watch,
} from '../src/lsp.js';

const FAKE = fileURLToPath(new URL('fixtures/fake-server.mjs', import.meta.url));
// Paths as git writes them, with `/` on every OS.
const slashes = (path: string) => path.replaceAll('\\', '/');
const root = slashes(realpathSync.native(mkdtempSync(join(tmpdir(), 'cerebro-lsp-'))));
// Outside the worktrees the servers watch: a change to it would be told to them, and logged.
const logs = mkdtempSync(join(tmpdir(), 'cerebro-lsp-log-'));
const log = join(logs, 'log.jsonl');

/** A server spec for the fake server, misbehaving as `mode` says. */
const fake = (mode: string): ServerSpec => ({
  id: `fake-${mode}`,
  languageOf: (path) => (path.endsWith('.fake') ? 'fake' : undefined),
  command: () => ({ command: process.execPath, args: [FAKE, mode, log] }),
});
const at = (line: number, column: number): Located => ({ path: '', line, column });
const file = { path: `${root}/a.fake`, text: 'x' };

let pools: LanguageServers[] = [];
const pool = (...args: ConstructorParameters<typeof LanguageServers>) => {
  const made = new LanguageServers(...args);
  pools.push(made);
  return made;
};

afterEach(async () => {
  await Promise.all(pools.map((p) => p.dispose()));
  pools = [];
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(logs, { recursive: true, force: true });
});

describe('paths and locations', () => {
  it('turns paths into file URIs and back, with / and a capital drive on Windows', () => {
    expect(pathOf(uriOf('/a/b c.ts'), 'linux')).toBe('/a/b c.ts');
    expect(pathOf('file:///c%3A/Users/a.ts', 'win32')).toBe('C:/Users/a.ts');
  });

  it('spells a Windows path’s URI as VS Code does, as TypeScript’s server compares them', () => {
    // Its highlights are kept only for the URI asked about, spelled as it spells it: with Node's
    // `file:///C:/...`, none were (measured, Windows CI).
    expect(uriOf('C:\\Users\\a b\\x.ts', 'win32')).toBe('file:///c%3A/Users/a%20b/x.ts');
    expect(pathOf(uriOf('C:\\Users\\a.ts', 'win32'), 'win32')).toBe('C:/Users/a.ts');
  });

  it('reads locations and location links, one or many, or none', () => {
    const range = { start: { line: 1, character: 2 }, end: { line: 1, character: 3 } };
    expect(located(null)).toEqual([]);
    expect(located({ uri: 'file:///a.ts', range }, 'linux')).toEqual([
      { path: '/a.ts', line: 1, column: 2 },
    ]);
    expect(
      located(
        [{ targetUri: 'file:///b.ts', targetRange: range, targetSelectionRange: range }],
        'linux',
      ),
    ).toEqual([{ path: '/b.ts', line: 1, column: 2 }]);
  });

  it('reads call hierarchy items, and incoming calls with where they call, or none', () => {
    const range = { start: { line: 3, character: 9 }, end: { line: 3, character: 10 } };
    const item = { name: 'f', kind: 12, uri: 'file:///a.ts', selectionRange: range };
    expect(callsOf(null)).toEqual([]);
    expect(callsOf([item], 'linux')).toEqual([
      { name: 'f', kind: 'function', path: '/a.ts', at: { line: 3, column: 9 }, calls: [], item },
    ]);
    const from = { ...item, detail: 'b.ts', kind: 99 };
    expect(callsOf([{ from, fromRanges: [range, range] }], 'linux')).toEqual([
      {
        name: 'f',
        detail: 'b.ts',
        path: '/a.ts',
        at: { line: 3, column: 9 },
        calls: [
          { line: 3, column: 9 },
          { line: 3, column: 9 },
        ],
        item: from,
      },
    ]);
    // Outgoing: the one called, and where the one asked about calls it.
    const to = { ...item, name: 'g' };
    expect(callsOf([{ to, fromRanges: [range] }], 'linux')).toEqual([
      {
        name: 'g',
        kind: 'function',
        path: '/a.ts',
        at: { line: 3, column: 9 },
        calls: [{ line: 3, column: 9 }],
        item: to,
      },
    ]);
  });

  it('reads definitions with their declarations’ lines: a link’s target, a location’s range', () => {
    const name = { start: { line: 2, character: 6 }, end: { line: 2, character: 9 } };
    const whole = { start: { line: 1, character: 0 }, end: { line: 4, character: 1 } };
    expect(defined(null)).toEqual([]);
    expect(defined({ uri: 'file:///a.ts', range: name }, 'linux')).toEqual([
      { path: '/a.ts', line: 2, column: 6, first: 2, last: 2 },
    ]);
    expect(
      defined(
        [{ targetUri: 'file:///b.ts', targetRange: whole, targetSelectionRange: name }],
        'linux',
      ),
    ).toEqual([{ path: '/b.ts', line: 2, column: 6, first: 1, last: 4 }]);
  });

  it('reads references in one file as highlights, or none', () => {
    const range = { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } };
    expect(referencesIn('/a.ts', null, null, 'linux')).toEqual([]);
    // None but the declaration, which some servers answer with null.
    expect(referencesIn('/a.ts', [{ uri: 'file:///a.ts', range }], null, 'linux')).toEqual([
      { from: { line: 1, column: 2 }, to: { line: 1, column: 5 }, write: true },
    ]);
    expect(
      referencesIn(
        '/a.ts',
        [
          { uri: 'file:///b.ts', range },
          { uri: 'file:///a.ts', range },
        ],
        undefined,
        'linux',
      ),
    ).toEqual([{ from: { line: 1, column: 2 }, to: { line: 1, column: 5 }, write: false }]);
  });

  it('reads highlights: writes apart from reads and text, or none', () => {
    const range = (line: number) => ({
      start: { line, character: 2 },
      end: { line, character: 5 },
    });
    expect(highlighted(null)).toEqual([]);
    expect(
      highlighted([
        { range: range(0), kind: 3 },
        { range: range(1), kind: 2 },
        { range: range(2) },
      ]),
    ).toEqual([
      { from: { line: 0, column: 2 }, to: { line: 0, column: 5 }, write: true },
      { from: { line: 1, column: 2 }, to: { line: 1, column: 5 }, write: false },
      { from: { line: 2, column: 2 }, to: { line: 2, column: 5 }, write: false },
    ]);
  });
});

describe('problems', () => {
  it('reads diagnostics as problems: how bad, what found them, unused or deprecated', () => {
    const range = { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } };
    const span = { from: { line: 1, column: 2 }, to: { line: 1, column: 5 } };
    expect(
      problemsOf([
        { range, severity: 1, message: 'e', source: 'ts', code: 2322 },
        { range, severity: 2, message: 'w', code: 'reportX' },
        { range, severity: 3, message: 'i' },
        { range, severity: 4, message: 'h', tags: [1, 2] },
        // None, or one LSP doesn't have: an error.
        { range, message: 'n' },
        { range, severity: 9, message: 'odd' },
      ]),
    ).toEqual([
      {
        ...span,
        severity: 'error',
        message: 'e',
        source: 'ts',
        code: '2322',
        unused: false,
        deprecated: false,
      },
      {
        ...span,
        severity: 'warning',
        message: 'w',
        code: 'reportX',
        unused: false,
        deprecated: false,
      },
      { ...span, severity: 'weak', message: 'i', unused: false, deprecated: false },
      { ...span, severity: 'hint', message: 'h', unused: true, deprecated: true },
      { ...span, severity: 'error', message: 'n', unused: false, deprecated: false },
      { ...span, severity: 'error', message: 'odd', unused: false, deprecated: false },
    ]);
    expect(problemsOf(undefined)).toEqual([]);
  });

  it('asks a server that answers for them, and waits for one that sends them unasked', async () => {
    const pulls = pool([fake('pulls')]);
    expect(await pulls.problems(root, file)).toEqual([
      expect.objectContaining({ severity: 'error', message: 'pulled' }),
    ]);
    const pushes = pool([fake('pushes')]);
    // Sent for the version it has.
    expect(await pushes.problems(root, file)).toEqual([
      expect.objectContaining({ severity: 'warning', message: 'x', code: '7', unused: true }),
    ]);
    expect((await pushes.problems(root, { ...file, text: 'y' }))?.[0]?.message).toBe('y');
    // Asked again with the same text: what was sent.
    expect((await pushes.problems(root, { ...file, text: 'y' }))?.[0]?.message).toBe('y');
    // Sent later, with no version: taken as the latest's.
    expect((await pushes.problems(root, { ...file, text: 'late' }))?.[0]?.message).toBe('late');
    // A server that sends none: no answer in time.
    const silent = pool([fake('links')], { problemsPatience: 100 });
    expect(await silent.problems(root, file)).toBeNull();
  });
});

describe('a file’s problems asked for once, of many', () => {
  it('leave it closed in its server, unless it was open', async () => {
    const closed = () =>
      readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line.includes('textDocument/didClose'))
        .map((line) => (JSON.parse(line) as { params: unknown }).params);
    for (const mode of ['pulls', 'pushes']) {
      rmSync(log, { force: true });
      const servers = pool([fake(mode)]);
      await servers.problems(root, file);
      expect(await servers.problems(root, file, true)).toHaveLength(1);
      const other = { path: `${root}/once.fake`, text: 'o' };
      expect(await servers.problems(root, other, true)).toHaveLength(1);
      await expect.poll(closed).toEqual([{ textDocument: { uri: uriOf(other.path) } }]);
      // Asked again, it's opened again; closed before the next server's log, as this one's writes it.
      expect(await servers.problems(root, other, true)).toHaveLength(1);
      await expect.poll(closed).toHaveLength(2);
    }
  });
});

describe('files changed on disk', () => {
  /** The params of what the fake server was sent by `method`, in order. */
  const sent = (method: string) =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { method?: string; params?: unknown })
      .filter((message) => message.method === method)
      .map((message) => message.params);
  /** A watch faked: what it was told to watch, its listener, and whether it's closed. */
  const watching = () => {
    const made: { root: string; tell: Parameters<Watch>[1]; closed: boolean }[] = [];
    const watch: Watch = (watched, tell) => {
      const one = { root: watched, tell, closed: false };
      made.push(one);
      return {
        close: () => {
          one.closed = true;
        },
      };
    };
    return { made, watch };
  };

  it('are told to the worktree’s servers together, git’s own left out, an open one closed first', async () => {
    rmSync(log, { force: true });
    const { made, watch } = watching();
    const other: ServerSpec = {
      ...fake('pushes'),
      id: 'fake-other',
      languageOf: (path) => (path.endsWith('.other') ? 'other' : undefined),
    };
    const servers = pool([fake('pushes'), other], { watch, changesAfter: 20 });
    const told: string[] = [];
    servers.told = (worktree) => told.push(worktree);
    await servers.problems(root, file);
    // A second server in the worktree shares its watcher.
    await servers.problems(root, { path: `${root}/b.other`, text: 'x' });
    // Another worktree's server is told of its own worktree's changes only.
    await servers.problems(logs, { path: `${logs}/c.fake`, text: 'x' });
    expect(made.map((m) => m.root)).toEqual([root, logs]);
    const tell = (made[0] as (typeof made)[0]).tell;
    writeFileSync(`${root}/new.fake`, 'n');
    writeFileSync(`${root}/a.fake`, 'changed');
    tell('change', 'a.fake');
    tell('rename', 'new.fake');
    tell('change', 'new.fake');
    tell('rename', 'gone.fake');
    tell('change', '.git');
    tell('change', '.git/index');
    // Windows names it with backslashes; a change the OS doesn't name is passed over.
    tell('change', 'sub\\c.fake');
    tell('change', null);
    const changes = [
      { uri: uriOf(`${root}/a.fake`), type: 2 },
      { uri: uriOf(`${root}/new.fake`), type: 1 },
      { uri: uriOf(`${root}/gone.fake`), type: 3 },
      { uri: uriOf(`${root}/sub/c.fake`), type: 3 },
    ];
    await expect
      .poll(() => sent('workspace/didChangeWatchedFiles'))
      .toEqual([{ changes }, { changes }]);
    // And said, once for the worktree, for what was asked of them to be asked again.
    expect(told).toEqual([root]);
    // Each open file closed in its server, so it reads the disk.
    expect(sent('textDocument/didClose')).toEqual([{ textDocument: { uri: uriOf(file.path) } }]);
    // Asked about again, it's opened with the text given.
    await servers.problems(root, file);
    expect(sent('textDocument/didOpen')).toHaveLength(4);
    // Nothing since: nothing told.
    tell('change', 'a.fake');
    await expect.poll(() => sent('workspace/didChangeWatchedFiles')).toHaveLength(4);
    await servers.dispose();
    expect(made[0]?.closed).toBe(true);
  });

  it('are told once the file’s problems are sent, when they’re waited for', async () => {
    rmSync(log, { force: true });
    const { made, watch } = watching();
    const servers = pool([fake('pushes')], { watch, changesAfter: 1, problemsPatience: 2000 });
    await servers.problems(root, file);
    const { tell } = made[0] as (typeof made)[0];
    // Saved as they're asked for, and before a fix for one of them is.
    const late = { ...file, text: 'late' };
    const asked = [servers.problems(root, late), servers.problems(root, late)];
    const fixes = servers.contextActions(root, late, at(0, 0));
    writeFileSync(`${root}/new.fake`, 'n');
    tell('change', 'a.fake');
    await new Promise((resolve) => setTimeout(resolve, 20));
    tell('change', 'new.fake');
    // Of another file, it's told at once.
    await expect.poll(() => sent('workspace/didChangeWatchedFiles')).toHaveLength(1);
    expect(sent('textDocument/didClose')).toEqual([]);
    const messages = (await Promise.all(asked)).map((found) => found?.[0]?.message);
    expect(messages).toEqual(['late', 'late']);
    expect((await fixes)?.map((fix) => fix.title)).toEqual(['late']);
    await expect.poll(() => sent('workspace/didChangeWatchedFiles')).toHaveLength(2);
    expect(sent('textDocument/didClose')).toEqual([{ textDocument: { uri: uriOf(file.path) } }]);
  });

  it('stop being watched once the worktree has no server running', async () => {
    const { made, watch } = watching();
    const other: ServerSpec = {
      ...fake('pushes'),
      id: 'fake-other',
      languageOf: (path) => (path.endsWith('.other') ? 'other' : undefined),
    };
    // A server that exits: its worktree is watched while another of its servers runs.
    const servers = pool([fake('dies'), other], {
      watch,
    });
    servers.open(root, file);
    servers.open(root, { path: `${root}/b.other`, text: 'x' });
    servers.open(logs, { path: `${logs}/c.fake`, text: 'x' });
    expect(servers.size).toBe(3);
    await servers.rename(root, file, at(0, 0), 'y');
    await expect.poll(() => servers.size).toBe(2);
    expect(made.map((m) => m.closed)).toEqual([false, false]);
    // Idle: no server left in the worktree, it's not watched; another worktree's still is.
    const idle = pool([fake('pushes')], { watch, idleAfter: 0 });
    idle.open(`${root}/sub`, file);
    await expect.poll(() => made[2]?.closed).toBe(true);
    expect(made.map((m) => m.closed)).toEqual([false, false, true]);
    // Exited, with another worktree's server running.
    const dies = pool([fake('exit'), other], {
      watch,
    });
    dies.open(logs, { path: `${logs}/c.other`, text: 'x' });
    dies.open(root, file);
    await expect.poll(() => made[4]?.closed).toBe(true);
    expect(made[3]?.closed).toBe(false);
  });

  it('are watched past an error, which leaves servers as they were', () => {
    const watcher = watchTree(logs, () => undefined) as unknown as EventEmitter & {
      close(): void;
    };
    expect(() => watcher.emit('error', new Error('no more watches'))).not.toThrow();
    watcher.close();
  });

  it('are told nothing by a server that fails to start', async () => {
    let exited = false;
    const server = new LanguageServer(fake('exit'), root, () => (exited = true));
    server.changed([{ path: `${root}/a.fake`, type: 'changed' }]);
    await expect(server.ready).rejects.toThrow();
    expect(exited).toBe(true);
  });
});

describe('context actions', () => {
  it('reads code actions made by edits to the file asked about, as context actions', () => {
    const range = { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } };
    const here = { 'file:///a.ts': [{ range, newText: 'x' }] };
    expect(
      actionsOf(
        '/a.ts',
        [
          { title: 'Fix', kind: 'quickfix', edit: { changes: here } },
          {
            title: 'Two',
            edit: {
              changes: {
                'file:///a.ts': [
                  { range, newText: 'a' },
                  { range, newText: 'b' },
                ],
              },
            },
          },
          // A command, alone or after its edit: the server would make the change.
          { title: 'Command', command: 'do.it' },
          { title: 'Both', edit: { changes: here }, command: { title: 'c', command: 'do.it' } },
          { title: 'Disabled', edit: { changes: here }, disabled: { reason: 'no' } },
          { title: 'Elsewhere', edit: { changes: { ...here, 'file:///b.ts': [] } } },
          { title: 'Nothing', edit: {} },
        ],
        'linux',
      ),
    ).toEqual([
      {
        title: 'Fix',
        kind: 'quickfix',
        edits: [{ from: { line: 1, column: 2 }, to: { line: 1, column: 5 }, text: 'x' }],
      },
      {
        title: 'Two',
        edits: [
          { from: { line: 1, column: 2 }, to: { line: 1, column: 5 }, text: 'a' },
          { from: { line: 1, column: 2 }, to: { line: 1, column: 5 }, text: 'b' },
        ],
      },
    ]);
    expect(actionsOf('/a.ts', null)).toEqual([]);
  });

  it('gives the server the problems at the place, as it sent them, pulled or pushed', async () => {
    // Each fake's problem spans line 0's first character: at either end of it, and not after.
    const pulls = pool([fake('pulls')]);
    expect(await pulls.contextActions(root, file, at(0, 1))).toEqual([
      { title: 'pulled', edits: [expect.objectContaining({ text: 'pulled' })] },
    ]);
    expect(await pulls.contextActions(root, file, at(0, 2))).toEqual([]);
    // A server offering no organizing of imports: no edits.
    expect(await pulls.organizeImports(root, file)).toEqual([]);
    const pushes = pool([fake('pushes')]);
    expect((await pushes.contextActions(root, file, at(0, 0)))?.map((a) => a.title)).toEqual(['x']);
    expect(await pushes.contextActions(root, file, at(1, 0))).toEqual([]);
    expect(
      await pool([fake('pushes')]).contextActions(root, { ...file, path: '/x.other' }, at(0, 0)),
    ).toBeNull();
  });
});

describe('completions', () => {
  it('reads completion items: their kind, type and module, and what they put where', () => {
    const range = { start: { line: 1, character: 0 }, end: { line: 1, character: 2 } };
    const span = { from: { line: 1, column: 0 }, to: { line: 1, column: 2 } };
    const items = [
      { label: 'alpha', kind: 10, detail: 'number', sortText: '11' },
      { label: 'run', kind: 3, labelDetails: { description: './lib' }, data: 1 },
      {
        label: 'walk',
        textEdit: { range, newText: 'walk' },
        additionalTextEdits: [{ range, newText: 'x' }],
      },
      { label: 'odd', kind: 99, insertText: 'odd()' },
    ];
    expect(completionsOf({ isIncomplete: true, items }, true)).toEqual({
      incomplete: true,
      items: [
        { label: 'alpha', kind: 'property', detail: 'number', sortText: '11', resolve: items[0] },
        { label: 'run', kind: 'function', description: './lib', resolve: items[1] },
        // Its other edits given; more of it to ask for all the same (its documentation).
        {
          label: 'walk',
          edit: { ...span, text: 'walk' },
          extraEdits: [{ ...span, text: 'x' }],
          resolve: items[2],
        },
        { label: 'odd', insert: 'odd()', resolve: items[3] },
      ],
    });
    // Documentation given with it: plain text, or Markdown.
    const said = [
      { label: 'a', documentation: 'Two * two.' },
      { label: 'b', documentation: { kind: 'markdown', value: '*Two*' } },
    ];
    expect(completionsOf(said, false).items).toEqual([
      { label: 'a', documentation: 'Two \\* two\\.' },
      { label: 'b', documentation: '*Two*' },
    ]);
    // A server that tells no more of them: none to ask; a list on its own: all there is.
    // A snippet, after which VS Code would ask again.
    const command = { title: 'Suggest', command: 'editor.action.triggerSuggest' };
    const css = { label: 'color', insertText: 'color: $0;', insertTextFormat: 2, command };
    expect(completionsOf([css, { ...css, command: { command: 'x' } }], false).items).toEqual([
      { label: 'color', insert: 'color: $0;', snippet: true, asksAgain: true },
      { label: 'color', insert: 'color: $0;', snippet: true },
    ]);
    expect(completionsOf([items[0]], false)).toEqual({
      incomplete: false,
      items: [{ label: 'alpha', kind: 'property', detail: 'number', sortText: '11' }],
    });
    expect(completionsOf({ items: [] }, false)).toEqual({ incomplete: false, items: [] });
    expect(completionsOf(null, false)).toEqual({ incomplete: false, items: [] });
  });

  it('reads what a server tells of one: its type as code, its comments, its other edits', () => {
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    expect(
      completionDetailsOf(
        {
          label: 'map',
          detail: 'const map: number',
          documentation: { kind: 'markdown', value: 'Maps.' },
        },
        'typescript',
      ),
    ).toEqual({
      edits: [],
      documentation: '```typescript\nconst map: number\n```\n\nMaps.',
    });
    // basedpyright's: the type is in what it says.
    expect(completionDetailsOf({ label: 'walk', documentation: 'Walks' }, 'python')).toEqual({
      edits: [],
      documentation: 'Walks',
    });
    // TypeScript's for one to import (measured): where from, in the type's place.
    expect(
      completionDetailsOf(
        {
          label: 'target',
          detail: 'Add import from "./b"',
          additionalTextEdits: [{ range, newText: 'import' }],
        },
        'typescript',
      ),
    ).toEqual({
      edits: [{ from: { line: 0, column: 0 }, to: { line: 0, column: 0 }, text: 'import' }],
    });
  });

  it('asks the file’s server, and for a completion’s other edits when it gives them only then', async () => {
    const servers = pool([fake('completes')]);
    const found = await servers.completions(root, file, at(0, 1));
    expect(found?.items.map((c) => c.label)).toEqual(['alpha', 'beta']);
    const beta = found?.items[1]?.resolve;
    expect(await servers.completionDetails(root, file.path, beta)).toEqual({
      edits: [{ from: { line: 0, column: 0 }, to: { line: 0, column: 0 }, text: 'import beta;\n' }],
    });
    expect(await servers.completionDetails(root, file.path, found?.items[0]?.resolve)).toEqual({
      edits: [],
    });
    // No server for the file: no answer.
    expect(await servers.completions(root, { ...file, path: '/x.other' }, at(0, 0))).toBeNull();
    expect(await servers.completionDetails(root, '/x.other', beta)).toBeNull();
    // One that offers none, and can tell no more.
    expect(await pool([fake('pulls')]).completions(root, file, at(0, 0))).toEqual({
      incomplete: false,
      items: [],
    });
  });
});

describe('a page’s scripts', () => {
  const page = [
    '<style>a {}</style>',
    '<button onclick="show(total); return false">Show</button>',
    '<script>',
    '  /** Shows it. */',
    '  function show(n) { const kept = n; return document.title + n; }',
    '  const total = 1;',
    '  let wrong = ;',
    '  tot',
    '  const s = helper();',
    '</script>',
  ].join('\n');
  /** Pages from a fake server, whose problem is at their first character; scripts from TypeScript's. */
  const specs = (mode = 'pulls'): ServerSpec[] => {
    const { embeds } = webServer();
    return [
      typescriptServer(),
      {
        ...fake(mode),
        languageOf: (path) => (path.endsWith('.html') ? 'html' : undefined),
        ...(embeds ? { embeds } : {}),
      },
    ];
  };
  const folder = `${root}/pages`;
  const html = { path: `${folder}/a.html`, text: page };
  const place = (path: string, line: number, column: number) => ({ path, line, column });

  it('are asked about of TypeScript’s server, at the page’s places', async () => {
    mkdirSync(folder, { recursive: true });
    const servers = pool(specs(), { patience: 30_000, problemsPatience: 30_000 });
    // Another page with the same names is apart from it.
    const other = { path: `${folder}/b.html`, text: page };
    expect(await servers.definitions(folder, other, at(1, 18))).toHaveLength(1);
    expect(await servers.definitions(folder, html, at(1, 18))).toMatchObject([
      place(html.path, 4, 11),
    ]);
    expect((await servers.hover(folder, html, at(1, 18)))?.text).toContain('Shows it.');
    // From the script to the handler that calls it, and renamed in both.
    expect(await servers.usages(folder, html, at(4, 12))).toMatchObject([place(html.path, 1, 17)]);
    const renamed = (await servers.rename(folder, html, at(4, 12), 'open')) as FileEdits[];
    expect(renamed.map(({ path, edits }) => [path, edits.map((e) => e.from.line).sort()])).toEqual([
      [html.path, [1, 4]],
    ]);
    // The page's own problem, and the script's: not `return` in the handler, nor a name unused.
    const problems = await servers.problems(folder, html);
    expect(problems?.map(({ message, from }) => [message, from.line])).toEqual([
      ['pulled', 0],
      ['Expression expected.', 6],
    ]);
    // Elsewhere, the page's server is asked.
    expect(await servers.contextActions(folder, html, at(0, 1))).toMatchObject([
      { title: 'pulled' },
    ]);
  }, 60_000);

  it('know what the scripts the page loads declare, and are where that’s used', async () => {
    const within = `${folder}/loading`;
    mkdirSync(within, { recursive: true });
    writeFileSync(`${within}/jsconfig.json`, '{}');
    const lib = { path: `${within}/lib.js`, text: 'function greet(name) { return name; }\n' };
    writeFileSync(lib.path, lib.text);
    const using = {
      path: `${within}/a.html`,
      text: '<script src="lib.js"></script>\n<script>\n  greet(1);\n</script>\n',
    };
    writeFileSync(using.path, using.text);
    const servers = pool(specs(), { patience: 30_000 });
    expect(await servers.definitions(within, using, at(2, 4))).toMatchObject([
      place(lib.path, 0, 9),
    ]);
    expect(await servers.usages(within, lib, at(0, 10))).toMatchObject([place(using.path, 2, 2)]);
  }, 60_000);

  it('are completed, with what TypeScript’s server tells more of', async () => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'jsconfig.json'), '{}');
    writeFileSync(join(folder, 'helper.js'), 'export function helper() {}\n');
    const servers = pool(specs(), { patience: 30_000 });
    const items = (await servers.completions(folder, html, at(7, 5)))?.items ?? [];
    const total = items.find(({ label }) => label === 'total');
    expect(await servers.completionDetails(folder, html.path, total?.resolve)).toMatchObject({
      documentation: expect.stringContaining('const total') as string,
    });
    // None whose import would go to the page's top.
    expect(items.filter(({ description }) => description !== undefined)).toEqual([]);
  }, 60_000);

  it('have the fixes that change nothing outside them', async () => {
    // The fake's fix changes the first character.
    const fixes = (has: (place: { column: number }) => boolean) =>
      pool([
        fake('pulls'),
        {
          ...fake('pushes'),
          languageOf: () => 'html',
          embeds: {
            server: 'fake-pulls',
            languageId: 'fake',
            in: () => Promise.resolve({ text: 'x', has, shows: () => true }),
          },
        },
      ]).contextActions(folder, html, at(0, 0));
    expect(await fixes(() => true)).toMatchObject([{ title: 'pulled' }]);
    expect(await fixes(({ column }) => column === 0)).toEqual([]);
  });

  it('have no answers without TypeScript’s server; nor a page without any', async () => {
    const alone = pool(specs().slice(1));
    expect((await alone.problems(folder, html))?.map((p) => p.message)).toEqual(['pulled']);
    expect(await alone.hover(folder, html, at(4, 12))).toBeNull();
    const none = { path: html.path, text: '<p>x</p>' };
    const servers = pool(specs());
    expect((await servers.problems(folder, none))?.map((p) => p.message)).toEqual(['pulled']);
    expect(servers.size).toBe(1);
  });
});

describe('hovers', () => {
  it('are Markdown: plain text escaped, code fenced, several parts apart', () => {
    const range = { start: { line: 1, character: 0 }, end: { line: 1, character: 5 } };
    expect(hoverOf({ contents: { kind: 'markdown', value: '**a**\n' }, range })).toEqual({
      text: '**a**',
    });
    expect(hoverOf({ contents: { kind: 'plaintext', value: 'a_b *c*' } })).toEqual({
      text: 'a\\_b \\*c\\*',
    });
    expect(hoverOf({ contents: ['one', { language: 'ts', value: 'let a' }] })).toEqual({
      text: 'one\n\n```ts\nlet a\n```',
    });
    // Nothing to say: none.
    expect(hoverOf({ contents: [] })).toBeNull();
    expect(hoverOf({ contents: '' })).toBeNull();
    expect(hoverOf(null)).toBeNull();
  });
});

describe('signatures', () => {
  it('are where each parameter is in its signature, given there or as its text; one is active', () => {
    expect(
      signaturesOf({
        signatures: [
          {
            label: 'add(a: number, b: number): number',
            parameters: [{ label: 'a: number' }, { label: 'b: number' }],
            activeParameter: 1,
          },
          { label: '(x, x)', parameters: [{ label: 'x' }, { label: 'x' }, { label: 'gone' }] },
          { label: '(n: int)', parameters: [{ label: [1, 7] }] },
          { label: 'none()' },
        ],
        activeSignature: 2,
        activeParameter: 0,
      }),
    ).toEqual({
      signatures: [
        {
          label: 'add(a: number, b: number): number',
          parameters: [
            { from: 4, to: 13 },
            { from: 15, to: 24 },
          ],
          active: 1,
        },
        // The second `x` after the first; one not there, at the start.
        {
          label: '(x, x)',
          parameters: [
            { from: 1, to: 2 },
            { from: 4, to: 5 },
            { from: 0, to: 4 },
          ],
          active: 0,
        },
        { label: '(n: int)', parameters: [{ from: 1, to: 7 }], active: 0 },
        // Past its parameters: none active.
        { label: 'none()', parameters: [] },
      ],
      active: 2,
    });
    expect(
      signaturesOf({ signatures: [{ label: 'f()', activeParameter: null }], activeSignature: 3 }),
    ).toEqual({ signatures: [{ label: 'f()', parameters: [] }], active: 0 });
    // Which one not said: the first.
    expect(signaturesOf({ signatures: [{ label: 'g()' }] })).toEqual({
      signatures: [{ label: 'g()', parameters: [] }],
      active: 0,
    });
    expect(signaturesOf({ signatures: [] })).toBeNull();
    expect(signaturesOf(null)).toBeNull();
  });
});

describe('rename', () => {
  const range = (line: number, from: number, to: number) => ({
    start: { line, character: from },
    end: { line, character: to },
  });
  const span = (line: number, from: number, to: number) => ({
    from: { line, column: from },
    to: { line, column: to },
  });

  it('is where the name is, with the name given or read from the text there', () => {
    const text = 'const n = 1;\nn;\n';
    expect(renamingOf({ range: range(0, 6, 7), placeholder: 'n' }, text)).toEqual({
      ...span(0, 6, 7),
      name: 'n',
    });
    expect(renamingOf(range(1, 0, 1), text)).toEqual({ ...span(1, 0, 1), name: 'n' });
    // Across lines (none measured): no name to read; on a line that isn't there, none either.
    expect(
      renamingOf({ start: { line: 0, character: 6 }, end: { line: 1, character: 1 } }, text)?.name,
    ).toBe('');
    expect(renamingOf(range(5, 0, 1), text)?.name).toBe('');
    expect(renamingOf({ defaultBehavior: true }, text)).toBeNull();
    expect(renamingOf(null, text)).toBeNull();
  });

  it('is edits by file, as a map or per version of a file; none with a file made, moved or deleted', () => {
    const edit = { range: range(0, 0, 1), newText: 'm' };
    const edited = { ...span(0, 0, 1), text: 'm' };
    expect(fileEditsOf({ changes: { [uriOf('/r/a.ts')]: [edit] } })).toEqual([
      { path: pathOf(uriOf('/r/a.ts')), edits: [edited] },
    ]);
    expect(
      fileEditsOf({
        documentChanges: [
          { textDocument: { uri: uriOf('/r/b.py'), version: null }, edits: [edit] },
        ],
      }),
    ).toEqual([{ path: pathOf(uriOf('/r/b.py')), edits: [edited] }]);
    expect(
      fileEditsOf({ documentChanges: [{ kind: 'rename', oldUri: 'a', newUri: 'b' }] }),
    ).toBeNull();
    expect(fileEditsOf({})).toEqual([]);
    expect(fileEditsOf(null)).toBeNull();
  });

  it('tells a server of the files it names before they’re renamed: by glob, kind and scheme', () => {
    // TypeScript's server's (measured, 7.0.2).
    const ts = [{ scheme: 'file', pattern: { glob: '**/*.{ts,tsx,js,jsx,cts,cjs,mts,mjs,json}' } }];
    expect(filtered(ts, '/r/src/a.ts', false)).toBe(true);
    expect(filtered(ts, 'C:\\r\\a.tsx', false)).toBe(true);
    expect(filtered(ts, '/r/a.css', false)).toBe(false);
    expect(filtered(ts, '/r/A.TS', false)).toBe(false);
    expect(
      filtered([{ pattern: { glob: '**/*.ts', options: { ignoreCase: true } } }], '/r/A.TS', false),
    ).toBe(true);
    // Only files, or only folders; another scheme's, none.
    const files = [{ pattern: { glob: '**/src', matches: 'file' as const } }];
    expect(filtered(files, '/r/src', true)).toBe(false);
    expect(filtered(files, '/r/src', false)).toBe(true);
    const folders = [{ pattern: { glob: '**/src', matches: 'folder' as const } }];
    expect(filtered(folders, '/r/src', false)).toBe(false);
    expect(filtered(folders, '/r/src', true)).toBe(true);
    expect(filtered([{ scheme: 'untitled', pattern: { glob: '**' } }], '/r/a.ts', false)).toBe(
      false,
    );
  });

  it('asks a server nothing before a file’s renamed when it names no files', async () => {
    writeFileSync(file.path, file.text);
    const servers = pool([fake('links')]);
    expect(await servers.willRename(root, file.path, `${root}/b.fake`)).toBeNull();
    expect(await servers.fileUsages(root, file.path)).toBeNull();
  });

  it('changes nothing before a file’s renamed when its server fails to answer', async () => {
    writeFileSync(file.path, file.text);
    expect(await pool([fake('fails')]).willRename(root, file.path, `${root}/b.fake`)).toBeNull();
  });

  it('asks a server whose files link to any, as Markdown’s, of a file of any kind renamed, once', async () => {
    // Its links go to any file: another server's, or one no server knows.
    const markdown: ServerSpec = {
      ...fake('linked'),
      links: true,
      languageOf: (path) => (path.endsWith('.md') ? 'markdown' : undefined),
    };
    const servers = pool([fake('silent'), markdown]);
    const guide = `${root}/guide.md`;
    for (const name of ['a.fake', 'a.png', 'a.md']) {
      writeFileSync(`${root}/${name}`, 'x');
      const to = `${root}/b-${name}`;
      expect(await servers.willRename(root, `${root}/${name}`, to)).toEqual([
        {
          path: guide,
          edits: [{ from: { line: 0, column: 0 }, to: { line: 0, column: 1 }, text: uriOf(to) }],
        },
      ]);
    }
    expect(await servers.fileUsages(root, `${root}/a.png`)).toEqual([
      { path: guide, line: 0, column: 0, length: 1 },
    ]);
    rmSync(`${root}/a.png`);
    rmSync(`${root}/a.md`);
  });

  it('takes a place two servers change from the one whose files link, which keeps how it’s written', async () => {
    // As TypeScript's changes a tsconfig.json's files, and the JSON server its paths.
    const web: ServerSpec = { ...fake('linked'), links: true, languageOf: () => undefined };
    const servers = pool([fake('named'), web]);
    writeFileSync(file.path, file.text);
    const to = `${root}/b.fake`;
    const line = (n: number) => ({ from: { line: n, column: 0 }, to: { line: n, column: 1 } });
    expect(await servers.willRename(root, file.path, to)).toEqual([
      {
        path: `${root}/guide.md`,
        edits: [
          { ...line(0), text: uriOf(to) },
          { ...line(1), text: 'b.fake' },
        ],
      },
    ]);
  });

  it('says why a server won’t rename, and nothing when it’s gone', async () => {
    const fails = pool([fake('fails')]);
    expect(await fails.renaming(root, file, at(0, 0))).toEqual({ refused: 'Not here.' });
    expect(await fails.rename(root, file, at(0, 0), 'y')).toEqual({ refused: 'Not here.' });
    const links = pool([fake('links')]);
    expect(await links.renaming(root, file, at(0, 0))).toBeNull();
    expect(await links.rename(root, file, at(0, 0), 'y')).toBeNull();
    expect(await pool([fake('dies')]).renaming(root, file, at(0, 0))).toBeNull();
    expect(await pool([fake('dies')]).rename(root, file, at(0, 0), 'y')).toBeNull();
  });
});

describe('file structure', () => {
  const range = (line: number, from: number, to: number) => ({
    start: { line, character: from },
    end: { line, character: to },
  });

  it('is the symbols as the server nests them, or nested by their ranges when flat', () => {
    const nested = [
      { name: 'A', kind: 5, range: range(0, 0, 9), selectionRange: range(0, 6, 7), children: [] },
    ];
    expect(symbolsOf(nested)).toBe(nested);
    const flat = (name: string, line: number, from: number, to: number) => ({
      name,
      kind: 12,
      location: { uri: 'file:///a.sh', range: range(line, from, to) },
    });
    const symbol = (name: string, line: number, from: number, to: number, children = []) => ({
      name,
      kind: 12,
      range: range(line, from, to),
      selectionRange: range(line, from, to),
      children,
    });
    expect(
      symbolsOf([
        flat('greet', 0, 0, 30),
        flat('who', 0, 10, 16),
        flat('inner', 0, 18, 24),
        flat('bye', 1, 0, 20),
      ]),
    ).toEqual([
      {
        ...symbol('greet', 0, 0, 30),
        children: [symbol('who', 0, 10, 16), symbol('inner', 0, 18, 24)],
      },
      symbol('bye', 1, 0, 20),
    ]);
    expect(symbolsOf(null)).toEqual([]);
  });

  it('is each symbol’s name, kind by name, extent and name’s place', () => {
    expect(
      structureOf([
        {
          name: 'A',
          kind: 5,
          range: range(0, 0, 9),
          selectionRange: range(0, 6, 7),
          children: [
            { name: 'x', kind: 99, range: range(0, 2, 3), selectionRange: range(0, 2, 3) },
          ],
        },
      ]),
    ).toEqual([
      {
        name: 'A',
        kind: 'class',
        from: { line: 0, column: 0 },
        to: { line: 0, column: 9 },
        at: { line: 0, column: 6 },
        children: [
          {
            name: 'x',
            from: { line: 0, column: 2 },
            to: { line: 0, column: 3 },
            at: { line: 0, column: 2 },
            children: [],
          },
        ],
      },
    ]);
  });

  it('is asked of the file’s server; none without one', async () => {
    const a = { path: `${root}/a.fake`, text: 'class A {\n  run() {}\n}\n' };
    const found = await pool([fake('symbols')]).structure(root, a);
    expect(found?.map((s) => [s.name, s.kind, s.children.map((c) => c.name)])).toEqual([
      ['A', 'class', ['run']],
    ]);
    expect(await pool([fake('links')]).structure(root, a)).toEqual([]);
    expect(
      await pool([fake('symbols')]).structure(root, { path: `${root}/a.txt`, text: '' }),
    ).toBeNull();
  });
});

/** A file's structure as names, a member as `Owner.name`, each with its kind. */
const outline = (symbols: readonly FileSymbol[], owner = ''): string[] =>
  symbols.flatMap((s) => [
    `${owner}${s.name} ${s.kind ?? ''}`,
    ...outline(s.children, `${owner}${s.name}.`),
  ]);

describe('formatting', () => {
  const options = { tabSize: 2, insertSpaces: true };
  const range = { from: { line: 0, column: 0 }, to: { line: 0, column: 1 } };

  it('is the server’s edits, or why it won’t: it doesn’t format, or not a part', async () => {
    const formats = pool([fake('formats')]);
    expect(await formats.format(root, file, options)).toEqual([
      { from: { line: 0, column: 0 }, to: { line: 0, column: 0 }, text: '  ' },
    ]);
    expect(await formats.format(root, file, options, range)).toEqual({
      refused: NO_RANGE_FORMATTING,
    });
    expect(await pool([fake('links')]).format(root, file, options)).toEqual({
      refused: NO_FORMATTING,
    });
    const fails = pool([fake('fails')]);
    expect(await fails.format(root, file, options)).toEqual({ refused: 'Not formatted.' });
    expect(await fails.format(root, file, options, range)).toEqual([]);
    expect(await fails.format(root, { path: `${root}/a.txt`, text: '' }, options)).toBeNull();
  });

  it('is its formatter’s, for a server with one', async () => {
    const both = pool([{ ...fake('links'), formatter: fake('formats') }]);
    expect(await both.format(root, file, options)).toEqual([
      { from: { line: 0, column: 0 }, to: { line: 0, column: 0 }, text: '  ' },
    ]);
    // Its own server answers everything else.
    expect(both.size).toBe(2);
  });
});

describe('folds', () => {
  it('are the server’s ranges, a character left out its line’s end', () => {
    const text = 'a {\n  b\n}\n';
    expect(
      foldsOf(
        [
          { startLine: 0, startCharacter: 2, endLine: 2, endCharacter: 1 },
          { startLine: 0, endLine: 1, kind: 'region', collapsedText: 'R' },
          // Past the text's end: the server's, as it is.
          { startLine: 7, endLine: 8 },
        ],
        text,
      ),
    ).toEqual([
      { from: { line: 0, column: 2 }, to: { line: 2, column: 1 } },
      {
        from: { line: 0, column: 3 },
        to: { line: 1, column: 3 },
        kind: 'region',
        collapsedText: 'R',
      },
      { from: { line: 7, column: 0 }, to: { line: 8, column: 0 } },
    ]);
    expect(foldsOf(null, text)).toEqual([]);
  });

  it('are none from a server that doesn’t fold', async () => {
    expect(await pool([fake('links')]).folds(root, file)).toBeNull();
  });
});

describe('TypeScript 7’s server', () => {
  it('goes to a definition and finds usages, precisely, in unsaved text too', async () => {
    const project = `${root}/ts`;
    rmSync(project, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project);
    writeFileSync(join(project, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }');
    writeFileSync(
      join(project, 'a.ts'),
      'export function target() {}\nexport function other() {}\n',
    );
    const b = { path: `${project}/b.ts`, text: "import { target } from './a';\ntarget();\n" };
    writeFileSync(b.path, b.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.definitions(project, b, at(1, 2))).toEqual([
      { path: `${project}/a.ts`, line: 0, column: 16 },
    ]);
    // Edited, not saved: answered as the UI has it.
    const edited = { ...b, text: "import { other } from './a';\n\nother();\n" };
    expect(await servers.definitions(project, edited, at(2, 1))).toEqual([
      { path: `${project}/a.ts`, line: 1, column: 16 },
    ]);
    const usages = await servers.usages(
      project,
      { path: `${project}/a.ts`, text: readFileSync(join(project, 'a.ts'), 'utf8') },
      at(1, 17),
    );
    expect(usages).toEqual(
      expect.arrayContaining([{ path: `${project}/b.ts`, line: 2, column: 0 }]),
    );
    expect(usages).not.toContainEqual({ path: `${project}/a.ts`, line: 1, column: 16 });
    // One server for the worktree, whatever the file.
    expect(servers.size).toBe(1);
  }, 60_000);

  it('says which usages write to a symbol, in every file, TypeScript’s and Python’s', async () => {
    const project = `${root}/writes`;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project);
    writeFileSync(join(project, 'tsconfig.json'), '{}');
    const files = {
      'a.ts': 'export let total = 0;\ntotal += 1;\n',
      'b.ts': "import { total } from './a';\nconsole.log(total);\n",
      'c.py': 'total = 0\n',
      'd.py': 'import c\nc.total = 2\nprint(c.total)\n',
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(project, name), text);
    const servers = pool(undefined, { patience: 60_000 });
    const usages = async (name: 'a.ts' | 'c.py', column: number) =>
      (
        (await servers.usages(
          project,
          { path: `${project}/${name}`, text: files[name] },
          at(0, column),
        )) ?? []
      )
        .map(
          (u) => `${u.path.slice(project.length + 1)}:${String(u.line)}${u.write ? ' write' : ''}`,
        )
        .sort();
    expect(await usages('a.ts', 12)).toEqual(['a.ts:1 write', 'b.ts:1']);
    expect(await usages('c.py', 1)).toEqual(['d.py:1 write', 'd.py:2']);
  }, 60_000);

  it('goes to what implements a symbol, and to the type of one', async () => {
    const project = `${root}/ts-types`;
    rmSync(project, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project);
    writeFileSync(join(project, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }');
    const a = {
      path: `${project}/a.ts`,
      text:
        'interface Shape { area(): number }\n' +
        'class Square implements Shape { area() { return 1; } }\n' +
        'const shape: Shape = new Square();\n',
    };
    writeFileSync(a.path, a.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.implementations(project, a, at(0, 11))).toEqual([
      { path: a.path, line: 1, column: 6 },
    ]);
    expect(await servers.typeDefinitions(project, a, at(2, 7))).toEqual([
      { path: a.path, line: 0, column: 10 },
    ]);
    // Several, each with its class, or the object it's in.
    const b = {
      path: `${project}/b.ts`,
      text:
        'interface Pet { name(): string }\n' +
        "class Cat implements Pet { name() { return 'cat'; } }\n" +
        "const dog: Pet = { name() { return 'dog'; } };\n",
    };
    writeFileSync(b.path, b.text);
    expect(await servers.implementations(project, b, at(0, 16))).toEqual([
      { path: b.path, line: 2, column: 19, name: 'dog', kind: 'variable' },
      { path: b.path, line: 1, column: 27, name: 'Cat', kind: 'class' },
    ]);
    // The declaration's lines, Quick Definition's: the whole function.
    const c = { path: `${project}/c.ts`, text: 'function f() {\n  return 1;\n}\nf();\n' };
    writeFileSync(c.path, c.text);
    expect(await servers.definitionSpans(project, c, at(3, 0))).toEqual([
      { path: c.path, line: 0, column: 9, first: 0, last: 2 },
    ]);
  }, 60_000);

  it('finds a function’s callers, and theirs, with where they call it, and what it calls', async () => {
    const project = `${root}/ts-calls`;
    rmSync(project, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project);
    writeFileSync(join(project, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }');
    const a = {
      path: `${project}/a.ts`,
      text:
        'export function area() { return 1; }\n' +
        'function twice() { return area() + area(); }\n' +
        'export function top() { return twice(); }\n',
    };
    writeFileSync(a.path, a.text);
    const servers = pool(undefined, { patience: 60_000 });
    const [root_] = (await servers.prepareCalls(project, a, at(0, 17))) ?? [];
    expect(root_).toMatchObject({ name: 'area', path: a.path, at: { line: 0, column: 16 } });
    const callers = (await servers.incomingCalls(project, a.path, root_?.item)) ?? [];
    expect(callers).toMatchObject([
      {
        name: 'twice',
        path: a.path,
        at: { line: 1, column: 9 },
        calls: [
          { line: 1, column: 26 },
          { line: 1, column: 35 },
        ],
      },
    ]);
    expect(await servers.incomingCalls(project, a.path, callers[0]?.item)).toMatchObject([
      { name: 'top', at: { line: 2, column: 16 }, calls: [{ line: 2, column: 31 }] },
    ]);
    // And what each calls, where: in the caller's own file.
    const [top] = (await servers.prepareCalls(project, a, at(2, 17))) ?? [];
    const callees = (await servers.outgoingCalls(project, a.path, top?.item)) ?? [];
    expect(callees).toMatchObject([
      { name: 'twice', at: { line: 1, column: 9 }, calls: [{ line: 2, column: 31 }] },
    ]);
    expect(await servers.outgoingCalls(project, a.path, callees[0]?.item)).toMatchObject([
      {
        name: 'area',
        at: { line: 0, column: 16 },
        calls: [
          { line: 1, column: 26 },
          { line: 1, column: 35 },
        ],
      },
    ]);
  }, 60_000);

  it('organizes a file’s imports: the unused gone, the rest in order', async () => {
    const project = `${root}/ts-imports`;
    rmSync(project, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project);
    writeFileSync(join(project, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }');
    writeFileSync(join(project, 'a.ts'), 'export const a = 1;\nexport const z = 2;\n');
    const b = {
      path: `${project}/b.ts`,
      text: "import { z, a } from './a';\nimport { readFileSync } from 'node:fs';\nconsole.log(a, z);\n",
    };
    writeFileSync(b.path, b.text);
    const servers = pool(undefined, { patience: 60_000 });
    const edits = (await servers.organizeImports(project, b)) ?? [];
    expect(edits).toEqual([
      {
        from: { line: 0, column: 0 },
        to: { line: 1, column: 0 },
        text: "import { a, z } from './a';\n",
      },
      { from: { line: 1, column: 0 }, to: { line: 2, column: 0 }, text: '' },
    ]);
    // Organized already: the same text again (measured), which the editor takes as no change.
    const done = { ...b, text: "import { a, z } from './a';\nconsole.log(a, z);\n" };
    expect(await servers.organizeImports(project, done)).toEqual([
      {
        from: { line: 0, column: 0 },
        to: { line: 1, column: 0 },
        text: "import { a, z } from './a';\n",
      },
    ]);
  }, 60_000);

  it('finds a file’s problems, in unsaved text too', async () => {
    const project = `${root}/ts`;
    const bad = { path: `${project}/bad.ts`, text: 'const n: number = "x";\nexport {};\n' };
    writeFileSync(bad.path, bad.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.problems(project, bad)).toEqual(
      expect.arrayContaining([
        {
          from: { line: 0, column: 6 },
          to: { line: 0, column: 7 },
          severity: 'error',
          message: "Type 'string' is not assignable to type 'number'.",
          source: 'ts',
          code: '2322',
          unused: false,
          deprecated: false,
        },
        // Declared, never read: a hint, shown as unused.
        expect.objectContaining({ severity: 'hint', code: '6133', unused: true }),
      ]),
    );
    // Edited, not saved: none.
    expect(await servers.problems(project, { ...bad, text: 'export const n = 1;\n' })).toEqual([]);
  }, 60_000);

  it('answers as files are after they change on disk, without being started again', async () => {
    // The review of 2026-11-15, item 1's steps.
    const project = `${root}/ts-disk`;
    rmSync(project, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project);
    writeFileSync(
      join(project, 'tsconfig.json'),
      '{ "compilerOptions": { "strict": true }, "include": ["*.ts"] }',
    );
    const lib = `${project}/lib.ts`;
    writeFileSync(
      lib,
      'export function area(width: number, height: number) {\n  return width * height;\n}\n',
    );
    const calls = "import { area } from './lib';\narea(2, 3);\n";
    writeFileSync(`${project}/main.ts`, calls);
    writeFileSync(`${project}/other.ts`, calls);
    const main = { path: `${project}/main.ts`, text: calls };
    const servers = pool(undefined, { patience: 60_000 });
    const usagesOfArea = async () =>
      (
        (await servers.usages(
          project,
          { path: lib, text: readFileSync(lib, 'utf8') },
          at(0, 17),
        )) ?? []
      )
        .filter((place) => place.path !== lib)
        .map((place) => `${place.path.slice(project.length + 1)}:${String(place.line)}`)
        .sort();
    // 1. No problems; area used in both. Asking sends lib.ts, open in the server from here.
    expect(await servers.problems(project, main)).toEqual([]);
    expect(await usagesOfArea()).toEqual(['main.ts:1', 'other.ts:1']);
    // 2. lib.ts rewritten on disk: main.ts's call is wrong.
    writeFileSync(
      lib,
      'export function area(size: { width: number; height: number }) {\n  return size.width * size.height;\n}\n',
    );
    await expect
      .poll(async () => (await servers.problems(project, main))?.map((p) => p.message), {
        timeout: 10_000,
        interval: 200,
      })
      .toEqual(['Expected 1 arguments, but got 2.']);
    // 3. A call added to other.ts, and added.ts made with one: all four.
    writeFileSync(
      `${project}/other.ts`,
      "import { area } from './lib';\narea({ width: 2, height: 3 });\narea({ width: 1, height: 1 });\n",
    );
    writeFileSync(
      `${project}/added.ts`,
      "import { area } from './lib';\narea({ width: 4, height: 5 });\n",
    );
    await expect
      .poll(usagesOfArea, { timeout: 10_000, interval: 200 })
      .toEqual(['added.ts:1', 'main.ts:1', 'other.ts:1', 'other.ts:2']);
    expect(servers.size).toBe(1);
  }, 60_000);

  it('completes a member, and a function from another file with its import', async () => {
    const project = `${root}/ts`;
    writeFileSync(join(project, 'values.ts'), 'export const value = { alpha: 1, beta: "b" };\n');
    const main = {
      path: `${project}/complete.ts`,
      text: "import { value } from './values';\nvalue.al\ntarg\n",
    };
    writeFileSync(main.path, main.text);
    const servers = pool(undefined, { patience: 60_000 });
    const members = await servers.completions(project, main, at(1, 8));
    // Every member: the client matches them to what's typed.
    expect(members?.items.map((c) => [c.label, c.kind])).toEqual([
      // LSP's Field: TypeScript's kind for an object's members (measured).
      ['alpha', 'field'],
      ['beta', 'field'],
    ]);
    const names = await servers.completions(project, main, at(2, 4));
    const target = names?.items.find((c) => c.label === 'target');
    expect(target).toMatchObject({ kind: 'function', description: './a' });
    // Its import only when asked about it (measured).
    expect(target?.extraEdits).toBeUndefined();
    expect(await servers.completionDetails(project, main.path, target?.resolve)).toEqual({
      edits: [
        {
          from: { line: 0, column: 0 },
          to: { line: 0, column: 0 },
          // In the file's quotes.
          text: "import { target } from './a';\n",
        },
      ],
    });
    // What one is, only when asked too (measured).
    const value = names?.items.find((c) => c.label === 'parseInt');
    const { documentation } = (await servers.completionDetails(
      project,
      main.path,
      value?.resolve,
    )) as CompletionDetails;
    expect(documentation).toMatch(
      /^```typescript\nfunction parseInt\(string: string, radix\?: number\): number\n```\n\nConverts a string/,
    );
  }, 60_000);

  it('says what a symbol is: its definition, and its documentation, as Markdown', async () => {
    const project = `${root}/ts`;
    writeFileSync(
      join(project, 'documented.ts'),
      '/**\n * Counts the things.\n * @param count How many.\n */\nexport function tally(count: number) {\n  return count;\n}\n',
    );
    const main = {
      path: `${project}/hover.ts`,
      text: "import { tally } from './documented';\ntally(2);\n",
    };
    writeFileSync(main.path, main.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.hover(project, main, at(1, 2))).toEqual({
      text: '```typescript\n(alias) function tally(count: number): number\n```\nCounts the things.\n\n*@param* `count` — How many.',
    });
    // Nothing there: none.
    expect(await servers.hover(project, main, at(2, 0))).toBeNull();
  }, 60_000);

  it('changes the imports of a file renamed, before it’s renamed', async () => {
    const project = `${root}/ts`;
    writeFileSync(`${project}/sums.ts`, 'export const sum = 1;\n');
    const user = { path: `${project}/totals.ts`, text: "import { sum } from './sums';\nsum;\n" };
    writeFileSync(user.path, user.text);
    const servers = pool(undefined, { patience: 60_000 });
    // Open, so the server has the project loaded, as the editor has it.
    servers.open(project, user);
    // Where it's referred to, by the same: nothing's renamed.
    expect(await servers.fileUsages(project, `${project}/sums.ts`)).toEqual([
      { path: user.path, line: 0, column: 21, length: 6 },
    ]);
    const edits = await servers.willRename(project, `${project}/sums.ts`, `${project}/adds.ts`);
    expect(edits).toEqual([
      {
        path: user.path,
        edits: [{ from: { line: 0, column: 21 }, to: { line: 0, column: 27 }, text: './adds' }],
      },
    ]);
  }, 60_000);

  it('changes the imports of a folder’s files as the folder’s renamed, asking once for all of them', async () => {
    const project = `${root}/ts`;
    mkdirSync(`${project}/lib/deep`, { recursive: true });
    writeFileSync(`${project}/lib/sums.ts`, 'export const sum = 1;\n');
    // An import between two of the folder's files, which go together: it stays as it is.
    writeFileSync(
      `${project}/lib/deep/products.ts`,
      "import { sum } from '../sums';\nexport const product = sum * 2;\n",
    );
    // Not a server's: left out.
    writeFileSync(`${project}/lib/notes.txt`, 'notes\n');
    const user = {
      path: `${project}/report.ts`,
      // On one line: the edits, one from each file's answer, in order along it.
      text: "import { product } from './lib/deep/products'; import { sum } from './lib/sums';\n",
    };
    writeFileSync(user.path, user.text);
    const servers = pool(undefined, { patience: 60_000 });
    servers.open(project, user);
    const edits = await servers.willRename(project, `${project}/lib`, `${project}/util`);
    expect(edits).toEqual([
      {
        path: user.path,
        // One list for the file, in order, though the server gives one per file renamed.
        edits: [
          {
            from: { line: 0, column: 25 },
            to: { line: 0, column: 44 },
            text: './util/deep/products',
          },
          { from: { line: 0, column: 68 }, to: { line: 0, column: 78 }, text: './util/sums' },
        ],
      },
    ]);
  }, 60_000);

  it('tells a class from its constructor where `new` goes to both', async () => {
    const project = `${root}/ts`;
    writeFileSync(
      `${project}/figure.ts`,
      'export class Figure {\n  constructor(public x: number) {}\n}\n',
    );
    const user = {
      path: `${project}/draw.ts`,
      text: "import { Figure } from './figure';\nnew Figure(1);\n",
    };
    writeFileSync(user.path, user.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.definitions(project, user, at(1, 6))).toEqual([
      { path: `${project}/figure.ts`, line: 0, column: 13, name: 'Figure', kind: 'class' },
      {
        path: `${project}/figure.ts`,
        line: 1,
        column: 2,
        name: 'constructor',
        kind: 'constructor',
      },
    ]);
  }, 60_000);

  it('renames a function everywhere from where it’s used, not with an alias in the import', async () => {
    const project = `${root}/ts`;
    writeFileSync(`${project}/tally.ts`, 'export function tally(n: number) {\n  return n;\n}\n');
    const user = {
      path: `${project}/counts.ts`,
      text: "import { tally } from './tally';\ntally(1);\nconst s = 'x';\n",
    };
    writeFileSync(user.path, user.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.renaming(project, user, at(1, 2))).toEqual({
      from: { line: 1, column: 0 },
      to: { line: 1, column: 5 },
      name: 'tally',
    });
    const edits = await servers.rename(project, user, at(1, 2), 'count');
    const columns = (path: string) =>
      (edits as FileEdits[])
        .find((file) => file.path === path)
        ?.edits.map((edit) => [edit.from.line, edit.from.column, edit.text]);
    expect(columns(`${project}/tally.ts`)).toEqual([[0, 16, 'count']]);
    expect(columns(user.path)).toEqual([
      [0, 9, 'count'],
      [1, 0, 'count'],
    ]);
    // A string: TypeScript's words for why not.
    expect(await servers.renaming(project, user, at(2, 11))).toEqual({
      refused: 'You cannot rename this element.',
    });
  }, 60_000);

  it('says what’s called at a place: its signature, and the parameter the place is at', async () => {
    const project = `${root}/ts`;
    const main = {
      path: `${project}/called.ts`,
      text: 'function add(a: number, b = 2) { return a + b; }\nadd(1, \n',
    };
    writeFileSync(main.path, main.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.signatures(project, main, at(1, 7))).toEqual({
      signatures: [
        {
          label: 'add(a: number, b?: number): number',
          parameters: [
            { from: 4, to: 13 },
            { from: 15, to: 25 },
          ],
          active: 1,
        },
      ],
      active: 0,
    });
    // Outside the call: nothing.
    expect(await servers.signatures(project, main, at(0, 0))).toBeNull();
  }, 60_000);

  it('offers the fixes for the problem at the caret, as edits', async () => {
    const project = `${root}/ts`;
    const main = { path: `${project}/fix.ts`, text: "target();\nconst n: number = 'x';\n" };
    writeFileSync(main.path, main.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.contextActions(project, main, at(0, 2))).toContainEqual({
      title: 'Add import from "./a"',
      kind: 'quickfix',
      edits: [
        {
          from: { line: 0, column: 0 },
          to: { line: 0, column: 0 },
          text: 'import { target } from "./a";\n\n',
        },
      ],
    });
    // Where there's no problem, none (measured: it offers fixes only for the problems it's given).
    expect(await servers.contextActions(project, main, at(1, 0))).toEqual([]);
  }, 60_000);

  it('highlights a symbol where it is in its file, not another of the same name', async () => {
    const project = `${root}/ts`;
    const c = {
      path: `${project}/c.ts`,
      text: [
        'export function a() {',
        '  const extra = 1;',
        '  return extra;',
        '}',
        'export function b() {',
        '  const extra = 2;',
        '  return extra;',
        '}',
        '',
      ].join('\n'),
    };
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.highlights(project, c, at(2, 10))).toEqual([
      { from: { line: 1, column: 8 }, to: { line: 1, column: 13 }, write: true },
      { from: { line: 2, column: 9 }, to: { line: 2, column: 14 }, write: false },
    ]);
  }, 60_000);

  it('highlights where a function ends, at a `return` or a `throw`; a loop, at its `break`', async () => {
    const project = `${root}/ts`;
    const c = {
      path: `${project}/exits.ts`,
      text: [
        'export function a(n: number) {',
        "  if (n > 1) throw new Error('x');",
        '  const inner = () => { return 2; };',
        '  for (const _ of [1]) break;',
        '  return inner();',
        '}',
        '',
      ].join('\n'),
    };
    const servers = pool(undefined, { patience: 60_000 });
    const lines = async (line: number, column: number) =>
      (await servers.highlights(project, c, at(line, column)))?.map(({ from }) => from.line).sort();
    expect(await lines(4, 2)).toEqual([1, 4]);
    expect(await lines(1, 13)).toEqual([1, 4]);
    expect(await lines(2, 24)).toEqual([2]);
    expect(await lines(3, 23)).toEqual([3, 3]);
  }, 60_000);
});

describe('highlights a name reached through a module’s exports', () => {
  it('marks its declaration as written, where the server’s highlights have none', async () => {
    expect(await pool([fake('refers')]).highlights(root, file, at(0, 0))).toEqual([
      { from: { line: 0, column: 0 }, to: { line: 0, column: 1 }, write: true },
      { from: { line: 2, column: 0 }, to: { line: 2, column: 1 }, write: false },
    ]);
  });

  it('has its usages as they are in a file that isn’t there, or of another language', async () => {
    writeFileSync(`${root}/other.txt`, 'x');
    const found = await pool([fake('refers')]).usages(root, file, at(0, 0));
    expect(found).toEqual([
      { path: `${root}/a.fake`, line: 2, column: 0 },
      { path: `${root}/gone.fake`, line: 0, column: 0 },
      { path: `${root}/other.txt`, line: 0, column: 0 },
    ]);
  });

  it('highlights it from its references, where the server’s highlights have none', async () => {
    // As eslint-plugin-react-hooks' `configs`: a constant exported by name, reached as a member of
    // the module (TypeScript 7 highlights none of it, measured, but finds its references).
    const project = `${root}/alias`;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project, { recursive: true });
    writeFileSync(
      join(project, 'tsconfig.json'),
      '{ "compilerOptions": { "esModuleInterop": true }, "include": ["src"] }',
    );
    const plugin = join(project, 'node_modules', 'plugin');
    mkdirSync(join(plugin, 'cjs'), { recursive: true });
    writeFileSync(join(plugin, 'package.json'), '{ "name": "plugin", "types": "./index.d.ts" }');
    writeFileSync(join(plugin, 'index.d.ts'), "export * from './cjs/plugin';\n");
    writeFileSync(
      join(plugin, 'cjs', 'plugin.d.ts'),
      'declare const configs: { recommended: number };\nexport { configs };\n',
    );
    // Outside the project's files, as an eslint.config.js is.
    const main = {
      path: `${project}/main.js`,
      text: "import plugin from 'plugin';\nplugin.configs.recommended;\nplugin.configs;\n",
    };
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.highlights(project, main, at(1, 9))).toEqual([
      { from: { line: 1, column: 7 }, to: { line: 1, column: 14 }, write: false },
      { from: { line: 2, column: 7 }, to: { line: 2, column: 14 }, write: false },
    ]);
  }, 60_000);
});

describe('file structure, from the real servers', () => {
  it('is a TypeScript file’s types, their members, and its functions', async () => {
    const project = `${root}/ts`;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }');
    const shapes = {
      path: `${project}/shapes.ts`,
      text: [
        'export class Square {',
        '  side = 1;',
        '  area(): number { return this.side ** 2; }',
        '}',
        'export function make(): Square { return new Square(); }',
        '',
      ].join('\n'),
    };
    const found = await pool(undefined, { patience: 60_000 }).structure(project, shapes);
    expect(outline(found ?? [])).toEqual([
      'Square class',
      'Square.side property',
      'Square.area method',
      'make function',
    ]);
    expect(found?.[0]).toMatchObject({
      from: { line: 0, column: 0 },
      to: { line: 3, column: 1 },
      at: { line: 0, column: 13 },
    });
  }, 60_000);

  it('is a Python file’s classes, their methods, and its functions', async () => {
    const project = `${root}/py`;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project, { recursive: true });
    const shapes = {
      path: `${project}/shapes.py`,
      text: 'class Square:\n    def area(self):\n        return 1\n\ndef make():\n    return Square()\n',
    };
    const found = await pool(undefined, { patience: 60_000 }).structure(project, shapes);
    expect(outline(found ?? [])).toEqual(
      expect.arrayContaining(['Square class', 'Square.area method', 'make function']),
    );
  }, 60_000);

  it('is a script’s functions, their variables in them, though the server lists them flat', async () => {
    const project = `${root}/sh`;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project, { recursive: true });
    const script = {
      path: `${project}/structure.sh`,
      text: 'NAME=1\ngreet() { local who=$1; echo hi; }\nfunction bye { echo bye; }\n',
    };
    const found = await pool(undefined, { patience: 60_000 }).structure(project, script);
    expect(outline(found ?? [])).toEqual([
      'NAME variable',
      'greet function',
      'greet.who variable',
      'bye function',
    ]);
  }, 60_000);
});

describe('formatting, by the real servers', () => {
  const options = { tabSize: 2, insertSpaces: true };
  /** `text` with `edits` made, the last first. */
  const applied = (text: string, edits: FileEdits['edits']) => {
    const lines = text.split('\n');
    const offset = (at: { line: number; column: number }) =>
      lines.slice(0, at.line).reduce((n, line) => n + line.length + 1, 0) + at.column;
    return [...edits]
      .sort((a, b) => offset(b.from) - offset(a.from))
      .reduce((t, e) => t.slice(0, offset(e.from)) + e.text + t.slice(offset(e.to)), text);
  };

  it('formats a TypeScript file, or the lines selected', async () => {
    const project = `${root}/ts`;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }');
    const text = 'function f( a:number ){\nreturn a+1}\nconst x={a:1}\n';
    const messy = { path: `${project}/messy.ts`, text };
    const servers = pool(undefined, { patience: 60_000 });
    const all = (await servers.format(project, messy, options)) as FileEdits['edits'];
    expect(applied(text, all)).toBe(
      'function f(a: number) {\n  return a + 1\n}\nconst x = { a: 1 }\n',
    );
    const third = { from: { line: 2, column: 0 }, to: { line: 2, column: 13 } };
    const part = (await servers.format(project, messy, options, third)) as FileEdits['edits'];
    expect(applied(text, part)).toBe('function f( a:number ){\nreturn a+1}\nconst x = { a: 1 }\n');
  }, 60_000);

  it('formats a YAML file; a Python file not without Ruff, basedpyright doesn’t format', async () => {
    const yaml = { path: `${root}/yaml/messy.yaml`, text: 'a:   1\nb:\n    - x\n' };
    const { mkdirSync } = await import('node:fs');
    mkdirSync(`${root}/yaml`, { recursive: true });
    mkdirSync(`${root}/py`, { recursive: true });
    const servers = pool(undefined, { patience: 60_000 });
    const edits = (await servers.format(`${root}/yaml`, yaml, options)) as FileEdits['edits'];
    expect(applied(yaml.text, edits)).toBe('a: 1\nb:\n  - x\n');
    const python = { path: `${root}/py/messy.py`, text: 'x  =  1\n' };
    const alone = { ...pythonServer(), formatter: undefined };
    expect(await pool([alone], { patience: 60_000 }).format(`${root}/py`, python, options)).toEqual(
      { refused: NO_FORMATTING },
    );
  }, 60_000);

  // Ruff is here once `npm run tools -w @cerebro-ide/servers` has put it there.
  it.skipIf(!ruffServer())(
    'formats a Python file with Ruff, or the lines selected',
    async () => {
      const { mkdirSync } = await import('node:fs');
      mkdirSync(`${root}/ruff`, { recursive: true });
      writeFileSync(join(root, 'ruff', 'ruff.toml'), '[format]\nquote-style = "single"\n');
      const text = 'x  =  "1"\ny  =  "2"\n';
      const python = { path: `${root}/ruff/messy.py`, text };
      const servers = pool(undefined, { patience: 60_000 });
      const all = (await servers.format(`${root}/ruff`, python, options)) as FileEdits['edits'];
      // As the project's Ruff settings say.
      expect(applied(text, all)).toBe("x = '1'\ny = '2'\n");
      const second = { from: { line: 1, column: 0 }, to: { line: 1, column: 10 } };
      const part = (await servers.format(
        `${root}/ruff`,
        python,
        options,
        second,
      )) as FileEdits['edits'];
      expect(applied(text, part)).toBe('x  =  "1"\ny = \'2\'\n');
    },
    60_000,
  );

  it('formats a script through shfmt, and nothing without it', async () => {
    const { mkdirSync } = await import('node:fs');
    mkdirSync(`${root}/sh`, { recursive: true });
    const script = { path: `${root}/sh/messy.sh`, text: 'f() {\necho  hi\n}\n' };
    const servers = pool(undefined, { patience: 60_000 });
    const edits = (await servers.format(`${root}/sh`, script, options)) as FileEdits['edits'];
    // Without shfmt on the PATH, ours or the user's, bash-language-server answers no edits (measured).
    const shfmt =
      existsSync(fileURLToPath(new URL('../../servers/tools/shfmt-LICENSE', import.meta.url))) ||
      spawnSync(process.platform === 'win32' ? 'where' : 'which', ['shfmt']).status === 0;
    expect(applied(script.text, edits)).toBe(shfmt ? 'f() {\n  echo hi\n}\n' : script.text);
  }, 60_000);
});

describe('folds, by the real servers', () => {
  it('fold a TypeScript file’s imports, comments, blocks and regions; a YAML file’s too', async () => {
    const project = `${root}/tsf`;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'tsconfig.json'), '{}');
    const text = [
      "import { a } from './a';",
      "import { b } from './b';",
      '/**',
      ' * Docs.',
      ' */',
      'export function run() {',
      '  return 1;',
      '}',
      '// #region Setup',
      'const z = 1;',
      '// #endregion',
      '',
    ].join('\n');
    const servers = pool(undefined, { patience: 60_000 });
    // As measured: the block from the space before its brace, the region named.
    expect(await servers.folds(project, { path: `${project}/f.ts`, text })).toEqual([
      { from: { line: 0, column: 0 }, to: { line: 1, column: 24 }, kind: 'imports' },
      { from: { line: 2, column: 0 }, to: { line: 4, column: 3 }, kind: 'comment' },
      { from: { line: 5, column: 21 }, to: { line: 7, column: 1 } },
      {
        from: { line: 8, column: 0 },
        to: { line: 10, column: 13 },
        kind: 'region',
        collapsedText: 'Setup',
      },
    ]);
    mkdirSync(`${root}/yaml`, { recursive: true });
    const yaml = { path: `${root}/yaml/f.yaml`, text: 'a:\n  b: 1\n' };
    expect(await servers.folds(`${root}/yaml`, yaml)).toEqual([
      { from: { line: 0, column: 0 }, to: { line: 1, column: 6 } },
    ]);
  }, 60_000);

  it('are none for a Python file: basedpyright doesn’t fold', async () => {
    const { mkdirSync } = await import('node:fs');
    mkdirSync(`${root}/py`, { recursive: true });
    const python = { path: `${root}/py/f.py`, text: 'def f():\n    pass\n' };
    expect(await pool(undefined, { patience: 60_000 }).folds(`${root}/py`, python)).toBeNull();
  }, 60_000);
});

describe('inlay hints', () => {
  it('read as the code would with them, a long one cut short', () => {
    const position = { line: 1, character: 2 };
    const at = { line: 1, column: 2 };
    expect(
      inlaysOf([
        { position, label: [{ value: ': ' }, { value: 'string' }], kind: 1, paddingLeft: true },
        { position, label: '-> str', kind: 1, paddingLeft: true },
        { position, label: [{ value: 'text' }, { value: ':' }], kind: 2, paddingRight: true },
        { position, label: 'left=', kind: 2 },
        { position, label: '= 0', paddingLeft: true },
        { position, label: `: ${'x'.repeat(50)}`, kind: 1 },
      ]),
    ).toEqual([
      { ...at, text: ': string', kind: 'type' },
      { ...at, text: ' -> str', kind: 'type' },
      { ...at, text: 'text: ', kind: 'parameter' },
      { ...at, text: 'left=', kind: 'parameter' },
      { ...at, text: ' = 0', kind: 'value' },
      { ...at, text: `: ${'x'.repeat(37)}…`, kind: 'type' },
    ]);
    expect(inlaysOf(null)).toEqual([]);
  });

  it('say where the types and parameters they name are, but not one cut off', () => {
    const position = { line: 1, character: 2 };
    const location = {
      uri: 'file:///s.ts',
      range: { start: { line: 4, character: 9 }, end: { line: 4, character: 12 } },
    };
    const to = { path: '/s.ts', line: 4, column: 9 };
    const linksOf = (label: unknown, paddingLeft = false) =>
      inlaysOf([{ position, label, kind: 1, paddingLeft }], 'linux')[0]?.links;
    expect(linksOf([{ value: ': ' }, { value: 'Box', location }, { value: '[]' }])).toEqual([
      { from: 2, to: 5, at: to },
    ]);
    // After the space before the hint.
    expect(linksOf([{ value: '-> ' }, { value: 'Box', location }], true)).toEqual([
      { from: 4, to: 7, at: to },
    ]);
    // Cut short: as much of it as shows, and none that doesn't.
    expect(
      linksOf([
        { value: 'x'.repeat(37) },
        { value: 'Box', location },
        { value: '<' },
        { value: 'Box', location },
      ]),
    ).toEqual([{ from: 37, to: 39, at: to }]);
    expect(linksOf(': Box')).toBeUndefined();
  });

  it('are none from a server that gives none', async () => {
    expect(await pool([fake('links')]).inlays(root, file)).toBeNull();
  });

  it('are TypeScript’s and Python’s servers’, of the whole file', async () => {
    const { mkdirSync } = await import('node:fs');
    const project = `${root}/tsi`;
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'tsconfig.json'), '{}');
    const text = [
      'enum Colour { Red }',
      'function pad(text: string, colour: Colour) { return text + colour; }',
      'const colour = Colour.Red;',
      "const all = [pad('a', colour)];",
    ].join('\n');
    const servers = pool(undefined, { patience: 60_000 });
    // The argument named as its parameter isn't told again.
    const path = `${project}/i.ts`;
    expect(await servers.inlays(project, { path, text })).toEqual([
      { line: 0, column: 17, text: ' = 0', kind: 'value' },
      { line: 1, column: 42, text: ': string', kind: 'type' },
      {
        line: 2,
        column: 12,
        text: ': Colour.Red',
        kind: 'type',
        links: [{ from: 2, to: 8, at: { path, line: 0, column: 5 } }],
      },
      { line: 3, column: 9, text: ': string[]', kind: 'type' },
      {
        line: 3,
        column: 17,
        text: 'text: ',
        kind: 'parameter',
        links: [{ from: 0, to: 4, at: { path, line: 1, column: 13 } }],
      },
    ]);
    mkdirSync(`${root}/pyi`, { recursive: true });
    const python = { path: `${root}/pyi/i.py`, text: 'def f(n: int):\n    return n\n\nf(1)' };
    expect(await servers.inlays(`${root}/pyi`, python)).toEqual([
      { line: 0, column: 13, text: ' -> int', kind: 'type' },
      { line: 3, column: 2, text: 'n=', kind: 'parameter' },
    ]);
  }, 60_000);
});

describe('gutter markers, from TypeScript’s server', () => {
  it('marks what a member implements or overrides, and what implements or overrides it', async () => {
    const project = `${root}/tsm`;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'tsconfig.json'), '{}');
    writeFileSync(
      join(project, 'shape.ts'),
      'export interface Shape {\n  area(): number;\n  name: string;\n}\n',
    );
    const base = [
      "import { Shape } from './shape';",
      'export abstract class Base implements Shape {',
      "  name = 'b';",
      '  abstract area(): number;',
      "  describe() { return 'x'; }",
      '}',
      '',
    ].join('\n');
    writeFileSync(join(project, 'base.ts'), base);
    writeFileSync(
      join(project, 'square.ts'),
      [
        "import { Base } from './base';",
        'export class Square extends Base {',
        '  area() { return 1; }',
        "  describe() { return 'sq'; }",
        '  own() {}',
        '}',
        '',
      ].join('\n'),
    );
    const servers = pool(undefined, { patience: 60_000 });
    const markers = await servers.markers(project, { path: `${project}/base.ts`, text: base });
    const at = (file: string, line: number, column: number) => ({
      path: `${project}/${file}`,
      line,
      column,
    });
    expect(markers).toEqual([
      {
        line: 1,
        kind: 'implemented',
        name: 'Base',
        targets: [{ ...at('square.ts', 1, 13), name: 'Square' }],
        owners: ['Square'],
      },
      {
        line: 2,
        kind: 'implements',
        name: 'name',
        targets: [{ ...at('shape.ts', 2, 2), name: 'Shape' }],
        owners: ['Shape'],
      },
      {
        line: 3,
        kind: 'implements',
        name: 'area',
        targets: [{ ...at('shape.ts', 1, 2), name: 'Shape' }],
        owners: ['Shape'],
      },
      {
        line: 3,
        kind: 'implemented',
        name: 'area',
        targets: [{ ...at('square.ts', 2, 2), name: 'Square' }],
        owners: ['Square'],
      },
      {
        line: 4,
        kind: 'overridden',
        name: 'describe',
        targets: [{ ...at('square.ts', 3, 2), name: 'Square' }],
        owners: ['Square'],
      },
    ]);
    // From the subclass, in a file never opened: up to the nearest base, through the files above.
    const square = await servers.markers(project, {
      path: `${project}/square.ts`,
      text: readFileSync(join(project, 'square.ts'), 'utf8'),
    });
    expect(square).toEqual([
      {
        line: 2,
        kind: 'implements',
        name: 'area',
        targets: [{ ...at('base.ts', 3, 11), name: 'Base' }],
        owners: ['Base'],
      },
      {
        line: 3,
        kind: 'overrides',
        name: 'describe',
        targets: [{ ...at('base.ts', 4, 2), name: 'Base' }],
        owners: ['Base'],
      },
    ]);
  }, 60_000);
});

describe('basedpyright, for Python', () => {
  it('goes to a definition and finds usages, precisely, in unsaved text too', async () => {
    const project = `${root}/py`;
    rmSync(project, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project);
    writeFileSync(join(project, 'a.py'), 'def target():\n    pass\n\ndef other():\n    pass\n');
    // Never opened: found all the same, with no project file (pyright's project is the folder).
    writeFileSync(join(project, 'c.py'), 'import a\n\na.other()\n');
    const b = { path: `${project}/b.py`, text: 'from a import target\ntarget()\n' };
    writeFileSync(b.path, b.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.definitions(project, b, at(1, 2))).toEqual([
      { path: `${project}/a.py`, line: 0, column: 4 },
    ]);
    // Edited, not saved: answered as the UI has it.
    const edited = { ...b, text: 'from a import other\n\nother()\n' };
    expect(await servers.definitions(project, edited, at(2, 1))).toEqual([
      { path: `${project}/a.py`, line: 3, column: 4 },
    ]);
    const usages = await servers.usages(
      project,
      { path: `${project}/a.py`, text: readFileSync(join(project, 'a.py'), 'utf8') },
      at(3, 5),
    );
    expect(usages).toEqual(
      expect.arrayContaining([
        { path: `${project}/b.py`, line: 2, column: 0 },
        { path: `${project}/c.py`, line: 2, column: 2 },
      ]),
    );
    expect(usages).not.toContainEqual({ path: `${project}/a.py`, line: 3, column: 4 });
  }, 60_000);

  it('answers as files are after they change on disk, without being started again', async () => {
    // The review of 2026-11-15, item 1's steps, in Python.
    const project = `${root}/py-disk`;
    rmSync(project, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project);
    const lib = `${project}/lib.py`;
    writeFileSync(lib, 'def area(width: int, height: int) -> int:\n    return width * height\n');
    const calls = 'from lib import area\narea(2, 3)\n';
    writeFileSync(`${project}/main.py`, calls);
    writeFileSync(`${project}/other.py`, calls);
    const main = { path: `${project}/main.py`, text: calls };
    const servers = pool(undefined, { patience: 60_000 });
    const usagesOfArea = async () =>
      (
        (await servers.usages(project, { path: lib, text: readFileSync(lib, 'utf8') }, at(0, 5))) ??
        []
      )
        .filter((place) => place.path !== lib)
        .map((place) => `${place.path.slice(project.length + 1)}:${String(place.line)}`)
        .sort();
    const errors = async () =>
      ((await servers.problems(project, main)) ?? [])
        .filter((p) => p.severity === 'error')
        .map((p) => p.code);
    // 1. No errors; area used in both. Asking sends lib.py, open in the server from here.
    expect(await errors()).toEqual([]);
    expect(await usagesOfArea()).toEqual(['main.py:0', 'main.py:1', 'other.py:0', 'other.py:1']);
    // 2. lib.py rewritten on disk: main.py's call is wrong.
    writeFileSync(lib, 'def area(size: tuple[int, int]) -> int:\n    return size[0] * size[1]\n');
    await expect.poll(errors, { timeout: 10_000, interval: 200 }).toEqual(['reportCallIssue']);
    // 3. A call added to other.py, and added.py made with one: all of them.
    writeFileSync(`${project}/other.py`, `${calls}area((1, 1))\n`);
    writeFileSync(`${project}/added.py`, 'from lib import area\narea((4, 5))\n');
    await expect
      .poll(usagesOfArea, { timeout: 10_000, interval: 200 })
      .toEqual([
        'added.py:0',
        'added.py:1',
        'main.py:0',
        'main.py:1',
        'other.py:0',
        'other.py:1',
        'other.py:2',
      ]);
    expect(servers.size).toBe(1);
  }, 60_000);

  it('finds a file’s problems, in unsaved text too', async () => {
    const project = `${root}/py`;
    const bad = { path: `${project}/bad.py`, text: 'x: int = "s"\n' };
    writeFileSync(bad.path, bad.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.problems(project, bad)).toEqual([
      expect.objectContaining({
        from: { line: 0, column: 9 },
        to: { line: 0, column: 12 },
        severity: 'error',
        source: 'basedpyright',
        code: 'reportAssignmentType',
      }),
    ]);
    expect(await servers.problems(project, { ...bad, text: 'x: int = 1\n' })).toEqual([]);
  }, 60_000);

  it('completes a name from another file, with its import', async () => {
    const project = `${root}/py`;
    const main = { path: `${project}/complete.py`, text: 'targ\n' };
    writeFileSync(main.path, main.text);
    const servers = pool(undefined, { patience: 60_000 });
    const found = await servers.completions(project, main, at(0, 4));
    // Only what matches so far: asked again as typed.
    expect(found?.incomplete).toBe(true);
    expect(found?.items).toContainEqual(
      expect.objectContaining({
        label: 'target',
        kind: 'function',
        description: 'a',
        edit: { from: { line: 0, column: 0 }, to: { line: 0, column: 4 }, text: 'target' },
        extraEdits: [
          expect.objectContaining({
            text: expect.stringContaining('from a import target') as string,
          }),
        ],
      }),
    );
  }, 60_000);

  it('says what a symbol is: its definition, and its docstring, as Markdown', async () => {
    const project = `${root}/py`;
    writeFileSync(
      join(project, 'documented.py'),
      'def walk(n: int) -> str:\n    """Walks n steps."""\n    return ""\n',
    );
    const main = { path: `${project}/hover.py`, text: 'from documented import walk\nwalk(1)\n' };
    writeFileSync(main.path, main.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.hover(project, main, at(1, 2))).toEqual({
      text: '```python\n(function) def walk(n: int) -> str\n```\n---\nWalks n steps.',
    });
  }, 60_000);

  it('renames a function where it’s defined and imported, as edits per file', async () => {
    const project = `${root}/py`;
    writeFileSync(`${project}/strolls.py`, 'def stroll():\n    pass\n');
    const user = { path: `${project}/walks.py`, text: 'from strolls import stroll\n\nstroll()\n' };
    writeFileSync(user.path, user.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.renaming(project, user, at(2, 1))).toEqual({
      from: { line: 2, column: 0 },
      to: { line: 2, column: 6 },
      name: 'stroll',
    });
    const edits = (await servers.rename(project, user, at(2, 1), 'amble')) as FileEdits[];
    expect(
      Object.fromEntries(edits.map((file) => [file.path, file.edits.map((e) => e.from)])),
    ).toEqual({
      [`${project}/strolls.py`]: [{ line: 0, column: 4 }],
      [user.path]: [
        { line: 0, column: 20 },
        { line: 2, column: 0 },
      ],
    });
  }, 60_000);

  it('says what’s called at a place: its signature, and the parameter the place is at', async () => {
    const project = `${root}/py`;
    const main = {
      path: `${project}/called.py`,
      text: 'def walk(n: int, fast: bool = False) -> str:\n    return ""\n\nwalk(1, \n',
    };
    writeFileSync(main.path, main.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.signatures(project, main, at(3, 8))).toEqual({
      signatures: [
        {
          label: '(n: int, fast: bool = False) -> str',
          parameters: [
            { from: 1, to: 7 },
            { from: 9, to: 27 },
          ],
          active: 1,
        },
      ],
      active: 0,
    });
  }, 60_000);

  it('offers the fixes for the problem at the caret, as edits', async () => {
    const project = `${root}/py`;
    const main = { path: `${project}/fix.py`, text: 'target()\n' };
    writeFileSync(main.path, main.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.contextActions(project, main, at(0, 2))).toContainEqual({
      title: 'from a import target',
      kind: 'quickfix',
      edits: [
        { from: { line: 0, column: 0 }, to: { line: 0, column: 6 }, text: 'target' },
        {
          from: { line: 0, column: 0 },
          to: { line: 0, column: 0 },
          // Two blank lines after it, as PEP 8 has after imports.
          text: 'from a import target\n\n\n',
        },
      ],
    });
  }, 60_000);

  it('highlights a symbol where it is in its file, not another of the same name', async () => {
    const project = `${root}/py`;
    const d = {
      path: `${project}/d.py`,
      text: 'def a():\n    extra = 1\n    return extra\n\ndef b():\n    extra = 2\n    return extra\n',
    };
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.highlights(project, d, at(2, 12))).toEqual([
      { from: { line: 1, column: 4 }, to: { line: 1, column: 9 }, write: true },
      { from: { line: 2, column: 11 }, to: { line: 2, column: 16 }, write: false },
    ]);
  }, 60_000);
});

describe('the type hierarchy, from TypeScript’s server and basedpyright', () => {
  it('goes up to the bases a type names, and down to the types that name it', async () => {
    const { mkdirSync } = await import('node:fs');
    const ts = `${root}/tsh`;
    mkdirSync(ts, { recursive: true });
    writeFileSync(join(ts, 'tsconfig.json'), '{}');
    const base = [
      'export interface Shape { area(): number }',
      'export class Base implements Shape { area() { return 0; } }',
      '',
    ].join('\n');
    writeFileSync(join(ts, 'base.ts'), base);
    const square = [
      "import { Base } from './base';",
      'export class Square extends Base {}',
      'export class Small extends Square {}',
      '',
    ].join('\n');
    writeFileSync(join(ts, 'square.ts'), square);
    const py = `${root}/pyh`;
    mkdirSync(py, { recursive: true });
    const shapes =
      'class Base:\n    pass\n\nclass Square(Base):\n    pass\n\nclass Small(Square):\n    pass\n';
    writeFileSync(join(py, 'shapes.py'), shapes);
    const servers = pool(undefined, { patience: 60_000, markersPatience: 60_000 });
    const type = (
      name: string,
      kind: 'class' | 'interface',
      path: string,
      line: number,
      column: number,
    ) => ({
      name,
      kind,
      path,
      line,
      column,
    });
    const Shape = type('Shape', 'interface', `${ts}/base.ts`, 0, 17);
    const Base = type('Base', 'class', `${ts}/base.ts`, 1, 13);
    const Square = type('Square', 'class', `${ts}/square.ts`, 1, 13);
    const Small = type('Small', 'class', `${ts}/square.ts`, 2, 13);
    // At Base's name in Square's header, and inside Small.
    const squareFile = { path: `${ts}/square.ts`, text: square };
    expect(await servers.prepareTypes(ts, squareFile, at(1, 30))).toEqual([Base]);
    expect(await servers.prepareTypes(ts, squareFile, at(2, 35))).toEqual([Small]);
    // None at a place no type's in: the import.
    expect(await servers.prepareTypes(ts, squareFile, at(0, 0))).toEqual([]);
    // Both servers give every subtype, however deep: only the direct ones are kept.
    expect(await servers.subtypes(ts, Shape)).toEqual([Base]);
    expect(await servers.subtypes(ts, Base)).toEqual([Square]);
    expect(await servers.supertypes(ts, Small)).toEqual([Square]);
    expect(await servers.supertypes(ts, Base)).toEqual([Shape]);
    const PyBase = type('Base', 'class', `${py}/shapes.py`, 0, 6);
    const PySquare = type('Square', 'class', `${py}/shapes.py`, 3, 6);
    expect(await servers.subtypes(py, PyBase)).toEqual([PySquare]);
    expect(await servers.supertypes(py, PySquare)).toEqual([PyBase]);
    // The method in Base, from the interface that has it first; Square has it from Base.
    const baseFile = { path: Base.path, text: base };
    const area = { method: 'area', state: 'defined' };
    expect(await servers.prepareMethod(ts, baseFile, at(1, 50))).toEqual([
      { ...Shape, ...area, at: { line: 0, column: 25 } },
      { ...Base, ...area, at: { line: 1, column: 37 } },
    ]);
    expect(await servers.methodSubtypes(ts, Base, 'area')).toEqual([
      { ...Square, method: 'area', state: 'inherited' },
    ]);
    // Square has Base's area; Small has it through Square.
    const inherited = await servers.inherited(ts, squareFile);
    const inheritedArea = {
      name: 'area',
      kind: 'method',
      from: { line: 1, column: 37 },
      to: { line: 1, column: 57 },
      at: { line: 1, column: 37 },
      children: [],
      inherited: { path: `${ts}/base.ts`, owner: 'Base' },
    };
    expect(inherited).toEqual([
      { at: { line: 1, column: 13 }, members: [inheritedArea] },
      { at: { line: 2, column: 13 }, members: [inheritedArea] },
    ]);
  });
});

describe('code vision, from TypeScript’s server and basedpyright', () => {
  it('counts each definition’s usages, in the file as the editor has it and across files', async () => {
    const { mkdirSync } = await import('node:fs');
    const ts = `${root}/tscv`;
    mkdirSync(ts, { recursive: true });
    writeFileSync(join(ts, 'tsconfig.json'), '{}');
    const shape = [
      'export class Shape {',
      '  area() {',
      '    return 0;',
      '  }',
      '}',
      'export function unused() {}',
      '',
    ].join('\n');
    writeFileSync(join(ts, 'shape.ts'), shape);
    writeFileSync(
      join(ts, 'use.ts'),
      "import { Shape } from './shape';\nexport const n = new Shape().area();\n",
    );
    const py = `${root}/pycv`;
    mkdirSync(py, { recursive: true });
    const shapes = 'def area():\n    return 0\n\nprint(area())\nprint(area())\n';
    writeFileSync(join(py, 'shapes.py'), shapes);
    const servers = pool(undefined, { patience: 60_000, markersPatience: 60_000 });
    // The import isn't a usage of Shape: the server leaves it out with the declarations (measured).
    expect(await servers.codeVision(ts, { path: `${ts}/shape.ts`, text: shape }, true)).toEqual([
      { name: 'Shape', line: 0, column: 13, start: 0, end: 4, usages: 1 },
      { name: 'area', line: 1, column: 2, start: 1, end: 3, usages: 1 },
      { name: 'unused', line: 5, column: 16, start: 5, end: 5, usages: 0 },
    ]);
    expect(await servers.codeVision(py, { path: `${py}/shapes.py`, text: shapes }, true)).toEqual([
      { name: 'area', line: 0, column: 4, start: 0, end: 1, usages: 2 },
    ]);
    // The usages not asked for: the definitions alone.
    expect(await servers.codeVision(py, { path: `${py}/shapes.py`, text: shapes }, false)).toEqual([
      { name: 'area', line: 0, column: 4, start: 0, end: 1 },
    ]);
    // Nothing for a language without a server.
    expect(await servers.codeVision(ts, { path: `${ts}/a.txt`, text: '' }, true)).toBeNull();
  });
});

describe('gutter markers, from basedpyright', () => {
  it('marks what a method overrides, and what overrides it', async () => {
    const project = `${root}/pym`;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project, { recursive: true });
    const base = [
      'from abc import ABC, abstractmethod',
      '',
      'class Base(ABC):',
      '    @abstractmethod',
      '    def area(self):',
      '        pass',
      '',
      '    def describe(self):',
      '        return "x"',
      '',
    ].join('\n');
    writeFileSync(join(project, 'base.py'), base);
    const square = [
      'from base import Base',
      '',
      'class Square(Base):',
      '    def area(self):',
      '        return 1',
      '',
      '    def describe(self):',
      '        return "sq"',
      '',
    ].join('\n');
    writeFileSync(join(project, 'square.py'), square);
    const servers = pool(undefined, { patience: 60_000 });
    const at = (file: string, line: number, column: number) => ({
      path: `${project}/${file}`,
      line,
      column,
    });
    expect(await servers.markers(project, { path: `${project}/square.py`, text: square })).toEqual([
      {
        line: 3,
        kind: 'implements',
        name: 'area',
        targets: [{ ...at('base.py', 4, 8), name: 'Base' }],
        owners: ['Base'],
      },
      {
        line: 6,
        kind: 'overrides',
        name: 'describe',
        targets: [{ ...at('base.py', 7, 8), name: 'Base' }],
        owners: ['Base'],
      },
    ]);
    expect(await servers.markers(project, { path: `${project}/base.py`, text: base })).toEqual([
      {
        line: 2,
        kind: 'overridden',
        name: 'Base',
        targets: [{ ...at('square.py', 2, 6), name: 'Square' }],
        owners: ['Square'],
      },
      {
        line: 4,
        kind: 'implemented',
        name: 'area',
        targets: [{ ...at('square.py', 3, 8), name: 'Square' }],
        owners: ['Square'],
      },
      {
        line: 7,
        kind: 'overridden',
        name: 'describe',
        targets: [{ ...at('square.py', 6, 8), name: 'Square' }],
        owners: ['Square'],
      },
    ]);
  }, 60_000);
});

describe('bash-language-server, for shell scripts', () => {
  it('goes to a definition and finds usages, in a script never opened too', async () => {
    const project = `${root}/sh`;
    rmSync(project, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project);
    writeFileSync(join(project, 'lib.sh'), 'greet() {\n  echo hi\n}\n');
    // Never opened: found all the same, once the server has read the folder.
    writeFileSync(join(project, 'other.sh'), 'source ./lib.sh\ngreet\n');
    const main = { path: `${project}/main.sh`, text: 'source ./lib.sh\n\ngreet\n' };
    writeFileSync(main.path, main.text);
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.definitions(project, main, at(2, 1))).toEqual([
      { path: `${project}/lib.sh`, line: 0, column: 0 },
    ]);
    const usages = await servers.usages(
      project,
      { path: `${project}/lib.sh`, text: readFileSync(join(project, 'lib.sh'), 'utf8') },
      at(0, 1),
    );
    expect(usages).toEqual(
      expect.arrayContaining([
        { path: `${project}/main.sh`, line: 2, column: 0 },
        { path: `${project}/other.sh`, line: 1, column: 0 },
      ]),
    );
  }, 60_000);

  it('renames a function in the scripts that source its own', async () => {
    const project = `${root}/sh`;
    const main = { path: `${project}/main.sh`, text: 'source ./lib.sh\n\ngreet\n' };
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.renaming(project, main, at(2, 1))).toEqual({
      from: { line: 2, column: 0 },
      to: { line: 2, column: 5 },
      name: 'greet',
    });
    const edits = (await servers.rename(project, main, at(2, 1), 'hello')) as FileEdits[];
    // In one never opened too (measured).
    expect(Object.fromEntries(edits.map((file) => [file.path, file.edits]))).toEqual({
      [`${project}/lib.sh`]: [
        { from: { line: 0, column: 0 }, to: { line: 0, column: 5 }, text: 'hello' },
      ],
      [`${project}/main.sh`]: [
        { from: { line: 2, column: 0 }, to: { line: 2, column: 5 }, text: 'hello' },
      ],
      [`${project}/other.sh`]: [
        { from: { line: 1, column: 0 }, to: { line: 1, column: 5 }, text: 'hello' },
      ],
    });
  }, 60_000);

  it('highlights a name where it is in its script', async () => {
    const project = `${root}/sh`;
    const main = { path: `${project}/main.sh`, text: 'source ./lib.sh\n\ngreet\ngreet\n' };
    const servers = pool(undefined, { patience: 60_000 });
    const found = await servers.highlights(project, main, at(2, 1));
    expect(found?.map((h) => h.from.line)).toEqual([2, 3]);
  }, 60_000);
});

describe('shellcheck, for shell scripts’ problems', () => {
  it('is the PATH’s: its problems are told, and its fixes offered', async () => {
    const project = `${root}/shellcheck`;
    mkdirSync(`${project}/bin`, { recursive: true });
    // What ShellCheck 0.9.0 says of `echo $x`, by its own `--format=json1` (measured).
    const said = {
      comments: [
        {
          file: '-',
          line: 3,
          endLine: 3,
          column: 6,
          endColumn: 8,
          level: 'info',
          code: 2086,
          message: 'Double quote to prevent globbing and word splitting.',
          fix: {
            replacements: [
              {
                line: 3,
                endLine: 3,
                column: 6,
                endColumn: 6,
                insertionPoint: 'afterEnd',
                precedence: 7,
                replacement: '"',
              },
              {
                line: 3,
                endLine: 3,
                column: 8,
                endColumn: 8,
                insertionPoint: 'beforeStart',
                precedence: 7,
                replacement: '"',
              },
            ],
          },
        },
      ],
    };
    const script = `#!/bin/sh\ncat > /dev/null\ncat <<'EOF'\n${JSON.stringify(said)}\nEOF\nexit 1\n`;
    writeFileSync(`${project}/bin/shellcheck`, script, { mode: 0o755 });
    const path = `${project}/bin:/usr/bin:/bin`;
    const servers = pool([bashServer(undefined, undefined, path)], { patience: 60_000 });
    const main = { path: `${project}/main.sh`, text: '#!/bin/bash\nx=$1\necho $x\n' };
    writeFileSync(main.path, main.text);
    expect(await servers.problems(project, main)).toEqual([
      expect.objectContaining({
        from: { line: 2, column: 5 },
        to: { line: 2, column: 7 },
        severity: 'weak',
        source: 'shellcheck',
        code: 'SC2086',
        message: 'Double quote to prevent globbing and word splitting.',
      }),
    ]);
    const fixes = await servers.contextActions(project, main, at(2, 6));
    expect(fixes?.[0]).toMatchObject({
      title: 'Apply fix for SC2086',
      edits: [
        { from: { line: 2, column: 7 }, text: '"' },
        { from: { line: 2, column: 5 }, text: '"' },
      ],
    });
  }, 60_000);
});

describe('yaml-language-server, for YAML', () => {
  const project = `${root}/yaml`;
  // A schema of its own, named in the file (SchemaStore's come from the network).
  const SCHEMA = JSON.stringify({
    type: 'object',
    properties: {
      name: { type: 'string', description: 'What it’s called.' },
      count: { type: 'number' },
    },
    additionalProperties: false,
  });
  const header = '# yaml-language-server: $schema=./schema.json\n';

  it('finds a file’s problems: its syntax, and against its schema', async () => {
    rmSync(project, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(project);
    writeFileSync(join(project, 'schema.json'), SCHEMA);
    const servers = pool(undefined, { patience: 60_000 });
    expect(
      await servers.problems(project, { path: `${project}/a.yaml`, text: 'a: [1, 2\n' }),
    ).toEqual([expect.objectContaining({ severity: 'error', source: 'YAML' })]);
    const typo = { path: `${project}/b.yaml`, text: `${header}name: x\nnmae: y\n` };
    expect(await servers.problems(project, typo)).toEqual([
      expect.objectContaining({
        from: { line: 2, column: 0 },
        to: { line: 2, column: 4 },
        severity: 'error',
        message: 'Property nmae is not allowed.',
      }),
    ]);
  }, 60_000);

  it('says what a key is, and completes the keys its schema has', async () => {
    const main = { path: `${project}/c.yml`, text: `${header}name: x\n` };
    const servers = pool(undefined, { patience: 60_000 });
    expect((await servers.hover(project, main, at(1, 1)))?.text).toContain('What it’s called.');
    const found = await servers.completions(project, { ...main, text: `${main.text}co` }, at(2, 2));
    expect(found?.items.map((item) => item.label)).toEqual(['count']);
  }, 60_000);

  it('goes from an alias to its anchor', async () => {
    const main = { path: `${project}/d.yaml`, text: 'a: &shared 1\nb: *shared\n' };
    const servers = pool(undefined, { patience: 60_000 });
    expect(await servers.definitions(project, main, at(1, 5))).toEqual([
      { path: main.path, line: 0, column: 11 },
    ]);
  }, 60_000);
});

describe('LanguageServers', () => {
  it('has no answer for a language without a server', async () => {
    const servers = pool([fake('links')]);
    expect(
      await servers.definitions(root, { path: `${root}/a.txt`, text: '' }, at(0, 0)),
    ).toBeNull();
    servers.open(root, { path: `${root}/a.txt`, text: '' });
    expect(servers.size).toBe(0);
  });

  it('has no answer for a file outside any project its server needs, as TypeScript’s', async () => {
    const project = `${root}/projects`;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(`${project}/app/src`, { recursive: true });
    writeFileSync(`${project}/app/project.json`, '{}');
    const needy: ServerSpec = { ...fake('links'), projectFiles: ['project.json'] };
    const servers = pool([needy]);
    // Its project file in a folder above, up to the worktree: asked.
    const inside = { path: `${project}/app/src/a.fake`, text: 'x' };
    expect(await servers.definitions(project, inside, at(0, 0))).not.toBeNull();
    // None between it and the worktree: not asked, so the name matches show instead of nothing.
    const outside = { path: `${project}/a.fake`, text: 'x' };
    expect(await servers.definitions(project, outside, at(0, 0))).toBeNull();
    expect(servers.size).toBe(1);
    // Outside the worktree, it's of no project: asked.
    const scratch = { path: `${root}/scratches/a.fake`, text: 'x' };
    expect(await servers.definitions(project, scratch, at(0, 0))).not.toBeNull();
  });

  it('tells a scratch file’s problems, but not that it has no packages', async () => {
    const project = `${root}/ts`;
    const servers = pool(undefined, { patience: 60_000, problemsPatience: 60_000 });
    const text = "import { join } from 'node:path';\nconst n: number = join(process.cwd());\n";
    const wrong = "import a from 'nowhere';\nexport const n: number = 'a' + String(a);\n";
    const problems = async (path: string, of: string) =>
      (await servers.problems(project, { path, text: of }))?.map(({ message }) => message);
    expect(await problems(`${root}/scratches/scratch.ts`, text)).toEqual([
      "'n' is declared but its value is never read.",
    ]);
    const mistyped = "Type 'string' is not assignable to type 'number'.";
    expect(await problems(`${root}/scratches/scratch_1.ts`, wrong)).toEqual([mistyped]);
    // A project's file says it.
    expect(await problems(`${project}/wrong.ts`, wrong)).toEqual([
      expect.stringContaining("Cannot find module 'nowhere'"),
      mistyped,
    ]);
  }, 60_000);

  it('waits for a server to say it’s loaded, when it can say so, before asking it', async () => {
    const loads: ServerSpec = { ...fake('loads'), readyWhen: /^Loaded \d+ files/ };
    const servers = pool([loads]);
    const started = performance.now();
    expect(await servers.definitions(root, file, at(0, 0))).toEqual([]);
    expect(performance.now() - started).toBeGreaterThanOrEqual(250);
    // Not loaded in time: no answer, so the name matches show.
    const slow = pool([loads], { patience: 100 });
    expect(await slow.definitions(root, file, at(0, 0))).toBeNull();
  });

  it('gives a server the settings its spec has, by section, when it asks', async () => {
    writeFileSync(log, '');
    const servers = pool([{ ...fake('links'), settings: { fake: { on: true } } }]);
    await servers.serverFor(root, file.path)?.server.ready;
    await vi.waitFor(() => {
      expect(readFileSync(log, 'utf8')).toContain('"id":"c1"');
    });
    const answers = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id?: string; result?: unknown });
    expect(answers.find((m) => m.id === 'c1')?.result).toEqual([null, { on: true }, null]);
  });

  it('opens a file in its server ahead of a question, answering what the server asks', async () => {
    writeFileSync(log, '');
    const servers = pool([fake('links')]);
    servers.open(root, file);
    const found = servers.serverFor(root, file.path);
    await found?.server.ready;
    await vi.waitFor(() => {
      expect(readFileSync(log, 'utf8')).toContain('textDocument/didOpen');
      expect(readFileSync(log, 'utf8')).toContain('"id":"c4"');
    });
    const answers = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id?: string; result?: unknown });
    expect(answers.find((m) => m.id === 'c1')?.result).toEqual([null, null, null]);
    expect(answers.find((m) => m.id === 'c2')?.result).toEqual([]);
    expect(answers.find((m) => m.id === 'c3')?.result).toBeNull();
    expect(answers.find((m) => m.id === 'c4')?.result).toEqual([
      { uri: uriOf(root), name: root.split('/').at(-1) },
    ]);
    expect(await servers.definitions(root, file, at(0, 0))).toEqual([
      { path: pathOf('file:///x/y.ts'), line: 4, column: 2 },
    ]);
    // The same text again isn't sent again; changed, it is.
    const changes = () => readFileSync(log, 'utf8').split('didChange').length - 1;
    expect(changes()).toBe(0);
    await servers.definitions(root, { ...file, text: 'y' }, at(0, 0));
    expect(changes()).toBe(1);
  });

  it('works markers out with files read from disk, or as the server has them', async () => {
    const a = { path: `${root}/a.fake`, text: 'class A extends B {\n  run() {}\n}\n' };
    writeFileSync(`${root}/b.fake`, 'class B {\n  run() {}\n}\n');
    const servers = pool([fake('symbols')]);
    const expected = [
      {
        line: 1,
        kind: 'overrides',
        name: 'run',
        targets: [{ path: `${root}/b.fake`, line: 1, column: 2, name: 'B' }],
        owners: ['B'],
      },
    ];
    expect(await servers.markers(root, a)).toEqual(expected);
    // b.fake is open now: as the server has it, not read again.
    rmSync(`${root}/b.fake`);
    expect(await servers.markers(root, a)).toEqual(expected);
    // None from a server with no symbols; nothing for a language without a server, an error, or no
    // answer in time.
    expect(await pool([fake('links')]).markers(root, a)).toEqual([]);
    expect(await servers.markers(root, { path: `${root}/a.txt`, text: '' })).toBeNull();
    expect(await pool([fake('fails')]).markers(root, a)).toBeNull();
    expect(await pool([fake('silent')], { markersPatience: 50 }).markers(root, a)).toBeNull();
  });

  it('works a type hierarchy out with files read from disk', async () => {
    const a = { path: `${root}/a.fake`, text: 'class A extends B {\n  run() {}\n}\n' };
    writeFileSync(a.path, a.text);
    writeFileSync(`${root}/b.fake`, 'class B {\n  run() {}\n}\n');
    const servers = pool([fake('symbols')]);
    const B = { name: 'B', kind: 'class', path: `${root}/b.fake`, line: 0, column: 6 };
    // The type named at the caret; its file as the editor has it, the others from disk.
    expect(await servers.prepareTypes(root, a, { path: '', line: 0, column: 16 })).toEqual([B]);
    expect(await servers.supertypes(root, { path: a.path, line: 0, column: 6 })).toEqual([B]);
    // The server finds no implementations.
    expect(await servers.subtypes(root, { path: B.path, line: 0, column: 6 })).toEqual([]);
    // Nothing for a language without a server; none known in a file that can't be read.
    expect(
      await servers.prepareTypes(root, { path: `${root}/a.txt`, text: '' }, at(0, 0)),
    ).toBeNull();
    expect(await servers.subtypes(root, { path: `${root}/gone.fake`, line: 0, column: 0 })).toEqual(
      [],
    );
    rmSync(a.path);
    rmSync(`${root}/b.fake`);
  });

  it('names the symbol declared at each of several definitions, from its file’s symbols', async () => {
    writeFileSync(`${root}/a.fake`, 'class A {\n  run() {}\n}\n');
    const found = await pool([fake('declares')]).definitions(root, file, at(0, 0));
    expect(found).toEqual([
      { path: `${root}/a.fake`, line: 0, column: 6, name: 'A', kind: 'class' },
      // A kind LSP doesn't name: the name alone.
      { path: `${root}/a.fake`, line: 1, column: 2, name: 'run' },
      // No symbol there, or a file that can't be read: as it is.
      { path: `${root}/a.fake`, line: 2, column: 0 },
      { path: `${root}/gone.other`, line: 0, column: 0 },
    ]);
    // A file of a language the server's spec doesn't name, read: asked as the one asked about's.
    writeFileSync(`${root}/gone.other`, 'other\n');
    await pool([fake('declares')]).definitions(root, file, at(0, 0));
    expect(readFileSync(log, 'utf8')).toContain(
      '"languageId":"fake","version":1,"text":"other\\n"',
    );
    rmSync(`${root}/gone.other`);
  });

  it('gives up on an answer that doesn’t come in time, or an error', async () => {
    expect(
      await pool([fake('silent')], { patience: 50 }).definitions(root, file, at(0, 0)),
    ).toBeNull();
    expect(await pool([fake('fails')]).definitions(root, file, at(0, 0))).toBeNull();
  });

  it('forgets a server that exits, and starts another when asked again', async () => {
    const servers = pool([fake('exit')]);
    const first = servers.serverFor(root, file.path)?.server;
    await expect(first?.ready).rejects.toThrow();
    await vi.waitFor(() => {
      expect(servers.size).toBe(0);
    });
    expect(first?.exited).toBe(true);
    expect(await servers.definitions(root, file, at(0, 0))).toBeNull();
    servers.open(root, file);
  });

  it('stops a server unused for a while, and keeps one in use', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const servers = pool([fake('links')], { idleAfter: 1_000 });
      const server = servers.serverFor(root, file.path)?.server;
      vi.advanceTimersByTime(600);
      servers.serverFor(root, file.path);
      vi.advanceTimersByTime(600);
      expect(servers.size).toBe(1);
      vi.advanceTimersByTime(600);
      expect(servers.size).toBe(0);
      vi.useRealTimers();
      await vi.waitFor(() => {
        expect(server?.exited).toBe(true);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes a server that can’t start as exited, once', async () => {
    const onExit = vi.fn();
    const missing = new LanguageServer(
      { ...fake('links'), command: () => ({ command: join(root, 'no-such-server'), args: [] }) },
      root,
      onExit,
    );
    await expect(missing.ready).rejects.toThrow();
    expect(missing.exited).toBe(true);
    expect(onExit).toHaveBeenCalledOnce();
  });

  it('takes an exit after an error, as Node may send, as the same end; and ignores broken pipes', () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
    });
    const onExit = vi.fn();
    const server = new LanguageServer(fake('links'), root, onExit, () => child as never);
    child.stdin.emit('error', new Error('EPIPE'));
    child.emit('error', new Error('gone'));
    child.emit('exit', 1);
    expect(onExit).toHaveBeenCalledOnce();
    expect(server.exited).toBe(true);
  });

  it('stops once its server has exited, so what it holds can go (CI: its folder couldn’t)', async () => {
    const server = new LanguageServer(fake('links'), root, () => undefined);
    await server.ready;
    await server.stop();
    expect(server.exited).toBe(true);
  });

  it('kills a server that won’t stop, or can’t be asked to', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const stubborn = new LanguageServer(fake('stubborn'), root, () => undefined);
    vi.useRealTimers();
    await stubborn.ready;
    const stopping = stubborn.stop();
    await vi.waitFor(() => {
      expect(stubborn.exited).toBe(true);
    }, 5_000);
    await stopping;
    // Stopped already: nothing to do.
    await stubborn.stop();
    // A server whose process has no pipes can't be asked.
    const piped = new LanguageServer(
      fake('links'),
      root,
      () => undefined,
      (command, args, cwd) => spawn(command, args, { cwd, stdio: 'ignore' }),
    );
    await piped.stop();
    await vi.waitFor(() => {
      expect(piped.exited).toBe(true);
    });
  });

  it('keeps a stopped server’s replacement when the old one’s exit comes late', async () => {
    const servers = pool([fake('links')]);
    const old = servers.serverFor(root, file.path)?.server;
    await old?.ready;
    const stopping = servers.dispose();
    const replacement = servers.serverFor(root, file.path)?.server;
    await stopping;
    await vi.waitFor(() => {
      expect(old?.exited).toBe(true);
    });
    expect(servers.size).toBe(1);
    expect(servers.serverFor(root, file.path)?.server).toBe(replacement);
  });
});
