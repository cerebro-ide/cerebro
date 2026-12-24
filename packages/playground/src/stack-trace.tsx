// Code → Analyze Stack Trace…, WebStorm's (from memory, a claim): a trace pasted from elsewhere, a
// continuous integration's log, a browser's console or a colleague's message, with the project's files
// in it links. It shows in a tool window of its own, resolved in the active worktree.

import { signal } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { active, currentHost, hostFor } from './environments.js';
import type { OpenLine } from './find-window.js';
import { tracedPlaces, type TracePart } from './links.js';

/** The last trace asked about. */
const trace = signal('');

/** Its command, in the Code menu; `show` shows the window. */
export function setupStackTrace(
  { commands, menus }: Pick<MenuServices, 'commands' | 'menus'>,
  show: () => void,
): void {
  commands.register({
    id: 'code.analyzeStackTrace',
    label: 'Analyze Stack Trace',
    dialog: true,
    enabled: () => currentHost() !== undefined,
    run: async () => {
      // What was copied, most likely; none where it can't be read.
      const text = signal(await navigator.clipboard.readText().catch(() => ''));
      const asked = await openDialog<string>({
        title: 'Analyze Stack Trace',
        width: 720,
        ok: {
          label: 'Analyze',
          enabled: () => text.get().trim() !== '',
          accept: () => text.peek(),
        },
        content: () => (
          <label class="playground-trace__field">
            Put a stack trace here:
            <textarea
              class="cerebro-dialog-field__input"
              autofocus
              spellcheck={false}
              value={text.peek()}
              on:input={(event) => {
                text.set((event.currentTarget as HTMLTextAreaElement).value);
              }}
            />
          </label>
        ),
      }).result;
      if (asked === undefined) return;
      trace.set(asked);
      show();
    },
  });
  menus.contribute({
    menu: 'main/code',
    item: { command: 'code.analyzeStackTrace' },
    group: 'c',
    order: 3,
  });
}

/** The trace, each of the project's files in it a link to its place. */
export function StackTraceView(props: { open: OpenLine }) {
  return (
    <div class="playground-occurrences">
      {() => {
        const text = trace.get();
        const env = active();
        if (!env || !hostFor(env.id)) {
          return <p class="playground-project__empty">Stack traces show in the desktop app.</p>;
        }
        // As it is until the files are read, or where they can't be.
        const parts = signal<readonly TracePart[]>([{ text }]);
        tracedPlaces(env.id, text).then(
          (found) => {
            parts.set(found);
          },
          (error: unknown) => {
            console.error('Reading the files of a stack trace failed', error);
          },
        );
        return (
          <pre class="playground-tests__failure playground-trace">
            {() =>
              parts.get().map(({ text, at }) =>
                at ? (
                  <button
                    type="button"
                    class="playground-link"
                    on:click={() => {
                      props.open(at);
                    }}
                  >
                    {text}
                  </button>
                ) : (
                  text
                ),
              )
            }
          </pre>
        );
      }}
    </div>
  );
}
