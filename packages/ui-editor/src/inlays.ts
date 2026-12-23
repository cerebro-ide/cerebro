// Inlay hints, as IntelliJ's: what the code leaves out, shown in it from what's given (a language
// server, in the app): a variable's or a function's type, an argument's parameter, an enum member's
// value. They aren't in the text: the caret steps over them, and copying leaves them out.

import { RangeSet, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { asking } from './asking.js';
import { MARKS_AFTER } from './markers.js';

/** What a hint tells: the settings' groups, as WebStorm's (Types, Parameter names, Values). */
export type InlayKind = 'type' | 'parameter' | 'value';

/** A hint: where it goes, from 0, and its words, with the spaces around them. */
export interface Inlay {
  line: number;
  column: number;
  text: string;
  kind: InlayKind;
}

/** Asks for a file's hints, given its text as the editor has it; nothing without an answer. */
export type AskInlays = (text: string) => Promise<readonly Inlay[] | null | undefined>;

class InlayText extends WidgetType {
  constructor(readonly text: string) {
    super();
  }

  override eq(other: InlayText): boolean {
    return this.text === other.text;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cerebro-inlay';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = this.text;
    return span;
  }
}

const setInlays = StateEffect.define<readonly Inlay[]>();

/** The hints drawn, moved along with edits until the next answer. */
const inlaysField = StateField.define<RangeSet<Decoration>>({
  create: () => Decoration.none,
  update(drawn, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setInlays)) continue;
      const { doc } = tr.state;
      return RangeSet.of(
        effect.value.map(({ line, column, text, kind }) =>
          Decoration.widget({
            widget: new InlayText(text),
            // On the side of what it's of, so typing beside that doesn't come between them: a
            // parameter's before its argument, the others after a name.
            side: kind === 'parameter' ? -1 : 1,
          }).range(doc.line(line + 1).from + column),
        ),
        true,
      );
    }
    return drawn.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** The hints `ask` gives, asked as the editor opens and once an edit has settled. */
export function inlayHints(ask: AskInlays, after = MARKS_AFTER): Extension {
  return [
    inlaysField,
    asking(ask, after, (view, found) => {
      view.dispatch({ effects: setInlays.of(found ?? []) });
    }),
  ];
}
