// Popups with a search field over a list, as IntelliJ's Search Everywhere, Go to File and branch
// popup: typing filters the list, Up and Down move through it (wrapping), Page Up and Page Down
// jump, Enter chooses, Escape closes. Several can be selected where the caller takes several. They
// aren't modal: a press outside or leaving the window closes them. Keys go to the open one wherever
// the focus is, and don't reach the app's shortcuts.
//
// The caller gives the items for each query, so it decides how to search (fuzzyFilter for a list in
// hand, the host for a repo's files). Items may be grouped, with a header over each group.

import { type Child, focusedElement, onCleanup, render } from '@cerebro-ide/jsx';
import { computed, effect, makeObservable, signal, type Signal } from '@cerebro-ide/reactive';
import { takeStrayKeys } from './keys.js';
import { SearchHistoryButton, showSearchHistory, showsHistory } from './history.js';
import { PAGE, rangeEnd, rangeOf, type Several, toggled } from './several.js';

export interface PickerItem {
  label: string;
  /** A class for the label, read reactively: a changed symbol's colour, in File Structure. */
  labelClass?: () => string | undefined;
  /** Shown muted after the label: a file's directory, for example. */
  detail?: string;
  /** Shown at the right, muted: a command's shortcut. */
  shortcut?: string;
  /** How deep in a tree it is, indented as deep: File Structure's members under their types. */
  depth?: number;
  icon?: () => Child;
  /**
   * Clicking the item's icon runs this instead of choosing the item, and the popup stays open:
   * IntelliJ's branches popup marks a favorite so. The list follows what its items read.
   */
  iconClick?: () => void;
  /** Items of one group are listed together, under a header with its name. */
  group?: string;
  /** Indices in the label of the characters that matched the query, shown bold. */
  highlight?: readonly number[];
  /**
   * Drawn under the row's label, its full width, the row as tall as it needs: Recent Locations'
   * lines of code, as IntelliJ's.
   */
  body?: () => Child;
  /**
   * A close button at the item's end, shown while it's hovered or highlighted: IntelliJ's list of
   * hidden tabs has one per tab. The list follows what its items read, so a closed one goes.
   */
  close?: { label: string; run: () => void };
  /**
   * An item that shows more instead of being chosen: Search Everywhere's "… more" under a kind in
   * All, as IntelliJ's. Choosing it runs this, and the popup stays open. Drawn as the headers are.
   */
  more?: () => void;
  /**
   * A submenu, as IntelliJ's branches popup has for each branch: an arrow at the item's end.
   * Choosing the item, or Right at the end of the search field, opens it beside the row, the popup
   * staying open behind it. It resolves with whether the popup closes too: something was chosen in
   * it, or it was dismissed by a press outside.
   */
  submenu?: (row: HTMLElement) => Promise<boolean>;
  /**
   * An option, checked or not, as IntelliJ's options popups have (the Pull dialog's Add Pull
   * Options): choosing it runs `run`, and the popup stays open. Its check mark is its `icon`.
   */
  option?: { checked: boolean; run: () => void };
  /**
   * Greyed, and choosing it does nothing: an option that can't go with those checked, an action
   * that can't be done here (the branches popup's New Branch… before the first commit).
   */
  disabled?: boolean;
  /** Its tooltip: why it's greyed. */
  title?: string | undefined;
}

/**
 * Where a popup opens: below an element (a toolbar button) or a place (an editor's caret), above
 * one (the status bar's), growing upwards, or at the top centre of the window.
 */
export type PopupPosition =
  | { below: Pick<Element, 'getBoundingClientRect'> }
  | { above: Pick<Element, 'getBoundingClientRect'> }
  | 'top';

export interface PopupSize {
  width: number;
  height: number;
}

