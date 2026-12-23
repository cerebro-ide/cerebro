// The colours in a style sheet, each shown in the gutter by its line, as WebStorm's (its
// documentation, "CSS": "displays color preview as icons in the gutter"; "Click a color icon in the
// gutter and pick the desired color in the popup"). Found by the syntax tree, so in a page's styles
// too, and a colour's name in a selector or a comment isn't one. The picker is the browser's own.

import { syntaxTree } from '@codemirror/language';
import { RangeSet, type EditorState, type Extension } from '@codemirror/state';
import { GutterMarker, ViewPlugin, type EditorView } from '@codemirror/view';

/** A colour in the text, and what it is: red, green, blue and alpha, each 0 to 255. */
interface Colour {
  from: number;
  to: number;
  text: string;
  rgba: readonly [number, number, number, number];
}

/** Colours a line shows: as many as the gutter has room for. */
const MOST = 3;

/** The functions that make a colour. */
const FUNCTIONS = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)$/i;

/**
 * Names CSS takes as colours that say none of their own: the element's, none, and the system's,
 * whose words are properties' and animations' too (`transition: background`).
 */
const NOT_NAMES = new Set(
  (
    'currentcolor transparent accentcolor accentcolortext activeborder activecaption activetext ' +
    'appworkspace background buttonborder buttonface buttonhighlight buttonshadow buttontext canvas ' +
    'canvastext captiontext field fieldtext graytext highlight highlighttext inactiveborder ' +
    'inactivecaption inactivecaptiontext infobackground infotext linktext mark marktext menu menutext ' +
    'scrollbar selecteditem selecteditemtext threeddarkshadow threedface threedhighlight ' +
    'threedlightshadow threedshadow visitedtext window windowframe windowtext'
  ).split(' '),
);

const known = new Map<string, Colour['rgba'] | undefined>();
let canvas: CanvasRenderingContext2D | undefined;

/** What a colour is, as the browser reads it; undefined for what isn't one (`var(--x)` in it). */
function read(text: string): Colour['rgba'] | undefined {
  if (known.has(text)) return known.get(text);
  canvas ??= new OffscreenCanvas(1, 1).getContext('2d', {
    willReadFrequently: true,
  }) as unknown as CanvasRenderingContext2D;
  // One it can't read leaves the colour as it was: from two others, it's neither.
  const [one, other] = ['#000000', '#ffffff'].map((start) => {
    (canvas as CanvasRenderingContext2D).fillStyle = start;
    (canvas as CanvasRenderingContext2D).fillStyle = text;
    return (canvas as CanvasRenderingContext2D).fillStyle;
  });
  let rgba: Colour['rgba'] | undefined;
  if (one === other) {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillRect(0, 0, 1, 1);
    rgba = [...canvas.getImageData(0, 0, 1, 1).data] as unknown as Colour['rgba'];
  }
  known.set(text, rgba);
  return rgba;
}

/** The colours between two places. */
export function coloursIn(state: EditorState, from: number, to: number): Colour[] {
  const found: Colour[] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      const text = () => state.sliceDoc(node.from, node.to);
      const name = node.name;
      const callee = name === 'CallExpression' ? node.node.getChild('Callee') : null;
      const colour =
        name === 'ColorLiteral' ||
        (name === 'ValueName' && !NOT_NAMES.has(text().toLowerCase())) ||
        (callee !== null && FUNCTIONS.test(state.sliceDoc(callee.from, callee.to)));
      if (!colour) return true;
      const rgba = read(text());
      if (rgba) found.push({ from: node.from, to: node.to, text: text(), rgba });
      // The colours a mix is of aren't shown beside it.
      return rgba === undefined;
    },
  });
  return found;
}

const hex = (value: number) => value.toString(16).padStart(2, '0');

/** Red, green and blue as a hue in degrees, and saturation and lightness in percent. */
function hsl(rgb: readonly number[]): [number, number, number] {
  const [r, g, b] = rgb.map((value) => value / 255) as [number, number, number];
  const most = Math.max(r, g, b);
  const least = Math.min(r, g, b);
  const range = most - least;
  const light = (most + least) / 2;
  const hue =
    range === 0
      ? 0
      : most === r
        ? ((g - b) / range + 6) % 6
        : most === g
          ? (b - r) / range + 2
          : (r - g) / range + 4;
  const saturation = range === 0 ? 0 : range / (1 - Math.abs(2 * light - 1));
  return [hue * 60, saturation * 100, light * 100].map(Math.round) as [number, number, number];
}

