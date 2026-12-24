// Typos, as WebStorm's (its Typo inspection; from memory, a claim): the words of comments, of text in
// strings, of names where they're declared and of Markdown that a dictionary doesn't know, each under
// a green wave, its suggestions among the context actions. The dictionary is given: the app's.
//
// Claude's choices, open to change, all to keep code from being taken for prose: a string is looked in
// only when it's of several words; what holds a mark no prose has (`a.b`, `x/y`, `#id`, `x2`) is passed
// over, as are words in backticks, in capitals or of mixed case, of fewer than four letters, and
// those the file's own code has for names.

import { syntaxTree } from '@codemirror/language';
import { EditorState, type Extension } from '@codemirror/state';
import {
  Decoration,
  hoverTooltip,
  ViewPlugin,
  type DecorationSet,
  type EditorView,
} from '@codemirror/view';
import type { SyntaxNodeRef, Tree } from '@lezer/common';
import { languageFor } from './languages.js';
import { parsed } from './parsed.js';

/** Which of these words, as they're written, a dictionary doesn't know. */
export type Misspelled = (words: readonly string[]) => ReadonlySet<string>;

/** A misspelled word, and where it is. */
export interface Typo {
  word: string;
  from: number;
  to: number;
  /** The name it's in, whole, where that's declared there: another word for it is a rename. */
  name?: { text: string; from: number };
}

const COMMENT = /comment/i;
/** Text drawn as it's written: Markdown's blocks, and a page's. */
const PROSE = /^(Paragraph|ATXHeading\d|SetextHeading\d|TableCell|JSXText|Text)$/;
const STRING = /^(String|TemplateString|StringLiteral)$/;
/** A name where it's declared, in the languages whose grammars tell it from one that's used. */
const DECLARED = /Definition$/;
/** What isn't prose within any of those: code, addresses, and Markdown's own marks. */
const CODE =
  /^(InlineCode|CodeText|FencedCode|CodeBlock|URL|HTMLTag|HTMLBlock|LinkLabel|Interpolation|EntityReference|Entity|LinkReference|\w+Mark)$/;
/** A name used in code. */
const NAME = /(Name|Definition|Identifier)$/;

/** A run without spaces that isn't prose: an address, a path, code, an identifier. */
const NOT_PROSE = /[\\/@_#$%<>={}[\]|~^+*]|\d|\p{L}[.:]\p{L}|\p{L}\(|--/u;
const WORD = /\p{L}+(?:['’]\p{L}+)*/gu;
const PARTS = /\p{Lu}?\p{Ll}+|\p{Lu}+(?!\p{Ll})/gu;
const LEAST = 4;

/** Whether a word is one to look up: long enough, and not in capitals or of mixed case. */
const isPlain = (word: string): boolean =>
  word.length >= LEAST && /^\p{L}\p{Ll}+(?:'\p{Ll}+)?$/u.test(word);

/** The words of a piece of prose, which starts at `at`. */
function proseWords(text: string, at: number): Typo[] {
  const bare = text.replace(/`[^`\n]*`|@\w+(?: \{[^}\n]*\})?/g, (part) => ' '.repeat(part.length));
  return [...bare.matchAll(/\S+/g)].flatMap((run) => {
    // A comment's own marks, and Markdown's emphasis, are at a run's ends.
    const marks = (/^[/*#!<>_~+|-]*/.exec(run[0]) as RegExpExecArray)[0].length;
    const inside = run[0].slice(marks).replace(/[/*#!<>_~+|-]+(?=[.,;:!?)]*$)/, '');
    if (NOT_PROSE.test(inside)) return [];
    return [...inside.matchAll(WORD)].flatMap(({ 0: whole, index }) => {
      // `doesn't` is a word of the dictionary's; `file's` is `file`.
      const word = whole.replace('’', "'").replace(/'s$/, '');
      const from = at + run.index + marks + index;
      return isPlain(word) ? [{ word, from, to: from + word.length }] : [];
    });
  });
}

/** The words to look up between two places in a file, in order. */
function wordsIn(state: EditorState, from: number, to: number): Typo[] {
  const found: Typo[] = [];
  const add = (node: SyntaxNodeRef) => {
    // Only what's between the two: a long comment's, or a string's, may go on past them.
    let start = Math.max(node.from, state.doc.lineAt(from).from);
    const end = Math.min(node.to, state.doc.lineAt(to).to);
    const words: Typo[] = [];
    const upTo = (stop: number) => {
      if (stop > start) words.push(...proseWords(state.sliceDoc(start, stop), start));
    };
    node.node.cursor().iterate((inner) => {
      if (!CODE.test(inner.name)) return true;
      upTo(Math.min(inner.from, end));
      start = Math.max(start, inner.to);
      return false;
    });
    upTo(end);
    return words;
  };
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      if (CODE.test(node.name)) return false;
      if (COMMENT.test(node.name) || PROSE.test(node.name)) {
        found.push(...add(node));
        return false;
      }
      if (STRING.test(node.name)) {
        // A key, a class or a path is of one word.
        if (/\p{L}{2,}[,.;:]? +\p{L}{2,}/u.test(state.sliceDoc(node.from, node.to))) {
          found.push(...add(node));
        }
        // What a template puts in it may declare names.
        return true;
      }
      if (DECLARED.test(node.name)) {
        const name = { text: state.sliceDoc(node.from, node.to), from: node.from };
        for (const { 0: word, index } of name.text.matchAll(PARTS)) {
          const at = node.from + index;
          if (isPlain(word)) found.push({ word, from: at, to: at + word.length, name });
        }
      }
      return true;
    },
  });
  return found;
}

