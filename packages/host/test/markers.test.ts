import { describe, expect, it } from 'vitest';
import {
  baseNames,
  inheritedIn,
  markersOf,
  methodAtPlace,
  methodSubtypesOf,
  subtypesOf,
  supertypesOf,
  typeAtPlace,
  type DocumentSymbol,
  type Place,
} from '../src/markers.js';

const CLASS = 5;
const INTERFACE = 11;
const METHOD = 6;

const symbol = (
  name: string,
  kind: number,
  line: number,
  character: number,
  children: DocumentSymbol[] = [],
): DocumentSymbol => ({
  name,
  kind,
  range: { start: { line, character }, end: { line, character } },
  selectionRange: { start: { line, character } },
  children,
});

const place = (path: string, line: number, column: number): Place => ({ path, line, column });

/** A fake server over files' text and symbols, its definitions keyed by `path:line:column`. */
function fake(
  files: Record<string, { text?: string; symbols?: DocumentSymbol[] }>,
  definitions: Record<string, Place[]> = {},
  implementations: Record<string, Place[]> = {},
) {
  const key = (at: Place) => `${at.path}:${String(at.line)}:${String(at.column)}`;
  return {
    symbols: (path: string) => {
      const symbols = files[path]?.symbols;
      return symbols ? Promise.resolve(symbols) : Promise.reject(new Error('no file'));
    },
    definitions: (at: Place) => {
      const found = definitions[key(at)];
      return found ? Promise.resolve(found) : Promise.reject(new Error('none'));
    },
    implementations: (at: Place) => {
      const found = implementations[key(at)];
      return found ? Promise.resolve(found) : Promise.reject(new Error('none'));
    },
    text: (path: string) => Promise.resolve(files[path]?.text),
  };
}

describe('the names in a type’s header', () => {
  it('reads them up to its body, past generics and parentheses, keywords left out', () => {
    const text = 'class A<T extends X> extends B<T> implements C, D {\n';
    expect(baseNames(text, place('a', 0, 6), 'A').map((p) => p.column)).toEqual([
      8, 18, 29, 31, 45, 48,
    ]);
    // Python's, over lines, up to the colon outside the parentheses.
    const py = 'class A(\n    B[int],\n    metaclass=M,\n):\n    pass\n';
    expect(baseNames(py, place('a', 0, 6), 'A')).toEqual([
      place('a', 1, 4),
      place('a', 1, 6),
      place('a', 2, 4),
      place('a', 2, 14),
    ]);
  });

  it('leaves numbers out', () => {
    expect(baseNames('class A(B[1x]):', place('a', 0, 6), 'A')).toEqual([place('a', 0, 8)]);
  });

  it('stops at the end of the text, or once it has read long enough', () => {
    expect(baseNames('class A extends B', place('a', 0, 6), 'A')).toEqual([place('a', 0, 16)]);
    const long = `class A extends ${'B'.repeat(2_000)} implements C {`;
    expect(baseNames(long, place('a', 0, 6), 'A')).toEqual([place('a', 0, 16)]);
  });
});

describe('what a type inherits', () => {
  it('is its bases’ members, the nearest’s of each name, but its own', async () => {
    // C extends B, which extends A; D extends nothing.
    const files = {
      c: {
        text: 'class C extends B {\n  own() {}\n  run() {}\n}\nclass D {}\n',
        symbols: [
          symbol('C', CLASS, 0, 6, [symbol('own', METHOD, 1, 2), symbol('run', METHOD, 2, 2)]),
          symbol('D', CLASS, 4, 6),
        ],
      },
      b: {
        text: 'class B extends A {\n  walk() {}\n  run() {}\n}\n',
        symbols: [
          symbol('B', CLASS, 0, 6, [symbol('walk', METHOD, 1, 2), symbol('run', METHOD, 2, 2)]),
        ],
      },
      a: {
        text: 'class A {\n  walk() {}\n  far() {}\n}\n',
        symbols: [
          symbol('A', CLASS, 0, 6, [symbol('walk', METHOD, 1, 2), symbol('far', METHOD, 2, 2)]),
        ],
      },
    };
    const ask = fake(files, { 'c:0:16': [place('b', 0, 6)], 'b:0:16': [place('a', 0, 6)] });
    expect(await inheritedIn('c', ask)).toEqual([
      {
        type: place('c', 0, 6),
        members: [
          { path: 'b', owner: 'B', symbol: symbol('walk', METHOD, 1, 2) },
          { path: 'a', owner: 'A', symbol: symbol('far', METHOD, 2, 2) },
        ],
      },
    ]);
  });
});

