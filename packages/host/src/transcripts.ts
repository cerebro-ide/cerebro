// A session's prompts, read from Claude Code's transcript: a JSON line per entry, in a file whose
// path its hooks give (`transcript_path`), which moves with the session (measured: a session that
// entered a worktree with EnterWorktree had its transcript under the worktree's folder in
// `~/.claude/projects`). Measured on Claude Code 2.1.354: a prompt is a `user` entry whose content is
// a string or text (and image) blocks; its tool results are `user` entries of `tool_result` blocks,
// a skill's text is marked `isMeta`, a subagent's entries `isSidechain`, and a slash command comes
// as `<command-name>…` (after a `<local-command-caveat>…`, marked `isMeta`), a background task's end
// as `<task-notification>…`.

import { randomUUID } from 'node:crypto';
import { watch, type FSWatcher } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';

/** A prompt the user sent in a session. */
export interface Prompt {
  /** Its entry's id in the transcript. */
  id: string;
  text: string;
  /** When it was sent, in milliseconds since the epoch. */
  time: number;
}

interface Entry {
  type?: unknown;
  uuid?: unknown;
  timestamp?: unknown;
  isMeta?: unknown;
  isSidechain?: unknown;
  message?: { content?: unknown; usage?: unknown } | null;
}

/** A prompt's text: a string, or text blocks joined; undefined for anything else. */
function textOf(content: unknown): string | undefined {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  const blocks = content as { type?: unknown; text?: unknown }[];
  if (!blocks.every((b) => b.type === 'text' || b.type === 'image')) return undefined;
  return blocks.flatMap((b) => (typeof b.text === 'string' ? [b.text] : [])).join('\n');
}

/** A part of an entry's content, as far as it's known: none of it is certain. */
interface Part {
  type?: unknown;
  text?: unknown;
  id?: unknown;
  name?: unknown;
  input?: unknown;
  tool_use_id?: unknown;
  content?: unknown;
  is_error?: unknown;
}

/** The prompt an entry is, if it's one the user sent. */
function promptOf(entry: Entry, id: string): Prompt | undefined {
  if (entry.type !== 'user' || entry.isMeta === true) return undefined;
  const text = textOf(entry.message?.content);
  if (text === undefined || /^<(command-|local-command-|task-notification>)/.test(text)) {
    return undefined;
  }
  if (typeof entry.timestamp !== 'string') return undefined;
  return { id, text, time: Date.parse(entry.timestamp) };
}

/**
 * The tokens in a session's context after an answer: what that answer was given, read and written to
 * the cache included. Undefined for one without counts. Measured on 2.1.353: an `assistant` entry's
 * `message.usage` has `input_tokens`, `cache_creation_input_tokens` and `cache_read_input_tokens`,
 * whose sum was the status line's `context_window.total_input_tokens` (26,507 of 1,000,000, given as
 * 3% used).
 */
function contextOf(entry: Entry): number | undefined {
  const usage = (entry.message?.usage ?? {}) as Record<string, unknown>;
  if (typeof usage.input_tokens !== 'number') return undefined;
  return ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']
    .map((key) => usage[key])
    .reduce<number>((sum, n) => sum + (typeof n === 'number' ? n : 0), 0);
}

/**
 * A session's conversation, as its Chat view shows it: the prompts, the replies (Markdown), and the
 * tool calls, each with its result once it has one. A reply's thinking isn't shown.
 */
export type ChatEntry =
  | ({ kind: 'prompt' } & Prompt)
  | { kind: 'reply'; id: string; text: string }
  | { kind: 'tool'; id: string; name: string; input: unknown; result?: string; error?: boolean };

/** A tool result's text: a string, or its text blocks joined, an image as `[image]`. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return (content as { type?: unknown; text?: unknown }[])
    .map((b) => (typeof b.text === 'string' ? b.text : b.type === 'image' ? '[image]' : ''))
    .filter((text) => text !== '')
    .join('\n');
}

/** What a page has of a conversation: which transcript's, and up to which of its changes. */
export interface Had {
  of: string;
  revision: number;
}

/** A session's conversation: its entries from one on, those before it as the page has them. */
export interface Chat extends Had {
  /** The index of the first entry given. */
  from: number;
  entries: ChatEntry[];
  /** The tokens in its context after its last answer; none before the first. */
  context?: number;
}

/** How much of a transcript is read at a time: the host answers others between. */
const PIECE = 1024 * 1024;

/**
 * A transcript, read on from where it was read to: Claude Code only adds to one (seen on 2.1.356,
 * its start the same as it grew), and they grow long. Read whole at each change, one of 70 MB took a
 * second and held the host up for 0.7 s, and one of 727 MB, longer than a string can be, showed
 * nothing (measured).
 *
 * Its entries, measured on 2.1.354: an `assistant` entry's content is `text`, `thinking` and
 * `tool_use` parts (a `tool_use` with its `id`, `name` and `input`); a tool's result is a
 * `tool_result` part of a later `user` entry, naming the call (`tool_use_id`), with its `content` (a
 * string, or text and image blocks) and `is_error`.
 */
