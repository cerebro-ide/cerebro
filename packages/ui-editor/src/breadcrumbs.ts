// IntelliJ's breadcrumbs: a bar under the text, or above it, with the symbols the caret is in, from
// the outermost (WebStorm's documentation, "Breadcrumbs"). A click goes to one; under the pointer, its
// text is highlighted. The bar is there once the file's symbols are known, empty while the caret is in
// none, so that the text doesn't move.

import {
  EditorSelection,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from '@codemirror/state';
import { EditorView, layer, RectangleMarker, showPanel, type Panel } from '@codemirror/view';
import { JUMP } from './leaves.js';
import { scopesOf, type Scope } from './scopes.js';

/** Where the bar goes. */
export type BreadcrumbsPlace = 'top' | 'bottom';

/** The symbols the caret is in, from the outermost. */
function around(state: EditorState): Scope[] {
  const { head } = state.selection.main;
  return scopesOf(state).filter((scope) => scope.from <= head && head <= scope.to);
}

const setPointed = StateEffect.define<Scope | undefined>();

/** The symbol whose crumb the pointer is on; none once the caret moves or the text changes. */
const pointedField = StateField.define<Scope | undefined>({
  create: () => undefined,
  update(pointed, tr) {
    for (const effect of tr.effects) if (effect.is(setPointed)) return effect.value;
    return tr.docChanged || tr.selection ? undefined : pointed;
  },
});

/** Behind its text, under the selection's. */
const pointedLayer = layer({
  above: false,
  class: 'cerebro-pointedLayer',
  update: (update) =>
    update.viewportChanged ||
    update.geometryChanged ||
    update.startState.field(pointedField) !== update.state.field(pointedField),
  markers: (view) => {
    const pointed = view.state.field(pointedField);
    return pointed
      ? RectangleMarker.forRange(
          view,
          'cerebro-pointed',
          EditorSelection.range(pointed.from, pointed.to),
        )
      : [];
  },
});

function bar(view: EditorView, place: BreadcrumbsPlace): Panel {
  const dom = document.createElement('div');
  dom.className = `cerebro-breadcrumbs cerebro-breadcrumbs--${place}`;
  dom.setAttribute('role', 'navigation');
  dom.setAttribute('aria-label', 'Breadcrumbs');
  let drawn = '';

  const draw = () => {
    const { state } = view;
    dom.hidden = scopesOf(state).length === 0;
    const scopes = around(state);
    // The symbol's first line, which its name alone doesn't tell (a claim: IntelliJ's says more).
    const crumbs = scopes.map(({ name, at }) => ({
      name,
      title: state.doc.lineAt(at).text.trim(),
    }));
    // Drawn again only as they change, so that a click finds what was pressed.
    const now = JSON.stringify(crumbs);
    if (now === drawn) return;
    drawn = now;
    dom.replaceChildren(
      ...crumbs.map(({ name, title }, index) => {
        const crumb = document.createElement('span');
        crumb.className = 'cerebro-breadcrumbs__crumb';
        crumb.textContent = name;
        crumb.title = title;
        crumb.addEventListener('click', () => {
          const { at } = around(view.state)[index] as Scope;
          view.dispatch({
            selection: { anchor: at },
            scrollIntoView: true,
            // A place left, for Back.
            userEvent: JUMP,
          });
          view.focus();
        });
        crumb.addEventListener('mouseenter', () => {
          view.dispatch({ effects: setPointed.of(around(view.state)[index]) });
        });
        crumb.addEventListener('mouseleave', () => {
          view.dispatch({ effects: setPointed.of(undefined) });
        });
        return crumb;
      }),
    );
  };
  // A press keeps the focus where it is until the click.
  dom.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  draw();
  return { dom, top: place === 'top', update: draw };
}

/** The symbols (`fileScopes`) the caret is in, in a bar at `place`. */
export function breadcrumbs(place: BreadcrumbsPlace): Extension {
  return [pointedField, pointedLayer, showPanel.of((view) => bar(view, place))];
}
