import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { Connection } from '@cerebro-ide/protocol';
import { serveOn } from '../src/index.js';
import { indexHere, indexThread, IndexThread } from '../src/index-thread.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-index-thread-')));
const repo = join(root, 'repo');
mkdirSync(repo);
execFileSync('git', ['init', '-q', repo]);
writeFileSync(join(repo, 'shape.ts'), 'export class Shape {}\n');
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});
const shape = { name: 'Shape', kind: 'class', path: `${repo}/shape.ts`, line: 0, column: 13 };

describe('the index in its thread', () => {
  it('answers, fails, and says how far it got', async () => {
    const progress = vi.fn();
    const index = new IndexThread(indexHere, {}, progress);
    expect(await index.ask('symbols', repo, 'Shape')).toEqual([shape]);
    expect(progress).toHaveBeenLastCalledWith(repo, 1, 1);
    expect(await index.ask('styleNames', repo, '.')).toEqual(new Map());
    await expect(index.ask('usages', join(root, 'missing'), 'x')).rejects.toThrow();
  });

  it('fails what’s asked where its thread can’t start: here, from source, it isn’t built', async () => {
    const index = new IndexThread(indexThread, {}, vi.fn());
    await expect(index.ask('symbols', repo, 'Shape')).rejects.toThrow('index-main.js');
  });

  it('may fail to warm up unheard: the first search says why', async () => {
    // eslint-disable-next-line prefer-const -- the two refer to each other
    let host: Connection;
    const ui = new Connection((line) => {
      host.receive(line);
    });
    host = new Connection((line) => {
      ui.receive(line);
    });
    serveOn(host, { repo, startIndex: indexThread });
    expect(await ui.request('index.warm', { worktree: repo })).toBeNull();
    await expect(ui.request('index.symbols', { worktree: repo, query: 'x' })).rejects.toThrow(
      'index-main.js',
    );
  });

  it('is served by its thread’s entry, as it’s told', async () => {
    const { port1, port2 } = new MessageChannel();
    const cache = join(root, 'cache.json');
    vi.doMock('node:worker_threads', async (original) => ({
      ...(await original<object>()),
      parentPort: port2,
      workerData: { cache },
    }));
    await import('../src/index-main.js');
    const index = new IndexThread(() => port1, {}, vi.fn());
    expect(await index.ask('definitions', repo, 'Shape')).toEqual([shape]);
    port1.close();
  });
});
