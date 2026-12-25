// File nesting in the Project tool window, as WebStorm's (its documentation, "File nesting rules"):
// files of the same name in the same folder, by their suffixes, one shown as a folder of the others,
// so what's compiled from `a.ts` (`a.js`, `a.js.map`) is folded under it. The rules are pairs of a
// parent's suffix and its children's, without wildcards, changed in the dialog File Nesting…. One
// level only: a child's own children go under its parent.

import { signal } from '@cerebro-ide/reactive';
import { mnemonic, openDialog } from '@cerebro-ide/ui-dialog';

/** A parent's suffix, and its children's. */
export interface NestingRule {
  parent: string;
  children: readonly string[];
}

const styles = '.css, .css.map, .min.css, .min.css.map';

/**
 * The rules to start with: what compilers and minifiers write beside their sources. WebStorm's
 * documentation names only the first's `.js` and `.js.map`; the rest are Claude's, open to change.
 */
export const DEFAULT_RULES = [
  '.ts: .js, .js.map, .d.ts, .d.ts.map',
  '.tsx: .js, .js.map, .jsx, .jsx.map, .d.ts, .d.ts.map',
  '.mts: .mjs, .mjs.map, .d.mts, .d.mts.map',
  '.cts: .cjs, .cjs.map, .d.cts, .d.cts.map',
  '.js: .js.map, .min.js, .min.js.map, .d.ts, .d.ts.map',
  '.css: .css.map, .min.css, .min.css.map',
  `.scss: ${styles}`,
  `.sass: ${styles}`,
  `.less: ${styles}`,
].join('\n');

/** The rules in a text, one a line, `parent: child, child`; or the first line that isn't one. */
export function parseRules(text: string): { rules: NestingRule[]; wrong?: string } {
  const rules: NestingRule[] = [];
  for (const line of text.split('\n').map((one) => one.trim())) {
    if (line === '') continue;
    const [parent = '', rest = '', ...more] = line.split(':').map((part) => part.trim());
    const children = rest.split(',').map((child) => child.trim());
    const suffixes = [parent, ...children];
    if (more.length > 0 || suffixes.some((one) => one === '' || /[*?/\\\s]/.test(one))) {
      return { rules, wrong: line };
    }
    rules.push({ parent, children });
  }
  return { rules };
}

/**
 * Which file each of a folder's files is nested under, by their names: the topmost one its parents
 * lead to. Files whose rules lead round in a circle aren't nested, or none of them would show.
 */
export function nestingOf(
  names: readonly string[],
  rules: readonly NestingRule[],
): Map<string, string> {
  const there = new Set(names);
  const parents = new Map<string, string>();
  for (const name of names) {
    for (const { parent, children } of rules) {
      const suffix = children.find((child) => name.endsWith(child) && name !== child);
      if (suffix === undefined) continue;
      const above = name.slice(0, -suffix.length) + parent;
      if (above === name || !there.has(above)) continue;
      parents.set(name, above);
      break;
    }
  }
  const nested = new Map<string, string>();
  for (const name of parents.keys()) {
    const seen = new Set([name]);
    let top = name;
    for (let above = parents.get(top); above !== undefined; above = parents.get(top)) {
      if (seen.has(above)) {
        top = name;
        break;
      }
      seen.add(above);
      top = above;
    }
    if (top !== name) nested.set(name, top);
  }
  return nested;
}

/** What the dialog sets: whether files are nested, and the rules' text. */
export interface Nesting {
  on: boolean;
  rules: string;
}

/** WebStorm's File Nesting dialog; what it chose, or undefined if cancelled. */
export function nestingDialog(now: Nesting): Promise<Nesting | undefined> {
  const on = signal(now.on);
  const rules = signal(now.rules);
  const wrong = () => parseRules(rules.get()).wrong;
  return openDialog<Nesting>({
    title: 'File Nesting',
    width: 520,
    ok: {
      label: 'OK',
      enabled: () => wrong() === undefined,
      accept: () => ({ on: on.peek(), rules: rules.peek() }),
    },
    content: () => (
      <div class="playground-form">
        <label class="playground-form__check">
          <input
            type="checkbox"
            checked={on.peek()}
            on:change={(event) => {
              on.set((event.currentTarget as HTMLInputElement).checked);
            }}
          />
          {mnemonic('&Show files with the same names as nested')}
        </label>
        <p class="playground-nesting__note">
          A rule a line: a parent file’s suffix, then its children’s, as in “.ts: .js, .js.map”.
        </p>
        <textarea
          class="cerebro-dialog-field__input playground-nesting__rules"
          aria-label="Rules"
          spellcheck={false}
          disabled={() => !on.get()}
          value={() => rules.get()}
          on:input={(event) => {
            rules.set((event.currentTarget as HTMLTextAreaElement).value);
          }}
        />
        <button
          type="button"
          class="cerebro-dialog__button playground-nesting__defaults"
          disabled={() => !on.get() || rules.get() === DEFAULT_RULES}
          on:click={() => {
            rules.set(DEFAULT_RULES);
          }}
        >
          Restore Defaults
        </button>
        <span class="cerebro-dialog-field__error playground-form__error" role="alert">
          {() => {
            const line = wrong();
            return line === undefined ? '' : `Not a rule: ${line}`;
          }}
        </span>
      </div>
    ),
  }).result;
}
