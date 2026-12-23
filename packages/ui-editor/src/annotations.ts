// IntelliJ's text annotations in the gutter (`EditorGutterComponentImpl`, `EditorGutterLayout`, read
// from its source): columns of text by each line, before the line numbers as its new UI has them,
// each as wide as its widest text and 5px more, in the UI's font, over each line's background. What
// they say is given (who last changed each line, in the app): asked as the editor opens, and again
// once an edit has settled, of the text as it is. Hovering one shows, on its line, how the line
// changed then, as IntelliJ's Show Diff On Hover (`InlineDiffFromAnnotation`).

import { RangeSet, StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  gutter,
  GutterMarker,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type { LineChange } from './compare.js';
import { diffTheme } from './diff-theme.js';

/** A line's annotation: its columns' texts, in order. */
export interface LineAnnotation {
  texts: readonly string[];
  /** Drawn before its last text. */
  icon?: () => Node;
  /** In the latest's colour: IntelliJ's for a file's last commit, the newest. */
  latest?: boolean;
  /** Its background, a CSS colour. */
  background?: string;
}

/** A text's annotations, by line; null for a line they say nothing of. */
export interface TextAnnotation {
  lines: readonly (LineAnnotation | null)[];
  /** What a line's tooltip says. */
  tooltip: (line: number) => string;
  /** A line's annotation right-clicked: its menu, where the pointer is. */
  menu: (line: number, event: MouseEvent) => void;
  /** A line's annotation clicked, as IntelliJ's (the commit, in the Log, for a blame). */
  click: (line: number) => void;
  /** How a line changed, shown on it while its annotation is hovered; none, nothing. */
  hover?: (line: number) => Promise<LineChange | undefined>;
  /** What's known better in a while, shown in its place then. */
  later?: Promise<TextAnnotation | undefined>;
}

/** Asks for a text's annotations; nothing when there's no answer. */
export type AskAnnotation = (text: string) => Promise<TextAnnotation | undefined>;

/** How long after an edit they're asked for again, in ms (as the gutter markers are). */
export const ANNOTATIONS_AFTER = 500;

/** How long the pointer rests on an annotation before its line's change is asked for: IntelliJ's. */
export const HOVER_AFTER = 100;

/** The gap after each column, in px: IntelliJ's GAP_BETWEEN_ANNOTATIONS. */
const GAP = 5;

/** An icon's width with the gap after it, in px. */
const ICON = 17;

/** A line's annotation as drawn: its texts in columns of the widths given. */
class LineMarker extends GutterMarker {
  constructor(
    readonly line: number,
    readonly annotation: LineAnnotation,
    readonly widths: readonly number[],
    readonly tooltip: (line: number) => string,
  ) {
    super();
  }

  override eq(other: LineMarker): boolean {
    return (
      other.line === this.line &&
      other.annotation === this.annotation &&
      other.widths.join() === this.widths.join()
    );
  }

  override toDOM(): Node {
    const element = document.createElement('span');
    element.className = `cerebro-annotation${this.annotation.latest ? ' cerebro-annotation--latest' : ''}`;
    if (this.annotation.background) element.style.background = this.annotation.background;
    this.widths.forEach((width, i) => {
      const column = document.createElement('span');
      column.className = 'cerebro-annotation__column';
      column.style.width = `${String(width + GAP)}px`;
      const { texts, icon } = this.annotation;
      column.textContent = texts[i] ?? '';
      if (icon && i === texts.length - 1) {
        const drawn = document.createElement('span');
        drawn.className = 'cerebro-annotation__icon';
        drawn.append(icon());
        column.prepend(drawn);
      }
      element.append(column);
    });
    element.title = this.tooltip(this.line);
    return element;
  }
}

interface Shown {
  annotation: TextAnnotation;
  markers: RangeSet<LineMarker>;
  widths: readonly number[];
}

const setAnnotation = StateEffect.define<{ annotation: TextAnnotation; widths: number[] }>();

/** The annotations shown, by line, moved along with edits until the next answer. */
const shownField = StateField.define<Shown | undefined>({
  create: () => undefined,
  update(shown, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setAnnotation)) continue;
      const { annotation, widths } = effect.value;
      const markers = annotation.lines.flatMap((line, i) =>
        line && i < tr.state.doc.lines
          ? [
              new LineMarker(i, line, widths, annotation.tooltip).range(
                tr.state.doc.line(i + 1).from,
              ),
            ]
          : [],
      );
      return { annotation, markers: RangeSet.of(markers), widths };
    }
    if (!shown || !tr.docChanged) return shown;
    // With their lines: text put at a line's start goes before its annotation.
    const moved: Range<LineMarker>[] = [];
    const at = shown.markers.iter();
    while (at.value) {
      moved.push(at.value.range(tr.changes.mapPos(at.from, 1)));
      at.next();
    }
    return { ...shown, markers: RangeSet.of(moved, true) };
  },
});

const setHover = StateEffect.define<DecorationSet>();

