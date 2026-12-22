// A session's prompts, read from Claude Code's transcript: a JSON line per entry, in a file whose
// path its hooks give (`transcript_path`), which moves with the session (measured: a session that
// entered a worktree with EnterWorktree had its transcript under the worktree's folder in
// `~/.claude/projects`). Measured on Claude Code 2.1.354: a prompt is a `user` entry whose content is
// a string or text (and image) blocks; its tool results are `user` entries of `tool_result` blocks,
// a skill's text is marked `isMeta`, a subagent's entries `isSidechain`, and a slash command comes
// as `<command-name>…` (after a `<local-command-caveat>…`, marked `isMeta`), a background task's end
// as `<task-notification>…`.

import { watch, type FSWatcher } from 'node:fs';
import { readFile } from 'node:fs/promises';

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

/** The prompts in a transcript's text, in order. */
export function promptsOf(text: string): Prompt[] {
  const prompts: Prompt[] = [];
  for (const line of text.split('\n')) {
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (entry.type !== 'user' || entry.isMeta === true || entry.isSidechain === true) continue;
    const prompt = textOf(entry.message?.content);
    if (prompt === undefined || /^<(command-|local-command-|task-notification>)/.test(prompt))
      continue;
    if (typeof entry.uuid !== 'string' || typeof entry.timestamp !== 'string') continue;
    prompts.push({ id: entry.uuid, text: prompt, time: Date.parse(entry.timestamp) });
  }
  return prompts;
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

/**
 * The conversation in a transcript's text, in order. Measured on 2.1.354: an `assistant` entry's
 * content is `text`, `thinking` and `tool_use` parts (a `tool_use` with its `id`, `name` and
 * `input`); a tool's result is a `tool_result` part of a later `user` entry, naming the call
 * (`tool_use_id`), with its `content` (a string, or text and image blocks) and `is_error`.
 */
export function chatOf(text: string): ChatEntry[] {
  const entries: ChatEntry[] = [];
  const tools = new Map<string, Extract<ChatEntry, { kind: 'tool' }>>();
  const prompts = new Map(promptsOf(text).map((p) => [p.id, p]));
  for (const line of text.split('\n')) {
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (entry.isSidechain === true || typeof entry.uuid !== 'string') continue;
    const prompt = prompts.get(entry.uuid);
    if (prompt) {
      entries.push({ kind: 'prompt', ...prompt });
      continue;
    }
    const content = entry.message?.content;
    if (!Array.isArray(content)) continue;
    const parts = content as {
      type?: unknown;
      text?: unknown;
      id?: unknown;
      name?: unknown;
      input?: unknown;
      tool_use_id?: unknown;
      content?: unknown;
      is_error?: unknown;
    }[];
    parts.forEach((part, index) => {
      if (entry.type === 'assistant' && part.type === 'text' && typeof part.text === 'string') {
        entries.push({
          kind: 'reply',
          id: `${entry.uuid as string}:${String(index)}`,
          text: part.text,
        });
      } else if (
        entry.type === 'assistant' &&
        part.type === 'tool_use' &&
        typeof part.id === 'string' &&
        typeof part.name === 'string'
      ) {
        const tool = { kind: 'tool' as const, id: part.id, name: part.name, input: part.input };
        tools.set(part.id, tool);
        entries.push(tool);
      } else if (entry.type === 'user' && part.type === 'tool_result') {
        const tool = tools.get(part.tool_use_id as string);
        if (!tool) return;
        tool.result = resultText(part.content);
        if (part.is_error === true) tool.error = true;
      }
    });
  }
  return entries;
}

/**
 * The tokens in a session's context, after its last answer, in a transcript's text: what that
 * answer was given, read and written to the cache included. Undefined before the first. Measured on
 * 2.1.353: an `assistant` entry's `message.usage` has `input_tokens`,
 * `cache_creation_input_tokens` and `cache_read_input_tokens`, whose sum was the status line's
 * `context_window.total_input_tokens` (26,507 of 1,000,000, given as 3% used).
 */
export function contextOf(text: string): number | undefined {
  let context: number | undefined;
  for (const line of text.split('\n')) {
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (entry.type !== 'assistant' || entry.isSidechain === true) continue;
    const usage = (entry.message?.usage ?? {}) as Record<string, unknown>;
    const counts = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].map(
      (key) => usage[key],
    );
    if (typeof counts[0] !== 'number') continue;
    context = counts.reduce<number>((sum, n) => sum + (typeof n === 'number' ? n : 0), 0);
  }
  return context;
}

/** A session's conversation, and the tokens in its context (`contextOf`). */
export interface Chat {
  entries: ChatEntry[];
  context?: number;
}

/** The conversation in a transcript file; none if it can't be read. */
export async function readChat(file: string): Promise<Chat> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return { entries: [] };
  }
  const context = contextOf(text);
  return { entries: chatOf(text), ...(context === undefined ? {} : { context }) };
}

/** The prompts in a transcript file; none if it can't be read. */
export async function readPrompts(file: string): Promise<Prompt[]> {
  try {
    return promptsOf(await readFile(file, 'utf8'));
  } catch {
    return [];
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
