// The classes and ids markup names, by which its styles are found: in HTML's and JSX's `class` and `id`,
// or JSX's `className`, its strings within braces too (`className={open ? 'a' : 'b'}`).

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
}

/** Those a file's markup names, in order. */
export function* styleNamesIn(text: string): Generator<StyleName> {
  for (const attribute of text.matchAll(ATTRIBUTE)) {
    const mark = attribute[1] === 'id' ? '#' : '.';
    for (const { from, to } of stringsFrom(text, attribute.index + attribute[0].length)) {
      for (const { 0: word, index } of text.slice(from, to).matchAll(/\S+/g)) {
        const at = from + index;
        yield { name: `${mark}${word}`, from: at, to: at + word.length };
      }
    }
  }
}
