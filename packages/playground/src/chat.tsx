// A session's Chat view (decision "Agent sessions"): its conversation as Claude's web app shows it
// (Ido: "exactly the same way that it appears on Claude web interface"), from its transcript, as
// the host reads it: the prompts set apart, the replies drawn as Markdown, each tool call folded to
// a line (its name and what it was asked), its input and result inside. Read again as the session
// changes. A session's tab shows it or its terminal, from the buttons at the tab row's end, as a
// Markdown file's Editor and Preview; each tab keeps its own view, a new one taking the last chosen.

import { onCleanup } from '@cerebro-ide/jsx';
import { effect, ObservableMap, signal, untracked } from '@cerebro-ide/reactive';
import { MarkdownText } from '@cerebro-ide/ui-editor';
import { agentSessions } from './agents.js';
import { hostOf, written } from './sessions.js';

/** An entry of a session's conversation, as the host gives it. */
export type ChatEntry =
  | { kind: 'prompt'; id: string; text: string; time: number }
  | { kind: 'reply'; id: string; text: string }
  | { kind: 'tool'; id: string; name: string; input: unknown; result?: string; error?: boolean };

/** A session tab's views. */
export type SessionView = 'terminal' | 'chat';

const VIEW = 'cerebro.sessions.view';

/** The view last chosen, as kept: the terminal to start with. */
export function readView(): SessionView {
  return localStorage.getItem(VIEW) === 'chat' ? 'chat' : 'terminal';
}

/** The view last chosen, which a new tab takes. */
const last = signal<SessionView>(readView());

/** Each session's view, once chosen in its tab. */
const views = new ObservableMap<string, SessionView>();

/** A session's view: the one chosen in its tab, else the last chosen. Read reactively. */
export function viewOf(id: string): SessionView {
  return views.get(id) ?? last.get();
}

/** Shows a view in a session's tab, kept for new ones. */
export function chooseView(id: string, view: SessionView): void {
  views.set(id, view);
  last.set(view);
  localStorage.setItem(VIEW, view);
}

/** What a tool was asked, in a line: its command, file, pattern or address; else its input. */
export function asked(input: unknown): string {
  const fields = (input ?? {}) as Record<string, unknown>;
  for (const key of ['command', 'file_path', 'pattern', 'url', 'description', 'query']) {
    const value = fields[key];
    if (typeof value === 'string') return value;
  }
  // JSON has nothing for no input.
  return input === undefined ? '' : JSON.stringify(input);
}

/** A session's conversation, read from its host as the session changes. */
export function ChatView(props: { id: string }): Node {
  const entries = signal<readonly ChatEntry[]>([]);
  let list!: HTMLElement;
  /** Whether the view shows its end: it stays there as the conversation grows. */
  let atEnd = true;
  const read = effect(() => {
    // Read again as the session changes (its transcript may have moved), and as its transcript is
    // written: a reply is written after the hook that says the turn ended.
    agentSessions.get(props.id);
    written.get(props.id);
    void untracked(async () => {
      try {
        const host = hostOf(props.id);
        const chat = (await host?.request('sessions.chat', { id: props.id })) as
          ChatEntry[] | undefined;
        entries.set(chat ?? []);
      } catch (error) {
        console.error('Reading the conversation failed', error);
      }
      if (atEnd) list.scrollTop = list.scrollHeight;
    });
    return undefined;
  });
  onCleanup(() => {
    read.dispose();
  });
  const entry = (item: ChatEntry) => {
    if (item.kind === 'prompt') return <div class="playground-chat__prompt">{item.text}</div>;
    if (item.kind === 'reply') return <MarkdownText text={item.text} />;
    return (
      <details
        class={
          item.error
            ? 'playground-chat__tool playground-chat__tool--error'
            : 'playground-chat__tool'
        }
      >
        <summary>
          <span class="playground-chat__tool-name">{item.name}</span>
          <span class="playground-chat__tool-asked">{asked(item.input)}</span>
        </summary>
        <pre class="playground-chat__tool-input">{JSON.stringify(item.input, null, 2)}</pre>
        {item.result === undefined ? null : (
          <pre class="playground-chat__tool-result">{item.result}</pre>
        )}
      </details>
    );
  };
  return (
    <div
      class="playground-chat"
      ref={(element) => {
        list = element;
      }}
      on:scroll={() => {
        atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 4;
      }}
    >
      <div class="playground-chat__entries">
        {() =>
          entries.get().length === 0 ? (
            <p class="playground-code__note">No conversation yet</p>
          ) : (
            entries.get().map(entry)
          )
        }
      </div>
    </div>
  );
}
