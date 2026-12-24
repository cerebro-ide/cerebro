// The shared index, as the host serves it: one blob index for the repository (its worktrees share
// most file contents), each worktree indexed on first use and again, incrementally, once its last
// indexing is a moment old, so typing in a search doesn't re-run git on every key. Given a cache
// file, the index starts from what it saved, and is saved again after indexing parses something.

import { readFile } from 'node:fs/promises';
import {
  BlobIndex,
  definitions,
  indexVersion,
  indexWorktree,
  languageOf,
  loadIndex,
  saveIndex,
  selectorsIn,
  selectorsInPage,
  styleCounts,
  styleNames,
  styleUsages,
  symbols,
  usages,
  type IndexedWorktree,
  type ParsingFor,
  type Selector,
  type SymbolsAsked,
} from '@cerebro-ide/index';
import type { Git } from './git.js';

/** How long a worktree's indexing is reused before it's checked again, in milliseconds. */
export const FRESH_FOR = 2000;

/** How long after indexing parsed something the index is saved, in ms: a burst of them saves once. */
export const SAVE_AFTER = 1000;

export class IndexService {
  private index: Promise<BlobIndex> | undefined;
  /**
   * Each worktree's last pass, and when it ended: undefined while it runs, so a question meanwhile
   * waits for it rather than starting another over the same index.
   */
  private readonly worktrees = new Map<
    string,
    { at: number | undefined; indexed: Promise<IndexedWorktree> }
  >();

  constructor(
    private readonly git: Git,
    private readonly now: () => number = Date.now,
    /** Told how far a worktree's indexing has got, as it goes. */
    private readonly progress?: (worktree: string, done: number, total: number) => void,
    /** Where the index is kept between runs; without it, it's rebuilt each run. */
    private readonly cache?: string,
    /** A folder's files when it isn't in a git repository (a folder opened without git). */
    private readonly outside?: (folder: string) => Promise<string[]>,
    /** What parses a large first indexing; without it, this thread does. */
    private readonly threads?: ParsingFor,
  ) {}

  private saving: ReturnType<typeof setTimeout> | undefined;

  /** The index: what the cache has, to start with. */
  private async open(): Promise<BlobIndex> {
    const index = await BlobIndex.create();
    if (this.cache) await loadIndex(index, this.cache, indexVersion());
    return index;
  }

  /** Saves the index a moment from now, unless asked again meanwhile. */
  private save(index: BlobIndex, cache: string): void {
    clearTimeout(this.saving);
    this.saving = setTimeout(() => {
      // A cache that can't be written only costs the next run its head start.
      saveIndex(index, cache, indexVersion()).catch(() => undefined);
    }, SAVE_AFTER);
    // Not what keeps the host running.
    this.saving.unref();
  }

  /** Starts indexing a worktree, without waiting: so the first search finds it ready. */
  warm(worktree: string): void {
    void this.files(worktree).catch(() => undefined);
  }

  /** A worktree's files in the index, indexing it if it's new or a moment old. */
  private async files(worktree: string): Promise<{ index: BlobIndex; files: Map<string, string> }> {
    this.index ??= this.open();
    const index = await this.index;
    let entry = this.worktrees.get(worktree);
    if (!entry || (entry.at !== undefined && this.now() - entry.at > FRESH_FOR)) {
      const indexed = indexWorktree(
        index,
        worktree,
        this.git,
        (done, total) => this.progress?.(worktree, done, total),
        this.outside,
        this.threads,
      );
      const pass: { at: number | undefined; indexed: Promise<IndexedWorktree> } = {
        at: undefined,
        indexed,
      };
      const ended = (): void => {
        pass.at = this.now();
      };
      indexed.then(ended, ended);
      entry = pass;
      this.worktrees.set(worktree, entry);
      const { cache } = this;
      if (cache) {
        void indexed.then(
          ({ parsed }) => {
            if (parsed > 0) this.save(index, cache);
          },
          () => undefined,
        );
      }
    }
    return { index, files: (await entry.indexed).files };
  }

  /** Paths in answers are the worktree's, joined with `/`. */
  private static absolute<T extends { path: string }>(worktree: string, items: T[]): T[] {
    return items.map((item) => ({ ...item, path: `${worktree}/${item.path}` }));
  }

  async symbols(worktree: string, query: string, asked?: SymbolsAsked) {
    const { index, files } = await this.files(worktree);
    return IndexService.absolute(worktree, symbols(index, files, query, asked));
  }

  async definitions(worktree: string, name: string) {
    const { index, files } = await this.files(worktree);
    return IndexService.absolute(worktree, definitions(index, files, name));
  }

  /** The rules whose selectors name a class or an id (`.button`, `#main`), each with its last line. */
  async selectors(worktree: string, name: string) {
    const found = await this.definitions(worktree, name);
    const rules = new Map<string, Selector[]>();
    for (const path of new Set(found.map((place) => place.path))) {
      const source = await readFile(path, 'utf8').catch(() => '');
      rules.set(path, languageOf(path) === 'html' ? selectorsInPage(source) : selectorsIn(source));
    }
    return found.map(({ path, line, column }) => {
      const rule = (rules.get(path) as Selector[]).find(
        (each) => each.line === line && each.column === column,
      );
      // A file changed since it was indexed may no longer have it there: its line alone.
      return {
        path,
        line,
        column,
        name: rule?.selector ?? name,
        length: rule?.length ?? name.length,
        last: rule?.last ?? line,
      };
    });
  }

  /** The classes (`.`) or ids (`#`) the worktree's style sheets have rules for, with their files. */
  async styleNames(worktree: string, mark: '.' | '#') {
    const { index, files } = await this.files(worktree);
    const names = styleNames(index, files, mark);
    return new Map(
      [...names].map(([name, sheets]) => [name, sheets.map((sheet) => `${worktree}/${sheet}`)]),
    );
  }

  /** Where a class or an id (`.button`, `#main`) is named: a sheet's, or in markup alone. */
  async styled(worktree: string, name: string, sheet?: string) {
    const { index, files } = await this.files(worktree);
    const found =
      sheet === undefined
        ? usages(index, files, name)
        : styleUsages(index, files, sheet.slice(worktree.length + 1), name);
    return IndexService.absolute(worktree, found).map((usage) => ({
      ...usage,
      length: name.length - 1,
    }));
  }

  /** How many times each of a sheet's classes and ids is named. */
  async styledCounts(worktree: string, sheet: string, names: ReadonlySet<string>) {
    const { index, files } = await this.files(worktree);
    return styleCounts(index, files, sheet.slice(worktree.length + 1), names);
  }

  async usages(worktree: string, name: string) {
    const { index, files } = await this.files(worktree);
    return IndexService.absolute(worktree, usages(index, files, name));
  }
}
