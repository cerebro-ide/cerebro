import { effect } from '@cerebro-ide/reactive';
import { describe, expect, it } from 'vitest';
import { TreeModel, type TreeSource } from '../src/index.js';

interface Item {
  path: string;
  children?: Item[];
}

/** A folder tree from nested names: `{ src: { a: null } }` gives src/ with the file src/a. */
function tree(spec: Record<string, unknown>, parent = ''): Item[] {
  return Object.entries(spec).map(([name, children]) => {
    const path = parent ? `${parent}/${name}` : name;
    return children === null
      ? { path }
      : { path, children: tree(children as Record<string, unknown>, path) };
  });
}

const FILES = tree({
  src: { ui: { 'tree.tsx': null, 'menu.tsx': null }, 'main.ts': null },
  docs: { 'plan.md': null },
  'README.md': null,
});

function source(
  roots: Item[],
  options: { async?: boolean; slow?: boolean; fail?: string } = {},
): TreeSource<Item> {
  return {
    children: (node) => {
      if (node && node.path === options.fail) throw new Error(`can't read ${node.path}`);
      const children = node ? (node.children ?? []) : roots;
      if (options.slow)
        return new Promise((resolve) =>
          setTimeout(() => {
            resolve(children);
          }, 20),
        );
      return options.async ? Promise.resolve(children) : children;
    },
    key: (node) => node.path,
    isLeaf: (node) => node.children === undefined,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));
const shown = (model: TreeModel<Item>) =>
  model.rows.map((r) => `${'  '.repeat(r.depth)}${r.key.split('/').at(-1) ?? ''}`);
const find = (path: string, items = FILES): Item => {
  for (const item of items) {
    if (item.path === path) return item;
    if (item.children && path.startsWith(`${item.path}/`)) return find(path, item.children);
  }
  throw new Error(path);
};

