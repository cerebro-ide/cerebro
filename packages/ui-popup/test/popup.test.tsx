import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  fuzzyFilter,
  openPicker,
  type PickerHandle,
  type PickerItem,
  type PickerOptions,
  type PopupSize,
} from '../src/index.js';

const open: PickerHandle<unknown>[] = [];

afterEach(() => {
  for (const popup of open.splice(0)) popup.close();
  document.body.replaceChildren();
});

const FILES: PickerItem[] = [
  { label: 'README.md' },
  { label: 'main.ts', detail: 'src', shortcut: 'Ctrl+1' },
  { label: 'shell.tsx', detail: 'src' },
];

function picker(options: Partial<PickerOptions<PickerItem>> = {}) {
  const handle = openPicker<PickerItem>({
    label: 'Files',
    items: (query) => fuzzyFilter(FILES, query),
    position: 'top',
    ...options,
  });
  open.push(handle);
  return handle;
}

const popup = () => document.querySelector('.cerebro-popup') as HTMLElement;
const search = () => document.querySelector('.cerebro-popup__search') as HTMLInputElement;
const labels = () =>
  [...document.querySelectorAll('.cerebro-popup-item__label')].map((l) => l.textContent);
const highlightedLabel = () =>
  document.querySelector('.cerebro-popup-item--highlighted .cerebro-popup-item__label')
    ?.textContent;

function type(text: string) {
  search().value = text;
  search().dispatchEvent(new Event('input', { bubbles: true }));
}

function key(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  search().dispatchEvent(event);
  return event;
}

