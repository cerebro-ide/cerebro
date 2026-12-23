import { effect } from '@cerebro-ide/reactive';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_POLICY,
  EditorArea,
  EditorGroup,
  EditorSplit,
  MIN_PANE,
  type EditorNode,
  type Tab,
  type TabPolicy,
} from '../src/index.js';

const tab = (id: string) => ({ id, title: id });
const ids = (group: EditorGroup) => group.tabs.map((t) => t.id);

/** A compact picture of the tree: groups as [tabs], splits as h(...) or v(...). */
function shape(node: EditorNode): string {
  if (node instanceof EditorGroup) return `[${ids(node).join(',')}]`;
  return `${node.orientation === 'horizontal' ? 'h' : 'v'}(${node.children.map(shape).join(' ')})`;
}

function split(area: EditorArea): EditorSplit {
  return area.root as EditorSplit;
}

describe('EditorArea: tabs', () => {
  it('starts with one empty group', () => {
    const area = new EditorArea();
    expect(shape(area.root)).toBe('[]');
    expect(area.activeGroup.activeTab).toBeUndefined();
  });

  it('opens after the active tab and activates', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    area.open(tab('b'));
    area.activate(area.activeGroupId, 'a');
    area.open(tab('c'));
    expect(ids(area.activeGroup)).toEqual(['a', 'c', 'b']);
    expect(area.activeGroup.activeTab?.id).toBe('c');
  });

  it('activates a tab that is already open', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    area.open(tab('b'));
    area.open(tab('a'));
    expect(ids(area.activeGroup)).toEqual(['a', 'b']);
    expect(area.activeGroup.active).toBe('a');
  });

  it('rejects unknown groups and tabs', () => {
    const area = new EditorArea();
    expect(() => area.group('nope')).toThrow('Unknown editor group');
    expect(() => {
      area.activate(area.activeGroupId, 'nope');
    }).toThrow('has no tab');
    expect(() => area.split(area.activeGroupId, 'right', 'nope')).toThrow('has no tab');
    expect(() => {
      area.move('nope', area.activeGroupId, area.activeGroupId);
    }).toThrow('has no tab');
    expect(() => {
      area.resize('nope', []);
    }).toThrow('Unknown editor split');
  });

  it('closes, activating the next tab, or the previous for the last', () => {
    const area = new EditorArea();
    for (const id of ['a', 'b', 'c']) area.open(tab(id));
    const group = area.activeGroup;
    area.activate(group.id, 'b');
    area.close(group.id, 'b');
    expect(group.active).toBe('c');
    area.close(group.id, 'c');
    expect(group.active).toBe('a');
    area.close(group.id, 'nope');
    area.open(tab('d'));
    area.activate(group.id, 'a');
    area.close(group.id, 'd');
    expect(group.active).toBe('a');
  });

  it('replaces a tab in its place in every group with it, active where it was', () => {
    const area = new EditorArea();
    for (const id of ['a', 'b', 'c']) area.open(tab(id));
    const first = area.activeGroup;
    const second = area.split(first.id, 'right', 'b');
    area.activate(first.id, 'c');
    area.replaceTab('b', { id: 'n', title: 'n.ts' });
    expect(ids(first)).toEqual(['a', 'n', 'c']);
    expect(first.active).toBe('c');
    expect(ids(second)).toEqual(['n']);
    expect(second.active).toBe('n');
    expect(second.activeTab?.title).toBe('n.ts');
    // One open nowhere: nothing.
    area.replaceTab('nope', tab('x'));
    expect(ids(first)).toEqual(['a', 'n', 'c']);
  });

  it('keeps the last group when its last tab closes', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    area.close(area.activeGroupId, 'a');
    expect(shape(area.root)).toBe('[]');
    expect(area.activeGroup.active).toBeUndefined();
  });
});

