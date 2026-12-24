// Menus: a stack of popups, each showing one menu from the menu registry. The same component is
// the menu bar's dropdowns and every context menu.
//
// Items show their label with the mnemonic underlined, an ellipsis for commands that open a dialog,
// a check mark for toggles, their shortcut, and an arrow for submenus; one that's off, a tooltip with
// why, where its command says it. A heading titles a group of
// items; it can't be highlighted or chosen. Commands that aren't
// registered and empty submenus are hidden. Keyboard: Up/Down/Home/End move, Enter/Space activate,
// Right opens a submenu, Left/Escape close one, a mnemonic letter activates its item (or cycles
// between items sharing it). Keys a menu handles don't reach the app's shortcuts.

import {
  displayText,
  formatSequence,
  parseLabel,
  type CommandRegistry,
  type Keymap,
  type MenuEntry,
  type MenuRegistry,
} from '@cerebro-ide/commands';
import { type Child, focusedElement, render } from '@cerebro-ide/jsx';
import { makeObservable } from '@cerebro-ide/reactive';
import { tooltip } from '@cerebro-ide/ui-tooltip';

export interface MenuServices {
  commands: CommandRegistry;
  menus: MenuRegistry;
  /** For showing shortcuts; without it, none show. */
  keymap?: Keymap;
  /** Draws a command's icon, in the column check marks use; without it, no icons show. */
  icon?: (name: string) => Child;
}

/** How a menu closed: see `MenuOptions.onClose`. */
export type MenuClosed = 'chosen' | 'cancelled' | 'dismissed';

/** Where a menu opens: at a point, or beside an element. */
export type MenuPosition =
  { x: number; y: number } | { anchor: Element; placement: 'below' | 'right' };

export interface MenuOptions {
  /** Passed to commands: the thing a context menu was opened on. */
  context?: unknown;
  /**
   * Called as it closes: `chosen` when an item ran; `cancelled` by Escape or `close()`;
   * `dismissed` by a press outside or the window losing the focus. A popup it opened from (IntelliJ's branches popup) closes with it, or stays, by this.
   */
  onClose?: (how: MenuClosed) => void;
  /**
   * Left at the top menu, or Right on an item without a submenu: the menu bar uses this to move to
   * the neighbouring menu. Without it, those keys do nothing there.
   */
  onNavigate?: (direction: -1 | 1) => void;
  /** Highlight the first item, as when a menu is opened from the keyboard. */
  focusFirst?: boolean;
  /** Open with this submenu (a menu id among the items) already open, its first item highlighted. */
  submenu?: string;
  /** Presses inside this element don't close the menu; it handles them (a menu bar, a button). */
  owner?: Element;
}

export interface MenuHandle {
  close(how?: MenuClosed): void;
  readonly open: boolean;
}

/** An item that can be shown: a registered command, or a submenu with visible items. */
type Item =
  | { command: string; label: string; dialog: boolean; icon?: string; context?: unknown }
  | { submenu: string; label: string; context?: unknown };

type Entry = Item | { separator: true } | { heading: string };

/** Whether an entry can be highlighted and chosen: not a separator or a heading. */
function isItem(entry: Entry | undefined): entry is Item {
  return entry !== undefined && !('separator' in entry) && !('heading' in entry);
}

class Level {
  readonly menu: string;
  /** What its commands act on. */
  readonly context: unknown;
  /** The item of the menu before that it opened from. */
  readonly from: number;
  highlight = -1;
  element: HTMLElement | undefined = undefined;
  dispose: (() => void) | undefined = undefined;

  constructor(menu: string, context: unknown, from: number) {
    this.menu = menu;
    this.context = context;
    this.from = from;
    makeObservable(this);
  }
}

