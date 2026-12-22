// A session's prompts, read from Claude Code's transcript: a JSON line per entry, in a file whose
// path its hooks give (`transcript_path`), which moves with the session (measured: a session that
// entered a worktree with EnterWorktree had its transcript under the worktree's folder in
// `~/.claude/projects`). Measured on Claude Code 2.1.354: a prompt is a `user` entry whose content is
// a string or text (and image) blocks; its tool results are `user` entries of `tool_result` blocks,
// a skill's text is marked `isMeta`, a subagent's entries `isSidechain`, and a slash command comes
// as `<command-name>…` (after a `<local-command-caveat>…`, marked `isMeta`), a background task's end
// as `<task-notification>…`.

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
  message?: { content?: unknown } | null;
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

/** The prompts in a transcript file; none if it can't be read. */
export async function readPrompts(file: string): Promise<Prompt[]> {
  try {
    return promptsOf(await readFile(file, 'utf8'));
  } catch {
    return [];
  }
}