describe('gutter markers', () => {
  it('goes up through the bases to the nearest with the member, once each', async () => {
    // C extends B, which extends A and A2, which both have run; A extends B (a cycle, as a broken
    // project may have).
    const files = {
      c: {
        text: 'class C extends B {\n  run() {}\n  walk() {}\n  own() {}\n}\n',
        symbols: [
          symbol('C', CLASS, 0, 6, [
            symbol('run', METHOD, 1, 2),
            symbol('walk', METHOD, 2, 2),
            symbol('own', METHOD, 3, 2),
          ]),
        ],
      },
      b: {
        text: 'class B extends A, A2 {\n  walk() {}\n}\n',
        symbols: [symbol('B', CLASS, 0, 6, [symbol('walk', METHOD, 1, 2)])],
      },
      a: {
        text: 'interface A extends B {\n  run(): void;\n  walk(): void;\n}\n',
        symbols: [
          symbol('A', INTERFACE, 0, 10, [
            symbol('run', METHOD, 1, 2),
            symbol('walk', METHOD, 2, 2),
          ]),
        ],
      },
      a2: {
        text: 'interface A2 {\n  run(): void;\n}\n',
        symbols: [symbol('A2', INTERFACE, 0, 10, [symbol('run', METHOD, 1, 2)])],
      },
    };
    const markers = await markersOf(
      'c',
      fake(files, {
        'c:0:16': [place('b', 0, 6)],
        'b:0:16': [place('a', 0, 10)],
        'b:0:19': [place('a2', 0, 10)],
        'a:0:20': [place('b', 0, 6)],
      }),
    );
    expect(markers).toEqual([
      {
        line: 1,
        kind: 'implements',
        name: 'run',
        targets: [
          { ...place('a', 1, 2), name: 'A' },
          { ...place('a2', 1, 2), name: 'A2' },
        ],
        owners: ['A', 'A2'],
      },
      {
        line: 2,
        kind: 'overrides',
        name: 'walk',
        targets: [{ ...place('b', 1, 2), name: 'B' }],
        owners: ['B'],
      },
    ]);
  });

  it('marks what implements a member, itself left out, and nested types’ members', async () => {
    // Where they're implemented: a type, a type in it, and its member.
    const b = {
      symbols: [
        // And one with no members.
        {
          name: 'Lone',
          kind: CLASS,
          range: { start: { line: 9, character: 0 }, end: { line: 9, character: 0 } },
          selectionRange: { start: { line: 9, character: 0 } },
        },
        symbol('Outer', CLASS, 0, 0, [symbol('Inner', CLASS, 1, 0, [symbol('run', METHOD, 2, 0)])]),
      ],
    };
    const files = {
      b,
      a: {
        text: 'namespace N {\n  class A {\n    abstract run(): void;\n    @abstractmethod\n    walk() {}\n  }\n}\n',
        symbols: [
          symbol('N', 2, 0, 10, [
            symbol('A', CLASS, 1, 8, [
              symbol('run', METHOD, 2, 13),
              symbol('walk', METHOD, 4, 4),
              symbol('field', 8, 5, 4),
              symbol('constructor', 9, 5, 4),
            ]),
          ]),
        ],
      },
    };
    const markers = await markersOf(
      'a',
      fake(
        files,
        {},
        {
          'a:1:8': [place('a', 1, 8)],
          // And somewhere in no type.
          'a:2:13': [place('a', 2, 13), place('b', 0, 0), place('b', 3, 0)],
          'a:4:4': [place('b', 1, 0), place('b', 2, 0)],
          'a:5:4': [place('b', 2, 0)],
        },
      ),
    );
    expect(markers).toEqual([
      {
        line: 2,
        kind: 'implemented',
        name: 'run',
        targets: [{ ...place('b', 0, 0), name: 'Outer' }, place('b', 3, 0)],
        owners: ['Outer'],
      },
      {
        line: 4,
        kind: 'implemented',
        name: 'walk',
        targets: [
          { ...place('b', 1, 0), name: 'Inner' },
          { ...place('b', 2, 0), name: 'Inner' },
        ],
        owners: ['Inner'],
      },
      {
        line: 5,
        kind: 'overridden',
        name: 'field',
        targets: [{ ...place('b', 2, 0), name: 'Inner' }],
        owners: ['Inner'],
      },
    ]);
  });

  it('marks none where a file or its text can’t be read', async () => {
    // A base in a file whose symbols can't be had, and one whose text can't.
    const files = {
      a: {
        symbols: [symbol('A', CLASS, 0, 6, [symbol('run', METHOD, 1, 2)])],
      },
      b: {
        text: 'class B extends C, D {}\n',
        symbols: [symbol('B', CLASS, 0, 6, [symbol('run', METHOD, 1, 2)])],
      },
    };
    // Its own text gone too: not abstract, as far as can be told.
    expect(await markersOf('a', fake(files, {}, { 'a:1:2': [place('z', 0, 0)] }))).toEqual([
      { line: 1, kind: 'overridden', name: 'run', targets: [place('z', 0, 0)], owners: [] },
    ]);
    const c = {
      text: 'class C extends B, X {\n  run() {}\n}\n',
      symbols: [symbol('C', CLASS, 0, 6, [symbol('run', METHOD, 1, 2)])],
    };
    expect(
      await markersOf(
        'c',
        fake(
          { ...files, c },
          {
            'c:0:16': [place('b', 0, 6)],
            'c:0:19': [place('x', 0, 6)],
            'b:0:16': [place('e', 0, 0)],
          },
        ),
      ),
    ).toEqual([
      {
        line: 1,
        kind: 'overrides',
        name: 'run',
        targets: [{ ...place('b', 1, 2), name: 'B' }],
        owners: ['B'],
      },
    ]);
    // The base's text gone: not abstract, as far as can be told.
    const gone = { symbols: [symbol('G', CLASS, 0, 6, [symbol('run', METHOD, 1, 2)])] };
    expect(await markersOf('c', fake({ c, g: gone }, { 'c:0:16': [place('g', 0, 6)] }))).toEqual([
      {
        line: 1,
        kind: 'overrides',
        name: 'run',
        targets: [{ ...place('g', 1, 2), name: 'G' }],
        owners: ['G'],
      },
    ]);
  });

  it('marks a type on the first line, with no members, and a member past its text’s end', async () => {
    const files = {
      a: {
        text: 'class A {}\n',
        symbols: [
          {
            name: 'A',
            kind: CLASS,
            range: { start: { line: 0, character: 6 }, end: { line: 0, character: 6 } },
            selectionRange: { start: { line: 0, character: 6 } },
          },
          symbol('B', CLASS, 1, 6, [symbol('run', METHOD, 9, 2)]),
        ],
      },
    };
    const markers = await markersOf(
      'a',
      fake(files, {}, { 'a:0:6': [place('b', 0, 6)], 'a:9:2': [place('b', 1, 2)] }),
    );
    expect(markers).toEqual([
      { line: 0, kind: 'overridden', name: 'A', targets: [place('b', 0, 6)], owners: [] },
      { line: 9, kind: 'overridden', name: 'run', targets: [place('b', 1, 2)], owners: [] },
    ]);
  });
});