describe('EditorArea: reopening closed tabs', () => {
  it('opens the last closed first, where each was, once each', () => {
    const area = new EditorArea();
    area.reopen();
    expect(shape(area.root)).toBe('[]');
    for (const id of ['a', 'b', 'c']) area.open(tab(id));
    const close = (id: string, gone?: boolean) => {
      area.close(area.activeGroupId, id, gone);
    };
    close('a');
    close('c');
    area.reopen();
    expect(shape(area.root)).toBe('[b,c]');
    expect(area.activeGroup.active).toBe('c');
    // Closed, opened, and closed again: once. Opened otherwise since: not again.
    close('c');
    area.open(tab('c'));
    expect(area.reopenable.map((c) => c.tab.id)).toEqual(['a']);
    area.reopen();
    expect(shape(area.root)).toBe('[a,b,c]');
    area.reopen();
    expect(shape(area.root)).toBe('[a,b,c]');
  });

  it('skips one gone, follows one renamed, and leaves out one still in another group', () => {
    const area = new EditorArea();
    for (const id of ['a', 'b', 'c']) area.open(tab(id));
    const group = area.activeGroupId;
    area.split(group, 'right', 'c');
    area.close(group, 'c');
    expect(area.reopenable).toEqual([]);
    area.close(group, 'a');
    area.close(group, 'b', true);
    expect(area.reopenable.map((c) => c.tab.id)).toEqual(['a']);
    area.open(tab('d'));
    area.close(area.activeGroupId, 'd');
    area.replaceTab('a', tab('z'));
    expect(area.reopenable.map((c) => c.tab.id)).toEqual(['d', 'z']);
  });
});

describe('EditorArea: the preview tab', () => {
  it('has the file previewed last, in the place of the one before', () => {
    const closed: string[] = [];
    const area = new EditorArea((t) => closed.push(t.id));
    area.open(tab('a'));
    area.preview(tab('b'));
    area.open(tab('c'));
    expect(area.activeGroup.preview).toBe('b');
    area.preview(tab('d'));
    expect([ids(area.activeGroup), area.activeGroup.active, closed]).toEqual([
      ['a', 'd', 'c'],
      'd',
      ['b'],
    ]);
    // One open already is shown, the preview left as it is.
    area.preview(tab('a'));
    expect([ids(area.activeGroup), area.activeGroup.active]).toEqual([['a', 'd', 'c'], 'a']);
    expect(area.activeGroup.preview).toBe('d');
    // A file renamed is still the one previewed.
    area.replaceTab('d', tab('e'));
    expect(area.activeGroup.preview).toBe('e');
    area.close(area.activeGroupId, 'e');
    expect(area.activeGroup.preview).toBeUndefined();
  });

  it('isn’t one any more once it’s opened, or kept', () => {
    const area = new EditorArea();
    for (const keep of [
      () => {
        area.open(tab('a'));
      },
      () => {
        area.endPreview('a');
      },
    ]) {
      area.preview(tab('a'));
      expect(area.activeGroup.preview).toBe('a');
      // Another's isn't it.
      area.endPreview('b');
      expect(area.activeGroup.preview).toBe('a');
      keep();
      expect(area.activeGroup.preview).toBeUndefined();
      area.close(area.activeGroupId, 'a');
    }
  });

  it('is told of as closed only once it’s in no group, and is saved', () => {
    const closed: string[] = [];
    const area = new EditorArea((t) => closed.push(t.id));
    area.preview(tab('a'));
    const left = area.activeGroupId;
    area.split(left, 'right', 'a');
    area.activate(left, 'a');
    area.preview(tab('b'));
    expect([shape(area.root), closed]).toEqual(['h([b] [a])', []]);
    const restored = new EditorArea();
    restored.restore(area.state());
    expect(restored.groups.map((group) => group.preview)).toEqual(['b', undefined]);
  });
});

