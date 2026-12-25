import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  HierarchyView,
  readHierarchySettings,
  setupCallHierarchy,
  showHierarchy,
  type Call,
  type MethodState,
} from '../src/hierarchy.js';
import { setupOccurrences } from '../src/occurrences.js';
import { workspace } from '../src/environments.js';

const call = (name: string, kind: string | undefined, calls: number, detail?: string): Call => ({
  name,
  ...(kind === undefined ? {} : { kind }),
  ...(detail === undefined ? {} : { detail }),
  path: `/r/${name}.ts`,
  at: { line: 1, column: 9 },
  calls: Array.from({ length: calls }, (_, i) => ({ line: 5 + i, column: 2 })),
  item: name,
});

const opened: { path: string; line: number; column: number }[] = [];
/** The calls each opening highlighted, by their lines. */
const marked: (number[] | undefined)[] = [];
/** Whether each opening put the focus in the editor. */
const focused: boolean[] = [];
const services: MenuServices = {
  commands: new CommandRegistry(),
  menus: new MenuRegistry(),
  keymap: new Keymap('other'),
};
setupCallHierarchy(services);
setupOccurrences(services);
const { commands } = services;
let dispose: (() => void) | undefined;

beforeAll(() => {
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
});

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  opened.length = 0;
  marked.length = 0;
  focused.length = 0;
});

function mount(): void {
  const handle = render(
    () => (
      <HierarchyView
        services={services}
        open={({ marks, ...at }, focus) => {
          opened.push(at);
          marked.push(marks?.map(({ line }) => line));
          focused.push(focus);
        }}
      />
    ),
    document.body,
  );
  dispose = () => {
    handle.dispose();
  };
}

const rows = () =>
  [...document.querySelectorAll('.cerebro-tree-row')].map((row) => row.textContent);
const row = (key: string) => document.querySelector(`[data-key="${key}"]`) as HTMLElement;

/** The row's menu: each item, and whether it's disabled. */
const menu = () =>
  [...document.querySelectorAll('[role="menuitem"]')].map((item) => [
    item.textContent,
    item.getAttribute('aria-disabled'),
  ]);

