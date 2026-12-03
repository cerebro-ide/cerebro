// The askpass client as the host's entry runs it (`main.js askpass <kind> <prompt>`), from the
// source: Node strips its types. The source's imports name the built files (`./x.js`): each is
// read from its source (`./x.ts`), as the build makes it.

import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    const source = specifier.startsWith('.') && specifier.endsWith('.js');
    return next(source ? `${specifier.slice(0, -3)}.ts` : specifier, context);
  },
});

const { askPassClient } = await import('../../src/askpass.ts');

process.exitCode = await askPassClient(
  process.argv.slice(3),
  process.env,
  process.stdout,
  process.stderr,
);
