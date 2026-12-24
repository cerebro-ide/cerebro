// Which lines a test run ran, for the editor's marks: from the report Vitest and Jest write as JSON,
// Istanbul's `coverage-final.json`, the same from both (measured with Vitest 5.0.5 and the Jest of
// 2026-12-24); and from what Node's own runner says, by the reporter it's given.

/** A file's lines with code, from 0: those run, those run with a branch not taken, those not run. */
export interface FileCoverage {
  path: string;
  covered: number[];
  partial: number[];
  missed: number[];
}

interface Place {
  start: { line?: number };
}

type Written = Record<
  string,
  {
    path: string;
    statementMap: Record<string, Place>;
    s: Record<string, number>;
    branchMap: Record<string, { loc: Place }>;
    b: Record<string, number[]>;
  }
>;

/** What Node says of a file: every line's count, blank ones' too, and its branches'. */
interface NodeFile {
  path: string;
  lines: { line: number; count: number }[];
  branches: { line: number; count: number }[];
}

/** By how many times each line ran, and whether a branch on it was never taken. */
function linesOf(
  path: string,
  lines: ReadonlyMap<number, number>,
  untaken: ReadonlySet<number | undefined>,
): FileCoverage {
  const found: FileCoverage = { path, covered: [], partial: [], missed: [] };
  for (const [line, times] of [...lines].sort(([a], [b]) => a - b)) {
    const kind = times === 0 ? 'missed' : untaken.has(line) ? 'partial' : 'covered';
    found[kind].push(line - 1);
  }
  return found;
}

/**
 * Whether a line of a text, from 0, has code of its own: not a blank one, one that closes others, or
 * a comment's.
 */
export function hasCode(text: string): (line: number) => boolean {
  const lines = text.split('\n');
  return (line) =>
    !/^\s*([)\]};,\s]*|\/\/.*|\/\*((?!\*\/).)*(\*\/\s*)?|\*([\s/].*)?)$/.test(lines[line] ?? '');
}

/** What a report's text says; throws for one not written whole. */
export function lineCoverageOf(text: string): FileCoverage[] {
  const written = JSON.parse(text) as Written | { node: NodeFile[] };
  if (Array.isArray(written['node'])) {
    return (written as { node: NodeFile[] }).node.map(({ path, lines, branches }) =>
      linesOf(
        path,
        new Map(lines.map(({ line, count }) => [line, count])),
        new Set(branches.filter(({ count }) => count === 0).map(({ line }) => line)),
      ),
    );
  }
  return Object.values(written as Written).map((file) => {
    /** How many times each line's statements ran, the most of them, as Istanbul counts lines. */
    const lines = new Map<number, number>();
    for (const [id, { start }] of Object.entries(file.statementMap)) {
      const line = start.line as number;
      lines.set(line, Math.max(lines.get(line) ?? 0, file.s[id] as number));
    }
    const untaken = new Set(
      Object.entries(file.branchMap)
        .filter(([id]) => (file.b[id] as number[]).includes(0))
        .map(([, { loc }]) => loc.start.line),
    );
    return linesOf(file.path, lines, untaken);
  });
}
