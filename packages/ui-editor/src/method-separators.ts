// IntelliJ's method separators: a line over each function and method, over the comments and decorators
// it has above it, for telling them apart at a glance (WebStorm's documentation, "Editor basics").
// Not over one within another function, nor at the file's first line.

import type { EditorState, Extension } from '@codemirror/state';
import { EditorView, layer, RectangleMarker } from '@codemirror/view';
import { scopesChanged, scopesOf } from './scopes.js';

const KINDS: readonly (string | undefined)[] = ['function', 'method', 'constructor'];

/** A line that belongs to what's below it: a comment's, or a decorator's. */
const ABOVE = /^\s*(?:\/\/|\/\*|\*|#|@)/;

/** The starts of the lines the separators go over. */
function separated(state: EditorState): number[] {
  const found: number[] = [];
  let within = 0;
  for (const { kind, from, to } of scopesOf(state)) {
    if (from < within || !KINDS.includes(kind)) continue;
    within = to;
    let line = state.doc.lineAt(from);
    while (line.number > 1) {
      const above = state.doc.line(line.number - 1);
      if (!ABOVE.test(above.text)) break;
      line = above;
    }
    if (line.number > 1) found.push(line.from);
  }
  return found;
}

export function methodSeparators(): Extension {
  return layer({
    above: false,
    class: 'cerebro-methodSeparators',
    update: (update) =>
      update.docChanged ||
      update.viewportChanged ||
      update.geometryChanged ||
      scopesChanged(update.startState, update.state),
    markers: (view: EditorView) =>
      separated(view.state)
        .filter((pos) => pos >= view.viewport.from && pos <= view.viewport.to)
        .map((pos) => {
          const { offsetLeft, offsetWidth } = view.contentDOM;
          // Over what's drawn above the line too (code vision).
          const top = view.lineBlockAt(pos).top + view.documentPadding.top;
          return new RectangleMarker('cerebro-methodSeparator', offsetLeft, top, offsetWidth, 1);
        }),
  });
}