/** The hovered annotation's line's change, as the diff viewer marks one; gone with an edit. */
const hoverField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, tr) =>
    tr.effects.reduce(
      (v, e) => (e.is(setHover) ? e.value : v),
      tr.docChanged ? Decoration.none : value,
    ),
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * A line's change, marked: all of it in its kind's colour where it all changed alike; else in
 * the lighter colour, its changed text in the full one, where the line is as it was then (IntelliJ
 * moves the changes onto a line changed since, approximately: they're left out here).
 */
function marked(view: EditorView, line: number, change: LineChange): DecorationSet {
  const { from, text } = view.state.doc.line(line + 1);
  const [only] = change.parts;
  if (change.parts.length === 1 && only?.from === 0 && only.to === change.text.length) {
    return Decoration.set(
      Decoration.line({ class: `cm-diff-line cm-diff-${only.kind}` }).range(from),
    );
  }
  const marks = text === change.text ? change.parts.filter((part) => part.from < part.to) : [];
  return Decoration.set([
    Decoration.line({ class: 'cm-diff-line cm-diff-modified cm-diff-words' }).range(from),
    ...marks.map((part) =>
      Decoration.mark({ class: `cm-diff-word-${part.kind}` }).range(
        from + part.from,
        from + part.to,
      ),
    ),
  ]);
}

/** The annotation hovered: its line, and the question about it under way. */
class Hovered {
  line: number | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly view: EditorView) {}

  /** The pointer's on `line`'s annotation, or none: its change shown once it rests. */
  at(line: number | undefined): void {
    if (line === this.line) return;
    this.clear();
    const hover = this.view.state.field(shownField)?.annotation.hover;
    if (line === undefined || !hover) return;
    this.line = line;
    const { doc } = this.view.state;
    this.timer = setTimeout(() => {
      void hover(line).then((change) => {
        // Moved on, or edited, since.
        if (this.line !== line || this.view.state.doc !== doc || !change) return;
        this.view.dispatch({ effects: setHover.of(marked(this.view, line, change)) });
      });
    }, HOVER_AFTER);
  }

  clear(): void {
    clearTimeout(this.timer);
    this.line = undefined;
    if (this.view.state.field(hoverField).size > 0) {
      this.view.dispatch({ effects: setHover.of(Decoration.none) });
    }
  }
}

const hovering = ViewPlugin.define((view) => {
  const hovered = new Hovered(view);
  return {
    hovered,
    update(update: ViewUpdate) {
      // An edit takes the change off (the field's), and the question asked on.
      if (update.docChanged) hovered.line = undefined;
    },
    destroy() {
      hovered.line = undefined;
    },
  };
});

const hoveredIn = (view: EditorView) => (view.plugin(hovering) as { hovered: Hovered }).hovered;

/** What keeps the gutter as wide as the columns shown. */
const spacerOf = (shown: Shown | undefined) =>
  new LineMarker(-1, { texts: [] }, shown?.widths ?? [], () => '');

/** Each column's width, in px: its widest text's, in the gutter's font. */
function widthsOf(view: EditorView, annotation: TextAnnotation): number[] {
  const context = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
  const sample = view.dom.querySelector('.cerebro-annotations') as Element;
  // Chrome's computed `font` is empty (measured): it's put together.
  const { fontWeight, fontSize, fontFamily } = getComputedStyle(sample);
  context.font = `${fontWeight} ${fontSize} ${fontFamily}`;
  const widths: number[] = [];
  for (const line of annotation.lines) {
    line?.texts.forEach((text, i) => {
      const before = line.icon && i === line.texts.length - 1 ? ICON : 0;
      widths[i] = Math.max(widths[i] ?? 0, before + Math.ceil(context.measureText(text).width));
    });
  }
  return widths;
}

/** The annotations asked of `ask`, in a gutter before the line numbers. */
export function textAnnotations(ask: AskAnnotation, after = ANNOTATIONS_AFTER): Extension {
  const asker = ViewPlugin.define((view) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const request = () => {
      const { doc } = view.state;
      const show = (found: TextAnnotation | undefined) => {
        // Edited since: a later question answers. Closed since: none is shown.
        if (closed || view.state.doc !== doc || !found) return;
        view.dispatch({
          effects: setAnnotation.of({ annotation: found, widths: widthsOf(view, found) }),
        });
        void found.later?.then(show);
      };
      void ask(doc.toString()).then(show);
    };
    request();
    return {
      update(update: ViewUpdate) {
        if (!update.docChanged) return;
        clearTimeout(timer);
        timer = setTimeout(request, after);
      },
      destroy() {
        closed = true;
        clearTimeout(timer);
      },
    };
  });
  return [
    shownField,
    asker,
    hoverField,
    hovering,
    diffTheme,
    gutter({
      class: 'cerebro-annotations',
      markers: (view) => view.state.field(shownField)?.markers ?? RangeSet.empty,
      // As wide as its columns with no annotated line in view: lines changed since, scrolled to.
      initialSpacer: (view) => spacerOf(view.state.field(shownField)),
      updateSpacer: (spacer, update) => {
        const shown = update.state.field(shownField);
        return shown?.widths === update.startState.field(shownField)?.widths
          ? spacer
          : spacerOf(shown);
      },
      domEventHandlers: {
        contextmenu(view, block, event) {
          const line = lineAt(view, block.from);
          if (line === undefined) return false;
          event.preventDefault();
          (view.state.field(shownField) as Shown).annotation.menu(line, event as MouseEvent);
          return true;
        },
        mousemove(view, block) {
          hoveredIn(view).at(lineAt(view, block.from));
          return false;
        },
        mouseleave(view) {
          hoveredIn(view).clear();
          return false;
        },
        // The main button, as IntelliJ acts on a click (`UIUtil.isActionClick`).
        click(view, block, event) {
          const line = lineAt(view, block.from);
          if (line === undefined || (event as MouseEvent).button !== 0) return false;
          (view.state.field(shownField) as Shown).annotation.click(line);
          return true;
        },
      },
    }),
  ];
}

/** The line annotated at a gutter block: found only among the annotations shown. */
function lineAt(view: EditorView, from: number): number | undefined {
  let line: number | undefined;
  view.state.field(shownField)?.markers.between(from, from, (_from, _to, marker) => {
    line = marker.line;
  });
  return line;
}
