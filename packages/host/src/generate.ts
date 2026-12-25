// Code → Generate…, as WebStorm's in a class: a constructor, getters and setters, and the members
// it inherits, implemented or overridden. TypeScript's server has no request for them, so they're
// worked out from what it does answer (measured, 7.0.2):
//
// - a class's members and their places are its document symbols;
// - completing where a member could begin lists those it inherits and hasn't, and resolving each
//   tells its signature, as the class's type arguments have it;
// - each one's declaration, found from `this.name` in a text with a method added, says whether it's
//   abstract or protected, which the signature doesn't; an interface's has none there;
// - a base class's constructor's parameters are the signature help in `super()`;
// - of the text made, its diagnostics say which names need importing, with a fix for each, and
//   which members need `override`.
//
// The texts with something added are only the server's: it's given the file's own again after.

import type { DocumentSymbol } from './markers.js';

/** A place in a text, from 0. */
export interface GeneratePlace {
  line: number;
  column: number;
}

interface Edit {
  from: GeneratePlace;
  to: GeneratePlace;
  text: string;
}

/** A language server asked about one file, with a text that may not be the file's. */
export interface FileAsked {
  path: string;
  text: string;
  /** Whether it's typed: TypeScript, not JavaScript. */
  typed: boolean;
  /** A request about a place: its answer, as the server gave it. */
  at: (method: string, text: string, at: GeneratePlace, more?: object) => Promise<unknown>;
  /** A completion's item with its details. */
  resolve: (item: unknown) => Promise<unknown>;
  /** Another file's text and symbols, or undefined where it can't be read. */
  declaring: (uri: string) => Promise<{ text: string; symbols: DocumentSymbol[] } | undefined>;
  symbols: (text: string) => Promise<DocumentSymbol[]>;
  diagnostics: (text: string) => Promise<unknown[]>;
  /** The edits of the fixes for a diagnostic, by their titles. */
  fixes: (text: string, diagnostic: unknown) => Promise<{ title: string; edits: Edit[] }[]>;
}

/** A field of a class, for its accessors and its constructor. */
export interface ClassField {
  name: string;
  /** Its accessors' name: its own without a leading `_` or `#`. */
  accessor: string;
  readonly: boolean;
  static: boolean;
  /** Whether it has a value where it's declared. */
  initialized: boolean;
  /** Whether the class has a getter and a setter by its accessors' name already. */
  getter: boolean;
  setter: boolean;
}

/** The class at a place, as Generate's dialogs list it. */
export interface ClassAt {
  name: string;
  /** Whether it has a constructor already. */
  constructed: boolean;
  /** Whether it extends or implements anything. */
  inherits: boolean;
  fields: ClassField[];
}

/** A member a class inherits and hasn't itself. */
export interface InheritedMember {
  name: string;
  /** The class or interface it's from, with its type arguments. */
  owner: string;
  /** How it's listed: `greet(who: Name): string`. */
  signature: string;
  kind: 'method' | 'property';
  /** Whether it's to implement (abstract, or an interface's), rather than to override. */
  implement: boolean;
  optional: boolean;
}

/** What to generate, of the fields or members named. */
export interface Generating {
  what: 'constructor' | 'getters' | 'setters' | 'accessors' | 'members';
  names: string[];
  /** One indent. */
  indent: string;
}

/** LSP's kinds of symbol. */
const CLASS = 5;
const CONSTRUCTOR = 9;

const OPENING = '([{<';
const CLOSING = ')]}>';

/**
 * The first place in `text`, from `from`, where `found` says so, outside brackets and strings; the
 * text's length if none. An arrow's `>` closes nothing.
 */
export function outside(
  text: string,
  from: number,
  found: (char: string, at: number) => boolean,
): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const char = text[i] as string;
    if (depth === 0 && found(char, i)) return i;
    if (char === '"' || char === "'" || char === '`') {
      for (i++; i < text.length && text[i] !== char; i++) if (text[i] === '\\') i++;
    } else if (OPENING.includes(char)) depth++;
    else if (CLOSING.includes(char) && text[i - 1] !== '=') depth--;
  }
  return text.length;
}