describe('the Hierarchy tool window', () => {
  it('says there’s none before one is shown', () => {
    mount();
    expect(document.querySelector('.playground-project__empty')?.textContent).toBe('No hierarchy');
  });

  it('shows the callers of the one asked about, theirs as each is expanded', async () => {
    const asked: unknown[] = [];
    showHierarchy({
      of: 'calls',
      worktree: '/r',
      root: call('area', 'function', 0),
      callers: (of) => {
        asked.push(of.item);
        return Promise.resolve(
          of.item === 'area'
            ? [call('twice', 'method', 2, 'Shape'), call('main', undefined, 1)]
            : of.item === 'twice'
              ? [call('top', 'constructor', 1)]
              : null,
        );
      },
      callees: () => Promise.resolve(null),
    });
    mount();
    expect(document.querySelector('.playground-occurrences__title')?.textContent).toBe(
      'Callers of area()',
    );
    // The one asked about, open: its callers, one calling twice, under it. Each with its kind's
    // icon, a letter (none for one of no kind).
    await expect.poll(rows).toEqual(['farea()', 'mtwice()(2 usages)Shape', 'main']);
    expect(asked).toEqual(['area']);
    await userEvent.dblClick(row('0/0'));
    expect(opened).toEqual([{ path: '/r/twice.ts', line: 5, column: 2 }]);
    // Both its calls are highlighted there.
    expect(marked).toEqual([[5, 6]]);
    // Expanded, its own callers; none for one the server has none for.
    await userEvent.click(row('0/0'));
    await userEvent.keyboard('{ArrowRight}');
    await expect.poll(rows).toEqual(['farea()', 'mtwice()(2 usages)Shape', 'mtop()', 'main']);
    await userEvent.click(row('0/1'));
    await userEvent.keyboard('{ArrowRight}');
    await expect.poll(() => asked).toEqual(['area', 'twice', 'main']);
    // The one asked about opens at its name.
    await userEvent.click(row('0'));
    await userEvent.keyboard('{Enter}');
    expect(opened.at(-1)).toEqual({ path: '/r/area.ts', line: 1, column: 9 });
    expect(marked.at(-1)).toBeUndefined();
  });

  describe('its toolbar', () => {
    /** `area`, which `twice` and `main10` and `main9` call, and which calls `helper` twice. */
    const show = (asked: unknown[] = []) => {
      showHierarchy({
        of: 'calls',
        worktree: '/r',
        root: call('area', 'function', 0),
        callers: (of) => {
          asked.push(['callers', of.item]);
          return Promise.resolve(
            of.item === 'area'
              ? [
                  call('twice', 'method', 1),
                  call('main10', undefined, 1),
                  call('main9', undefined, 1),
                ]
              : [],
          );
        },
        callees: (of) => {
          asked.push(['callees', of.item]);
          return Promise.resolve(
            of.item === 'area'
              ? [call('helper', 'function', 2), call('nowhere', 'function', 0)]
              : [],
          );
        },
      });
    };
    const buttons = () =>
      [...document.querySelectorAll('[role="toolbar"][aria-label="Hierarchy"] button')].map((b) => [
        b.getAttribute('aria-label'),
        b.getAttribute('aria-pressed'),
      ]);
    const title = () => document.querySelector('.playground-occurrences__title')?.textContent;

    it('has IntelliJ’s actions in its order, its callers to start with', async () => {
      show();
      mount();
      await expect.poll(rows).toHaveLength(4);
      expect(buttons()).toEqual([
        ['Caller Methods Hierarchy', 'true'],
        ['Callee Methods Hierarchy', 'false'],
        ['Alphabetically', 'false'],
        ['Refresh', null],
        ['Navigate with Single Click', 'false'],
        ['Collapse All', null],
        ['Scope', null],
      ]);
    });

    it('shows what’s in the scope chosen: all, what isn’t in a test, or what is; kept', async () => {
      const caller = (path: string) => ({ ...call(path, 'function', 1), path: `/r/${path}` });
      const callers = ['src/a.ts', 'src/a.test.ts', '__tests__/b.ts'].map(caller);
      // From outside the worktree.
      callers.push({ ...call('lib.ts', 'function', 1), path: '/lib.ts' });
      showHierarchy({
        of: 'calls',
        worktree: '/r',
        root: call('area', 'function', 0),
        callers: ({ name }) => Promise.resolve(name === 'area' ? callers : []),
        callees: () => Promise.resolve([]),
      });
      mount();
      await expect.poll(rows).toHaveLength(5);
      const scope = async (name: string) => {
        await userEvent.click(document.querySelector('[aria-label="Scope"]') as HTMLElement);
        const item = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
          ({ textContent }) => textContent === name,
        );
        await userEvent.click(item as HTMLElement);
      };
      await userEvent.hover(document.querySelector('[aria-label="Scope"]') as HTMLElement);
      await expect
        .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
        .toBe('Scope');
      await scope('Tests');
      await expect.poll(rows).toEqual(['farea()', 'fsrc/a.test.ts()', 'f__tests__/b.ts()']);
      expect(readHierarchySettings().scope).toBe('tests');
      await scope('Production');
      await expect.poll(rows).toEqual(['farea()', 'fsrc/a.ts()', 'flib.ts()']);
      expect(readHierarchySettings().scope).toBe('production');
      await scope('All');
      await expect.poll(rows).toHaveLength(5);
    });

    it('shows what it calls, a callee opening where the one above calls it', async () => {
      const asked: unknown[] = [];
      show(asked);
      mount();
      await expect.poll(rows).toHaveLength(4);
      commands.execute('hierarchy.callees');
      await expect.poll(title).toBe('Callees of area()');
      await expect.poll(rows).toEqual(['farea()', 'fhelper()(2 usages)', 'fnowhere()']);
      expect(asked).toContainEqual(['callees', 'area']);
      expect(buttons()[1]).toEqual(['Callee Methods Hierarchy', 'true']);
      // Where `area` calls it: in area.ts, not helper.ts.
      await userEvent.dblClick(row('0/0'));
      expect(opened).toEqual([{ path: '/r/area.ts', line: 5, column: 2 }]);
      // No place given: at its name, in its own file.
      await userEvent.dblClick(row('0/1'));
      expect(opened.at(-1)).toEqual({ path: '/r/nowhere.ts', line: 1, column: 9 });
      commands.execute('hierarchy.callers');
      await expect.poll(title).toBe('Callers of area()');
    });

    it('sorts by name, numbers by their value; kept', async () => {
      show();
      mount();
      await expect.poll(rows).toEqual(['farea()', 'mtwice()', 'main10', 'main9']);
      commands.execute('hierarchy.sortAlphabetically');
      await expect.poll(rows).toEqual(['farea()', 'main9', 'main10', 'mtwice()']);
      expect(readHierarchySettings().alphabetical).toBe(true);
      commands.execute('hierarchy.sortAlphabetically');
      await expect.poll(rows).toEqual(['farea()', 'mtwice()', 'main10', 'main9']);
      expect(readHierarchySettings().alphabetical).toBe(false);
    });

    it('opens what’s selected with Navigate with Single Click, the focus left in the tree', async () => {
      show();
      mount();
      await expect.poll(rows).toHaveLength(4);
      await userEvent.click(row('0/0'));
      expect(opened).toEqual([]);
      commands.execute('hierarchy.autoscrollToSource');
      expect(readHierarchySettings().toSource).toBe(true);
      await userEvent.click(row('0/1'));
      await expect.poll(() => opened).toEqual([{ path: '/r/main10.ts', line: 5, column: 2 }]);
      expect(focused).toEqual([false]);
      commands.execute('hierarchy.autoscrollToSource');
    });

    it('goes through every node from Next and Previous Occurrence', async () => {
      // The page as the Hierarchy tool window.
      document.body.classList.add('cerebro-tool-window');
      document.body.dataset.id = 'hierarchy';
      show();
      mount();
      await expect.poll(rows).toHaveLength(4);
      await userEvent.click(row('0'));
      commands.execute('navigate.nextOccurrence');
      commands.execute('navigate.nextOccurrence');
      commands.execute('navigate.previousOccurrence');
      expect(opened).toEqual([
        { path: '/r/twice.ts', line: 5, column: 2 },
        { path: '/r/main10.ts', line: 5, column: 2 },
        { path: '/r/twice.ts', line: 5, column: 2 },
      ]);
      expect(focused).toEqual([true, true, true]);
      document.body.classList.remove('cerebro-tool-window');
      delete document.body.dataset.id;
    });

    it('is based on a row’s function from its menu, the same way round', async () => {
      const asked: unknown[] = [];
      show(asked);
      mount();
      await expect.poll(rows).toHaveLength(4);
      // The one asked about: off.
      await userEvent.click(row('0'), { button: 'right' });
      await expect.poll(menu).toEqual([['Base on This Method', 'true']]);
      await userEvent.keyboard('{Escape}');
      commands.execute('hierarchy.callees');
      await expect.poll(title).toBe('Callees of area()');
      await expect.poll(rows).toHaveLength(3);
      await userEvent.click(row('0/0'), { button: 'right' });
      await expect.poll(menu).toEqual([['Base on This Method', 'false']]);
      await userEvent.click(document.querySelector('[role="menuitem"]') as HTMLElement);
      await expect.poll(title).toBe('Callees of helper()');
      await expect.poll(rows).toEqual(['fhelper()']);
      expect(asked.at(-1)).toEqual(['callees', 'helper']);
      // Off anywhere else.
      expect(commands.isEnabled('hierarchy.baseOnMethod')).toBe(false);
    });

    it('reads it again, and collapses all', async () => {
      const asked: unknown[] = [];
      show(asked);
      mount();
      await expect.poll(rows).toHaveLength(4);
      commands.execute('hierarchy.refresh');
      await expect
        .poll(() => asked.filter((a) => JSON.stringify(a) === '["callers","area"]').length)
        .toBe(2);
      commands.execute('hierarchy.collapseAll');
      await expect.poll(rows).toEqual(['farea()']);
      dispose?.();
      dispose = undefined;
      expect(commands.isEnabled('hierarchy.refresh')).toBe(false);
    });
  });
});

