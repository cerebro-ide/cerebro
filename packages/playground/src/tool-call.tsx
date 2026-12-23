// What a tool was asked, in a session's Chat, to be read as what it is and not as the JSON it came
// in: a command as text, an edit as the lines it takes out and puts in, a written file as its text,
// questions with their choices; then its other fields, a line each. The names are Claude Code's (its
// transcripts, 2.1.356).

import { codeLines, lineDiff, type Named } from '@cerebro-ide/ui-editor';
import { linksIn } from '@cerebro-ide/ui-terminal';
import { worktreeHolding } from './environments.js';
import type { FilePlace } from './links.js';

/** The field that's what a tool does, shown as text below the others. */
const MAIN: Readonly<Record<string, string>> = { Bash: 'command', Write: 'content' };

const MARKS = { kept: ' ', deleted: '-', inserted: '+' } as const;

/**
 * An edit's lines, each marked and coloured as a diff's; with their numbers in the file when the
 * first line it changed there is known: a line taken out by the one it had.
 */
function Edited(props: { was: string; now: string; line: number | undefined }): Node {
  const [was, now] = [props.was.split('\n'), props.now.split('\n')];
  // The lines both start with come before the first changed.
  const same = was.findIndex((text, index) => text !== now[index]);
  const start = (props.line ?? NaN) - (same < 0 ? was.length : same);
  let [before, after] = [start, start];
  return (
    <pre class="playground-chat__tool-input">
      {lineDiff(props.was, props.now).map(({ kind, text }) => {
        const number = kind === 'deleted' ? before : after;
        if (kind !== 'inserted') before++;
        if (kind !== 'deleted') after++;
        return (
          <div
            class={`playground-chat__line playground-chat__line--${kind}`}
            data-line={Number.isNaN(number) ? undefined : String(number)}
          >
            {`${MARKS[kind]} ${text}`}
          </div>
        );
      })}
    </pre>
  );
}

/**
 * Colours the code in an unfolded call as its file's language has it: an edit's lines, each side
 * read as a text of its own, or the text of a written file.
 */
export function colourCode(call: HTMLElement, input: unknown): void {
  const {
    file_path: path,
    content,
    old_string: was,
    new_string: now,
  } = (input ?? {}) as Readonly<Record<string, unknown>>;
  if (typeof path !== 'string') return;
  if (typeof was === 'string' && typeof now === 'string') {
    const [before, after] = [codeLines(path, was), codeLines(path, now)];
    const lines = call.querySelectorAll('.playground-chat__line');
    lineDiff(was, now).forEach(({ kind }, index) => {
      const old = kind === 'inserted' ? undefined : before.shift();
      const code = kind === 'deleted' ? old : after.shift();
      lines[index]?.replaceChildren(`${MARKS[kind]} `, code as Node);
    });
  } else if (typeof content === 'string') {
    const text = codeLines(path, content).flatMap((line) => ['\n', line]);
    call.querySelector('.playground-chat__tool-input')?.replaceChildren(...text.slice(1));
  }
}

/** A question Claude asks with AskUserQuestion, and the choices it gives. */
interface Question {
  question: string;
  options: { label: string; description?: string; preview?: string }[];
}

/** The questions a tool asks, if that's what it's given. */
export function questionsIn(input: unknown): Question[] {
  const { questions } = (input ?? {}) as { questions?: unknown };
  const asks = (q: Partial<Question> | null) =>
    typeof q?.question === 'string' && Array.isArray(q.options);
  return Array.isArray(questions) && questions.every(asks) ? (questions as Question[]) : [];
}

function Asked(props: { questions: Question[] }): Node {
  return (
    <div class="playground-chat__tool-fields">
      {props.questions.map(({ question, options }) => (
        <div class="playground-chat__question">
          {question}
          <ul>
            {options.map(({ label, description, preview }) => (
              <li>
                <span class="playground-chat__option">{label}</span>
                {description === undefined ? null : `: ${description}`}
                {preview === undefined ? null : (
                  <pre class="playground-chat__tool-input">{preview}</pre>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Makes links of what a tool's output names: web addresses, and files that are there. */
export async function linkOutput(
  output: HTMLElement,
  named: (text: string) => Promise<Named | undefined>,
): Promise<void> {
  const text = output.textContent;
  const links = linksIn(text);
  // A file's named over and over by a search, or by a test's failure: looked up once.
  const asked = new Map(
    [...new Set(links.map((link) => link.text))].map((name) => [name, named(name)]),
  );
  const pieces: (string | Node)[] = [];
  let at = 0;
  for (const link of links) {
    const found = await asked.get(link.text);
    if (!found) continue;
    pieces.push(
      text.slice(at, link.start),
      <button type="button" class="playground-chat__file" title={found.title} on:click={found.open}>
        {link.text}
      </button>,
    );
    at = link.end;
  }
  // As it was, with what's selected in it.
  if (pieces.length > 0) output.replaceChildren(...pieces, text.slice(at));
}

/** A tool's input; `line` is the first it changed in its file, and `open` opens the file it names. */
export function ToolInput(props: {
  name: string;
  input: unknown;
  line: number | undefined;
  open: (at: FilePlace) => void;
}): Node[] {
  const { name, input } = props;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return input === undefined
      ? []
      : [<pre class="playground-chat__tool-input">{JSON.stringify(input, null, 2)}</pre>];
  }
  const fields = { ...input } as Record<string, unknown>;
  const shown: Node[] = [];
  const main = fields[MAIN[name] ?? ''];
  if (typeof main === 'string') {
    shown.push(<pre class="playground-chat__tool-input">{main}</pre>);
    // Not said again.
    fields[MAIN[name] as string] = undefined;
  }
  const { old_string: was, new_string: now } = fields;
  if (typeof was === 'string' && typeof now === 'string') {
    shown.push(<Edited was={was} now={now} line={props.line} />);
    fields['old_string'] = fields['new_string'] = undefined;
  }
  const questions = questionsIn(input);
  if (questions.length > 0) {
    shown.push(<Asked questions={questions} />);
    fields['questions'] = undefined;
  }
  const others = Object.entries(fields).filter(([, value]) => value !== undefined);
  if (others.length > 0) {
    shown.unshift(
      <div class="playground-chat__tool-fields">
        {others.map(([key, value]) => (
          <div>
            {`${key}: `}
            {key === 'file_path' && typeof value === 'string' && worktreeHolding(value) ? (
              <button
                type="button"
                class="playground-chat__file"
                on:click={() => {
                  // Where it was read from, or first changed.
                  const { offset } = fields;
                  const line = typeof offset === 'number' ? offset : (props.line ?? 1);
                  props.open({ path: value, line: Math.max(0, line - 1), column: 0 });
                }}
              >
                {value}
              </button>
            ) : typeof value === 'string' ? (
              value
            ) : (
              JSON.stringify(value)
            )}
          </div>
        ))}
      </div>,
    );
  }
  return shown;
}
