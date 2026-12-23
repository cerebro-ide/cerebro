// File Structure, as IntelliJ's (Ctrl+F12): a file's symbols from its language server, as a tree in
// a popup titled with the file's name, the symbol at the caret highlighted. Typing narrows the tree
// to the symbols whose names match and what they're in, the first match highlighted; Enter goes to
// the one chosen. Its Inherited members, off as it opens, lists what each type has from its bases too
// (WebStorm's documentation has it; its key again turns it on, IntelliJ's from memory, a claim).

import { signal } from '@cerebro-ide/reactive';
import { match, openPicker, type PickerHandle, type PickerItem } from '@cerebro-ide/ui-popup';
import { symbolIcon } from './icons.js';

interface Place {
  line: number;
  column: number;
}

/** A symbol in a file, as the host gives it: all of it, where its name is, what's in it. */
export interface FileSymbol {
  name: string;
  /** LSP's kind, by its name (`class`, `method`...). */
  kind?: string;
  from: Place;
  to: Place;
  at: Place;
  children: FileSymbol[];
  /** A type's member that isn't its own: the base it's from, whose file its places are in. */
  inherited?: { path: string; owner: string };
}

/** What a type of a file inherits, as the host gives it: where the type's name is, and the members. */
export interface Inherited {
  at: Place;
  members: FileSymbol[];
}

/** A file's symbols, each type's inherited members after its own. */
export const withInherited = (
  symbols: readonly FileSymbol[],
  types: readonly Inherited[],
): FileSymbol[] =>
  symbols.map((symbol) => {
    const { line, column } = symbol.at;
    const type = types.find(({ at }) => at.line === line && at.column === column);
    return {
      ...symbol,
      children: [...withInherited(symbol.children, types), ...(type?.members ?? [])],
    };
  });

interface Item extends PickerItem {
  symbol: FileSymbol;
  /** Whether its name matches what's typed; what a match is in doesn't. */
  matches: boolean;
}

/** Whether `a` is at or before `b`. */
const upTo = (a: Place, b: Place) => a.line < b.line || (a.line === b.line && a.column <= b.column);

/**
 * The symbols as a tree's items, in the file's order: those whose names match `query` and those
 * they're in; all of them for no query.
 */
export function structureItems(symbols: readonly FileSymbol[], query: string, depth = 0): Item[] {
  return symbols.flatMap((symbol) => {
    const children = structureItems(symbol.children, query, depth + 1);
    const matched = query.trim() === '' ? { indices: [] } : match(query, symbol.name);
    if (!matched && children.length === 0) return [];
    const item: Item = {
      label: symbol.name,
      ...(symbol.inherited ? { detail: symbol.inherited.owner } : {}),
      ...(depth ? { depth } : {}),
      ...(matched?.indices.length ? { highlight: matched.indices } : {}),
      icon: () => symbolIcon(symbol.kind),
      symbol,
      matches: matched !== undefined,
    };
    return [item, ...children];
  });
}

/** Whether a place in the file is in a symbol; never in one inherited, which may be elsewhere. */
export const holds = (symbol: FileSymbol, at: Place): boolean =>
  !symbol.inherited && upTo(symbol.from, at) && upTo(at, symbol.to);

/** The names of the symbols a place is in, from the outermost: its breadcrumbs. */
export const namesAt = (symbols: readonly FileSymbol[], at: Place): string[] =>
  symbols
    .filter((symbol) => holds(symbol, at))
    .flatMap(({ name, children }) => [name, ...namesAt(children, at)]);

/**
 * Opens File Structure for a file's symbols, `title` its name, the innermost symbol holding the
 * caret highlighted. Resolves with the symbol chosen. `inherited` asks what the file's types
 * inherit, for Inherited members, which `again`, its key pressed once more, turns on and off too.
 */
export async function openStructure(
  title: string,
  symbols: readonly FileSymbol[] | null,
  caret: Place,
  inherited?: () => Promise<readonly Inherited[] | null>,
  again: (event: KeyboardEvent) => boolean = () => false,
): Promise<FileSymbol | undefined> {
  let opened = false;
  /** The symbols listed: the file's, with the inherited ones too once they're asked for and wanted. */
  const listed = signal(symbols ?? []);
  let all: readonly FileSymbol[] | undefined;
  const wanted = signal(false);
  let query = '';
  /** The symbol highlighted, which stays so as the list changes. */
  let keep: FileSymbol | undefined;
  const list = (found: readonly FileSymbol[]) => {
    keep = handle.highlighted()?.symbol;
    listed.set(found);
    handle.setQuery(query);
  };
  const flip = async () => {
    if (!symbols || !inherited) return;
    wanted.set(!wanted.peek());
    if (wanted.peek()) all ??= withInherited(symbols, (await inherited()) ?? []);
    list(wanted.peek() ? (all as readonly FileSymbol[]) : symbols);
  };
  const handle: PickerHandle<Item> = openPicker<Item>({
    label: 'File Structure',
    position: 'top',
    // IntelliJ's empty tree says so; no server's answer says why.
    empty: symbols ? 'Nothing to show' : 'No language server answered',
    header: () => [
      <span class="playground-popup__title">{title}</span>,
      symbols && inherited ? (
        <label
          class="playground-recent__edited"
          // Keeps the focus in the popup.
          on:mousedown={(event) => {
            event.preventDefault();
          }}
        >
          <input
            type="checkbox"
            tabIndex={-1}
            checked={() => wanted.get()}
            on:change={() => void flip()}
          />
          Inherited members
        </label>
      ) : null,
    ],
    items: (typed) => structureItems(listed.get(), typed),
    onQueryChange: (typed) => {
      query = typed;
    },
    onKey: (event) => {
      if (!again(event)) return false;
      void flip();
      return true;
    },
    initial: (items) => {
      const kept = items.findIndex(({ symbol }) => symbol.at === keep?.at);
      keep = undefined;
      if (kept >= 0) return kept;
      if (opened) return items.findIndex((item) => item.matches);
      opened = true;
      // The last one holding the caret is the innermost: what's in a symbol comes after it.
      return items.findLastIndex(({ symbol }) => holds(symbol, caret));
    },
  });
  const chosen = await handle.result;
  return chosen?.symbol;
}