export interface PickerOptions<T extends PickerItem> {
  /** What is being chosen, for screen readers. */
  label: string;
  /** The items for a query. Read reactively, so the list follows what it reads. */
  items: (query: string) => readonly T[];
  position: PopupPosition;
  placeholder?: string;
  /** The text the search field starts with, selected, so what's typed replaces it. */
  query?: string;
  /** Default: 600 at the top, 360 below an element. */
  width?: number;
  /**
   * Lets the popup be resized by its right and bottom edges, as IntelliJ's: the size it was given,
   * undefined for its own. For one at the top or below an element.
   */
  size?: Signal<PopupSize | undefined>;
  /** Shown when nothing matches. Default: Nothing found. */
  empty?: string;
  /**
   * Called as the query changes, to start a search elsewhere (the host's index, say) whose results
   * `items` then reads. (`items` itself mustn't start one: it runs as a computed value.)
   */
  onQueryChange?: (query: string) => void;
  /**
   * Lets several items be selected (see `several.ts`): Enter then gives them to `run`, the popup
   * closed with no item.
   */
  several?: Several<T>;
  /** Presses inside this element don't close the popup; it handles them (the button it opened from). */
  owner?: Element;
  /** Above the search field: a title, and what was found, as Find in Files'. */
  header?: () => Child;
  /** Beside the search field, at its right: options such as Find in Files' Match Case. */
  options?: () => Child;
  /** Below the search field, above the list: Find in Files' scopes, say. */
  toolbar?: () => Child;
  /** Below the list: the highlighted item shown in full (Find in Files' code). Read reactively. */
  preview?: (item: T | undefined) => Child;
  /** A line below the list, IntelliJ's ad text: a hint, such as the Log filters' "Press Delete…". */
  ad?: string;
  /** Keys pressed in the search field, before the popup's own; returns whether it handled one. */
  onKey?: (event: KeyboardEvent) => boolean;
  /**
   * The item highlighted as it opens, until the query changes (Recent Files': the second); or, as a
   * function, chosen from the items listed as it opens and for each query (File Structure's: the
   * symbol at the caret, then the first that matches).
   */
  initial?: number | ((items: readonly T[]) => number);
  /**
   * Letters the popup handles with Alt (its options': Find in Files' Alt+C), which the menu bar then
   * leaves to it (`data-alt-keys`).
   */
  altKeys?: string;
  /**
   * The search field's history, as IntelliJ's Find in Files' (SearchTextArea): its button at the
   * field's start, and Alt+Down; the text chosen is put in the field, as if typed.
   */
  history?: { label: string; icon: Child; texts: () => readonly string[] };
}

export interface PickerHandle<T> {
  /** Resolves when the popup closes: with the chosen item, or undefined. */
  readonly result: Promise<T | undefined>;
  readonly open: boolean;
  close(): void;
  /** The item highlighted now: Replace in Files' Replace acts on it. */
  highlighted(): T | undefined;
  /** Puts `text` in the search field, as if typed: Recent Locations clears it as its list flips. */
  setQuery(text: string): void;
}

/**
 * The rows drawn at first, and with each time the list comes to its last one: thousands of matches
 * would be slow to draw at once.
 */
const DRAWN = 200;

/** The smallest a popup can be resized to. */
const LEAST: PopupSize = { width: 200, height: 120 };

/** The space between a popup and the window's top edge, or the element it opens below. */
const GAP = 4;

/**
 * Where the pointer was before its latest move, from every move in the window: a list shifting
 * under a still pointer makes the browser send moves at the same place, which mustn't take over
 * from the keyboard. Positions, not movementX and movementY: Chrome gave those as 0 for
 * Playwright's moves (measured in CI), and the guard must not depend on how a move was made.
 */
let previousPointer: { x: number; y: number } | undefined;
let pointer: { x: number; y: number } | undefined;
window.addEventListener(
  'pointermove',
  (event) => {
    previousPointer = pointer;
    pointer = { x: event.clientX, y: event.clientY };
  },
  { capture: true, passive: true },
);

/** Whether a move is the pointer's own, not the page's moving under it. */
function pointerMoved(event: PointerEvent): boolean {
  return previousPointer?.x !== event.clientX || previousPointer.y !== event.clientY;
}

