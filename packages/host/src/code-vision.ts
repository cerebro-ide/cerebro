// IntelliJ's code vision, the usages part (`ReferencesCodeVisionProvider`, Java's
// `JavaTelescope`, read from its source): each definition in a file, and how many usages it has, from
// the file's language server. The author part is worked out by the UI, from the file's blame.

import type { DocumentSymbol } from './markers.js';

/** A definition code vision is shown over: where it is, its lines, and its usages. */
export interface Definition {
  name: string;
  /** Where its name is, from 0. */
  line: number;
  column: number;
  /** Its first and last lines: what its author is worked out from. */
  start: number;
  end: number;
  /** None when they weren't asked for. */
  usages?: number;
}

/**
 * What it's worked out from: the file's symbols, and the usages of the symbol at a place; none when
 * the usages aren't shown, as asking for them is a request a definition.
 */
export interface AskDefinitions {
  symbols(): Promise<DocumentSymbol[]>;
  usages?(at: { line: number; column: number }): Promise<unknown[]>;
}

// LSP's SymbolKind: the definitions shown with usages (Claude's choice, open to change: JavaScript's
// in WebStorm isn't in IntelliJ's open source). Constructors, properties and variables aren't.
const SHOWN = new Set([
  5 /* class */, 6 /* method */, 10 /* enum */, 11 /* interface */, 12 /* function */,
]);

/**
 * What TypeScript's server calls a function or class with no name of its own (measured: `map()
 * callback`, `it('x') callback`, `<function>`): nothing can use one, so it isn't shown nor asked of.
 */
const NAMELESS = /^<.*>$|\) callback$/;

/** The definitions among a file's symbols, nested ones too, in the file's order. */
function definitionsIn(symbols: readonly DocumentSymbol[]): DocumentSymbol[] {
  return symbols.flatMap((s) => [
    ...(SHOWN.has(s.kind) && !NAMELESS.test(s.name) ? [s] : []),
    ...definitionsIn(s.children ?? []),
  ]);
}

/** A file's definitions and their usages, when they're asked for; one the server can't count has none. */
export async function definitionsOf(ask: AskDefinitions): Promise<Definition[]> {
  const found = definitionsIn(await ask.symbols());
  const counted = await Promise.all(
    found.map(async (symbol) => {
      const at = {
        line: symbol.selectionRange.start.line,
        column: symbol.selectionRange.start.character,
      };
      const usages = await ask.usages?.(at).catch(() => []);
      return {
        name: symbol.name,
        ...at,
        start: symbol.range.start.line,
        end: symbol.range.end.line,
        ...(usages && { usages: usages.length }),
      };
    }),
  );
  return counted.sort((a, b) => a.line - b.line || a.column - b.column);
}