describe('a type hierarchy', () => {
  const type = (name: string, kind = 'class'): Call => ({
    name,
    kind,
    detail: `${name}.ts`,
    path: `/r/${name}.ts`,
    at: { line: 2, column: 6 },
    calls: [],
    item: undefined,
  });
  // Square extends Base and implements Shape; Base extends Root; Small extends Square.
  const supers: Record<string, Call[]> = {
    Square: [type('Shape', 'interface'), type('Base')],
    Base: [type('Root')],
  };
  const subs: Record<string, Call[]> = {
    Square: [type('Small')],
    Shape: [type('Base'), type('Other')],
    Base: [type('Square')],
  };
  const show = (root: Call) => {
    showHierarchy({
      of: 'types',
      worktree: '/r',
      root,
      supertypes: (of) => Promise.resolve(supers[of.name] ?? []),
      subtypes: (of) => Promise.resolve(of.name === 'Other' ? null : (subs[of.name] ?? [])),
    });
  };
  const title = () => document.querySelector('.playground-occurrences__title')?.textContent;
  const buttons = () =>
    [...document.querySelectorAll('[role="toolbar"][aria-label="Hierarchy"] button')].map((b) =>
      b.getAttribute('aria-label'),
    );

  it('opens a class on Class Hierarchy: its superclasses down to it, it selected, its subtypes under it', async () => {
    show(type('Square'));
    mount();
    expect(title()).toBe('Class Square');
    await expect
      .poll(rows)
      .toEqual(['CRootRoot.ts', 'CBaseBase.ts', 'CSquareSquare.ts', 'CSmallSmall.ts']);
    expect(document.querySelector('[aria-selected="true"]')?.textContent).toBe('CSquareSquare.ts');
    expect(buttons()).toEqual([
      'Class Hierarchy',
      'Supertypes Hierarchy',
      'Subtypes Hierarchy',
      'Alphabetically',
      'Refresh',
      'Navigate with Single Click',
      'Collapse All',
      'Scope',
    ]);
    expect(commands.isEnabled('hierarchy.callers')).toBe(false);
    expect(commands.isEnabled('hierarchy.class')).toBe(true);
    await userEvent.dblClick(row('0'));
    expect(opened).toEqual([{ path: '/r/Root.ts', line: 2, column: 6 }]);
    // What it extends or implements, and so on up.
    commands.execute('hierarchy.supertypes');
    await expect.poll(title).toBe('Supertypes of Square');
    await expect.poll(rows).toEqual(['CSquareSquare.ts', 'IShapeShape.ts', 'CBaseBase.ts']);
    await userEvent.click(row('0/1'));
    await userEvent.keyboard('{ArrowRight}');
    await expect
      .poll(rows)
      .toEqual(['CSquareSquare.ts', 'IShapeShape.ts', 'CBaseBase.ts', 'CRootRoot.ts']);
    commands.execute('hierarchy.subtypes');
    await expect.poll(title).toBe('Subtypes of Square');
    await expect.poll(rows).toEqual(['CSquareSquare.ts', 'CSmallSmall.ts']);
    // Without the calls' toolbar: a call hierarchy's buttons are its own.
    expect(commands.isEnabled('hierarchy.callees')).toBe(false);
  });

  it('opens an interface on its subtypes, with no Class Hierarchy', async () => {
    show(type('Shape', 'interface'));
    mount();
    expect(title()).toBe('Subtypes of Shape');
    await expect.poll(rows).toEqual(['IShapeShape.ts', 'CBaseBase.ts', 'COtherOther.ts']);
    expect(commands.isEnabled('hierarchy.class')).toBe(false);
    expect(commands.isEnabled('hierarchy.subtypes')).toBe(true);
    // A subtype the server can't answer for: none under it.
    await userEvent.click(row('0/1'));
    await userEvent.keyboard('{ArrowRight}');
    await expect.poll(rows).toEqual(['IShapeShape.ts', 'CBaseBase.ts', 'COtherOther.ts']);
  });

  it('is based on a row’s type from its menu, an interface’s on its subtypes', async () => {
    show(type('Square'));
    mount();
    await expect.poll(rows).toHaveLength(4);
    await userEvent.click(row('0/0'), { button: 'right' });
    await expect.poll(menu).toEqual([['Base on This Type', 'false']]);
    await userEvent.click(document.querySelector('[role="menuitem"]') as HTMLElement);
    await expect.poll(title).toBe('Class Base');
    commands.execute('hierarchy.supertypes');
    show(type('Square'));
    commands.execute('hierarchy.supertypes');
    await expect.poll(title).toBe('Supertypes of Square');
    await expect.poll(rows).toHaveLength(3);
    commands.execute('hierarchy.baseOnType', {
      hierarchy: {
        of: 'types',
        worktree: '/r',
        root: type('Square'),
        supertypes: () => Promise.resolve([]),
        subtypes: () => Promise.resolve([]),
      },
      call: type('Shape', 'interface'),
    });
    await expect.poll(title).toBe('Subtypes of Shape');
  });

  it('follows the superclasses so far, and stops at one met again', async () => {
    let n = 0;
    showHierarchy({
      of: 'types',
      worktree: '/r',
      root: type('C0'),
      // Each a new class, an interface first, for ever.
      supertypes: () => {
        n += 1;
        return Promise.resolve([type(`I${String(n)}`, 'interface'), type(`C${String(n)}`)]);
      },
      subtypes: () => Promise.resolve([]),
    });
    mount();
    await expect.poll(() => rows().length).toBe(9);
    expect(rows()[0]).toBe('CC8C8.ts');
    // A extends B, which extends A (a broken project).
    showHierarchy({
      of: 'types',
      worktree: '/r',
      root: type('A'),
      supertypes: (of) => Promise.resolve([type(of.name === 'A' ? 'B' : 'A')]),
      subtypes: () => Promise.resolve(null),
    });
    await expect.poll(rows).toEqual(['CBB.ts', 'CAA.ts']);
    // No answer for its supertypes: it alone, at the top.
    showHierarchy({
      of: 'types',
      worktree: '/r',
      root: type('Alone'),
      supertypes: () => Promise.resolve(null),
      subtypes: () => Promise.resolve([]),
    });
    await expect.poll(rows).toEqual(['CAloneAlone.ts']);
  });
});

