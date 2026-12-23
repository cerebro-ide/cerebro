// IntelliJ's sticky lines: the first lines of the classes and functions the text at the editor's top
// is in, kept there as it scrolls (WebStorm's documentation, "Sticky lines"). A click goes to the
// line. They're drawn inside the scroll area, so the wheel over them scrolls it.
//
// The last one is pushed up by the end of what it's of, rather than going at once (a claim).

import { syntaxTree } from '@codemirror/language';
import { Facet, type Extension } from '@codemirror/state';
import {
  BlockType,
  EditorView,
  ViewPlugin,
  type BlockInfo,
  type PluginValue,
  type Rect,
  type ViewUpdate,
} from '@codemirror/view';
import { highlightTree, type Highlighter } from '@lezer/highlight';
import { JUMP } from './leaves.js';
import { scopesChanged, scopesOf } from './scopes.js';

/** A line kept at the top: its start, the place its symbol's name is at, and how far down it's drawn. */
interface Sticky {
  line: number;
  at: number;
  top: number;
}

/** What drawing them takes: the gutters' sizes, and what else they follow. */
interface Measured {
  rows: Sticky[];
  sizes: { gutter: number; columns: { width: number; after: string }[] };
  beside: number[];
}

/** Where a line's text is, from the text's top, in px: below what's drawn above it (code vision). */
function textOf(view: EditorView, pos: number): { top: number; bottom: number } {
  const block = view.lineBlockAt(pos);
  if (typeof block.type === 'number') return block;
  return block.type.find((part) => part.type === BlockType.Text) as BlockInfo;
}

/** The lines to keep at the top of the text shown from `y` px, `most` of them. */
function stickyAt(view: EditorView, y: number, most: number): Sticky[] {
  const height = view.defaultLineHeight;
  const { doc } = view.state;
  const found: Sticky[] = [];
  let around: { to: number } = { to: doc.length + 1 };
  const first = view.lineBlockAtHeight(y).from;
  const last = view.lineBlockAtHeight(y + most * height).to;
  for (const scope of scopesOf(view.state)) {
    if (found.length === most || scope.from > last) break;
    if (scope.to < first || scope.from >= around.to) continue;
    // All of it in a diff's fold, one block: nothing of it shows.
    if (view.lineBlockAt(scope.at).from === view.lineBlockAt(scope.to).from) continue;
    const line = doc.lineAt(scope.at);
    // On the line of what it's in.
    if (found.at(-1)?.line === line.from) continue;
    const top = found.length * height;
    if (textOf(view, line.from).top >= y + top) continue;
    const end = textOf(view, scope.to).bottom - y;
    if (end <= top) continue;
    found.push({ line: line.from, at: scope.at, top: Math.min(top, end - height) });
    around = scope;
  }
  return found;
}

/** A line's text, highlighted as the editor highlights it. */
function highlighted(view: EditorView, line: number, colours: Highlighter): DocumentFragment {
  const { from, to, text } = view.state.doc.lineAt(line);
  const code = document.createDocumentFragment();
  let done = from;
  highlightTree(
    syntaxTree(view.state),
    colours,
    (start, end, classes) => {
      const part = document.createElement('span');
      part.className = classes;
      part.textContent = text.slice(start - from, end - from);
      code.append(text.slice(done - from, start - from), part);
      done = end;
    },
    from,
    to,
  );
  code.append(text.slice(done - from));
  return code;
}

/** What the line numbers' columns say on a line (from 1), from the left: a unified diff has two. */
export type LineNumbers = (line: number) => readonly string[];

