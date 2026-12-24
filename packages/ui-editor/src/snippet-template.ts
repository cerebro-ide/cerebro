// A snippet as LSP writes one (its Snippet Syntax: `rgb(${1:red}, $2)$0`), as CodeMirror's template
// for one, which has numbered places alone: a choice is its first, a variable what it's given else.

/** What's read of a snippet: the template so far, its text with no places, and where it ended. */
interface Read {
  template: string;
  plain: string;
  end: number;
}

/** A brace that's text, as the template has one. */
const escaped = (text: string) => text.replace(/[{}]/g, '\\$&');

/** Reads to the end, or, `inside` a place, to the brace that closes it. */
function read(snippet: string, from: number, inside: boolean): Read {
  let template = '';
  let plain = '';
  let at = from;
  const put = (text: string) => {
    template += escaped(text);
    plain += text;
  };
  while (at < snippet.length) {
    const rest = snippet.slice(at);
    if (inside && rest.startsWith('}')) return { template, plain, end: at + 1 };
    const slash = /^\\([$}\\])/.exec(rest);
    const choice = /^\$\{(\d+)\|((?:[^\\|]|\\.)*)\|\}/.exec(rest);
    const place = /^\$(?:(\w+)|\{(\w+)(:?))/.exec(rest);
    if (slash) {
      put(slash[1] as string);
      at += 2;
    } else if (choice) {
      const [first] = (choice[2] as string).split(/(?<!\\),/) as [string];
      const text = first.replace(/\\(.)/g, '$1');
      template += placeOf(choice[1] as string, text);
      plain += text;
      at += choice[0].length;
    } else if (place) {
      const name = (place[1] ?? place[2]) as string;
      at += place[0].length;
      let text = '';
      if (place[1] === undefined) {
        // What it's given, with the places in that as text; a variable's transform is dropped.
        const given = read(snippet, at, true);
        if (place[3] === ':') text = given.plain;
        at = given.end;
      }
      if (/^\d/.test(name)) template += placeOf(name, text);
      else template += escaped(text);
      plain += text;
    } else {
      put(rest.charAt(0));
      at += 1;
    }
  }
  return { template, plain, end: at };
}

/** A place to fill in; one with a brace in it, which a template can't name, comes after its text. */
const placeOf = (number: string, text: string) =>
  /[{}]/.test(text)
    ? `${escaped(text)}\${${number}}`
    : `\${${number}${text === '' ? '' : `:${text}`}}`;

/** An LSP snippet as CodeMirror's template. The caret ends after it, where it doesn't say (LSP). */
export function snippetTemplate(snippet: string): string {
  const { template } = read(snippet, 0, false);
  return /\$\{0[:}]/.test(template) ? template : `${template}\${0}`;
}
