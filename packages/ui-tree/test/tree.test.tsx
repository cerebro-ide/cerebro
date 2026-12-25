import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  TreeModel,
  treeRowHeight,
  TreeView,
  type TreeDrag,
  type TreeSource,
} from '../src/index.js';

interface Item {
  path: string;
  folder: boolean;
}

let cleanup: (() => void) | undefined;

afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  await userEvent.cleanup();
});

/**
 * A source: `count` files under `big/`, a small folder, and a file; or children that never come; or
 * nothing at all.
 */
function source(
  count: number,
  options: { slow?: boolean; empty?: boolean } = {},
): TreeSource<Item> {
  return {
    children: (node) => {
      if (options.slow && node) return new Promise(() => undefined);
      if (options.empty) return [];
      if (!node) {
        return [
          { path: 'big', folder: true },
          { path: 'small', folder: true },
          { path: 'top.md', folder: false },
        ];
      }
      if (node.path === 'small') return [{ path: 'small/a.ts', folder: false }];
      return Array.from({ length: count }, (_, i) => ({
        path: `big/file-${String(i).padStart(5, '0')}.ts`,
        folder: false,
      }));
    },
    key: (node) => node.path,
    isLeaf: (node) => !node.folder,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function mount(
  count = 10_000,
  options: {
    slow?: boolean;
    empty?: boolean;
    opensNothing?: boolean;
    menu?: (event: MouseEvent, node: Item) => void;
    openParents?: boolean | ((node: Item) => boolean);
    openSelected?: boolean;
    toggleOnClick?: () => boolean;
    drag?: TreeDrag<Item>;
  } = {},
) {
  const model = new TreeModel(source(count, options));
  const opened = vi.fn();
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 400px; height: 480px;';
  document.body.append(container);
  const handle = render(
    () => (
      <TreeView
        model={model}
        label="Project"
        row={(node) => <span class="test-name">{node.path.split('/').at(-1)}</span>}
        {...(options.opensNothing ? {} : { onOpen: opened })}
        rowClass={(node) => (node.folder ? 'test-folder' : undefined)}
        {...(options.menu ? { onContextMenu: options.menu } : {})}
        {...(options.openParents ? { openParents: options.openParents } : {})}
        {...(options.openSelected ? { openSelected: true } : {})}
        {...(options.toggleOnClick ? { toggleOnClick: options.toggleOnClick } : {})}
        {...(options.drag ? { drag: options.drag } : {})}
      />
    ),
    container,
  );
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  await settle();
  const tree = container.querySelector('.cerebro-tree') as HTMLElement;
  const rows = () => [...container.querySelectorAll<HTMLElement>('.cerebro-tree-row')];
  const row = (key: string) => container.querySelector(`[data-key="${key}"]`) as HTMLElement;
  const key = (k: string, mods: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', {
      key: k,
      ...mods,
      bubbles: true,
      cancelable: true,
    });
    tree.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { model, opened, tree, rows, row, key };
}

describe('TreeView', () => {
  it('spans every row across the widest one, so the selection reaches the end', async () => {
    const long = `${'a-very-long-folder-name-'.repeat(4)}end`;
    let roots: Item[] = [
      { path: long, folder: true },
      { path: 'short.ts', folder: false },
    ];
    const model = new TreeModel<Item>({
      children: (node) => (node ? [] : roots),
      key: (node) => node.path,
      isLeaf: (node) => !node.folder,
    });
    const container = document.createElement('div');
    container.style.cssText = 'position: fixed; left: 0; top: 0; width: 200px; height: 200px;';
    document.body.append(container);
    const handle = render(
      () => <TreeView model={model} label="Project" row={(node) => <span>{node.path}</span>} />,
      container,
    );
    cleanup = () => {
      handle.dispose();
      container.remove();
    };
    await settle();
    const tree = container.querySelector('.cerebro-tree') as HTMLElement;
    const short = container.querySelector('[data-key="short.ts"]') as HTMLElement;
    const longRow = container.querySelector(`[data-key="${long}"]`) as HTMLElement;
    expect(tree.scrollWidth).toBeGreaterThan(tree.clientWidth);
    // The rows are inset 12px either side, as WebStorm's.
    expect(short.getBoundingClientRect().width).toBe(tree.scrollWidth - 24);
    expect(longRow.scrollWidth).toBe(longRow.clientWidth);
    // Gone, they're back to the tree's width.
    roots = [{ path: 'short.ts', folder: false }];
    await model.refresh();
    await settle();
    expect(tree.scrollWidth).toBe(tree.clientWidth);
    const again = container.querySelector('[data-key="short.ts"]') as HTMLElement;
    expect(again.getBoundingClientRect().width).toBe(tree.clientWidth - 24);
  });

  it('widens as a row’s own content does, its rows the same', async () => {
    const model = new TreeModel<Item>({
      children: (node) => (node ? [] : [{ path: 'grows.ts', folder: false }]),
      key: (node) => node.path,
      isLeaf: (node) => !node.folder,
    });
    const growing = document.createElement('span');
    growing.textContent = 'short';
    const container = document.createElement('div');
    container.style.cssText = 'position: fixed; left: 0; top: 0; width: 200px; height: 200px;';
    document.body.append(container);
    const handle = render(
      () => <TreeView model={model} label="Project" row={() => growing} />,
      container,
    );
    cleanup = () => {
      handle.dispose();
      container.remove();
    };
    await settle();
    const tree = container.querySelector('.cerebro-tree') as HTMLElement;
    expect(tree.scrollWidth).toBe(tree.clientWidth);
    // Typed into, say: the row is the same one, its content wider than the tree.
    growing.textContent = `${'a-very-long-name-'.repeat(4)}end`;
    const row = container.querySelector('[data-key="grows.ts"]') as HTMLElement;
    await expect.poll(() => row.clientWidth).toBeGreaterThan(176);
    expect(row.scrollWidth).toBe(row.clientWidth);
    expect(tree.scrollWidth).toBeGreaterThan(tree.clientWidth);
  });

  it('keeps that width while scrolling down past the long row', async () => {
    const long = `${'a-very-long-folder-name-'.repeat(4)}end`;
    const files = Array.from({ length: 100 }, (_, i) => ({
      path: `f${String(i)}.ts`,
      folder: false,
    }));
    const model = new TreeModel<Item>({
      children: (node) => (node ? [] : [{ path: long, folder: true }, ...files]),
      key: (node) => node.path,
      isLeaf: (node) => !node.folder,
    });
    const container = document.createElement('div');
    container.style.cssText = 'position: fixed; left: 0; top: 0; width: 200px; height: 200px;';
    document.body.append(container);
    const handle = render(
      () => <TreeView model={model} label="Project" row={(node) => <span>{node.path}</span>} />,
      container,
    );
    cleanup = () => {
      handle.dispose();
      container.remove();
    };
    await settle();
    const tree = container.querySelector('.cerebro-tree') as HTMLElement;
    const wide = tree.scrollWidth;
    expect(wide).toBeGreaterThan(tree.clientWidth);
    // Far enough down that the long row isn't drawn.
    tree.scrollTop = 24 * 60;
    tree.dispatchEvent(new Event('scroll'));
    await settle();
    expect(container.querySelector(`[data-key="${long}"]`)).toBeNull();
    expect(tree.scrollWidth).toBe(wide);
    const row = container.querySelector('[data-key="f60.ts"]') as HTMLElement;
    expect(row.getBoundingClientRect().width).toBe(wide - 24);
  });

  it('draws only the rows in view, in a spacer as tall as all of them', async () => {
    const { model, tree, rows } = await mount();
    model.expand({ path: 'big', folder: true });
    await settle();
    expect(model.rows).toHaveLength(10_003);
    const spacer = tree.querySelector('.cerebro-tree__spacer') as HTMLElement;
    expect(spacer.style.height).toBe(`${String(10_003 * 24)}px`);
    // 480 px shows 20 rows; 8 more drawn below.
    expect(rows()).toHaveLength(28);
    tree.scrollTop = 24 * 5000;
    tree.dispatchEvent(new Event('scroll'));
    await settle();
    const keys = rows().map((r) => r.dataset['key']);
    expect(keys).toHaveLength(36);
    expect(keys[0]).toBe('big/file-04991.ts');
    expect(rows()[0]?.style.top).toBe(`${String(4992 * 24)}px`);
  });

  it('has its rows as high as the look says, as it changes', async () => {
    const { model, tree, rows } = await mount();
    model.expand({ path: 'big', folder: true });
    await settle();
    treeRowHeight.set(20);
    try {
      await settle();
      const spacer = tree.querySelector('.cerebro-tree__spacer') as HTMLElement;
      expect(spacer.style.height).toBe(`${String(10_003 * 20)}px`);
      expect(rows()[2]?.style.top).toBe('40px');
      expect(rows()[2]?.style.height).toBe('20px');
      // 480 px shows 24 of them; 8 more drawn below.
      expect(rows()).toHaveLength(32);
    } finally {
      treeRowHeight.set(24);
    }
  });

  it('indents by depth, and marks folders open or closed', async () => {
    const { model, row } = await mount(2);
    model.expand({ path: 'big', folder: true });
    await settle();
    expect(row('big').getAttribute('aria-expanded')).toBe('true');
    expect(row('small').getAttribute('aria-expanded')).toBe('false');
    expect(row('top.md').hasAttribute('aria-expanded')).toBe(false);
    expect(row('big/file-00000.ts').style.paddingLeft).toBe('19px');
    expect(row('big/file-00000.ts').getAttribute('aria-level')).toBe('2');
    expect(row('big/file-00000.ts').textContent).toBe('file-00000.ts');
  });

  it('selects on focus and moves with the keys, scrolling to the selection', async () => {
    const { model, tree, key } = await mount(100);
    tree.focus();
    expect(model.selected).toBe('big');
    expect(key('ArrowRight')).toBe(true);
    await settle();
    key('ArrowDown');
    expect(model.selected).toBe('big/file-00000.ts');
    key('PageDown');
    // A screen less one row: 20 rows show in 480 px.
    expect(model.selected).toBe('big/file-00019.ts');
    key('End');
    expect(model.selected).toBe('top.md');
    expect(tree.scrollTop).toBeGreaterThan(0);
    key('Home');
    expect(model.selected).toBe('big');
    expect(tree.scrollTop).toBe(0);
    key('ArrowDown');
    key('PageUp');
    expect(model.selected).toBe('big');
    key('ArrowLeft');
    expect(model.rows).toHaveLength(3);
    key('ArrowUp');
    expect(key('x')).toBe(false);
    // Focusing again keeps the selection there is.
    model.select('top.md');
    tree.blur();
    tree.focus();
    expect(model.selected).toBe('top.md');
  });

  it('selects the row clicked when the click focuses it, scrolled, without going to the top', async () => {
    const { model, tree, row } = await mount(100);
    model.expand({ path: 'big', folder: true });
    await settle();
    tree.scrollTop = 1200;
    // Its scroll event, which draws the rows there, comes at the browser's next frame: maybe after
    // the wait (CI, 2026-11-23: the row wasn't drawn).
    tree.dispatchEvent(new Event('scroll'));
    await settle();
    await userEvent.click(row('big/file-00060.ts'));
    expect(model.selected).toBe('big/file-00060.ts');
    expect(tree.scrollTop).toBe(1200);
  });

  it('keeps the rows drawn through a double click’s second press, begun before the first is let go of', async () => {
    const { model, row } = await mount(3);
    const small = row('small');
    const pointer = (type: string) =>
      small.dispatchEvent(new PointerEvent(type, { bubbles: true }));
    // On a busy machine the second press comes before the timer that ends the first.
    pointer('pointerdown');
    pointer('pointerup');
    pointer('pointerdown');
    await new Promise((done) => setTimeout(done, 20));
    model.expand({ path: 'small', folder: true });
    await settle();
    expect(row('small')).toBe(small);
    pointer('pointerup');
    await expect.poll(() => row('small/a.ts')).not.toBeNull();
  });

  it('takes a click on a row while it’s scrolled and its rows change, then draws them', async () => {
    const { model, tree, row } = await mount(100);
    model.expand({ path: 'big', folder: true });
    await settle();
    const pressed = row('big/file-00005.ts');
    // As a file written, and a scroll whose event comes late, between a press and its release.
    const between = vi.fn(() => {
      setTimeout(() => {
        tree.scrollTop = 9;
        tree.dispatchEvent(new Event('scroll'));
        void model.refresh();
      }, 20);
    });
    tree.addEventListener('pointerdown', between, { once: true });
    await userEvent.click(pressed, { delay: 150 });
    expect(between).toHaveBeenCalledOnce();
    expect(model.selected).toBe('big/file-00005.ts');
    await expect.poll(() => row('big/file-00005.ts') === pressed).toBe(false);
    // The rows scrolled to, once more; a press on the scrollbar holds none.
    tree.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    tree.scrollTop = 1200;
    tree.dispatchEvent(new Event('scroll'));
    await expect.poll(() => row('big/file-00060.ts')).not.toBeNull();
  });

  it('selects the first row in view when the keys focus it, scrolled, without going to the top', async () => {
    const { model, tree } = await mount(100);
    model.expand({ path: 'big', folder: true });
    await settle();
    // Not a row's edge: the row half hidden at the top isn't the first in view.
    tree.scrollTop = 1210;
    await settle();
    await userEvent.keyboard('{Tab}');
    expect(document.activeElement).toBe(tree);
    // 24 px a row: row 51 is the first whole one, `big` being row 0.
    expect(model.selected).toBe('big/file-00050.ts');
    expect(tree.scrollTop).toBe(1210);
  });

  it('selects nothing on focus when there are no rows', async () => {
    const { model, tree } = await mount(0, { empty: true });
    tree.focus();
    expect(model.selected).toBeUndefined();
  });

  it('opens a file and toggles a folder with Enter or a double click', async () => {
    const { model, opened, row, key } = await mount(2);
    model.select('top.md');
    key('Enter');
    expect(opened).toHaveBeenCalledWith({ path: 'top.md', folder: false });
    // Shift+Enter is the app's.
    key('Enter', { shiftKey: true });
    expect(opened).toHaveBeenCalledTimes(1);
    model.select('small');
    key('Enter');
    await settle();
    expect(model.expanded.has('small')).toBe(true);
    row('small/a.ts').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(opened).toHaveBeenLastCalledWith({ path: 'small/a.ts', folder: false });
    row('small').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(model.expanded.has('small')).toBe(false);
    model.select(undefined);
    key('Enter');
    expect(opened).toHaveBeenCalledTimes(2);
  });

  it('keeps an Enter that opens a file from what it’s in, a dialog say, but no other', async () => {
    const { model, key } = await mount(2);
    const outside = vi.fn();
    document.body.addEventListener('keydown', outside);
    model.select('top.md');
    key('Enter');
    expect(outside).not.toHaveBeenCalled();
    model.select('small');
    key('Enter');
    expect(outside).toHaveBeenCalledOnce();
    // In a list whose files don't open, it's the dialog's.
    cleanup?.();
    const list = await mount(2, { opensNothing: true });
    list.model.select('top.md');
    list.key('Enter');
    expect(outside).toHaveBeenCalledTimes(2);
    document.body.removeEventListener('keydown', outside);
  });

  it('opens every selected file with Enter where the tree asks, as IntelliJ’s Edit Source', async () => {
    const { model, opened, key } = await mount(2, { openSelected: true });
    model.toggle(model.rows.find((row) => row.key === 'small')?.node as Item);
    await settle();
    model.select('small/a.ts');
    model.toggleSelected('small');
    model.toggleSelected('top.md');
    key('Enter');
    // In the order they show; the folder not toggled.
    expect(opened.mock.calls).toEqual([
      [{ path: 'small/a.ts', folder: false }],
      [{ path: 'top.md', folder: false }],
    ]);
    expect(model.expanded.has('small')).toBe(true);
    // A folder alone: toggled, as before.
    model.select('small');
    key('Enter');
    expect(model.expanded.has('small')).toBe(false);
    expect(opened).toHaveBeenCalledTimes(2);
  });

  it('selects on click, and toggles a folder from its arrow', async () => {
    const { model, row } = await mount(2);
    row('top.md').click();
    expect(model.selected).toBe('top.md');
    (row('small').querySelector('.cerebro-tree-row__arrow') as HTMLElement).click();
    await settle();
    expect(model.selected).toBe('small');
    expect(model.expanded.has('small')).toBe(true);
    (row('top.md').querySelector('.cerebro-tree-row__arrow') as HTMLElement).click();
    expect(model.selected).toBe('top.md');
  });

  it('takes several rows with the real mouse and keys: Ctrl or Cmd, Shift, Select All', async () => {
    const { model, row, tree } = await mount(3);
    await userEvent.click(row('big'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('top.md'));
    await userEvent.keyboard('{/Control}');
    expect(model.selectedKeys).toEqual(['big', 'top.md']);
    expect(row('top.md').getAttribute('aria-selected')).toBe('true');
    expect(row('small').classList).not.toContain('cerebro-tree-row--selected');
    await userEvent.keyboard('{Meta>}');
    await userEvent.click(row('big'));
    await userEvent.keyboard('{/Meta}');
    expect(model.selectedKeys).toEqual(['top.md']);
    // The row taken out is where a range starts, as Swing's.
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(row('top.md'));
    await userEvent.keyboard('{/Shift}');
    expect(model.selectedKeys).toEqual(['big', 'small', 'top.md']);
    expect(row('small').classList).toContain('cerebro-tree-row--selected');
    await userEvent.click(row('small'));
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(model.selectedKeys).toEqual(['small', 'top.md']);
    await userEvent.keyboard('{ArrowUp}');
    expect(model.selectedKeys).toEqual(['small']);
    // Find Action's, not the tree's.
    await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
    expect(model.selectedKeys).toEqual(['small']);
    await userEvent.keyboard('{Control>}a{/Control}');
    expect(model.selectedKeys).toEqual(['big', 'small', 'top.md']);
    expect(tree.getAttribute('aria-multiselectable')).toBe('true');
  });

  it('keeps the rows selected when a context menu is asked for on one of them', async () => {
    const menu = vi.fn((event: MouseEvent) => {
      event.preventDefault();
    });
    const { row, model } = await mount(3, { menu });
    model.select('big');
    model.toggleSelected('top.md');
    row('big').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(model.selectedKeys).toEqual(['big', 'top.md']);
    row('small').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(model.selectedKeys).toEqual(['small']);
  });

  it('says a folder is loading', async () => {
    const { model, row } = await mount(2, { slow: true });
    model.expand({ path: 'small', folder: true });
    await settle();
    expect(row('small').querySelector('.cerebro-tree-row__note')?.textContent).toBe('Loading…');
  });

  it('classes rows by their node, and selects a row asking for its context menu', async () => {
    const menu = vi.fn((event: MouseEvent) => {
      event.preventDefault();
    });
    const { row, model } = await mount(10, { menu });
    expect(row('big').classList).toContain('test-folder');
    expect(row('top.md').classList).not.toContain('test-folder');
    row('top.md').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(model.selected).toBe('top.md');
    expect(menu).toHaveBeenCalledWith(expect.any(MouseEvent), { path: 'top.md', folder: false });
  });

  it('leaves a context menu alone without a handler', async () => {
    const { row, model } = await mount(10);
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    row('top.md').dispatchEvent(event);
    expect(model.selected).toBeUndefined();
    expect(event.defaultPrevented).toBe(false);
  });

  it('scrolls to a selection made from outside, and not when the rows change', async () => {
    const { model, tree } = await mount();
    model.expand({ path: 'big', folder: true });
    await settle();
    model.select('big/file-05000.ts');
    await settle();
    expect(tree.scrollTop).toBeGreaterThan(5000 * 24 - 480);
    tree.scrollTop = 0;
    tree.dispatchEvent(new Event('scroll'));
    model.expand({ path: 'small', folder: true });
    await settle();
    expect(tree.scrollTop).toBe(0);
  });

  it('works with the real keyboard and mouse', async () => {
    const { model, opened, row } = await mount(3);
    await userEvent.click(row('big'));
    expect(model.selected).toBe('big');
    await userEvent.keyboard('{ArrowRight}');
    await settle();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(opened).toHaveBeenCalledWith({ path: 'big/file-00001.ts', folder: false });
    await userEvent.dblClick(row('top.md'));
    expect(opened).toHaveBeenLastCalledWith({ path: 'top.md', folder: false });
  });

  it('opens and closes a folder on each plain click, when asked at the click', async () => {
    let single = true;
    const { model, opened, row } = await mount(3, { toggleOnClick: () => single });
    await userEvent.click(row('small'));
    await expect.poll(() => row('small/a.ts')).not.toBeNull();
    expect(model.selected).toBe('small');
    await userEvent.click(row('small'));
    await expect.poll(() => row('small/a.ts')).toBeNull();
    // A double click's two clicks: open, then closed again, as Swing's; nothing opened.
    await userEvent.dblClick(row('small'));
    expect(model.expanded.has('small')).toBe(false);
    // Selecting more with Ctrl or Shift doesn't; a file opens on a double click still.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('big'));
    await userEvent.keyboard('{/Control}');
    expect(model.expanded.has('big')).toBe(false);
    await userEvent.dblClick(row('top.md'));
    expect(opened.mock.calls).toEqual([[{ path: 'top.md', folder: false }]]);
    // Turned off: a double click again.
    single = false;
    await userEvent.click(row('small'));
    expect(model.expanded.has('small')).toBe(false);
    await userEvent.dblClick(row('small'));
    expect(model.expanded.has('small')).toBe(true);
  });

  it('opens a parent on a double click, even asked to toggle on a click, when it opens parents', async () => {
    const { model, opened, row } = await mount(3, { openParents: true, toggleOnClick: () => true });
    await userEvent.click(row('big'));
    await userEvent.dblClick(row('big'));
    expect(opened).toHaveBeenLastCalledWith({ path: 'big', folder: true });
    expect(model.expanded.has('big')).toBe(false);
  });

  it('opens a parent too, never expanding it, when it opens parents', async () => {
    const { model, opened, row } = await mount(3, { openParents: true });
    await userEvent.dblClick(row('big'));
    expect(opened).toHaveBeenLastCalledWith({ path: 'big', folder: true });
    await userEvent.keyboard('{Enter}');
    expect(opened).toHaveBeenCalledTimes(2);
    expect(model.expanded.has('big')).toBe(false);
  });
});

describe('parents that open, said of each', () => {
  it('opens those it says, the others expanding', async () => {
    const { model, opened, row } = await mount(3, {
      openParents: (node) => node.path === 'big',
    });
    await userEvent.dblClick(row('big'));
    expect(opened).toHaveBeenLastCalledWith({ path: 'big', folder: true });
    expect(model.expanded.has('big')).toBe(false);
    await userEvent.dblClick(row('small'));
    expect(opened).toHaveBeenCalledTimes(1);
    expect(model.expanded.has('small')).toBe(true);
  });
});

describe('dragging rows', () => {
  /** Files can be dragged; they go where the pointer says, but never into a file, or onto `big`. */
  const files = () => {
    const dropped: string[] = [];
    const drag: TreeDrag<Item> = {
      canDrag: (node) => !node.folder,
      target: (_dragged, over, position) =>
        over?.path === 'big' ? undefined : { key: over?.path, position },
      drop: (dragged, target) => {
        dropped.push(
          `${dragged.map((n) => n.path).join(',')} ${target.position} ${target.key ?? '(tree)'}`,
        );
      },
    };
    return { drag, dropped };
  };
  /** A drag event on an element, at a height in it (default: its middle); whether it's taken. */
  const fire = (type: string, element: Element, y?: number, relatedTarget?: Element | null) => {
    const box = element.getBoundingClientRect();
    const event = new DragEvent(type, {
      bubbles: true,
      cancelable: true,
      clientY: box.top + (y ?? box.height / 2),
      dataTransfer: new DataTransfer(),
      relatedTarget: relatedTarget ?? null,
    });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('drags what can be, with the mouse, to where the pointer says in a row', async () => {
    const { drag, dropped } = files();
    const { row, model } = await mount(3, { drag });
    model.expand({ path: 'small', folder: true });
    await settle();
    expect(row('top.md').draggable).toBe(true);
    expect(row('small').draggable).toBe(false);
    // A folder's middle: into it; its top and bottom thirds: before and after it.
    await userEvent.dragAndDrop(row('top.md'), row('small'), { targetPosition: { x: 100, y: 12 } });
    await userEvent.dragAndDrop(row('top.md'), row('small'), { targetPosition: { x: 100, y: 3 } });
    await userEvent.dragAndDrop(row('top.md'), row('small'), { targetPosition: { x: 100, y: 21 } });
    // A file's halves: before and after it.
    await userEvent.dragAndDrop(row('top.md'), row('small/a.ts'), {
      targetPosition: { x: 100, y: 10 },
    });
    await userEvent.dragAndDrop(row('top.md'), row('small/a.ts'), {
      targetPosition: { x: 100, y: 14 },
    });
    expect(dropped).toEqual([
      'top.md into small',
      'top.md before small',
      'top.md after small',
      'top.md before small/a.ts',
      'top.md after small/a.ts',
    ]);
    // Dragged, a row not selected is selected alone.
    expect(model.selectedKeys).toEqual(['top.md']);
  });

  it('drags the selection, and shows where it would go: an area, a line, or nothing', async () => {
    const { drag, dropped } = files();
    const { row, model, tree } = await mount(3, { drag });
    model.expand({ path: 'small', folder: true });
    await settle();
    model.select('top.md');
    model.toggleSelected('small');
    model.toggleSelected('small/a.ts');
    // The selected rows that can be dragged, in the order they show.
    fire('dragstart', row('top.md'));
    expect(fire('dragover', row('small'))).toBe(true);
    expect(row('small').className).toContain('cerebro-tree-row--drop-into');
    fire('dragover', row('small'), 2);
    expect(row('small').className).toContain('cerebro-tree-row--drop-before');
    expect(row('small').className).not.toContain('cerebro-tree-row--drop-into');
    fire('dragover', row('top.md'), 20);
    expect(row('top.md').className).toContain('cerebro-tree-row--drop-after');
    // Nowhere to go: not taken, nothing shown.
    expect(fire('dragover', row('big'))).toBe(false);
    expect(tree.querySelector('[class*="--drop"]')).toBeNull();
    // Below the rows: the tree itself.
    const spacer = tree.querySelector('.cerebro-tree__spacer') as HTMLElement;
    expect(fire('dragover', spacer, 200)).toBe(true);
    expect(tree.className).toContain('cerebro-tree--drop');
    // Left for a row inside: still shown; left for outside: gone.
    fire('dragleave', tree, undefined, row('small'));
    expect(tree.className).toContain('cerebro-tree--drop');
    fire('dragleave', tree, undefined, document.body);
    expect(tree.className).not.toContain('cerebro-tree--drop');
    // Dropped where it shows: nowhere, nothing.
    fire('drop', row('big'));
    expect(dropped).toEqual([]);
    fire('dragstart', row('top.md'));
    fire('dragover', row('small'));
    fire('drop', row('small'));
    expect(dropped).toEqual(['small/a.ts,top.md into small']);
    expect(tree.querySelector('[class*="--drop"]')).toBeNull();
    // Ended without a drop: nothing shown, and a drag over without one started goes nowhere.
    fire('dragstart', row('top.md'));
    fire('dragover', row('small'));
    fire('dragend', row('top.md'));
    expect(tree.querySelector('[class*="--drop"]')).toBeNull();
    expect(fire('dragover', row('small'))).toBe(false);
  });

  it('takes no drags where it isn’t asked to', async () => {
    const { row, tree } = await mount(3);
    expect(row('top.md').draggable).toBe(false);
    expect(fire('dragover', row('small'))).toBe(false);
    fire('drop', tree);
  });
});
