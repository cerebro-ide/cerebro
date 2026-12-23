// Menus by id (`main` for the menu bar, `main/file`, `editor/tab` for a context menu, …), built from
// contributions. Items are ordered by group, then order within the group, with a separator between
// groups. A submenu item refers to another menu; a heading titles its group. Items can be made from
// what the menu acts on: a commit's branches, say.

import { makeObservable, ObservableArray, type Disposable } from '@cerebro-ide/reactive';

/**
 * A command, named there as the menu says if it says (IntelliJ's text for a place, as its
 * `action.GotoDeclaration.MainMenu.text`), else as the command; a submenu; or a heading, a group's
 * title that isn't an item (IntelliJ's "Group By" in a view options menu), which can depend on what
 * the menu acts on (read reactively). A command, and a submenu's items, act on what the menu does, or
 * on their own `context`.
 */
export type MenuItemSpec =
  | { command: string; label?: string; context?: unknown }
  | { submenu: string; label: string; context?: unknown }
  | { heading: string | ((context: unknown) => string) };

export interface Contribution {
  menu: string;
  /** Or the items for what the menu acts on (read reactively): none, or as many as it calls for. */
  item: MenuItemSpec | ((context: unknown) => readonly MenuItemSpec[]);
  /** Groups are sorted by name; a separator divides them. Default: `''`. */
  group?: string;
  /** Position within the group; lower first, then contribution order. Default: 0. */
  order?: number;
}

export type MenuEntry = MenuItemSpec | { separator: true };

export class MenuRegistry {
  readonly contributions = new ObservableArray<Contribution>();

  constructor() {
    makeObservable(this);
  }

  contribute(contribution: Contribution): Disposable {
    this.contributions.push(contribution);
    return {
      dispose: () => {
        const index = this.contributions.toArray().indexOf(contribution);
        if (index >= 0) this.contributions.splice(index, 1);
      },
    };
  }

  /** A menu's entries for `context`, in display order, with separators between groups. */
  entries(menu: string, context?: unknown): MenuEntry[] {
    const items = this.contributions
      .toArray()
      .filter((c) => c.menu === menu)
      .map((c, position) => ({ item: c.item, group: c.group ?? '', order: c.order ?? 0, position }))
      .sort((a, b) => compare(a.group, b.group) || a.order - b.order || a.position - b.position);
    const entries: MenuEntry[] = [];
    let group: string | undefined;
    for (const { item, group: name } of items) {
      const made = typeof item === 'function' ? item(context) : [item];
      if (made.length === 0) continue;
      if (group !== undefined && name !== group) entries.push({ separator: true });
      group = name;
      entries.push(...made);
    }
    return entries;
  }
}

function compare(a: string, b: string): number {
  return Number(a > b) - Number(a < b);
}
