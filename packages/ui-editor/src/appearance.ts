// An editor's Appearance, as IntelliJ's View → Active Editor and its diff settings' gear have it
// (`SetEditorSettingsActionGroup`): Show Whitespaces, Show Line Numbers, Show Indent Guides and Soft-Wrap, in its colours
// (WHITESPACES and INDENT_GUIDE, IslandSchemeDark.xml; the light theme's from its schemes).

import { getIndentUnit, indentUnit } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import {
  type BlockInfo,
  BlockType,
  EditorView,
  highlightWhitespace,
  layer,
  RectangleMarker,
} from '@codemirror/view';
import { variable } from './variable.js';

export interface Appearance {
  /** Read reactively. Default: shown, as IntelliJ's. */
  lineNumbers?: () => boolean;
  /** Spaces as dots and tabs as arrows, read reactively. Default: not, as IntelliJ's. */
  whitespace?: () => boolean;
  /** A line at each level of indentation, read reactively. Default: not, as IntelliJ's diffs. */
  indentGuides?: () => boolean;
  /** Long lines wrapped at the editor's edge, read reactively. Default: not, as IntelliJ's. */
  softWrap?: () => boolean;
}

/** How far `text` is indented, in columns, tabs taking the tab size. */
function indentOf(text: string, tabSize: number): number {
  let column = 0;
  for (const char of text) {
    if (char === ' ') column++;
    else if (char === '\t') column += tabSize - (column % tabSize);
    else break;
  }
  return column;
}

/**
 * Lines' indentation for their guides, asked line by line down the page: a blank line's is the
 * lesser of the lines around it, so the guides run on through it, as IntelliJ's do through a
 * block. Each run of blank lines is looked past once.
 */
function guideIndents(view: EditorView): (number: number) => number {
  const { doc, tabSize } = view.state;
  const blank = (n: number) => doc.line(n).text.trim() === '';
  /** The first line not blank from `n` on, by `step`, and its indent: 0 past the text's ends. */
  const nearest = (n: number, step: 1 | -1) => {
    while (n >= 1 && n <= doc.lines && blank(n)) n += step;
    return { line: n, indent: n >= 1 && n <= doc.lines ? indentOf(doc.line(n).text, tabSize) : 0 };
  };
  let above: number | undefined;
  let below: { line: number; indent: number } | undefined;
  return (number) => {
    if (!blank(number)) {
      above = indentOf(doc.line(number).text, tabSize);
      return above;
    }
    above ??= nearest(number, -1).indent;
    if (!below || below.line < number) below = nearest(number, 1);
    return Math.min(above, below.indent);
  };
}

/** A guide along the lines of a block: its column, and its first and last lines with text. */
interface BlockGuide {
  column: number;
  from: number;
  to: number;
}

/**
 * The guide of the innermost block the caret is in: the one its line opens or closes, else the one
 * around it. Looked for no further than `until`, the last line drawn.
 */
function caretGuide(state: EditorState, step: number, until: number): BlockGuide | undefined {
  const { doc, tabSize } = state;
  const at = doc.lineAt(state.selection.main.head).number;
  const blank = (n: number) => doc.line(n).text.trim() === '';
  const indent = (n: number) => indentOf(doc.line(n).text, tabSize);
  /** The next line with text by `way`, from `n` on. */
  const next = (n: number, way: 1 | -1): number | undefined => {
    while (n >= 1 && n <= doc.lines) {
      if (!blank(n)) return n;
      n += way;
    }
    return undefined;
  };
  const above = next(at - 1, -1);
  const below = next(at + 1, 1);
  const around = [below, above].filter((n) => n !== undefined);
  const own = blank(at) ? Math.min(...around.map(indent)) : indent(at);
  // The first of the steps its own indent reaches: where a block it opens or closes has its guide.
  const opened = Math.ceil(own / step) * step;
  const inside = around.find((n) => indent(n) > opened);
  const column = inside === undefined ? (Math.ceil(own / step) - 1) * step : opened;
  if (column < 0) return undefined;
  const ends = ([-1, 1] as const).map((way) => {
    let last = inside ?? at;
    for (let n = next(last, way); n !== undefined && indent(n) > column; n = next(n + way, way)) {
      last = n;
      if (last > until) break;
    }
    return last;
  });
  return { column, from: ends[0] as number, to: ends[1] as number };
}

/**
 * IntelliJ's indent guides: a thin line at each indentation step a line is indented past, from the
 * line's start, every `stepOf` columns apart. Drawn as a layer over the text, so a change's colour
 * doesn't hide them (they're in the indentation alone), and only on a line's first row: wrapped, its
 * next rows start at the edge. `inEditor`, not in a diff: through what's drawn over a line too, and
 * the caret's block's in a colour of its own.
 */