describe('EditorArea: splits', () => {
  it('splits right and down, with a copy of a tab', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    const first = area.activeGroupId;
    const right = area.split(first, 'right', 'a');
    expect(shape(area.root)).toBe('h([a] [a])');
    expect(area.activeGroupId).toBe(right.id);
    area.split(right.id, 'down');
    expect(shape(area.root)).toBe('h([a] v([a] []))');
  });

  it('splits left and up, putting the new group first', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    const first = area.activeGroupId;
    const left = area.split(first, 'left');
    expect(shape(area.root)).toBe('h([] [a])');
    expect(area.groups[0]).toBe(left);
    area.split(left.id, 'left');
    expect(shape(area.root)).toBe('h([] [] [a])');
    expect(split(area).sizes).toEqual([0.25, 0.25, 0.5]);
    area.split(first, 'up');
    expect(shape(area.root)).toBe('h([] [] v([] [a]))');
  });

  it('moves a tab into a new split', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    area.open(tab('b'));
    const first = area.activeGroupId;
    area.moveToSplit('b', first, first, 'right');
    expect(shape(area.root)).toBe('h([a] [b])');
    expect(area.activeGroup.active).toBe('b');
    const right = area.activeGroupId;
    area.moveToSplit('a', first, right, 'down');
    expect(shape(area.root)).toBe('v([b] [a])');
  });

  it('does not split a group’s only tab off itself', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    area.moveToSplit('a', area.activeGroupId, area.activeGroupId, 'left');
    expect(shape(area.root)).toBe('[a]');
  });

  it('activates the group at the right, whatever it’s split in, or splits one off', () => {
    const area = new EditorArea();
    const first = area.activeGroupId;
    // Empty: what's opened next goes there.
    area.activateRight();
    expect(shape(area.root)).toBe('[]');
    area.open(tab('a'));
    area.activateRight();
    area.open(tab('b'));
    expect(shape(area.root)).toBe('h([a] [b])');
    const second = area.activeGroupId;
    // The one there, from the left; from a group below too, to the first of several.
    const below = area.split(first, 'down', 'a').id;
    area.split(second, 'down', 'b');
    area.activate(below, 'a');
    area.activateRight();
    expect(area.activeGroupId).toBe(second);
    // From the last, a new one.
    area.activateRight();
    area.open(tab('c'));
    expect(shape(area.root)).toBe('h(v([a] [a]) v(h([b] [c]) [b]))');
  });

  it('adds a sibling for a split in the same direction, sharing its space', () => {
    const area = new EditorArea();
    const first = area.activeGroupId;
    const second = area.split(first, 'right');
    area.split(second.id, 'right');
    expect(shape(area.root)).toBe('h([] [] [])');
    expect(split(area).sizes).toEqual([0.5, 0.25, 0.25]);
  });

  it('removes an emptied group and collapses its split', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    const right = area.split(area.activeGroupId, 'right', 'a');
    area.close(right.id, 'a');
    expect(shape(area.root)).toBe('[a]');
    expect(area.activeGroup).toBe(area.root);
  });

  it('merges a collapsed split into a parent of the same direction', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    const a = area.activeGroupId;
    const b = area.split(a, 'right', 'a');
    const c = area.split(b.id, 'down', 'a');
    area.split(c.id, 'right', 'a');
    expect(shape(area.root)).toBe('h([a] v([a] h([a] [a])))');
    area.close(b.id, 'a');
    expect(shape(area.root)).toBe('h([a] [a] [a])');
    const sizes = split(area).sizes;
    expect(sizes.reduce((x, y) => x + y)).toBeCloseTo(1);
    expect(sizes[0]).toBeCloseTo(0.5);
  });

  it('activates the neighbour that took a removed group’s space', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    const first = area.activeGroupId;
    const second = area.split(first, 'right', 'a');
    const third = area.split(second.id, 'right', 'a');
    area.close(second.id, 'a');
    expect(area.activeGroupId).toBe(third.id);
    area.activate(third.id, 'a');
    area.close(third.id, 'a');
    expect(area.activeGroupId).toBe(first);
  });

  it('activates the first group of a following neighbour', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    const first = area.activeGroupId;
    const second = area.split(first, 'right', 'a');
    const below = area.split(second.id, 'down', 'a');
    area.activate(first, 'a');
    area.close(first, 'a');
    expect(area.activeGroupId).toBe(second.id);
    expect(shape(area.root)).toBe('v([a] [a])');
    expect(area.groups.map((g) => g.id)).toEqual([second.id, below.id]);
  });

  it('resizes, with a minimum and normalized', () => {
    const area = new EditorArea();
    area.split(area.activeGroupId, 'right');
    const id = split(area).id;
    area.resize(id, [3, 1]);
    expect(split(area).sizes).toEqual([0.75, 0.25]);
    area.resize(id, [1, 0]);
    expect(split(area).sizes[1]).toBeCloseTo(MIN_PANE / (1 + MIN_PANE));
    expect(() => {
      area.resize(id, [1]);
    }).toThrow('has 2 children, got 1 sizes');
  });
});