class PickerState {
  query = '';
  /** The highlighted item's index; -1 for none. */
  index = 0;
  /**
   * The items selected together, by what they read as (`rowKey`), as others may come in among them:
   * none while one's highlighted alone.
   */
  selected: ReadonlySet<string> = new Set();
  /** How many rows are drawn, of as many items: more as the list is gone down. */
  drawn = DRAWN;

  constructor() {
    makeObservable(this);
  }
}

/**
 * A drawn row, kept while the list has an item that reads the same: results that come in later
 * (Search Everywhere's, one kind at a time) move it instead of replacing it, so a press on it
 * still lands on it. Its item is the latest that reads so.
 */
interface Row<T> {
  node: Node;
  index: Signal<number>;
  item: T;
  dispose: () => void;
}

/** What a row shows of its item: items that read the same share a row. */
function rowKey(item: PickerItem): string {
  return JSON.stringify([
    item.group,
    item.label,
    item.detail,
    item.shortcut,
    item.depth,
    item.highlight,
    item.more !== undefined,
    item.close?.label,
    item.submenu !== undefined,
    item.option?.checked,
    item.disabled,
    item.title,
  ]);
}

function cls(...names: (string | false | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

/** A label's class, its item's own with it. */
export function labelClass(item: Pick<PickerItem, 'labelClass'>): string {
  const more = item.labelClass?.();
  return more ? `cerebro-popup-item__label ${more}` : 'cerebro-popup-item__label';
}

/** A label with its matched characters in bold (the Switcher's speed search's too). */
export function highlighted(label: string, highlight: readonly number[] | undefined): Child {
  if (!highlight?.length) return label;
  const marked = new Set(highlight);
  const parts: Child[] = [];
  let run = '';
  let bold = false;
  const flush = () => {
    if (run) parts.push(bold ? <b class="cerebro-popup-item__match">{run}</b> : run);
    run = '';
  };
  // Indices are UTF-16 ones, as match() gives them.
  for (let i = 0; i < label.length; i++) {
    if (marked.has(i) !== bold) {
      flush();
      bold = !bold;
    }
    run += label[i] as string;
  }
  flush();
  return parts;
}

class Picker<T extends PickerItem> implements PickerHandle<T> {
  open = true;
  readonly result: Promise<T | undefined>;
  private resolve!: (value: T | undefined) => void;
  private readonly state = new PickerState();
  private readonly items;
  private readonly element: HTMLElement;
  private readonly restoreFocus: HTMLElement;
  private readonly dispose: () => void;
  private readonly releaseKeys: () => void;
  private rows = new Map<string, Row<T>>();
  // Set as the popup is drawn, in the constructor.
  private field!: HTMLInputElement;
  private list!: HTMLElement;
  /** The items selected together that are listed, in the list's order. */
  private readonly together = computed(() => {
    const { selected } = this.state;
    return selected.size === 0 ? [] : this.items.get().filter((item) => selected.has(rowKey(item)));
  });
  /** Where a range of items selected together starts. */
  private anchor = 0;
  /** A submenu open beside a row: presses outside are its to handle. */
  private submenuOpen = false;

  constructor(private readonly options: PickerOptions<T>) {
    this.result = new Promise((resolve) => {
      this.resolve = resolve;
    });
    this.state.query = options.query ?? '';
    this.items = computed(() => options.items(this.state.query));
    this.state.index = this.initial(
      typeof options.initial === 'function' ? undefined : options.initial,
    );
    // Inside an editor's shadow root too.
    this.restoreFocus = focusedElement();
    this.element = document.createElement('div');
    this.element.className = 'cerebro-popup';
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', options.label);
    if (options.altKeys) this.element.dataset['altKeys'] = options.altKeys;
    const top = options.position === 'top';
    const width = options.width ?? (top ? 600 : 360);
    this.element.style.width = `${String(width)}px`;
    document.body.append(this.element);
    const handle = render(() => this.view(), this.element);
    const { size } = options;
    const sizing = effect(() => {
      const given = size?.get();
      this.element.style.width = `${String(given?.width ?? width)}px`;
      this.element.style.height = given ? `${String(given.height)}px` : '';
      this.element.classList.toggle('cerebro-popup--sized', given !== undefined);
      return undefined;
    });
    this.dispose = () => {
      handle.dispose();
      sizing.dispose();
    };
    this.list = this.element.querySelector('.cerebro-popup__list') as HTMLElement;
    this.place();
    this.highlight(this.state.index);
    window.addEventListener('pointerdown', this.onPointerDown, true);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onBlur);
    this.releaseKeys = takeStrayKeys(this.element, this.field, this.onFieldKey);
    this.field.focus();
    this.field.select();
  }

  close(): void {
    this.finish(undefined);
  }

  /** The item to highlight in the list as it is: `at`, or the one `initial` chooses, if it's there. */
  private initial(at = 0): number {
    const items = this.items.get();
    const { initial } = this.options;
    const index = typeof initial === 'function' ? initial(items) : at;
    return Math.max(0, Math.min(index, items.length - 1));
  }

  highlighted(): T | undefined {
    return this.items.peek()[this.state.index];
  }

  setQuery(text: string): void {
    this.field.value = text;
    this.query(text);
  }

  /** The query is `text` now: the first item is highlighted again, and the owner told. */
  private query(text: string): void {
    this.state.query = text;
    this.state.drawn = DRAWN;
    this.highlight(this.initial());
    this.options.onQueryChange?.(text);
  }

  private finish(result: T | undefined): void {
    if (!this.open) return;
    this.open = false;
    window.removeEventListener('pointerdown', this.onPointerDown, true);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onBlur);
    this.releaseKeys();
    this.dispose();
    this.element.remove();
    this.restoreFocus.focus();
    this.resolve(result);
  }

  private place(): void {
    const { position } = this.options;
    const { style } = this.element;
    const width = this.element.getBoundingClientRect().width;
    const px = (length: number) => `${String(Math.round(length))}px`;
    const inside = (left: number) =>
      px(Math.max(GAP, Math.min(left, window.innerWidth - width - GAP)));
    if (typeof position === 'object' && 'above' in position) {
      const anchor = position.above.getBoundingClientRect();
      style.left = inside(anchor.left);
      style.bottom = px(window.innerHeight - anchor.top + GAP);
      style.maxHeight = px(anchor.top - 2 * GAP);
      return;
    }
    let left: number;
    let top: number;
    if (position === 'top') {
      left = (window.innerWidth - width) / 2;
      top = window.innerHeight * 0.15;
    } else {
      const anchor = position.below.getBoundingClientRect();
      left = anchor.left;
      top = anchor.bottom + GAP;
    }
    style.left = inside(left);
    style.top = px(top);
    style.maxHeight = px(window.innerHeight - top - GAP);
  }

  /** Resizes the popup from an edge, or both from the corner, until the pointer lets go. */
  private startResize(down: PointerEvent, edge: 'right' | 'bottom' | 'corner'): void {
    // Keeps the focus in the search field.
    down.preventDefault();
    if (down.button !== 0) return;
    const size = this.options.size as NonNullable<PickerOptions<T>['size']>;
    const from = this.element.getBoundingClientRect();
    const grip = down.currentTarget as HTMLElement;
    grip.setPointerCapture(down.pointerId);
    grip.onpointermove = (event) => {
      const wider = edge === 'bottom' ? 0 : event.clientX - down.clientX;
      const taller = edge === 'right' ? 0 : event.clientY - down.clientY;
      const within = (length: number, least: number, most: number) =>
        Math.round(Math.max(least, Math.min(length, most)));
      size.set({
        width: within(from.width + wider, LEAST.width, window.innerWidth - from.left - GAP),
        height: within(from.height + taller, LEAST.height, window.innerHeight - from.top - GAP),
      });
    };
    grip.onlostpointercapture = () => {
      grip.onpointermove = null;
    };
  }

  private readonly onBlur = () => {
    this.close();
  };

  private readonly onPointerDown = (event: PointerEvent) => {
    if (this.submenuOpen) return;
    const target = event.target as Node;
    // A popup or menu opened over this one (its search history, its settings) is part of it while
    // it's open.
    const over = (target as Element).closest('.cerebro-popup, .cerebro-menu');
    const later =
      over != null &&
      (this.element.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    if (!this.element.contains(target) && !this.options.owner?.contains(target) && !later) {
      this.close();
    }
  };

  /** Selects the items from the first selected to the one at `to`, those that can be. */
  private extend(to: number, several: Several<T>): void {
    if (this.together.get().length === 0) this.anchor = this.state.index;
    const range = rangeOf(this.items.get(), this.anchor, to, several);
    this.highlight(to);
    this.state.selected = new Set(range.map(rowKey));
  }

  /** Selects the item at `index` too, or no longer: the first alone, where none was. */
  private toggle(index: number, { can }: Several<T>): void {
    const item = this.items.get()[index] as T;
    if (!can(item)) return;
    const selected = toggled(this.state.selected, rowKey(item));
    this.highlight(index);
    this.anchor = index;
    this.state.selected = selected;
  }

  /**
   * Highlights the item at `index`, alone, scrolling it into view; the first with what's over it.
   */
  private highlight(index: number): void {
    this.state.selected = new Set();
    if (index >= this.state.drawn) this.state.drawn = index + DRAWN;
    this.state.index = index;
    if (index === 0) this.list.scrollTop = 0;
    this.element
      .querySelector(`[data-index="${String(index)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }

  /** Draws the next rows, once the list is scrolled to within its height of the last drawn. */
  private drawMore(): void {
    const { scrollTop, scrollHeight, clientHeight } = this.list;
    if (this.state.drawn >= this.items.get().length) return;
    if (scrollHeight - scrollTop - clientHeight < clientHeight) this.state.drawn += DRAWN;
  }

  /** A key for the search field: its history's, else the popup's. */
  private readonly onFieldKey = (event: KeyboardEvent) => {
    if (this.options.history && showsHistory(event)) {
      event.preventDefault();
      event.stopPropagation();
      this.showHistory(this.options.history);
      return;
    }
    this.onKey(event);
  };

  private showHistory(shown: NonNullable<PickerOptions<T>['history']>): void {
    void showSearchHistory({
      label: shown.label,
      texts: shown.texts(),
      below: this.element.querySelector('.cerebro-popup__search-row') as HTMLElement,
    }).then((text) => {
      if (text !== undefined) this.setQuery(text);
    });
  }

  private readonly onKey = (event: KeyboardEvent) => {
    // Keys stay in the popup: the app's shortcuts don't run while typing in it.
    event.stopPropagation();
    if (event.isComposing) return;
    if (this.options.onKey?.(event)) {
      event.preventDefault();
      return;
    }
    const { length } = this.items.get();
    // Up from the first goes to the last drawn: to the last of all, thousands may have to be.
    const last = Math.min(length, this.state.drawn) - 1;
    const { index } = this.state;
    const { field } = this;
    const { several } = this.options;
    if (
      event.key === 'ArrowRight' &&
      this.items.get()[index]?.submenu &&
      field.selectionStart === field.value.length
    ) {
      event.preventDefault();
      this.choose(index);
      return;
    }
    /** Highlights another item; there's none to move to in an empty list. */
    const go = (to: number) => {
      if (length) this.highlight(to);
    };
    const keys: Record<string, () => void> = {
      ArrowDown: () => {
        go((index + 1) % length);
      },
      ArrowUp: () => {
        go(index === 0 ? last : index - 1);
      },
      PageDown: () => {
        go(Math.min(index + PAGE, length - 1));
      },
      PageUp: () => {
        go(Math.max(index - PAGE, 0));
      },
      Enter: () => {
        const together = this.together.get();
        const [first, second] = together;
        if (second) {
          this.finish(undefined);
          several?.run(together);
        } else if (first) this.finish(first);
        else this.choose(index);
      },
      Escape: () => {
        this.close();
      },
      Tab: () => undefined,
    };
    const end = several && rangeEnd(event, index, length);
    if (several && end !== undefined) {
      event.preventDefault();
      this.extend(end, several);
      return;
    }
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  private choose(index: number): void {
    const item = this.items.get()[index];
    if (item?.disabled) return;
    if (item?.more) item.more();
    else if (item?.option) item.option.run();
    else if (item?.submenu) void this.openSubmenu(item.submenu, index);
    else if (item) this.finish(item);
  }

  /** Opens an item's submenu beside its row; the popup closes after it if it says so. */
  private async openSubmenu(submenu: (row: HTMLElement) => Promise<boolean>, index: number) {
    if (this.submenuOpen) return;
    this.highlight(index);
    const row = this.element.querySelector(`[data-index="${String(index)}"]`) as HTMLElement;
    this.submenuOpen = true;
    const close = await submenu(row);
    this.submenuOpen = false;
    if (close) this.finish(undefined);
  }

  /** Draws a row for an item, at an index that changes as items come in before it. */
  private row(item: T, at: number): Row<T> {
    const { state } = this;
    const index = signal(at);
    const key = rowKey(item);
    /** Whether it's shown selected: among several, or highlighted alone. */
    const shown = () =>
      this.together.get().length > 0 ? state.selected.has(key) : state.index === index.get();
    const fragment = new DocumentFragment();
    const rendered = render(
      () => (
        <div
          class={() =>
            cls(
              'cerebro-popup-item',
              item.more && 'cerebro-popup-item--more',
              item.disabled && 'cerebro-popup-item--disabled',
              item.body && 'cerebro-popup-item--body',
              shown() && 'cerebro-popup-item--highlighted',
            )
          }
          role="option"
          {...(item.disabled ? { 'aria-disabled': 'true' } : {})}
          {...(item.title === undefined ? {} : { title: item.title })}
          aria-selected={() => String(shown())}
          data-index={() => index.get()}
          on:pointermove={(event) => {
            // Only a pointer that really moves takes over from the keyboard; not from several
            // selected, or on its way to a range's end.
            const extending = this.options.several !== undefined && event.shiftKey;
            if (pointerMoved(event) && !extending && this.together.peek().length === 0) {
              state.index = index.peek();
            }
          }}
          on:mousedown={(event) => {
            // Keeps the focus in the search field.
            event.preventDefault();
          }}
          on:click={(event) => {
            const at = index.peek();
            const { several } = this.options;
            if (several && (event.ctrlKey || event.metaKey)) this.toggle(at, several);
            else if (several && event.shiftKey) this.extend(at, several);
            else this.choose(at);
          }}
        >
          <span
            class="cerebro-popup-item__icon"
            on:click={(event) => {
              const click = row.item.iconClick;
              if (!click) return;
              event.stopPropagation();
              click();
            }}
          >
            {item.icon?.()}
          </span>
          <span class={() => labelClass(item)}>{highlighted(item.label, item.highlight)}</span>
          <span class="cerebro-popup-item__detail">{item.detail ?? ''}</span>
          <span class="cerebro-popup-item__shortcut">{item.shortcut ?? ''}</span>
          {item.submenu ? (
            <span class="cerebro-popup-item__arrow">
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                <path
                  d="M6 3.5l4.5 4.5L6 12.5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
          ) : null}
          {item.close ? (
            <button
              type="button"
              class="cerebro-popup-item__close"
              aria-label={item.close.label}
              tabIndex={-1}
              on:click={(event) => {
                // Closes the item, not the popup.
                event.stopPropagation();
                row.item.close?.run();
              }}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path
                  d="M4.5 4.5l7 7M11.5 4.5l-7 7"
                  stroke="currentColor"
                  stroke-width="1.4"
                  stroke-linecap="round"
                />
              </svg>
            </button>
          ) : null}
          {item.body ? <div class="cerebro-popup-item__body">{item.body()}</div> : null}
        </div>
      ),
      fragment,
    );
    if (item.depth) {
      (fragment.querySelector('.cerebro-popup-item') as HTMLElement).style.setProperty(
        '--cerebro-popup-depth',
        String(item.depth),
      );
    }
    const row: Row<T> = {
      // The fragment keeps render's markers; the row itself goes in the list.
      node: fragment.querySelector('.cerebro-popup-item') as Node,
      index,
      item,
      dispose: () => {
        rendered.dispose();
      },
    };
    return row;
  }

  private view(): Child {
    const { options, state } = this;
    onCleanup(() => {
      for (const row of this.rows.values()) row.dispose();
    });
    const { history } = options;
    const input = (
      <input
        class="cerebro-popup__search"
        type="text"
        spellcheck={false}
        placeholder={options.placeholder ?? ''}
        value={state.query}
        aria-label={options.label}
        aria-controls="cerebro-popup-list"
        on:input={(event) => {
          this.query((event.currentTarget as HTMLInputElement).value);
        }}
        on:keydown={this.onFieldKey}
      />
    ) as HTMLInputElement;
    this.field = input;
    return [
      options.header ? <div class="cerebro-popup__header">{options.header()}</div> : null,
      options.options || history ? (
        <div class="cerebro-popup__search-row">
          {history ? (
            <SearchHistoryButton
              label={history.label}
              icon={history.icon}
              show={() => {
                this.showHistory(history);
              }}
            />
          ) : null}
          {input}
          {options.options ? <div class="cerebro-popup__options">{options.options()}</div> : null}
        </div>
      ) : (
        input
      ),
      options.toolbar ? <div class="cerebro-popup__toolbar">{options.toolbar()}</div> : null,
      <div
        class="cerebro-popup__list"
        id="cerebro-popup-list"
        role="listbox"
        {...(options.several ? { 'aria-multiselectable': 'true' } : {})}
        on:scroll={() => {
          this.drawMore();
        }}
      >
        {() => {
          const items = this.items.get();
          // An item gone from the end (Recent Locations' Delete): the last is highlighted, as
          // IntelliJ's lists do (`removeItems`).
          if (state.index >= items.length) state.index = Math.max(0, items.length - 1);
          if (items.length === 0) {
            return <div class="cerebro-popup__empty">{options.empty ?? 'Nothing found'}</div>;
          }
          const kept = new Map<string, Row<T>>();
          const rows = items.slice(0, state.drawn).map((item, index) => {
            const key = rowKey(item);
            // Items that read the same as an earlier one get rows of their own.
            let unique = key;
            for (let n = 1; kept.has(unique); n++) unique = `${key}#${String(n)}`;
            let row = this.rows.get(unique);
            // A body is drawn once: another one is another row (two places in files of one name).
            if (row && row.item.body !== item.body) {
              row.dispose();
              row = undefined;
            }
            if (row) {
              row.item = item;
              row.index.set(index);
            } else row = this.row(item, index);
            kept.set(unique, row);
            return [
              item.group !== undefined && item.group !== items[index - 1]?.group ? (
                <div class="cerebro-popup__group" role="presentation">
                  {item.group}
                </div>
              ) : null,
              row.node,
            ];
          });
          for (const [key, row] of this.rows) if (!kept.has(key)) row.dispose();
          this.rows = kept;
          return rows;
        }}
      </div>,
      options.preview ? (
        <div class="cerebro-popup__preview">
          {() =>
            (options.preview as NonNullable<typeof options.preview>)(this.items.get()[state.index])
          }
        </div>
      ) : null,
      options.ad === undefined ? null : <div class="cerebro-popup__ad">{options.ad}</div>,
      ...(options.size ? (['right', 'bottom', 'corner'] as const) : []).map((edge) => (
        <div
          class={`cerebro-popup__grip cerebro-popup__grip--${edge}`}
          on:pointerdown={(event) => {
            this.startResize(event, edge);
          }}
        />
      )),
    ];
  }
}

/** Opens a popup to pick an item from a searchable list. */
export function openPicker<T extends PickerItem>(options: PickerOptions<T>): PickerHandle<T> {
  return new Picker(options);
}
