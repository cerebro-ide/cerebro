// IntelliJ's gutter markers for a file's types and their members, and its Type Hierarchy, worked out
// from what language servers offer: neither TypeScript 7's server nor basedpyright offers the type hierarchy request
// (measured: neither lists `typeHierarchyProvider`), but both answer `documentSymbol` and
// `implementation` (measured).
//
// - **Down** (is implemented, is overridden): a member's or a type's implementations, from the
//   server, but itself (it may be among them, as basedpyright's and TypeScript's are).
// - **Up** (implements, overrides): the bases named in a type's header (after `extends` and
//   `implements`, or in Python's parentheses), each found by going to its definition; a member of
//   the nearest base with the member's name is the one it implements or overrides. By name, as
//   both languages override.
// - **Type Hierarchy:** a type's supertypes are its bases, as above; its subtypes, those of its
//   implementations whose bases include it (both servers give every subtype, however deep, and the
//   type itself: measured).
// - **Method Hierarchy:** the types from the topmost that has a method, by name, down to the one
//   asked about's, and a type's subtypes, each with whether it defines the method.

/** A place in a file, zero-based, its path with `/`. */
export interface Place {
  path: string;
  line: number;
  column: number;
}

/** What a gutter marker says: up, to what a member implements or overrides; down, to what does. */
export type MarkerKind = 'implements' | 'overrides' | 'implemented' | 'overridden';

/** Where a marker goes, and the type it's in, or is, if it's known: a list of several names them so. */
export interface Target extends Place {
  name?: string;
}

/** A gutter marker on a line, and where it goes. */
export interface Marker {
  line: number;
  kind: MarkerKind;
  name: string;
  targets: Target[];
  /** The types the targets are in (a type's own name when it's a target), each once. */
  owners: string[];
}

/** A symbol in a file, as a server's `documentSymbol` answers (LSP's DocumentSymbol). */
export interface DocumentSymbol {
  name: string;
  kind: number;
  /** All of it: its body too. */
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  /** Its name. */
  selectionRange: { start: { line: number; character: number } };
  children?: DocumentSymbol[];
}

/** What the markers are worked out from: a file's language server, and its files' text. */
export interface Ask {
  symbols(path: string): Promise<DocumentSymbol[]>;
  definitions(at: Place): Promise<Place[]>;
  implementations(at: Place): Promise<Place[]>;
  /** A file's text: the open one's as the UI has it; undefined when it can't be read. */
  text(path: string): Promise<string | undefined>;
}

// LSP's SymbolKind.
const CLASS = 5;
const INTERFACE = 11;
const MEMBERS = new Set([6 /* method */, 7 /* property */, 8 /* field */]);

/** How far up the bases are followed (a claim: deeper hierarchies are rare). */
const DEPTH = 8;
/** How long a type's header is read for its bases, in characters (a claim). */
const HEADER = 1_000;

const KEYWORDS = new Set(['extends', 'implements']);

interface Type {
  path: string;
  symbol: DocumentSymbol;
}

const placeOf = (path: string, symbol: DocumentSymbol): Place => ({
  path,
  line: symbol.selectionRange.start.line,
  column: symbol.selectionRange.start.character,
});

const same = (a: Place, b: Place) =>
  a.path === b.path && a.line === b.line && a.column === b.column;

/** The classes and interfaces among a file's symbols, nested ones too. */
function typesIn(symbols: readonly DocumentSymbol[]): DocumentSymbol[] {
  return symbols.flatMap((s) => [
    ...(s.kind === CLASS || s.kind === INTERFACE ? [s] : []),
    ...typesIn(s.children ?? []),
  ]);
}

const membersOf = (type: DocumentSymbol) =>
  (type.children ?? []).filter((c) => MEMBERS.has(c.kind));

/** Whether a member is abstract: TypeScript's keyword before its name, or Python's decorator. */
function isAbstract(text: string | undefined, at: Place): boolean {
  if (text === undefined) return false;
  const lines = text.split('\n');
  const before = (lines[at.line] ?? '').slice(0, at.column);
  return /\babstract\b/.test(before) || /@(abc\.)?abstractmethod\b/.test(lines[at.line - 1] ?? '');
}