describe('EditorArea: a group maximized', () => {
  /** Two groups side by side, 30 to 70, the second over a third. */
  const splitTwice = () => {
    const area = new EditorArea();
    area.open(tab('a'));
    const first = area.activeGroup;
    const second = area.split(first.id, 'right', 'a');
    const third = area.split(second.id, 'down', 'a');
    const outer = area.root as EditorSplit;
    const inner = outer.children[1] as EditorSplit;
    area.resize(outer.id, [0.3, 0.7]);
    return { area, first, second, third, outer, inner };
  };

  it('has the space of every split it’s in, and gives it back', () => {
    const { area, first, third, outer, inner } = splitTwice();
    area.toggleMaximized(third.id);
    expect(outer.sizes).toEqual([MIN_PANE, 1 - MIN_PANE]);
    expect(inner.sizes).toEqual([MIN_PANE, 1 - MIN_PANE]);
    expect(area.maximized?.group).toBe(third.id);
    // Saved as they'll be put back.
    expect((area.state().root as { sizes: number[] }).sizes).toEqual([0.3, 0.7]);
    // Another in its place: the sizes before both are kept.
    area.toggleMaximized(first.id);
    expect(outer.sizes).toEqual([1 - MIN_PANE, MIN_PANE]);
    expect(inner.sizes).toEqual([0.5, 0.5]);
    area.toggleMaximized(first.id);
    expect(outer.sizes).toEqual([0.3, 0.7]);
    expect(area.maximized).toBeUndefined();
  });

  it('ends as a split is made, resized or goes', () => {
    const { area, first, second, third, outer, inner } = splitTwice();
    area.toggleMaximized(first.id);
    const fourth = area.split(first.id, 'right', 'a');
    expect(outer.sizes).toEqual([0.15, 0.15, 0.7]);
    area.toggleMaximized(third.id);
    area.close(fourth.id, 'a');
    expect(area.maximized).toBeUndefined();
    expect(inner.sizes).toEqual([0.5, 0.5]);
    area.toggleMaximized(second.id);
    area.resize(inner.id, [0.4, 0.6]);
    expect(area.maximized).toBeUndefined();
    area.toggleMaximized(second.id);
    expect(area.maximized?.before.get(inner.id)).toEqual([0.4, 0.6]);
    area.restore(area.state());
    expect(area.maximized).toBeUndefined();
  });

  it('is nothing for a group alone', () => {
    const area = new EditorArea();
    area.toggleMaximized(area.activeGroupId);
    expect(area.maximized).toBeUndefined();
  });
});

