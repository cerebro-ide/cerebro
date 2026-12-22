// A session's Chat view (decision "Agent sessions"): its conversation as Claude's web app shows it
// (Ido: "exactly the same way that it appears on Claude web interface"), from its transcript, as
// the host reads it: the prompts set apart, the replies drawn as Markdown, each tool call folded to
// a line (its name and what it was asked), its input and result inside. Read again as the session
// changes. A session's tab shows it or its terminal, from the buttons at the tab row's end, as a
// Markdown file's Editor and Preview; each tab keeps its own view, a new one taking the last chosen.

import { onCleanup } from '@cerebro-ide/jsx';
import { effect, ObservableMap, signal, untracked } from '@cerebro-ide/reactive';
import { MarkdownText } from '@cerebro-ide/ui-editor';
import { tooltip } from '@cerebro-ide/ui-tooltip';
import { agentSessions } from './agents.js';
import { icon } from './icons.js';
import { browse, localPath } from './markdown.js';
import { hostOf, takesPrompt, written } from './sessions.js';

/** An entry of a session's conversation, as the host gives it. */
export type ChatEntry =
  | { kind: 'prompt'; id: string; text: string; time: number }
  | { kind: 'reply'; id: string; text: string }
  | { kind: 'tool'; id: string; name: string; input: unknown; result?: string; error?: boolean };

/** A session's conversation, and the tokens in its context after its last answer. */
export interface Chat {
  entries: ChatEntry[];
  context?: number;
}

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

/** Shows a session's terminal, for what's answered there: new tabs' view stays as it was. */
export function showTerminal(id: string): void {
  views.set(id, 'terminal');
}

/** The prompt each session's Chat is to show, until it has: opened from the tool window. */
const aimed = new ObservableMap<string, string>();