describe('TreeModel', () => {
  it('shows what loads together at once, not a folder at a time', async () => {
    const folders = Object.fromEntries(
      Array.from({ length: 50 }, (_, i) => [`f${String(i)}`, { 'a.ts': null }]),
    );
    const roots = tree(folders);
    const model = new TreeModel(source(roots));
    let drawn = 0;
    const drawing = effect(() => {
      drawn += Number(model.rows.length > 0);
      return undefined;
    });
    // As a search's results are opened; then Expand All.
    for (const root of roots.slice(0, 25)) model.expand(root);
    await settle();
    expect(model.rows).toHaveLength(75);
    const opened = drawn;
    await model.expandAll();
    expect(model.rows).toHaveLength(100);
    // All at once; then as they're marked open, and with their children.
    expect([opened, drawn - opened]).toEqual([1, 2]);
    drawing.dispose();
  });

  it('shows the roots, and a folder’s children once it’s expanded', async () => {
    const model = new TreeModel(source(FILES));
    await settle();
    expect(shown(model)).toEqual(['src', 'docs', 'README.md']);
    model.expand(find('src'));
    await settle();
    model.expand(find('src/ui'));
    await settle();
    expect(shown(model)).toEqual([
      'src',
      '  ui',
      '    tree.tsx',
      '    menu.tsx',
      '  main.ts',
      'docs',
      'README.md',
    ]);
    model.collapse(find('src'));
    expect(shown(model)).toEqual(['src', 'docs', 'README.md']);
    // Expanding again shows what was loaded and open inside.
    model.toggle(find('src'));
    expect(shown(model)).toHaveLength(7);
    model.expand(find('README.md'));
    expect(shown(model)).toHaveLength(7);
  });

  it('can be made where what reads it runs again when it changes, which its loading doesn’t do', async () => {
    let runs = 0;
    const stop = effect(() => {
      // Each run would make another, which would run it again: stopped, so the test ends.
      if (++runs < 5) new TreeModel(source(FILES, { async: true }));
    });
    await settle();
    stop.dispose();
    expect(runs).toBe(1);
  });

  it('reveals a node by the keys down to it, expanding and loading the folders on the way', async () => {
    const model = new TreeModel(source(FILES, { async: true }));
    expect(await model.reveal(['src', 'src/ui', 'src/ui/menu.tsx'])).toBe(true);
    expect(model.selected).toBe('src/ui/menu.tsx');
    expect(shown(model)).toEqual([
      'src',
      '  ui',
      '    tree.tsx',
      '    menu.tsx',
      '  main.ts',
      'docs',
      'README.md',
    ]);
    // Its roots still loading as it's asked: once they've loaded.
    const loading = new TreeModel(source(FILES, { async: true, slow: true }));
    expect(await loading.reveal(['docs'])).toBe(true);
    // One on the way that has no row of its own is passed over.
    expect(await loading.reveal(['src', 'src/none', 'src/ui', 'src/ui/menu.tsx'])).toBe(true);
    // What isn't there: nothing selected anew.
    expect(await model.reveal(['src', 'src/gone.ts'])).toBe(false);
    expect(await model.reveal([])).toBe(false);
    expect(model.selected).toBe('src/ui/menu.tsx');
  });

  it('lists every node loaded, collapsed or not, in order, with the keys down to each', async () => {
    const model = new TreeModel(source(FILES, { async: true }));
    await model.reveal(['src', 'src/ui', 'src/ui/menu.tsx']);
    model.collapse(find('src'));
    expect(model.loadedNodes.map((n) => n.keys)).toEqual([
      ['src'],
      ['src', 'src/ui'],
      ['src', 'src/ui', 'src/ui/tree.tsx'],
      ['src', 'src/ui', 'src/ui/menu.tsx'],
      ['src', 'src/main.ts'],
      ['docs'],
      ['README.md'],
    ]);
    expect(model.loadedNodes[4]?.node).toBe(find('src/main.ts'));
  });

  it('loads children lazily, once, marking a folder that’s loading', async () => {
    let calls = 0;
    const base = source(FILES, { async: true });
    const model = new TreeModel<Item>({
      ...base,
      children: (node) => {
        calls++;
        return base.children(node);
      },
    });
    await settle();
    model.expand(find('docs'));
    expect(model.rows.find((r) => r.key === 'docs')?.loading).toBe(true);
    await settle();
    expect(model.rows.find((r) => r.key === 'docs')?.loading).toBe(false);
    model.collapse(find('docs'));
    model.expand(find('docs'));
    await model.load(find('docs'));
    expect(calls).toBe(2);
    await model.load(find('docs'), true);
    expect(calls).toBe(3);
  });

  it('reads again a reload asked for while loading, once for all asked meanwhile', async () => {
    let roots = tree({ 'a.ts': null });
    let calls = 0;
    const model = new TreeModel<Item>({
      ...source(FILES),
      children: () => {
        calls++;
        return Promise.resolve(roots);
      },
    });
    roots = tree({ 'a.ts': null, 'b.ts': null });
    const first = model.load(undefined, true);
    roots = tree({ 'a.ts': null, 'b.ts': null, 'c.ts': null });
    const second = model.load(undefined, true);
    expect(model.load(undefined, true)).toBe(second);
    expect(model.load(undefined)).not.toBe(second);
    await Promise.all([first, second]);
    expect(shown(model)).toEqual(['a.ts', 'b.ts', 'c.ts']);
    // The first read, the one under way, and one more.
    expect(calls).toBe(2);
  });

  it('keeps why a folder couldn’t be read, and tries again on reload', async () => {
    const model = new TreeModel(source(FILES, { fail: 'docs' }));
    await settle();
    model.expand(find('docs'));
    await settle();
    expect(model.errors.get('docs')).toBe("can't read docs");
    expect(shown(model)).toEqual(['src', 'docs', 'README.md']);
    const odd = new TreeModel<Item>({
      ...source(FILES),
      children: () => Promise.reject(new Error('gone')),
    });
    await settle();
    expect(odd.errors.size).toBe(1);
    const stringly = new TreeModel<Item>({
      ...source(FILES),
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a careless source
      children: () => Promise.reject('plain'),
    });
    await settle();
    expect([...stringly.errors.values()]).toEqual(['plain']);
  });

  it('moves the selection up and down, stopping at the ends', async () => {
    const model = new TreeModel(source(FILES));
    await settle();
    model.move(1);
    expect(model.selected).toBe('src');
    model.move(5);
    expect(model.selected).toBe('README.md');
    model.move(-1);
    expect(model.selected).toBe('docs');
    model.edge(false);
    expect(model.selected).toBe('src');
    model.edge(true);
    expect(model.selected).toBe('README.md');
    const empty = new TreeModel(source([]));
    await settle();
    empty.move(1);
    empty.edge(true);
    expect(empty.selected).toBeUndefined();
  });

  it('steps in and out with Right and Left', async () => {
    const model = new TreeModel(source(FILES));
    await settle();
    model.select('src');
    model.right();
    await settle();
    expect(model.rows[0]?.expanded).toBe(true);
    model.right();
    expect(model.selected).toBe('src/ui');
    model.right();
    await settle();
    model.right();
    expect(model.selected).toBe('src/ui/tree.tsx');
    // A file: nothing to open.
    model.right();
    expect(model.selected).toBe('src/ui/tree.tsx');
    model.left();
    expect(model.selected).toBe('src/ui');
    model.left();
    expect(shown(model)).not.toContain('    tree.tsx');
    model.left();
    expect(model.selected).toBe('src');
    model.left();
    model.left();
    expect(model.selected).toBe('src');
    model.select(undefined);
    model.left();
    model.right();
    expect(model.selected).toBeUndefined();
  });

  it('moves a selection inside a collapsed folder to the folder', async () => {
    const model = new TreeModel(source(FILES));
    await settle();
    model.expand(find('src'));
    await settle();
    model.select('src/main.ts');
    model.collapse(find('src'));
    expect(model.selected).toBe('src');
    model.select('docs');
    model.expand(find('src'));
    model.collapse(find('src'));
    expect(model.selected).toBe('docs');
    // Collapsing what isn't showing changes nothing else.
    model.collapse(find('src/ui'));
    expect(model.selected).toBe('docs');
  });
});

