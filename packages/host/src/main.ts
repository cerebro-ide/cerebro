#!/usr/bin/env node
// The host's entry point: serves the UI over stdin and stdout, for the repository in the folder it
// was started in (or CEREBRO_REPO), with the language servers CEREBRO_LANGUAGE_SERVERS names (all,
// when it's unset), keeping its index in the folder CEREBRO_INDEX_CACHE names and the scratch files
// in CEREBRO_SCRATCHES's, and exits when the UI closes its end (or on SIGTERM), once what's under
// way is done. Run as `main.js hook <name>`, it's an agent's hook instead, telling the host that
// started the agent (agents.ts); as `main.js askpass <kind> <prompt>`, git's or ssh's askpass,
// asking the host that ran git (askpass.ts); as `main.js rebase-editor sequence|message <file>`,
// git's editors in an interactive rebase (rebase-editor.ts); as `main.js lint`, a project's ESLint
// or Stylelint (lint-worker.ts).

import { servers } from '@cerebro-ide/servers';
import { parseHookInput, sendHook } from './agents.js';
import { askPassClient } from './askpass.js';
import { serveLinter } from './lint-worker.js';
import { rebaseEditor } from './rebase-editor.js';
import { serve } from './host.js';
import { indexThread } from './index-thread.js';
import { LanguageServers } from './lsp.js';
import { shellEnvironment } from './shell-environment.js';
import { watchEventLoop } from './slow.js';

if (process.argv[2] === 'askpass') {
  void askPassClient(process.argv.slice(3), process.env, process.stdout, process.stderr).then(
    (code) => {
      process.exitCode = code;
    },
  );
} else if (process.argv[2] === 'rebase-editor') {
  process.exitCode = rebaseEditor(process.argv.slice(3), process.env, process.stderr);
} else if (process.argv[2] === 'lint') {
  serveLinter(process);
  // With what it loaded watching files, say, it wouldn't end with the host.
  process.on('disconnect', () => process.exit());
} else if (process.argv[2] === 'hook') {
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    text += chunk;
  });
  process.stdin.on('end', () => {
    void sendHook(process.env['CEREBRO_HOOK_SOCKET'] ?? '', {
      key: process.env['CEREBRO_AGENT_KEY'] ?? '',
      event: process.argv[3] ?? '',
      input: parseHookInput(text),
    });
  });
} else {
  watchEventLoop("the host's");
  // Before anything reads it. What the UI asks meanwhile waits in the input.
  Object.assign(process.env, await shellEnvironment());
  const indexCache = process.env['CEREBRO_INDEX_CACHE'];
  const scratches = process.env['CEREBRO_SCRATCHES'];
  const sessions = process.env['CEREBRO_SESSIONS'];
  const host = serve(process.stdin, process.stdout, {
    repo: process.env['CEREBRO_REPO'] ?? process.cwd(),
    languageServers: new LanguageServers(servers(process.env['CEREBRO_LANGUAGE_SERVERS'])),
    startIndex: indexThread,
    ...(indexCache ? { indexCache } : {}),
    ...(scratches ? { scratches } : {}),
    ...(sessions ? { sessions } : {}),
  });
  // Stopped by a signal, it finishes as when its input ends; its input still open, it then exits.
  process.once('SIGTERM', () => {
    void host.stop().then(() => process.exit());
  });
}