const guides = (stepOf: (state: EditorState) => number, inEditor: boolean): Extension => [
  layer({
    above: true,
    class: 'cm-indentGuides',
    update: (update) =>
      update.docChanged ||
      update.viewportChanged ||
      update.geometryChanged ||
      (inEditor && update.selectionSet) ||
      update.startState.facet(indentUnit) !== update.state.facet(indentUnit),
    markers(view) {
      const line = view.contentDOM.querySelector('.cm-line');
      if (!line) return [];
      const step = stepOf(view.state);
      const width = view.defaultCharacterWidth;
      const scroller = view.scrollDOM.getBoundingClientRect();
      // Where the text starts, against the layer's base (CodeMirror's `getBase`).
      const left =
        line.getBoundingClientRect().left +
        parseFloat(getComputedStyle(line).paddingLeft) -
        scroller.left +
        view.scrollDOM.scrollLeft;
      const top = view.documentTop - scroller.top + view.scrollDOM.scrollTop;
      const indentOfLine = guideIndents(view);
      const last = view.state.doc.lineAt(view.viewport.to).number;
      const caret = inEditor ? caretGuide(view.state, step, last) : undefined;
      const markers: RectangleMarker[] = [];
      for (const whole of view.viewportLineBlocks) {
        // A line with a widget over it (code vision, a diff's room) is several, its text one of them.
        const parts = Array.isArray(whole.type) ? (whole.type as readonly BlockInfo[]) : [whole];
        const block = parts.find((part) => part.type === BlockType.Text);
        // A fold's band, or a widget alone: no text to guide.
        if (!block) continue;
        const from = inEditor ? whole.top : block.top;
        const number = view.state.doc.lineAt(block.from).number;
        const indent = indentOfLine(number);
        for (let column = 0; column < indent; column += step) {
          const ofCaret = column === caret?.column && number >= caret.from && number <= caret.to;
          markers.push(
            new RectangleMarker(
              ofCaret ? 'cm-indentGuide cm-indentGuide--caret' : 'cm-indentGuide',
              left + column * width,
              top + from,
              1,
              block.top - from + Math.min(block.height, view.defaultLineHeight),
            ),
          );
        }
      }
      return markers;
    },
  }),
  EditorView.theme({
    '.cm-indentGuides .cm-indentGuide': { backgroundColor: variable('indent-guide') },
    '.cm-indentGuides .cm-indentGuide--caret': {
      backgroundColor: variable('indent-guide-caret'),
    },
  }),
];

/**
 * A diff's, a tab size apart: it isn't told its files' indents (IntelliJ takes the language's: that
 * the tab size matches it is a claim).
 */
export const indentGuides: Extension = guides((state) => state.tabSize, false);

/** An editor's, its file's indent apart, running on beside the code vision over a line. */
const indentUnitGuides: Extension = guides(getIndentUnit, true);

/** Whitespace in IntelliJ's colour: CodeMirror's dots and arrows are a grey of their own. */
const whitespace: Extension = [
  highlightWhitespace(),
  EditorView.theme({
    '.cm-highlightSpace': {
      background: `radial-gradient(circle at 50% 55%, ${variable('whitespace')} 20%, transparent 0) no-repeat`,
      backgroundSize: '.4em',
      backgroundPosition: 'calc(min(50%, 0px)) center',
    },
    // The arrow as a mask over the colour: a picture's colours can't be the theme's.
    '.cm-highlightTab': {
      backgroundImage: 'none',
      backgroundColor: variable('whitespace'),
      maskImage: `url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="20"><path stroke="%23000" stroke-width="1" fill="none" d="M1 10H196L190 5M190 15L196 10M197 4L197 16"/></svg>')`,
      maskSize: 'auto 100%',
      maskPosition: 'right 90%',
      maskRepeat: 'no-repeat',
    },
  }),
];

/** The line numbers, `numbers`, where they're shown. */
export const numbersShown = (props: Appearance, numbers: Extension): Extension =>
  (props.lineNumbers?.() ?? true) ? numbers : [];

const inText = (props: Appearance, guides: Extension): Extension => [
  props.whitespace?.() ? whitespace : [],
  props.indentGuides?.() ? guides : [],
  props.softWrap?.() ? EditorView.lineWrapping : [],
];

/** What a code editor's appearance asks for, but its line numbers, which have a place in its gutter. */
export const editorAppearance = (props: Appearance): Extension => inText(props, indentUnitGuides);

/** The extensions a diff's appearance asks for; `numbers` are the editor's line numbers. */
export const appearance = (props: Appearance, numbers: Extension): Extension => [
  numbersShown(props, numbers),
  inText(props, indentGuides),
];
