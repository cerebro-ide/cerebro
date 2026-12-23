// The Log's View Options but Long Edges, as WebStorm's Presentation Settings (its documentation,
// "Log tab"): what a commit's row shows, in the Log, the histories and the comparisons alike, kept.

import { signal } from '@cerebro-ide/reactive';

const KEY = 'cerebro.log.view';

/** Each option, as it is to start with (WebStorm's documentation doesn't say: claims). */
const DEFAULTS = {
  /** The refs that don't fit as one mark; else each with its name, the subject cut short for them. */
  compactRefs: true,
  /** Tags' names beside their marks; else the mark alone, its name in its tooltip. */
  tagNames: true,
  /** When a commit was committed, instead of authored. */
  commitTime: false,
  /** The refs before the subject. */
  refsLeft: false,
  author: true,
  date: true,
  hash: false,
  /** My commits in bold, merges greyed, the current branch's on a background. */
  myCommits: true,
  mergeCommits: true,
  currentBranch: true,
  /** The filter's branches' commits that the current branch has already, or their changes, greyed. */
  notPicked: false,
  /** In a file's history: the commit's details under the list, its diff beside it. */
  historyDetails: false,
  historyDiff: true,
};

export type LogViewOption = keyof typeof DEFAULTS;

/** The options as they're kept; those that aren't, as they are to start with. */
export function readLogView(): Record<LogViewOption, boolean> {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as object) };
  } catch {
    return DEFAULTS;
  }
}

const values = signal(readLogView());

/** Whether an option is on. Read reactively. */
export const logView = (option: LogViewOption): boolean => values.get()[option];

/** Turns an option on, or off; kept. */
export function setLogView(option: LogViewOption, on: boolean): void {
  values.set({ ...values.peek(), [option]: on });
  try {
    localStorage.setItem(KEY, JSON.stringify(values.peek()));
  } catch {
    // Not kept: it applies until the page is reloaded.
  }
}
