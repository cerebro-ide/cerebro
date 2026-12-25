// Type-Matching completion, WebStorm's Smart Completion (Ctrl+Shift+Space): of what can go at the
// caret, what's of the type expected there. TypeScript's server has no request that says which type
// that is, so each one is tried (measured, 7.0.2: 1,000 in 60 to 180 ms, in one request): the caret's
// statement is copied before itself once for each, with it in place, and those whose copy has no error
// that any value there would have fit. A function that doesn't fit, but whose result does, is offered
// called. The copies are only the server's: it's given the file's own text again after.

import type { FileAsked, GeneratePlace } from './generate.js';
import { completionsOf, type Completions } from './lsp.js';

/** Copies put before a statement: in a block that may not run, so that what follows is reached. */
const STATEMENT = ['if (null! as boolean) { ', ' }\n'] as const;
/** Copies put before a class's field, each in a class of its own. */
const FIELD = ['static { class __Cerebro { ', ' } }\n'] as const;

/** The keywords that are values. */
const VALUES = ['true', 'false', 'null', 'undefined', 'this'];
const KEYWORD = 14;
/** Method and function. */
const CALLED = [2, 3];

/** TypeScript's: an argument missing, which leaves a call's type known. */
const ARGUMENTS = [2554, 2555];
/** Its syntax errors are below this. */
const SEMANTIC = 2000;
const ERROR = 1;

/** The most text tried at once: past it, those later in the server's order aren't (a guess). */
const MOST = 2_000_000;

interface Item {
  label: string;
  kind?: number;
  sortText?: string;
  insertText?: string;
  labelDetails?: { description?: string };
  textEdit?: { newText: string };
}
interface Place {
  line: number;
  character: number;
}
interface Diagnostic {
  code?: number;
  severity?: number;
  range: { start: Place };
}
interface Nested {
  range: { start: Place; end: Place };
  parent?: Nested;
}

/** Where a text's lines start. */
function linesOf(text: string): number[] {
  const starts = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  return starts;
}

/**
 * What can go at a place that's of the type expected there; undefined where that can't be told: not
 * in TypeScript, nor where the statement can't be made out, or nothing fits.
 */
