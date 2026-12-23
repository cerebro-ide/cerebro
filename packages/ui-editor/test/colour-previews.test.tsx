import '@cerebro-ide/theme/themes.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { EditorState } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { CodeEditor, EditorDocument, languageFor } from '../src/index.js';
import { coloursIn, rewritten } from '../src/colour-previews.js';
import { parsed } from '../src/parsed.js';

const found = (path: string, doc: string) => {
  const state = parsed(EditorState.create({ doc, extensions: [languageFor(path) ?? []] }));
  return coloursIn(state, 0, doc.length).map(({ text }) => text);
};

describe('the colours in a text', () => {
  it('are a style sheet’s: in hexadecimal, by name, and by function', () => {
    expect(
      found(
        'a.css',
        `#abc { color: #fff; border: 1px solid Red; background: rgb(1 2 3 / 50%); }
         b { --x: hsl(1, 2%, 3%); fill: color-mix(in srgb, red, blue); }`,
      ),
    ).toEqual([
      '#fff',
      'Red',
      'rgb(1 2 3 / 50%)',
      'hsl(1, 2%, 3%)',
      'color-mix(in srgb, red, blue)',
    ]);
    expect(found('a.scss', '$a: #123;\nb { c { color: tan; } }')).toEqual(['#123', 'tan']);
    expect(found('a.less', '@a: #123;\nb { color: tan; }')).toEqual(['#123', 'tan']);
    expect(found('a.html', '<style>b { color: #123; }</style><p>red</p>')).toEqual(['#123']);
  });

  it('aren’t what says none of its own, or the browser can’t read; one in a mix it can’t is', () => {
    expect(
      found(
        'a.css',
        `a { color: currentColor; transition: background 1s; color: #12; width: calc(1px); }
         /* red */ b { color: rgb(var(--x)); color: color-mix(in srgb, var(--x), blue); }`,
      ),
    ).toEqual(['blue']);
    expect(found('a.ts', 'const red = "#fff";')).toEqual([]);
  });
});

describe('a colour picked', () => {
  const as = (text: string, alpha = 255) => rewritten({ text, rgba: [0, 0, 0, alpha] }, '#ff8000');

  it('is written as the one it replaces was, its alpha kept', () => {
    expect(as('#fff')).toBe('#ff8000');
    expect(as('#FFF')).toBe('#FF8000');
    expect(as('#00000080', 128)).toBe('#ff800080');
    expect(as('red')).toBe('#ff8000');
    expect(as('oklch(50% 0 0 / 50%)', 128)).toBe('#ff800080');
    expect(as('rgb(1, 2, 3)')).toBe('rgb(255, 128, 0)');
    expect(as('rgba(1,2,3,.5)', 128)).toBe('rgba(255, 128, 0, .5)');
    expect(as('rgb(1 2 3)')).toBe('rgb(255 128 0)');
    expect(as('rgb(1 2 3 / 50%)', 128)).toBe('rgb(255 128 0 / 50%)');
    expect(as('hsl(1, 2%, 3%)')).toBe('hsl(30, 100%, 50%)');
  });

  it('is any hue', () => {
    const hsl = (picked: string) =>
      rewritten({ text: 'hsl(0 0% 0%)', rgba: [0, 0, 0, 255] }, picked);
    expect(['#ff0080', '#00ff00', '#0000ff', '#808080'].map(hsl)).toEqual([
      'hsl(330 100% 50%)',
      'hsl(120 100% 50%)',
      'hsl(240 100% 50%)',
      'hsl(0 0% 50%)',
    ]);
  });
});

describe('the previews in the gutter', () => {
  let cleanup: (() => void) | undefined;
  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });
  const on = signal(true);

  function mount(text: string, document?: EditorDocument) {
    const container = window.document.createElement('div');
    container.style.cssText = 'position: fixed; left: 0; top: 0; width: 600px; height: 400px;';
    window.document.body.append(container);
    const handle = render(
      () => (
        <CodeEditor
          path="a.css"
          {...(document ? { document } : { text })}
          marks={() => Promise.resolve([])}
          colourPreviews={() => on.get()}
        />
      ),
      container,
    );
    cleanup = () => {
      handle.dispose();
      container.remove();
    };
    const root = container.querySelector('.cerebro-editor-code')?.shadowRoot as ShadowRoot;
    return {
      swatches: () => [...root.querySelectorAll<HTMLElement>('.cerebro-swatch')],
      pickers: () => [...root.querySelectorAll<HTMLInputElement>('.cerebro-swatch__picker')],
    };
  }

  /** As the picker's change comes, once it closes. */
  const pick = (input: HTMLInputElement, colour: string) => {
    input.value = colour;
    input.dispatchEvent(new Event('change'));
  };

  it('show each line’s first colours, and change one picked, as one edit', async () => {
    const doc = new EditorDocument('a { color: #f00; }\nb { c: red blue tan pink; }\n');
    const { swatches, pickers } = mount('', doc);
    await expect
      .poll(() => swatches().map((one) => one.title))
      .toEqual(['#f00', 'red', 'blue', 'tan']);
    const [first] = swatches() as [HTMLElement];
    expect(getComputedStyle(first).backgroundColor).toBe('rgb(255, 0, 0)');
    // The picker is what a click there presses.
    const box = first.getBoundingClientRect();
    const [picker] = pickers() as [HTMLInputElement];
    const at = (first.getRootNode() as ShadowRoot).elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    expect(at).toBe(picker);
    expect(picker.value).toBe('#ff0000');
    pick(picker, '#00ff00');
    expect(doc.text.peek().line(1).text).toBe('a { color: #00ff00; }');
    await expect.poll(() => swatches()[0]?.title).toBe('#00ff00');
    // One drawn anew since it opened changes nothing.
    pick(picker, '#0000ff');
    expect(doc.text.peek().line(1).text).toBe('a { color: #00ff00; }');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(doc.text.peek().line(1).text).toBe('a { color: #f00; }');
  });

  it('are only shown where the file’s read-only, and not at all when off', async () => {
    const { swatches, pickers } = mount('a { color: #f00; }');
    await expect.poll(() => swatches().length).toBe(1);
    expect(pickers()).toEqual([]);
    on.set(false);
    await expect.poll(() => swatches().length).toBe(0);
    on.set(true);
    await expect.poll(() => swatches().length).toBe(1);
  });
});
