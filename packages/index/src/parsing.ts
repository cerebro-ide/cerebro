// Parsing in threads of their own: a large first indexing is many times what one thread parses in
// a moment. They're started for one pass and ended with it, as each has the grammars in memory.

import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { Blob } from './blob-index.js';
import type { LanguageId } from './languages.js';
import { Thread, type ThreadPort } from './thread.js';

/** A file's content, to parse. */
export interface Source {
  text: string;
  language: LanguageId;
}

/** What parses a pass's files, `lanes` batches of them at once. */
export interface Parsing {
  lanes: number;
  parse(sources: Source[]): Promise<Blob[]>;
  end(): void;
}

/** Fewer files to parse than this are parsed where they are: starting threads would take longer. */
export const THREADED = 400;

/** At most this many threads, and one processor left to everything else. */
const MOST = 4;

/** A thread that parses (`parse-main.ts`). */
const parser = () => new Worker(new URL('./parse-main.js', import.meta.url));

/** Threads to parse `files` files, or undefined where they're too few for it to be worth it. */
export function parsingThreads(
  files: number,
  start: () => ThreadPort & { terminate(): unknown } = parser,
  processors = availableParallelism(),
): Parsing | undefined {
  const lanes = Math.min(MOST, processors - 1);
  if (files < THREADED || lanes < 2) return undefined;
  const started: { terminate(): unknown }[] = [];
  const free = Array.from(
    { length: lanes },
    () =>
      new Thread<Source[]>(() => {
        const port = start();
        started.push(port);
        return port;
      }),
  );
  return {
    lanes,
    async parse(sources) {
      // One for each batch parsed at once.
      const thread = free.pop() as Thread<Source[]>;
      try {
        return await thread.ask<Blob[]>(sources);
      } finally {
        free.push(thread);
      }
    },
    end() {
      for (const port of started) port.terminate();
    },
  };
}