/** A list's parts, by the commas outside brackets. */
export function parts(list: string): string[] {
  const all: string[] = [];
  for (let from = 0; from < list.length;) {
    const comma = outside(list, from, (c) => c === ',');
    const part = list.slice(from, comma).trim();
    if (part !== '') all.push(part);
    from = comma + 1;
  }
  return all;
}

/** A parameter, as a signature has it: `...rest: T[]`, `k?: number`. */
interface Parameter {
  name: string;
  rest: boolean;
  optional: boolean;
  type: string;
}

/** A signature's parameters; one taken apart (`{ a, b }: T`) is named by its place. */
export function parametersOf(list: string): Parameter[] {
  return parts(list).map((text, i) => {
    const colon = outside(text, 0, (c) => c === ':');
    const written = text.slice(0, colon).trim();
    const rest = written.startsWith('...');
    const optional = written.endsWith('?');
    const name = written.slice(rest ? 3 : 0, optional ? -1 : undefined).trim();
    return {
      name: /^[{[]/.test(name) ? `param${String(i)}` : name,
      rest,
      optional,
      type: text.slice(colon + 1).trim() || 'any',
    };
  });
}

/** Text's lines' starts, to take LSP's places to offsets and back. */
class Lines {
  private readonly starts = [0];
  constructor(private readonly text: string) {
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) {
      this.starts.push(at + 1);
    }
  }
  offset(at: { line: number; character: number }): number {
    return Math.min((this.starts[at.line] ?? this.text.length) + at.character, this.text.length);
  }
  place(offset: number): GeneratePlace {
    const line = this.starts.findLastIndex((start) => start <= offset);
    return { line, column: offset - (this.starts[line] as number) };
  }
}

/** A class's own member, as it's declared. */
interface Member {
  name: string;
  from: number;
  to: number;
  /** Where its name is. */
  at: number;
  /** What's before its name: `private readonly`, `get`. */
  before: string;
  constructor: boolean;
}

interface FoundClass {
  name: string;
  from: number;
  /** After its `{`, and before its `}`. */
  body: number;
  end: number;
  members: Member[];
}

/** The innermost class around an offset. */
export function classIn(
  symbols: readonly DocumentSymbol[],
  text: string,
  at: number,
): FoundClass | undefined {
  const lines = new Lines(text);
  let found: DocumentSymbol | undefined;
  for (let level = symbols; ;) {
    const inside = level.find(
      (s) => lines.offset(s.range.start) <= at && at <= lines.offset(s.range.end),
    );
    if (!inside) break;
    if (inside.kind === CLASS) found = inside;
    level = inside.children ?? [];
  }
  if (!found) return undefined;
  const from = lines.offset(found.range.start);
  const end = text.lastIndexOf('}', lines.offset(found.range.end) - 1);
  const named = lines.offset(found.selectionRange.start);
  const members = (found.children ?? []).map((s): Member => {
    const [start, at] = [lines.offset(s.range.start), lines.offset(s.selectionRange.start)];
    return {
      name: s.name,
      from: start,
      to: lines.offset(s.range.end),
      at,
      before: text.slice(start, at),
      constructor: s.kind === CONSTRUCTOR,
    };
  });
  return {
    name: found.name,
    from,
    body: outside(text, named, (c) => c === '{') + 1,
    end,
    members: members.sort((a, b) => a.from - b.from),
  };
}

const has = (member: Member, word: string) => new RegExp(`\\b${word}\\b`).test(member.before);

/** What a field's declaration says after its name: whether it's optional, its type and its value. */
function declared(
  member: Member,
  text: string,
): { optional: boolean; type?: string; value: boolean } {
  const after = text.slice(member.at + member.name.length, member.to);
  const optional = /^\s*\?/.test(after);
  const equals = outside(after, 0, (c, i) => c === '=' && after[i + 1] !== '>');
  const type = /^\s*[?!]?\s*:([^]*)/.exec(after.slice(0, equals))?.[1]?.replace(/;\s*$/, '').trim();
  return { optional, ...(type === undefined ? {} : { type }), value: equals < after.length };
}

/** A class's own fields: not its methods, nor its accessors. */
function fieldsOf(found: FoundClass, text: string): Member[] {
  const seen = new Set<string>();
  return found.members.filter((m) => {
    const after = text.slice(m.at + m.name.length, m.to);
    if (m.constructor || has(m, 'get') || has(m, 'set') || /^\s*\??\s*[(<]/.test(after))
      return false;
    // One static and one not are asked for by the same name: the first.
    if (seen.has(m.name)) return false;
    seen.add(m.name);
    return /^#?[\w$]+$/.test(m.name);
  });
}

const accessorOf = (name: string) => name.replace(/^#|^_(?=.)/, '');

/** The class at a place, or undefined outside one. */
export async function classAt(asked: FileAsked, at: GeneratePlace): Promise<ClassAt | undefined> {
  const { text } = asked;
  const offset = new Lines(text).offset({ line: at.line, character: at.column });
  const found = classIn(await asked.symbols(text), text, offset);
  if (!found) return undefined;
  const accessor = (name: string, kind: string) =>
    found.members.some((m) => m.name === name && has(m, kind));
  return {
    name: found.name,
    constructed: found.members.some((m) => m.constructor),
    inherits: /\b(extends|implements)\b/.test(text.slice(found.from, found.body)),
    fields: fieldsOf(found, text).map((m) => ({
      name: m.name,
      accessor: accessorOf(m.name),
      readonly: has(m, 'readonly'),
      static: has(m, 'static'),
      initialized: declared(m, text).value,
      getter: accessor(accessorOf(m.name), 'get'),
      setter: accessor(accessorOf(m.name), 'set'),
    })),
  };
}

/** Where what's generated goes, and what's around it. */
interface Slot {
  from: number;
  to: number;
  before: string;
  after: string;
}

/**
 * Where a class's new members go: the caret's line when it's a blank one between members, or after
 * the member the caret's in or past, or, from the class's own line, after its last.
 */
function slotIn(found: FoundClass, text: string, caret: number): Slot {
  const start = text.lastIndexOf('\n', caret - 1) + 1;
  const newline = text.indexOf('\n', caret);
  const stop = newline < 0 ? text.length : newline;
  const inside = found.members.some((m) => m.from < caret && caret < m.to);
  const blank = text.slice(start, stop).trim() === '';
  if (blank && !inside && start >= found.body && stop <= found.end) {
    const above = text.slice(found.body, start);
    const below = text.slice(stop, found.end);
    return {
      from: start,
      to: stop,
      before: above.trim() === '' || /\n[ \t]*\n$/.test(above) ? '' : '\n',
      after: below.trim() === '' || /^\n[ \t]*\n/.test(below) ? '' : '\n',
    };
  }
  const past = caret <= found.body ? found.members : found.members.filter((m) => m.from <= caret);
  const from = past.reduce((end, m) => Math.max(end, m.to), found.body);
  const rest = text.slice(from, found.end);
  return {
    from,
    // An empty body's own line goes.
    to: rest.trim() === '' ? found.end : from,
    before: from === found.body ? '\n' : '\n\n',
    after:
      rest.trim() === ''
        ? `\n${indentAt(text, found.from)}`
        : /^\s*\n[ \t]*\n/.test(rest)
          ? ''
          : '\n',
  };
}

const indentAt = (text: string, at: number) =>
  /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', at - 1) + 1))?.[0] as string;

/** The name a completion's item stands for: `opt?` is `opt`. */
const nameIn = (item: { label: string }) => item.label.replace(/\?$/, '');

/** An inherited member with all that writing it takes. */
interface Inherited extends InheritedMember {
  /** Each signature after its name: `(a: string): string`, or a property's `?: string`. */
  forms: string[];
  /** Its type parameters as declared, with what each extends. */
  generics: string;
  protected: boolean;
  /** An accessor's kinds. */
  get: boolean;
  set: boolean;
}

/** A signature's line, as the server says it: `(method) Base<string>.greet(who: Name): string`. */
function formsOf(detail: string, name: string): { owner: string; forms: string[] } {
  let owner = '';
  const forms = detail.split(/\n(?=\((?:method|property|accessor)\) )/).map((line) => {
    const said = line.replace(/^\(\w+\) /, '').replace(/\s*\n\s*/g, ' ');
    const at = outside(said, 0, (c, i) => c === '.' && said.startsWith(name, i + 1));
    owner = said.slice(0, at);
    return said.slice(at + 1 + name.length);
  });
  return { owner, forms };
}

interface Item {
  label: string;
  kind?: number;
  detail?: string;
}

const KEYWORD = 14;
/** A method the class would be given: not a name to look for in it. */
const PROBE = '__cerebro';

/** The members a class inherits and hasn't, those of its nearest base first as the server has them. */
async function inheritedIn(asked: FileAsked, found: FoundClass): Promise<Inherited[]> {
  const { text } = asked;
  // A line of its own after the body's `{`, where a member can begin.
  const open = `${text.slice(0, found.body)}\n\n${text.slice(found.body)}`;
  const blank = new Lines(open).place(found.body + 1);
  const answer = (await asked.at('textDocument/completion', open, blank, {
    context: { triggerKind: 1 },
  })) as { items: Item[] } | Item[] | null;
  const items = (Array.isArray(answer) ? answer : (answer?.items ?? [])).filter(
    (item) => item.kind !== KEYWORD && /^[\w$]+\??$/.test(item.label),
  );
  if (items.length === 0) return [];
  const probe = `\n${PROBE}() { ${items.map((item) => `this.${nameIn(item)};`).join(' ')} }\n`;
  const probing = text.slice(0, found.body) + probe + text.slice(found.body);
  const lines = new Lines(probing);
  let from = found.body + probe.indexOf('{') + 1;
  const members = await Promise.all(
    items.map(async (item) => {
      const name = nameIn(item);
      from = probing.indexOf(`this.${name};`, from) + 'this.'.length;
      const place = lines.place(from);
      const [resolved, declarations] = await Promise.all([
        asked.resolve(item) as Promise<Item>,
        asked
          .at('textDocument/definition', probing, place)
          .then((found) => declarationsOf(asked, found)),
      ]);
      const { owner, forms } = formsOf(resolved.detail ?? '', name);
      if (owner === '') return [];
      const said = (declarations ?? []).map(({ before }) => before).join(' ');
      const word = (w: string) => new RegExp(`\\b${w}\\b`).test(said);
      const [form] = forms as [string];
      const method = /^\??[(<]/.test(form);
      const generics = declarations?.find(({ after }) => after.startsWith('<'))?.after;
      return [
        {
          name,
          owner,
          signature: `${name}${form}`,
          kind: method ? 'method' : 'property',
          // An interface's, implemented, isn't the class's: nothing's found for `this.name`.
          implement: declarations === undefined || word('abstract'),
          optional: form.startsWith('?'),
          forms: forms.map((f) => f.replace(/^\?/, '')),
          generics:
            generics && form.startsWith('<')
              ? generics.slice(0, outside(generics, 1, (c) => c === '>') + 1)
              : '',
          protected: word('protected'),
          get: word('get'),
          set: word('set'),
        } satisfies Inherited,
      ];
    }),
  );
  return members.flat();
}

/** What's before and after each declaration's name; undefined for none. */
async function declarationsOf(
  asked: FileAsked,
  found: unknown,
): Promise<{ before: string; after: string }[] | undefined> {
  type Spot = {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
  // Locations, or links: Cerebro takes both.
  const places = (
    (found ?? []) as (
      { uri: string; range: Spot } | { targetUri: string; targetSelectionRange: Spot }
    )[]
  ).map((place) =>
    'uri' in place ? place : { uri: place.targetUri, range: place.targetSelectionRange },
  );
  if (places.length === 0) return undefined;
  const all = await Promise.all(
    places.map(async ({ uri, range }) => {
      const file = await asked.declaring(uri);
      if (!file) return [];
      const lines = new Lines(file.text);
      const at = lines.offset(range.start);
      let member: DocumentSymbol | undefined;
      for (let level: readonly DocumentSymbol[] = file.symbols; ;) {
        const inside = level.find(
          (s) => lines.offset(s.range.start) <= at && at < lines.offset(s.range.end),
        );
        if (!inside) break;
        member = inside;
        level = inside.children ?? [];
      }
      if (!member) return [];
      return [
        {
          before: file.text.slice(lines.offset(member.range.start), at),
          after: file.text.slice(lines.offset(range.end), lines.offset(member.range.end)),
        },
      ];
    }),
  );
  return all.flat();
}

/** The members the class at a place inherits and hasn't itself; undefined outside a class. */
export async function inheritedMembers(
  asked: FileAsked,
  at: GeneratePlace,
): Promise<InheritedMember[] | undefined> {
  const { text } = asked;
  const offset = new Lines(text).offset({ line: at.line, character: at.column });
  const found = classIn(await asked.symbols(text), text, offset);
  if (!found) return undefined;
  return (await inheritedIn(asked, found)).map(
    ({ name, owner, signature, kind, implement, optional }) => ({
      name,
      owner,
      signature,
      kind,
      implement,
      optional,
    }),
  );
}

/** How the file's code is written, as far as what's generated differs by it. */
interface Style {
  typed: boolean;
  indent: string;
  semi: string;
  quote: string;
}

function styleOf(text: string, typed: boolean, indent: string): Style {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
  // Without semicolons where its statements end with none.
  const without =
    !/;[ \t]*$/m.test(text) && /^\s*(import|const|let|return)\b.*[\w'")\]]$/m.test(text);
  return {
    typed,
    indent,
    semi: without ? '' : ';',
    quote: count(/"/g) > count(/'/g) ? '"' : "'",
  };
}

/** A body around lines. */
const block = (head: string, lines: readonly string[], { indent }: Style) =>
  [`${head} {`, ...lines.map((line) => indent + line), '}'].join('\n');

/** Parameters as they're written: with their types in TypeScript. */
function written(parameters: readonly Parameter[], { typed }: Style): string {
  return parameters
    .map((p, i) => {
      const name = `${p.rest ? '...' : ''}${p.name}`;
      if (!typed) return name;
      // Before a required one, an optional one can't be left out.
      const required = parameters.slice(i + 1).some((next) => !next.optional && !next.rest);
      if (p.optional && required) return `${name}: ${orUndefined(p.type)}`;
      return `${name}${p.optional ? '?' : ''}: ${p.type}`;
    })
    .join(', ');
}

const orUndefined = (type: string) =>
  /\|\s*undefined$/.test(type) ? type : `${type.includes('=>') ? `(${type})` : type} | undefined`;

const passed = (parameters: readonly Parameter[]) =>
  parameters
    .filter((p) => p.name !== 'this')
    .map((p) => `${p.rest ? '...' : ''}${p.name}`)
    .join(', ');

/** An inherited member, as the class would have it. */
function memberText(member: Inherited, style: Style, override: boolean): string {
  const { typed, semi, quote } = style;
  const { name, implement, forms } = member;
  const words = typed
    ? `${member.protected ? 'protected ' : ''}${override ? 'override ' : ''}`
    : '';
  const missing = `throw new Error(${quote}Method not implemented.${quote})${semi}`;
  const [form] = forms as [string];
  if (member.kind === 'property') {
    const type = form.replace(/^:\s*/, '');
    if (!member.get && !member.set) {
      if (!typed) return `${name}${semi}`;
      return `${words}${name}${member.optional ? '?' : ''}: ${type}${semi}`;
    }
    const get = block(
      `${words}get ${name}()${typed ? `: ${type}` : ''}`,
      [implement ? missing : `return super.${name}${semi}`],
      style,
    );
    const set = block(
      `${words}set ${name}(value${typed ? `: ${type}` : ''})`,
      [implement ? missing : `super.${name} = value${semi}`],
      style,
    );
    return [...(member.get ? [get] : []), ...(member.set ? [set] : [])].join('\n\n');
  }
  const signatures = forms.map((text) => {
    const open = outside(text, 0, (c) => c === '(');
    const close = outside(text, open + 1, (c) => c === ')');
    return {
      generics: member.generics || text.slice(0, open),
      parameters: parametersOf(text.slice(open + 1, close)),
      returns: text.slice(close + 1).replace(/^:\s*/, ''),
    };
  });
  const first = signatures[0] as (typeof signatures)[number];
  const overloaded = signatures.length > 1;
  const head = (s: typeof first) =>
    `${words}${name}${typed ? s.generics : ''}(${written(s.parameters, style)})${typed ? `: ${s.returns}` : ''}`;
  // Several signatures have one body, for any of them.
  const lists = signatures.map((s) => s.parameters.filter((p) => !p.rest));
  const longest = lists.reduce((a, b) => (b.length > a.length ? b : a));
  const others = signatures.flatMap((s) => s.parameters).find((p) => p.rest);
  const body = !overloaded
    ? first
    : {
        generics: '',
        returns: 'any',
        parameters: [
          ...longest.map((p, i) => ({
            ...p,
            type: 'any',
            optional: lists.some((list) => list[i]?.optional ?? true),
          })),
          ...(others ? [{ ...others, type: 'any[]' }] : []),
        ],
      };
  const call = `super.${name}(${passed(body.parameters)})${semi}`;
  const nothing = body.returns === 'void';
  return [
    ...(typed && overloaded ? signatures.map((s) => `${head(s)}${semi}`) : []),
    block(head(body), [implement ? missing : nothing ? call : `return ${call}`], style),
  ].join('\n');
}

/** A field's type, as declared, or as the server has it for its value. */
async function typeOf(asked: FileAsked, field: Member): Promise<string> {
  const { optional, type } = declared(field, asked.text);
  if (type !== undefined) return optional ? orUndefined(type) : type;
  const place = new Lines(asked.text).place(field.at);
  const hover = (await asked.at('textDocument/hover', asked.text, place)) as {
    contents?: { value?: string };
  } | null;
  // Without its "(property) ", which a field named "y" would be found in.
  const said = (hover?.contents?.value ?? '')
    .replace(/^```\w*\n|\n```[^]*$/g, '')
    .replace(/^\(\w+\) /, '');
  const colon = outside(said, Math.max(said.indexOf(field.name), 0), (c) => c === ':');
  return (
    said
      .slice(colon + 1)
      .split('\n\n')[0]
      ?.trim() || 'any'
  );
}

/** The constructor: its base's parameters, then the fields', each set. */
async function constructorText(
  asked: FileAsked,
  found: FoundClass,
  fields: readonly Member[],
  style: Style,
): Promise<string> {
  const { text } = asked;
  const derived = /\bextends\b/.test(text.slice(found.from, found.body));
  let base: Parameter[] = [];
  if (derived) {
    const probe = '\nconstructor() { super() }\n';
    const probing = text.slice(0, found.body) + probe + text.slice(found.body);
    const place = new Lines(probing).place(found.body + probe.indexOf('super(') + 'super('.length);
    const help = (await asked.at('textDocument/signatureHelp', probing, place)) as {
      signatures?: { label: string }[];
    } | null;
    // The first of several.
    const label = help?.signatures?.[0]?.label ?? '';
    const open = outside(label, 0, (c) => c === '(');
    base = parametersOf(
      label.slice(
        open + 1,
        outside(label, open + 1, (c) => c === ')'),
      ),
    );
  }
  const taken = new Set(base.map((p) => p.name));
  const own = await Promise.all(
    fields.map(async (field) => {
      const { optional, type } = declared(field, text);
      const plain = accessorOf(field.name);
      return {
        field: field.name,
        name: taken.has(plain) ? `${plain}Value` : plain,
        rest: false,
        optional,
        type: optional && type !== undefined ? type : style.typed ? await typeOf(asked, field) : '',
      };
    }),
  );
  // A rest parameter is last, and an optional one before a required one isn't optional.
  const all = [...base.filter((p) => !p.rest), ...own, ...base.filter((p) => p.rest)];
  return block(
    `constructor(${written(all, style)})`,
    [
      ...(derived ? [`super(${passed(base)})${style.semi}`] : []),
      ...own.map((p) => `this.${p.field} = ${p.name}${style.semi}`),
    ],
    style,
  );
}

/** Edits to one text, each by its offsets. */
interface Change {
  from: number;
  to: number;
  insert: string;
}

function changed(text: string, changes: readonly Change[]): string {
  let [done, made] = [0, ''];
  for (const { from, to, insert } of [...changes].sort((a, b) => a.from - b.from || a.to - b.to)) {
    made += text.slice(done, from) + insert;
    done = to;
  }
  return made + text.slice(done);
}

/**
 * A field's getter and setter. One named as they'd be is renamed with a `_` before it, private in
 * TypeScript, where the class names it by `this.` or its own name; elsewhere the accessors are used.
 */
async function accessorsOf(
  asked: FileAsked,
  found: FoundClass,
  field: Member,
  kinds: { get: boolean; set: boolean },
  style: Style,
): Promise<{ text: string; changes: Change[] }> {
  const { text } = asked;
  const accessor = accessorOf(field.name);
  const changes: Change[] = [];
  let name = field.name;
  if (name === accessor) {
    name = `_${accessor}`;
    const lines = new Lines(text);
    const usages = (await asked.at('textDocument/references', text, lines.place(field.at), {
      context: { includeDeclaration: true },
    })) as { uri: string; range: { start: { line: number; character: number } } }[] | null;
    const at = new Set([field.at]);
    for (const { uri, range } of usages ?? []) {
      const offset = lines.offset(range.start);
      const own = offset > found.body && offset < found.end && text[offset - 1] === '.';
      if (own && uri.endsWith(encodeURI(asked.path.split(/[\\/]/).at(-1) as string)))
        at.add(offset);
    }
    // Before the name's own `_`, where nothing's between them.
    if (style.typed) {
      // What it overrode, the accessors do now.
      const overriding = /\boverride\b\s*/.exec(field.before);
      if (overriding) {
        const from = field.from + overriding.index;
        changes.push({ from, to: from + overriding[0].length, insert: '' });
      }
      const word = /\b(public|protected|private)\b\s*/.exec(field.before);
      if (!word) changes.push({ from: field.from, to: field.from, insert: 'private ' });
      else if (word[1] === 'public') {
        const from = field.from + word.index;
        changes.push({ from, to: from + word[0].length, insert: 'private ' });
      }
    }
    for (const offset of at) changes.push({ from: offset, to: offset, insert: '_' });
  }
  const type = style.typed ? await typeOf(asked, field) : '';
  const fixed = has(field, 'static');
  const overrides = name !== field.name && has(field, 'override');
  const words = `${fixed ? 'static ' : ''}${overrides ? 'override ' : ''}`;
  const own = `${fixed ? found.name : 'this'}.${name}`;
  const made = [
    ...(kinds.get
      ? [
          block(
            `${words}get ${accessor}()${style.typed ? `: ${type}` : ''}`,
            [`return ${own}${style.semi}`],
            style,
          ),
        ]
      : []),
    ...(kinds.set
      ? [
          block(
            `${words}set ${accessor}(value${style.typed ? `: ${type}` : ''})`,
            [`${own} = value${style.semi}`],
            style,
          ),
        ]
      : []),
  ];
  return { text: made.join('\n\n'), changes };
}

interface Diagnostic {
  code?: number;
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
}
/** TypeScript's: a member that needs `override`, and a name it can't find. */
const NEEDS_OVERRIDE = [4114, 4116];
const NOT_FOUND = [2304, 2503, 2552];
/** At most this many imports added, one at a time: a guess. */
const IMPORTS = 30;

/** The text with the names used in what was generated imported, by the server's own fixes. */
async function importing(asked: FileAsked, text: string, inserted: string): Promise<string> {
  const tried = new Set<string>();
  for (let i = 0; i < IMPORTS; i++) {
    const lines = new Lines(text);
    const from = text.indexOf(inserted);
    const missing = ((await asked.diagnostics(text)) as Diagnostic[]).find((d) => {
      const at = lines.offset(d.range.start);
      const name = text.slice(at, lines.offset(d.range.end));
      if (!NOT_FOUND.includes(d.code as number) || tried.has(name)) return false;
      if (at < from || at >= from + inserted.length) return false;
      tried.add(name);
      return true;
    });
    if (!missing) break;
    const fix = (await asked.fixes(text, missing)).find((f) =>
      /^(Add|Update) import/.test(f.title),
    );
    if (!fix) continue;
    const offset = (at: GeneratePlace) => lines.offset({ line: at.line, character: at.column });
    text = changed(
      text,
      fix.edits.map((e) => ({ from: offset(e.from), to: offset(e.to), insert: e.text })),
    );
  }
  return text;
}

/**
 * The file's text with what's asked for generated in the class at a place, and where that begins;
 * undefined where there's no class, or none of what's named.
 */
export async function generate(
  asked: FileAsked,
  at: GeneratePlace,
  { what, names, indent }: Generating,
): Promise<{ text: string; at: number } | undefined> {
  const { text, typed } = asked;
  const caret = new Lines(text).offset({ line: at.line, character: at.column });
  const found = classIn(await asked.symbols(text), text, caret);
  if (!found) return undefined;
  const style = styleOf(text, typed, indent);
  const fields = fieldsOf(found, text).filter((field) => names.includes(field.name));
  const slot = slotIn(found, text, caret);
  const inner = indentAt(text, found.from) + indent;
  /** The class with these members in it, each on its lines with one blank between methods. */
  const make = (members: readonly string[], changes: readonly Change[]) => {
    const own = members
      .map((member, i) => {
        const next = members[i + 1];
        if (next === undefined) return member;
        return member + ((member + next).includes('\n') ? '\n\n' : '\n');
      })
      .join('')
      .replace(/^(?=.)/gm, inner);
    const made = changed(text, [
      ...changes,
      { from: slot.from, to: slot.to, insert: slot.before + own + slot.after },
    ]);
    return { made, own };
  };
  if (what === 'members') {
    const members = (await inheritedIn(asked, found)).filter((m) => names.includes(m.name));
    if (members.length === 0) return undefined;
    let { made, own } = make(
      members.map((m) => memberText(m, style, false)),
      [],
    );
    if (typed) {
      const lines = new Lines(made);
      const begins = made.indexOf(own);
      const needing = new Set(
        ((await asked.diagnostics(made)) as Diagnostic[])
          .filter((d) => NEEDS_OVERRIDE.includes(d.code as number))
          .filter((d) => {
            const place = lines.offset(d.range.start);
            return place >= begins && place < begins + own.length;
          })
          .map((d) => made.slice(lines.offset(d.range.start), lines.offset(d.range.end))),
      );
      ({ made, own } = make(
        members.map((m) => memberText(m, style, needing.has(m.name))),
        [],
      ));
      made = await importing(asked, made, own);
    }
    return { text: made, at: made.indexOf(own) };
  }
  if (what === 'constructor') {
    const { made, own } = make([await constructorText(asked, found, fields, style)], []);
    const all = typed ? await importing(asked, made, own) : made;
    return { text: all, at: all.indexOf(own) };
  }
  if (fields.length === 0) return undefined;
  const kinds = { get: what !== 'setters', set: what !== 'getters' };
  const all = await Promise.all(fields.map((f) => accessorsOf(asked, found, f, kinds, style)));
  const { made, own } = make(
    all.map((a) => a.text),
    all.flatMap((a) => a.changes),
  );
  return { text: made, at: made.indexOf(own) };
}