describe('a method hierarchy', () => {
  const type = (name: string, state: MethodState, kind = 'class'): Call => ({
    name,
    kind,
    detail: `${name}.ts`,
    path: `/r/${name}.ts`,
    at: { line: 2, column: 6 },
    calls: [],
    item: undefined,
    method: { state, ...(state === 'defined' ? { at: { line: 4, column: 2 } } : {}) },
  });
  const shape = type('Shape', 'defined', 'interface');
  const base = type('Base', 'inherited');
  const square = type('Square', 'defined');
  const subs: Record<string, Call[]> = {
    Shape: [type('Other', 'missing'), base],
    Base: [square],
  };
  const show = (chain: Call[]) => {
    showHierarchy({
      of: 'methods',
      worktree: '/r',
      root: chain[0] as Call,
      method: 'area',
      chain,
      subtypes: (of) => Promise.resolve(subs[of.name] ?? null),
    });
  };

  it('opens from the topmost type to the one asked about, each marked with what it is to the method', async () => {
    show([shape, base, square]);
    mount();
    expect(document.querySelector('.playground-occurrences__title')?.textContent).toBe(
      'Method area',
    );
    await expect
      .poll(rows)
      .toEqual(['+IShapeShape.ts', '!COtherOther.ts', '−CBaseBase.ts', '+CSquareSquare.ts']);
    await expect
      .poll(() => document.querySelector('[aria-selected="true"]')?.textContent)
      .toBe('+CSquareSquare.ts');
    expect(
      [...document.querySelectorAll<HTMLElement>('.playground-occurrences__state')].map(
        ({ title }) => title,
      ),
    ).toEqual([
      'Defines the method',
      'Should define the method',
      'Doesn’t define the method',
      'Defines the method',
    ]);
    // The other hierarchies' buttons aren't its.
    expect(
      document.querySelector('[role="toolbar"][aria-label="Hierarchy"] button')?.ariaLabel,
    ).toBe('Alphabetically');
    // The method, or the type where it isn't defined.
    await userEvent.dblClick(row('0/1/0'));
    await userEvent.dblClick(row('0/1'));
    expect(opened).toEqual([
      { path: '/r/Square.ts', line: 4, column: 2 },
      { path: '/r/Base.ts', line: 2, column: 6 },
    ]);
    // No menu.
    await userEvent.click(row('0'), { button: 'right' });
    expect(menu()).toEqual([]);
  });

  it('selects the topmost, when it’s the one asked about', async () => {
    show([shape]);
    mount();
    await expect.poll(rows).toHaveLength(3);
    expect(document.querySelector('[aria-selected="true"]')?.textContent).toBe('+IShapeShape.ts');
  });
});

describe('readHierarchySettings', () => {
  it('starts with IntelliJ’s defaults, both off and all shown, when nothing readable is kept', () => {
    localStorage.setItem('cerebro.hierarchy', '{');
    expect(readHierarchySettings()).toEqual({
      alphabetical: false,
      toSource: false,
      scope: 'all',
    });
    localStorage.removeItem('cerebro.hierarchy');
  });
});