describe('EditorArea: unsplitting', () => {
  const tab = (id: string): Tab => ({ id, title: id });
  /** a and b, split right to c, that one split down to b and an empty one. */
  function areaOf() {
    const closed: string[] = [];
    const area = new EditorArea((t) => closed.push(t.id));
    const left = area.activeGroup;
    area.open(tab('a'));
    area.open(tab('b'));
    const right = area.split(left.id, 'right');
    area.open(tab('c'));
    const below = area.split(right.id, 'down', 'c');
    area.open(tab('b'));
    const empty = area.split(below.id, 'down');
    return { area, closed, left, right, below, empty };
  }

  it('makes a group and those split from it one, its active tab still active', () => {
    const { area, closed, left, right } = areaOf();
    area.unsplit(right.id);
    expect(area.groups.map(ids)).toEqual([
      ['a', 'b'],
      ['c', 'b'],
    ]);
    expect([right.active, area.activeGroupId]).toEqual(['c', right.id]);
    area.unsplit(left.id);
    expect(area.root).toBe(left);
    expect([ids(left), left.active, closed]).toEqual([['a', 'b', 'c'], 'b', []]);
    // Alone: nothing to do.
    area.unsplit(left.id);
    expect(area.root).toBe(left);
  });

  it('makes them all one, an empty one taking what the others have', () => {
    const { area, empty } = areaOf();
    area.unsplit(empty.id, true);
    expect(area.root).toBe(empty);
    expect([...ids(empty)].sort()).toEqual(['a', 'b', 'c']);
    expect(empty.active).toBeDefined();
  });

  it('knows each group’s neighbours, round the ends', () => {
    const { area, left, right, empty } = areaOf();
    expect(area.neighbour(left.id)).toBe(right);
    expect(area.neighbour(left.id, -1)).toBe(empty);
    expect(area.neighbour(empty.id)).toBe(left);
  });
});

describe('EditorArea: moving tabs', () => {
  it('reorders within a group', () => {
    const area = new EditorArea();
    for (const id of ['a', 'b', 'c']) area.open(tab(id));
    const g = area.activeGroupId;
    area.move('a', g, g);
    expect(ids(area.activeGroup)).toEqual(['b', 'c', 'a']);
    area.move('a', g, g, 0);
    expect(ids(area.activeGroup)).toEqual(['a', 'b', 'c']);
    area.move('c', g, g, 99);
    expect(ids(area.activeGroup)).toEqual(['a', 'b', 'c']);
  });

  it('moves to another group, removing an emptied source', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    area.open(tab('b'));
    const left = area.activeGroupId;
    const right = area.split(left, 'right', 'a');
    area.move('b', left, right.id, 0);
    expect(shape(area.root)).toBe('h([a] [b,a])');
    expect(area.activeGroupId).toBe(right.id);
    expect(right.active).toBe('b');
    area.move('a', left, right.id);
    expect(shape(area.root)).toBe('[b,a]');
    expect(right.active).toBe('a');
  });
});

describe('EditorArea: moving to the end', () => {
  it('appends when no index is given', () => {
    const area = new EditorArea();
    area.open(tab('a'));
    area.open(tab('b'));
    const left = area.activeGroupId;
    const right = area.split(left, 'right', 'a');
    area.move('b', left, right.id);
    expect(ids(right)).toEqual(['a', 'b']);
  });
});

describe('EditorArea: reactivity', () => {
  it('updates effects that read the tree', () => {
    const area = new EditorArea();
    const seen: string[] = [];
    effect(() => {
      seen.push(`${shape(area.root)} ${area.activeGroup.activeTab?.id ?? '-'}`);
      return undefined;
    });
    area.open(tab('a'));
    area.split(area.activeGroupId, 'right', 'a');
    expect(seen).toEqual(['[] -', '[a] a', 'h([a] [a]) a']);
  });
});

