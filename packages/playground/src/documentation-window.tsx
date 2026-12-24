// The Documentation tool window, as IntelliJ's (a claim, from memory): Quick Documentation's keys
// pressed again while it shows open it, and it then shows the documentation of the symbol at the
// active editor's caret, following it. Where there's none to show, what it showed stays, so moving
// through a line doesn't blank it (Claude's choice, open to change).

import { onCleanup } from '@cerebro-ide/jsx';
import { effect, signal } from '@cerebro-ide/reactive';
import {
  DocumentationPage,
  type AskDocumentation,
  type Documentation,
  type EditorDocument,
  type OpenLink,
} from '@cerebro-ide/ui-editor';
import type { Asked } from './navigation.js';

type Place = Parameters<AskDocumentation>[0];

/** How long the caret rests before its symbol is asked about (Claude's choice, open to change). */
export const REST_DELAY = 300;

export interface DocumentationWindowProps {
  /** The active editor's file; undefined with none. */
  file: () => string | undefined;
  /** Its caret, read reactively. */
  caret: () => Place | undefined;
  /** A file's document, as its editor has it, or why it can't be read. */
  document: (path: string) => Promise<EditorDocument | { error: string }>;
  /** What the symbol at a place is; none without one. */
  documentation: (asked: Asked) => Promise<Documentation | null>;
  link: OpenLink;
}

export function DocumentationWindow(props: DocumentationWindowProps) {
  const text = signal<string | undefined>(undefined);
  let current: object | undefined;
  const following = effect(() => {
    const path = props.file();
    const at = props.caret();
    // What was asked before is about another place.
    const asking = {};
    current = asking;
    if (path === undefined || !at) return undefined;
    const ask = async () => {
      const doc = await props.document(path);
      if ('error' in doc) return;
      const { line, column } = at;
      const found = await props.documentation({
        path,
        text: doc.text.peek().toString(),
        line,
        column,
      });
      if (found && current === asking) text.set(found.text);
    };
    // At once as it opens.
    const timer = setTimeout(() => void ask(), text.peek() === undefined ? 0 : REST_DELAY);
    return () => {
      clearTimeout(timer);
    };
  });
  onCleanup(() => {
    following.dispose();
    current = undefined;
  });
  return (
    <div class="playground-occurrences">
      {() =>
        text.get() === undefined ? (
          <p class="playground-project__empty">No documentation to show</p>
        ) : (
          <DocumentationPage text={() => text.get() as string} link={props.link} />
        )
      }
    </div>
  );
}
