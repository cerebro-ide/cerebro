// Code completion, as IntelliJ's: a list of what can go at the caret, from what's given (a
// language server, in the app), shown as a name is typed or after a `.`, and on its keys
// (Ctrl+Space, IntelliJ's Basic Completion). Enter or Tab puts the one chosen in, with the other
// edits it needs (an import); Tab in place of the rest of the name after the caret too, as
// IntelliJ's Replace (`ChooseItemAction.Replacing`: what's after the caret, to the identifier's end,
// deleted first, `calcDefaultIdentifierEnd`). A server that gives those only when asked
// (TypeScript's) is asked again once it's chosen; its edits join the completion's in the undo history, as
// one change. What the one selected is and what its comments say shows beside the list, as
// IntelliJ's documentation popup, asked for as it's selected where the server gives it only then. One
// with places to fill in (a snippet) has the caret in the first, Tab going on to the next, as a live
// template's in IntelliJ.

import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  currentCompletions,
  moveCompletionSelection,
  pickedCompletion,
  snippet,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import {
  ChangeSet,
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Text,
  type Transaction,
} from '@codemirror/state';
import { keymap, type EditorView } from '@codemirror/view';
import { documentationView, highlighterOf, type OpenLink } from './documentation.js';
import { joinedToLast } from './history.js';
import { snippetTemplate } from './snippet-template.js';
import type { Place } from './usages.js';
import { actionKeys } from './actions.js';

/** An edit to the text: from one place to another (zero-based), replaced with `text`. */
export interface CompletionEdit {
  from: Place;
  to: Place;
  text: string;
}

/** Something that can go at the caret. */
export interface CompletionItem {
  label: string;
  /** What it is, as LSP names it (`function`, `field`, `class`...): its icon. */
  kind?: string;
  /** Its type or signature. */
  detail?: string;
  /** Where it's from (a module, for one imported): shown instead of `detail`. */
  description?: string;
  /** Where it goes in the list, compared as text; the label when not given. */
  sortText?: string;
  /** The edit that puts it in; else `insert` (or the label) replaces the word before the caret. */
  edit?: CompletionEdit;
  insert?: string;
  /** Its text is a snippet, as LSP writes one: places to fill in, `$1`, `${2:named}`. */
  snippet?: boolean;
  /** Once it's in, what can go at the caret is asked: a CSS property's values. */
  asksAgain?: boolean;
  /** Edits elsewhere that it needs (an import). */
  extraEdits?: readonly CompletionEdit[];
  /** What it is and what its comments say, as Markdown, when given with it. */
  documentation?: string;
  /** Given when more of it is had by asking (`ResolveCompletion`). */
  resolve?: unknown;
}

/** What can go at the caret: all of it, or only some (`incomplete`), asked again as one types. */
export interface CompletionList {
  incomplete: boolean;
  items: readonly CompletionItem[];
}

/**
 * Asks what can go at a place, given the text as the editor has it; nothing without an answer.
 */
export type AskCompletions = (
  text: string,
  at: Place,
  /** Only what's of the type expected there (IntelliJ's Type-Matching), where that can be told. */
  matching: boolean,
) => Promise<CompletionList | null | undefined>;

/** What's told of a completion when it's asked about. */
export interface CompletionDetails {
  /** Its other edits, in the text it was asked for. */
  edits: readonly CompletionEdit[];
  /** What it is and what its comments say, as Markdown. */
  documentation?: string;
}

/** Asks more of a completion given with `resolve`. */
export type ResolveCompletion = (
  item: CompletionItem,
) => Promise<CompletionDetails | null | undefined>;

/** A name's letters, as the word a completion replaces. */
const WORD = /[\p{L}\p{N}_$]+/u;
const STILL_WORD = /^[\p{L}\p{N}_$]*$/u;

/** Where Tab's completion replaces to, while it's put in: the end of the name after the caret. */
const replacing = new WeakMap<EditorView, number>();

