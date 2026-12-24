// IntelliJ's code vision in the app: each definition's usages, from its language server through the
// host, and its author, from the file's blame as IntelliJ's `VcsCodeVisionProvider` works it out
// (`getCodeAuthorInfo`, its words from `VcsBundle.properties`, read from its source).

import type { Vision } from '@cerebro-ide/ui-editor';
import type { Blame } from './blame.js';

/** The host's `lsp.codeVision`: a definition, its lines, and how many usages it has. */
export interface Definition {
  name: string;
  line: number;
  column: number;
  start: number;
  end: number;
  /** None when they aren't shown: they weren't asked for. */
  usages?: number;
}

/**
 * Who wrote a definition's lines, from 0, in IntelliJ's words: whoever has the most of its lines
 * that aren't blank (the first by name of two with as many), "+n" for the others, "*" when some
 * line is changed since the last commit; "new *" when no line is committed.
 */
export function authorOf(blame: Blame, text: string, start: number, end: number): string {
  const lines = text.split('\n');
  const names = new Map(blame.commits.map((c) => [c.hash, c.author]));
  const counts = new Map<string, number>();
  let modified = false;
  for (let line = start; line <= end; line++) {
    const hash = blame.lines[line];
    if (hash === null) modified = true;
    if (!lines[line]?.trim() || !hash) continue;
    const name = names.get(hash) as string;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const most = Math.max(...counts.values());
  const main = [...counts]
    .filter(([, n]) => n === most)
    .map(([name]) => name)
    .sort()[0];
  if (main === undefined) return 'new *';
  const others = counts.size > 1 ? ` +${String(counts.size - 1)}` : '';
  return `${main}${others}${modified ? ' *' : ''}`;
}

/** The definitions' code vision: their usages when they're counted, and their authors when the file is blamed. */
export function visionOf(
  definitions: readonly Definition[],
  blame: Blame | null,
  text: string,
): Vision[] {
  return definitions.map(({ name, line, column, usages, start, end }) => ({
    name,
    line,
    column,
    ...(usages !== undefined && { usages }),
    ...(blame ? { author: authorOf(blame, text, start, end) } : {}),
  }));
}
