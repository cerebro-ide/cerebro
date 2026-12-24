// ESLint's own process (eslint.ts), started with `main.js eslint`: it loads the project's ESLint, which
// loads the project's configuration, and answers a question at a time. Its API is the same in ESLint 8,
// 9 and 10 but for how a class for either kind of configuration is come by (measured with 10.13).

import { pathToFileURL } from 'node:url';

export interface LintRequest {
  id: number;
  path: string;
  text: string;
  /** Answers with the text fixed. */
  fix: boolean;
  folder: string;
  flat: boolean;
  entry: string;
}

interface Position {
  line: number;
  column: number;
}

interface Edit {
  from: Position;
  to: Position;
  text: string;
}

/** A problem ESLint found, its places zero-based. */
export interface LintProblem {
  from: Position;
  to: Position;
  severity: 'error' | 'warning';
  message: string;
  /** None for a text it can't read. */
  rule?: string;
  fix?: Edit;
  suggestions: { title: string; edit: Edit }[];
}

export interface Linted {
  problems: LintProblem[];
  /** The text with what can be fixed so, where that's asked for and changes it. */
  fixed?: string;
}

interface Fix {
  range: [number, number];
  text: string;
}

/** What of ESLint's API is used. */
interface Linter {
  lintText(
    text: string,
    options: { filePath: string; warnIgnored: boolean },
  ): Promise<
    {
      output?: string;
      messages: {
        ruleId: string | null;
        severity: 1 | 2;
        message: string;
        line?: number;
        column?: number;
        endLine?: number;
        endColumn?: number;
        fix?: Fix;
        suggestions?: { desc: string; fix: Fix }[];
      }[];
    }[]
  >;
}
type LinterClass = new (options: { cwd: string; fix: boolean }) => Linter;
interface Package {
  ESLint: LinterClass;
  /** From 8.57: the class for a flat configuration, or for the older kind. */
  loadESLint?: (options: { useFlatConfig: boolean }) => Promise<LinterClass>;
}

async function linted(request: Omit<LintRequest, 'id'>): Promise<Linted> {
  const { path, text, fix, folder, flat, entry } = request;
  // It's CommonJS, as each version's is.
  const { default: eslint } = (await import(pathToFileURL(entry).href)) as { default: Package };
  const Class = (await eslint.loadESLint?.({ useFlatConfig: flat })) ?? eslint.ESLint;
  // One for each question: it keeps the configuration it loaded, which Node keeps too.
  const linter = new Class({ cwd: folder, fix });
  // None for a file that's ignored.
  const [result] = await linter.lintText(text, { filePath: path, warnIgnored: false });
  const starts = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  const placeOf = (offset: number): Position => {
    const line = starts.findLastIndex((start) => start <= offset);
    return { line, column: offset - (starts[line] as number) };
  };
  const editOf = ({ range: [from, to], text }: Fix): Edit => ({
    from: placeOf(from),
    to: placeOf(to),
    text,
  });
  const problems = (result?.messages ?? []).map((found): LintProblem => {
    const { line = 1, column = 1, endLine = line, endColumn = column } = found;
    return {
      from: { line: line - 1, column: column - 1 },
      to: { line: endLine - 1, column: endColumn - 1 },
      severity: found.severity === 2 ? 'error' : 'warning',
      message: found.message,
      ...(found.ruleId === null ? {} : { rule: found.ruleId }),
      ...(found.fix ? { fix: editOf(found.fix) } : {}),
      suggestions: (found.suggestions ?? []).map(({ desc, fix }) => ({
        title: desc,
        edit: editOf(fix),
      })),
    };
  });
  return { problems, ...(result?.output === undefined ? {} : { fixed: result.output }) };
}

/** Its process, as far as it's used: Node's own. */
export interface Channel {
  on(event: 'message', listener: (request: LintRequest) => void): unknown;
  send?: (answer: object) => unknown;
}

/** Answers what `channel` asks. */
export function serveEslint(channel: Channel): void {
  channel.on('message', ({ id, ...request }) => {
    void linted(request).then(
      (answer) => channel.send?.({ id, ...answer }),
      // The first line says what's wrong; the rest is where ESLint was.
      (error: unknown) =>
        channel.send?.({
          id,
          refused: (error instanceof Error ? error.message : String(error)).trim().split('\n')[0],
        }),
    );
  });
}
