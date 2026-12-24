// The classes and ids a style sheet's selectors name: CSS's, SCSS's and Less's, and those of a page's
// `<style>`s. By a scan of its text rather than a grammar: tree-sitter's CSS one knows neither SCSS nor
// Less, where a nested `&__title` names a class written nowhere whole.

export interface Selector {
  /** With its mark: `.button`, `#main`. */
  name: string;
  /** Where it's named, zero-based. */
  line: number;
  column: number;
  /** How long it is there, its mark with it: less than its name's, for a nested `&`'s. */
  length: number;
  /** Its rule's last line. */
  last: number;
  /** The selector it's in, as written: `.main .button:hover`; its name where that's a nested `&`'s. */
  selector: string;
}

/** What's in a style sheet that isn't its own text: comments, strings and addresses. */
const OPAQUE =
  /\/\*[^]*?\*\/|\/\/.*|url\((?!\s*["'])[^)]*\)|"(?:[^"\\\n]|\\[^])*"|'(?:[^'\\\n]|\\[^])*'|[#@]\{[^}]*\}/g;

/**
 * A class or an id, with what's escaped in it (`.md\:flex`), or a nested rule's `&` with what it adds to
 * its parent's name.
 */
const NAMED =
  /([.#])(-?(?:[_a-z\u0080-\uffff]|\\.)(?:[-\w\u0080-\uffff]|\\.)*)|&([-\w\u0080-\uffff]+)/gi;

/** `text` with its `found` blank, line breaks kept, so places stay where they are. */
const blank = (text: string, found: RegExp): string =>
  text.replace(found, (part) => part.replace(/[^\r\n]/g, ' '));

/** An interpolation (`#{$x}`, `@{x}`) blank but for a mark, as the name beside it isn't whole. */
const masked = (text: string): string =>
  text.replace(OPAQUE, (part) =>
    /^[#@]\{/.test(part) ? '\u0000'.repeat(part.length) : blank(part, /[^]+/),
  );

/** The classes and ids named by a style sheet's selectors, in order. */
export function selectorsIn(source: string): Selector[] {
  const text = masked(source);
  const found: Selector[] = [];
  /** Each rule open: what its selectors end with, for `&`, and what of `found` it names. */
  const open: { ends: string[]; named: Selector[] }[] = [];
  let line = 0;
  /** Where what may be a selector starts. */
  let start = 0;
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  const placeOf = (offset: number) => {
    while (line + 1 < starts.length && (starts[line + 1] as number) <= offset) line++;
    return { line, column: offset - (starts[line] as number) };
  };
  for (const { 0: mark, index } of text.matchAll(/[{};]/g)) {
    if (mark === '{') {
      const parents = open.at(-1)?.ends ?? [];
      const prelude = text.slice(start, index);
      const named: Selector[] = [];
      let ends: string[] = [];
      if (/^\s*@/.test(prelude)) ends = parents;
      else {
        let from = start;
        for (const selector of prelude.split(',')) {
          let last: string[] = [];
          const written = source
            .slice(from, from + selector.length)
            .trim()
            .replace(/\s+/g, ' ');
          for (const match of selector.matchAll(NAMED)) {
            const after = match.index + match[0].length;
            if (selector[after] === '\u0000') continue;
            const names =
              match[3] === undefined
                ? [`${match[1] as string}${(match[2] as string).replace(/\\(.)/g, '$1')}`]
                : parents.map((parent) => `${parent}${match[3] as string}`);
            const place = placeOf(from + match.index);
            named.push(
              ...names.map((name) => ({
                name,
                ...place,
                length: match[0].length,
                last: 0,
                selector: written.includes('&') ? name : written,
              })),
            );
            last = names;
          }
          ends.push(...last);
          from += selector.length + 1;
        }
      }
      found.push(...named);
      open.push({ ends, named });
    } else if (mark === '}') {
      const { line: last } = placeOf(index);
      for (const selector of open.pop()?.named ?? []) selector.last = last;
    }
    start = index + 1;
  }
  // A rule not closed ends with the text.
  for (const { named } of open) for (const selector of named) selector.last = starts.length - 1;
  return found;
}

/** Those of a page's `<style>`s, at their places in the page. */
export function selectorsInPage(source: string): Selector[] {
  let styles = '';
  for (const match of source.matchAll(/(<style\b[^>]*>)([^]*?)<\/style\s*>/gi)) {
    const start = match.index + (match[1] as string).length;
    styles += blank(source.slice(styles.length, start), /[^]+/) + (match[2] as string);
  }
  return selectorsIn(styles);
}
