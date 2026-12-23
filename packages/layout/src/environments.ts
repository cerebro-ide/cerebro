// Environments: a worktree with its session, open as tabs, one active. Each has its own editor area;
// the tool window layout is shared by all, so switching doesn't rearrange the window.

import { makeObservable } from '@cerebro-ide/reactive';
import {
  DEFAULT_POLICY,
  EditorArea,
  type EditorGroup,
  type EditorState,
  type Tab,
  type TabPolicy,
} from './editor-area.js';

/** Closes the tab `id` in every group of `env`'s editor area. */
function closeEverywhere(env: Environment, id: string): void {
  for (const group of env.editor.groups) env.editor.close(group.id, id);
}

export interface EnvironmentSpec {
  id: string;
  name: string;
  branch: string;
}

export class Environment {
  readonly id: string;
  name: string;
  branch: string;
  readonly editor: EditorArea;

  /** `closed`: told when a tab closes and is left in none of its editor area's groups. */
  constructor(spec: EnvironmentSpec, closed?: (tab: Tab) => void, policy?: () => TabPolicy) {
    this.editor = new EditorArea(closed, policy);
    this.id = spec.id;
    this.name = spec.name;
    this.branch = spec.branch;
    makeObservable(this);
  }
}

/** A tab kept open when switching, and the environment it belongs to (its file's worktree). */
export interface KeptTab {
  tab: Tab;
  env: string;
}

/** Open environments, the active one and their editor areas, as plain data to save between runs. */
export interface EnvironmentsState {
  open: (EnvironmentSpec & { editor: EditorState })[];
  active: string | undefined;
  kept: KeptTab[];
}

export class Environments {
  /** The open environments, in tab order. */
  open: readonly Environment[] = [];
  activeId: string | undefined = undefined;
  /**
   * Tabs kept open when switching (Keep Open When Switching): in every environment's editor area,
   * first in its first group, so switching never closes them. Closed in one, closed in all.
   */
  kept: readonly KeptTab[] = [];

  readonly #policy: () => TabPolicy;

