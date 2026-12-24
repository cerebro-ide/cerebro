import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { BlobIndex } from '@cerebro-ide/index';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Connection, ErrorCodes } from '@cerebro-ide/protocol';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  FRESH_FOR,
  git,
  IndexService,
  SAVE_AFTER,
  serveOn,
  type LanguageServers,
} from '../src/index.js';
import { repoFile } from '../src/host.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-index-service-')));
const repo = join(root, 'repo');
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
writeFileSync(join(repo, 'shape.ts'), 'export class Shape {}\nnew Shape();\n');
execFileSync('git', ['add', '.'], { cwd: repo });
execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first'], {
  cwd: repo,
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Indexing starts git and parses: 0.2 s, and nearly 1 s, `waitFor`'s default, on a busy machine (measured). */
const INDEXED = { timeout: 15_000 };

describe('IndexService', () => {
  it('answers with paths in the worktree', async () => {
    const service = new IndexService(git);
    expect(await service.symbols(repo, 'sha')).toEqual([
      { name: 'Shape', kind: 'class', path: `${repo}/shape.ts`, line: 0, column: 13 },
    ]);
    expect((await service.definitions(repo, 'Shape'))[0]?.path).toBe(`${repo}/shape.ts`);
    expect(await service.usages(repo, 'Shape')).toEqual([
      { path: `${repo}/shape.ts`, line: 0, column: 13 },
      { path: `${repo}/shape.ts`, line: 1, column: 4 },
    ]);
  });

  it('finds the rules that name a class, with their last lines, as they were indexed', async () => {
    const styled = join(root, 'styled');
    execFileSync('git', ['init', '-q', styled]);
    writeFileSync(join(styled, 'a.css'), 'main .a {\n  color: red;\n}\n');
    writeFileSync(join(styled, 'b.html'), '<style>\n.a {\n}</style>');
    const service = new IndexService(git, () => 0);
    const a = { path: `${styled}/a.css`, line: 0, column: 5, name: '.a', length: 2 };
    const b = { path: `${styled}/b.html`, line: 1, column: 0, name: '.a', length: 2 };
    expect(await service.selectors(styled, '.a')).toEqual([
      { ...a, name: 'main .a', last: 2 },
      { ...b, last: 2 },
    ]);
    // Changed, or gone, since.
    writeFileSync(join(styled, 'a.css'), '\n.a { }\n');
    rmSync(join(styled, 'b.html'));
    expect(await service.selectors(styled, '.a')).toEqual([
      { ...a, last: 0 },
      { ...b, last: 1 },
    ]);
  });

  it('keeps the index in a cache: saved after indexing, and started from in the next run', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const cache = join(root, 'cache', 'repo.json');
      const first = new IndexService(git, Date.now, undefined, cache);
      await first.symbols(repo, 'Shape');
      expect(existsSync(cache)).toBe(false);
      await vi.advanceTimersByTimeAsync(SAVE_AFTER);
      await vi.waitFor(() => {
        expect(existsSync(cache)).toBe(true);
      });
      // The next run parses nothing: its blobs come from the cache.
      const parse = vi.spyOn(BlobIndex.prototype, 'parse');
      const second = new IndexService(git, Date.now, undefined, cache);
      expect((await second.symbols(repo, 'Shape')).map((s) => s.name)).toEqual(['Shape']);
      expect(parse).not.toHaveBeenCalled();
      parse.mockRestore();
      // Nothing new parsed: nothing to save.
      await vi.advanceTimersByTimeAsync(SAVE_AFTER);
      // A folder that isn't a repository fails to index, and saves nothing either.
      const failing = new IndexService(git, Date.now, undefined, join(root, 'cache', 'none.json'));
      await expect(failing.symbols(join(root, 'missing'), 'x')).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(SAVE_AFTER);
      expect(existsSync(join(root, 'cache', 'none.json'))).toBe(false);
      // A cache that can't be written (a file is where its folder would be): the index still works.
      writeFileSync(join(root, 'file'), '');
      const unwritable = new IndexService(git, Date.now, undefined, join(root, 'file', 'x.json'));
      expect(await unwritable.symbols(repo, 'Shape')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(SAVE_AFTER);
      for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    } finally {
      vi.useRealTimers();
    }
  });

  it('names a repository’s cache file by its path', () => {
    expect(repoFile('/c', '/repo')).toBe(repoFile('/c', '/repo'));
    expect(repoFile('/c', '/repo')).not.toBe(repoFile('/c', '/other'));
    expect(repoFile('/c', '/repo')).toMatch(/[0-9a-f]{16}\.json$/);
  });

  it('reuses a fresh indexing, and indexes again once it’s older', async () => {
    let now = 0;
    const counted = vi.fn(git);
    const service = new IndexService(counted, () => now);
    await service.symbols(repo, 'x');
    const calls = counted.mock.calls.length;
    now = FRESH_FOR;
    await service.symbols(repo, 'y');
    expect(counted.mock.calls.length).toBe(calls);
    writeFileSync(join(repo, 'more.ts'), 'export function more() {}\n');
    now = FRESH_FOR + 1;
    expect((await service.symbols(repo, 'more')).map((s) => s.name)).toEqual(['more']);
    expect(counted.mock.calls.length).toBeGreaterThan(calls);
  });

  it('counts a pass’s freshness from its end, and starts no other while it runs', async () => {
    // How many times one pass runs git.
    const reference = vi.fn(git);
    await new IndexService(reference).symbols(repo, 'x');
    const onePass = reference.mock.calls.length;
    let now = 0;
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const counted = vi.fn(async (...args: Parameters<typeof git>) => {
      await held;
      return git(...args);
    });
    const service = new IndexService(counted, () => now);
    const first = service.symbols(repo, 'x');
    await vi.waitFor(() => {
      expect(counted).toHaveBeenCalled();
    });
    // A pass longer than FRESH_FOR: a question meanwhile waits for it.
    now = FRESH_FOR + 1;
    const second = service.symbols(repo, 'y');
    release();
    await Promise.all([first, second]);
    const afterPass = counted.mock.calls.length;
    expect(afterPass).toBe(onePass);
    // Fresh until FRESH_FOR after it ended.
    now = 2 * FRESH_FOR + 1;
    await service.symbols(repo, 'z');
    expect(counted.mock.calls.length).toBe(afterPass);
    now = 2 * FRESH_FOR + 2;
    await service.symbols(repo, 'z');
    expect(counted.mock.calls.length).toBeGreaterThan(afterPass);
  });

  it('warms a worktree up front, telling how far it got', async () => {
    const reports: [string, number, number][] = [];
    const service = new IndexService(git, Date.now, (worktree, done, total) =>
      reports.push([worktree, done, total]),
    );
    service.warm(repo);
    // Finished: the last report has all files done.
    await vi.waitFor(() => {
      const [worktree, done, total] = reports.at(-1) ?? [];
      expect(worktree).toBe(repo);
      expect(done).toBe(total);
    }, INDEXED);
    // A worktree that can't be indexed fails quietly when warmed.
    service.warm(join(root, 'not-a-repo'));
  });

  it('serves the index over the protocol, refusing requests without a worktree', async () => {
    // eslint-disable-next-line prefer-const -- the two refer to each other
    let host: Connection;
    const ui = new Connection((line) => {
      host.receive(line);
    });
    host = new Connection((line) => {
      ui.receive(line);
    });
    // A cache folder that can't be made (a file is in its place): the index works without one.
    writeFileSync(join(root, 'blocked'), '');
    serveOn(host, { repo, indexCache: join(root, 'blocked') });
    const progress = vi.fn();
    ui.onNotification('index.progress', progress);
    expect(await ui.request('index.warm', { worktree: repo })).toBeNull();
    await vi.waitFor(() => {
      const last = progress.mock.calls.at(-1)?.[0] as
        { worktree: string; done: number; total: number } | undefined;
      expect(last?.worktree).toBe(repo);
      expect(last?.done).toBe(last?.total);
    }, INDEXED);
    expect(await ui.request('index.symbols', { worktree: repo, query: 'Shape' })).toHaveLength(1);
    expect(
      await ui.request('index.symbols', { worktree: repo, query: 'Shape', kinds: ['function'] }),
    ).toEqual([]);
    expect(
      await ui.request('index.symbols', { worktree: repo, query: 'Shape', without: ['.ts'] }),
    ).toEqual([]);
    await expect(
      ui.request('index.symbols', { worktree: repo, query: 'x', kinds: [1] }),
    ).rejects.toMatchObject({ code: ErrorCodes.InvalidParams });
    expect(await ui.request('index.definitions', { worktree: repo, name: 'Shape' })).toHaveLength(
      1,
    );
    expect(await ui.request('index.usages', { worktree: repo, name: 'Shape' })).toHaveLength(2);
    // A folder outside git: its files as ripgrep lists them.
    const plain = join(root, 'plain');
    mkdirSync(plain);
    writeFileSync(join(plain, 'loose.ts'), 'export const loose = 1;\n');
    expect(await ui.request('index.symbols', { worktree: plain, query: 'loose' })).toHaveLength(1);
    expect(await ui.request('git.files', { path: plain })).toEqual(['loose.ts']);
    await expect(ui.request('index.symbols', { query: 'x' })).rejects.toMatchObject({
      code: ErrorCodes.InvalidParams,
    });
  });

  it('answers for a class taken from a CSS module by that module alone, and its rule’s usages so', async () => {
    const site = join(root, 'modules');
    execFileSync('git', ['init', '-q', site]);
    mkdirSync(join(site, 'b'));
    writeFileSync(join(site, 'a.module.css'), '.title { }\n');
    writeFileSync(join(site, 'b', 'b.module.css'), '\n.title { }\n');
    const text = `import a from './a.module.css';\nimport b from '@/b/b.module.css';\na.title; b.title;\n`;
    writeFileSync(join(site, 'x.tsx'), text);
    writeFileSync(join(site, 'y.html'), '<p class="title">');
    // eslint-disable-next-line prefer-const -- the two refer to each other
    let host: Connection;
    const ui = new Connection((line) => {
      host.receive(line);
    });
    host = new Connection((line) => {
      ui.receive(line);
    });
    const asked = { definitions: vi.fn(() => []), usages: vi.fn(() => []) };
    serveOn(host, { repo: site, languageServers: asked as unknown as LanguageServers });
    const code = { worktree: site, path: `${site}/x.tsx`, text, line: 2 };
    const a = { path: `${site}/a.module.css`, line: 0, column: 0, length: 6, name: '.title' };
    const b = { ...a, path: `${site}/b/b.module.css`, line: 1 };
    expect(await ui.request('lsp.definitions', { ...code, column: 3 })).toEqual([a]);
    expect(await ui.request('lsp.definitions', { ...code, column: 12 })).toEqual([b]);
    const used = (column: number) => [{ path: code.path, line: 2, column, length: 5 }];
    expect(await ui.request('lsp.usages', { ...code, column: 3 })).toEqual(used(2));
    expect(await ui.request('lsp.usages', { ...code, column: 12 })).toEqual(used(11));
    const rule = { worktree: site, path: b.path, text: '\n.title { }\n', line: 1, column: 2 };
    expect(await ui.request('lsp.usages', rule)).toEqual(used(11));
    // Of a sheet that isn't there, none; markup's isn't a module's.
    const gone = { ...code, text: `import a from './c.module.css'; a.title`, line: 0, column: 35 };
    expect(await ui.request('lsp.usages', gone)).toEqual([]);
    expect(await ui.request('lsp.definitions', gone)).toEqual([]);
    const page = {
      ...code,
      path: `${site}/y.html`,
      text: '<p class="title">',
      line: 0,
      column: 12,
    };
    expect(await ui.request('lsp.definitions', page)).toEqual([]);
    expect(asked.definitions).toHaveBeenCalledTimes(2);
    expect(asked.usages).not.toHaveBeenCalled();
  });

  it('answers where a class is styled for its definition in markup; else its language server', async () => {
    const site = join(root, 'site');
    execFileSync('git', ['init', '-q', site]);
    writeFileSync(join(site, 'a.css'), 'p { }\n.a {\n}\n');
    // eslint-disable-next-line prefer-const -- the two refer to each other
    let host: Connection;
    const ui = new Connection((line) => {
      host.receive(line);
    });
    host = new Connection((line) => {
      ui.receive(line);
    });
    writeFileSync(join(site, 'b.html'), '<p class="a">');
    let given: { incomplete: boolean; items: object[] } | null = null;
    const asked = {
      definitions: vi.fn(() => []),
      definitionSpans: vi.fn(() => null),
      usages: vi.fn(() => []),
      completions: vi.fn(() => Promise.resolve(given)),
      codeVision: vi.fn(() => [
        { name: 'p', line: 0, column: 0, usages: 5 },
        { name: '.a', line: 1, column: 0, usages: 5 },
      ]),
    };
    serveOn(host, { repo: site, languageServers: asked as unknown as LanguageServers });
    const at = (column: number, worktree = site) => ({
      worktree,
      path: `${site}/a.html`,
      text: '<!doctype html>\n<p class="a b">',
      line: 1,
      column,
    });
    const styled = { path: `${site}/a.css`, line: 1, column: 0 };
    expect(await ui.request('lsp.definitions', at(10))).toEqual([
      { ...styled, length: 2, name: '.a' },
    ]);
    expect(await ui.request('lsp.definitionSpans', at(10))).toEqual([
      { ...styled, first: 1, last: 2 },
    ]);
    expect(asked.definitions).not.toHaveBeenCalled();
    // One no style sheet has, a place in no class, and a folder that can't be indexed.
    expect(await ui.request('lsp.definitions', at(12))).toEqual([]);
    expect(await ui.request('lsp.definitionSpans', at(1))).toBeNull();
    expect(await ui.request('lsp.definitions', at(10, join(root, 'missing')))).toEqual([]);
    expect(asked.definitions).toHaveBeenCalledTimes(2);
    // Its uses in markup, from there or from its rule; the rule goes to itself, for its usages to show.
    const rule = { ...at(1), path: `${site}/a.css`, text: 'p { }\n.a {\n}\n' };
    const used = [{ path: `${site}/b.html`, line: 0, column: 10, length: 1 }];
    expect(await ui.request('lsp.usages', at(10))).toEqual(used);
    expect(await ui.request('lsp.usages', rule)).toEqual(used);
    expect(await ui.request('lsp.definitions', rule)).toEqual([
      { ...styled, length: 2, name: '.a' },
    ]);
    expect(asked.usages).not.toHaveBeenCalled();
    expect(await ui.request('lsp.usages', at(1))).toEqual([]);
    expect(await ui.request('lsp.usages', at(10, join(root, 'missing')))).toEqual([]);
    expect(asked.usages).toHaveBeenCalledTimes(2);
    // What can go there: the style sheets' classes, before what its server gives.
    const complete = async (column: number, worktree = site) => {
      const list = await ui.request('lsp.completions', at(column, worktree));
      return list && (list as { items: { label: string }[] }).items.map(({ label }) => label);
    };
    expect(await complete(10)).toEqual(['a']);
    given = { incomplete: true, items: [{ label: 'p' }] };
    expect(await complete(10)).toEqual(['a', 'p']);
    expect(await complete(1)).toEqual(['p']);
    expect(await complete(10, join(root, 'missing'))).toEqual(['p']);
    // Counted over the rule as its usages show, where they can be.
    const counts = async (worktree: string, usages = true) => {
      const found = await ui.request('lsp.codeVision', { ...rule, worktree, usages });
      return (found as { usages: number }[]).map((each) => each.usages);
    };
    expect(await counts(site)).toEqual([5, 1]);
    expect(await counts(join(root, 'missing'))).toEqual([5, 5]);
    expect(await counts(site, false)).toEqual([5, 5]);
  });
});
