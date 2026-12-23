import { indentUnit, syntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it, vi } from 'vitest';
import {
  blockComment,
  codeBlockMove,
  extendSelection,
  languageFor,
  lineComment,
  moveStatement,
  selectionSteps,
  startNewLine,
  startNewLineBefore,
  toggleCase,
} from '../src/index.js';
import { parsed } from '../src/parsed.js';

/**
 * `make`'s state with every 20 ms parse in it cut short, as on a busy machine: each look at the
 * clock is 5 ms on. A parse given 200 ms still ends.
 */
function cutShort(make: () => EditorState): EditorState {
  let now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 5));
  try {
    return make();
  } finally {
    clock.mockRestore();
  }
}

/** `marked`, the caret where it has `|`, with only the start of it parsed. */
function opened(marked: string, path = 'a.ts'): EditorState {
  const at = marked.indexOf('|');
  const state = cutShort(() =>
    EditorState.create({
      doc: marked.replace('|', ''),
      selection: EditorSelection.cursor(at),
      extensions: [languageFor(path) ?? [], indentUnit.of('  '), selectionSteps],
    }),
  );
  expect(syntaxTree(state).length).toBeLessThan(state.doc.length);
  return state;
}

describe('a text parsed only in part', () => {
  it('is parsed to its end in the state after it', () => {
    const state = opened('|function f() {\n  return 1;\n}');
    expect(syntaxTree(parsed(state)).length).toBe(state.doc.length);
    expect(syntaxTree(state).length).toBeLessThan(state.doc.length);
  });

  it('is whole to Extend Selection', () => {
    let state = opened('function f() {\n  return g(al|pha);\n}');
    const seen: string[] = [];
    for (let spec = extendSelection(state); spec; spec = extendSelection(state)) {
      state = state.update(spec).state;
      seen.push(state.sliceDoc(state.selection.main.from, state.selection.main.to));
    }
    expect(seen.slice(-2)).toEqual([
      '{\n  return g(alpha);\n}',
      'function f() {\n  return g(alpha);\n}',
    ]);
  });

  it('is whole to the moves to a block’s start and end', () => {
    const state = opened('function f() {\n  return g(al|pha);\n}');
    const end = state.update(codeBlockMove(state, true, false)).state;
    expect(end.selection.main.head).toBe(state.doc.length - 1);
  });

  it('is whole to Toggle Case, which keeps a string’s escapes', () => {
    const state = opened("const a = 1;\nconst b = 'x\\n|y';");
    const selected = state.update({ selection: { anchor: 24, head: 28 } }).state;
    expect(selected.sliceDoc(24, 28)).toBe('x\\ny');
    expect(selected.update(toggleCase(selected) ?? {}).state.doc.line(2).text).toBe(
      "const b = 'X\\nY';",
    );
  });

  it('is whole to the comments: a block one taken away, a script’s in HTML', () => {
    const block = opened('const a = 1;\nconst b = 2; /* o|ne */');
    expect(block.update(blockComment(block) ?? {}).state.doc.line(2).text).toBe(
      'const b = 2;  one ',
    );
    const script = opened('<p>a</p>\n<script>\nlet a;|\n</script>', 'a.html');
    expect(script.update(lineComment(script) ?? {}).state.doc.line(3).text).toBe('// let a;');
  });

  it('is whole to Move Statement, and what it moved is indented', () => {
    const state = opened('a();\nif (b) {\n  c();\n}\n|d();\n');
    const moved = cutShort(() => state.update(moveStatement(state, true) ?? {}).state);
    expect(moved.doc.toString()).toBe('a();\nif (b) {\n  c();\n  d();\n}\n');
  });

  it('is whole to a new line’s indent', () => {
    const after = opened('if (a) {\n  if (b) {|\n  }\n}');
    expect(after.update(startNewLine(after) ?? {}).state.doc.line(3).text).toBe('    ');
    const before = opened('if (a) {\n  if (b) {\n|    c();\n  }\n}');
    expect(before.update(startNewLineBefore(before) ?? {}).state.doc.line(3).text).toBe('    ');
  });
});
