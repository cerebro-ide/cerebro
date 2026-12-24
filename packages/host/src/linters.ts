// ESLint and Stylelint, as WebStorm runs them (from memory, a claim): the project's own package, by the
// project's own configuration, on the text as the editor has it. Its configuration is code of the project's, and may
// be slow, or never end, so it runs in a process of its own (lint-worker.ts), one for each folder with
// a configuration, kept for the next question: loading it takes the longest. Started anew once the
// configuration changes, as what it loads is kept by Node, and ended after a while unasked.

import { fork, type ChildProcess } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Linted, LintRequest, LintTool } from './lint-worker.js';

/** Where a file's linter is, and its configuration. */
interface Found {
  /** The configuration's folder, which it runs in. */
  folder: string;
  config: string;
  /** Whether it's ESLint's `eslint.config.js` or the like, not `.eslintrc`. */
  flat: boolean;
  /** The package's file to load. */
  entry: string;
}

/** What a linter's called, its package, and how its configuration's found. */
const TOOLS: Record<
  LintTool,
  {
    name: string;
    /** The names of its configuration's file. */
    config: RegExp;
    /** What it's under in a `package.json`. */
    key: string;
    /** Those looked for before the others, however far above. */
    flat?: RegExp;
  }
> = {
  eslint: {
    name: 'ESLint',
    config: /^\.eslintrc(\.([cm]?js|json|ya?ml))?$/,
    key: 'eslintConfig',
    flat: /^eslint\.config\.[cm]?[jt]s$/,
  },
  stylelint: {
    name: 'Stylelint',
    config: /^(\.stylelintrc(\.([cm]?[jt]s|json|ya?ml))?|stylelint\.config\.[cm]?[jt]s)$/,
    key: 'stylelint',
  },
};

/** The closest configuration above a file, a flat one before the others, and the closest package. */
async function find(tool: LintTool, path: string): Promise<Found | undefined> {
  const { config: named, key, flat: before } = TOOLS[tool];
  let other: { folder: string; config: string } | undefined;
  let flat: typeof other;
  for (let folder = dirname(path); !flat && (before || !other); folder = dirname(folder)) {
    const names = await readdir(folder).catch(() => []);
    const config = names.find((name) => before?.test(name));
    if (config) flat = { folder, config: join(folder, config) };
    const own = names.find((name) => named.test(name)) ?? (await inManifest(folder, names, key));
    if (own) other ??= { folder, config: join(folder, own) };
    if (dirname(folder) === folder) break;
  }
  const at = flat ?? other;
  if (!at) return undefined;
  try {
    const entry = createRequire(join(at.folder, 'noop.js')).resolve(tool);
    return { ...at, flat: flat !== undefined, entry };
  } catch {
    // Not installed.
    return undefined;
  }
}

/** The `package.json` of a folder, where it has the configuration in it, under a key of its own. */
async function inManifest(
  folder: string,
  names: readonly string[],
  key: string,
): Promise<string | undefined> {
  const name = 'package.json';
  if (!names.includes(name)) return undefined;
  try {
    const manifest = JSON.parse(await readFile(join(folder, name), 'utf8')) as object;
    return key in manifest ? name : undefined;
  } catch {
    // Being written, say.
    return undefined;
  }
}

/** How long one question may take before its process is ended, in ms: rules with types are slow. */
export const PATIENCE = 60_000;
/** How long a process is kept unasked, in ms: one with a project's types takes much memory. */
export const IDLE = 5 * 60_000;

/** What a linter said of a text; or why it couldn't. */
export type LintAnswer = Linted | { refused: string };

interface Job {
  request: Omit<LintRequest, 'id'>;
  answer: (answer: LintAnswer | null) => void;
}

/** One folder's process: a question at a time, of each file the last asked. */
class Worker {
  readonly #waiting = new Map<string, Job>();
  #current: Job | undefined;
  #timer: NodeJS.Timeout | undefined;
  #count = 0;

