// The documentation of a symbol, as IntelliJ's Quick Documentation: what it is (its definition,
// highlighted as code) and what its comments say, from what's given (a language server, in the
// app). It shows with the pointer resting on the symbol (IntelliJ's "Show quick documentation on
// hover"), beside a problem's message there, and for the symbol at the caret on its keys (Ctrl+Q).
// It's Markdown, as servers send it, drawn as DOM nodes (markdown.ts): HTML in it shows as text.

import { highlightingFor } from '@codemirror/language';
import { StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import {
  closeHoverTooltips,
  EditorView,
  hoverTooltip,
  keymap,
  showTooltip,
  type Command,
  type Tooltip,
} from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import type { Highlighter } from '@lezer/highlight';
import { parser } from '@lezer/markdown';
import { drawMarkdown, type MarkdownStyle } from './markdown.js';
import type { Place } from './usages.js';
import { actionKeys } from './actions.js';
import { stepButton } from './step-button.js';

/** What a symbol is and what its comments say, as Markdown. */
export interface Documentation {
  text: string;
}

/** Asks for the documentation of the symbol at a place; nothing for none. */
export type AskDocumentation = (at: Place) => Promise<Documentation | null | undefined>;

/**
 * Opens a link's address, as a press on it asks; without it, links don't open. A symbol's link
 * (JSDoc's `{@link}`) can answer with that symbol's documentation instead, shown in its place, as
 * IntelliJ's follows a link to an element (`DocumentationBrowser.handleLinkRequest`).
 */
export type OpenLink = (address: string) => Promise<Documentation | null | undefined> | undefined;

/** A page of the documentation: its text, and how far down it was scrolled when left. */
interface Page {
  text: string;
  top: number;
}

/**
 * Documentation as IntelliJ shows it: a definition it starts with set apart above the rest, as
 * code; the rest as Markdown. Once a link in it was followed, Back and Forward go through the
 * pages, as IntelliJ's popup's do.
 */
export function documentationView(
  markdown: string,
  highlighter: Highlighter,
  link?: OpenLink,
): HTMLElement {
  const dom = document.createElement('div');
  dom.className = 'cerebro-doc';
  const pages: Page[] = [{ text: markdown, top: 0 }];
  let at = 0;
  /** Shows the page at `index`, scrolled as it was left. */
  const go = (index: number) => {
    (pages[at] as Page).top = dom.scrollTop;
    at = index;
    const page = pages[at] as Page;
    draw(page.text);
    dom.scrollTop = page.top;
  };
  /** Back and Forward, off where there's nothing that way. */
  const history = () => {
    const bar = document.createElement('div');
    bar.className = 'cerebro-doc__history';
    const back = stepButton('Back', () => {
      go(at - 1);
    });
    back.disabled = at === 0;
    const forward = stepButton('Forward', () => {
      go(at + 1);
    });
    forward.disabled = at === pages.length - 1;
    bar.append(back, forward);
    return bar;
  };
  const draw = (text: string) => {
    dom.replaceChildren(...(pages.length > 1 ? [history()] : []));
    const tree = parser.parse(text);
    const blocks: SyntaxNode[] = [];
    for (let child = tree.topNode.firstChild; child; child = child.nextSibling) blocks.push(child);
    const first = blocks[0];
    if (first?.name === 'FencedCode') {
      const definition = document.createElement('div');
      definition.className = 'cerebro-doc__definition';
      drawMarkdown(first, text, definition, style);
      dom.append(definition);
      blocks.shift();
      // A rule after it (basedpyright's) would set it apart twice.
      if (blocks[0]?.name === 'HorizontalRule') blocks.shift();
    }
    if (blocks.length > 0) {
      const content = document.createElement('div');
      content.className = 'cerebro-doc__content';
      for (const block of blocks) drawMarkdown(block, text, content, style);
      dom.append(content);
    }
  };
  // A symbol's documentation in place of this one, as IntelliJ's next page; none if another page
  // shows by the time it's had.
  const follow = (open: OpenLink) => (address: string) => {
    const from = pages[at];
    void open(address)?.then((found) => {
      if (!found || pages[at] !== from) return;
      pages.splice(at + 1, pages.length, { text: found.text, top: 0 });
      go(at + 1);
    });
  };
  const style: MarkdownStyle = {
    highlighter,
    headings: false,
    ...(link ? { link: follow(link) } : {}),
  };
  draw(markdown);
  return dom;
}

/** An editor's own colours, for documentation shown in it. */
export const highlighterOf = (state: EditorState): Highlighter => ({
  style: (tags) => highlightingFor(state, tags),
});

/** The place of a position in the editor, zero-based. */
export function placeOf(state: EditorState, pos: number): Place {
  const line = state.doc.lineAt(pos);
  return { line: line.number - 1, column: pos - line.from };
}

/** The Quick Documentation shown for the caret's symbol, until the text or the caret changes. */
const show = StateEffect.define<Tooltip | null>();
const shown = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(show)) return effect.value;
    return tr.docChanged || tr.selection ? null : value;
  },
  provide: (field) => showTooltip.from(field),
});

/**
 * Shows the documentation of the symbol at the caret, once it's had, if the caret's still there;
 * with it showing, `pin` shows it in a place of its own, as IntelliJ's keys pressed again.
 */
function quickDocumentation(ask: AskDocumentation, link?: OpenLink, pin?: () => void): Command {
  return (view) => {
    if (pin && view.state.field(shown)) {
      view.dispatch({ effects: show.of(null) });
      pin();
      return true;
    }
    const { state } = view;
    const head = state.selection.main.head;
    const word = state.wordAt(head);
    void ask(placeOf(state, head)).then((found) => {
      if (!found || view.state.doc !== state.doc || view.state.selection.main.head !== head) {
        return;
      }
      // In place of the pointer's, as IntelliJ shows one.
      view.dispatch({
        effects: [
          closeHoverTooltips,
          show.of({
            pos: word?.from ?? head,
            create: (v) => {
              const dom = documentationView(found.text, highlighterOf(v.state), link);
              dom.classList.add('cerebro-quickDoc');
              return { dom };
            },
          }),
        ],
      });
    });
    return true;
  };
}

/** Documentation from `ask`, on the pointer resting on a word (`documentationKeys` has the keys). */
export function documentation(ask: AskDocumentation, link?: OpenLink): Extension {
  return [
    hoverTooltip(
      async (view, pos) => {
        const word = view.state.wordAt(pos);
        // None beside the Quick Documentation.
        if (!word || view.state.field(shown)) return null;
        const found = await ask(placeOf(view.state, pos));
        if (!found) return null;
        return {
          pos: word.from,
          end: word.to,
          create: (v) => ({ dom: documentationView(found.text, highlighterOf(v.state), link) }),
        };
      },
      { hideOnChange: true },
    ),
    shown,
  ];
}

/** The keys that show the caret's symbol's documentation; Escape hides it. */
export function documentationKeys(
  ask: AskDocumentation,
  keys: readonly string[],
  link?: OpenLink,
  pin?: () => void,
): Extension {
  const quick = actionKeys('quickDocumentation', keys, quickDocumentation(ask, link, pin));
  return [
    quick.action,
    keymap.of([
      ...quick.bindings,
      {
        key: 'Escape',
        run: (view: EditorView) => {
          if (!view.state.field(shown)) return false;
          view.dispatch({ effects: show.of(null) });
          return true;
        },
      },
    ]),
  ];
}
