// Inlay hints, as IntelliJ's: what the code leaves out, shown in it from what's given (a language
// server, in the app): a variable's or a function's type, an argument's parameter, an enum member's
// value. They aren't in the text: the caret steps over them, and copying leaves them out. A type or a
// parameter named in one is a link to it, with Go to Declaration's click's modifiers held.

import { syntaxTree } from '@codemirror/language';
import {
  RangeSet,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { asking } from './asking.js';
import { MARKS_AFTER } from './markers.js';
import { parsed } from './parsed.js';
import { followLinks, type Linking, type Place } from './usages.js';

/** What a hint tells: the settings' groups, as WebStorm's (Types, Parameter names, Values). */
export type InlayKind = 'type' | 'parameter' | 'value';

/** A name in a hint's words, from and to, and where what it names is. */
export interface InlayLink {
  from: number;
  to: number;
  at: Place & { path: string };
}

/** A hint: where it goes, from 0, and its words, with the spaces around them. */
export interface Inlay {
  line: number;
  column: number;
  text: string;
  kind: InlayKind;
  /** The types and parameters it names, in their order; none when it isn't known. */
  links?: readonly InlayLink[];
}

/** A hint's links: the modifiers they show with, and what a click on one does. */
export interface InlayLinks {
  linking: Linking;
  go: (at: InlayLink['at']) => void;
}

/** A hint, and the function it names a parameter of, where the code calls it by a name. */
interface Shown extends Inlay {
  called?: string | undefined;
}

/** Asks for a file's hints, given its text as the editor has it; nothing without an answer. */
export type AskInlays = (text: string) => Promise<readonly Inlay[] | null | undefined>;

/** The class a link has while it shows as one, a word's with a definition's (`definitionLinks`). */
const LINK = 'cerebro-link';

class InlayText extends WidgetType {
  /** All it's drawn from, to tell it from another. */
  private readonly key: string;

  constructor(
    readonly hint: Shown,
    readonly go: InlayLinks['go'] | undefined,
  ) {
    super();
    this.key = JSON.stringify([hint.text, hint.kind, hint.links, hint.called]);
  }

  override eq(other: InlayText): boolean {
    return this.key === other.key && this.go === other.go;
  }

  /** A press on one is the editor's: the caret goes beside it. */
  override ignoreEvent(): boolean {
    return false;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cerebro-inlay';
    span.setAttribute('aria-hidden', 'true');
    const { text, kind, called, links = [] } = this.hint;
    // Its menu's: which kind to hide, or whose.
    span.dataset['kind'] = kind;
    if (called !== undefined) span.dataset['called'] = called;
    let end = 0;
    for (const link of this.go ? links : []) {
      span.append(text.slice(end, link.from), this.link(link));
      end = link.to;
    }
    span.append(text.slice(end));
    return span;
  }

  private link({ from, to, at }: InlayLink): HTMLElement {
    const link = document.createElement('span');
    link.className = 'cerebro-inlay__link';
    link.textContent = this.hint.text.slice(from, to);
    const shown = () => link.classList.contains(LINK);
    // Shown as a link, the press is its own: not the caret's, nor a mouse shortcut's.
    link.addEventListener('mousedown', (event) => {
      if (event.button !== 0 || !shown()) return;
      event.preventDefault();
      event.stopPropagation();
    });
    link.addEventListener('click', () => {
      if (shown()) (this.go as InlayLinks['go'])(at);
    });
    return link;
  }
}

/** Hints answered, and what a click on a link in one does. */
const setInlays = StateEffect.define<{
  hints: readonly Shown[];
  go: InlayLinks['go'] | undefined;
}>();

/** The hints drawn, moved along with edits until the next answer. */
const inlaysField = StateField.define<RangeSet<Decoration>>({
  create: () => Decoration.none,
  update(drawn, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setInlays)) continue;
      const { doc } = tr.state;
      return RangeSet.of(
        effect.value.hints.map((hint) =>
          Decoration.widget({
            widget: new InlayText(hint, effect.value.go),
            // On the side of what it's of, so typing beside that doesn't come between them: a
            // parameter's before its argument, the others after a name.
            side: hint.kind === 'parameter' ? -1 : 1,
          }).range(doc.line(hint.line + 1).from + hint.column),
        ),
        true,
      );
    }
    return drawn.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Shows the name under the pointer, in a hint, as a link while the modifiers held are a link's. */
const linker = (linking: Linking) =>
  ViewPlugin.define((view) => {
    let shown: Element | null = null;
    const show = (link: Element | null) => {
      if (link === shown) return;
      shown?.classList.remove(LINK);
      link?.classList.add(LINK);
      shown = link;
    };
    const stop = followLinks(
      view,
      linking,
      ({ x, y }) => {
        const over = view.root.elementFromPoint(x, y);
        show(over && over.closest('.cerebro-inlay__link'));
      },
      () => {
        show(null);
      },
    );
    return { destroy: stop };
  });

/** The name of what's called where an argument is: `b` of `a.b(1)`; none for `a()(1)`. */
function calledAt(state: EditorState, argument: number): string | undefined {
  let node = syntaxTree(state).resolveInner(argument, -1);
  // The grammars of the languages with such hints, JavaScript's and Python's, both name it so.
  while (node.name !== 'ArgList') {
    if (!node.parent) return undefined;
    node = node.parent;
  }
  // Within what's put after it: `a<T>(1)`'s types, `a!(1)`'s mark.
  let called = node.prevSibling as SyntaxNode;
  while (/^(Instantiation|Postfix)Expression$/.test(called.name)) {
    called = called.firstChild as SyntaxNode;
  }
  return /[\p{L}\p{N}_$]+$/u.exec(state.sliceDoc(called.from, called.to))?.[0];
}

/** The hints with what each names a parameter of, but those of the functions left out. */
function withCalled(
  state: EditorState,
  hints: readonly Inlay[],
  excluded: ReadonlySet<string>,
): Shown[] {
  const offset = ({ line, column }: Inlay) => state.doc.line(line + 1).from + column;
  const last = Math.max(0, ...hints.filter(({ kind }) => kind === 'parameter').map(offset));
  const whole = last > 0 ? parsed(state, last) : state;
  return hints.flatMap((hint) => {
    if (hint.kind !== 'parameter') return [hint];
    const called = calledAt(whole, offset(hint));
    return called !== undefined && excluded.has(called) ? [] : [{ ...hint, called }];
  });
}

/**
 * The hints `ask` gives, asked as the editor opens and once an edit has settled; what they name,
 * links as `links` says, if given. No parameters' names for a call of a function in `excluded`.
 */
export function inlayHints(
  ask: AskInlays,
  links?: InlayLinks,
  excluded: ReadonlySet<string> = new Set(),
  after = MARKS_AFTER,
): Extension {
  return [
    inlaysField,
    asking(ask, after, (view, found) => {
      const hints = withCalled(view.state, found ?? [], excluded);
      view.dispatch({ effects: setInlays.of({ hints, go: links?.go }) });
    }),
    links ? linker(links.linking) : [],
  ];
}
