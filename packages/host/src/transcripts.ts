// A session's prompts, read from Claude Code's transcript: a JSON line per entry, in a file whose
// path its hooks give (`transcript_path`), which moves with the session (measured: a session that
// entered a worktree with EnterWorktree had its transcript under the worktree's folder in
// `~/.claude/projects`). Measured on Claude Code 2.1.354: a prompt is a `user` entry whose content is
// a string or text (and image) blocks; its tool results are `user` entries of `tool_result` blocks,
// a skill's text is marked `isMeta`, a subagent's entries `isSidechain`, and a slash command comes
// as `<command-name>…` (after a `<local-command-caveat>…`, marked `isMeta`), a background task's end
// as `<task-notification>…`. On 2.1.356: a prompt sent while Claude works is an `attachment` entry of
// type `queued_command`, and nowhere else, as are a task's end (`commandMode: 'task-notification'`)
// and another session's message (`isMeta`); a compaction is a `system` entry of subtype
// `compact_boundary`, and the summary it leaves a `user` entry marked `isCompactSummary`; a turn
// stopped is a `user` entry, `[Request interrupted by user]`; and an answer that failed (a limit
// reached) is an `assistant` entry marked `isApiErrorMessage`. An edit's result has beside its message
// (`toolUseResult`) the change to the file, as a patch's hunks (`structuredPatch`).

import { randomUUID } from 'node:crypto';
import { watch, type FSWatcher } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { stripVTControlCharacters } from 'node:util';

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
  isCompactSummary?: unknown;
  isApiErrorMessage?: unknown;
  subtype?: unknown;
  /** A `system` entry's words. */
  content?: unknown;
  message?: { content?: unknown; usage?: unknown } | null;
  toolUseResult?: unknown;
  attachment?: { type?: unknown; commandMode?: unknown; isMeta?: unknown; prompt?: unknown } | null;
}

/** A prompt's text: a string, or text blocks joined, or `[image]` for images alone; else undefined. */
function textOf(content: unknown): string | undefined {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  const blocks = content as { type?: unknown; text?: unknown }[];
  if (!blocks.every((b) => b.type === 'text' || b.type === 'image')) return undefined;
  const text = blocks.flatMap((b) => (typeof b.text === 'string' ? [b.text] : [])).join('\n');
  return text === '' && blocks.length > 0 ? '[image]' : text;
}

/** What the user sent, as an entry has it: at once, or while Claude worked. */
function sentIn(entry: Entry): unknown {
  if (entry.type === 'user' && entry.isMeta !== true && entry.isCompactSummary !== true) {
    return entry.message?.content;
  }
  const { type, commandMode, isMeta, prompt } = entry.attachment ?? {};
  const queued = type === 'queued_command' && commandMode === 'prompt' && isMeta !== true;
  return queued ? prompt : undefined;
}

/** A turn stopped, as Claude Code writes it among the prompts. */
const INTERRUPTED = /^\[(Request interrupted by user.*)\]$/;

/** What happened to the conversation, in Claude Code's words: a turn stopped, or a compaction. */
function noteOf(entry: Entry): string | undefined {
  if (entry.type === 'system' && entry.subtype === 'compact_boundary') {
    return typeof entry.content === 'string' ? entry.content : undefined;
  }
  return INTERRUPTED.exec(textOf(sentIn(entry)) ?? '')?.[1];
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
  const text = textOf(sentIn(entry));
  if (text === undefined || /^<(command-|local-command-|task-notification>)/.test(text)) {
    return undefined;
  }
  if (typeof entry.timestamp !== 'string') return undefined;
  return { id, text, time: Date.parse(entry.timestamp) };
}

/** A line of a transcript as its entry: none for another thing, or a subagent's. */
function entryOf(line: string): Entry | undefined {
  try {
    const entry = JSON.parse(line) as Entry | null;
    return entry?.isSidechain === true ? undefined : (entry ?? undefined);
  } catch {
    return undefined;
  }
}

/** What an answer's part is known by: its entry's id, and its place in it. */
const partId = (id: string, index: number) => `${id}:${String(index)}`;

/**
 * What was said in a line of a transcript, by the ids its Chat has it by: a prompt, or a reply's
 * texts. Nothing for what Claude Code said, or a tool.
 */
