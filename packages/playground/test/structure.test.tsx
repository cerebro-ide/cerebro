import { signal } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  changesSince,
  openStructure,
  statusOf,
  structureItems,
  type FileSymbol,
} from '../src/structure.js';
import { closeAll, popupItems } from './fakes.js';

afterEach(async () => {
  await closeAll();
});

const place = (line: number, column = 0) => ({ line, column });

/** A symbol on lines `from` to `to`, its name at the start of `from`. */
const symbol = (
  name: string,
  kind: string | undefined,
  from: number,
  to: number,
  children: FileSymbol[] = [],
): FileSymbol => ({
  name,
  ...(kind === undefined ? {} : { kind }),
  from: place(from),
  to: place(to, 1),
  at: place(from, 6),
  children,
});

const SYMBOLS = [
  symbol('Square', 'class', 0, 4, [
    symbol('side', 'property', 1, 1),
    symbol('area', 'method', 2, 3),
  ]),
  symbol('make', 'function', 5, 5),
];

const highlighted = () =>
  document.querySelector('.cerebro-popup-item--highlighted .cerebro-popup-item__label')
    ?.textContent;

describe('File Structure', () => {
  it('lists the symbols as a tree, in the file’s order', () => {
    expect(structureItems(SYMBOLS, '').map((i) => [i.label, i.depth])).toEqual([
      ['Square', undefined],
      ['side', 1],
      ['area', 1],
      ['make', undefined],
    ]);
  });

  it('narrows to the names that match and what they’re in', () => {
    const items = structureItems(SYMBOLS, 'ar');
    expect(items.map((i) => [i.label, i.matches, i.highlight])).toEqual([
      ['Square', true, [3, 4]],
      ['area', true, [0, 1]],
    ]);
    expect(structureItems(SYMBOLS, 'rea').map((i) => [i.label, i.matches])).toEqual([
      ['Square', false],
      ['area', true],
    ]);
    expect(structureItems(SYMBOLS, 'zz')).toEqual([]);
  });

  it('opens titled with the file, at the symbol at the caret; typing goes to the first match', async () => {
    const chosen = openStructure('shapes.ts', SYMBOLS, place(2, 3));
    expect(await popupItems()).toEqual(['Square', 'side', 'area', 'make']);
    expect(document.querySelector('.cerebro-popup__header')?.textContent).toBe('shapes.ts');
    expect(highlighted()).toBe('area');
    await userEvent.keyboard('rea');
    expect(highlighted()).toBe('area');
    await userEvent.keyboard('{Backspace}{Backspace}{Backspace}mak');
    expect(highlighted()).toBe('make');
    await userEvent.keyboard('{Enter}');
    expect((await chosen)?.name).toBe('make');
  });

  it('highlights the first symbol with the caret in none, and says why there are none', async () => {
    void openStructure('shapes.ts', SYMBOLS, place(9));
    await popupItems();
    expect(highlighted()).toBe('Square');
    await closeAll();
    void openStructure('a.txt', [], place(0));
    await expect
      .poll(() => document.querySelector('.cerebro-popup__empty')?.textContent)
      .toBe('Nothing to show');
    await userEvent.keyboard('{Escape}');
    const none = openStructure('a.txt', null, place(0));
    await expect
      .poll(() => document.querySelector('.cerebro-popup__empty')?.textContent)
      .toBe('No language server answered');
    await userEvent.keyboard('{Escape}');
    expect(await none).toBeUndefined();
  });

  it('has the inherited members too, asked for once, from their checkbox or the popup’s key', async () => {
    const area = { ...symbol('walk', 'method', 9, 9), inherited: { path: '/r/b.ts', owner: 'B' } };
    let asked = 0;
    const inherited = () => {
      asked++;
      return Promise.resolve([{ at: place(0, 6), members: [area] }]);
    };
    const again = (event: KeyboardEvent) => event.key === 'F9';
    const chosen = openStructure('shapes.ts', SYMBOLS, place(5), inherited, again);
    const own = ['Square', 'side', 'area', 'make'];
    expect(await popupItems()).toEqual(own);
    expect(highlighted()).toBe('make');
    const labels = () =>
      [...document.querySelectorAll('.cerebro-popup-item__label')].map((l) => l.textContent);
    await userEvent.keyboard('{F9}');
    await expect.poll(labels).toEqual(['Square', 'side', 'area', 'walk', 'make']);
    // What's highlighted stays so, though it's further down.
    expect(highlighted()).toBe('make');
    const box = document.querySelector('.cerebro-popup input[type="checkbox"]') as HTMLInputElement;
    expect(box.checked).toBe(true);
    await userEvent.click(box);
    await expect.poll(labels).toEqual(own);
    await userEvent.click(box);
    await expect.poll(labels).toHaveLength(5);
    expect(asked).toBe(1);
    await userEvent.keyboard('walk{Enter}');
    expect((await chosen)?.inherited).toEqual({ path: '/r/b.ts', owner: 'B' });
  });

  it('has no inherited members without an answer, or without symbols', async () => {
    let asked = 0;
    const inherited = () => {
      asked++;
      return Promise.resolve(null);
    };
    const again = (event: KeyboardEvent) => event.key === 'F9';
    void openStructure('shapes.ts', SYMBOLS, place(9), inherited, again);
    expect(await popupItems()).toHaveLength(4);
    await userEvent.keyboard('{F9}');
    await expect.poll(() => asked).toBe(1);
    expect(await popupItems()).toHaveLength(4);
    await closeAll();
    void openStructure('a.txt', null, place(0), inherited, again);
    await expect.poll(() => document.querySelector('.cerebro-popup__empty')).not.toBeNull();
    await userEvent.keyboard('{F9}');
    expect(asked).toBe(1);
    await userEvent.keyboard('{Escape}');
  });

  it('has a symbol’s status: a changed file’s where lines are gone from a symbol, not from before it', () => {
    const at = (from: number, to: number) => ({ ...symbol('f', 'function', from, to) });
    const gone = [{ start1: 2, end1: 3, start2: 2, end2: 2, kind: 'deleted' as const }];
    expect(statusOf(at(1, 3), gone)).toBe('modified');
    expect(statusOf(at(2, 3), gone)).toBeUndefined();
    expect(statusOf(at(0, 1), gone)).toBeUndefined();
    const added = [{ start1: 2, end1: 2, start2: 2, end2: 4, kind: 'inserted' as const }];
    expect(statusOf(at(2, 3), added)).toBe('added');
    expect(statusOf(at(1, 3), added)).toBe('modified');
    expect(
      statusOf({ ...at(2, 3), inherited: { path: '/r/b.ts', owner: 'B' } }, added),
    ).toBeUndefined();
  });

  it('has the symbols’ names in the colours of what changed, as it’s had', async () => {
    const changes = signal<ReturnType<typeof changesSince>>([]);
    void openStructure('shapes.ts', SYMBOLS, place(9), undefined, undefined, () => changes.get());
    await popupItems();
    const statuses = () =>
      [...document.querySelectorAll('.cerebro-popup-item__label')].map(
        (label) => /playground-change--(\w+)/.exec(label.className)?.[1],
      );
    expect(statuses()).toEqual([undefined, undefined, undefined, undefined]);
    // The third line's new: `area`'s own, and a change of the class it's in.
    changes.set(changesSince('a\nb\nd\ne\nf\ng\n', 'a\nb\nc\nd\ne\nf\ng\n'));
    await expect.poll(statuses).toEqual(['modified', undefined, 'modified', undefined]);
    await closeAll();
  });
});