describe('TreeModel, several rows selected', () => {
  async function opened() {
    const model = new TreeModel(source(FILES));
    await settle();
    model.expand(find('src'));
    await settle();
    // src, ui, main.ts, docs, README.md
    return model;
  }

  it('adds a row and takes one out, the lead the last added or the first left', async () => {
    const model = await opened();
    model.select('src/main.ts');
    model.toggleSelected('README.md');
    model.toggleSelected('src');
    expect(model.selectedKeys).toEqual(['src', 'src/main.ts', 'README.md']);
    expect(model.selected).toBe('src');
    model.toggleSelected('src');
    expect(model.selectedKeys).toEqual(['src/main.ts', 'README.md']);
    expect(model.selected).toBe('src/main.ts');
    model.toggleSelected('README.md');
    // The last one stays.
    model.toggleSelected('src/main.ts');
    expect(model.selectedKeys).toEqual(['src/main.ts']);
    expect(model.selectedNodes).toEqual([find('src/main.ts')]);
  });

  it('takes a range from the row last selected alone or added, up or down', async () => {
    const model = await opened();
    model.select('src/ui');
    model.extendTo('docs');
    expect(model.selectedKeys).toEqual(['src/ui', 'src/main.ts', 'docs']);
    expect(model.selected).toBe('docs');
    model.extendTo('src');
    expect(model.selectedKeys).toEqual(['src', 'src/ui']);
    model.toggleSelected('README.md');
    model.extendTo('docs');
    expect(model.selectedKeys).toEqual(['docs', 'README.md']);
    // A key that doesn't show changes nothing.
    model.extendTo('src/ui/menu.tsx');
    expect(model.selectedKeys).toEqual(['docs', 'README.md']);
  });

  it('starts a range at the row given, with nothing selected before', async () => {
    const model = await opened();
    model.extendTo('docs');
    expect(model.selectedKeys).toEqual(['docs']);
    model.extendTo('README.md');
    expect(model.selectedKeys).toEqual(['docs', 'README.md']);
  });

  it('extends with the keys that move, and selects every row', async () => {
    const model = await opened();
    model.select('src/ui');
    model.move(2, true);
    expect(model.selectedKeys).toEqual(['src/ui', 'src/main.ts', 'docs']);
    model.edge(false, true);
    expect(model.selectedKeys).toEqual(['src', 'src/ui']);
    model.edge(true);
    expect(model.selectedKeys).toEqual(['README.md']);
    model.selectAll();
    expect(model.selectedKeys).toEqual(['src', 'src/ui', 'src/main.ts', 'docs', 'README.md']);
    expect(model.selected).toBe('README.md');
    model.select(undefined);
    model.selectAll();
    expect(model.selected).toBe('src');
    expect(model.selectedKeys).toHaveLength(5);
  });

  it('selects nothing in a tree with no rows', async () => {
    const model = new TreeModel(source([]));
    await settle();
    model.selectAll();
    expect(model.selectedKeys).toEqual([]);
  });

  it('forgets rows hidden by a collapse, the lead among them moved to the folder', async () => {
    const model = await opened();
    model.select('src/main.ts');
    model.toggleSelected('src/ui');
    model.toggleSelected('docs');
    model.collapse(find('src'));
    expect(model.selectedKeys).toEqual(['docs']);
    model.expand(find('src'));
    model.select('src/main.ts');
    model.toggleSelected('docs');
    model.toggleSelected('src/ui');
    model.collapse(find('src'));
    expect(model.selectedKeys).toEqual(['src', 'docs']);
    expect(model.selected).toBe('src');
  });

  it('keeps the selected roots when everything collapses', async () => {
    const model = await opened();
    model.select('docs');
    model.toggleSelected('src/ui');
    model.collapseAll();
    expect(model.selectedKeys).toEqual(['src', 'docs']);
    expect(model.selected).toBe('src');
  });
});