function cls(...names: (string | false | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

/** Opens a menu; it stays open until an item runs, Escape, or a click outside. */
export function openMenu(
  services: MenuServices,
  menu: string,
  position: MenuPosition,
  options: MenuOptions = {},
): MenuHandle {
  return new MenuSession(services, menu, position, options);
}

/** Opens a context menu at the pointer, for `context`; the browser's own menu is suppressed. */
export function openContextMenu(
  services: MenuServices,
  menu: string,
  event: MouseEvent,
  context?: unknown,
): MenuHandle {
  event.preventDefault();
  return openMenu(services, menu, { x: event.clientX, y: event.clientY }, { context });
}

/** What an item acts on, or a submenu's items: its own context, or its menu's. */
export const itemContext = (item: { context?: unknown }, context: unknown): unknown =>
  'context' in item ? item.context : context;

/**
 * A menu's visible entries, their labels and headings for `context`: hidden items removed (a
 * command not visible for it, an empty submenu), and no leading, trailing or doubled separators.
 */
export function visibleEntries(services: MenuServices, menu: string, context?: unknown): Entry[] {
  const items: Entry[] = services.menus
    .entries(menu, context)
    .flatMap((entry: MenuEntry): Entry[] => {
      if ('separator' in entry) return [entry];
      if ('heading' in entry) {
        const { heading } = entry;
        return [{ heading: typeof heading === 'string' ? heading : heading(context) }];
      }
      if ('submenu' in entry) {
        const inside = visibleEntries(services, entry.submenu, itemContext(entry, context));
        return inside.some((e) => !('separator' in e)) ? [entry] : [];
      }
      const command = services.commands.get(entry.command);
      const on = itemContext(entry, context);
      if (!command || command.visible?.(on) === false) return [];
      const item: Item = {
        command: command.id,
        label: entry.label ?? command.text?.(on) ?? command.label,
        dialog: command.dialog ?? false,
      };
      if (command.icon !== undefined) item.icon = command.icon;
      if ('context' in entry) item.context = entry.context;
      return [item];
    });
  return items.filter(
    (entry, i) =>
      !('separator' in entry) ||
      (i > 0 && i < items.length - 1 && !('separator' in (items[i - 1] as Entry))),
  );
}

class MenuSession implements MenuHandle {
  open = true;
  private readonly levels: Level[] = [];
  private readonly layer: HTMLElement;
  private readonly restoreFocus: HTMLElement;

  constructor(
    private readonly services: MenuServices,
    menu: string,
    position: MenuPosition,
    private readonly options: MenuOptions,
  ) {
    // Inside an editor's shadow root too.
    this.restoreFocus = focusedElement();
    this.layer = document.createElement('div');
    this.layer.className = 'cerebro-menu-layer';
    document.body.append(this.layer);
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('pointerdown', this.onPointerDown, true);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onBlur);
    const level = this.push(menu, position, options.context, -1);
    const entries = visibleEntries(services, menu, options.context);
    const submenu = entries.findIndex((e) => 'submenu' in e && e.submenu === options.submenu);
    if (submenu >= 0) this.activate(0, submenu, true);
    else if (options.focusFirst) level.highlight = step(entries, -1, 1);
  }

  close(how: MenuClosed = 'cancelled'): void {
    if (!this.open) return;
    this.open = false;
    this.truncate(0);
    this.layer.remove();
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('pointerdown', this.onPointerDown, true);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onBlur);
    this.restoreFocus.focus();
    this.options.onClose?.(how);
  }

  private readonly onBlur = () => {
    this.close('dismissed');
  };

  private readonly onPointerDown = (event: PointerEvent) => {
    const target = event.target as Node;
    if (!this.layer.contains(target) && !this.options.owner?.contains(target)) {
      this.close('dismissed');
    }
  };

  private readonly onKey = (event: KeyboardEvent) => {
    const depth = this.levels.length - 1;
    const level = this.levels[depth] as Level;
    const entries = visibleEntries(this.services, level.menu, level.context);
    const handled = this.key(event, depth, level, entries);
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  private key(event: KeyboardEvent, depth: number, level: Level, entries: Entry[]): boolean {
    const current = entries[level.highlight];
    switch (event.key) {
      case 'ArrowDown':
        level.highlight = step(entries, level.highlight, 1);
        return true;
      case 'ArrowUp':
        level.highlight = step(entries, level.highlight, -1);
        return true;
      case 'Home':
        level.highlight = step(entries, -1, 1);
        return true;
      case 'End':
        level.highlight = step(entries, entries.length, -1);
        return true;
      case 'Enter':
      case ' ':
        if (isItem(current)) this.activate(depth, level.highlight, true);
        return true;
      case 'ArrowRight':
        if (isItem(current) && 'submenu' in current) this.activate(depth, level.highlight, true);
        else this.options.onNavigate?.(1);
        return true;
      case 'ArrowLeft':
        if (depth > 0) this.truncate(depth);
        else this.options.onNavigate?.(-1);
        return true;
      case 'Escape':
        if (depth > 0) this.truncate(depth);
        else this.close();
        return true;
      case 'Tab':
        return true;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const letter = /^Key([A-Z])$/.exec(event.code)?.[1] ?? /^Digit(\d)$/.exec(event.code)?.[1];
    if (!letter) return false;
    const matches = entries.flatMap((entry, i) =>
      isItem(entry) && parseLabel(entry.label).mnemonic === letter ? [i] : [],
    );
    if (matches.length === 1) this.activate(depth, matches[0] as number, true);
    else if (matches.length > 1) {
      // Several items share the letter: cycle between them.
      level.highlight = matches.find((i) => i > level.highlight) ?? (matches[0] as number);
    }
    return true;
  }

  /** Runs a command item, or opens a submenu item's menu (focusing its first item from keys). */
  private activate(depth: number, index: number, fromKeyboard: boolean): void {
    const level = this.levels[depth] as Level;
    // Callers only pass items, never separators.
    const entry = visibleEntries(this.services, level.menu, level.context)[index] as Item;
    level.highlight = index;
    const context = itemContext(entry, level.context);
    if ('submenu' in entry) {
      const open = this.levels[depth + 1];
      if (open?.from === index && !fromKeyboard) return;
      this.truncate(depth + 1);
      const item = level.element?.querySelector(`[data-index="${String(index)}"]`) as Element;
      const sub = this.push(entry.submenu, { anchor: item, placement: 'right' }, context, index);
      if (fromKeyboard) {
        sub.highlight = step(visibleEntries(this.services, sub.menu, context), -1, 1);
      }
      return;
    }
    if (!this.services.commands.isEnabled(entry.command, context)) return;
    this.close('chosen');
    this.services.commands.execute(entry.command, context);
  }

  private push(menu: string, position: MenuPosition, on: unknown, from: number): Level {
    const level = new Level(menu, on, from);
    const depth = this.levels.length;
    this.levels.push(level);
    const element = document.createElement('div');
    element.className = 'cerebro-menu';
    element.setAttribute('role', 'menu');
    element.dataset['menu'] = menu;
    this.layer.append(element);
    const handle = render(() => this.renderMenu(depth, level), element);
    level.element = element;
    level.dispose = () => {
      handle.dispose();
      element.remove();
    };
    place(element, position);
    return level;
  }

  /** Closes the levels from `depth` down. */
  private truncate(depth: number): void {
    for (const level of this.levels.splice(depth)) level.dispose?.();
  }

  private renderMenu(depth: number, level: Level): Child {
    const services = this.services;
    const { context } = level;
    const platform = services.keymap?.platform ?? 'other';
    return () =>
      visibleEntries(services, level.menu, context).map((entry, index) => {
        if ('separator' in entry) return <div class="cerebro-menu-separator" role="separator" />;
        if ('heading' in entry) {
          return (
            <div class="cerebro-menu-heading" role="presentation">
              {entry.heading}
            </div>
          );
        }
        const label = parseLabel(entry.label);
        const isCommand = 'command' in entry;
        const on = itemContext(entry, context);
        const enabled = () => !isCommand || services.commands.isEnabled(entry.command, on);
        const checked = () =>
          isCommand ? services.commands.isChecked(entry.command, on) : undefined;
        const shortcut = () => {
          const key = isCommand ? services.keymap?.shortcutsFor(entry.command)[0] : undefined;
          return key === undefined ? '' : formatSequence(key, platform);
        };
        const text = isCommand ? displayText(entry.label, entry.dialog) : label.text;
        return (
          <div
            class={() =>
              cls(
                'cerebro-menu-item',
                level.highlight === index && 'cerebro-menu-item--highlighted',
                !enabled() && 'cerebro-menu-item--disabled',
              )
            }
            role={() => (checked() === undefined ? 'menuitem' : 'menuitemcheckbox')}
            aria-checked={() => (checked() === undefined ? undefined : String(checked()))}
            aria-disabled={() => String(!enabled())}
            aria-haspopup={isCommand ? undefined : 'menu'}
            data-index={index}
            ref={tooltip({
              text: () =>
                (isCommand &&
                  !enabled() &&
                  services.commands.get(entry.command)?.whyDisabled?.(on)) ||
                '',
              placement: 'right',
            })}
            on:pointermove={(event) => {
              // Only a pointer that really moves takes over from the keyboard, not one the menu
              // opened under.
              if (event.movementX === 0 && event.movementY === 0) return;
              if (level.highlight === index) return;
              level.highlight = index;
              if (isCommand) this.truncate(depth + 1);
              else this.activate(depth, index, false);
            }}
            on:click={() => {
              this.activate(depth, index, false);
            }}
          >
            <span class="cerebro-menu-item__check">
              {() => {
                // A check mark for a checked toggle, else the command's icon, as in IntelliJ.
                if (checked()) {
                  return (
                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                      <path
                        d="M3.5 8.5l3 3 6-7"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.5"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      />
                    </svg>
                  );
                }
                const icon = 'icon' in entry ? entry.icon : undefined;
                return icon !== undefined && services.icon ? services.icon(icon) : null;
              }}
            </span>
            <span class="cerebro-menu-item__label">
              {label.index < 0
                ? text
                : [
                    text.slice(0, label.index),
                    <span class="cerebro-mnemonic">
                      {text.slice(label.index, label.index + 1)}
                    </span>,
                    text.slice(label.index + 1),
                  ]}
            </span>
            <span class="cerebro-menu-item__shortcut">{shortcut}</span>
            <span class="cerebro-menu-item__arrow">
              {isCommand ? null : (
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
              )}
            </span>
          </div>
        );
      });
  }
}

/** The next selectable index from `from` in `direction`, wrapping around; -1 if none. */
function step(entries: Entry[], from: number, direction: 1 | -1): number {
  const count = entries.length;
  for (let n = 1; n <= count; n++) {
    const i = (((from + direction * n) % count) + count) % count;
    if (isItem(entries[i])) return i;
  }
  return -1;
}

/** Positions a popup, flipping it to stay inside the window. */
function place(element: HTMLElement, position: MenuPosition): void {
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  let left: number;
  let top: number;
  if ('anchor' in position) {
    const rect = position.anchor.getBoundingClientRect();
    if (position.placement === 'below') {
      left = rect.left;
      top = rect.bottom + height <= window.innerHeight ? rect.bottom : rect.top - height;
    } else {
      // Beside the item: right of the parent menu, or left of it without room; outside a menu
      // (a popup's row), of the item itself.
      const parent = (
        position.anchor.closest('.cerebro-menu') ?? position.anchor
      ).getBoundingClientRect();
      left = parent.right + width <= window.innerWidth ? parent.right : parent.left - width;
      top = rect.top - 4;
    }
  } else {
    left = position.x + width <= window.innerWidth ? position.x : position.x - width;
    top = position.y + height <= window.innerHeight ? position.y : position.y - height;
  }
  left = Math.max(0, Math.min(left, window.innerWidth - width));
  top = Math.max(0, Math.min(top, window.innerHeight - height));
  element.style.left = `${String(left)}px`;
  element.style.top = `${String(top)}px`;
}
