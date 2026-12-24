// A linter's own process (linters.ts), started with `main.js lint`: it loads the project's ESLint or
// Stylelint, which loads the project's configuration, and answers a question at a time. ESLint's API is
// the same in 8, 9 and 10 but for how a class for either kind of configuration is come by (measured with
// 10.13); Stylelint's is measured with 18.3, and gives each problem's fix from 16.15, a claim.

import { pathToFileURL } from 'node:url';

export type LintTool = 'eslint' | 'stylelint';

export interface LintRequest {
  id: number;
  tool: LintTool;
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

/** A problem a linter found, its places zero-based. */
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

/** What of Stylelint's API is used. */
interface Stylelint {
  lint(options: {
    code: string;
    codeFilename: string;
    cwd: string;
    fix: boolean;
    computeEditInfo: boolean;
  }): Promise<{
    /** The text fixed, where that's asked for. */
    code?: string;
    results: {
      warnings: {
        line: number;
        column: number;
        endLine?: number;
        endColumn?: number;
        rule: string;
        severity: 'error' | 'warning';
        text: string;
        fix?: Fix;
      }[];
      /** What's wrong with the configuration's rules. */
      invalidOptionWarnings: { text: string }[];
    }[];
  }>;
}

/** What makes an edit of a fix, whose places are the text's offsets. */
function editsIn(text: string): (fix: Fix) => Edit {
  const starts = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  const placeOf = (offset: number): Position => {
    const line = starts.findLastIndex((start) => start <= offset);
    return { line, column: offset - (starts[line] as number) };
  };
  return ({ range: [from, to], text }) => ({ from: placeOf(from), to: placeOf(to), text });
}

type Asked = Omit<LintRequest, 'id' | 'tool'>;

/** Stylelint's name for a text it can't read, where a rule's would be. */
const UNREADABLE = 'CssSyntaxError';

async function stylelinted({ path, text, fix, folder, entry }: Asked): Promise<Linted> {
  const { default: stylelint } = (await import(pathToFileURL(entry).href)) as {
    default: Stylelint;
  };
  const { code, results } = await stylelint.lint({
    code: text,
    codeFilename: path,
    cwd: folder,
    fix,
    computeEditInfo: !fix,
  });
  const editOf = editsIn(text);
  // None for a file that's ignored.
  const [result] = results;
  const problems = (result?.warnings ?? []).map((found): LintProblem => {
    const { line, column, endLine = line, endColumn = column, rule } = found;
    return {
      from: { line: line - 1, column: column - 1 },
      to: { line: endLine - 1, column: endColumn - 1 },
      severity: found.severity,
      // The rule is told apart.
      message: found.text.replace(` (${rule})`, ''),
      ...(rule === UNREADABLE ? {} : { rule }),
      ...(found.fix ? { fix: editOf(found.fix) } : {}),
      suggestions: [],
    };
  });
  const top = { line: 0, column: 0 };
  for (const { text } of result?.invalidOptionWarnings ?? []) {
    problems.push({ from: top, to: top, severity: 'warning', message: text, suggestions: [] });
  }
  return { problems, ...(code === undefined || code === text ? {} : { fixed: code }) };
}

async function eslinted(request: Asked): Promise<Linted> {
  const { path, text, fix, folder, flat, entry } = request;
  // It's CommonJS, as each version's is.
  const { default: eslint } = (await import(pathToFileURL(entry).href)) as { default: Package };
  const Class = (await eslint.loadESLint?.({ useFlatConfig: flat })) ?? eslint.ESLint;
  // One for each question: it keeps the configuration it loaded, which Node keeps too.
  const linter = new Class({ cwd: folder, fix });
  // None for a file that's ignored.
  const [result] = await linter.lintText(text, { filePath: path, warnIgnored: false });
  const editOf = editsIn(text);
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
export function serveLinter(channel: Channel): void {
  channel.on('message', ({ id, tool, ...request }) => {
    void (tool === 'eslint' ? eslinted : stylelinted)(request).then(
      (answer) => channel.send?.({ id, ...answer }),
      // The first line says what's wrong; the rest is where the linter was.
      (error: unknown) =>
        channel.send?.({
          id,
          refused: (error instanceof Error ? error.message : String(error)).trim().split('\n')[0],
        }),
    );
  });
}
