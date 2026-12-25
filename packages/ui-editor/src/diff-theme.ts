// The diff's colours, as the diff viewer and the editor show them (the editor on hovering an
// annotation, as IntelliJ's Show Diff On Hover): from the theme's variables.

import { EditorView } from '@codemirror/view';
import type { Kind } from './compare.js';
import { variable } from './variable.js';

/** The ignored colour of a modified change's lines: IntelliJ mixes its colour 40% into the text's. */
const lighter = (kind: Kind) =>
  `color-mix(in srgb, ${variable(`diff-${kind}`)} 40%, ${variable('background')})`;

type StyleSpec = Parameters<typeof EditorView.theme>[0][string];

/** The changes' colours, from the theme's variables. */
export const diffTheme = EditorView.theme({
  ...Object.fromEntries<StyleSpec>(
    (['inserted', 'deleted', 'modified'] as const).flatMap((kind): [string, StyleSpec][] => [
      [`.cm-diff-${kind}`, { backgroundColor: variable(`diff-${kind}`) }],
      [`.cm-diff-${kind}.cm-diff-words`, { backgroundColor: lighter(kind) }],
      [`.cm-diff-word-${kind}`, { backgroundColor: variable(`diff-${kind}`) }],
      // The number in the caret line's colour: the others' can't be read on it (1.04 to 1, measured).
      [
        `.cm-gutterElement.cm-diff-gutter-${kind}`,
        {
          backgroundColor: variable(`diff-${kind}`),
          color: variable('editor-line-number-active'),
        },
      ],
      // Where a change has no lines on this side: a line in its colour where they'd be.
      [`.cm-diff-before-${kind}`, { boxShadow: `inset 0 1px 0 ${variable(`diff-${kind}`)}` }],
      [`.cm-diff-after-${kind}`, { boxShadow: `inset 0 -1px 0 ${variable(`diff-${kind}`)}` }],
    ]),
  ),
  // Of a change partly in the commit, the lines that aren't.
  '.cm-diff-leftOut': { opacity: '0.5' },
  '.cerebro-commitChecks .cm-gutterElement': { display: 'flex', alignItems: 'center' },
  '.cerebro-commitCheck': { width: '13px', height: '13px', margin: '0 3px', cursor: 'pointer' },
  '.cm-diff-fold': {
    backgroundColor: variable('diff-separator'),
    // The names of what it's in.
    color: variable('text-muted'),
    paddingLeft: '6px',
    whiteSpace: 'pre',
    cursor: 'pointer',
  },
  ...Object.fromEntries(
    (['inserted', 'deleted'] as const).map((kind) => [
      `.cm-diff-spacer-${kind}`,
      { backgroundColor: `color-mix(in srgb, ${variable(`diff-${kind}`)} 78%, transparent)` },
    ]),
  ),
});
