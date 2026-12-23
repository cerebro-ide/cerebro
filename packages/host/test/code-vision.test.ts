import { describe, expect, it } from 'vitest';
import { definitionsOf } from '../src/code-vision.js';
import type { DocumentSymbol } from '../src/markers.js';

const symbol = (
  name: string,
  kind: number,
  line: number,
  end: number,
  children: DocumentSymbol[] = [],
): DocumentSymbol => ({
  name,
  kind,
  range: { start: { line, character: 0 }, end: { line: end, character: 1 } },
  selectionRange: { start: { line, character: 6 } },
  // As servers send a leaf: without children.
  ...(children.length ? { children } : {}),
});

describe('code vision’s definitions', () => {
  it('are the classes, interfaces, enums, functions and methods, nested too, each with its usages', async () => {
    // A class with a method and a property, an interface, an enum, a function, and a variable.
    const symbols = [
      symbol('f', 12, 9, 10),
      symbol('Shape', 5, 0, 4, [symbol('area', 6, 1, 3), symbol('name', 7, 4, 4)]),
      symbol('Named', 11, 5, 5),
      symbol('Kind', 10, 6, 6),
      symbol('x', 13, 7, 7),
    ];
    const usages: Record<string, { line: number; column: number }[]> = {
      '0:6': [
        { line: 12, column: 3 },
        { line: 1, column: 6 },
      ],
      '1:6': [{ line: 20, column: 0 }],
      '5:6': [],
    };
    const found = await definitionsOf({
      symbols: () => Promise.resolve(symbols),
      usages: (at) => {
        const known = usages[`${String(at.line)}:${String(at.column)}`];
        return known ? Promise.resolve(known) : Promise.reject(new Error('none'));
      },
    });
    expect(found).toEqual([
      { name: 'Shape', line: 0, column: 6, start: 0, end: 4, usages: 2 },
      { name: 'area', line: 1, column: 6, start: 1, end: 3, usages: 1 },
      { name: 'Named', line: 5, column: 6, start: 5, end: 5, usages: 0 },
      // One the server can't count: none.
      { name: 'Kind', line: 6, column: 6, start: 6, end: 6, usages: 0 },
      { name: 'f', line: 9, column: 6, start: 9, end: 10, usages: 0 },
    ]);
  });

  it('aren’t the functions with no name, nor asked of; those within them are', async () => {
    const asked: number[] = [];
    const found = await definitionsOf({
      symbols: () =>
        Promise.resolve([
          symbol("it('x') callback", 12, 0, 4, [
            symbol('<function>', 12, 1, 3),
            symbol('f', 12, 2, 2),
          ]),
          symbol('default', 12, 5, 5),
        ]),
      usages: ({ line }) => {
        asked.push(line);
        return Promise.resolve([]);
      },
    });
    expect(found.map((d) => d.name)).toEqual(['f', 'default']);
    expect(asked).toEqual([2, 5]);
  });

  it('have no usages when they aren’t asked for', async () => {
    const symbols = () => Promise.resolve([symbol('f', 12, 0, 1)]);
    expect(await definitionsOf({ symbols })).toEqual([
      { name: 'f', line: 0, column: 6, start: 0, end: 1 },
    ]);
  });

  it('are in the order of their names, two on a line by their column', async () => {
    const two = [
      { ...symbol('b', 12, 0, 0), selectionRange: { start: { line: 0, character: 20 } } },
      symbol('a', 12, 0, 0),
    ];
    const found = await definitionsOf({
      symbols: () => Promise.resolve(two),
      usages: () => Promise.resolve([]),
    });
    expect(found.map((d) => d.name)).toEqual(['a', 'b']);
  });
});