/**
 * A colour picked (`#rrggbb`) in the place of one, written as that was: in hexadecimal, or as `rgb`
 * or `hsl` with its commas or spaces, its alpha kept; any other in hexadecimal.
 */
export function rewritten({ text, rgba }: Pick<Colour, 'text' | 'rgba'>, picked: string): string {
  const [, , , alpha] = rgba;
  const call = /^(rgb|hsl)(a?)\((.*)\)$/is.exec(text);
  if (call) {
    const [, name = '', a = '', args = ''] = call;
    const values = [1, 3, 5].map((at) => parseInt(picked.slice(at, at + 2), 16));
    const [x, y, z] = name.toLowerCase() === 'rgb' ? values : hsl(values);
    const percent = name.toLowerCase() === 'hsl' ? '%' : '';
    const parts = [String(x), `${String(y)}${percent}`, `${String(z)}${percent}`];
    const commas = args.split(',').map((one) => one.trim());
    const slash = args.split('/')[1]?.trim();
    const inside =
      commas.length > 1
        ? [...parts, ...commas.slice(3)].join(', ')
        : parts.join(' ') + (slash === undefined ? '' : ` / ${slash}`);
    return `${name}${a}(${inside})`;
  }
  const digits = picked.slice(1) + (alpha === 255 ? '' : hex(alpha));
  return `#${/^#[^a-z]*[A-Z][^a-z]*$/.test(text) ? digits.toUpperCase() : digits}`;
}

/** A line's colours, each a swatch that opens the picker where the file can be edited. */
class Swatches extends GutterMarker {
  constructor(readonly colours: readonly Colour[]) {
    super();
  }

  override eq(other: Swatches): boolean {
    return (
      other.colours.length === this.colours.length &&
      other.colours.every((colour, i) => {
        const mine = this.colours[i] as Colour;
        return colour.from === mine.from && colour.text === mine.text;
      })
    );
  }

  override toDOM(view: EditorView): Node {
    const element = document.createElement('span');
    element.className = 'cerebro-swatches';
    for (const colour of this.colours) {
      const swatch = document.createElement('span');
      swatch.className = 'cerebro-swatch';
      swatch.style.backgroundColor = colour.text;
      swatch.title = colour.text;
      if (!view.state.readOnly) {
        // Over the swatch, unseen: pressed, it opens the picker there.
        const input = document.createElement('input');
        input.type = 'color';
        input.className = 'cerebro-swatch__picker';
        input.title = `${colour.text}: change color`;
        input.setAttribute('aria-label', input.title);
        input.value = `#${colour.rgba.slice(0, 3).map(hex).join('')}`;
        // Once the picker closes: a change while it's open would draw this anew, closing it.
        input.addEventListener('change', () => {
          // Drawn anew while the picker was open, its text or place changed (by an agent, say).
          if (!input.isConnected) return;
          const { from, to } = colour;
          const insert = rewritten(colour, input.value);
          view.dispatch({ changes: { from, to, insert }, userEvent: 'input.colour' });
          view.focus();
        });
        swatch.append(input);
      }
      element.append(swatch);
    }
    return element;
  }
}

const NONE = RangeSet.of<GutterMarker>([]);

function swatches(view: EditorView): RangeSet<GutterMarker> {
  const lines = new Map<number, Colour[]>();
  for (const { from, to } of view.visibleRanges) {
    for (const colour of coloursIn(view.state, from, to)) {
      const line = view.state.doc.lineAt(colour.from).from;
      const on = lines.get(line) ?? [];
      if (on.length < MOST) lines.set(line, [...on, colour]);
    }
  }
  return RangeSet.of(
    [...lines].map(([line, colours]) => new Swatches(colours).range(line)),
    true,
  );
}

const plugin = ViewPlugin.define((view) => ({
  markers: swatches(view),
  update(update) {
    if (
      update.docChanged ||
      update.viewportChanged ||
      syntaxTree(update.startState) !== syntaxTree(update.state)
    ) {
      this.markers = swatches(update.view);
    }
  },
}));

/** The colours in the part of the text that's drawn, for the markers' gutter to show. */
export const colourPreviews: Extension = plugin;

/** Their markers, for the markers' gutter: none where they're off. */
export const colourMarkers = (view: EditorView): RangeSet<GutterMarker> =>
  view.plugin(plugin)?.markers ?? NONE;
