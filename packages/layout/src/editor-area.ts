// The editor area: a tree of splits whose leaves are tab groups. A group left empty is removed, and a
// split left with one child is replaced by it, so the tree stays minimal. The last group always stays.

import { makeObservable } from '@cerebro-ide/reactive';

export interface Tab {
  id: string;
  title: string;
}

/** `horizontal`: children side by side. `vertical`: stacked. */
export type Orientation = 'horizontal' | 'vertical';
/** Where a new group goes, relative to the one being split. */
export type Direction = 'left' | 'right' | 'up' | 'down';

/** The smallest share of a split one child can be resized to. */
export const MIN_PANE = 0.05;

/** Where a group's tabs open and close, as its user chose. Read at each opening and closing. */
export interface TabPolicy {
  /** A new tab's place: after the active one, after them all, or by its title among them. */
  order: 'afterActive' | 'atEnd' | 'sorted';
  /** The most tabs a group has, those that stay aside: opening another closes the least used. */
  limit: number;
  /** The tab shown once the active one is closed. */
  afterClose: 'right' | 'left' | 'recent';
  /** Whether a tab stays where it is, first in its group, however many there are: a kept one. */
  stays: (id: string) => boolean;
}

export const DEFAULT_POLICY: TabPolicy = {
  order: 'afterActive',
  limit: Infinity,
  afterClose: 'right',
  stays: () => false,
};

export class EditorGroup {
  readonly kind = 'group';
  readonly id: string;
  tabs: readonly Tab[] = [];
  active: string | undefined = undefined;
  /** Its preview tab: the one the next file previewed takes the place of. */
  preview: string | undefined = undefined;
  /** The tabs shown, the last first; some may be closed since. */
  used: readonly string[] = [];

  constructor(id: string) {
    this.id = id;
    makeObservable(this);
  }

  get activeTab(): Tab | undefined {
    return this.tabs.find((tab) => tab.id === this.active);
  }

  /** Makes the tab `id` its active one. */
  show(id: string): void {
    this.active = id;
    this.used = [id, ...this.used.filter((u) => u !== id)];
  }
}

export class EditorSplit {
  readonly kind = 'split';
  readonly id: string;
  readonly orientation: Orientation;
  children: readonly EditorNode[];
  /** Each child's share, summing to 1. */
  sizes: readonly number[];

  constructor(id: string, orientation: Orientation, children: EditorNode[], sizes: number[]) {
    this.id = id;
    this.orientation = orientation;
    this.children = children;
    this.sizes = sizes;
    makeObservable(this);
  }
}

export type EditorNode = EditorGroup | EditorSplit;

/** An editor area as plain data, to save between runs. */
export interface EditorState {
  root: EditorNodeState;
  /** The active group's position among the groups, in reading order. */
  activeGroup: number;
}

export type EditorNodeState =
  | { kind: 'group'; tabs: Tab[]; active: string | undefined; preview?: string }
  | { kind: 'split'; orientation: Orientation; children: EditorNodeState[]; sizes: number[] };

/** How many closed tabs can be reopened (a claim: IntelliJ's own isn't documented). */
export const MAX_CLOSED = 50;

export class EditorArea {
  root: EditorNode;
  activeGroupId: string;
  /** The tabs closed, and where each was in its group: the last closed first. */
  closed: readonly { tab: Tab; index: number }[] = [];
  /** The group given the splits' space, and their sizes before it was, by their ids. */
  maximized: { group: string; before: ReadonlyMap<string, readonly number[]> } | undefined =
    undefined;
  #nextId = 1;
  /** Told when a tab closes and is left in no group (`Environments`' kept tabs follow it). */
  readonly #closed: ((tab: Tab) => void) | undefined;
  readonly #policy: () => TabPolicy;

  constructor(closed?: (tab: Tab) => void, policy = (): TabPolicy => DEFAULT_POLICY) {
    this.#closed = closed;
    this.#policy = policy;
    const group = this.createGroup();
    this.root = group;
    this.activeGroupId = group.id;
    makeObservable(this);
  }

  /** All groups, in reading order. */
  get groups(): EditorGroup[] {
    return groupsOf(this.root);
  }

  get activeGroup(): EditorGroup {
    return this.group(this.activeGroupId);
  }

  group(id: string): EditorGroup {
    const group = this.groups.find((g) => g.id === id);
    if (!group) throw new Error(`Unknown editor group "${id}"`);
    return group;
  }

