// The index in a thread of its own: parsing, searching and keeping it held the host's event loop for
// over a second at a time in a first indexing (measured on ag-charts), with terminals and agents'
// hooks waiting. The host asks it by its methods' names. If its thread ends, what's asked then
// fails, and the next question starts another, from the index as it was last saved.

import { MessageChannel, Worker } from 'node:worker_threads';
import { answerOn, parsingThreads, Thread, type ThreadPort } from '@cerebro-ide/index';
import { filesByRipgrep } from './folder-files.js';
import { git } from './git.js';
import { IndexService } from './index-service.js';

/** What the index is started with. */
export interface IndexOptions {
  /** Where it's kept between runs. */
  cache?: string | undefined;
  /** The ripgrep to list a folder's files with, where it isn't Cerebro's own. */
  rg?: string | undefined;
}

type Method =
  | 'warm'
  | 'symbols'
  | 'definitions'
  | 'selectors'
  | 'styleNames'
  | 'styled'
  | 'styledCounts'
  | 'usages';

interface Asked {
  method: Method;
  args: unknown[];
}

/** How far a worktree's indexing has got. */
type Progress = [worktree: string, done: number, total: number];

/** Serves the index to whoever asks at the other end. */
export function serveIndex(port: ThreadPort, { cache, rg }: IndexOptions): void {
  const service = new IndexService(
    git,
    Date.now,
    (...said: Progress) => {
      port.postMessage({ said });
    },
    cache,
    (folder) => filesByRipgrep(folder, rg),
    parsingThreads,
  );
  answerOn(port, ({ method, args }: Asked) =>
    (service[method] as (...args: unknown[]) => unknown).apply(service, args),
  );
}

/** Starts the index's thread (`index-main.ts`). */
export type StartIndex = (options: IndexOptions) => ThreadPort;

export const indexThread: StartIndex = (options) =>
  new Worker(new URL('./index-main.js', import.meta.url), { workerData: options });

/** The index in this same thread, asked the same way: for the tests, which run with nothing built. */
export const indexHere: StartIndex = (options) => {
  const { port1, port2 } = new MessageChannel();
  serveIndex(port2, options);
  port2.unref();
  return port1;
};

/** The index, asked in its thread. */
export class IndexThread {
  readonly #thread: Thread<Asked>;

  constructor(start: StartIndex, options: IndexOptions, progress: (...how: Progress) => void) {
    this.#thread = new Thread(
      () => start(options),
      (how: Progress) => {
        progress(...how);
      },
    );
  }

  ask<M extends Method>(
    method: M,
    ...args: Parameters<IndexService[M]>
  ): Promise<Awaited<ReturnType<IndexService[M]>>> {
    return this.#thread.ask({ method, args });
  }
}