/** The names in a type's header after its own, where its bases are, as places to ask about. */
export function baseNames(text: string, type: Place, name: string): Place[] {
  const lines = text.split('\n');
  const found: Place[] = [];
  let depth = 0;
  let read = 0;
  for (let line = type.line, column = type.column + name.length; line < lines.length; line++) {
    const content = lines[line] as string;
    for (; column < content.length && read < HEADER; column++, read++) {
      const char = content[column] as string;
      if (char === '{' || (char === ':' && depth === 0)) return found;
      if ('([<'.includes(char)) depth++;
      else if (')]>'.includes(char)) depth--;
      // A word whole: a name, or a number (as in a Python generic's `Literal[1]`).
      const word = /^[\w$]+/.exec(content.slice(column))?.[0];
      if (word) {
        if (!KEYWORDS.has(word) && !/^\d/.test(word)) found.push({ path: type.path, line, column });
        column += word.length - 1;
        read += word.length - 1;
      }
    }
    column = 0;
  }
  return found;
}

/** What's known of files' types while answering: each file's text and symbols read once. */
function typesKnown(
  ask: Ask,
  known?: { path: string; symbols: DocumentSymbol[]; text: string | undefined },
) {
  const texts = new Map<string, Promise<string | undefined>>(
    known ? [[known.path, Promise.resolve(known.text)]] : [],
  );
  const textOf = (file: string) => {
    let known = texts.get(file);
    if (!known) {
      known = ask.text(file);
      texts.set(file, known);
    }
    return known;
  };
  const symbolsOf = new Map<string, Promise<DocumentSymbol[]>>(
    known ? [[known.path, Promise.resolve(known.symbols)]] : [],
  );
  const typesOf = async (file: string) => {
    let known = symbolsOf.get(file);
    if (!known) {
      known = ask.symbols(file).catch(() => []);
      symbolsOf.set(file, known);
    }
    return typesIn(await known);
  };
  /** The type defined at a place: where a base's name goes. */
  const typeAt = async (at: Place): Promise<Type | undefined> => {
    const symbol = (await typesOf(at.path)).find((t) => same(placeOf(at.path, t), at));
    return symbol && { path: at.path, symbol };
  };
  /** A type's bases: the types its header's names are defined as. */
  const basesOf = async (type: Type): Promise<Type[]> => {
    const header = await textOf(type.path);
    if (header === undefined) return [];
    const names = baseNames(header, placeOf(type.path, type.symbol), type.symbol.name);
    const defined = await Promise.all(names.map((n) => ask.definitions(n).catch(() => [])));
    const bases = await Promise.all(defined.flat().map(typeAt));
    return bases.filter((b): b is Type => b !== undefined);
  };
  return { textOf, typesOf, typeAt, basesOf };
}