const plugin = (most: number, colours: Highlighter, numbersOf: LineNumbers) =>
  ViewPlugin.define<Lines>((view) => {
    const { scrollDOM } = view;
    const dom = document.createElement('div');
    dom.className = 'cerebro-sticky';
    // The text has them.
    dom.setAttribute('aria-hidden', 'true');
    scrollDOM.prepend(dom);
    let shown: Sticky[] = [];
    let drawn = '';

    const draw = ({ rows, sizes }: Measured) => {
      const height = view.defaultLineHeight;
      const { doc } = view.state;
      dom.replaceChildren(
        ...rows.map((row, index) => {
          const element = document.createElement('div');
          element.className = 'cerebro-sticky__line';
          element.style.top = `${String(row.top)}px`;
          element.style.height = `${String(height)}px`;
          element.style.width = `${String(scrollDOM.clientWidth)}px`;
          // One pushed up goes under the one above.
          element.style.zIndex = String(rows.length - index);
          const gutter = document.createElement('span');
          gutter.className = 'cerebro-sticky__gutter';
          gutter.style.width = `${String(sizes.gutter)}px`;
          const numbers = numbersOf(doc.lineAt(row.line).number);
          sizes.columns.forEach(({ width, after }, column) => {
            const number = document.createElement('span');
            number.className = 'cerebro-sticky__number';
            number.style.width = `${String(width)}px`;
            number.style.paddingRight = after;
            number.textContent = numbers[column] as string;
            gutter.append(number);
          });
          const text = document.createElement('span');
          text.className = 'cerebro-sticky__text';
          const code = document.createElement('span');
          code.className = 'cerebro-sticky__code';
          code.style.tabSize = String(view.state.tabSize);
          code.style.transform = `translateX(${String(-scrollDOM.scrollLeft)}px)`;
          code.append(highlighted(view, row.line, colours));
          text.append(code);
          element.append(gutter, text);
          element.addEventListener('click', () => {
            // What's scrolled to is the text, lower in its line than the line's top.
            const text = view.coordsAtPos(view.viewport.from) as Rect;
            const above = (height - (text.bottom - text.top)) / 2;
            view.dispatch({
              selection: { anchor: row.at },
              // A place left, for Back.
              userEvent: JUMP,
              // Below those above it, which stay.
              effects: EditorView.scrollIntoView(row.at, {
                y: 'start',
                yMargin: index * height + above - stickyHeight(view),
              }),
            });
            view.focus();
          });
          return element;
        }),
      );
    };

    const read = (): Measured => {
      // None of either in a diff whose line numbers are turned off.
      const gutters = scrollDOM.querySelector<HTMLElement>('.cm-gutters');
      let done = gutters?.offsetLeft ?? 0;
      const columns = [...scrollDOM.querySelectorAll<HTMLElement>('.cm-lineNumbers')].map((one) => {
        const end = one.offsetLeft + one.offsetWidth;
        const width = end - done;
        done = end;
        const element = one.querySelector('.cm-gutterElement') as HTMLElement;
        return { width, after: getComputedStyle(element).paddingRight };
      });
      return {
        // Half the editor at most, of a low one (a claim).
        rows: stickyAt(
          view,
          scrollDOM.scrollTop - view.documentPadding.top,
          Math.min(most, Math.floor(scrollDOM.clientHeight / 2 / view.defaultLineHeight)),
        ),
        sizes: { gutter: gutters?.offsetWidth ?? 0, columns },
        beside: [scrollDOM.scrollLeft, scrollDOM.clientWidth, view.defaultLineHeight],
      };
    };
    const write = (measured: Measured) => {
      const { rows } = measured;
      shown = rows;
      // Drawn again only as something in them changes, so that a click finds what was pressed.
      const { doc, tabSize } = view.state;
      const now =
        rows.length === 0
          ? ''
          : JSON.stringify([
              measured,
              tabSize,
              syntaxTree(view.state).length,
              rows.map((row) => {
                const { number, text } = doc.lineAt(row.line);
                return [numbersOf(number), text];
              }),
            ]);
      if (now === drawn) return;
      drawn = now;
      draw(measured);
    };
    const again = () => {
      view.requestMeasure({ key: dom, read, write });
    };
    // A press keeps the focus where it is until the click.
    const pressed = (event: MouseEvent) => {
      event.preventDefault();
    };
    dom.addEventListener('mousedown', pressed);
    scrollDOM.addEventListener('scroll', again);
    // As the editor's height changes too, of which CodeMirror tells nothing.
    const sized = new ResizeObserver(again);
    sized.observe(scrollDOM);
    return {
      /** The height they take at the top. */
      height: () => {
        const last = shown.at(-1);
        return last ? last.top + view.defaultLineHeight : 0;
      },
      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          update.geometryChanged ||
          update.viewportChanged ||
          scopesChanged(update.startState, update.state) ||
          syntaxTree(update.startState) !== syntaxTree(update.state)
        ) {
          again();
        }
      },
      destroy() {
        sized.disconnect();
        scrollDOM.removeEventListener('scroll', again);
        dom.remove();
      },
    };
  });

/** What the plugin tells. */
interface Lines extends PluginValue {
  height(): number;
}

/** What tells the height an editor's sticky lines take. */
const heightOf = Facet.define<(view: EditorView) => number, (view: EditorView) => number>({
  combine: ([one]) => one ?? (() => 0),
});

/** The height the sticky lines take at the editor's top, in px; none when there are none. */
export const stickyHeight = (view: EditorView): number => view.state.facet(heightOf)(view);

/**
 * The first lines of the symbols (`fileScopes`) the text at the top is in, `most` at most, kept
 * there, highlighted with `colours` and numbered as `numbers` says. What's scrolled into view goes
 * below them. Nothing with a `most` of 0.
 */
export function stickyLines(
  most: number,
  colours: Highlighter,
  numbers: LineNumbers = (line) => [String(line)],
): Extension {
  if (most === 0) return [];
  const lines = plugin(most, colours, numbers);
  return [
    lines,
    heightOf.of((view) => (view.plugin(lines) as Lines).height()),
    EditorView.scrollMargins.of((view) => ({ top: stickyHeight(view) })),
  ];
}
