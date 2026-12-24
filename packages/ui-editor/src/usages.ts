// What the editor shows of the symbols in it, from what's given (a language server, in the app), as
// IntelliJ's:
//
// - **Usages at the caret:** where the symbol at the caret is in the file, each place behind the
//   text: written apart from read. The symbol's, not the word's: another variable of the same name,
//   in another function, isn't one (the language server tells them apart). Each is marked on the
//   error stripe too (`stripe.ts`), as IntelliJ's.
// - **Usages kept** (Highlight Usages in File): a symbol's, shown as the caret moves on, F3 going
//   from one to the next.
// - **A link under the pointer** with Ctrl or Cmd held: the word under it, when it has a
//   definition, in the link colour and underlined, as Ctrl+click goes there; a web address too.

import {
  EditorSelection,
  StateEffect,
  StateField,
  type EditorState,
  type Text,
  type Extension,
  type Transaction,
} from '@codemirror/state';
import { searchPanelOpen } from '@codemirror/search';
import { symbolAt } from './style-name.js';
import { addressAt } from './web-links.js';
import { errorStripe, lineTooltip, stripeMarks, type StripeMark } from './stripe.js';
import {
  Decoration,
  EditorView,
  layer,
  RectangleMarker,
  ViewPlugin,
  type Command,
  type DecorationSet,
  type Rect,
  type ViewUpdate,
} from '@codemirror/view';

/** A place in a file, zero-based. */
export interface Place {
  line: number;
  column: number;
}

/** Where a symbol is in its file: read, or written. */
export interface Usage {
  from: Place;
  to: Place;
  write: boolean;
}

/** Asks where the symbol at a place is in the file; nothing when there's none, or no answer. */
export type AskUsages = (at: Place) => Promise<readonly Usage[] | null | undefined>;

/** Asks whether the word at a place has a definition to go to. */
export type AskDefinition = (word: string, at: Place) => Promise<boolean>;

/** How long the caret stays before its symbol's usages are asked for, in ms (a claim: unnoticed). */
export const USAGES_AFTER = 100;

/** A place as a position in the editor's text, kept within its line and the text. */
function positionOf(state: EditorState, place: Place): number {
  if (place.line >= state.doc.lines) return state.doc.length;
  const line = state.doc.line(place.line + 1);
  return Math.min(line.from + place.column, line.to);
}

/** A position as a place: a line and a column, zero-based. */
export const placeAt = (state: EditorState, pos: number): Place => placeIn(state.doc, pos);

/** Where an offset is in a text. */
export function placeIn(text: Text, pos: number): Place {
  const line = text.lineAt(pos);
  return { line: line.number - 1, column: pos - line.from };
}

/** A usage where it is in the text. */
interface Shown {
  from: number;
  to: number;
  write: boolean;
}

const setUsages = StateEffect.define<readonly Shown[]>();

const moved = (usages: readonly Shown[], tr: Transaction): readonly Shown[] =>
  usages.map((u) => ({
    from: tr.changes.mapPos(u.from, 1),
    to: tr.changes.mapPos(u.to, -1),
    write: u.write,
  }));

/** The usages of the symbol at the caret, moved along with edits. */
const atCaret = StateField.define<readonly Shown[]>({
  create: () => [],
  update(usages, tr) {
    for (const effect of tr.effects) if (effect.is(setUsages)) return effect.value;
    return tr.docChanged ? moved(usages, tr) : usages;
  },
});

const setPinned = StateEffect.define<readonly (readonly Shown[])[]>();

/** Highlight Usages in File's: each symbol's usages, kept until it's run on one again, or Escape. */
const pinned = StateField.define<readonly (readonly Shown[])[]>({
  create: () => [],
  update(symbols, tr) {
    for (const effect of tr.effects) if (effect.is(setPinned)) return effect.value;
    return tr.docChanged ? symbols.map((usages) => moved(usages, tr)) : symbols;
  },
});

const together = (state: EditorState): readonly Shown[] => {
  const kept = state.field(pinned).flat();
  const starts = new Set(kept.map(({ from }) => from));
  return [...kept, ...state.field(atCaret).filter(({ from }) => !starts.has(from))];
};

/** The usages shown: those kept, and the caret's that aren't among them. */
const usagesField = StateField.define<readonly Shown[]>({
  create: together,
  update: (usages, { startState, state }) =>
    startState.field(pinned) === state.field(pinned) &&
    startState.field(atCaret) === state.field(atCaret)
      ? usages
      : together(state),
});

/** The usages' marks on the error stripe, made once for each set of usages shown. */
const usageMarks = new WeakMap<readonly Shown[], StripeMark[]>();
const stripe = stripeMarks.of((state) => {
  const usages = state.field(usagesField);
  let marks = usageMarks.get(usages);
  if (!marks) {
    marks = usages.map((u) => ({
      from: u.from,
      to: u.to,
      className: u.write ? 'cerebro-usageMark cerebro-usageMark--write' : 'cerebro-usageMark',
      tooltip: lineTooltip(state, u.from),
    }));
    usageMarks.set(usages, marks);
  }
  return marks;
});

