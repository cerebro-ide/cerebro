// Every session there has been (docs/design-session-history.md): Claude Code's transcripts, a JSONL
// file per session under `projects/<the folder, encoded>/` in its folder, listed, and searched for
// what was said in them. Only read. Measured on 2.1.356: an entry has the session's folder (`cwd`)
// and branch (`gitBranch`); its name is an `ai-title` entry's `aiTitle`, or a `custom-title`'s
// `customTitle` once renamed, written again as it goes on.

import { spawn } from 'node:child_process';
import { open, readdir, stat, type FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { rgPath } from '@vscode/ripgrep';
import { toSlashes } from './files.js';
import type { Git } from './git.js';
import { nameOf } from './sessions.js';
import { saidIn } from './transcripts.js';

/** A session there has been. */
export interface PastSession {
  id: string;
  /** The name Claude Code gave it, or the user; else its first prompt, cut short. */
  name: string;
  /** The folder it last worked in, and its branch then. */
  cwd: string;
  branch?: string;
  /** When its transcript was last written, in milliseconds since the epoch. */
  time: number;
  transcript: string;
  /** The name the user gave it in Claude Code (`/rename`), if any. */
  title?: string;
  /** The first message that has what was searched for: its entry's id, and the line it's in. */
  said?: { id: string; text: string };
}

/** Where Claude Code keeps its transcripts: its `CLAUDE_CONFIG_DIR`, or `~/.claude`. */
export function claudeTranscripts(env = process.env): string {
  return join(env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'projects');
}

/** How much of a transcript's start, and of its end, is read to list it: one can be 727 MB. */
const END = 256 * 1024;

/** How much of a line found is shown, and how much of that comes before the match. */
const SHOWN = 200;
const BEFORE = 40;

async function piece(handle: FileHandle, at: number, length: number): Promise<string> {
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, at);
  return buffer.toString('utf8', 0, bytesRead);
}

/** The line starting at a byte of a file. */
async function lineAt(handle: FileHandle, start: number): Promise<string> {
  const pieces: Buffer[] = [];
  for (let at = start; ; at += END) {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(END), 0, END, at);
    const read = buffer.subarray(0, bytesRead);
    const end = read.indexOf('\n');
    pieces.push(end < 0 ? read : read.subarray(0, end));
    if (end >= 0 || bytesRead < END) return Buffer.concat(pieces).toString('utf8');
  }
}