  constructor(
    private readonly name: string,
    readonly stamp: number,
    private readonly child: ChildProcess,
    private readonly patience: number,
    private readonly idle: number,
    /** Told once it has ended, or is to: another is started for the next question. */
    private readonly gone: () => void,
  ) {
    child.on('message', (said) => {
      const { id, ...answer } = said as { id: number } & LintAnswer;
      if (id === this.#count) this.#answered(answer);
    });
    child.on('error', (error) => {
      this.end(`${this.name} couldn’t be started: ${error.message}`);
    });
    child.on('exit', () => {
      this.end(`${this.name} ended before it answered`);
    });
  }

  ask(request: Job['request']): Promise<LintAnswer | null> {
    return new Promise((answer) => {
      const key = `${request.fix ? 'fix' : 'lint'} ${request.path}`;
      // Of a text edited since: nobody waits for it.
      this.#waiting.get(key)?.answer(null);
      this.#waiting.set(key, { request, answer });
      this.#next();
    });
  }

  #next(): void {
    if (this.#current) return;
    clearTimeout(this.#timer);
    const [first] = this.#waiting;
    if (!first) {
      this.#timer = setTimeout(() => {
        this.end('');
      }, this.idle);
      this.#timer.unref();
      return;
    }
    const [key, job] = first;
    this.#waiting.delete(key);
    this.#current = job;
    this.child.send({ id: ++this.#count, ...job.request } satisfies LintRequest);
    this.#timer = setTimeout(() => {
      this.end(`${this.name} took longer than ${String(this.patience / 1000)} seconds`);
    }, this.patience);
  }

  #answered(answer: LintAnswer): void {
    const job = this.#current;
    this.#current = undefined;
    job?.answer(answer);
    this.#next();
  }

  /** Ends the process: what's asked is refused, and what waits isn't answered. */
  end(refused: string): void {
    this.gone();
    clearTimeout(this.#timer);
    this.child.removeAllListeners();
    // One that couldn't start says so later too.
    this.child.on('error', () => undefined);
    this.child.kill();
    this.#current?.answer({ refused });
    for (const { answer } of this.#waiting.values()) answer(null);
    this.#current = undefined;
    this.#waiting.clear();
  }
}

/** This host's own entry point, run as Node, as a linter's process. */
const start = (folder: string): ChildProcess =>
  fork(process.argv[1] as string, ['lint'], {
    cwd: folder,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    // What a configuration prints isn't anyone's to read.
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });

export class Linters {
  /** By what they run, and their folders. */
  readonly #workers = new Map<string, Worker>();

  constructor(
    private readonly spawn: (folder: string) => ChildProcess = start,
    private readonly patience = PATIENCE,
    private readonly idle = IDLE,
  ) {}

  /** Whether a file's project has a linter: its package, and a configuration. Runs none of it. */
  async has(tool: LintTool, path: string): Promise<boolean> {
    return (await find(tool, path)) !== undefined;
  }

  /** A linter's problems in a text, or the text `fix`ed; null without it, or once another is asked. */
  async lint(tool: LintTool, path: string, text: string, fix: boolean): Promise<LintAnswer | null> {
    const found = await find(tool, path);
    if (!found) return null;
    const { folder, config, flat, entry } = found;
    const { mtimeMs: stamp } = await stat(config);
    const { name } = TOOLS[tool];
    const key = `${tool} ${folder}`;
    let worker = this.#workers.get(key);
    if (worker && worker.stamp !== stamp) {
      worker.end(`${name}’s configuration changed`);
      worker = undefined;
    }
    if (!worker) {
      worker = new Worker(name, stamp, this.spawn(folder), this.patience, this.idle, () => {
        this.#workers.delete(key);
      });
      this.#workers.set(key, worker);
    }
    return worker.ask({ tool, path, text, fix, folder, flat, entry });
  }

  close(): void {
    for (const worker of [...this.#workers.values()]) worker.end('');
  }
}