/** A type's bases, the nearest first, then theirs, a level at a time. */
async function* levelsAbove(
  type: Type,
  basesOf: (type: Type) => Promise<Type[]>,
): AsyncGenerator<Type[]> {
  const seen = new Set<string>();
  let level = await basesOf(type);
  for (let depth = 0; depth < DEPTH; depth++) {
    // Each base once, however it's reached (a base named twice, or a cycle in a broken project).
    level = level.filter((b) => {
      const key = `${b.path}:${String(b.symbol.selectionRange.start.line)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (level.length === 0) return;
    yield level;
    level = (await Promise.all(level.map(basesOf))).flat();
  }
}

/** A class or interface in a type hierarchy: its name, and where it is. */
export interface TypeItem extends Place {
  name: string;
  kind: 'class' | 'interface';
}

const itemOf = (type: Type): TypeItem => ({
  name: type.symbol.name,
  kind: type.symbol.kind === INTERFACE ? 'interface' : 'class',
  ...placeOf(type.path, type.symbol),
});

/** Types once each, by where they are (a base named twice). */
const once = (types: Type[]): Type[] => [
  ...new Map(
    types.map((t) => [`${t.path}:${String(t.symbol.selectionRange.start.line)}`, t]),
  ).values(),
];

/**
 * The type a Type Hierarchy is of, from a place in a file: the type named there (as in a base's
 * name), else the innermost type it's in; none outside one.
 */
export async function typeAtPlace(at: Place, ask: Ask): Promise<TypeItem | undefined> {
  const { typesOf, typeAt } = typesKnown(ask);
  const named = await Promise.all((await ask.definitions(at).catch(() => [])).map(typeAt));
  const type = named.find((t) => t !== undefined);
  if (type) return itemOf(type);
  const inside = (await typesOf(at.path)).filter((t) => isAround(t, at));
  // Nested ones come after the one they're in.
  const innermost = inside.at(-1);
  return innermost && itemOf({ path: at.path, symbol: innermost });
}

/** Whether a symbol, its body too, is around a place in its file. */
function isAround({ range: { start, end } }: DocumentSymbol, at: Place): boolean {
  const after = at.line > start.line || (at.line === start.line && at.column >= start.character);
  const before = at.line < end.line || (at.line === end.line && at.column <= end.character);
  return after && before;
}

/** A type's supertypes: the types its header names. */
export async function supertypesOf(at: Place, ask: Ask): Promise<TypeItem[]> {
  const { typeAt, basesOf } = typesKnown(ask);
  const type = await typeAt(at);
  return type ? once(await basesOf(type)).map(itemOf) : [];
}

/** The types that name the type at a place in their header. */
async function directSubtypes(
  at: Place,
  ask: Ask,
  { typeAt, basesOf }: ReturnType<typeof typesKnown>,
): Promise<Type[]> {
  const found = (await ask.implementations(at).catch(() => [])).filter((t) => !same(t, at));
  const types = (await Promise.all(found.map(typeAt))).filter((t): t is Type => t !== undefined);
  const direct = await Promise.all(
    types.map(async (t) =>
      (await basesOf(t)).some((b) => same(placeOf(b.path, b.symbol), at)) ? [t] : [],
    ),
  );
  return once(direct.flat());
}

/** A type's subtypes: the types that name it in their header. */
export async function subtypesOf(at: Place, ask: Ask): Promise<TypeItem[]> {
  return (await directSubtypes(at, ask, typesKnown(ask))).map(itemOf);
}

/** A type in a method's hierarchy, and what it is to the method. */
export interface MethodItem extends TypeItem {
  /** The method's name. */
  method: string;
  /**
   * Whether the type defines it itself, has it from a class above or needs none (an interface, an
   * abstract class), or has no implementation though it needs one.
   */
  state: 'defined' | 'inherited' | 'missing';
  /** Where it defines it. */
  at?: { line: number; column: number };
}

const memberNamed = (type: Type, name: string) =>
  membersOf(type.symbol).find((m) => m.name === name);

/** What a type is to the method of a name. */
async function methodItem(
  type: Type,
  method: string,
  { textOf, basesOf }: ReturnType<typeof typesKnown>,
): Promise<MethodItem> {
  const item = { ...itemOf(type), method };
  const own = memberNamed(type, method);
  if (own) {
    const { line, column } = placeOf(type.path, own);
    return { ...item, state: 'defined', at: { line, column } };
  }
  const concrete = async ({ path, symbol }: Type, at: DocumentSymbol) =>
    symbol.kind === CLASS && !isAbstract(await textOf(path), placeOf(path, at));
  if (!(await concrete(type, type.symbol))) return { ...item, state: 'inherited' };
  for await (const level of levelsAbove(type, basesOf)) {
    for (const base of level) {
      const member = memberNamed(base, method);
      if (member && (await concrete(base, member))) return { ...item, state: 'inherited' };
    }
  }
  return { ...item, state: 'missing' };
}

/**
 * The method a Method Hierarchy is of, from a place in a file: the one named there (as in a call),
 * else the one it's in; as the types from the topmost that has it down to its own, by the longest
 * way there is. None outside a method.
 */
export async function methodAtPlace(at: Place, ask: Ask): Promise<MethodItem[]> {
  const known = typesKnown(ask);
  /** The innermost type of a file with a member that `is`, and the member's name. */
  const having = async (path: string, is: (member: DocumentSymbol) => boolean) => {
    const found = (await known.typesOf(path)).flatMap((symbol) =>
      membersOf(symbol)
        .filter(is)
        .map((member) => ({ type: { path, symbol }, name: member.name })),
    );
    return found.at(-1);
  };
  const named = await Promise.all(
    (await ask.definitions(at).catch(() => [])).map((place) =>
      having(place.path, (member) => same(placeOf(place.path, member), place)),
    ),
  );
  const found =
    named.find((one) => one !== undefined) ??
    (await having(at.path, (member) => isAround(member, at)));
  if (!found) return [];
  const { type, name } = found;
  const chainTo = async (to: Type, below: readonly Type[]): Promise<Type[]> => {
    let longest: Type[] = [];
    const passed = [to, ...below];
    // Not too far up, nor to one passed already (a broken project's cycle).
    for (const base of passed.length <= DEPTH ? await known.basesOf(to) : []) {
      if (passed.some((t) => t.path === base.path && t.symbol === base.symbol)) continue;
      const chain = await chainTo(base, passed);
      if (chain.length > longest.length) longest = chain;
    }
    return longest.length > 0 || memberNamed(to, name) ? [...longest, to] : [];
  };
  return Promise.all((await chainTo(type, [])).map((t) => methodItem(t, name, known)));
}

/** A type's subtypes, as `subtypesOf`, each with what it is to the method of a name. */
export async function methodSubtypesOf(at: Place, method: string, ask: Ask): Promise<MethodItem[]> {
  const known = typesKnown(ask);
  const types = await directSubtypes(at, ask, known);
  return Promise.all(types.map((type) => methodItem(type, method, known)));
}

/** A type of a file, by where its name is, and the members it has from its bases. */
export interface Inheriting {
  type: Place;
  members: { path: string; owner: string; symbol: DocumentSymbol }[];
}

/**
 * What a file's types inherit: the members of their bases, the nearest first, but those a type has
 * itself, or has from a nearer base, by name. Types that inherit nothing are left out.
 */
export async function inheritedIn(path: string, ask: Ask): Promise<Inheriting[]> {
  const symbols = await ask.symbols(path);
  const { basesOf } = typesKnown(ask, { path, symbols, text: await ask.text(path) });
  const all = await Promise.all(
    typesIn(symbols).map(async (type): Promise<Inheriting> => {
      const names = new Set(membersOf(type).map((m) => m.name));
      const members: Inheriting['members'] = [];
      for await (const level of levelsAbove({ path, symbol: type }, basesOf)) {
        for (const base of level) {
          for (const symbol of membersOf(base.symbol)) {
            if (names.has(symbol.name)) continue;
            names.add(symbol.name);
            members.push({ path: base.path, owner: base.symbol.name, symbol });
          }
        }
      }
      return { type: placeOf(path, type), members };
    }),
  );
  return all.filter(({ members }) => members.length > 0);
}

/** The markers for a file's types and members. */
export async function markersOf(path: string, ask: Ask): Promise<Marker[]> {
  const symbols = await ask.symbols(path);
  const text = await ask.text(path);
  const types = typesIn(symbols);
  const { textOf, typesOf, basesOf } = typesKnown(ask, { path, symbols, text });

  /** The type a place is in, or is: what a marker's tooltip names. */
  const ownerOf = async (at: Place): Promise<string | undefined> => {
    const types = await typesOf(at.path);
    const is = (s: DocumentSymbol) => same(placeOf(at.path, s), at);
    // A nested type is its own, not the one it's in.
    return (types.find(is) ?? types.find((t) => (t.children ?? []).some(is)))?.name;
  };

  const down = async (at: Place, interfaceLike: boolean, name: string): Promise<Marker[]> => {
    const found = (await ask.implementations(at).catch(() => [])).filter((t) => !same(t, at));
    if (found.length === 0) return [];
    const kind = interfaceLike || isAbstract(text, at) ? 'implemented' : 'overridden';
    const targets = await Promise.all(
      found.map(async (target): Promise<Target> => {
        const owner = await ownerOf(target);
        return owner === undefined ? target : { ...target, name: owner };
      }),
    );
    const owners = targets.flatMap(({ name: owner }) => (owner === undefined ? [] : [owner]));
    return [{ line: at.line, kind, name, targets, owners: [...new Set(owners)] }];
  };

  const up = async (type: DocumentSymbol): Promise<Marker[]> => {
    const left = new Map(membersOf(type).map((m) => [m.name, m]));
    const markers: Marker[] = [];
    for await (const level of levelsAbove({ path, symbol: type }, basesOf)) {
      const found = new Map<string, { kind: MarkerKind; targets: Target[]; owners: Set<string> }>();
      for (const base of level) {
        for (const member of membersOf(base.symbol)) {
          if (!left.has(member.name)) continue;
          const target = placeOf(base.path, member);
          const implemented =
            base.symbol.kind === INTERFACE || isAbstract(await textOf(base.path), target);
          const entry = found.get(member.name) ?? {
            kind: 'overrides',
            targets: [],
            owners: new Set(),
          };
          if (implemented) entry.kind = 'implements';
          entry.targets.push({ ...target, name: base.symbol.name });
          entry.owners.add(base.symbol.name);
          found.set(member.name, entry);
        }
      }
      for (const [name, { kind, targets, owners }] of found) {
        const member = left.get(name) as DocumentSymbol;
        left.delete(name);
        markers.push({
          line: member.selectionRange.start.line,
          kind,
          name,
          targets,
          owners: [...owners],
        });
      }
      if (left.size === 0) break;
    }
    return markers;
  };

  const all = await Promise.all(
    types.flatMap((type) => [
      up(type),
      down(placeOf(path, type), type.kind === INTERFACE, type.name),
      ...membersOf(type).map((m) => down(placeOf(path, m), type.kind === INTERFACE, m.name)),
    ]),
  );
  return all.flat().sort((a, b) => a.line - b.line);
}