  /** `policy`: how the editor areas' tabs open and close; the kept ones stay whatever it says. */
  constructor(policy = (): TabPolicy => DEFAULT_POLICY) {
    this.#policy = () => {
      const given = policy();
      return { ...given, stays: (id) => this.keptIn(id) !== undefined || given.stays(id) };
    };
    makeObservable(this);
  }

  /** The environment a kept tab belongs to; undefined for a tab that isn't kept. */
  keptIn(id: string): string | undefined {
    return this.kept.find((k) => k.tab.id === id)?.env;
  }

  /**
   * Keeps a tab open when switching: first among the tabs of its group here (after those kept
   * before it), and in every other environment's first group.
   */
  keep(tab: Tab, env: string): void {
    if (this.keptIn(tab.id) !== undefined) return;
    this.kept = [...this.kept, { tab, env }];
    for (const open of this.open) {
      open.editor.endPreview(tab.id);
      const group = open.editor.groups.find((g) => g.tabs.some((t) => t.id === tab.id));
      if (group) open.editor.move(tab.id, group.id, group.id, this.#keptBefore(group.tabs, tab));
      else this.#place(open, tab);
    }
  }

  /** No longer kept: left in the active environment's editor area alone. */
  release(id: string): void {
    if (this.keptIn(id) === undefined) return;
    this.kept = this.kept.filter((k) => k.tab.id !== id);
    for (const env of this.open) if (env.id !== this.activeId) closeEverywhere(env, id);
  }

  /** Puts `tab` in the place of the tab `id` in every environment, kept if it was. */
  replaceTab(id: string, tab: Tab): void {
    this.kept = this.kept.map((k) => (k.tab.id === id ? { tab, env: k.env } : k));
    for (const env of this.open) env.editor.replaceTab(id, tab);
  }

  /** Where a kept tab goes among `tabs`: after the kept tabs at their start. */
  #keptBefore(tabs: readonly Tab[], tab: Tab): number {
    const rest = tabs.filter((t) => t.id !== tab.id);
    const index = rest.findIndex((t) => this.keptIn(t.id) === undefined);
    return index < 0 ? rest.length : index;
  }

  #place(env: Environment, tab: Tab): void {
    // An area always has a group.
    env.editor.place(tab, this.#keptBefore((env.editor.groups[0] as EditorGroup).tabs, tab));
  }

  /** A kept tab closed in one environment: closed in all, and no longer kept. */
  #closed = (tab: Tab): void => {
    if (this.keptIn(tab.id) === undefined) return;
    this.kept = this.kept.filter((k) => k.tab.id !== tab.id);
    for (const env of this.open) closeEverywhere(env, tab.id);
  };

  #create(spec: EnvironmentSpec): Environment {
    return new Environment(spec, this.#closed, this.#policy);
  }

  get active(): Environment | undefined {
    return this.open.find((e) => e.id === this.activeId);
  }

  get(id: string): Environment {
    const env = this.open.find((e) => e.id === id);
    if (!env) throw new Error(`Environment "${id}" is not open`);
    return env;
  }

  /** Switches to an open environment, or opens it after the active one. */
  openOrActivate(spec: EnvironmentSpec): Environment {
    const existing = this.open.find((e) => e.id === spec.id);
    if (existing) {
      this.activeId = existing.id;
      return existing;
    }
    const env = this.#create(spec);
    for (const { tab } of this.kept) this.#place(env, tab);
    const index = this.open.findIndex((e) => e.id === this.activeId) + 1;
    this.open = [...this.open.slice(0, index), env, ...this.open.slice(index)];
    this.activeId = env.id;
    return env;
  }

  activate(id: string): void {
    this.activeId = this.get(id).id;
  }

  /**
   * Closes an environment; the next one (or the previous, for the last) becomes active. The tabs
   * kept from it close with it.
   */
  close(id: string): void {
    const index = this.open.findIndex((e) => e.id === id);
    if (index < 0) return;
    const open = this.open.filter((e) => e.id !== id);
    this.open = open;
    for (const { tab } of this.kept.filter((k) => k.env === id)) this.#closed(tab);
    if (this.activeId === id) this.activeId = (open[index] ?? open[index - 1])?.id;
  }

  /** Moves an environment's tab to `index`. */
  move(id: string, index: number): void {
    const env = this.get(id);
    const rest = this.open.filter((e) => e !== env);
    const at = Math.min(Math.max(index, 0), rest.length);
    this.open = [...rest.slice(0, at), env, ...rest.slice(at)];
  }

  /** The open environments and their editor areas, as plain data to save between runs. */
  state(): EnvironmentsState {
    return {
      open: this.open.map((env) => ({
        id: env.id,
        name: env.name,
        branch: env.branch,
        editor: env.editor.state(),
      })),
      active: this.activeId,
      kept: this.kept.map(({ tab: { id, title }, env }) => ({ tab: { id, title }, env })),
    };
  }

  /**
   * Opens what a saved state had open, replacing what's open now. `resolve` gives the environment
   * to open for a saved one, or undefined when it no longer exists (a removed worktree); `keepTab`
   * says which saved tabs still exist.
   */
  restore(
    saved: unknown,
    resolve: (spec: EnvironmentSpec) => EnvironmentSpec | undefined,
    keepTab: (env: Environment, tab: Tab) => boolean = () => true,
  ): void {
    this.open = [];
    this.activeId = undefined;
    this.kept = [];
    const record =
      typeof saved === 'object' && saved !== null ? (saved as Record<string, unknown>) : {};
    for (const raw of Array.isArray(record['open']) ? (record['open'] as unknown[]) : []) {
      if (typeof raw !== 'object' || raw === null) continue;
      const { id, name, branch, editor } = raw as Record<string, unknown>;
      if (typeof id !== 'string' || typeof name !== 'string' || typeof branch !== 'string')
        continue;
      const spec = resolve({ id, name, branch });
      if (!spec || this.open.some((e) => e.id === spec.id)) continue;
      const env = this.#create(spec);
      env.editor.restore(editor, (tab) => keepTab(env, tab));
      this.open = [...this.open, env];
    }
    const active = record['active'];
    this.activeId = this.open.find((e) => e.id === active)?.id ?? this.open[0]?.id;
    // Those of open environments that still exist, in every editor area as kept.
    for (const raw of Array.isArray(record['kept']) ? (record['kept'] as unknown[]) : []) {
      const { tab, env } = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<KeptTab>;
      const owner = this.open.find((e) => e.id === env);
      if (typeof tab?.id !== 'string' || typeof tab.title !== 'string' || !owner) continue;
      if (!keepTab(owner, tab) || this.keptIn(tab.id) !== undefined) continue;
      this.kept = [...this.kept, { tab: { id: tab.id, title: tab.title }, env: owner.id }];
      for (const e of this.open) this.#place(e, tab);
    }
  }
}