export function saidIn(line: string): { id: string; text: string; prompt: boolean }[] {
  const entry = entryOf(line);
  if (typeof entry?.uuid !== 'string' || noteOf(entry) !== undefined) return [];
  const id = entry.uuid;
  const prompt = promptOf(entry, id);
  if (prompt) return [{ id, text: prompt.text, prompt: true }];
  const content = entry.message?.content;
  if (entry.type !== 'assistant' || entry.isApiErrorMessage === true || !Array.isArray(content)) {
    return [];
  }
  return (content as Part[]).flatMap(({ type, text }, index) =>
    type === 'text' && typeof text === 'string'
      ? [{ id: partId(id, index), text, prompt: false }]
      : [],
  );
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
 * tool calls, each with its result once it has one, and what happened to it: a turn stopped, a
 * compaction. A reply's thinking isn't shown. A reply that's an error is Claude Code's, not Claude's.
 */
export type ChatEntry =
  | ({ kind: 'prompt' } & Prompt)
  | { kind: 'reply'; id: string; text: string; error?: boolean }
  | { kind: 'note'; id: string; text: string }
  | {
      kind: 'tool';
      id: string;
      name: string;
      input: unknown;
      result?: string;
      error?: boolean;
      /** The first line it changed in the file it edited or wrote, from 1, as the file was then. */
      line?: number;
    };

/**
 * A tool result's text: a string, or its text blocks joined, an image as `[image]`; without the
 * terminal's colours (`ESC[32m`), which some commands print even to a file.
 */
function resultText(content: unknown): string {
  if (typeof content === 'string') return stripVTControlCharacters(content);
  if (!Array.isArray(content)) return '';
  const text = (content as { type?: unknown; text?: unknown }[])
    .map((b) => (typeof b.text === 'string' ? b.text : b.type === 'image' ? '[image]' : ''))
    .filter((part) => part !== '')
    .join('\n');
  return stripVTControlCharacters(text);
}

/**
 * The first line an edit or a write changed, from its result. None for an edit with several hunks:
 * they can hold what else changed the file, a hunk before the edit's (3 of the 3 such edits in the
 * transcripts on the machine this was written on; the 22 with one hunk were all at its place).
 */
function changedLine(result: unknown): number | undefined {
  const { structuredPatch: hunks, oldString } = (result ?? {}) as Record<string, unknown>;
  if (!Array.isArray(hunks) || (hunks.length > 1 && typeof oldString === 'string'))
    return undefined;
  const { newStart, lines } = (hunks[0] ?? {}) as { newStart?: unknown; lines?: unknown };
  if (typeof newStart !== 'number' || !Array.isArray(lines)) return undefined;
  // By the text and not the marks: a line put in before one like it can be marked as after it.
  const side = (other: string) =>
    lines.map(String).flatMap((line) => (line.startsWith(other) ? [] : [line.slice(1)]));
  const [was, now] = [side('+'), side('-')];
  const at = was.findIndex((line, index) => line !== now[index]);
  return newStart + (at < 0 ? was.length : at);
}

/**
 * What a page has of a conversation: which transcript's, up to which of its changes, and from which
 * entry on, by its index.
 */
export interface Had {
  of: string;
  revision: number;
  first: number;
}

/** What a page asks of a conversation: its last entries, or on from what it has. */
export interface Asked {
  had?: Had;
  /** More of those before what it has. */
  earlier?: boolean;
  /** Those from this one on, by its id: a prompt, or a reply. */
  entry?: string;
}

/** A session's conversation, from its entry `first` on: those that aren't as the page has them. */
export interface Chat extends Had {
  /** The index of the first entry given: those from `first` to it are as the page has them. */
  from: number;
  entries: ChatEntry[];
  /** The tokens in its context after its last answer; none before the first. */
  context?: number;
}

/**
 * How many of a conversation's entries a page is given to start with, and more at a time: all of
 * them took a page 3.3 s to show at 3,400 entries, and 24 s at 38,000 (measured).
 */
const SHARE = 200;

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
  /** Told to the page, so what it has of another, or before a restart, isn't taken for this one's. */
  #id = randomUUID();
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

  /** The conversation's end, as far as it's written, as a page asks. */
  async chat(asked: Asked = {}): Promise<Chat> {
    await this.#read();
    const length = this.#entries.length;
    const had = asked.had?.of === this.#id ? asked.had : undefined;
    const has = had?.first ?? length;
    const share = had && !asked.earlier ? has : Math.max(0, has - SHARE);
    const wanted = this.#entries.findIndex((e) => e.id === asked.entry);
    const first = wanted < 0 ? share : Math.min(share, wanted);
    // More than it has: all of it from there; else from the first that changed since.
    const altered = this.#changed.findIndex((r, i) => i >= first && r > (had?.revision ?? 0));
    const from = first < has ? first : altered < 0 ? length : altered;
    return {
      of: this.#id,
      revision: this.#revision,
      first,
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
    this.#id = randomUUID();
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
    const entry = entryOf(line);
    if (!entry) return;
    if (entry.type === 'assistant') this.#context = contextOf(entry) ?? this.#context;
    if (typeof entry.uuid !== 'string') return;
    const id = entry.uuid;
    const note = noteOf(entry);
    if (note !== undefined) {
      this.#push({ kind: 'note', id, text: note });
      return;
    }
    const prompt = promptOf(entry, id);
    if (prompt) {
      this.#push({ kind: 'prompt', ...prompt });
      return;
    }
    const content = entry.message?.content;
    if (!Array.isArray(content)) return;
    (content as Part[]).forEach((part, index) => {
      if (entry.type === 'assistant') {
        this.#addPart(part, partId(id, index), entry.isApiErrorMessage === true);
      } else if (entry.type === 'user' && part.type === 'tool_result') {
        this.#addResult(part, changedLine(entry.toolUseResult));
      }
    });
  }

  /** A part of an answer: a reply, or a tool call. */
  #addPart(part: Part, id: string, error: boolean): void {
    if (part.type === 'text' && typeof part.text === 'string') {
      this.#push({ kind: 'reply', id, text: part.text, ...(error ? { error } : {}) });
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
  #addResult(part: Part, line: number | undefined): void {
    const index = this.#tools.get(part.tool_use_id as string);
    if (index === undefined) return;
    this.#entries[index] = {
      ...(this.#entries[index] as Extract<ChatEntry, { kind: 'tool' }>),
      result: resultText(part.content),
      ...(part.is_error === true ? { error: true } : {}),
      ...(line === undefined ? {} : { line }),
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
