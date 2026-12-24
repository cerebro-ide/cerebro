// The typos in a commit message as it's written, as WebStorm marks them (from memory, a claim): in
// the Commit window, and as a commit is reworded or squashed. A text field can't mark a part of its
// text, so the same text lies over it, unseen but for the waves under its typos. Alt+Enter at one
// has its context actions, as in an editor.

import { onCleanup } from '@cerebro-ide/jsx';
import { effect, untracked } from '@cerebro-ide/reactive';
import { typosIn } from '@cerebro-ide/ui-editor';
import { chooseAction } from './context-actions.js';
import { active } from './environments.js';
import { misspelledIn, typoActions } from './spelling.js';

/** Read as prose; what's in backticks isn't looked at. */
const PATH = 'message.md';

/** What the text over the field takes of its look, for its lines to break where the field's do. */
const LOOK = [
  'font',
  'letterSpacing',
  'lineHeight',
  'overflowWrap',
  'padding',
  'tabSize',
  'whiteSpace',
] as const;

/** A message's `field`, its typos marked in `text`, what it has, read reactively. */
export function withTypos(field: HTMLTextAreaElement, text: () => string): Node {
  const over = (<div class="playground-typos__text" aria-hidden="true" />) as HTMLElement;
  /** Its typos, and the words over them. */
  let marked: { from: number; to: number; word: Element }[] = [];
  const follow = () => {
    over.scrollTo(field.scrollLeft, field.scrollTop);
  };
  /** Over what's in the field, less its scrollbar. */
  const place = () => {
    const look = getComputedStyle(field);
    for (const part of LOOK) over.style[part] = look[part];
    over.style.width = `${String(field.clientWidth)}px`;
    over.style.height = `${String(field.clientHeight)}px`;
    over.style.left = `${String(field.clientLeft)}px`;
    over.style.top = `${String(field.clientTop)}px`;
    follow();
  };
  const marking = effect(() => {
    const now = text();
    const check = misspelledIn(active()?.id);
    untracked(() => {
      const parts: (string | Node)[] = [];
      let done = 0;
      marked = (check ? typosIn(PATH, now, check) : []).map(({ from, to }) => {
        const word = document.createElement('span');
        word.className = 'playground-typos__word';
        word.textContent = now.slice(from, to);
        parts.push(now.slice(done, from), word);
        done = to;
        return { from, to, word };
      });
      // Its last line break counts only with something after it.
      over.replaceChildren(...parts, `${now.slice(done)}\n`);
      follow();
    });
    return undefined;
  });
  const sized = new ResizeObserver(place);
  sized.observe(field);
  onCleanup(() => {
    marking.dispose();
    sized.disconnect();
  });
  field.addEventListener('scroll', follow);
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    void act();
  });
  async function act(): Promise<void> {
    const now = field.value;
    const caret = field.selectionStart;
    const before = now.slice(0, caret).split('\n');
    const line = before.length - 1;
    const column = (before[line] as string).length;
    const under = marked.find(({ from, to }) => from <= caret && caret <= to)?.word;
    const actions = typoActions({ path: PATH, text: now, line, column }, active()?.id);
    const action = await chooseAction(actions, under ?? field);
    field.focus();
    if (!action) return;
    if ('run' in action) {
      action.run();
      return;
    }
    const start = caret - column;
    for (const { from, to, text } of action.edits) {
      field.setSelectionRange(start + from.column, start + to.column);
      // As if typed, for the field's own undo to have it.
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- nothing else does that
      document.execCommand('insertText', false, text);
    }
  }
  return (
    <div class="playground-typos">
      {field}
      {over}
    </div>
  );
}
