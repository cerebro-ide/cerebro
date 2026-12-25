// The editor's undo history with names for what Undo and Redo would take back or do again, as
// IntelliJ's Edit menu shows them ("Undo Typing"). CodeMirror's history keeps no names: a field
// beside it keeps one per undoable change, from the transaction's user event, in step with
// `undoDepth` and `redoDepth`. A change joined to the one before (typing on) keeps that one's name.

import { history, isolateHistory, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import {
  Annotation,
  EditorState,
  Facet,
  StateField,
  Transaction,
  type AnnotationType,
  type ChangeSpec,
  type Extension,
  type Text,
} from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { signal } from '@cerebro-ide/reactive';

/**
 * The names of the user events, as IntelliJ names the same commands: Typing from its
 * EditorBundle, Replace from its FindBundle, the rest its actions' (ActionsBundle). An event that
 * isn't here has no name, and Undo is only "Undo", as IntelliJ's for a command without one.
 */
const NAMES: readonly (readonly [event: string, name: string])[] = [
  ['input.type', 'Typing'],
  ['input.paste', 'Paste'],
  ['input.plainPaste', 'Paste as Plain Text'],
  ['input.replace', 'Replace'],
  ['input.indent', 'Indent Selection'],
  // Before Duplicate Line or Selection's, whose event it starts with.
  ['input.duplicate.lines', 'Duplicate Entire Lines'],
  ['input.duplicate', 'Duplicate Line or Selection'],
  ['comment.line', 'Comment with Line Comment'],
  ['comment.block', 'Comment with Block Comment'],
  ['move.line.up', 'Move Line Up'],
  ['move.line.down', 'Move Line Down'],
  ['move.statement.up', 'Move Statement Up'],
  ['move.statement.down', 'Move Statement Down'],
  // Before Start New Line's, whose event it starts with.
  ['input.startNewLineBefore', 'Start New Line Before Current'],
  ['input.startNewLine', 'Start New Line'],
  ['input.joinLines', 'Join Lines'],
  ['input.sortLines', 'Sort Lines'],
  ['input.reverseLines', 'Reverse Lines'],
  ['input.splitLine', 'Split Line'],
  ['input.toggleCase', 'Toggle Case'],
  ['input.expandWord', 'Cyclic Expand Word'],
  ['delete.cut', 'Cut'],
  ['delete.backward', 'Backspace'],
  ['delete.forward', 'Delete'],
  ['delete.line', 'Delete Line'],
  ['delete.dedent', 'Unindent Line or Selection'],
];

/** A change's own name, over its user event's: Reformat Code's, or a plugin's formatter's. */
export const historyName = Annotation.define<string>();

function nameOf(tr: Transaction): string {
  return tr.annotation(historyName) ?? NAMES.find(([event]) => tr.isUserEvent(event))?.[1] ?? '';
}

export interface Names {
  /** A name per change Undo takes back, the next last. */
  done: readonly string[];
  /** A name per change Redo does again, the next last. */
  undone: readonly string[];
}

/**
 * The names as many as the history's changes, which it keeps as many of as there are changes: the
 * oldest dropped when it dropped them.
 */
function fit(names: readonly string[], depth: number): readonly string[] {
  return names.length > depth ? names.slice(names.length - depth) : names;
}

export const historyNames = StateField.define<Names>({
  create: () => ({ done: [], undone: [] }),
  update(names, tr) {
    let { done, undone } = names;
    const depth = undoDepth(tr.state);
    if (tr.isUserEvent('undo')) {
      // There's a name for each change, so for the one undone.
      undone = [...undone, done.at(-1) as string];
      done = done.slice(0, -1);
    } else if (tr.isUserEvent('redo')) {
      done = [...done, undone.at(-1) as string];
      undone = undone.slice(0, -1);
    } else if (depth !== undoDepth(tr.startState)) {
      // A new change: one more, or fewer when the history dropped its oldest to make room.
      done = [...done, nameOf(tr)];
    }
    done = fit(done, depth);
    undone = fit(undone, redoDepth(tr.state));
    return done === names.done && undone === names.undone ? names : { done, undone };
  },
  toJSON: (names: Names) => names,
  fromJSON: (json: unknown) => json as Names,
});

/** Changes as editors' histories change, for what reads them to be read again. */
const changed = signal(0);

/**
 * Marks a change as part of the one before, undone with it: a completion's import, had after it
 * went in. CodeMirror joins it only within its 500 ms and with no caret moved since (a claim, from
 * its source).
 */
export const joinedToLast = Annotation.define<boolean>();

/** CodeMirror's history, with names. */
export function namedHistory(): Extension {
  return [
    history({
      joinToEvent: (tr, adjacent) => adjacent || tr.annotation(joinedToLast) === true,
    }),
    historyNames,
    EditorView.updateListener.of((update) => {
      if (update.startState.field(historyNames) !== update.state.field(historyNames)) {
        changed.set(changed.peek() + 1);
      }
    }),
  ];
}

/** What an edit says of itself that a history goes by. */
const CARRIED: readonly AnnotationType<unknown>[] = [
  Transaction.userEvent,
  historyName,
  isolateHistory,
];

/**
 * The history of a text that's edited in an editor of other lines too (a unified diff's), whose own
 * history loses its places as those lines change: Undo and Redo there are this one's.
 */
export class TextHistory {
  #state: EditorState;

  /** `show` is given the text Undo or Redo made, and where its caret is. */
  constructor(
    text: Text,
    private readonly show: (text: Text, caret: number) => void,
  ) {
    this.#state = EditorState.create({ doc: text, extensions: namedHistory() });
  }

  get names(): Names {
    return this.#state.field(historyNames);
  }

  /** The text was edited: how, the caret before and after, and what `tr` says it was. */
  edited(
    changes: ChangeSpec,
    [before, after]: readonly [number, number],
    tr: Pick<Transaction, 'annotation'>,
  ): void {
    if (this.#state.selection.main.head !== before) {
      this.#to(this.#state.update({ selection: { anchor: before } }));
    }
    const kept = CARRIED.flatMap((type) => {
      const value = tr.annotation(type);
      return value === undefined ? [] : [type.of(value)];
    });
    this.#to(this.#state.update({ changes, selection: { anchor: after }, annotations: kept }));
  }

  step(action: 'undo' | 'redo'): void {
    (action === 'undo' ? undo : redo)({
      state: this.#state,
      dispatch: (tr) => {
        this.#to(tr);
        this.show(tr.state.doc, tr.state.selection.main.head);
      },
    });
  }

  #to(tr: Transaction): void {
    this.#state = tr.state;
    changed.set(changed.peek() + 1);
  }
}

/** The history of what an editor edits, where it's not its own. */
export const textHistory = Facet.define<TextHistory>();

/**
 * What Undo and Redo would do in the editor an element is in, by name ('' for a change without
 * one), or undefined where there's nothing to do; undefined for an element in no editor with a
 * history. Read reactively.
 */
export function historyNamesIn(
  element: Element,
): { undo: string | undefined; redo: string | undefined } | undefined {
  changed.get();
  const editor = element.closest('.cm-editor');
  const view = editor && EditorView.findFromDOM(editor as HTMLElement);
  const names = view?.state.facet(textHistory)[0]?.names ?? view?.state.field(historyNames, false);
  return names && { undo: names.done.at(-1), redo: names.undone.at(-1) };
}