const inText = (state: EditorState, found: readonly Usage[]): readonly Shown[] =>
  found.map((u) => ({
    from: positionOf(state, u.from),
    to: positionOf(state, u.to),
    write: u.write,
  }));

/** Everywhere a text is, as it's written; `whole`: not within a longer word. */
function textsIn(state: EditorState, text: string, whole: boolean): readonly Shown[] {
  const all = state.doc.toString();
  const found: Shown[] = [];
  for (let from = all.indexOf(text); from >= 0; from = all.indexOf(text, from + text.length)) {
    const to = from + text.length;
    const word = whole ? state.wordAt(from) : undefined;
    if (!word || (word.from === from && word.to === to)) found.push({ from, to, write: false });
  }
  return found;
}

/**
 * Highlight Usages in File, as IntelliJ's: the usages of the symbol at the caret kept as it moves
 * on, beside others' kept before; on one of them, they're let go. Of the text selected, everywhere
 * it is; of a word `ask` says nothing of (a language with no server), everywhere the word is.
 */
export const highlightingUsages =
  (ask: AskUsages | undefined): Command =>
  (view) => {
    const { state } = view;
    const { head, from, to, empty } = state.selection.main;
    const symbols = state.field(pinned);
    const there = symbols.filter((usages) => usages.some((u) => u.from <= head && head <= u.to));
    if (there.length > 0) {
      view.dispatch({ effects: setPinned.of(symbols.filter((one) => !there.includes(one))) });
      return true;
    }
    const keep = (usages: readonly Shown[]) => {
      view.dispatch({ effects: setPinned.of([...view.state.field(pinned), usages]) });
    };
    if (!empty) {
      keep(textsIn(state, state.sliceDoc(from, to), false));
      return true;
    }
    const word = state.wordAt(head);
    if (!word) return false;
    void (ask?.(placeAt(state, head)) ?? Promise.resolve(undefined)).then((found) => {
      // Edited since: the places are another text's.
      if (view.state.doc !== state.doc) return;
      keep(
        found?.length
          ? inText(state, found)
          : textsIn(state, state.sliceDoc(word.from, word.to), true),
      );
    });
    return true;
  };

/** F3 and Shift+F3 while usages are kept: the caret to the next or the previous, round the ends. */
export const goingToUsage =
  (forward: boolean): Command =>
  (view) => {
    const starts = [...new Set(view.state.field(pinned).flatMap((all) => all.map((u) => u.from)))];
    // The find bar's while it's open.
    if (starts.length === 0 || searchPanelOpen(view.state)) return false;
    starts.sort((a, b) => a - b);
    const { head } = view.state.selection.main;
    const to = forward
      ? (starts.find((start) => start > head) ?? starts[0])
      : (starts.findLast((start) => start < head) ?? starts.at(-1));
    view.dispatch({ selection: { anchor: to as number }, scrollIntoView: true });
    return true;
  };

/** The words at these places kept as usages are, until Escape, in place of any kept before. */
export function keepPlaces(view: EditorView, places: readonly Place[]): void {
  const { state } = view;
  const shown = places.map((place) => {
    const from = positionOf(state, place);
    return { from, to: state.wordAt(from)?.to ?? from, write: false };
  });
  view.dispatch({ effects: setPinned.of([shown]) });
}

/** Escape: lets go of the usages kept. */
export const forgetUsages: Command = (view) => {
  if (view.state.field(pinned).length === 0) return false;
  view.dispatch({ effects: setPinned.of([]) });
  return true;
};

/**
 * The usages of the symbol at the caret, asked of `ask` once the caret stays, and those kept, drawn as a layer
 * beneath the selection's, so a selection over one shows.
 */
export function usageHighlights(ask: AskUsages | undefined, after = USAGES_AFTER): Extension {
  const asker = (ask: AskUsages) =>
    ViewPlugin.define((view) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const schedule = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const { state } = view;
          const head = state.selection.main.head;
          void ask(placeAt(state, head)).then((found) => {
            // Moved or edited since: a later question answers.
            if (view.state.doc !== state.doc || view.state.selection.main.head !== head) return;
            view.dispatch({ effects: setUsages.of(inText(state, found ?? [])) });
          });
        }, after);
      };
      schedule();
      return {
        update(update: ViewUpdate) {
          if (update.docChanged || update.selectionSet) schedule();
        },
        destroy() {
          clearTimeout(timer);
        },
      };
    });
  return [
    atCaret,
    pinned,
    usagesField,
    ask ? asker(ask) : [],
    stripe,
    errorStripe,
    layer({
      above: false,
      class: 'cerebro-usageLayer',
      update: (update) =>
        update.docChanged ||
        update.viewportChanged ||
        update.geometryChanged ||
        update.startState.field(usagesField) !== update.state.field(usagesField),
      markers: (view) =>
        view.state
          .field(usagesField)
          .flatMap((u) =>
            RectangleMarker.forRange(
              view,
              u.write ? 'cerebro-usage cerebro-usage--write' : 'cerebro-usage',
              EditorSelection.range(u.from, u.to),
            ),
          ),
    }),
  ];
}

