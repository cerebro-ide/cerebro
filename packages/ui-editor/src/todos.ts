// TODO comments, as WebStorm's (its documentation, "TODO comments"): `TODO` and `FIXME`, or the words
// given instead, in either case, in a comment, to the end of its line; and the comment's next lines while they're indented
// further than it. Coloured in the editor, and found in a file for the TODO tool window.
//
// Comments are the syntax tree's. In a file of a language the editor doesn't know, they're what
// follows one of the usual marks on its line (Claude's choice: rather a few too many than none).

import { syntaxTree } from '@codemirror/language';
import { EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, ViewPlugin, type DecorationSet, type EditorView } from '@codemirror/view';
import { languageFor } from './languages.js';
import { parsed } from './parsed.js';

/** A line of a comment: the line's number, and where the comment is on it, in the text. */
interface Piece {
  line: number;
  from: number;
  to: number;
}

/** A TODO: from its word to its line's end, and its next lines. */
interface Todo {
  from: number;
  to: number;
  rest: { from: number; to: number }[];
}

/** What finds a TODO by its first word: any of `words`, in either case; nothing's one with none. */
export const todoPattern = (words: readonly string[]): RegExp =>
  // Not `\b`, which knows only English letters. One of no words would be found everywhere.
  words.length === 0
    ? /(?!)/
    : new RegExp(
        `(?<![\\p{L}\\p{N}_])(?:${words.map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}_])`,
        'iu',
      );
const TODO = todoPattern(['TODO', 'FIXME']);
/** What ends a comment on its line, and the spaces before it. */
const END = /\s*(?:\*+\/|-->)?\s*$/;
/** What a comment's line starts with, before its words. */
const START = /^[\s/*#;!<-]*/;
/** A comment's mark, in a language the editor doesn't know. */
const MARK = /\/\/|\/\*|<!--|--\s|#|;|^\s*\*/;

/** The comments' lines between two places, by the tree or, without a language, by their marks. */
function comments(state: EditorState, known: boolean, from: number, to: number): Piece[] {
  const { doc } = state;
  const pieces: Piece[] = [];
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(to).number;
  if (!known) {
    for (let n = first; n <= last; n++) {
      const line = doc.line(n);
      const mark = MARK.exec(line.text);
      if (mark) pieces.push({ line: n, from: line.from + mark.index, to: line.to });
    }
    return pieces;
  }
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      if (!/comment/i.test(node.name)) return true;
      const start = Math.max(first, doc.lineAt(node.from).number);
      const end = Math.min(last, doc.lineAt(node.to).number);
      for (let n = start; n <= end; n++) {
        const line = doc.line(n);
        pieces.push({
          line: n,
          from: Math.max(line.from, node.from),
          to: Math.min(line.to, node.to),
        });
      }
      return false;
    },
  });
  return pieces;
}

/** The TODOs in the comments between two places. */
function todos(
  state: EditorState,
  known: boolean,
  pattern: RegExp,
  from: number,
  to: number,
): Todo[] {
  const { doc } = state;
  const found: Todo[] = [];
  /** The one the next line may go on, and how far in it starts. */
  let open: { todo: Todo; line: number; column: number } | undefined;
  for (const piece of comments(state, known, from, to)) {
    const line = doc.line(piece.line);
    const text = doc.sliceString(piece.from, piece.to);
    const end = piece.to - (END.exec(text) as RegExpExecArray)[0].length;
    const word = pattern.exec(text);
    if (word) {
      const start = piece.from + word.index;
      const todo: Todo = { from: start, to: end, rest: [] };
      found.push(todo);
      open = { todo, line: piece.line, column: start - line.from };
      continue;
    }
    const start = (START.exec(line.text) as RegExpExecArray)[0].length;
    // Its words, not code's before a comment at the line's end.
    const goes =
      open?.line === piece.line - 1 &&
      start > open.column &&
      line.from + start >= piece.from &&
      line.from + start < end;
    if (open && goes) {
      open.todo.rest.push({ from: line.from + start, to: end });
      open.line = piece.line;
    } else open = undefined;
  }
  return found;
}

/** A TODO in a file, by its line (from 0): the line's text, where the TODO is in it, and its next lines' words. */
export interface FileTodo {
  line: number;
  text: string;
  range: [from: number, to: number];
  rest: string[];
}

/** A file's TODOs, in their order: what `pattern` (`todoPattern`) finds, by default TODO and FIXME. */
export function todosIn(path: string, text: string, pattern = TODO): FileTodo[] {
  if (!pattern.test(text)) return [];
  const language = languageFor(path);
  const state = EditorState.create({ doc: text, ...(language && { extensions: [language] }) });
  const whole = language ? parsed(state) : state;
  return todos(whole, language !== undefined, pattern, 0, whole.doc.length).map(
    ({ from, to, rest }) => {
      const line = whole.doc.lineAt(from);
      return {
        line: line.number - 1,
        text: line.text,
        range: [from - line.from, to - line.from],
        rest: rest.map((part) => whole.sliceDoc(part.from, part.to)),
      };
    },
  );
}

const mark = Decoration.mark({ class: 'cerebro-todo' });

/** The TODOs in the part of the text that's drawn, coloured; `known`: the file has a language. */
export function todoMarks(known: boolean, pattern = TODO): Extension {
  const marks = (view: EditorView): DecorationSet => {
    const { from, to } = view.viewport;
    const ranges: Range<Decoration>[] = todos(view.state, known, pattern, from, to).flatMap(
      (todo) => [todo, ...todo.rest].map((part) => mark.range(part.from, part.to)),
    );
    return Decoration.set(ranges);
  };
  return ViewPlugin.define(
    (view) => ({
      marks: marks(view),
      update(update) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state)
        ) {
          this.marks = marks(update.view);
        }
      },
    }),
    { decorations: (plugin) => plugin.marks },
  );
}
