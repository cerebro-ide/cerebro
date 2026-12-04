// IntelliJ's code vision (`CodeVisionHost`, its default place `Top`, read from its source): a line
// above each definition, at its indent, with how many usages it has and who wrote it, from what's
// given (a language server and git, in the app). A click on the usages finds them, as IntelliJ's
// `ReferencesCodeVisionProvider.handleClick`; on the author, it annotates the file, as
// `VcsCodeVisionProvider`'s.

import { RangeSet, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view';
import { MARKS_AFTER } from './markers.js';

/** A definition's code vision: where its name is, from 0, its usages, and its author. */
export interface Vision {
  name: string;
  line: number;
  column: number;
  usages: number;
  /** Who wrote it, as IntelliJ's words have it ("Ann +1 *"); none outside git. */
  author?: string;
}

/** Asks for a file's code vision, given its text as the editor has it; nothing without an answer. */
export type AskVision = (text: string) => Promise<readonly Vision[] | null | undefined>;

/** What a click on an entry does: find the definition's usages, or annotate the file. */
export interface VisionActions {
  onUsages(name: string, at: { line: number; column: number }): void;
  onAuthor(): void;
}

/** The usages' words, as Java's (`usages.telescope`: "no usages", "1 usage", "2 usages"). */
export function usagesText(count: number): string {
  return count === 0 ? 'no usages' : count === 1 ? '1 usage' : `${String(count)} usages`;
}

class VisionLine extends WidgetType {
  /** What it shows, and where: one the same isn't drawn again. */
  readonly key: string;

  constructor(
    readonly vision: Vision,
    readonly indent: string,
  ) {
    super();
    this.key = JSON.stringify([indent, vision.name, vision.column, vision.usages, vision.author]);
  }

  override eq(other: VisionLine): boolean {
    return this.key === other.key;
  }

  toDOM(): HTMLElement {
    const line = document.createElement('div');
    line.className = 'cerebro-vision';
    line.setAttribute('aria-hidden', 'true');
    // The definition's indent, as its own text: tabs as wide as the editor draws them.
    const indent = document.createElement('span');
    indent.className = 'cerebro-vision__indent';
    indent.textContent = this.indent;
    line.append(indent);
    const entry = (kind: string, text: string) => {
      const span = document.createElement('span');
      span.className = 'cerebro-vision__entry';
      span.dataset['entry'] = kind;
      span.textContent = text;
      line.append(span);
    };
    entry('usages', usagesText(this.vision.usages));
    if (this.vision.author !== undefined) entry('author', this.vision.author);
    return line;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

const setVision = StateEffect.define<readonly Vision[]>();

/** The lines drawn, above their definitions, moved along with edits until the next answer. */
const visionField = StateField.define<RangeSet<Decoration>>({
  create: () => Decoration.none,
  update(lines, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setVision)) continue;
      const { doc } = tr.state;
      // One a line, the first: two on a line (`a(); b()`) show the first's (a claim).
      const byLine = new Map<number, Vision>();
      for (const vision of effect.value) {
        if (vision.line < doc.lines && !byLine.has(vision.line)) byLine.set(vision.line, vision);
      }
      return RangeSet.of(
        [...byLine].map(([n, vision]) => {
          const line = doc.line(n + 1);
          const indent = line.text.slice(0, line.text.length - line.text.trimStart().length);
          return Decoration.widget({
            widget: new VisionLine(vision, indent),
            block: true,
            side: -1,
          }).range(line.from);
        }),
        true,
      );
    }
    return lines.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Code vision asked of `ask` when the editor opens and once an edit has settled, and a click on
 * one of its entries handed to `actions`.
 */
export function codeVision(ask: AskVision, actions: VisionActions, after = MARKS_AFTER): Extension {
  const asker = ViewPlugin.define((view) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const request = () => {
      const { doc } = view.state;
      void ask(doc.toString()).then((found) => {
        // Edited since: a later question answers.
        if (view.state.doc !== doc) return;
        view.dispatch({ effects: setVision.of(found ?? []) });
      });
    };
    request();
    return {
      update(update: ViewUpdate) {
        if (!update.docChanged) return;
        clearTimeout(timer);
        timer = setTimeout(request, after);
      },
      destroy() {
        clearTimeout(timer);
      },
    };
  });
  return [
    visionField,
    asker,
    EditorView.domEventHandlers({
      mousedown(event, view) {
        const entry = (event.target as Element).closest<HTMLElement>('[data-entry]');
        if (!entry) return false;
        const pos = view.posAtDOM(entry.closest('.cerebro-vision') as HTMLElement);
        const at: Vision[] = [];
        view.state.field(visionField).between(pos, pos, (_from, _to, value) => {
          at.push((value.spec as { widget: VisionLine }).widget.vision);
        });
        // The entry's line is drawn from one of these.
        const vision = at[0] as Vision;
        event.preventDefault();
        if (entry.dataset['entry'] === 'author') actions.onAuthor();
        // Where its name is now, edits since the answer moving it.
        else
          actions.onUsages(vision.name, {
            line: view.state.doc.lineAt(pos).number - 1,
            column: vision.column,
          });
        return true;
      },
    }),
  ];
}