/** Tab: the one chosen in place of the name around the caret, the part after it too. */
function acceptReplacing(view: EditorView): boolean {
  const { head } = view.state.selection.main;
  const after = view.state.sliceDoc(head, view.state.doc.lineAt(head).to);
  replacing.set(view, head + (/^[\p{L}\p{N}_$]*/u.exec(after) as RegExpExecArray)[0].length);
  try {
    return acceptCompletion(view);
  } finally {
    replacing.delete(view);
  }
}

/** A position in a text, from a place in it. */
const offset = (text: Text, at: Place) => text.line(at.line + 1).from + at.column;

/** A completion waiting for its other edits, by a key of its own: the changes made since. */
const waitFor = StateEffect.define<{ key: object; since: ChangeSet }>();
const doneWaiting = StateEffect.define<object>();
const waiting = StateField.define<ReadonlyMap<object, ChangeSet>>({
  create: () => new Map(),
  update(value, tr) {
    let next = value;
    if (tr.docChanged && value.size > 0) {
      next = new Map([...value].map(([key, since]) => [key, since.compose(tr.changes)]));
    }
    for (const effect of tr.effects) {
      // From the text before the completion went in: what the server's places are in.
      if (effect.is(waitFor)) next = new Map(next).set(effect.value.key, effect.value.since);
      if (effect.is(doneWaiting)) {
        const left = new Map(next);
        left.delete(effect.value);
        next = left;
      }
    }
    return next;
  },
});

/** Puts a completion in, in place of `from` to `to`, with its other edits, or asks for them. */
function apply(
  view: EditorView,
  item: CompletionItem,
  completion: Completion,
  from: number,
  to: number,
  resolve: ResolveCompletion | undefined,
) {
  const before = view.state.doc;
  // With Tab, the name after the caret too.
  to = Math.max(to, replacing.get(view) ?? to);
  const edit = (e: CompletionEdit) => ({
    from: offset(before, e.from),
    to: offset(before, e.to),
    insert: e.text,
  });
  // The server's edit, to the caret at least: typed on since it was asked.
  const main = item.edit
    ? { ...edit(item.edit), to: Math.max(offset(before, item.edit.to), to) }
    : { from, to, insert: item.insert ?? item.label };
  const alongside = (edits: readonly CompletionEdit[], since: ChangeSet) => ({
    changes: ChangeSet.of(edits.map(edit), before.length).map(since),
    annotations: joinedToLast.of(true),
  });
  const { state } = view;
  const put = (tr: Transaction) => {
    view.dispatch(tr);
    if (item.extraEdits) view.dispatch(alongside(item.extraEdits, tr.changes));
    else if (item.resolve !== undefined && resolve) {
      const key = {};
      view.dispatch({ effects: waitFor.of({ key, since: tr.changes }) });
      void resolve(item).then(
        (details) => {
          const since = view.state.field(waiting).get(key) as ChangeSet;
          view.dispatch({
            ...alongside(details?.edits ?? [], since),
            effects: doneWaiting.of(key),
          });
        },
        () => {
          view.dispatch({ effects: doneWaiting.of(key) });
        },
      );
    }
    if (item.asksAgain) startCompletion(view);
  };
  if (item.snippet) {
    const { from, to, insert } = main;
    snippet(snippetTemplate(insert))({ state, dispatch: put }, completion, from, to);
    return;
  }
  put(
    state.update({
      changes: main,
      selection: { anchor: main.from + main.insert.length },
      userEvent: 'input.complete',
      annotations: pickedCompletion.of(completion),
    }),
  );
}

/** A completion's documentation, for beside the list; none where there's none. */
async function describe(
  item: CompletionItem,
  resolve: ResolveCompletion | undefined,
  state: EditorState,
  link: OpenLink | undefined,
) {
  const text =
    item.documentation ??
    (item.resolve === undefined ? undefined : (await resolve?.(item))?.documentation);
  if (!text) return null;
  const dom = documentationView(text, highlighterOf(state), link);
  // The keyboard stays in the editor: without it, the list closes.
  dom.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  return dom;
}

/** The editors whose list, about to be asked for, is only of what's of the type expected. */
const matching = new WeakSet<EditorView>();

