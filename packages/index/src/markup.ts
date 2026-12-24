// The classes and ids markup names, by which its styles are found: in HTML's and JSX's `class` and `id`,
// or JSX's `className`, its strings within braces too (`className={open ? 'a' : 'b'}`); and those code
// takes from a CSS module it imports (`styles.title`, `styles['is-open']`).

/** An attribute's start, to its value's first mark. */
const ATTRIBUTE = /(?<![-\w.$])(class|className|id)\s*=\s*(?=["'{])/g;

/** The next thing in code that matters here: a string, a template's start, or a brace. */
const CODE = /"(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*'|[`{}]/g;
/** A template's text, up to its end or a value in it. */
const TEMPLATE = /((?:[^`\\$]|\\[^]|\$(?!\{))*)(`|\$\{)/y;

/** The strings of an attribute's value, which starts at `start`: its one, or those in its braces. */
function* stringsFrom(text: string, start: number): Generator<{ from: number; to: number }> {
  /** The braces and templates it's in. */
  const inside: string[] = [];
  let at = start;
  do {
    const pattern = inside.at(-1) === '`' ? TEMPLATE : CODE;
    pattern.lastIndex = at;
    const part = pattern.exec(text);
    if (!part) return;
    at = pattern.lastIndex;
    if (pattern === TEMPLATE) {
      yield { from: part.index, to: part.index + (part[1] as string).length };
      if (part[2] === '`') inside.pop();
      else inside.push('{');
    } else if (part[0] === '}') inside.pop();
    else if (part[0].length === 1) inside.push(part[0]);
    else yield { from: part.index + 1, to: at - 1 };
  } while (inside.length > 0);
}

/** A class or an id named in markup, as a selector has it (`.button`, `#main`), and where its text is. */
export interface StyleName {
  name: string;
  from: number;
  to: number;
  /** The CSS module it's taken from, as its import has it (`./card.module.css`). */
  sheet?: string;
}

/** A style sheet imported as a name: a CSS module. */
const IMPORTED =
  /(?<![\w$.])(?:import\s+(?:\*\s*as\s+)?([\w$]+)\s+from\s+|(?:const|let|var)\s+([\w$]+)\s*=\s*require\(\s*)(["'])([^"'\n]+\.(?:css|scss|less))\3/g;

/** The CSS modules a file imports: each one's name there, as a pattern has it, and its path. */
const modulesIn = (text: string): { local: string; sheet: string }[] =>
  [...text.matchAll(IMPORTED)].map((found) => ({
    local: `(?<![\\w$.])${((found[1] ?? found[2]) as string).replaceAll('$', '\\$')}`,
    sheet: found[4] as string,
  }));

/** The classes a file takes from the CSS modules it imports. */
function* moduleNamesIn(text: string): Generator<StyleName> {
  for (const { local, sheet } of modulesIn(text)) {
    const taken = new RegExp(
      `${local}(?:\\??\\.([\\w$]+)|(?:\\?\\.)?\\[\\s*(?:"([^"\\n]+)"|'([^'\\n]+)')\\s*\\])`,
      'dg',
    );
    for (const { indices } of text.matchAll(taken)) {
      const [, ...names] = indices as RegExpIndicesArray;
      const [from, to] = names.find((at) => at !== undefined) as [number, number];
      yield { name: `.${text.slice(from, to)}`, from, to, sheet };
    }
  }
}

/** The strings a file's markup names classes or ids in, in order, each with its names' mark. */
function* valuesIn(text: string): Generator<{ mark: '.' | '#'; from: number; to: number }> {
  for (const attribute of text.matchAll(ATTRIBUTE)) {
    const mark = attribute[1] === 'id' ? '#' : '.';
    for (const string of stringsFrom(text, attribute.index + attribute[0].length)) {
      yield { mark, ...string };
    }
  }
}

/** Those a file names, in order. */
export function styleNamesIn(text: string): StyleName[] {
  const taken = [...moduleNamesIn(text)];
  // One in a `className`'s braces (`{styles['a']}`) is the module's alone.
  const starts = new Set(taken.map(({ from }) => from));
  const named = [...markupNamesIn(text)].filter(({ from }) => !starts.has(from));
  return [...named, ...taken].sort((a, b) => a.from - b.from);
}

/** Those a file's markup names, in order. */
function* markupNamesIn(text: string): Generator<StyleName> {
  for (const { mark, from, to } of valuesIn(text)) {
    for (const { 0: word, index } of text.slice(from, to).matchAll(/\S+/g)) {
      const at = from + index;
      yield { name: `${mark}${word}`, from: at, to: at + word.length };
    }
  }
}

/** An attribute's string up to where it's being written, on its line: not closed yet, it may be. */
const WRITTEN = /(?<![-\w.$])(class|className|id)\s*=\s*(?:"[^"\n]*|'[^'\n]*)$/;

/** A class or an id being written. */
export interface StyleWritten {
  mark: '.' | '#';
  /** Where it starts. */
  from: number;
  /** The CSS module it's taken from; `property`: as `styles.title`, so only a name fit for one. */
  module?: { sheet: string; property: boolean };
}

/** The class or the id being written at `offset`, if one is. */
export function styleWrittenAt(text: string, offset: number): StyleWritten | undefined {
  const line = text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset);
  for (const { local, sheet } of modulesIn(text)) {
    const taken = new RegExp(
      `${local}(?:(\\??\\.)([\\w$]*)|(?:\\?\\.)?\\[\\s*(?:"([^"]*)|'([^']*)))$`,
    ).exec(line);
    if (!taken) continue;
    const written = (taken[2] ?? taken[3] ?? taken[4]) as string;
    const module = { sheet, property: taken[1] !== undefined };
    return { mark: '.', from: offset - written.length, module };
  }
  const attribute = WRITTEN.exec(line)?.[1];
  const inside = attribute
    ? { mark: attribute === 'id' ? ('#' as const) : ('.' as const) }
    : [...valuesIn(text)].find(({ from, to }) => from <= offset && offset <= to);
  if (!inside) return undefined;
  const [written] = /[^\s"'`]*$/.exec(line) as RegExpExecArray;
  return { mark: inside.mark, from: offset - written.length };
}
