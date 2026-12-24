// What a Mocha run found. A reporter given by its command would take the place of the project's own,
// so it's given a file to load instead (`--require`), which listens beside it: a reporter's API,
// wrapped. It writes the form Playwright's does (playwright-report.ts). Measured with Mocha 11.8.2
// and 12.0.3, one file at a time and in parallel.

import { SO_FAR } from './report-so-far.js';

/**
 * The file it loads: `1.cjs` writes `1.json`, and `1.part.json` as it goes. The run is of the files
 * `only`, or those in its folders: Mocha adds those its settings name to those it's given.
 */
export const mochaReporter = (
  only: readonly string[],
): string => `${SO_FAR}// Cerebro's: what the tests found, for its Tests tool window.
const { resolve, sep } = require('node:path');
const only = ${JSON.stringify(only)}.map((path) => resolve(path));
const asked = (file) => only.some((path) => file === path || file.startsWith(path + sep));
// It's loaded before what it's given to load.
const at = Object.keys(require.cache).find((path) => /[\\\\/]mocha[\\\\/]lib[\\\\/]mocha\\.c?js$/.test(path));
if (at) listen(require.cache[at].exports);
function listen(Mocha) {
  const tests = new Map();
  const errors = [];
  const found = () => ({ tests: [...tests.values()], errors });
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    over();
    writeFileSync(__filename.replace(/cjs$/, 'json'), JSON.stringify({ ...found(), over: true }));
  };
  const textOf = (error) => error?.stack ?? error?.message ?? String(error);
  const tell = (test, outcome, ended, ...errors) => {
    const { file, duration = 0 } = test;
    // The form's project and file, which Mocha's tests don't name.
    const path = ['', '', '', ...test.titlePath()];
    tests.set(test, { file, path, outcome, ended, results: ended ? [{ duration, errors }] : [] });
    soon(found);
  };
  // Those its settings load before any test, too; all, where none is what was asked for. Each once:
  // in parallel, one its settings name and it's given is run twice.
  const narrow = (mocha) => {
    const first = [mocha.options.file ?? []].flat().map((path) => resolve(path));
    if (mocha.files.some(asked)) {
      const files = new Set(mocha.files);
      mocha.files = [...files].filter((file) => asked(file) || first.includes(file));
    }
  };
  const { run, loadFilesAsync } = Mocha.prototype;
  // In parallel, each file has a process of its own, which loads this too.
  Mocha.prototype.loadFilesAsync = async function (...given) {
    if (this.isWorker) return loadFilesAsync.apply(this, given);
    narrow(this);
    let file;
    this.suite.on('pre-require', (context, loading) => {
      file = loading;
    });
    try {
      return await loadFilesAsync.apply(this, given);
    } catch (error) {
      errors.push({ text: textOf(error), file });
      throw error;
    }
  };
  Mocha.prototype.run = function (...given) {
    if (this.isWorker) return run.apply(this, given);
    narrow(this);
    const Own = this._reporter;
    this._reporter = function (runner, options) {
      runner.on('start', () => {
        runner.suite.eachTest((test) => {
          if (runner._grep.test(test.fullTitle()) === !runner._invert) tell(test, 'skipped', false);
        });
      });
      runner.on('pass', (test) => tell(test, 'expected', true));
      runner.on('pending', (test) => tell(test, 'skipped', true));
      // Or a hook, whose tests then aren't run; one of no file is in the Terminal.
      runner.on('fail', (test, error) => {
        if (test.file) tell(test, 'unexpected', true, textOf(error));
      });
      runner.on('end', end);
      return new Own(runner, options);
    };
    return run.apply(this, given);
  };
  // One that couldn't start, or was cut short.
  process.on('exit', end);
}
`;
