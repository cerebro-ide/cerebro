// Documentation in a place of its own, outside an editor (the Documentation tool window's): drawn as
// the editor's tooltips draw it, filling what holds it.

import { onCleanup } from '@cerebro-ide/jsx';
import { effect } from '@cerebro-ide/reactive';
import { codeColours, cssRule } from './colours.js';
import { documentationStyles } from './documentation-theme.js';
import { documentationView, type OpenLink } from './documentation.js';

const PAGE = `
:host { display: block; background: var(--cerebro-background); color: var(--cerebro-text); }
.cerebro-doc {
  box-sizing: border-box;
  max-width: none;
  height: 100%;
  max-height: none;
  user-select: text;
  overflow-wrap: break-word;
}
.cerebro-doc__definition { border-color: var(--cerebro-border); }
.cerebro-doc__history .cerebro-step { background-color: var(--cerebro-background); }
`;

export interface DocumentationPageProps {
  /** The documentation, as Markdown, read reactively: another starts a new history. */
  text: () => string;
  /** Opens a link pressed in it, as the editor's `onLink`. */
  link?: OpenLink;
}

export function DocumentationPage(props: DocumentationPageProps) {
  const container = document.createElement('div');
  container.className = 'cerebro-documentation';
  const shadow = container.attachShadow({ mode: 'open' });
  const { highlighter, rules } = codeColours();
  const sheet = new CSSStyleSheet();
  const styles = Object.entries(documentationStyles).map(([selector, style]) =>
    cssRule(selector, style),
  );
  sheet.replaceSync([...styles, rules, PAGE].join('\n'));
  shadow.adoptedStyleSheets = [sheet];
  const drawing = effect(() => {
    shadow.replaceChildren(documentationView(props.text(), highlighter, props.link));
    return undefined;
  });
  onCleanup(() => {
    drawing.dispose();
  });
  return container;
}
