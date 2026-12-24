// What a run has found so far, for the Tests tool window to fill in as it goes: the reporters given
// to Vitest, Playwright and Node's own runner write it beside the report they end with, at most every
// so often, whole each time, so one missed or read half written is made up for by the next.

/** The file for it, by its report's: `1.part.json` for `1.json`. */
export const partOf = (report: string): string => report.replace(/json$/, 'part.json');

/**
 * What each reporter starts with: `soon` writes what a function gives, and `over` has nothing more
 * written. A run doesn't wait for it, nor fail by it.
 */
export const SO_FAR = `'use strict';
const { writeFileSync } = require('node:fs');
let timer;
const soon = (found) => {
  timer ??= setTimeout(() => {
    timer = undefined;
    try {
      writeFileSync(__filename.replace(/cjs$/, 'part.json'), JSON.stringify(found()));
    } catch {}
  }, 300).unref();
};
const over = () => clearTimeout(timer);
`;