/** Shows a session's Chat at one of its prompts, once it's read. */
export function showPrompt(id: string, prompt: string): void {
  chooseView(id, 'chat');
  aimed.set(id, prompt);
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

/**
 * The file a link in a reply names, and its line, zero-based: from the session's folder, or from the
 * root, its line as Claude writes one (`a.ts:12`) or as GitHub does (`a.ts#L12`). None for another
 * kind of address.
 */
export function linkedFile(
  folder: string,
  address: string,
): { path: string; line: number } | undefined {
  const [, line, anchor] = /(?::(\d+)(?::\d+)?|#L(\d+).*)$/.exec(address) ?? [];
  const name = address.replace(/(:\d+){1,2}$|#L\d+.*$/, '');
  const path = /^([a-z]:)?\//i.test(name) ? decodeURI(name) : localPath(`${folder}/`, name);
  return path === undefined ? undefined : { path, line: Number(line ?? anchor ?? 1) - 1 };
}

/** A context's use, in words: its tokens of the window's, and the share, rounded. */
export function contextUse(tokens: number, window: number): string {
  const share = Math.round((tokens / window) * 100);
  return `${tokens.toLocaleString('en-US')} of ${window.toLocaleString('en-US')} tokens used (${String(share)}%)`;
}

/** The radius of the context's ring, in its 16-pixel box. */
const RADIUS = 6;
const AROUND = 2 * Math.PI * RADIUS;

/**
 * The context's use, as the web app shows it: a ring filled by its share, the tokens in its
 * tooltip.
 */
function ContextRing(props: { tokens: number; window: number }): Node {
  const filled = Math.min(props.tokens / props.window, 1) * AROUND;
  const words = contextUse(props.tokens, props.window);
  return (
    <span
      class="playground-chat__context"
      role="img"
      aria-label={`Context: ${words}`}
      ref={tooltip({ text: () => `Context: ${words}`, placement: 'above' })}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <circle class="playground-chat__context-track" cx="8" cy="8" r={String(RADIUS)} />
        <circle
          class="playground-chat__context-used"
          cx="8"
          cy="8"
          r={String(RADIUS)}
          stroke-dasharray={`${String(filled)} ${String(AROUND)}`}
          transform="rotate(-90 8 8)"
        />
      </svg>
    </span>
  );
}

/**
 * A session's conversation, read from its host as the session changes, with a field below to send
 * it a prompt, as the web app's: Enter sends, Shift+Enter breaks the line. `pick` opens Claude
 * Code's own list for a command (`/model`, `/effort`), in the session's terminal: it alone knows the
 * models the account has, and whether a choice is the session's or every new one's too.
 */
export function ChatView(props: {
  id: string;
  send: (text: string) => void;
  pick: (command: string) => void;
  /** Opens a file a reply links to. */
  open: (at: { path: string; line: number }) => void;
}): Node {
  /** Whether it has no entries: none until it's read. */
  const none = signal(true);
  const context = signal<number | undefined>(undefined);
  let list!: HTMLElement;
  let drawnIn!: HTMLElement;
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
        const chat = (await host?.request('sessions.chat', { id: props.id })) as Chat | undefined;
        draw(chat?.entries ?? []);
        context.set(chat?.context);
      } catch (error) {
        console.error('Reading the conversation failed', error);
      }
      if (atEnd) list.scrollTop = list.scrollHeight;
      aim();
    });
    return undefined;
  });
  /** Shows the prompt it's to show, if it has it: at the top, no longer following the end. */
  const aim = () => {
    // None aimed: "undefined" matches none.
    const prompt = aimed.get(props.id);
    const element = list.querySelector(`[data-id="${CSS.escape(String(prompt))}"]`);
    if (!element) return;
    aimed.delete(props.id);
    element.scrollIntoView({ block: 'start' });
    atEnd = false;
  };
  onCleanup(() => {
    read.dispose();
  });
  const link = (address: string) => {
    if (browse(address)) return;
    const session = agentSessions.get(props.id);
    const at = session && linkedFile(session.cwd, address);
    if (at) props.open(at);
  };
  const entry = (item: ChatEntry) => {
    if (item.kind === 'prompt') {
      return (
        <div class="playground-chat__prompt" data-id={item.id}>
          {item.text}
        </div>
      );
    }
    if (item.kind === 'reply') return <MarkdownText text={item.text} link={link} />;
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
  /** Each entry drawn, and what of. */
  const drawn: { of: string; element: Element }[] = [];
  /**
   * Draws the conversation, keeping the entries that are as they were: read again with each thing
   * Claude does, one drawn again would fold a tool call opened, and drop the text selected.
   */
  const draw = (items: readonly ChatEntry[]) => {
    items.forEach((item, i) => {
      const of = JSON.stringify(item);
      const before = drawn[i];
      if (before?.of === of) return;
      const element = entry(item) as Element;
      if (before) {
        // A tool call whose result came stays open.
        element.toggleAttribute('open', before.element.hasAttribute('open'));
        before.element.replaceWith(element);
      } else drawnIn.append(element);
      drawn[i] = { of, element };
    });
    for (const { element } of drawn.splice(items.length)) element.remove();
    none.set(items.length === 0);
  };
  const draft = signal('');
  const send = async () => {
    const text = draft.get().trim();
    // Not sent, it stays in the field.
    if (text === '' || !(await takesPrompt(props.id, 'your prompt'))) return;
    props.send(text);
    draft.set('');
    // Its reply shows at the end, followed there.
    atEnd = true;
  };
  const pick = async (command: string) => {
    if (await takesPrompt(props.id, command)) props.pick(command);
  };
  /** What the session runs with, as a button that opens the list it's chosen from. */
  const choice = (name: string, value: string, command: string) => (
    <button
      type="button"
      class={`playground-chat__choice playground-chat__${name}`}
      ref={tooltip({ text: () => `Change the ${name}`, placement: 'above' })}
      on:click={() => {
        void pick(command);
      }}
    >
      {value}
    </button>
  );
  const view = (
    <div class="playground-chat">
      <div
        class="playground-chat__list"
        ref={(element) => {
          list = element;
        }}
        on:scroll={() => {
          atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 4;
        }}
      >
        <div
          class="playground-chat__entries cerebro-selectable"
          ref={(element) => {
            drawnIn = element;
          }}
        >
          {() => (none.get() ? <p class="playground-code__note">No conversation yet</p> : null)}
        </div>
      </div>
      <div class="playground-chat__composer">
        <textarea
          class="playground-chat__field"
          // The web app's words (a claim: as seen there, not measured).
          placeholder="Reply to Claude…"
          aria-label="Prompt"
          rows={1}
          value={() => draft.get()}
          on:input={(event) => {
            draft.set((event.currentTarget as HTMLTextAreaElement).value);
          }}
          on:keydown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
            event.preventDefault();
            void send();
          }}
        />
        <div class="playground-chat__bar">
          {() => {
            // As its last hook told them: the model, its effort, and the context's use.
            const session = agentSessions.get(props.id);
            const tokens = context.get();
            return [
              session?.model === undefined ? null : choice('model', session.model, '/model'),
              session?.effort === undefined ? null : choice('effort', session.effort, '/effort'),
              <span class="playground-chat__spacer" />,
              tokens === undefined || session?.window === undefined ? null : (
                <ContextRing tokens={tokens} window={session.window} />
              ),
            ];
          }}
          <button
            type="button"
            class="playground-chat__send"
            aria-label="Send"
            disabled={() => draft.get().trim() === ''}
            on:click={() => {
              void send();
            }}
          >
            {icon('send')}
          </button>
        </div>
      </div>
    </div>
  );
  // Aimed while it shows, read already.
  const aiming = effect(() => {
    if (aimed.has(props.id)) untracked(aim);
    return undefined;
  });
  onCleanup(() => {
    aiming.dispose();
  });
  return view;
}