describe('the type hierarchy', () => {
  // Base implements Shape and Named (Named twice); Square extends Base; Small extends Square; Shape
  // is in a file of its own, with Inner nested in Outer.
  const spanning = (s: DocumentSymbol, endLine: number, from = 0): DocumentSymbol => ({
    ...s,
    range: {
      start: { line: s.range.start.line, character: from },
      end: { line: endLine, character: 40 },
    },
  });
  const files = {
    shape: {
      text: 'interface Shape {}\ninterface Named {}\nclass Outer {\n  x = class Inner {\n  }\n}\n',
      symbols: [
        spanning(symbol('Shape', INTERFACE, 0, 10), 0),
        spanning(symbol('Named', INTERFACE, 1, 10), 1),
        spanning(symbol('Outer', CLASS, 2, 6, [spanning(symbol('Inner', CLASS, 3, 12), 4, 6)]), 5),
      ],
    },
    base: {
      text: 'class Base implements Shape, Named, Named {}\n',
      symbols: [symbol('Base', CLASS, 0, 6)],
    },
    square: {
      text: 'class Square extends Base {}\nclass Small extends Square {}\nconst o = {};\n',
      symbols: [symbol('Square', CLASS, 0, 6), symbol('Small', CLASS, 1, 6)],
    },
  };
  const definitions = {
    'base:0:22': [place('shape', 0, 10)],
    'base:0:29': [place('shape', 1, 10)],
    'base:0:36': [place('shape', 1, 10)],
    'square:0:21': [place('base', 0, 6)],
    'square:1:20': [place('square', 0, 6)],
    // A name that's a type's, and one that isn't.
    'square:0:22': [place('base', 0, 6)],
    'square:2:6': [place('square', 2, 6)],
  };
  const implementations = {
    // Every subtype, however deep, and itself (as the servers answer); a place that's no type.
    'shape:0:10': [place('base', 0, 6), place('square', 0, 6), place('square', 1, 6)],
    'base:0:6': [
      place('base', 0, 6),
      place('square', 0, 6),
      place('square', 1, 6),
      place('square', 2, 6),
    ],
  };
  const ask = fake(files, definitions, implementations);
  const item = (name: string, kind: 'class' | 'interface', at: Place) => ({ name, kind, ...at });

  it('is of the type named at a place, else the innermost it’s in; none outside one', async () => {
    expect(await typeAtPlace(place('square', 0, 22), ask)).toEqual(
      item('Base', 'class', place('base', 0, 6)),
    );
    expect(await typeAtPlace(place('shape', 3, 20), ask)).toEqual(
      item('Inner', 'class', place('shape', 3, 12)),
    );
    expect(await typeAtPlace(place('shape', 5, 0), ask)).toEqual(
      item('Outer', 'class', place('shape', 2, 6)),
    );
    expect(await typeAtPlace(place('shape', 0, 3), ask)).toEqual(
      item('Shape', 'interface', place('shape', 0, 10)),
    );
    // Before a nested one on its line: the one it's in.
    expect(await typeAtPlace(place('shape', 3, 2), ask)).toEqual(
      item('Outer', 'class', place('shape', 2, 6)),
    );
    // After them all, and a name that isn't a type's.
    expect(await typeAtPlace(place('shape', 6, 0), ask)).toBeUndefined();
    expect(await typeAtPlace(place('square', 2, 6), ask)).toBeUndefined();
  });

  it('goes up to the types a type’s header names, each once', async () => {
    expect(await supertypesOf(place('base', 0, 6), ask)).toEqual([
      item('Shape', 'interface', place('shape', 0, 10)),
      item('Named', 'interface', place('shape', 1, 10)),
    ]);
    expect(await supertypesOf(place('shape', 0, 10), ask)).toEqual([]);
    // No type there.
    expect(await supertypesOf(place('square', 2, 6), ask)).toEqual([]);
  });

  it('goes down to the types that name it in their header, not theirs', async () => {
    expect(await subtypesOf(place('shape', 0, 10), ask)).toEqual([
      item('Base', 'class', place('base', 0, 6)),
    ]);
    expect(await subtypesOf(place('base', 0, 6), ask)).toEqual([
      item('Square', 'class', place('square', 0, 6)),
    ]);
    // Nothing found.
    expect(await subtypesOf(place('square', 1, 6), ask)).toEqual([]);
  });
});