  /**
   * Opens `tab` after the group's active tab and activates it; an open tab is just activated, and
   * no longer a preview.
   */
  open(tab: Tab, groupId: string = this.activeGroupId): void {
    const group = this.group(groupId);
    if (!group.tabs.some((t) => t.id === tab.id)) {
      const { order } = this.#policy();
      const after = group.tabs.findIndex((t) => t.id === group.active) + 1;
      group.tabs = insertAt(group.tabs, order === 'atEnd' ? group.tabs.length : after, tab);
    }
    group.show(tab.id);
    this.#settle(group);
    if (group.preview === tab.id) group.preview = undefined;
    this.activeGroupId = group.id;
  }

  /**
   * Opens `tab` in the active group's preview tab, in place of the one previewed before; one open
   * there already is just activated.
   */
  preview(tab: Tab): void {
    const group = this.activeGroup;
    if (group.tabs.some((t) => t.id === tab.id)) {
      group.show(tab.id);
      return;
    }
    const before = group.tabs.find((t) => t.id === group.preview);
    if (before) {
      group.tabs = group.tabs.map((t) => (t === before ? tab : t));
      group.show(tab.id);
      this.#settle(group);
      if (!this.has(before.id)) this.#closed?.(before);
    } else this.open(tab);
    group.preview = tab.id;
  }