/** Type-Matching completion: in place of the list that shows, if one does. */
function startMatching(view: EditorView): boolean {
  closeCompletion(view);
  matching.add(view);
  return startCompletion(view);
}

/** The list at the caret, from what `ask` answers. */
function source(
  ask: AskCompletions,
  resolve: ResolveCompletion | undefined,
  link: OpenLink | undefined,
) {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const only = matching.delete(context.view as EditorView);
    const word = context.matchBefore(WORD);
    const from = word?.from ?? context.pos;
    const typed = word?.text ?? '';
    // As one types: a name (not a number), or right after a `.`.
    const shows =
      context.explicit ||
      (typed === '' ? context.state.sliceDoc(from - 1, from) === '.' : !/^\p{N}/u.test(typed));
    if (!shows) return null;
    const line = context.state.doc.lineAt(context.pos);
    const at = { line: line.number - 1, column: context.pos - line.from };
    const list = await ask(context.state.doc.toString(), at, only);
    if (!list || context.aborted) return null;
    return {
      from,
      options: list.items.map((item) => {
        const detail = item.description ?? item.detail;
        const completion: Completion = {
          label: item.label,
          ...(detail === undefined ? {} : { detail }),
          ...(item.kind === undefined ? {} : { type: item.kind }),
          ...(item.sortText === undefined ? {} : { sortText: item.sortText }),
          // One that can't be had is left out.
          info: () => describe(item, resolve, context.state, link).catch(() => null),
          apply: (view, _, start, end) => {
            apply(view, item, completion, start, end, resolve);
          },
        };
        return completion;
      }),
      // An incomplete list is asked for again as one types; a complete one is filtered.
      ...(list.incomplete ? {} : { validFor: STILL_WORD }),
    };
  };
}

/** What draws a completion's kind (`CompletionItem.kind`); undefined for one with no icon. */
export type CompletionIcon = (kind: string | undefined) => Node | undefined;

/** Completion, from `ask`: the list as one types (`completionKeys` has the keys). */
export function completions(
  ask: AskCompletions,
  resolve: ResolveCompletion | undefined,
  link: OpenLink | undefined,
  icon: CompletionIcon = () => undefined,
): Extension {
  return [
    autocompletion({
      override: [source(ask, resolve, link)],
      defaultKeymap: false,
      // CodeMirror's are glyphs of the font, and none for some kinds.
      icons: false,
      addToOptions: [
        {
          // Before the label. One with no icon keeps its place, for the names to line up.
          position: 20,
          render: ({ type }) => {
            const place = document.createElement('span');
            place.className = 'cerebro-completionKind';
            const drawn = icon(type);
            if (drawn) place.append(drawn);
            return place;
          },
        },
      ],
    }),
    waiting,
  ];
}

/** The keys that open the list, and those that move in it and choose from it, as IntelliJ's. */
export function completionKeys(
  keys: readonly string[],
  matchingKeys: readonly string[],
): Extension {
  const complete = actionKeys('complete', keys, startCompletion);
  const smart = actionKeys('completeMatching', matchingKeys, startMatching);
  return Prec.highest([
    complete.action,
    smart.action,
    keymap.of([
      ...complete.bindings,
      ...smart.bindings,
      {
        key: 'Escape',
        run: (view: EditorView) => {
          // One being asked, or kept disabled once what's typed doesn't fit it (`add(`), is dropped
          // too; but the key goes on to the next (Parameter Info) unless a list showed.
          const showing = currentCompletions(view.state).length > 0;
          closeCompletion(view);
          return showing;
        },
      },
      { key: 'ArrowDown', run: moveCompletionSelection(true) },
      { key: 'ArrowUp', run: moveCompletionSelection(false) },
      { key: 'PageDown', run: moveCompletionSelection(true, 'page') },
      { key: 'PageUp', run: moveCompletionSelection(false, 'page') },
      { key: 'Enter', run: acceptCompletion },
      { key: 'Tab', run: acceptReplacing },
    ]),
  ]);
}