describe('the method hierarchy', () => {
  /** A symbol to the end of its line `to`. */
  const around = (s: DocumentSymbol, to: number): DocumentSymbol => ({
    ...s,
    range: { start: s.range.start, end: { line: to, character: 80 } },
  });
  const area = (line: number, character: number) => symbol('area', METHOD, line, character);
  const letter = (i: number) => String.fromCharCode(65 + Math.max(i, 0));
  const files = {
    a: {
      text: [
        'interface Shape { area(): void }',
        'abstract class Base implements Shape {',
        '  abstract area(): void;',
        '}',
        'class Square extends Base { area() { grow(); } }',
        'class Small extends Square {}',
        'class Broken extends Base {}',
        'abstract class Half extends Base {}',
        'interface Solid extends Shape {}',
        '',
      ].join('\n'),
      symbols: [
        around(symbol('Shape', INTERFACE, 0, 10, [area(0, 18)]), 0),
        around(symbol('Base', CLASS, 1, 15, [around(area(2, 11), 2)]), 3),
        around(symbol('Square', CLASS, 4, 6, [around(area(4, 28), 4)]), 4),
        around(symbol('Small', CLASS, 5, 6), 5),
        around(symbol('Broken', CLASS, 6, 6), 6),
        around(symbol('Half', CLASS, 7, 15), 7),
        around(symbol('Solid', INTERFACE, 8, 10), 8),
      ],
    },
    // Two ways up to Shape, and Named without the method.
    both: {
      text: 'class Both extends Square implements Shape, Named { area() {} }\ninterface Named {}\n',
      symbols: [
        around(symbol('Both', CLASS, 0, 6, [around(area(0, 52), 0)]), 0),
        around(symbol('Named', INTERFACE, 1, 10), 1),
      ],
    },
    // Each extends the one before it.
    deep: {
      text: Array.from(
        { length: 12 },
        (_, i) => `class C${letter(i)} extends C${letter(i - 1)} {}`,
      ).join('\n'),
      symbols: Array.from({ length: 12 }, (_, i) =>
        around(symbol(`C${letter(i)}`, CLASS, i, 6, [around(symbol('run', METHOD, i, 20), i)]), i),
      ),
    },
    // Loop and Pool extend each other, which no project that works does.
    loop: {
      text: 'class Loop extends Pool { run() {} }\nclass Pool extends Loop { run() {} }\n',
      symbols: [
        around(symbol('Loop', CLASS, 0, 6, [symbol('run', METHOD, 0, 26)]), 0),
        around(symbol('Pool', CLASS, 1, 6, [symbol('run', METHOD, 1, 26)]), 1),
      ],
    },
  };
  const ask = fake(
    files,
    {
      'a:1:31': [place('a', 0, 10)],
      'a:4:21': [place('a', 1, 15)],
      'a:5:20': [place('a', 4, 6)],
      'a:6:21': [place('a', 1, 15)],
      'a:7:28': [place('a', 1, 15)],
      'a:8:24': [place('a', 0, 10)],
      // A call to Base's: `area` in some other code.
      'use:0:5': [place('a', 2, 11)],
      // A function, in no type.
      'a:4:37': [place('a', 9, 0)],
      'both:0:19': [place('a', 4, 6)],
      'both:0:37': [place('a', 0, 10)],
      'both:0:44': [place('both', 1, 10)],
      ...Object.fromEntries(
        Array.from({ length: 11 }, (_, i) => [`deep:${String(i + 1)}:17`, [place('deep', i, 6)]]),
      ),
      'loop:0:19': [place('loop', 1, 6)],
      'loop:1:19': [place('loop', 0, 6)],
    },
    {
      'a:0:10': [place('a', 1, 15), place('a', 4, 6), place('a', 8, 10)],
      'a:1:15': [place('a', 4, 6), place('a', 5, 6), place('a', 6, 6), place('a', 7, 15)],
      'a:4:6': [place('a', 5, 6)],
    },
  );
  const item = (name: string, kind: 'class' | 'interface', line: number, column: number) => ({
    name,
    kind,
    ...place('a', line, column),
    method: 'area',
  });
  const shape = {
    ...item('Shape', 'interface', 0, 10),
    state: 'defined',
    at: { line: 0, column: 18 },
  };
  const base = { ...item('Base', 'class', 1, 15), state: 'defined', at: { line: 2, column: 11 } };
  const square = {
    ...item('Square', 'class', 4, 6),
    state: 'defined',
    at: { line: 4, column: 28 },
  };

  it('is of the method named at a place, else the one it’s in, from the topmost type that has it', async () => {
    expect(await methodAtPlace(place('use', 0, 5), ask)).toEqual([shape, base]);
    // In Square's area, at a call of something in no type.
    expect(await methodAtPlace(place('a', 4, 37), ask)).toEqual([shape, base, square]);
    expect(await methodAtPlace(place('a', 5, 10), ask)).toEqual([]);
  });

  it('goes the longest way up, so far', async () => {
    const both = await methodAtPlace(place('both', 0, 53), ask);
    expect(both.map(({ name }) => name)).toEqual(['Shape', 'Base', 'Square', 'Both']);
    const deep = await methodAtPlace(place('deep', 11, 21), ask);
    expect(deep.map(({ name }) => name).join()).toBe('CD,CE,CF,CG,CH,CI,CJ,CK,CL');
  });

  it('ends where types extend each other', async () => {
    const found = await methodAtPlace(place('loop', 0, 26), ask);
    expect(found.map(({ name }) => name)).toEqual(['Pool', 'Loop']);
  });

  it('goes down to a type’s subtypes: which define it, have it, and should have it', async () => {
    expect(await methodSubtypesOf(place('a', 0, 10), 'area', ask)).toEqual([
      base,
      // An interface needs none.
      { ...item('Solid', 'interface', 8, 10), state: 'inherited' },
    ]);
    expect(await methodSubtypesOf(place('a', 1, 15), 'area', ask)).toEqual([
      square,
      { ...item('Broken', 'class', 6, 6), state: 'missing' },
      // Nor does an abstract class.
      { ...item('Half', 'class', 7, 15), state: 'inherited' },
    ]);
    expect(await methodSubtypesOf(place('a', 4, 6), 'area', ask)).toEqual([
      { ...item('Small', 'class', 5, 6), state: 'inherited' },
    ]);
  });
});