const setLink = StateEffect.define<{ from: number; to: number } | undefined>();

/** The word shown as a link, if one is. */
const linkField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(link, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setLink)) {
        return effect.value
          ? Decoration.set(linkMark.range(effect.value.from, effect.value.to))
          : Decoration.none;
      }
    }
    return tr.docChanged ? Decoration.none : link;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const linkMark = Decoration.mark({ class: 'cerebro-link' });

const MODIFIER_KEYS = ['Control', 'Alt', 'Shift', 'Meta'];

/** Whether the modifiers held are a link's: Go to Declaration's click's. */
export type Linking = (event: MouseEvent | KeyboardEvent) => boolean;

/** Where the pointer is, in the window. */
export interface Pointer {
  x: number;
  y: number;
}

/**
 * Follows the pointer over the editor: `check` where it is while the modifiers held are
 * `linking`'s, `clear` once they aren't or it has left. Returns what stops it.
 */
export function followLinks(
  view: EditorView,
  linking: Linking,
  check: (at: Pointer) => void,
  clear: () => void,
): () => void {
  /** Where the pointer was last, over the editor. */
  let pointer: Pointer | undefined;
  const onMove = (event: MouseEvent) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (linking(event)) check(pointer);
    else clear();
  };
  const onLeave = () => {
    pointer = undefined;
    clear();
  };
  // A modifier pressed or let go: the modifiers held then are the link's, or not.
  const onKey = (event: KeyboardEvent) => {
    if (!MODIFIER_KEYS.includes(event.key)) return;
    if (pointer && linking(event)) check(pointer);
    else clear();
  };
  view.dom.addEventListener('mousemove', onMove);
  view.dom.addEventListener('mouseleave', onLeave);
  // The keys may be pressed with the focus elsewhere, the pointer over the editor.
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);
  window.addEventListener('blur', onLeave);
  return () => {
    view.dom.removeEventListener('mousemove', onMove);
    view.dom.removeEventListener('mouseleave', onLeave);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('keyup', onKey);
    window.removeEventListener('blur', onLeave);
  };
}

/**
 * Shows the word under the pointer as a link while the modifiers held are `linking`'s (Go to
 * Declaration's click's), when `can` says it has a definition; the web address there, where one
 * opens (`addresses`).
 */
export function definitionLinks(
  can: AskDefinition,
  linking: Linking,
  addresses = false,
): Extension {
  const linker = ViewPlugin.define((view) => {
    /** The word asked about last, or shown: a new one is asked about again. */
    let asked: { from: number; to: number } | undefined;
    const clear = () => {
      asked = undefined;
      if (view.state.field(linkField).size) view.dispatch({ effects: setLink.of(undefined) });
    };
    /** Whether the pointer is over a part of the text, which may be on several rows, wrapped. */
    const over = (at: Pointer, range: { from: number; to: number }) => {
      const start = view.coordsAtPos(range.from, 1) as Rect;
      const end = view.coordsAtPos(range.to, -1) as Rect;
      return (at.y >= start.bottom || at.x >= start.left) && (at.y < end.top || at.x <= end.right);
    };
    /** The address or the word under the pointer: over it, not beside it at its line's end. */
    const wordUnder = (at: Pointer) => {
      // The nearest place: then whether the pointer is over what's there.
      const pos = view.posAtCoords(at, false);
      const address = addresses ? addressAt(view.state, pos) : undefined;
      const range = address ?? symbolAt(view.state, pos);
      if (!range || !over(at, range)) return undefined;
      return { from: range.from, to: range.to, address: address !== undefined };
    };
    const check = (at: Pointer) => {
      const range = wordUnder(at);
      if (!range) {
        clear();
        return;
      }
      if (asked?.from === range.from && asked.to === range.to) return;
      clear();
      const word = { from: range.from, to: range.to };
      asked = word;
      if (range.address) {
        view.dispatch({ effects: setLink.of(word) });
        return;
      }
      const { doc } = view.state;
      void can(view.state.sliceDoc(word.from, word.to), placeAt(view.state, word.from)).then(
        (yes) => {
          // Moved on, let go or edited since.
          if (asked !== word || view.state.doc !== doc) return;
          if (yes) view.dispatch({ effects: setLink.of(word) });
        },
      );
    };
    return { destroy: followLinks(view, linking, check, clear) };
  });
  return [linkField, linker];
}