/** An entry's fields, as far as a line is one: none of a line cut at a piece's end. */
function fieldsOf(line: string): Record<string, unknown> {
  try {
    return (JSON.parse(line) ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** The last of the entries' values that's some text. */
function lastText(entries: Record<string, unknown>[], key: string): string | undefined {
  const value = entries.findLast((entry) => typeof entry[key] === 'string' && entry[key] !== '');
  return value?.[key] as string | undefined;
}

/** A session's names in Claude Code. */
export interface Titles {
  /** The one last given to it there (`/rename`). */
  title?: string;
  /** The one Claude Code made. */
  summary?: string;
}

/**
 * The names a session has in Claude Code, from its transcript's end, where each is written as it's
 * given or made and again as the session goes on; none for those not there.
 */
export async function titlesIn(file: string): Promise<Titles> {
  try {
    const handle = await open(file);
    try {
      const { size } = await handle.stat();
      const end = await piece(handle, Math.max(0, size - END), END);
      const entries = end.split('\n').map(fieldsOf);
      const title = lastText(entries, 'customTitle');
      const summary = lastText(entries, 'aiTitle');
      return {
        ...(title === undefined ? {} : { title }),
        ...(summary === undefined ? {} : { summary }),
      };
    } finally {
      await handle.close();
    }
  } catch {
    // Not there yet, or not readable.
    return {};
  }
}

/** What a transcript's start and end say of its session; undefined for one nothing was said in. */
async function read(file: string, size: number, time: number): Promise<PastSession | undefined> {
  const handle = await open(file);
  try {
    const start = (await piece(handle, 0, END)).split('\n');
    const end = size > END ? (await piece(handle, size - END, END)).split('\n') : [];
    const entries = [...start, ...end].map(fieldsOf);
    const prompt = start.flatMap(saidIn).find((said) => said.prompt)?.text;
    const title = lastText(entries, 'customTitle');
    const name = title ?? lastText(entries, 'aiTitle') ?? prompt;
    const cwd = lastText(entries, 'cwd');
    const branch = lastText(entries, 'gitBranch');
    if (name === undefined || cwd === undefined) return undefined;
    return {
      id: basename(file, '.jsonl'),
      name: nameOf(name),
      cwd: toSlashes(cwd),
      ...(branch === undefined ? {} : { branch }),
      time,
      transcript: file,
      ...(title === undefined ? {} : { title }),
    };
  } finally {
    await handle.close();
  }
}

/** The line of a text a match is in, cut short around it. */
function around(text: string, at: number): string {
  const from = text.lastIndexOf('\n', at) + 1;
  const end = text.indexOf('\n', at);
  const start = at - from > BEFORE ? at - BEFORE : from;
  const line = text.slice(start, Math.min(end < 0 ? text.length : end, start + SHOWN));
  return `${start > from ? '…' : ''}${line.trim()}`;
}

export class SessionHistory {
  /** What was read of each transcript, while it's as it was. */
  readonly #known = new Map<
    string,
    { size: number; time: number; session: Promise<PastSession | undefined> }
  >();
  #searching: AbortController | undefined;

  constructor(
    private readonly folder = claudeTranscripts(),
    private readonly rg = rgPath,
  ) {}

  /** The sessions, the last written first; those that worked in one of the folders `within`, if given. */
  async list(within?: readonly string[]): Promise<PastSession[]> {
    const folders = await readdir(this.folder).catch(() => []);
    const files = await Promise.all(
      // A file among them has none.
      folders.map(async (name) =>
        (await readdir(join(this.folder, name)).catch(() => []))
          .filter((file) => file.endsWith('.jsonl'))
          .map((file) => join(this.folder, name, file)),
      ),
    );
    const sessions = await Promise.all(
      // One deleted meanwhile, or that can't be read, isn't listed.
      files.flat().map((file) => this.#session(file).catch(() => undefined)),
    );
    return sessions
      .filter((session) => session !== undefined)
      .filter(({ cwd }) => !within || within.some((f) => cwd === f || cwd.startsWith(`${f}/`)))
      .sort((a, b) => b.time - a.time);
  }

  async #session(file: string): Promise<PastSession | undefined> {
    const { size, mtimeMs: time } = await stat(file);
    const known = this.#known.get(file);
    if (known?.size === size && known.time === time) return known.session;
    const session = read(file, size, time);
    this.#known.set(file, { size, time, session });
    return session;
  }

  /** A session, by its id. */
  async get(id: string): Promise<PastSession | undefined> {
    return (await this.list()).find((session) => session.id === id);
  }

  /**
   * The sessions whose name, prompts or answers have a text, in any case, each with the first
   * message that does. A search stops the one before it, which finds nothing more.
   */
  async find(query: string, within?: readonly string[]): Promise<PastSession[]> {
    this.#searching?.abort();
    const searching = new AbortController();
    this.#searching = searching;
    const wanted = query.trim();
    const sessions = await this.list(within);
    if (wanted === '' || sessions.length === 0) return sessions;
    const places = await this.#places(wanted, searching.signal);
    const lower = wanted.toLowerCase();
    const found = await Promise.all(
      sessions.map(async (session) => {
        const said = await firstSaid(
          session.transcript,
          places.get(session.transcript) ?? [],
          lower,
        );
        if (said) return { ...session, said };
        return session.name.toLowerCase().includes(lower) ? session : undefined;
      }),
    );
    return found.filter((session) => session !== undefined);
  }

  /**
   * Where each transcript's lines that may say a text start, in bytes. ripgrep looks only in the
   * fields what's said is in, as tools' output has most words (5,432 lines had "coverage" on the
   * machine this was written on, 2,189 in these fields); who said it is for the line to tell.
   */
  #places(text: string, signal: AbortSignal): Promise<Map<string, number[]>> {
    // As it's written in JSON, and no regular expression.
    const literal = JSON.stringify(text)
      .slice(1, -1)
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new Promise((resolve, reject) => {
      const child = spawn(
        this.rg,
        [
          '--no-config',
          '--no-ignore',
          '--hidden',
          '--ignore-case',
          '--glob=*.jsonl',
          // Not the subagents', deeper.
          '--max-depth=2',
          '--byte-offset',
          '--no-line-number',
          '--no-heading',
          '--with-filename',
          '--null',
          // Its place alone: a line can be megabytes.
          '--max-columns=1',
          '-e',
          `"(?:text|content|prompt)":"(?:[^"\\\\]|\\\\.)*?${literal}`,
          '--',
          '.',
        ],
        { cwd: this.folder, stdio: ['ignore', 'pipe', 'ignore'], signal },
      );
      const places = new Map<string, number[]>();
      const lines = createInterface({ input: child.stdout });
      lines.on('line', (line) => {
        const [path, rest] = line.split('\0') as [string, string];
        const file = join(this.folder, path);
        const known = places.get(file);
        if (known) known.push(parseInt(rest, 10));
        else places.set(file, [parseInt(rest, 10)]);
      });
      child.on('error', (error) => {
        // Stopped for the next search.
        if (signal.aborted) resolve(new Map());
        else reject(error);
      });
      lines.on('close', () => {
        resolve(places);
      });
    });
  }
}

/** The first message that has a text (in lower case), of those starting at `places`. */
async function firstSaid(
  file: string,
  places: readonly number[],
  text: string,
): Promise<PastSession['said']> {
  if (places.length === 0) return undefined;
  const handle = await open(file);
  try {
    for (const place of places) {
      for (const said of saidIn(await lineAt(handle, place))) {
        const at = said.text.toLowerCase().indexOf(text);
        if (at >= 0) return { id: said.id, text: around(said.text, at) };
      }
    }
    return undefined;
  } finally {
    await handle.close();
  }
}

/**
 * The project a folder is in: its repository's main worktree, or the folder itself outside one;
 * undefined for a folder that's gone.
 */
export async function projectAt(folder: string, run: Git): Promise<string | undefined> {
  const there = await stat(folder).catch(() => undefined);
  if (!there?.isDirectory()) return undefined;
  try {
    const args = ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'];
    const [top, common] = (await run(folder, args)).trim().split('\n') as [string, string];
    return common.endsWith('/.git') ? common.slice(0, -'/.git'.length) : top;
  } catch {
    return folder;
  }
}