describe('openPicker', () => {
  it('opens at the top centre, its search field focused, the first item highlighted', () => {
    picker({ placeholder: 'Type a name' });
    const rect = popup().getBoundingClientRect();
    expect(rect.width).toBe(600);
    expect(rect.left + rect.width / 2).toBeCloseTo(window.innerWidth / 2, 0);
    expect(rect.top).toBeCloseTo(window.innerHeight * 0.15, 0);
    expect(document.activeElement).toBe(search());
    expect(search().placeholder).toBe('Type a name');
    expect(popup().getAttribute('aria-label')).toBe('Files');
    expect(labels()).toEqual(['README.md', 'main.ts', 'shell.tsx']);
    expect(highlightedLabel()).toBe('README.md');
  });

  it('opens with text in its field when asked, selected, its items those it finds', async () => {
    picker({ query: 'shell' });
    expect(search().value).toBe('shell');
    expect([search().selectionStart, search().selectionEnd]).toEqual([0, 5]);
    expect(labels()).toEqual(['shell.tsx']);
    await userEvent.keyboard('main');
    expect(labels()).toEqual(['main.ts']);
  });

  describe('several selected', () => {
    const LETTERS = ['a', 'b', 'c', 'd', 'e'].map((label): PickerItem => ({ label }));
    const selected = () =>
      [...document.querySelectorAll('.cerebro-popup-item[aria-selected="true"]')].map(
        (row) => row.querySelector('.cerebro-popup-item__label')?.textContent,
      );
    const row = (label: string) =>
      [...document.querySelectorAll<HTMLElement>('.cerebro-popup-item')].find(
        (r) => r.querySelector('.cerebro-popup-item__label')?.textContent === label,
      ) as HTMLElement;
    const click = (label: string, init: MouseEventInit = {}) =>
      row(label).dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));
    let x = 0;
    /** The pointer moves, somewhere it wasn't, over an item. */
    const move = (label: string, init: PointerEventInit = {}) =>
      row(label).dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, clientX: ++x, ...init }),
      );
    const shift = { shiftKey: true };
    /** A picker that takes several, all but `d`. */
    const several = (options: Partial<PickerOptions<PickerItem>> = {}) => {
      const run = vi.fn<(items: readonly PickerItem[]) => void>();
      const handle = picker({
        items: (query) => fuzzyFilter(LETTERS, query),
        several: { can: (item) => item.label !== 'd', run },
        ...options,
      });
      return { handle, ran: () => run.mock.calls.map(([items]) => items.map((i) => i.label)) };
    };

    it('selects from one to another with Shift and the arrows, and Enter gives them all', async () => {
      const { handle, ran } = several({ initial: 1 });
      expect(document.querySelector('[role="listbox"]')?.ariaMultiSelectable).toBe('true');
      expect(key('ArrowDown', shift).defaultPrevented).toBe(true);
      expect(selected()).toEqual(['b', 'c']);
      key('ArrowUp', shift);
      key('ArrowUp', shift);
      // Not around from the first.
      key('ArrowUp', shift);
      expect(selected()).toEqual(['a', 'b']);
      key('PageDown', shift);
      expect(selected()).toEqual(['b', 'c', 'e']);
      key('PageUp', shift);
      expect(selected()).toEqual(['a', 'b']);
      key('Enter');
      expect(ran()).toEqual([['a', 'b']]);
      await expect(handle.result).resolves.toBeUndefined();
    });

    it('selects one more or one less with Ctrl or Cmd and a click, and a range with Shift', async () => {
      const { handle, ran } = several();
      click('b', { ctrlKey: true });
      expect(selected()).toEqual(['b']);
      click('e', { metaKey: true });
      // Can't be.
      click('d', { ctrlKey: true });
      expect(selected()).toEqual(['b', 'e']);
      // The pointer moving over others leaves them.
      move('a');
      expect(selected()).toEqual(['b', 'e']);
      click('c', shift);
      expect(selected()).toEqual(['c', 'e']);
      click('e', { ctrlKey: true });
      expect(selected()).toEqual(['c']);
      // One alone is chosen as ever, though another was the last clicked.
      key('Enter');
      await expect(handle.result).resolves.toMatchObject({ label: 'c' });
      expect(ran()).toEqual([]);
    });

    it('selects from the highlighted one with Shift and a click, the pointer passing over others', () => {
      several();
      move('b');
      expect(selected()).toEqual(['b']);
      move('c', shift);
      expect(selected()).toEqual(['b']);
      click('c', shift);
      expect(selected()).toEqual(['b', 'c']);
    });

    it('goes back to one with an arrow, a query, or a click', async () => {
      const { handle, ran } = several();
      key('ArrowDown', shift);
      key('ArrowDown');
      expect(selected()).toEqual(['c']);
      key('ArrowUp', shift);
      type('a');
      expect(selected()).toEqual(['a']);
      type('');
      key('ArrowDown', shift);
      click('e');
      await expect(handle.result).resolves.toMatchObject({ label: 'e' });
      expect(ran()).toEqual([]);
    });

    it('keeps them as others come in, and highlights one when none is listed any more', () => {
      const listed = signal(LETTERS.slice(1, 4));
      several({ items: () => listed.get() });
      key('ArrowDown', shift);
      listed.set(LETTERS);
      expect(selected()).toEqual(['b', 'c']);
      listed.set(LETTERS.slice(3));
      expect(selected()).toEqual(['e']);
    });

    it('selects one at a time where the caller takes one', () => {
      picker({ items: () => LETTERS });
      expect(document.querySelector('[role="listbox"]')?.ariaMultiSelectable).toBeNull();
      key('ArrowDown', shift);
      expect(selected()).toEqual(['b']);
      move('c', shift);
      expect(selected()).toEqual(['c']);
    });
  });

  it('opens with another item highlighted when asked, until the query changes', () => {
    picker({ initial: 1 });
    expect(highlightedLabel()).toBe('main.ts');
    type('s');
    expect(highlightedLabel()).toBe(labels()[0]);
  });

  it('highlights the item chosen from those listed, as it opens and for each query', () => {
    picker({ initial: (items) => items.findIndex((item) => item.label === 'main.ts') });
    expect(highlightedLabel()).toBe('main.ts');
    // Not listed: the first.
    type('e');
    expect(labels()).not.toContain('main.ts');
    expect(highlightedLabel()).toBe(labels()[0]);
    type('t');
    expect(highlightedLabel()).toBe('main.ts');
  });

  it('indents an item by its depth in a tree', () => {
    picker({
      items: () => [{ label: 'Square' }, { label: 'area', depth: 1 }],
    });
    const [type, member] = [...document.querySelectorAll('.cerebro-popup-item')] as HTMLElement[];
    expect(
      parseFloat(getComputedStyle(member as HTMLElement).paddingLeft) -
        parseFloat(getComputedStyle(type as HTMLElement).paddingLeft),
    ).toBe(19);
  });

  it('highlights what there is, asked for more than there is', () => {
    picker({ initial: 9 });
    expect(highlightedLabel()).toBe('shell.tsx');
  });

  it('opens below an element, kept inside the window', () => {
    const button = document.createElement('button');
    button.style.cssText = 'position: fixed; left: 100px; top: 10px; width: 80px; height: 30px;';
    document.body.append(button);
    picker({ position: { below: button } });
    expect(popup().getBoundingClientRect()).toEqual(
      expect.objectContaining({ left: 100, top: 44, width: 360 }),
    );
    popup().remove();
    button.style.left = `${String(window.innerWidth - 50)}px`;
    picker({ position: { below: button }, width: 300 });
    expect(popup().getBoundingClientRect().right).toBe(window.innerWidth - 4);
  });

  it('opens above an element, growing upwards, kept inside the window', () => {
    const button = document.createElement('button');
    button.style.cssText = 'position: fixed; left: 100px; bottom: 0; width: 80px; height: 30px;';
    document.body.append(button);
    picker({ position: { above: button } });
    const { top } = button.getBoundingClientRect();
    const box = popup().getBoundingClientRect();
    expect([box.left, box.bottom, box.width]).toEqual([100, top - 4, 360]);
    type('sh');
    expect(popup().getBoundingClientRect().top).toBeGreaterThan(box.top);
    expect(popup().getBoundingClientRect().bottom).toBe(top - 4);
    button.remove();
  });

  it('filters as you type, showing what matched, and says when nothing does', () => {
    picker({ empty: 'No files' });
    type('sh');
    expect(labels()).toEqual(['shell.tsx']);
    expect(document.querySelector('.cerebro-popup-item__match')?.textContent).toBe('sh');
    expect(document.querySelector('.cerebro-popup-item__detail')?.textContent).toBe('src');
    type('zzz');
    expect(document.querySelector('.cerebro-popup__empty')?.textContent).toBe('No files');
    expect(key('Enter').defaultPrevented).toBe(true);
    expect(key('ArrowDown').defaultPrevented).toBe(true);
  });

  it('says Nothing found by default', () => {
    picker();
    type('zzz');
    expect(document.querySelector('.cerebro-popup__empty')?.textContent).toBe('Nothing found');
  });

  it('moves with the arrows, wrapping, and pages', () => {
    const handle = picker({
      items: () => Array.from({ length: 30 }, (_, i) => ({ label: `item ${String(i)}` })),
    });
    key('ArrowUp');
    expect(highlightedLabel()).toBe('item 29');
    expect(handle.highlighted()?.label).toBe('item 29');
    key('ArrowDown');
    expect(highlightedLabel()).toBe('item 0');
    key('PageDown');
    expect(highlightedLabel()).toBe('item 10');
    key('PageDown');
    key('PageDown');
    key('PageDown');
    expect(highlightedLabel()).toBe('item 29');
    key('PageUp');
    expect(highlightedLabel()).toBe('item 19');
    key('PageUp');
    key('PageUp');
    expect(highlightedLabel()).toBe('item 0');
    expect(key('Tab').defaultPrevented).toBe(true);
    expect(key('a').defaultPrevented).toBe(false);
    expect(key('ArrowDown', { isComposing: true }).defaultPrevented).toBe(false);
  });

  it('chooses with Enter or a click, giving the focus back', async () => {
    // Inside a shadow root, as an editor's content is.
    const host = document.createElement('div');
    const before = document.createElement('button');
    host.attachShadow({ mode: 'open' }).append(before);
    document.body.append(host);
    before.focus();
    const first = picker();
    key('ArrowDown');
    key('Enter');
    expect(await first.result).toEqual(FILES[1]);
    expect(document.querySelector('.cerebro-popup')).toBeNull();
    expect(host.shadowRoot?.activeElement).toBe(before);
    const second = picker();
    const item = document.querySelectorAll('.cerebro-popup-item')[2] as HTMLElement;
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    item.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    item.click();
    expect(await second.result).toEqual(FILES[2]);
    second.close();
  });

  it('draws 200 rows, and more as it’s scrolled or stepped to the last, staying where it was', async () => {
    const items = Array.from({ length: 450 }, (_, i) => ({ label: `item ${String(i)}` }));
    picker({ items: (query) => fuzzyFilter(items, query) });
    const list = () => document.querySelector('.cerebro-popup__list') as HTMLElement;
    expect(labels()).toHaveLength(200);
    list().scrollTop = 1000;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(labels()).toHaveLength(200);
    list().scrollTop = list().scrollHeight;
    const at = list().scrollTop;
    await expect.poll(labels).toHaveLength(400);
    expect(list().scrollTop).toBe(at);
    // Typed: from the start again, and at its top.
    type('i');
    expect(labels()).toHaveLength(200);
    expect(list().scrollTop).toBe(0);
    // Up from the first: the last drawn. Down from there: the next, drawn.
    key('ArrowUp');
    expect(highlightedLabel()).toBe('item 199');
    key('ArrowDown');
    expect(highlightedLabel()).toBe('item 200');
    key('ArrowUp');
    expect(highlightedLabel()).toBe('item 199');
    for (let page = 0; page < 30; page++) key('PageDown');
    expect(highlightedLabel()).toBe('item 449');
    expect(labels()).toHaveLength(450);
    // Down from the last of all: the first.
    key('ArrowDown');
    expect(highlightedLabel()).toBe('item 0');
  });

  it('has nowhere to go in an empty list', () => {
    picker({ items: () => [] });
    for (const name of ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp']) key(name);
    expect(highlightedLabel()).toBeUndefined();
  });

  it('shows the item highlighted as it opens and for a query, however far down it is', () => {
    const items = Array.from({ length: 450 }, (_, i) => ({ label: `item ${String(i)}` }));
    let at = 320;
    picker({ items: () => items, initial: () => at });
    const list = () => document.querySelector('.cerebro-popup__list') as HTMLElement;
    const inView = () => {
      const row = document.querySelector('.cerebro-popup-item--highlighted') as HTMLElement;
      const { top, bottom } = row.getBoundingClientRect();
      const box = list().getBoundingClientRect();
      return top >= box.top && bottom <= box.bottom;
    };
    expect(highlightedLabel()).toBe('item 320');
    expect(inView()).toBe(true);
    at = 90;
    type('x');
    expect(highlightedLabel()).toBe('item 90');
    expect(inView()).toBe(true);
  });

  it('tells of query changes, for a search whose results its items read', () => {
    const results = signal<PickerItem[]>([]);
    const queries: string[] = [];
    picker({
      items: () => results.get(),
      onQueryChange: (query) => {
        queries.push(query);
        results.set([{ label: `result for ${query}` }]);
      },
    });
    type('ab');
    expect(queries).toEqual(['ab']);
    expect(labels()).toEqual(['result for ab']);
  });

  it('highlights under a moving pointer only', () => {
    picker();
    const items = document.querySelectorAll<HTMLElement>('.cerebro-popup-item');
    const move = (index: number, clientY: number) =>
      (items[index] as HTMLElement).dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY }),
      );
    move(0, 30);
    expect(highlightedLabel()).toBe('README.md');
    // The list shifted under a still pointer: no movement of its own.
    move(2, 30);
    expect(highlightedLabel()).toBe('README.md');
    move(2, 32);
    expect(highlightedLabel()).toBe('shell.tsx');
  });

  it('closes on Escape, a press outside, or leaving the window, but not a press inside', async () => {
    const owner = document.createElement('button');
    document.body.append(owner);
    const press = (target: EventTarget) =>
      target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    for (const how of ['escape', 'outside', 'blur', 'resize']) {
      const handle = picker({ owner });
      press(search());
      press(owner);
      // A menu opened over it (its settings) is part of it; one there before it isn't.
      const menu = (after: boolean) => {
        const element = document.createElement('div');
        element.className = 'cerebro-menu';
        if (after) document.body.append(element);
        else document.body.prepend(element);
        return element;
      };
      const over = menu(true);
      press(over);
      expect(handle.open).toBe(true);
      over.remove();
      if (how === 'outside') {
        const under = menu(false);
        press(under);
        under.remove();
        expect(await handle.result).toBeUndefined();
        continue;
      }
      if (how === 'escape') key('Escape');
      else window.dispatchEvent(new Event(how));
      expect(await handle.result).toBeUndefined();
    }
  });

  it('keeps keys from the app behind it', () => {
    const app = vi.fn();
    window.addEventListener('keydown', app);
    picker();
    key('n', { ctrlKey: true, shiftKey: true });
    window.removeEventListener('keydown', app);
    expect(app).not.toHaveBeenCalled();
  });

  it('shows groups, icons and shortcuts, and follows what its items read', () => {
    const extra = signal(false);
    picker({
      items: () => [
        { label: 'New Branch…', icon: () => <i class="test-icon" /> },
        { label: 'main', group: 'Local' },
        { label: 'feat/x', group: 'Local' },
        ...(extra.get() ? [{ label: 'origin/main', group: 'Remote', shortcut: 'R' }] : []),
      ],
    });
    const groups = () =>
      [...document.querySelectorAll('.cerebro-popup__group')].map((g) => g.textContent);
    expect(groups()).toEqual(['Local']);
    expect(document.querySelectorAll('.test-icon')).toHaveLength(1);
    extra.set(true);
    expect(groups()).toEqual(['Local', 'Remote']);
    expect(
      [...document.querySelectorAll('.cerebro-popup-item__shortcut')].at(-1)?.textContent,
    ).toBe('R');
  });

  it('keeps the rows its items had when others come in, a press on one choosing it', async () => {
    // Search Everywhere's results arrive one kind at a time; a row held across one (Playwright's
    // click in CI) was a row no longer in the page.
    const late = signal<PickerItem[]>([]);
    const handle = picker({ items: () => [...late.get(), ...FILES] });
    const row = () =>
      [...document.querySelectorAll('.cerebro-popup-item')].find((r) =>
        r.textContent.includes('shell.tsx'),
      ) as HTMLElement;
    const held = row();
    key('ArrowDown');
    key('ArrowDown');
    expect(held.classList).toContain('cerebro-popup-item--highlighted');
    late.set([{ label: 'Layout', group: 'Classes' }]);
    expect(row()).toBe(held);
    expect(held.dataset['index']).toBe('3');
    // The highlight stays at its index, as before.
    expect(highlightedLabel()).toBe('main.ts');
    expect(held.getAttribute('aria-selected')).toBe('false');
    // A row that's gone goes, and the same item again is a row again.
    late.set([]);
    late.set([{ label: 'Layout', group: 'Classes' }]);
    expect(labels()).toEqual(['Layout', 'README.md', 'main.ts', 'shell.tsx']);
    await userEvent.click(held);
    expect(await handle.result).toEqual(FILES[2]);
  });

  it('keeps a row for each of two items that read the same', () => {
    picker({ items: () => [{ label: 'a' }, { label: 'a' }] });
    expect(labels()).toEqual(['a', 'a']);
  });

  it('shows more of a group with its “more” item, by Enter or a click, staying open', async () => {
    const shown = signal(1);
    const handle = picker({
      items: () => [
        ...['a', 'b', 'c'].slice(0, shown.get()).map((label) => ({ label, group: 'Letters' })),
        ...(shown.get() < 3
          ? [
              {
                label: '… more',
                group: 'Letters',
                more: () => {
                  shown.set(shown.peek() + 1);
                },
              },
            ]
          : []),
      ],
    });
    // Small and muted, as the group's header.
    const more = document.querySelector('.cerebro-popup-item--more') as HTMLElement;
    const header = document.querySelector('.cerebro-popup__group') as HTMLElement;
    expect(getComputedStyle(more).fontSize).toBe(getComputedStyle(header).fontSize);
    expect(getComputedStyle(more).color).toBe(getComputedStyle(header).color);
    key('ArrowDown');
    key('Enter');
    expect(labels()).toEqual(['a', 'b', '… more']);
    expect(handle.open).toBe(true);
    await userEvent.click(document.querySelector('.cerebro-popup-item--more') as HTMLElement);
    expect(labels()).toEqual(['a', 'b', 'c']);
    expect(handle.open).toBe(true);
  });

  it('opens an item’s submenu beside its row, staying open unless it says to close', async () => {
    let answer: (close: boolean) => void = () => undefined;
    const submenu = vi.fn<(row: HTMLElement) => Promise<boolean>>(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const handle = picker({
      items: () => [{ label: 'main' }, { label: 'side', submenu }],
    });
    expect(document.querySelectorAll('.cerebro-popup-item__arrow')).toHaveLength(1);
    // Right moves the caret in the field until it's at the end.
    type('x');
    search().setSelectionRange(0, 0);
    key('ArrowDown');
    expect(key('ArrowRight').defaultPrevented).toBe(false);
    search().setSelectionRange(1, 1);
    expect(key('ArrowRight').defaultPrevented).toBe(true);
    expect(submenu).toHaveBeenCalledTimes(1);
    expect(submenu.mock.calls[0]?.[0].textContent).toBe('side');
    // Open: once only, and presses outside are its own.
    key('Enter');
    expect(submenu).toHaveBeenCalledTimes(1);
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(handle.open).toBe(true);
    answer(false);
    await vi.waitFor(() => {
      expect(handle.open).toBe(true);
    });
    // A click opens it too; something chosen there closes the popup.
    await userEvent.click(document.querySelectorAll('.cerebro-popup-item')[1] as Element);
    expect(submenu).toHaveBeenCalledTimes(2);
    answer(true);
    expect(await handle.result).toBeUndefined();
    expect(handle.open).toBe(false);
  });

  it('checks and unchecks options, staying open; one that can’t be chosen is greyed', async () => {
    const checked = signal<string[]>([]);
    const handle = picker({
      items: () =>
        ['--rebase', '--ff-only'].map((flag) => ({
          label: flag,
          option: {
            checked: checked.get().includes(flag),
            run: () => {
              const now = checked.peek();
              checked.set(now.includes(flag) ? now.filter((c) => c !== flag) : [...now, flag]);
            },
          },
          // Each goes only without the other.
          disabled: !checked.get().every((c) => c === flag),
        })),
    });
    const disabled = () =>
      [...document.querySelectorAll('.cerebro-popup-item')].map((r) =>
        r.classList.contains('cerebro-popup-item--disabled'),
      );
    key('Enter');
    expect(checked.get()).toEqual(['--rebase']);
    expect(handle.open).toBe(true);
    expect(disabled()).toEqual([false, true]);
    // Greyed: nothing. (Forced: Playwright clicks nothing aria-disabled, which is what's tried.)
    await userEvent.click(document.querySelectorAll('.cerebro-popup-item')[1] as Element, {
      force: true,
    });
    expect(checked.get()).toEqual(['--rebase']);
    key('Enter');
    expect(checked.get()).toEqual([]);
    expect(disabled()).toEqual([false, false]);
    expect(handle.open).toBe(true);
  });

  it('greys an action that can’t be done, which choosing does nothing to', async () => {
    const handle = picker({
      items: () => [{ label: 'New Branch…', disabled: true }, { label: 'main' }],
    });
    const rows = [...document.querySelectorAll('.cerebro-popup-item')];
    expect(rows.map((r) => r.getAttribute('aria-disabled'))).toEqual(['true', null]);
    expect(rows[0]?.classList.contains('cerebro-popup-item--disabled')).toBe(true);
    key('Enter');
    // Forced: Playwright clicks nothing aria-disabled, which is what's tried.
    await userEvent.click(rows[0] as Element, { force: true });
    expect(handle.open).toBe(true);
    key('ArrowDown');
    key('Enter');
    expect(await handle.result).toEqual({ label: 'main' });
  });

  it('says why an action is greyed', () => {
    picker({ items: () => [{ label: 'New', disabled: true, title: 'Not yet' }] });
    expect(document.querySelector<HTMLElement>('.cerebro-popup-item')?.title).toBe('Not yet');
  });

  it('is resized by its right and bottom edges, within the window, keeping the size', () => {
    const size = signal<PopupSize | undefined>(undefined);
    picker({ size });
    const own = popup().getBoundingClientRect();
    const drag = (edge: string, x: number, y: number, button = 0) => {
      const grip = popup().querySelector(`.cerebro-popup__grip--${edge}`) as HTMLElement;
      // The pointer isn't a real one.
      vi.spyOn(grip, 'setPointerCapture').mockImplementation(() => undefined);
      const send = (type: string, clientX: number, clientY: number) =>
        grip.dispatchEvent(
          new PointerEvent(type, { clientX, clientY, button, bubbles: true, cancelable: true }),
        );
      send('pointerdown', 100, 100);
      send('pointermove', 100 + x, 100 + y);
      send('lostpointercapture', 0, 0);
      send('pointermove', 0, 0);
      const { width, height } = popup().getBoundingClientRect();
      return [width, height];
    };
    expect(drag('right', 30, 50, 2)).toEqual([own.width, own.height]);
    expect(size.get()).toBeUndefined();
    const height = Math.round(own.height);
    // The least it can be, one side at a time.
    expect(drag('right', -30, 50)).toEqual([own.width - 30, Math.max(height, 120)]);
    expect(drag('bottom', 50, 90)).toEqual([own.width - 30, Math.max(height, 120) + 90]);
    expect(drag('corner', -9000, -9000)).toEqual([200, 120]);
    drag('corner', 9000, 9000);
    expect(popup().getBoundingClientRect().right).toBe(window.innerWidth - 4);
    expect(document.activeElement).toBe(search());
    size.set(undefined);
    expect(popup().getBoundingClientRect().height).toBe(own.height);
    expect(popup().getBoundingClientRect().width).toBe(own.width);
  });

  it('closes an item with its close button, keeping the popup open', async () => {
    const tabs = signal(['a.ts', 'b.ts']);
    const handle = picker({
      items: () =>
        tabs.get().map((label) => ({
          label,
          close: {
            label: `Close ${label}`,
            run: () => {
              tabs.set(tabs.get().filter((t) => t !== label));
            },
          },
        })),
    });
    const close = document.querySelector('[aria-label="Close b.ts"]') as HTMLElement;
    // Shown on the highlighted item, and the one hovered.
    expect(getComputedStyle(close).visibility).toBe('hidden');
    await userEvent.hover(close.parentElement as HTMLElement);
    expect(getComputedStyle(close).visibility).toBe('visible');
    await userEvent.click(close);
    expect(labels()).toEqual(['a.ts']);
    expect(handle.open).toBe(true);
    expect(document.querySelectorAll('.cerebro-popup-item__close')).toHaveLength(1);
  });

  it('runs an item’s iconClick for a click on its icon, keeping the popup open', async () => {
    const marked = signal<string[]>([]);
    const handle = picker({
      items: () =>
        ['a', 'b'].map((label) => ({
          label,
          icon: () => <i class="test-icon">{label}</i>,
          ...(label === 'a'
            ? {
                iconClick: () => {
                  marked.set([...marked.get(), label]);
                },
              }
            : {}),
        })),
    });
    const icons = [...document.querySelectorAll<HTMLElement>('.test-icon')];
    await userEvent.click(icons[0] as HTMLElement);
    expect(marked.get()).toEqual(['a']);
    expect(handle.open).toBe(true);
    // Without one, a click on the icon chooses the item, as one anywhere else on it.
    await userEvent.click(icons[1] as HTMLElement);
    expect(handle.open).toBe(false);
    expect((await handle.result)?.label).toBe('b');
  });

  it('shows a header, options beside the field, and the highlighted item in a preview', () => {
    const matchCase = signal(false);
    picker({
      altKeys: 'CWX',
      header: () => <span class="test-title">Find in Files</span>,
      options: () => <button class="test-option">Aa</button>,
      toolbar: () => <button class="test-scope">Directory</button>,
      preview: (item) => <p class="test-preview">{item?.label ?? 'none'}</p>,
      onKey: (event) => {
        if (event.key !== 'c' || !event.altKey) return false;
        matchCase.set(!matchCase.get());
        return true;
      },
    });
    expect(document.querySelector('.cerebro-popup__header')?.textContent).toBe('Find in Files');
    // Its Alt keys, which the menu bar leaves to it.
    expect((document.querySelector('.cerebro-popup') as HTMLElement).dataset['altKeys']).toBe(
      'CWX',
    );
    expect(document.querySelector('.cerebro-popup__search-row .test-option')).not.toBeNull();
    // The toolbar between the field and the list.
    const toolbar = document.querySelector('.cerebro-popup__toolbar') as HTMLElement;
    expect(toolbar.querySelector('.test-scope')).not.toBeNull();
    expect(toolbar.previousElementSibling?.classList.contains('cerebro-popup__search-row')).toBe(
      true,
    );
    expect(toolbar.nextElementSibling?.classList.contains('cerebro-popup__list')).toBe(true);
    const preview = () => document.querySelector('.test-preview')?.textContent;
    expect(preview()).toBe('README.md');
    key('ArrowDown');
    expect(preview()).toBe('main.ts');
    type('nothing like it');
    expect(preview()).toBe('none');
    // The caller's keys first: handled, they go no further.
    expect(key('c', { altKey: true }).defaultPrevented).toBe(true);
    expect(matchCase.get()).toBe(true);
    expect(key('x', { altKey: true }).defaultPrevented).toBe(false);
    expect(document.querySelector('.cerebro-popup__ad')).toBeNull();
  });

  it('shows its ad text below the list, as IntelliJ’s popups do', () => {
    picker({ ad: 'Press Delete to clear the filter' });
    const ad = document.querySelector('.cerebro-popup__ad') as HTMLElement;
    expect(ad.textContent).toBe('Press Delete to clear the filter');
    expect(ad.previousElementSibling?.classList.contains('cerebro-popup__list')).toBe(true);
  });

  it('draws an item’s body under its label, its full width, the row as tall as it is', () => {
    const handle = openPicker({
      label: 'Recent Locations',
      position: 'top',
      items: () => [
        { label: 'a.ts', body: () => <pre class="lines">{'one\ntwo\nthree'}</pre> },
        { label: 'b.ts' },
      ],
    });
    const [first, second] = [...document.querySelectorAll('.cerebro-popup-item')] as HTMLElement[];
    const body = first?.querySelector('.cerebro-popup-item__body') as HTMLElement;
    expect(body.textContent).toBe('one\ntwo\nthree');
    expect(body.getBoundingClientRect().top).toBeGreaterThan(
      (first?.querySelector('.cerebro-popup-item__label') as HTMLElement).getBoundingClientRect()
        .bottom - 1,
    );
    expect(first?.getBoundingClientRect().height).toBeGreaterThan(
      (second?.getBoundingClientRect().height ?? 0) * 2,
    );
    expect(second?.querySelector('.cerebro-popup-item__body')).toBeNull();
    handle.close();
  });

  it('keeps the highlight in a list that shrinks, and puts text in its field when asked', async () => {
    const items = signal(['a.ts', 'b.ts', 'c.ts']);
    const handle = openPicker({
      label: 'Recent Locations',
      position: 'top',
      items: (query) =>
        items
          .get()
          .filter((label) => label.includes(query))
          .map((label) => ({ label })),
    });
    const highlightedRow = () =>
      document.querySelector('.cerebro-popup-item--highlighted .cerebro-popup-item__label')
        ?.textContent;
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    await expect.poll(highlightedRow).toBe('c.ts');
    // The last gone: the one before it, now the last.
    items.set(['a.ts', 'b.ts']);
    await expect.poll(highlightedRow).toBe('b.ts');
    items.set([]);
    items.set(['a.ts', 'b.ts']);
    await expect.poll(highlightedRow).toBe('a.ts');
    handle.setQuery('b');
    expect((document.querySelector('.cerebro-popup__search') as HTMLInputElement).value).toBe('b');
    expect(handle.highlighted()?.label).toBe('b.ts');
    handle.close();
  });

  it('draws a row again when its body is another one, under the same label', () => {
    const first = () => <pre>one</pre>;
    const second = () => <pre>two</pre>;
    const body = signal(first);
    const handle = openPicker({
      label: 'Recent Locations',
      position: 'top',
      items: () => [{ label: 'a.ts', body: body.get() }],
    });
    const text = () => document.querySelector('.cerebro-popup-item__body')?.textContent;
    expect(text()).toBe('one');
    body.set(second);
    expect(text()).toBe('two');
    expect(document.querySelectorAll('.cerebro-popup-item')).toHaveLength(1);
    handle.close();
  });
});
