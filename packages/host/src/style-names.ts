// The class or id a place in markup names, so its styles can be gone to: in HTML's and JSX's `class`
// and `id`, or JSX's `className`, its strings within braces too (`className={open ? 'a' : 'b'}`).

/** Files with markup in them. */
const MARKUP = /\.(?:html?|[jt]sx|js|mjs)$/i;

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

/** The name at `offset`, as a selector has it (`.button`, `#main`); undefined where there's none. */
export function styleNameAt(path: string, text: string, offset: number): string | undefined {
  if (!MARKUP.test(path)) return undefined;
  for (const attribute of text.matchAll(ATTRIBUTE)) {
    if (attribute.index > offset) break;
    for (const { from, to } of stringsFrom(text, attribute.index + attribute[0].length)) {
      if (offset < from || offset > to) continue;
      const before = /\S*$/.exec(text.slice(from, offset)) as RegExpExecArray;
      const after = /^\S*/.exec(text.slice(offset, to)) as RegExpExecArray;
      const name = before[0] + after[0];
      if (name === '') return undefined;
      return `${attribute[1] === 'id' ? '#' : '.'}${name}`;
    }
  }
  return undefined;
}