describe('TreeModel, all at once', () => {
  it('refreshes the roots and every folder loaded before, keeping them expanded', async () => {
    let roots = tree({ src: { 'a.ts': null, lib: { 'b.ts': null } }, docs: { 'plan.md': null } });
    const model = new TreeModel<Item>({
      ...source([]),
      children: (node) => (node ? (node.children ?? []) : roots),
    });
    await settle();
    model.expand(roots[0] as Item);
    await settle();
    model.expand((roots[0] as Item).children?.[1] as Item);
    await settle();
    expect(shown(model)).toEqual(['src', '  a.ts', '  lib', '    b.ts', 'docs']);
    // A file added under lib, a folder never opened (docs) and one gone (src/lib's sibling).
    roots = tree({ src: { lib: { 'b.ts': null, 'c.ts': null } }, docs: { 'plan.md': null } });
    await model.refresh();
    expect(shown(model)).toEqual(['src', '  lib', '    b.ts', '    c.ts', 'docs']);
    expect(model.loaded.has('docs')).toBe(false);
  });

  it('keeps showing a folder’s children while it’s read again, not as loading', async () => {
    let answer: (items: Item[]) => void = () => undefined;
    const roots = tree({ src: { 'a.ts': null } });
    let slow = false;
    const model = new TreeModel<Item>({
      ...source([]),
      children: (node) =>
        !node
          ? roots
          : slow
            ? new Promise<Item[]>((resolve) => {
                answer = resolve;
              })
            : (node.children ?? []),
    });
    await settle();
    model.expand(roots[0] as Item);
    await settle();
    slow = true;
    const refreshed = model.refresh();
    await settle();
    expect(model.rows.map((r) => r.loading)).toEqual([false, false]);
    expect(shown(model)).toEqual(['src', '  a.ts']);
    answer(tree({ 'a.ts': null, 'b.ts': null }));
    await refreshed;
    expect(shown(model)).toEqual(['src', '  a.ts', '  b.ts']);
  });

  it('keeps a folder’s children as they were when they’re read again the same', async () => {
    let roots = [{ path: 'a' }, { path: 'b' }];
    const model = new TreeModel<Item>({
      ...source([]),
      children: () =>
        new Promise((resolve) =>
          setTimeout(() => {
            resolve(roots);
          }, 10),
        ),
    });
    // The roots as loaded: the list itself.
    const loadedRoots = () => model.loaded.get('\u0000root');
    await model.load(undefined);
    const first = loadedRoots();
    // Equal nodes, read anew: the list stays, so the rows aren't drawn again.
    roots = [{ path: 'a' }, { path: 'b' }];
    await model.refresh();
    expect(loadedRoots()).toBe(first);
    // A changed one, one with another field, one fewer, or another kind of node: read anew.
    for (const next of [
      [{ path: 'a' }, { path: 'c' }],
      [{ path: 'a' }, { path: 'c', children: [] }],
      [{ path: 'a' }],
      ['a' as unknown as Item],
    ]) {
      const before = loadedRoots();
      roots = next;
      await model.refresh();
      expect(loadedRoots()).not.toBe(before);
      expect(loadedRoots()).toEqual(next);
    }
    // The same node itself is the same.
    const same = loadedRoots();
    await model.refresh();
    expect(loadedRoots()).toBe(same);
    // A folder's children read anew, the same all the way down: kept; one changed below, not.
    roots = [{ path: 'd', children: [{ path: 'd/e' }] }] as Item[];
    await model.refresh();
    const nested = loadedRoots();
    roots = [{ path: 'd', children: [{ path: 'd/e' }] }] as Item[];
    await model.refresh();
    expect(loadedRoots()).toBe(nested);
    roots = [{ path: 'd', children: [{ path: 'd/f' }] }] as Item[];
    await model.refresh();
    expect(loadedRoots()).not.toBe(nested);
    // An object not made as data (a class's) is the same only as itself, and an array isn't an
    // object with the same fields.
    class Made {
      path = 'm';
    }
    for (const [one, other] of [
      [new Made(), new Made()],
      [
        { path: 'n', children: [] },
        { path: 'n', children: {} },
      ],
    ] as unknown as [Item, Item][]) {
      roots = [one];
      await model.refresh();
      const before = loadedRoots();
      roots = [other];
      await model.refresh();
      expect(loadedRoots()).not.toBe(before);
    }
    // Nodes that hold themselves are compared without going round for ever.
    const looped = (): Item => {
      const node = { path: 'o', children: [] as Item[] };
      node.children.push(node);
      return node;
    };
    roots = [looped()];
    await model.refresh();
    const loops = loadedRoots();
    roots = [looped()];
    await model.refresh();
    expect(loadedRoots()).not.toBe(loops);
  });

  it('loads, on a refresh, folders marked expanded before they showed', async () => {
    let roots: Item[] = [];
    const model = new TreeModel<Item>({
      ...source([]),
      children: (node) => (node ? (node.children ?? []) : roots),
    });
    await settle();
    // Expanded by key, as a view does for folders it wants open from the start.
    model.expanded.add('src');
    roots = tree({ src: { 'a.ts': null }, docs: { 'plan.md': null } });
    await model.refresh();
    expect(shown(model)).toEqual(['src', '  a.ts', 'docs']);
  });

  it('loads, with a folder’s children, those marked expanded before they showed', async () => {
    const model = new TreeModel(source(FILES, { async: true }));
    await settle();
    // As a view marks a folder to open when it first shows: before its parent's children load.
    model.expanded.add('src/ui');
    model.expand(find('src'));
    await settle();
    await settle();
    expect(shown(model)).toEqual([
      'src',
      '  ui',
      '    tree.tsx',
      '    menu.tsx',
      '  main.ts',
      'docs',
      'README.md',
    ]);
  });

  it('refreshes a tree whose roots can’t be read', async () => {
    const model = new TreeModel<Item>({
      ...source([]),
      children: () => {
        throw new Error('gone');
      },
    });
    await settle();
    await model.refresh();
    expect(model.rows).toEqual([]);
    expect([...model.errors.values()]).toEqual(['gone']);
  });

  it('expands everything, loading as it goes, and collapses everything', async () => {
    const model = new TreeModel(source(FILES, { async: true }));
    await settle();
    await model.expandAll();
    expect(shown(model)).toEqual([
      'src',
      '  ui',
      '    tree.tsx',
      '    menu.tsx',
      '  main.ts',
      'docs',
      '  plan.md',
      'README.md',
    ]);
    model.select('src/ui/menu.tsx');
    model.collapseAll();
    expect(shown(model)).toEqual(['src', 'docs', 'README.md']);
    expect(model.selected).toBe('src');
    // Nothing selected, or a root: the selection stays.
    model.select(undefined);
    model.collapseAll();
    expect(model.selected).toBeUndefined();
    model.select('README.md');
    model.collapseAll();
    expect(model.selected).toBe('README.md');
  });
});