export async function smartCompletions(
  asked: FileAsked,
  at: GeneratePlace,
): Promise<Completions | undefined> {
  const { text, typed } = asked;
  if (!typed) return undefined;
  const starts = linesOf(text);
  const caret = (starts[at.line] as number) + at.column;
  const [answer, nested] = await Promise.all([
    asked.at('textDocument/completion', text, at, { context: { triggerKind: 1 } }),
    asked.at('textDocument/selectionRange', text, at, {
      positions: [{ line: at.line, character: at.column }],
    }) as Promise<Nested[] | null>,
  ]);
  const items = (
    (Array.isArray(answer)
      ? answer
      : ((answer as { items?: Item[] } | null)?.items ?? [])) as Item[]
  )
    // One to import can't be tried without its import.
    .filter((item) => item.labelDetails?.description === undefined)
    .filter((item) => item.kind !== KEYWORD || VALUES.includes(item.label))
    .sort((a, b) => (a.sortText ?? a.label).localeCompare(b.sortText ?? b.label));
  if (items.length === 0) return undefined;

  // The name around the caret, which each is tried in place of.
  const from =
    caret - (/[\p{L}\p{N}_$]*$/u.exec(text.slice(0, caret)) as RegExpExecArray)[0].length;
  const to = caret + (/^[\p{L}\p{N}_$]*/u.exec(text.slice(caret)) as RegExpExecArray)[0].length;
  // After a `.`, a member that isn't there is of any type, as the error says it is.
  const anything = /\.\s*$/.test(text.slice(0, from)) ? '__cerebro' : '(null! as never)';

  /** The errors in each copy of `piece`, with each of these in it. */
  const trying = async (
    piece: { start: number; end: number },
    [open, close]: readonly [string, string],
    tried: readonly string[],
  ): Promise<number[][]> => {
    const before = open + text.slice(piece.start, from);
    const after = text.slice(to, piece.end) + close;
    const ends: number[] = [];
    let copies = '';
    for (const one of tried) {
      copies += before + one + after;
      ends.push(piece.start + copies.length);
    }
    const whole = text.slice(0, piece.start) + copies + text.slice(piece.start);
    const lines = linesOf(whole);
    const errors = tried.map((): number[] => []);
    for (const { code, severity, range } of (await asked.diagnostics(whole)) as Diagnostic[]) {
      if (severity !== ERROR || code === undefined) continue;
      const place = (lines[range.start.line] as number) + range.start.character;
      if (place >= piece.start) errors[ends.findIndex((end) => place < end)]?.push(code);
    }
    return errors;
  };

  const pieces: { start: number; end: number }[] = [];
  for (let one = nested?.[0]; one; one = one.parent) {
    const [start, end] = [one.range.start, one.range.end].map(
      (place) => (starts[place.line] as number) + place.character,
    ) as [number, number];
    // Where a statement or a field could begin; one that's all its text is the file.
    if (start <= from && to <= end && /(^|[{};)\n])[ \t]*$/.test(text.slice(0, start))) {
      pieces.push({ start, end });
    }
  }
  for (const piece of pieces) {
    for (const around of [STATEMENT, FIELD]) {
      const [any] = (await trying(piece, around, [anything])) as [number[]];
      if (any.some((code) => code < SEMANTIC)) continue;
      return fitting(piece, around, any);
    }
  }
  return undefined;

  /** Those that fit in `piece`, where any value has the errors `any`. */
  async function fitting(
    piece: { start: number; end: number },
    around: readonly [string, string],
    any: readonly number[],
  ): Promise<Completions | undefined> {
    const each = piece.end - piece.start + around.join('').length + 20;
    const candidates = items
      .flatMap((item) => {
        const name = item.textEdit?.newText ?? item.insertText ?? item.label;
        const called = CALLED.includes(item.kind as number);
        return [{ item, name, called: false }, ...(called ? [{ item, name, called }] : [])];
      })
      .slice(0, Math.ceil(MOST / each));
    const tried = await trying(
      piece,
      around,
      candidates.map(({ name, called }) => (called ? `${name}()` : name)),
    );
    const fits = candidates
      .map((candidate, i) => ({ ...candidate, errors: tried[i] as number[] }))
      .filter(({ errors, called }) =>
        errors.every((code) => any.includes(code) || (called && ARGUMENTS.includes(code))),
      )
      // Called only where the function itself doesn't fit, which is before it.
      .filter(({ item }, i, all) => all[i - 1]?.item !== item);
    if (fits.length === 0) return undefined;
    // One of any type fits everywhere, and is of a type nothing else is: after the others.
    const loose = await trying(
      piece,
      around,
      fits.map(({ name, called }) => `(${name}${called ? '()' : ''} satisfies { __cerebro: 1 })`),
    );
    const found = completionsOf(
      fits.map(({ item, name, called, errors }, i) => {
        const last = (loose[i] as number[]).every((code) => errors.includes(code));
        const sorted = { ...item, sortText: `${last ? '1' : '0'}${item.sortText ?? item.label}` };
        if (!called) return sorted;
        const takes = errors.some((code) => ARGUMENTS.includes(code));
        const { textEdit } = item;
        const newText = takes ? `${name.replace(/[$\\}]/g, '\\$&')}($1)` : `${name}()`;
        return {
          ...sorted,
          label: `${item.label}()`,
          ...(textEdit ? { textEdit: { ...textEdit, newText } } : { insertText: newText }),
          ...(takes ? { insertTextFormat: 2 } : {}),
        };
      }),
      false,
    );
    // The server knows its own items, not one called.
    return {
      ...found,
      items: found.items.map((item, i) => ({ ...item, resolve: fits[i]?.item })),
    };
  }
}