  /** A group's tabs as the policy has them, once one is added: in order, and no more than its limit. */
  #settle(group: EditorGroup): void {
    const { order, limit, stays } = this.#policy();
    if (order === 'sorted') {
      group.tabs = [
        ...group.tabs.filter((t) => stays(t.id)),
        ...group.tabs
          .filter((t) => !stays(t.id))
          .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true })),
      ];
    }
    const others = group.tabs.filter((t) => !stays(t.id) && t.id !== group.active);
    const room = limit - (group.active !== undefined && stays(group.active) ? 0 : 1);
    // Never shown, it's the least used; of several, the first.
    const last = (t: Tab) => {
      const at = group.used.indexOf(t.id);
      return at < 0 ? Infinity : at;
    };
    const byUse = [...others].sort((a, b) => (last(a) === last(b) ? 0 : last(b) - last(a)));
    for (const tab of byUse.slice(0, Math.max(0, others.length - room))) {
      this.close(group.id, tab.id);
    }
  }

  /** Puts every group's tabs as the policy has them now: its order or its limit changed. */
  settle(): void {
    for (const group of this.groups) this.#settle(group);
  }

  /** The tab `id` stays open, no longer a preview, in every group. */
  endPreview(id: string): void {
    for (const group of this.groups) if (group.preview === id) group.preview = undefined;
  }

  activate(groupId: string, tabId: string): void {
    const group = this.group(groupId);
    if (!group.tabs.some((t) => t.id === tabId)) {
      throw new Error(`Group "${groupId}" has no tab "${tabId}"`);
    }
    group.show(tabId);
    this.activeGroupId = groupId;
  }

  /**
   * Closes a tab; if it's the active one, the policy's next becomes active. An emptied group is removed.
   * `gone`: what it showed is no more (its file deleted), so it can't be reopened.
   */
  close(groupId: string, tabId: string, gone = false): void {
    const group = this.group(groupId);
    const tab = group.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const index = group.tabs.indexOf(tab);
    const tabs = group.tabs.filter((t) => t !== tab);
    group.tabs = tabs;
    if (group.active === tabId) {
      const { afterClose } = this.#policy();
      const recent =
        afterClose === 'recent' ? group.used.find((u) => tabs.some((t) => t.id === u)) : undefined;
      const [left, right] = [tabs[index - 1], tabs[index]];
      const next = recent ?? (afterClose === 'left' ? (left ?? right) : (right ?? left))?.id;
      if (next === undefined) group.active = undefined;
      else group.show(next);
    }
    if (group.preview === tabId) group.preview = undefined;
    if (tabs.length === 0) this.removeGroup(group);
    if (this.has(tabId)) return;
    const others = this.closed.filter((c) => c.tab.id !== tabId);
    this.closed = gone ? others : [{ tab, index }, ...others].slice(0, MAX_CLOSED);
    this.#closed?.(tab);
  }

  /** The closed tabs that aren't open again, the last closed first. */
  get reopenable(): { tab: Tab; index: number }[] {
    return this.closed.filter(({ tab }) => !this.has(tab.id));
  }

  /** Opens the tab closed last in the active group, where it was in its own; nothing with none. */
  reopen(): void {
    const [last, ...rest] = this.reopenable;
    if (!last) return;
    this.closed = rest;
    const group = this.activeGroupId;
    this.open(last.tab, group);
    if (this.#policy().order !== 'sorted') this.move(last.tab.id, group, group, last.index);
  }

  /** Whether a group has the tab `id`. */
  has(id: string): boolean {
    return this.groups.some((group) => group.tabs.some((t) => t.id === id));
  }

  /**
   * Puts `tab` in the first group at `index`, unless a group has it already, without activating it
   * (but in a group with no tab active): a kept tab, in every environment.
   */
  place(tab: Tab, index: number): void {
    if (this.has(tab.id)) return;
    const group = this.groups[0] as EditorGroup;
    group.tabs = insertAt(group.tabs, clamp(index, 0, group.tabs.length), tab);
    group.active ??= tab.id;
  }

  /**
   * Puts `tab` in the place of the tab `id` in every group with it, active where it was: a file
   * renamed, its tabs following it.
   */
  replaceTab(id: string, tab: Tab): void {
    this.closed = this.closed.map((c) => (c.tab.id === id ? { ...c, tab } : c));
    for (const group of this.groups) {
      if (!group.tabs.some((t) => t.id === id)) continue;
      group.tabs = group.tabs.map((t) => (t.id === id ? tab : t));
      group.used = group.used.map((u) => (u === id ? tab.id : u));
      if (group.active === id) group.active = tab.id;
      if (group.preview === id) group.preview = tab.id;
    }
  }

  /** Adds a group beside `groupId`, optionally with a copy of one of its tabs, and activates it. */
  split(groupId: string, direction: Direction, tabId?: string): EditorGroup {
    const group = this.group(groupId);
    this.normalize();
    const created = this.createGroup();
    if (tabId !== undefined) {
      const tab = group.tabs.find((t) => t.id === tabId);
      if (!tab) throw new Error(`Group "${groupId}" has no tab "${tabId}"`);
      created.tabs = [tab];
      created.show(tab.id);
    }
    const orientation: Orientation =
      direction === 'left' || direction === 'right' ? 'horizontal' : 'vertical';
    const before = direction === 'left' || direction === 'up';
    const parent = this.parentOf(group);
    if (parent?.orientation === orientation) {
      // Same direction: a new sibling that shares the group's space.
      const index = parent.children.indexOf(group);
      const at = before ? index : index + 1;
      const half = (parent.sizes[index] as number) / 2;
      parent.children = insertAt(parent.children, at, created);
      parent.sizes = insertAt(
        parent.sizes.map((s, i) => (i === index ? half : s)),
        at,
        half,
      );
    } else {
      const children = before ? [created, group] : [group, created];
      const split = new EditorSplit(this.newId('s'), orientation, children, [0.5, 0.5]);
      this.replace(group, split, parent);
    }
    this.activeGroupId = created.id;
    return created;
  }

  /**
   * Activates the group at the active one's right, split off it if it has none, for what's opened
   * next. Nothing's at the right of a group with no tabs: it stays.
   */
  activateRight(): void {
    const group = this.activeGroup;
    if (group.tabs.length === 0) return;
    let node: EditorNode = group;
    for (let parent = this.parentOf(node); parent; parent = this.parentOf(node)) {
      const next = parent.children[parent.children.indexOf(node) + 1];
      if (parent.orientation === 'horizontal' && next) {
        this.activeGroupId = (groupsOf(next)[0] as EditorGroup).id;
        return;
      }
      node = parent;
    }
    this.split(group.id, 'right');
  }

  /**
   * Moves a tab into a new group split off `toId` in `direction`. Splitting a group's only tab off
   * itself would leave it where it is, so that does nothing.
   */
  moveToSplit(tabId: string, fromId: string, toId: string, direction: Direction): void {
    const from = this.group(fromId);
    if (fromId === toId && from.tabs.length === 1) return;
    const created = this.split(toId, direction);
    this.move(tabId, fromId, created.id);
  }

  /**
   * Gives a group the space of the splits it's in, the others left `MIN_PANE` each; if it has it
   * already, their sizes are put back. Splitting, a group gone or a split resized ends it.
   */
  toggleMaximized(groupId: string): void {
    const group = this.group(groupId);
    const had = this.maximized?.group === groupId;
    this.normalize();
    if (had || group === this.root) return;
    const before = new Map<string, readonly number[]>();
    let node: EditorNode = group;
    for (let parent = this.parentOf(node); parent; parent = this.parentOf(node)) {
      before.set(parent.id, parent.sizes);
      const rest = 1 - MIN_PANE * (parent.children.length - 1);
      const own = node;
      parent.sizes = parent.children.map((child) => (child === own ? rest : MIN_PANE));
      node = parent;
    }
    this.maximized = { group: groupId, before };
  }

  /** Puts back the sizes the splits had before a group was maximized, if one is. */
  private normalize(): void {
    for (const split of splitsOf(this.root)) {
      split.sizes = this.maximized?.before.get(split.id) ?? split.sizes;
    }
    this.maximized = undefined;
  }

  /** The group after `id` in reading order, or before it (`by` -1), round the ends; itself alone. */
  neighbour(id: string, by: 1 | -1 = 1): EditorGroup {
    const groups = this.groups;
    const at = groups.indexOf(this.group(id));
    return groups[(at + by + groups.length) % groups.length] as EditorGroup;
  }

  /**
   * Makes a group and the one it's split from one, or, with `all`, every group: the others' tabs
   * after its own, those it has once, its active tab still active.
   */
  unsplit(groupId: string, all = false): void {
    const group = this.group(groupId);
    const { active } = group;
    const within = all ? this.root : this.parentOf(group);
    for (const other of within ? groupsOf(within) : []) {
      if (other === group) continue;
      for (const tab of other.tabs) this.move(tab.id, other.id, groupId);
      // One with no tabs had none to leave it empty.
      if (this.groups.includes(other)) this.removeGroup(other);
    }
    group.active = active ?? group.active;
    this.activeGroupId = groupId;
  }

  /** Moves a tab within a group or to another group, at `index` (default: the end). */
  move(tabId: string, fromId: string, toId: string, index?: number): void {
    const from = this.group(fromId);
    const to = this.group(toId);
    const tab = from.tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error(`Group "${fromId}" has no tab "${tabId}"`);
    if (from === to) {
      const rest = from.tabs.filter((t) => t.id !== tabId);
      from.tabs = insertAt(rest, clamp(index ?? rest.length, 0, rest.length), tab);
      return;
    }
    if (!to.tabs.some((t) => t.id === tabId)) {
      to.tabs = insertAt(to.tabs, clamp(index ?? to.tabs.length, 0, to.tabs.length), tab);
    }
    to.show(tabId);
    this.activeGroupId = to.id;
    this.close(fromId, tabId);
    this.#settle(to);
  }

  /** The area as plain data, to save between runs. */
  state(): EditorState {
    const save = (node: EditorNode): EditorNodeState =>
      node instanceof EditorGroup
        ? {
            kind: 'group',
            tabs: node.tabs.map(({ id, title }) => ({ id, title })),
            active: node.active,
            ...(node.preview === undefined ? {} : { preview: node.preview }),
          }
        : {
            kind: 'split',
            orientation: node.orientation,
            children: node.children.map(save),
            // As they'll be put back: what's maximized isn't kept between runs.
            sizes: [...(this.maximized?.before.get(node.id) ?? node.sizes)],
          };
    return {
      root: save(this.root),
      activeGroup: this.groups.findIndex((g) => g.id === this.activeGroupId),
    };
  }

  /**
   * Replaces the area with a saved one, keeping only what's valid: tabs `keep` accepts, groups
   * with tabs, splits with two or more children (merged into a parent of the same direction), and
   * positive sizes (others get an equal share), scaled to sum to 1. With nothing valid, the area is one empty group.
   */
  restore(saved: unknown, keep: (tab: Tab) => boolean = () => true): void {
    const build = (raw: unknown): EditorNode | undefined => {
      if (!isRecord(raw)) return undefined;
      if (raw['kind'] === 'group') {
        const ids = new Set<string>();
        const tabs = (Array.isArray(raw['tabs']) ? raw['tabs'] : [])
          .filter(isTab)
          .map(({ id, title }) => ({ id, title }))
          .filter((tab) => {
            // The first of a tab, and only if it still exists.
            if (ids.has(tab.id)) return false;
            ids.add(tab.id);
            return keep(tab);
          });
        const first = tabs[0];
        if (!first) return undefined;
        const group = this.createGroup();
        group.tabs = tabs;
        group.show(tabs.some((t) => t.id === raw['active']) ? (raw['active'] as string) : first.id);
        group.preview = tabs.find((t) => t.id === raw['preview'])?.id;
        return group;
      }
      const orientation = raw['orientation'];
      if (raw['kind'] !== 'split' || (orientation !== 'horizontal' && orientation !== 'vertical')) {
        return undefined;
      }
      const sizes = Array.isArray(raw['sizes']) ? (raw['sizes'] as unknown[]) : [];
      const parts = (Array.isArray(raw['children']) ? raw['children'] : []).flatMap((child, i) => {
        const node = build(child);
        if (!node) return [];
        const size = sizes[i];
        const share = typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : 0;
        // A child split in the same direction merges into this one.
        if (node instanceof EditorSplit && node.orientation === orientation) {
          return node.children.map((c, j) => ({
            node: c,
            size: share * (node.sizes[j] as number),
          }));
        }
        return [{ node, size: share }];
      });
      if (parts.length < 2) return parts[0]?.node;
      // Children without a valid size get an equal share.
      const fallback = 1 / parts.length;
      return new EditorSplit(
        this.newId('s'),
        orientation,
        parts.map((p) => p.node),
        // Saved sizes as they were, even below MIN_PANE: repeated splits can make them so.
        normalize(parts.map((p) => (p.size > 0 ? p.size : fallback))),
      );
    };
    this.maximized = undefined;
    const root = (isRecord(saved) ? build(saved['root']) : undefined) ?? this.createGroup();
    this.root = root;
    const groups = groupsOf(root);
    const index = isRecord(saved) ? saved['activeGroup'] : undefined;
    // A tree always has a group.
    const active = (groups[typeof index === 'number' ? index : 0] ?? groups[0]) as EditorGroup;
    this.activeGroupId = active.id;
  }

  /** Sets a split's sizes: each at least `MIN_PANE`, then scaled to sum to 1. */
  resize(splitId: string, sizes: readonly number[]): void {
    const split = splitsOf(this.root).find((s) => s.id === splitId);
    if (!split) throw new Error(`Unknown editor split "${splitId}"`);
    if (sizes.length !== split.children.length) {
      throw new Error(
        `Split "${splitId}" has ${String(split.children.length)} children, got ${String(sizes.length)} sizes`,
      );
    }
    split.sizes = normalize(sizes.map((s) => Math.max(MIN_PANE, s)));
    // The sizes are the user's own again.
    this.maximized = undefined;
  }

  private removeGroup(group: EditorGroup): void {
    const parent = this.parentOf(group);
    if (!parent) return;
    this.normalize();
    const index = parent.children.indexOf(group);
    const children = parent.children.filter((c) => c !== group);
    const sizes = normalize(parent.sizes.filter((_, i) => i !== index));
    const neighbour = (children[index - 1] ?? children[index]) as EditorNode;
    if (children.length === 1) this.collapse(parent, neighbour);
    else {
      parent.children = children;
      parent.sizes = sizes;
    }
    if (this.activeGroupId === group.id) {
      // The neighbour that took the space; its last group when it came before, else its first.
      const candidates = groupsOf(neighbour);
      this.activeGroupId = (children[index - 1] ? candidates.at(-1) : candidates[0])?.id as string;
    }
  }

  /** Replaces a split that has one child left with that child, merging same-direction splits. */
  private collapse(split: EditorSplit, only: EditorNode): void {
    const grandparent = this.parentOf(split);
    if (only instanceof EditorSplit && grandparent?.orientation === only.orientation) {
      const index = grandparent.children.indexOf(split);
      const share = grandparent.sizes[index] as number;
      grandparent.children = [
        ...grandparent.children.slice(0, index),
        ...only.children,
        ...grandparent.children.slice(index + 1),
      ];
      grandparent.sizes = [
        ...grandparent.sizes.slice(0, index),
        ...only.sizes.map((s) => s * share),
        ...grandparent.sizes.slice(index + 1),
      ];
    } else {
      this.replace(split, only, grandparent);
    }
  }

  private replace(old: EditorNode, next: EditorNode, parent: EditorSplit | undefined): void {
    if (parent) parent.children = parent.children.map((c) => (c === old ? next : c));
    else this.root = next;
  }

  private parentOf(node: EditorNode): EditorSplit | undefined {
    return splitsOf(this.root).find((s) => s.children.includes(node));
  }

  private createGroup(): EditorGroup {
    return new EditorGroup(this.newId('g'));
  }

  private newId(prefix: string): string {
    return `${prefix}${String(this.#nextId++)}`;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTab(value: unknown): value is Tab {
  return isRecord(value) && typeof value['id'] === 'string' && typeof value['title'] === 'string';
}

function groupsOf(node: EditorNode): EditorGroup[] {
  return node instanceof EditorGroup ? [node] : node.children.flatMap(groupsOf);
}

function splitsOf(node: EditorNode): EditorSplit[] {
  return node instanceof EditorSplit ? [node, ...node.children.flatMap(splitsOf)] : [];
}

function insertAt<T>(items: readonly T[], index: number, item: T): T[] {
  return [...items.slice(0, index), item, ...items.slice(index)];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalize(sizes: readonly number[]): number[] {
  const total = sizes.reduce((a, b) => a + b, 0);
  return sizes.map((s) => s / total);
}
