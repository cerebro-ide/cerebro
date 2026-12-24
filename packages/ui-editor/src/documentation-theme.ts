// The documentation's look, for the editor's theme (its tooltips) and for a page of its own (the
// Documentation tool window's).

import type { EditorView } from '@codemirror/view';
import { variable } from './variable.js';

export const documentationStyles: Parameters<typeof EditorView.theme>[0] = {
  // Documentation, as IntelliJ's: its definition as code, a line, then what its comments say.
  '.cerebro-doc': {
    maxWidth: '600px',
    maxHeight: '400px',
    overflow: 'auto',
    padding: '8px 12px',
    fontFamily: variable('font'),
    fontSize: variable('font-size'),
    lineHeight: '1.5',
    scrollbarWidth: 'thin',
    scrollbarColor: `${variable('scrollbar')} transparent`,
  },
  // Back and Forward, once a link in it was followed: at its top right, there as it's scrolled,
  // over the room the first part leaves for them.
  '.cerebro-doc__history': {
    position: 'sticky',
    top: '0',
    display: 'flex',
    justifyContent: 'flex-end',
    height: '0',
  },
  '.cerebro-doc__history .cerebro-step': {
    height: '20px',
    backgroundColor: variable('tooltip'),
  },
  '.cerebro-doc__history + div': { paddingRight: '56px' },
  // Nothing after it: nothing to set it apart from.
  '.cerebro-doc__definition:not(:last-child)': {
    paddingBottom: '6px',
    marginBottom: '6px',
    borderBottom: `1px solid ${variable('tooltip-border')}`,
  },
  '.cerebro-doc pre, .cerebro-doc code': { fontFamily: variable('font-mono') },
  '.cerebro-doc pre': { margin: '0', whiteSpace: 'pre-wrap' },
  '.cerebro-doc p, .cerebro-doc ul, .cerebro-doc ol, .cerebro-doc blockquote': {
    margin: '0 0 6px',
  },
  '.cerebro-doc__content > :last-child': { marginBottom: '0' },
  '.cerebro-doc ul, .cerebro-doc ol': { paddingLeft: '20px' },
  '.cerebro-doc hr': {
    border: 'none',
    borderTop: `1px solid ${variable('tooltip-border')}`,
    margin: '6px 0',
  },
  '.cerebro-doc__heading': { fontWeight: '600' },
  '.cerebro-doc__link': { color: variable('editor-link') },
  // A popup's Back and Forward.
  '.cerebro-step': {
    display: 'flex',
    padding: '2px',
    border: 'none',
    borderRadius: '4px',
    background: 'none',
    color: variable('text-muted'),
  },
  '.cerebro-step svg': { fill: 'none', stroke: 'currentColor', strokeWidth: '1.2' },
  '.cerebro-step--filled svg': { fill: 'currentColor', stroke: 'none' },
  '.cerebro-step:enabled:hover': { background: variable('hover') },
  '.cerebro-step:disabled': { opacity: '0.4' },
};