describe('TreeModel, randomly', () => {
  it('keeps the selection on a row that shows, under expanded folders', async () => {
    const all: Item[] = [];
    const walk = (items: Item[]) => {
      for (const item of items) {
        all.push(item);
        if (item.children) walk(item.children);
      }
    };
    walk(FILES);
    for (let seed = 1; seed <= 50; seed++) {
      let state = seed;
      const next = () => (state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
      const model = new TreeModel(source(FILES));
      await settle();
      for (let step = 0; step < 60; step++) {
        const item = all[Math.floor(next() * all.length)] as Item;
        const ops = [
          () => {
            model.toggle(item);
          },
          () => {
            model.move(Math.floor(next() * 7) - 3);
          },
          () => {
            model.right();
          },
          () => {
            model.left();
          },
          () => {
            model.edge(next() < 0.5, next() < 0.5);
          },
          () => {
            model.move(Math.floor(next() * 7) - 3, true);
          },
          () => {
            const row = model.rows[Math.floor(next() * model.rows.length)];
            if (row) model.toggleSelected(row.key);
          },
          () => {
            const row = model.rows[Math.floor(next() * model.rows.length)];
            if (row) model.extendTo(row.key);
          },
          () => {
            model.selectAll();
          },
        ];
        (ops[Math.floor(next() * ops.length)] as () => void)();
        const rows = model.rows;
        if (model.selected !== undefined && !rows.some((r) => r.key === model.selected)) {
          throw new Error(`seed ${String(seed)}: selection ${model.selected} is hidden`);
        }
        if (model.selected !== undefined && !model.selection.has(model.selected)) {
          throw new Error(`seed ${String(seed)}: the lead ${model.selected} isn't selected`);
        }
        for (const key of model.selection) {
          if (!rows.some((r) => r.key === key)) {
            throw new Error(`seed ${String(seed)}: ${key}, selected, is hidden`);
          }
        }
        for (const row of rows) {
          const parent = row.key.slice(0, row.key.lastIndexOf('/'));
          if (row.depth > 0 && !model.expanded.has(parent)) {
            throw new Error(`seed ${String(seed)}: ${row.key} shows under a closed folder`);
          }
        }
      }
    }
  });
});