describe('EditorArea: a policy', () => {
  const area = (policy: Partial<TabPolicy>) =>
    new EditorArea(undefined, () => ({ ...DEFAULT_POLICY, ...policy }));
  const opened = (policy: Partial<TabPolicy>, ...names: string[]) => {
    const made = area(policy);
    for (const name of names) made.open(tab(name));
    return made;
  };

  it('opens tabs after the active one, at the end, or by their titles', () => {
    const at = (order: TabPolicy['order']) => {
      const made = opened({ order }, 'c', 'a');
      made.activate(made.activeGroupId, 'c');
      made.open(tab('b'));
      return ids(made.activeGroup);
    };
    expect(at('afterActive')).toEqual(['c', 'b', 'a']);
    expect(at('atEnd')).toEqual(['c', 'a', 'b']);
    expect(at('sorted')).toEqual(['a', 'b', 'c']);
    // Those that stay first; a preview's too, a tab moved from another group, and one reopened.
    const sorted = opened({ order: 'sorted', stays: (id) => id === 'z' }, 'z', 'b', 'd');
    sorted.preview(tab('c'));
    expect(ids(sorted.activeGroup)).toEqual(['z', 'b', 'c', 'd']);
    sorted.preview(tab('a'));
    expect(ids(sorted.activeGroup)).toEqual(['z', 'a', 'b', 'd']);
    const first = sorted.activeGroupId;
    const other = sorted.split(first, 'right', 'b');
    sorted.open(tab('c'), other.id);
    sorted.move('c', other.id, first);
    expect(ids(sorted.group(first))).toEqual(['z', 'a', 'b', 'c', 'd']);
    sorted.close(first, 'c');
    sorted.reopen();
    expect(ids(sorted.group(first))).toEqual(['z', 'a', 'b', 'c', 'd']);
  });

  it('closes the tab not used for longest over the limit, those that stay aside', () => {
    const made = opened({ limit: 3, stays: (id) => id.startsWith('k') }, 'k1', 'a', 'k2', 'b', 'c');
    const group = made.activeGroup;
    made.activate(group.id, 'a');
    made.open(tab('d'));
    expect(ids(group)).toEqual(['k1', 'a', 'd', 'k2', 'c']);
    // It can be reopened.
    expect(made.reopenable.map((c) => c.tab.id)).toEqual(['b']);
    // One that stays takes no other's place.
    made.open(tab('k3'));
    expect(ids(group)).toEqual(['k1', 'a', 'd', 'k3', 'k2', 'c']);
    // One tab at most: the file shown alone.
    const one = opened({ limit: 1 }, 'a', 'b');
    expect(ids(one.activeGroup)).toEqual(['b']);
  });

  it('settles what’s open as it changes, those never shown closed first', () => {
    let policy = DEFAULT_POLICY;
    const made = new EditorArea(undefined, () => policy);
    const tabs = ['d', 'b', 'c', 'a'].map(tab);
    made.restore({ root: { kind: 'group', tabs, active: 'c' }, activeGroup: 0 });
    made.activate(made.activeGroupId, 'a');
    policy = { ...policy, order: 'sorted', limit: 2 };
    made.settle();
    expect(ids(made.activeGroup)).toEqual(['a', 'c']);
  });

  it('shows the tab on the right, on the left, or the last used once the active one closes', () => {
    const next = (afterClose: TabPolicy['afterClose'], used: string[], closed: string) => {
      const made = opened({ afterClose }, 'a', 'b', 'c', 'd');
      for (const id of [...used, closed]) made.activate(made.activeGroupId, id);
      made.close(made.activeGroupId, closed);
      return made.activeGroup.active;
    };
    expect(next('right', ['a'], 'c')).toBe('d');
    expect(next('right', ['a'], 'd')).toBe('c');
    expect(next('left', ['a'], 'c')).toBe('b');
    expect(next('left', ['d'], 'a')).toBe('b');
    expect(next('recent', ['a'], 'c')).toBe('a');
    // Renamed since, it's still the last used; none used, as on the right.
    const made = opened({ afterClose: 'recent' }, 'a', 'b', 'c');
    made.activate(made.activeGroupId, 'a');
    made.activate(made.activeGroupId, 'c');
    made.replaceTab('a', tab('x'));
    made.close(made.activeGroupId, 'c');
    expect(made.activeGroup.active).toBe('x');
    made.restore({ root: { kind: 'group', tabs: ['a', 'b'].map(tab), active: 'a' } });
    made.close(made.activeGroupId, 'a');
    expect(made.activeGroup.active).toBe('b');
  });
});
