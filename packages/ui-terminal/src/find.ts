// Find in a terminal, as WebStorm's (from memory, a claim): a bar over its top right corner, not
// above it, as a screen made less high would have its program draw it again. What's found is marked,
// and the one gone to is selected. The latest matters most in a terminal: it starts from the last
// and Enter goes back, Shift+Enter on, as VS Code's terminal (a claim).

/** What's looked for, and how. */
export interface FindQuery {
  text: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regexp: boolean;
}

/** Where each match of a query is in a text, as `[start, end)`: none for a pattern that isn't one. */
export function matcher(query: FindQuery): (text: string) => [start: number, end: number][] {
  const { text, caseSensitive, wholeWord, regexp } = query;
  if (text === '') return () => [];
  const source = regexp ? text : text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  let pattern: RegExp;
  try {
    // Alone first: `a)(b` is no pattern, though it is one between parentheses.
    new RegExp(source);
    pattern = new RegExp(
      wholeWord ? `(?<!\\w)(?:${source})(?!\\w)` : source,
      caseSensitive ? 'g' : 'gi',
    );
  } catch {
    return () => [];
  }
  return (line) =>
    [...line.matchAll(pattern)]
      .filter(([found]) => found !== '')
      .map((match) => [match.index, match.index + match[0].length]);
}

/** The options, by the place of their keys with Alt: on macOS, Option+C types another character. */
const OPTIONS = {
  KeyC: ['caseSensitive', 'Match Case (Alt+C)', 'Cc'],
  KeyW: ['wholeWord', 'Words (Alt+W)', 'W'],
  KeyX: ['regexp', 'Regex (Alt+X)', '.*'],
} as const;

/** What the bar asks of its terminal. */
export interface FindBarEvents {
  changed: (query: FindQuery) => void;
  /** To the match before (-1) or after (1). */
  go: (step: 1 | -1) => void;
  closed: () => void;
}

export class FindBar {
  readonly element = document.createElement('div');
  private readonly field = document.createElement('input');
  private readonly counted = document.createElement('span');
  private query: FindQuery = { text: '', caseSensitive: false, wholeWord: false, regexp: false };

  constructor(private readonly events: FindBarEvents) {
    const { element, field, counted } = this;
    element.className = 'cerebro-terminal__find';
    // Its options' keys are its own, not the menu bar's mnemonics.
    element.dataset['altKeys'] = 'CWX';
    element.addEventListener('keydown', (event) => {
      this.key(event);
    });
    field.type = 'text';
    field.spellcheck = false;
    field.className = 'cerebro-terminal__find-field';
    field.placeholder = 'Find';
    field.setAttribute('aria-label', 'Find in terminal');
    field.addEventListener('input', () => {
      this.change({ text: field.value });
    });
    counted.className = 'cerebro-terminal__find-count';
    element.append(
      field,
      ...Object.entries(OPTIONS).map(([code, [name, label, text]]) => {
        const button = this.button(label, text, () => {
          this.change({ [name]: !this.query[name] });
          button.setAttribute('aria-pressed', String(this.query[name]));
        });
        button.dataset['code'] = code;
        button.setAttribute('aria-pressed', 'false');
        return button;
      }),
      counted,
      this.button('Previous Occurrence (Enter)', '↑', () => {
        events.go(-1);
      }),
      this.button('Next Occurrence (Shift+Enter)', '↓', () => {
        events.go(1);
      }),
      this.button('Close (Escape)', '×', () => {
        events.closed();
      }),
    );
  }

  /** Puts the keyboard in the field, its text selected: `text`, if given. */
  open(text: string): void {
    if (text !== '') this.field.value = text;
    this.change({ text: this.field.value });
    this.field.focus();
    this.field.select();
  }

  /** Says which match is gone to, from 1, of how many; 0 for none of them. */
  count(current: number, total: number): void {
    const said = current === 0 ? `${String(total)} results` : `${String(current)}/${String(total)}`;
    this.counted.textContent = this.query.text === '' ? '' : said;
  }

  private change(changes: Partial<FindQuery>): void {
    this.query = { ...this.query, ...changes };
    this.events.changed(this.query);
  }

  private button(label: string, text: string, run: () => void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.textContent = text;
    // The field keeps the keyboard.
    button.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    button.addEventListener('click', run);
    return button;
  }

  private key(event: KeyboardEvent): void {
    const alone = event.altKey && !event.ctrlKey && !event.metaKey;
    const option = alone ? this.element.querySelector(`[data-code="${event.code}"]`) : null;
    if (event.key === 'Escape') this.events.closed();
    else if (event.key === 'Enter' && event.target === this.field) {
      this.events.go(event.shiftKey ? 1 : -1);
    } else if (option) (option as HTMLElement).click();
    else return;
    event.preventDefault();
  }
}