/** The names a file's code uses, in lower case, by its tree: collected once for each. */
const usedNames = new WeakMap<Tree, ReadonlySet<string>>();
function namesIn(state: EditorState): ReadonlySet<string> {
  const tree = syntaxTree(state);
  let names = usedNames.get(tree);
  if (!names) {
    const found = new Set<string>();
    tree.iterate({
      enter: (node) => {
        // Not a misspelled declaration's own, which would hide itself.
        if (NAME.test(node.name) && !DECLARED.test(node.name)) {
          found.add(state.sliceDoc(node.from, node.to).toLowerCase());
        }
      },
    });
    names = found;
    usedNames.set(tree, names);
  }
  return names;
}

/** The typos between two places. */
function typos(state: EditorState, misspelled: Misspelled, from: number, to: number): Typo[] {
  const words = wordsIn(state, from, to);
  const wrong = misspelled([...new Set(words.map(({ word }) => word))]);
  if (wrong.size === 0) return [];
  const names = namesIn(state);
  return words.filter(
    ({ word, name }) => wrong.has(word) && (name !== undefined || !names.has(word.toLowerCase())),
  );
}

/** The typos in a file's text, or in that of its line `at` a place. */
export function typosIn(path: string, text: string, misspelled: Misspelled, at?: number): Typo[] {
  const language = languageFor(path);
  if (!language) return [];
  const state = parsed(EditorState.create({ doc: text, extensions: [language] }));
  return typos(state, misspelled, at ?? 0, at ?? text.length);
}

/** The typo in a file's text at a place, if one's there: for its suggestions. */
export const typoAt = (
  path: string,
  text: string,
  pos: number,
  misspelled: Misspelled,
): Typo | undefined =>
  typosIn(path, text, misspelled, pos).find((typo) => typo.from <= pos && pos <= typo.to);

const mark = Decoration.mark({ class: 'cerebro-typo' });

/**
 * The typos in the part of the text that's drawn, underlined, each saying what it is on hover; those
 * on the lines `within` takes alone, if it's given.
 */
export function typoMarks(misspelled: Misspelled, within?: (line: number) => boolean): Extension {
  const plugin = ViewPlugin.define(
    (view) => ({
      found: seen(view),
      update(update) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state)
        ) {
          this.found = seen(update.view);
        }
      },
    }),
    { decorations: (value): DecorationSet => value.found.marks },
  );
  function seen(view: EditorView) {
    const { from, to } = view.viewport;
    const found = typos(view.state, misspelled, from, to);
    const all = within
      ? found.filter((typo) => within(view.state.doc.lineAt(typo.from).number - 1))
      : found;
    return { all, marks: Decoration.set(all.map((typo) => mark.range(typo.from, typo.to))) };
  }
  const tooltip = hoverTooltip((view, pos, side) => {
    const char = side < 0 ? pos - 1 : pos;
    const typo = view.plugin(plugin)?.found.all.find((each) => each.from <= char && char < each.to);
    if (!typo) return null;
    return {
      pos: typo.from,
      end: typo.to,
      above: true,
      create: () => {
        const dom = document.createElement('div');
        dom.className = 'cerebro-problemTooltip';
        dom.textContent = `Typo: In word '${typo.word}'`;
        return { dom };
      },
    };
  });
  return [plugin, tooltip];
}
