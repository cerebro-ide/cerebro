import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { languageFor, moveStatement } from '../src/index.js';

/** The text after Move Statement, the caret or a selection's ends written `|`; as it was if not moved. */
function moved(path: string, marked: string, up: boolean) {
  const at = [...marked.matchAll(/\|/g)].map((m, i) => m.index - i);
  const state = EditorState.create({
    doc: marked.replaceAll('|', ''),
    selection: EditorSelection.range(at[0] as number, at[1] ?? (at[0] as number)),
    extensions: [languageFor(path) ?? []],
  });
  const spec = moveStatement(state, up);
  if (!spec) return marked;
  const next = state.update(spec).state;
  const text = next.doc.toString();
  const { from, to } = next.selection.main;
  return from === to
    ? `${text.slice(0, from)}|${text.slice(from)}`
    : `${text.slice(0, from)}|${text.slice(from, to)}|${text.slice(to)}`;
}

describe('Move Statement in a style sheet', () => {
  const RULES = '.a {\n  color: red;\n}\n\n@media print {\n  .b {\n    top: 0;\n  }\n}\n';

  it('moves a rule whole past the next, the blank lines between staying', () => {
    const down = '@media print {\n  .b {\n    top: 0;\n  }\n}\n\n|.a {\n  color: red;\n}\n';
    expect(moved('a.css', `|${RULES}`, false)).toBe(down);
    expect(moved('a.css', down, true)).toBe(`|${RULES}`);
    // From its brace too.
    expect(moved('a.css', RULES.replace('}\n\n', '}|\n\n'), false)).toBe(
      down.replace('|', '').replace(/\}\n$/, '}|\n'),
    );
  });

  it('moves a declaration within its rule, not out of it', () => {
    const rule = '.a {\n  top: 0;\n  |left:\n    1px;\n}\n.b {\n}\n';
    const up = '.a {\n  |left:\n    1px;\n  top: 0;\n}\n.b {\n}\n';
    expect(moved('a.css', rule, true)).toBe(up);
    expect(moved('a.css', rule, false)).toBe(rule);
    expect(moved('a.css', up, true)).toBe(up);
  });

  it('moves what a selection touches, and those that share a line, together', () => {
    expect(moved('a.scss', '$a: 1;\n$|b: 2; $c: 3;\n$d|: 4;\n$e: 5;\n', false)).toBe(
      '$a: 1;\n$e: 5;\n$|b: 2; $c: 3;\n$d|: 4;\n',
    );
    expect(moved('a.less', '.a {\n  .b {\n  }\n  .|c {\n  }\n}\n', true)).toBe(
      '.a {\n  .|c {\n  }\n  .b {\n  }\n}\n',
    );
  });

  it('moves nothing past what’s on its block’s own lines', () => {
    const first = '.a { top: 0;\n  |left: 0;\n}\n';
    expect(moved('a.css', first, true)).toBe(first);
    const last = '.a {\n  |top: 0;\n  left: 0; }\n';
    expect(moved('a.css', last, false)).toBe(last);
  });

  it('moves a blank line as a line', () => {
    expect(moved('a.css', '.a {\n}\n|\n.b {\n}\n', true)).toBe('.a {\n|\n}\n.b {\n}\n');
  });

  it('moves lines where there are no statements', () => {
    expect(moved('a.css', '|\n\n', true)).toBe('|\n\n');
    expect(moved('a.css', '.a {\n}\n|}\n', true)).toBe('.a {\n|}\n}\n');
  });
});

describe('Move Statement in Python', () => {
  const CODE =
    'import os\n\n\n@cached\ndef area(r):\n    x = max(\n        r,\n        0,\n    )\n    return x\n\n\ntotal = 1\n';

  it('moves a function whole, with its decorators', () => {
    expect(moved('a.py', CODE.replace('@', '|@'), false)).toBe(
      'import os\n\n\ntotal = 1\n\n\n|@cached\ndef area(r):\n    x = max(\n        r,\n        0,\n    )\n    return x\n',
    );
    expect(moved('a.py', CODE.replace('def', '|def'), true)).toBe(
      '@cached\n|def area(r):\n    x = max(\n        r,\n        0,\n    )\n    return x\n\n\nimport os\n\n\ntotal = 1\n',
    );
  });

  it('moves a statement over several lines whole, within its function', () => {
    const code = CODE.replace('        r,', '        |r,');
    const down =
      'import os\n\n\n@cached\ndef area(r):\n    return x\n    x = max(\n        |r,\n        0,\n    )\n\n\ntotal = 1\n';
    expect(moved('a.py', code, false)).toBe(down);
    expect(moved('a.py', code, true)).toBe(code);
    expect(moved('a.py', down, false)).toBe(down);
  });
});
