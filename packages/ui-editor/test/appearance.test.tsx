import '@cerebro-ide/theme/themes.css';
import { EditorState, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { editorAppearance, indentGuides } from '../src/appearance.js';

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
});

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** An editor of `doc` with indent guides, tabs 4 wide, and what else is given. */
async function guides(doc: string, ...extensions: Extension[]) {
  view = new EditorView({
    doc,
    parent: document.body,
    extensions: [EditorState.tabSize.of(4), indentGuides, ...extensions],
  });
  await frame();
  await frame();
  return [...view.dom.querySelectorAll<HTMLElement>('.cm-indentGuides .cm-indentGuide')];
}

describe('indent guides', () => {
  it('draws a line at each step a line is indented past, through blank lines, in the theme’s colour', async () => {
    const found = await guides('function f() {\n    if (a) {\n        b();\n\n    }\n}\n\tc();\n');
    // 0, 1 (if), 2 (b), 1 (blank: the lesser around it), 1 (}), 0, 1 (a tab), 0 (blank at the end).
    expect(found).toHaveLength(6);
    const lefts = found.map((guide) => parseFloat(guide.style.left));
    const width = (view as EditorView).defaultCharacterWidth;
    // The if's, then b()'s two: at the text's start, and a tab's width on.
    expect((lefts[1] as number) - (lefts[0] as number)).toBeCloseTo(0);
    expect((lefts[1] as number) + 4 * width).toBeCloseTo(lefts[2] as number);
    // Where the text starts: the first line's first character.
    const start = (view as EditorView).coordsAtPos(0) as { left: number };
    const base = (view as EditorView).scrollDOM.getBoundingClientRect().left;
    expect((lefts[0] as number) + base).toBeCloseTo(start.left, 0);
    expect(getComputedStyle(found[0] as HTMLElement).backgroundColor).toBe('rgb(50, 52, 56)');
    expect(found[0]?.style.width).toBe('1px');
    // Over the text, so a change's colour doesn't hide them.
    const layer = found[0]?.parentElement as Element;
    const content = (view as EditorView).contentDOM;
    expect(content.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('guides a wrapped line’s first row alone: its next ones start at the edge', async () => {
    const long = `    ${'word '.repeat(200)}`;
    const found = await guides(long, EditorView.lineWrapping);
    expect(found).toHaveLength(1);
    const height = parseFloat(found[0]?.style.height as string);
    expect(height).toBeCloseTo((view as EditorView).defaultLineHeight);
    expect((view as EditorView).contentDOM.getBoundingClientRect().height).toBeGreaterThan(
      3 * height,
    );
  });

  it('takes a blank line’s from the lines around it, or none past the text’s ends', async () => {
    // Blank first: nothing above. Blank last: nothing below.
    expect(await guides('\n    a\n\n\n    b\n')).toHaveLength(4);
  });

  it('leaves a gap at what’s over a line, as a diff’s room; an editor’s run on beside it', async () => {
    class Room extends WidgetType {
      toDOM() {
        const room = document.createElement('div');
        room.style.height = '30px';
        return room;
      }
    }
    const room = StateField.define({
      create: () =>
        Decoration.set(Decoration.widget({ widget: new Room(), block: true, side: -1 }).range(6)),
      update: (value) => value,
      provide: (field) => EditorView.decorations.from(field),
    });
    const heights = (found: HTMLElement[]) => found.map(({ style }) => parseFloat(style.height));
    const doc = '    a\n    b';
    const [first, second] = heights(await guides(doc, room)) as [number, number];
    expect(second).toBeCloseTo(first);
    view?.destroy();
    // An editor's, its file's indent apart: two spaces, as that says, not a tab size.
    view = new EditorView({
      doc,
      parent: document.body,
      extensions: [EditorState.tabSize.of(4), editorAppearance({ indentGuides: () => true }), room],
    });
    await frame();
    await frame();
    const found = [...view.dom.querySelectorAll<HTMLElement>('.cm-indentGuide')];
    expect(found).toHaveLength(4);
    const running = heights(found);
    expect(running[2]).toBeCloseTo((running[0] as number) + 30);
  });

  it('draws none over a fold’s band, or with no lines shown', async () => {
    class Band extends WidgetType {
      toDOM() {
        return document.createElement('div');
      }
    }
    const fold = (from: number, to: number) =>
      StateField.define({
        create: () =>
          Decoration.set(Decoration.replace({ widget: new Band(), block: true }).range(from, to)),
        update: (value) => value,
        provide: (field) => EditorView.decorations.from(field),
      });
    const doc = '    a\n    b\n    c';
    // The first two lines folded: only the third's guide.
    expect(await guides(doc, fold(0, 11))).toHaveLength(1);
    view?.destroy();
    expect(await guides(doc, fold(0, doc.length))).toHaveLength(0);
  });

  it('marks the guide of the block the caret is in, in an editor', async () => {
    const lines = ['f {', '  if {', '    b', '', '    c', '  }', '  d', '}', ''];
    /** The marked guide's column, and its lines, with the caret at the end of a line. */
    const marked = async (doc: string, caret: number) => {
      const editor = (view ??= new EditorView({
        parent: document.body,
        extensions: [
          editorAppearance({ indentGuides: () => true }),
          EditorView.theme({ '&': { maxHeight: '300px' }, '.cm-scroller': { overflow: 'auto' } }),
        ],
      }));
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: doc } });
      editor.dispatch({ selection: { anchor: editor.state.doc.line(caret).to } });
      await frame();
      await frame();
      const [left, top] = [editor.coordsAtPos(0)?.left ?? 0, editor.documentTop];
      const found = [...editor.dom.querySelectorAll('.cm-indentGuide--caret')].map((guide) => {
        const box = guide.getBoundingClientRect();
        return {
          column: Math.round((box.left - left) / editor.defaultCharacterWidth),
          line: editor.state.doc.lineAt(editor.lineBlockAtHeight(box.top - top + 2).from).number,
        };
      });
      return `${[...new Set(found.map(({ column }) => column))].join()}: ${found.map(({ line }) => line).join()}`;
    };
    const at = (caret: number) => marked(lines.join('\n'), caret);
    // The block a line opens or closes, else the one around it.
    expect(await at(1)).toBe('0: 2,3,4,5,6,7');
    expect(await at(2)).toBe('2: 3,4,5');
    expect(await at(4)).toBe('2: 3,4,5');
    expect(await at(6)).toBe('2: 3,4,5');
    expect(await at(7)).toBe('0: 2,3,4,5,6,7');
    // In none.
    expect(await at(9)).toBe(': ');
    expect(await marked('\n', 1)).toBe(': ');
    // As far as is drawn, of a long one.
    const long = await marked(`f {\n${'  a\n'.repeat(500)}}`, 1);
    expect(long).toMatch(/^0: 2,3,4,/);
    const colour = view?.dom.querySelector('.cm-indentGuide--caret') as Element;
    expect(getComputedStyle(colour).backgroundColor).toBe('rgb(90, 93, 99)');
  });
});