export class Transcript {
  /** Told to the page, so what it has of another isn't taken for this one's. */
  readonly #id = randomUUID();
  #entries: ChatEntry[] = [];
  /** The change each entry was last made or altered in. */
  #changed: number[] = [];
  #revision = 0;
  /** The index of each tool call, by its id. */
  readonly #tools = new Map<string, number>();
  #context: number | undefined;
  /** The file read, up to where, and the start of a line whose end wasn't there yet. */
  #inode: bigint | undefined;
  #at = 0;
  #rest: Buffer[] = [];
  /** Reads, one after another. */
  #reading: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  /** The conversation, as far as it's written: what changed since a page read it, or all. */
  async chat(had?: Had): Promise<Chat> {
    await this.#read();
    const since = had?.of === this.#id ? had.revision : 0;
    const first = this.#changed.findIndex((revision) => revision > since);
    const from = first < 0 ? this.#entries.length : first;
    return {
      of: this.#id,
      revision: this.#revision,
      from,
      entries: this.#entries.slice(from),
      ...(this.#context === undefined ? {} : { context: this.#context }),
    };
  }

  /** The prompts in it, in order. */
  async prompts(): Promise<Prompt[]> {
    await this.#read();
    return this.#entries.flatMap((entry) =>
      entry.kind === 'prompt' ? [{ id: entry.id, text: entry.text, time: entry.time }] : [],
    );
  }

  #read(): Promise<void> {
    this.#reading = this.#reading.then(async () => {
      try {
        const handle = await open(this.file);
        try {
          await this.#readOn(handle);
        } finally {
          await handle.close();
        }
      } catch {
        // Not there, or not readable: as it was.
      }
    });
    return this.#reading;
  }

  async #readOn(handle: FileHandle): Promise<void> {
    const { ino, size } = await handle.stat({ bigint: true });
    if (ino !== this.#inode || size < this.#at) this.#restart(ino);
    this.#revision++;
    for (;;) {
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(PIECE), 0, PIECE, this.#at);
      if (bytesRead === 0) return;
      this.#at += bytesRead;
      const piece = buffer.subarray(0, bytesRead);
      const end = piece.lastIndexOf('\n');
      if (end < 0) {
        this.#rest.push(piece);
        continue;
      }
      const lines = Buffer.concat([...this.#rest, piece.subarray(0, end)]).toString('utf8');
      this.#rest = [piece.subarray(end + 1)];
      for (const line of lines.split('\n')) this.#add(line);
    }
  }

  /** Another file, or one written anew: read from its start. */
  #restart(inode: bigint): void {
    this.#inode = inode;
    this.#at = 0;
    this.#rest = [];
    this.#entries = [];
    this.#changed = [];
    this.#tools.clear();
    this.#context = undefined;
  }

  #push(entry: ChatEntry): void {
    this.#entries.push(entry);
    this.#changed.push(this.#revision);
  }

  /** Takes in a line: an entry of Claude Code's, or something else, left out. */
  #add(line: string): void {
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      return;
    }
    if (entry.isSidechain === true) return;
    if (entry.type === 'assistant') this.#context = contextOf(entry) ?? this.#context;
    if (typeof entry.uuid !== 'string') return;
    const id = entry.uuid;
    const prompt = promptOf(entry, id);
    if (prompt) {
      this.#push({ kind: 'prompt', ...prompt });
      return;
    }
    const content = entry.message?.content;
    if (!Array.isArray(content)) return;
    (content as Part[]).forEach((part, index) => {
      if (entry.type === 'assistant') this.#addPart(part, `${id}:${String(index)}`);
      else if (entry.type === 'user' && part.type === 'tool_result') this.#addResult(part);
    });
  }

  /** A part of an answer: a reply, or a tool call. */
  #addPart(part: Part, id: string): void {
    if (part.type === 'text' && typeof part.text === 'string') {
      this.#push({ kind: 'reply', id, text: part.text });
    } else if (
      part.type === 'tool_use' &&
      typeof part.id === 'string' &&
      typeof part.name === 'string'
    ) {
      this.#tools.set(part.id, this.#entries.length);
      this.#push({ kind: 'tool', id: part.id, name: part.name, input: part.input });
    }
  }

  /** A tool's result, given to its call. */
  #addResult(part: Part): void {
    const index = this.#tools.get(part.tool_use_id as string);
    if (index === undefined) return;
    this.#entries[index] = {
      ...(this.#entries[index] as Extract<ChatEntry, { kind: 'tool' }>),
      result: resultText(part.content),
      ...(part.is_error === true ? { error: true } : {}),
    };
    this.#changed[index] = this.#revision;
  }
}

/** The transcripts read, each kept to be read on, by its file. */
export class Transcripts {
  readonly #read = new Map<string, Transcript>();

  of(file: string): Transcript {
    let found = this.#read.get(file);
    if (!found) {
      found = new Transcript(file);
      this.#read.set(file, found);
    }
    return found;
  }
}

/** How long a transcript's writes pause before a change is told: a turn writes dozens of entries. */
const GATHER = 100;

/**
 * Tells of changes to sessions' transcripts as they're written. The hooks don't do for this: Claude
 * Code writes a reply to its transcript after its Stop hook has run (measured on 2.1.354: read as
 * the Stop hook told of it, the transcript didn't have the reply yet).
 */
export class TranscriptWatch {
  readonly #watched = new Map<string, { file: string; watcher: FSWatcher }>();

  constructor(private readonly changed: (id: string) => void) {}

  /** Watches a session's transcript, if not already: the one it now has, if it moved. */
  watch(id: string, file: string): void {
    const before = this.#watched.get(id);
    if (before?.file === file) return;
    before?.watcher.close();
    this.#watched.delete(id);
    let gathering: ReturnType<typeof setTimeout> | undefined;
    try {
      // Told once the writes pause: Claude Code writes an entry at a time (a claim).
      const watcher = watch(file, () => {
        clearTimeout(gathering);
        gathering = setTimeout(() => {
          this.changed(id);
        }, GATHER);
      });
      watcher.on('close', () => {
        clearTimeout(gathering);
      });
      this.#watched.set(id, { file, watcher });
    } catch {
      // Not there (yet): read again as the session's hooks tell of it.
    }
  }

  closeAll(): void {
    for (const { watcher } of this.#watched.values()) watcher.close();
    this.#watched.clear();
  }
}
