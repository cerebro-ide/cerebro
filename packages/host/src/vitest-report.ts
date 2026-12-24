// What a Vitest run has found so far, by a reporter it's given beside its own `json`, which writes the
// report it ends with: in the same form, but for a test that's still to run (its reporters' API
// measured with Vitest 5.0.5). One without these events, as before version 3, a claim, writes nothing.

import { SO_FAR } from './report-so-far.js';

/** The reporter: `1.cjs` writes `1.part.json`. */
export const VITEST_REPORTER = `${SO_FAR}// Cerebro's: what the tests found so far, for its Tests tool window.
const textOf = ({ stack, message }) => stack || message;
const found = (file) => ({
  name: file.moduleId,
  message: file.errors().map(textOf).join('\\n\\n'),
  assertionResults: [...file.children.allTests()].map((test) => {
    const ancestorTitles = [];
    for (let at = test.parent; at.type === 'suite'; at = at.parent) ancestorTitles.unshift(at.name);
    const { state, errors = [] } = test.result();
    return {
      ancestorTitles,
      title: test.name,
      fullName: [...ancestorTitles, test.name].join(' '),
      status: state === 'pending' ? 'waiting' : state,
      duration: test.diagnostic()?.duration,
      failureMessages: errors.map(textOf),
    };
  }),
});
module.exports = class {
  files = new Set();
  onTestModuleCollected(file) {
    this.files.add(file);
    this.onTestCaseResult();
  }
  onTestCaseResult() {
    soon(() => ({ testResults: [...this.files].map(found) }));
  }
  onTestModuleEnd(file) {
    this.onTestModuleCollected(file);
  }
  onTestRunEnd() {
    over();
  }
};
`;
