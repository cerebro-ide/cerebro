// Language servers, for precise go to definition and find usages: the host's own LSP client over a
// server's stdin and stdout, and a lazy pool of servers, one per worktree and server, started on
// first use and stopped after a while unused (decision "Many worktrees must be proven solvable":
// agents don't use them, so only worktrees the human looks at have one).
//
// The UI sends a file's text with each request, so a file with unsaved edits is answered as it
// is. What changes on disk is watched while a worktree has a server, and each server told of it
// (review 2026-11-15, item 1). An answer that doesn't come in time (a server still loading its project) is given up on:
// the UI shows the index's name matches meanwhile.

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Connection, ErrorCodes, ResponseError } from '@cerebro-ide/protocol';
import type { FileAsked } from './generate.js';
import { frame, FrameReader } from './framing.js';
import { serverFor, servers, type Embedded, type ServerSpec } from '@cerebro-ide/servers';
import { filesUnder } from './files.js';
import { definitionsOf, type AskDefinitions, type Definition } from './code-vision.js';
import {
  inheritedIn,
  markersOf,
  methodAtPlace,
  methodSubtypesOf,
  subtypesOf,
  supertypesOf,
  typeAtPlace,
  type Ask,
  type DocumentSymbol,
  type Marker,
  type MethodItem,
  type TypeItem,
} from './markers.js';

/** A place in a file, zero-based, its path with `/` on every OS. */
export interface Located {
  path: string;
  line: number;
  column: number;
  /** The symbol declared there, when it's asked: its name and LSP kind, by name. */
  name?: string;
  kind?: (typeof SYMBOL_KINDS)[number];
  /** A usage that writes to it, when usages are asked. */
  write?: true;
}

/** Where a symbol is defined, and the lines of its declaration, zero-based: Quick Definition's. */
export interface Defined extends Located {
  first: number;
  last: number;
}

/** A stretch of a file's text, zero-based, the end after its last character. */
export interface Span {
  from: { line: number; column: number };
  to: { line: number; column: number };
}

/** Where the symbol at the caret is in its file: read, or written (assigned, declared with a value). */
export interface Highlight extends Span {
  write: boolean;
}

/**
 * How bad a problem is, as IntelliJ ranks its highlights: LSP's error, warning, information (a weak
 * warning) and hint (shown only by its tags: unused, deprecated).
 */
export type Severity = 'error' | 'warning' | 'weak' | 'hint';

/** A problem a language server finds in a file: an error, a warning. */
export interface Problem extends Span {
  severity: Severity;
  message: string;
  /** What found it ("ts", "basedpyright") and its name for it, when the server says. */
  source?: string;
  code?: string;
  /** Code that does nothing (an unused variable), or that's deprecated: LSP's tags. */
  unused: boolean;
  deprecated: boolean;
}

/** A change to a file's text: what's between `from` and `to` becomes `text`. */
export interface TextEdit extends Span {
  text: string;
}

/** What Alt+Enter offers at a place, as IntelliJ's context actions: a server's fix, as its edits. */
export interface ContextAction {
  title: string;
  /** LSP's kind of it (`quickfix`, `refactor.extract`...), when the server says. */
  kind?: string;
  edits: TextEdit[];
}

/** LSP's kinds of completion, by number, as its names. */
const COMPLETION_KINDS = [
  'text',
  'method',
  'function',
  'constructor',
  'field',
  'variable',
  'class',
  'interface',
  'module',
  'property',
  'unit',
  'value',
  'enum',
  'keyword',
  'snippet',
  'color',
  'file',
  'reference',
  'folder',
  'enumMember',
  'constant',
  'struct',
  'event',
  'operator',
  'typeParameter',
] as const;

/** What a language server offers to complete at a place. */
export interface Completion {
  label: string;
  /** LSP's kind, by its name (`function`, `property`...). */
  kind?: (typeof COMPLETION_KINDS)[number];
  /** What it is (its type), and where it's from (a module), when the server says. */
  detail?: string;
  description?: string;
  /** How the server ranks it among equally good matches. */
  sortText?: string;
  /**
   * What it puts in place of the word being completed, when not its label: where the server says,
   * or the word.
   */
  edit?: TextEdit;
  insert?: string;
  /** Its text is a snippet, as LSP writes one: places to fill in. */
  snippet?: boolean;
  /** Once it's in, completion is asked for again (a CSS property's values). */
  asksAgain?: boolean;
  /** Other edits it makes (an import). */
  extraEdits?: TextEdit[];
  /** What its comments say, as Markdown, when given with it. */
  documentation?: string;
  /** The server's own item, to ask it for what it gives only then (`CompletionDetails`). */
  resolve?: unknown;
}

/** What a server tells of a completion when asked about it. */
export interface CompletionDetails {
  /** Its other edits (an import). */
  edits: TextEdit[];
  /** What it is, as code, then what its comments say, as Markdown; none where it says neither. */
  documentation?: string;
}

/** What a server offers at a place: all of it, or only what matches so far (asked again as typed). */
export interface Completions {
  incomplete: boolean;
  items: Completion[];
}

/** What a server says of the symbol at a place, as its hover: its definition and documentation. */
export interface Hover {
  /** Markdown. */
  text: string;
}

/** A signature of what's called at a place: its text, and where each parameter is in it. */
export interface Signature {
  label: string;
  parameters: { from: number; to: number }[];
  /** The parameter the place is at, when it's one of them. */
  active?: number;
}

/** What's called at a place: its signatures (an overloaded function's several), one of them active. */
export interface Signatures {
  signatures: Signature[];
  active: number;
}

/** The name at a place that Rename renames: where it is, and what it is. */
export interface Renaming extends Span {
  name: string;
}

/** A file's edits, of several files' (a rename's). */
export interface FileEdits {
  path: string;
  edits: TextEdit[];
}

/** A file as the UI has it, edits and all. */
export interface OpenFile {
  path: string;
  text: string;
}

/** How long a server is kept unused (a claim: long enough to come back to a worktree). */
export const IDLE_AFTER = 10 * 60_000;
/** How long an answer is waited for before the name matches are shown instead. */
export const PATIENCE = 3_000;
/**
 * How long a file's gutter markers are waited for: a question per member, and the files its bases
 * are in read (a claim: long enough for a server still loading its project).
 */
export const MARKERS_PATIENCE = 30_000;
/**
 * How long a file's problems are waited for (a claim: long enough for a server still loading its
 * project; an answer for text since edited is dropped by the UI anyway).
 */
export const PROBLEMS_PATIENCE = 30_000;
/** How long a server is given to stop before it's killed. */
const STOP_WAIT = 2_000;

/** Starts a server's process: what tests replace. */
export type Run = (
  command: string,
  args: string[],
  cwd: string,
  env?: Record<string, string>,
) => ChildProcess;

const runProcess: Run = (command, args, cwd, env) =>
  spawn(command, args, {
    cwd,
    env: env ? { ...process.env, ...env } : process.env,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  });

/**
 * A path as a file URI, a Windows drive spelled as VS Code spells it (`file:///c%3A/...`): so
 * TypeScript's server does, and it compares URIs as text (its highlights are kept only for the URI
 * asked about).
 */
export function uriOf(path: string, platform: NodeJS.Platform = process.platform): string {
  const windows = platform === 'win32';
  return pathToFileURL(path, { windows }).href.replace(
    /^file:\/\/\/([A-Za-z]):/,
    (_, drive: string) => `file:///${drive.toLowerCase()}%3A`,
  );
}

/** A file URI as a path with `/`, a Windows drive in capitals, as git writes them. */
export function pathOf(uri: string, platform: NodeJS.Platform = process.platform): string {
  const path = fileURLToPath(uri, { windows: platform === 'win32' }).replaceAll('\\', '/');
  return path.replace(/^[a-z]:/, (drive) => drive.toUpperCase());
}

interface Range {
  end: { line: number; character: number };
  start: { line: number; character: number };
}
type Location =
  | { uri: string; range: Range }
  | { targetUri: string; targetRange: Range; targetSelectionRange: Range };

/** LSP's locations (or location links) as places. */
export function located(result: unknown, platform: NodeJS.Platform = process.platform): Located[] {
  if (result === null || result === undefined) return [];
  const all = (Array.isArray(result) ? result : [result]) as Location[];
  return all.map((location) => {
    const [uri, range] =
      'targetUri' in location
        ? [location.targetUri, location.targetSelectionRange]
        : [location.uri, location.range];
    return { path: pathOf(uri, platform), line: range.start.line, column: range.start.character };
  });
}

/**
 * LSP's locations (or location links) as places, with their declarations' lines: a link's whole
 * target, a location's own range.
 */
export function defined(result: unknown, platform: NodeJS.Platform = process.platform): Defined[] {
  if (result === null || result === undefined) return [];
  const all = (Array.isArray(result) ? result : [result]) as Location[];
  return all.map((location) => {
    const range = 'targetUri' in location ? location.targetRange : location.range;
    const [place] = located(location, platform) as [Located];
    return { ...place, first: range.start.line, last: range.end.line };
  });
}

/** A server's document highlights: LSP's kind 3 is a write; 1 (text) and 2 (read) are reads. */
export function highlighted(result: unknown): Highlight[] {
  if (!Array.isArray(result)) return [];
  return (result as { range: Range; kind?: number }[]).map(({ range, kind }) => ({
    from: { line: range.start.line, column: range.start.character },
    to: { line: range.end.line, column: range.end.character },
    write: kind === 3,
  }));
}

/**
 * A server's references that are in one file, as highlights. References can't tell a read from a
 * write, but the ones that go without the declaration (`undeclared`) tell where that is, a write.
 */
export function referencesIn(
  path: string,
  result: unknown,
  undeclared: unknown = result,
  platform: NodeJS.Platform = process.platform,
): Highlight[] {
  if (!Array.isArray(result)) return [];
  type Reference = { uri: string; range: Range };
  const keyOf = ({ uri, range }: Reference) => JSON.stringify([uri, range.start]);
  const read = new Set((undeclared as Reference[] | null)?.map(keyOf));
  return (result as Reference[])
    .filter(({ uri }) => pathOf(uri, platform) === path)
    .map((reference) => ({ ...spanOf(reference.range), write: !read.has(keyOf(reference)) }));
}

const SEVERITIES: Readonly<Record<number, Severity>> = {
  1: 'error',
  2: 'warning',
  3: 'weak',
  4: 'hint',
};

/** LSP's diagnostics as problems; none if there are none. One without a severity is an error. */
export function problemsOf(items: unknown): Problem[] {
  if (!Array.isArray(items)) return [];
  return (
    items as {
      range: Range;
      severity?: number;
      message: string;
      source?: string;
      code?: string | number;
      tags?: number[];
    }[]
  ).map(({ range, severity, message, source, code, tags }) => ({
    from: { line: range.start.line, column: range.start.character },
    to: { line: range.end.line, column: range.end.character },
    severity: SEVERITIES[severity ?? 1] ?? 'error',
    message,
    ...(source === undefined ? {} : { source }),
    ...(code === undefined ? {} : { code: String(code) }),
    unused: tags?.includes(1) ?? false,
    deprecated: tags?.includes(2) ?? false,
  }));
}

interface CompletionItem {
  label: string;
  kind?: number;
  detail?: string;
  labelDetails?: { description?: string };
  sortText?: string;
  insertText?: string;
  /** 2 is a snippet's. */
  insertTextFormat?: number;
  command?: { command: string };
  textEdit?: { range: Range; newText: string };
  additionalTextEdits?: { range: Range; newText: string }[];
  /** Plain text, or marked. */
  documentation?: string | { kind: string; value: string };
}

/** A range as a span. */
const spanOf = (range: Range): Span => ({
  from: { line: range.start.line, column: range.start.character },
  to: { line: range.end.line, column: range.end.character },
});

const edited = ({ range, newText }: { range: Range; newText: string }): TextEdit => ({
  ...spanOf(range),
  text: newText,
});

/**
 * A server's completion items as completions. A server that tells more of one when asked about it
 * (TypeScript's its import and documentation, basedpyright its documentation: measured) has the
 * item kept, to ask.
 */
export function completionsOf(result: unknown, resolves: boolean): Completions {
  const list = Array.isArray(result)
    ? { isIncomplete: false, items: result as CompletionItem[] }
    : ((result ?? { isIncomplete: false, items: [] }) as {
        isIncomplete?: boolean;
        items: CompletionItem[];
      });
  return {
    incomplete: list.isIncomplete ?? false,
    items: list.items.map((item) => {
      const { label, kind, detail, labelDetails, sortText, insertText, textEdit } = item;
      const extra = item.additionalTextEdits;
      const name = kind === undefined ? undefined : COMPLETION_KINDS[kind - 1];
      // Text put where the word being completed is: the server's, or the label's.
      const text = textEdit?.newText ?? insertText;
      return {
        label,
        ...(name === undefined ? {} : { kind: name }),
        ...(detail === undefined ? {} : { detail }),
        ...(labelDetails?.description === undefined
          ? {}
          : { description: labelDetails.description }),
        ...(sortText === undefined ? {} : { sortText }),
        ...(textEdit ? { edit: edited(textEdit) } : text === undefined ? {} : { insert: text }),
        ...(item.insertTextFormat === 2 ? { snippet: true } : {}),
        // VS Code's own command, which the CSS server sends any client.
        ...(item.command?.command === 'editor.action.triggerSuggest' ? { asksAgain: true } : {}),
        ...(extra ? { extraEdits: extra.map(edited) } : {}),
        ...(item.documentation ? { documentation: commentsOf(item.documentation) } : {}),
        ...(resolves ? { resolve: item } : {}),
      };
    }),
  };
}

/** A completion's documentation as Markdown. */
const commentsOf = (documentation: string | { kind: string; value: string }) =>
  markdownOf(
    typeof documentation === 'string' ? { kind: 'plaintext', value: documentation } : documentation,
  );

/**
 * What a server answers about a completion. TypeScript's gives its type as `detail`, but for one to
 * import says where from in its place (measured), which the list shows already.
 */
export function completionDetailsOf(item: CompletionItem, languageId: string): CompletionDetails {
  const type = item.detail?.replace(/^(Add|Update) import from .*\s*/, '');
  const documentation = [
    ...(type ? [`\`\`\`${languageId}\n${type}\n\`\`\``] : []),
    ...(item.documentation ? [commentsOf(item.documentation)] : []),
  ].join('\n\n');
  return {
    edits: (item.additionalTextEdits ?? []).map(edited),
    ...(documentation === '' ? {} : { documentation }),
  };
}

type MarkedString = string | { language: string; value: string };

/** Characters Markdown would read as more than text. */
const MARKDOWN = /[\\`*_{}[\]()#+\-.!<>|~&]/g;

/** A hover's contents as Markdown: plain text escaped, code fenced, several parts apart. */
function markdownOf(
  contents: MarkedString | MarkedString[] | { kind: string; value: string },
): string {
  if (Array.isArray(contents)) return contents.map(markdownOf).join('\n\n');
  if (typeof contents === 'string') return contents;
  if ('kind' in contents) {
    return contents.kind === 'markdown' ? contents.value : contents.value.replace(MARKDOWN, '\\$&');
  }
  return `\`\`\`${contents.language}\n${contents.value}\n\`\`\``;
}

/** A server's hover; null for none, or none with anything to say. */
export function hoverOf(result: unknown): Hover | null {
  const hover = result as { contents: Parameters<typeof markdownOf>[0] } | null;
  const text = hover ? markdownOf(hover.contents).trim() : '';
  return text === '' ? null : { text };
}

interface SignatureInformation {
  label: string;
  parameters?: { label: string | [number, number] }[];
  activeParameter?: number | null;
}

/** A server's signature help; null for none. */
export function signaturesOf(result: unknown): Signatures | null {
  const help = result as {
    signatures?: SignatureInformation[];
    activeSignature?: number;
    activeParameter?: number | null;
  } | null;
  if (!help?.signatures?.length) return null;
  const signatures = help.signatures.map(({ label, parameters = [], activeParameter }) => {
    // A parameter given as its text is found in the label, after the one before it.
    let at = label.indexOf('(') + 1;
    const found = parameters.map((parameter) => {
      if (typeof parameter.label !== 'string') {
        const [from, to] = parameter.label;
        return { from, to };
      }
      const from = Math.max(label.indexOf(parameter.label, at), 0);
      at = from + parameter.label.length;
      return { from, to: at };
    });
    // The signature's own, or the help's for all; outside the parameters, none (LSP).
    const active = activeParameter ?? help.activeParameter;
    return {
      label,
      parameters: found,
      ...(typeof active === 'number' && active < found.length ? { active } : {}),
    };
  });
  const active = help.activeSignature ?? 0;
  return { signatures, active: active < signatures.length ? active : 0 };
}

interface CodeAction {
  title: string;
  kind?: string;
  edit?: { changes?: Record<string, { range: Range; newText: string }[]> };
  command?: unknown;
  disabled?: unknown;
}

/**
 * Where the name at a place is that Rename renames, from a server's answer: its range with the name
 * (TypeScript's), or its range alone (basedpyright's, bash-language-server's), the name then read
 * from the text there. None for none, or for a server that leaves it to the client
 * (`defaultBehavior`), which none here does.
 */
export function renamingOf(result: unknown, text: string): Renaming | null {
  const answer = result as { range?: Range; placeholder?: string } | Range | null;
  const range = answer && ('range' in answer ? answer.range : 'start' in answer ? answer : null);
  if (!range) return null;
  const lines = text.split('\n');
  const name =
    (answer as { placeholder?: string }).placeholder ??
    (range.start.line === range.end.line
      ? (lines[range.start.line] ?? '').slice(range.start.character, range.end.character)
      : '');
  return { ...spanOf(range), name };
}

/** LSP's kinds of symbol, by number, as its names. */
const SYMBOL_KINDS = [
  'file',
  'module',
  'namespace',
  'package',
  'class',
  'method',
  'property',
  'field',
  'constructor',
  'enum',
  'interface',
  'function',
  'variable',
  'constant',
  'string',
  'number',
  'boolean',
  'array',
  'object',
  'key',
  'null',
  'enumMember',
  'struct',
  'event',
  'operator',
  'typeParameter',
] as const;

/** A symbol in a file, as File Structure lists it: all of it, where its name is, what's in it. */
export interface FileSymbol extends Span {
  name: string;
  /** LSP's kind, by its name (`class`, `method`...). */
  kind?: (typeof SYMBOL_KINDS)[number];
  /** Where its name starts: where going to it puts the caret. */
  at: { line: number; column: number };
  children: FileSymbol[];
}

/** What a type of a file inherits: where the type's name is, and the members, each in its file. */
export interface Inherited {
  at: { line: number; column: number };
  members: (FileSymbol & { inherited: { path: string; owner: string } })[];
}

/** Flat SymbolInformation, as bash-language-server answers (measured). */
interface SymbolInformation {
  name: string;
  kind: number;
  location: { range: Range };
}

/** A part of a file that folds, as the editor folds it; what it shows folded, if the server says. */
export interface Fold extends Span {
  /** `comment`, `imports`, `region`, or none (LSP's FoldingRangeKind). */
  kind?: string;
  collapsedText?: string;
}

/** What a hint tells: a type, an argument's parameter, or a value (an enum member's). */
export type InlayKind = 'type' | 'parameter' | 'value';

/** A name in a hint's words, from and to, and where what it names is. */
export interface InlayLink {
  from: number;
  to: number;
  at: Located;
}

/** A hint shown in the code: where it goes, and its words, with the spaces around them. */
export interface Inlay {
  line: number;
  column: number;
  text: string;
  kind: InlayKind;
  /** The types and parameters it names; none from a server that doesn't say (basedpyright's). */
  links?: InlayLink[];
}

/** How much of a hint is shown (a claim: most are under 12 characters, a few over 200). */
const INLAY_LIMIT = 40;

/** LSP's InlayHint; one without a kind is an enum member's value (TypeScript's: measured). */
interface InlayHint {
  position: { line: number; character: number };
  label: string | { value: string; location?: Location }[];
  kind?: number;
  paddingLeft?: boolean;
  paddingRight?: boolean;
}

/** A server's inlay hints, as the code would read with them: `name: string`, not `name : string`. */
export function inlaysOf(result: unknown, platform: NodeJS.Platform = process.platform): Inlay[] {
  if (!Array.isArray(result)) return [];
  return (result as InlayHint[]).map(({ position, label, kind, paddingLeft, paddingRight }) => {
    const parts = typeof label === 'string' ? [{ value: label }] : label;
    const all = parts.map(({ value }) => value).join('');
    const cut = all.length > INLAY_LIMIT ? INLAY_LIMIT - 1 : all.length;
    const words = cut < all.length ? `${all.slice(0, cut)}…` : all;
    const before = paddingLeft && !words.startsWith(':') ? ' ' : '';
    const links: InlayLink[] = [];
    let start = 0;
    for (const { value, location } of parts) {
      const end = Math.min(start + value.length, cut);
      const [at] = located(location, platform);
      if (at && start < end)
        links.push({ from: before.length + start, to: before.length + end, at });
      start += value.length;
    }
    return {
      line: position.line,
      column: position.character,
      text: `${before}${words}${paddingRight ? ' ' : ''}`,
      kind: kind === 1 ? 'type' : kind === 2 ? 'parameter' : 'value',
      ...(links.length > 0 && { links }),
    };
  });
}

/** LSP's FoldingRange: a character left out is its line's end. */
interface FoldingRange {
  startLine: number;
  startCharacter?: number;
  endLine: number;
  endCharacter?: number;
  kind?: string;
  collapsedText?: string;
}

/** A server's folding ranges in a file with `text`, each character it leaves out its line's end. */
export function foldsOf(result: unknown, text: string): Fold[] {
  if (!Array.isArray(result)) return [];
  const lines = text.split('\n');
  const end = (line: number) => lines[line]?.length ?? 0;
  return (result as FoldingRange[]).map((r) => ({
    from: { line: r.startLine, column: r.startCharacter ?? end(r.startLine) },
    to: { line: r.endLine, column: r.endCharacter ?? end(r.endLine) },
    ...(r.kind === undefined ? {} : { kind: r.kind }),
    ...(r.collapsedText === undefined ? {} : { collapsedText: r.collapsedText }),
  }));
}

/**
 * A server's symbols, nested: as the server nests them (DocumentSymbol), or, given flat
 * (SymbolInformation), each in the one before it whose range holds it. Its range is then its name's
 * too: SymbolInformation has no other.
 */
export function symbolsOf(result: unknown): DocumentSymbol[] {
  if (!Array.isArray(result)) return [];
  const answer = result as (DocumentSymbol | SymbolInformation)[];
  if (answer.every((s) => 'selectionRange' in s)) return answer;
  const top: DocumentSymbol[] = [];
  const open: DocumentSymbol[] = [];
  const before = (a: Range['start'], b: Range['start']) =>
    a.line < b.line || (a.line === b.line && a.character <= b.character);
  for (const s of answer as SymbolInformation[]) {
    const { range } = s.location;
    const symbol: DocumentSymbol = {
      name: s.name,
      kind: s.kind,
      range,
      selectionRange: range,
      children: [],
    };
    while (open.length) {
      const last = open[open.length - 1] as DocumentSymbol;
      if (before(last.range.start, range.start) && before(range.end, last.range.end)) break;
      open.pop();
    }
    const parent = open[open.length - 1];
    (parent ? (parent.children as DocumentSymbol[]) : top).push(symbol);
    open.push(symbol);
  }
  return top;
}

/** A file's symbols as File Structure lists them. */
export function structureOf(symbols: readonly DocumentSymbol[]): FileSymbol[] {
  return symbols.map((s) => {
    const kind = SYMBOL_KINDS[s.kind - 1];
    return {
      name: s.name,
      ...(kind === undefined ? {} : { kind }),
      ...spanOf(s.range),
      at: { line: s.selectionRange.start.line, column: s.selectionRange.start.character },
      children: structureOf(s.children ?? []),
    };
  });
}

/** The symbol, among a file's and theirs, whose name starts at a place, and the one it's in. */
function declaredAt(
  symbols: readonly FileSymbol[],
  place: Located,
  within?: FileSymbol,
): { symbol: FileSymbol; within: FileSymbol | undefined } | undefined {
  for (const symbol of symbols) {
    if (symbol.at.line === place.line && symbol.at.column === place.column) {
      return { symbol, within };
    }
    const inner = declaredAt(symbol.children, place, symbol);
    if (inner) return inner;
  }
  return undefined;
}

/** What's a member of the symbol it's in: a class's, or an object's. */
const MEMBER_KINDS: readonly unknown[] = ['method', 'property', 'field'];

/** A function or method in a call hierarchy (LSP's `CallHierarchyItem`), and where it calls. */
export interface Call {
  name: string;
  /** What the server adds to the name: TypeScript's, the file or class it's in. */
  detail?: string;
  kind?: (typeof SYMBOL_KINDS)[number];
  path: string;
  /** Where its name starts. */
  at: { line: number; column: number };
  /**
   * Where it's called: a caller's, in its own file, where it calls the one it's under; a callee's,
   * in the file of the one it's under, where that calls it. None for the one asked about.
   */
  calls: { line: number; column: number }[];
  /** The server's item, given back to ask for its callers or callees. */
  item: unknown;
}

interface CallItem {
  name: string;
  detail?: string;
  kind: number;
  uri: string;
  selectionRange: Range;
}

/** LSP's call hierarchy items as calls, with where each is called (incoming and outgoing calls'). */
export function callsOf(result: unknown, platform: NodeJS.Platform = process.platform): Call[] {
  if (!Array.isArray(result)) return [];
  type Entry =
    CallItem | { from: CallItem; fromRanges: Range[] } | { to: CallItem; fromRanges: Range[] };
  return (result as Entry[]).map((entry) => {
    const [item, ranges] =
      'from' in entry
        ? [entry.from, entry.fromRanges]
        : 'to' in entry
          ? [entry.to, entry.fromRanges]
          : [entry, []];
    const kind = SYMBOL_KINDS[item.kind - 1];
    return {
      name: item.name,
      ...(item.detail ? { detail: item.detail } : {}),
      ...(kind === undefined ? {} : { kind }),
      path: pathOf(item.uri, platform),
      at: { line: item.selectionRange.start.line, column: item.selectionRange.start.character },
      calls: ranges.map((r) => ({ line: r.start.line, column: r.start.character })),
      item,
    };
  });
}

/** Which files a server wants to be told of before they're renamed (LSP's file operation filters). */
export interface FileFilter {
  scheme?: string;
  pattern: { glob: string; matches?: 'file' | 'folder'; options?: { ignoreCase?: boolean } };
}

/** Whether a file or folder at `path` is one `filters` name. */
export function filtered(filters: readonly FileFilter[], path: string, folder: boolean): boolean {
  const slashed = path.replaceAll('\\', '/');
  return filters.some(({ scheme, pattern }) => {
    if (scheme !== undefined && scheme !== 'file') return false;
    if (pattern.matches === (folder ? 'file' : 'folder')) return false;
    return pattern.options?.ignoreCase
      ? posix.matchesGlob(slashed.toLowerCase(), pattern.glob.toLowerCase())
      : posix.matchesGlob(slashed, pattern.glob);
  });
}

/** A file renamed: where it was, and where it goes. */
export interface Renamed {
  from: string;
  to: string;
}

/**
 * A server's edits to files, as a map of files to edits or as edits per version of a file
 * (basedpyright sends these unasked, measured). Null for one that also makes, moves or deletes
 * files: Rename doesn't do part of it.
 */
export function fileEditsOf(
  result: unknown,
  platform: NodeJS.Platform = process.platform,
): FileEdits[] | null {
  const edit = result as {
    changes?: Record<string, { range: Range; newText: string }[]>;
    documentChanges?: (
      | { textDocument: { uri: string }; edits: { range: Range; newText: string }[] }
      | { kind: string }
    )[];
  } | null;
  if (!edit) return null;
  if (edit.documentChanges) {
    const files: FileEdits[] = [];
    for (const change of edit.documentChanges) {
      if (!('edits' in change)) return null;
      files.push({
        path: pathOf(change.textDocument.uri, platform),
        edits: change.edits.map(edited),
      });
    }
    return files;
  }
  return Object.entries(edit.changes ?? {}).map(([uri, edits]) => ({
    path: pathOf(uri, platform),
    edits: edits.map(edited),
  }));
}

/**
 * A server's code actions as context actions: those made by edits to the file asked about alone.
 * Left out: commands, which have the server make the change (neither TypeScript's server nor
 * basedpyright gave one, measured), actions it says are disabled, and edits to other files.
 */
export function actionsOf(
  path: string,
  result: unknown,
  platform: NodeJS.Platform = process.platform,
): ContextAction[] {
  if (!Array.isArray(result)) return [];
  return (result as CodeAction[]).flatMap(({ title, kind, edit, command, disabled }) => {
    const changes = Object.entries(edit?.changes ?? {});
    if (command !== undefined || disabled !== undefined || changes.length === 0) return [];
    if (changes.some(([uri]) => pathOf(uri, platform) !== path)) return [];
    const edits = changes.flatMap(([, list]) => list.map(edited));
    return [{ title, ...(kind === undefined ? {} : { kind }), edits }];
  });
}

/** Whether a place is in a range, its ends included. */
function contains(range: Range, at: Located): boolean {
  const from = (end: { line: number; character: number }) =>
    end.line - at.line || end.character - at.column;
  return from(range.start) <= 0 && from(range.end) >= 0;
}

/** The kinds of action asked for: LSP's own. */
const KINDS = [
  '',
  'quickfix',
  'refactor',
  'refactor.extract',
  'refactor.inline',
  'refactor.rewrite',
  'source',
  'source.organizeImports',
  'source.fixAll',
];

/** Why a server won't do what it was asked, as it says; anything else is thrown again. */
function refusal(error: unknown): { refused: string } {
  // A server that's gone refuses nothing.
  if (error instanceof ResponseError && error.code !== ErrorCodes.ConnectionClosed) {
    return { refused: error.message };
  }
  throw error;
}

/** How a file is formatted: LSP's FormattingOptions, the editor's. */
export interface FormatOptions {
  tabSize: number;
  insertSpaces: boolean;
}

/** Why a file isn't formatted, by a server that doesn't format (Claude's words, open to change). */
export const NO_FORMATTING = 'Its language server doesn’t format it.';
/** Why a selection isn't, by one that formats only whole files. */
export const NO_RANGE_FORMATTING =
  'Its language server formats only whole files: select nothing to format all of it.';

/** One server's process, for one worktree. */
/** A file created, changed or deleted on disk. */
export interface FileChange {
  path: string;
  type: 'created' | 'changed' | 'deleted';
}

/** LSP's `FileChangeType`. */
const CHANGE_TYPES = { created: 1, changed: 2, deleted: 3 } as const;

/** How long changes are gathered before servers are told: an agent's edits come in bursts. */
export const CHANGES_AFTER = 50;

/**
 * Watches a worktree's files, `listener` given each path changed, relative, and how; a path may be
 * missing where the OS doesn't say (Node's `watch`).
 */
export type Watch = (
  root: string,
  listener: (event: 'rename' | 'change', name: string | null) => void,
) => Pick<FSWatcher, 'close'>;

// Node's recursive watch: on Linux it walks the tree itself, ignored folders too (it has no
// option to skip them). Measured 2026-11-15, Node 24: ready in 130 ms over 2,906 folders, 0.9 s and
// about 117 MB over 52,051.
export const watchTree: Watch = (root, listener) => {
  const watcher = watch(root, { recursive: true }, listener);
  // A folder that can't be watched further (gone, or out of watches) leaves servers as they were.
  watcher.on('error', () => undefined);
  return watcher;
};

/** Whether a changed path, relative to its worktree, is git's own. */
const isGits = (name: string) => name === '.git' || name.startsWith('.git/');

export class LanguageServer {
  /** Resolves once the server has answered `initialize`. */
  readonly ready: Promise<void>;
  readonly #connection: Connection;
  readonly #process: ChildProcess;
  /** The files it has open, by URI: their version and text. */
  readonly #documents = new Map<string, { version: number; text: string }>();
  /** The diagnostics it last sent of each file, unasked, and for which of its versions. */
  readonly #pushed = new Map<string, { version: number; diagnostics: unknown[] }>();
  /** Who waits for a file's problems to be sent. */
  readonly #waiting = new Map<string, Set<() => void>>();
  /** The changes on disk of files whose problems are waited for, told of once they're sent. */
  readonly #held = new Map<string, FileChange>();
  /** Whether it answers when asked for a file's problems; if not, it sends them as they change. */
  #pulls = false;
  /** Whether it tells more of a completion when asked about it (`CompletionDetails`). */
  #resolves = false;
  /** Whether it formats a file, and a part of one. */
  #formats = false;
  #formatsRanges = false;
  /** Whether it says where a file folds. */
  #folds = false;
  /** Whether it gives inlay hints. */
  #hints = false;
  /** The files it wants to be told of before they're renamed, to change what refers to them. */
  #renames: readonly FileFilter[] = [];
  #exited = false;
  readonly #spec: ServerSpec;

  constructor(spec: ServerSpec, root: string, onExit: () => void, run: Run = runProcess) {
    this.#spec = spec;
    const { command, args, env } = spec.command();
    this.#process = run(command, args, root, env);
    const stdin = this.#process.stdin;
    // Writing to a server that's gone fails here; its exit is handled below.
    stdin?.on('error', () => undefined);
    this.#connection = new Connection((message) => {
      stdin?.write(frame(message));
    });
    const reader = new FrameReader((message) => {
      this.#connection.receive(message);
    });
    this.#process.stdout?.on('data', (chunk: Buffer) => {
      reader.push(chunk);
    });
    const exited = () => {
      if (this.#exited) return;
      this.#exited = true;
      this.#connection.close();
      onExit();
    };
    this.#process.on('exit', exited);
    this.#process.on('error', exited);
    // What servers ask of their client: settings (its spec's), and leave to register and report.
    this.#connection.onRequest('workspace/configuration', (params) =>
      ((params as { items?: { section?: string }[] } | null)?.items ?? []).map(
        ({ section }) => (section === undefined ? undefined : spec.settings?.[section]) ?? null,
      ),
    );
    for (const method of ['client/registerCapability', 'window/workDoneProgress/create']) {
      this.#connection.onRequest(method, () => null);
    }
    // Problems sent unasked: for the version given, or the file's latest if none is.
    this.#connection.onNotification('textDocument/publishDiagnostics', (params) => {
      const { uri, version, diagnostics } = params as {
        uri: string;
        version?: number;
        diagnostics: unknown[];
      };
      const latest = this.#documents.get(uri)?.version ?? 0;
      this.#pushed.set(uri, { version: version ?? latest, diagnostics });
      for (const wake of this.#waiting.get(uri) ?? []) wake();
      const held = this.#held.get(uri);
      if (!held || this.#waiting.has(uri)) return;
      this.#held.delete(uri);
      // After what's asked next with them: a fix for one of them.
      setImmediate(() => {
        this.changed([held]);
      });
    });
    const folders = [{ uri: uriOf(root), name: root.slice(root.lastIndexOf('/') + 1) }];
    this.#connection.onRequest('workspace/workspaceFolders', () => folders);
    // A server that says when it's read the project is ready then; others once initialized.
    const { readyWhen } = spec;
    const loaded = readyWhen
      ? new Promise<void>((resolve) => {
          this.#connection.onNotification('window/logMessage', (params) => {
            const message = (params as { message?: unknown } | null)?.message;
            if (typeof message === 'string' && readyWhen.test(message)) resolve();
          });
        })
      : undefined;
    this.ready = this.#connection
      .request('initialize', {
        processId: process.pid,
        rootUri: uriOf(root),
        workspaceFolders: folders,
        capabilities: {
          textDocument: {
            synchronization: { didSave: false },
            definition: { linkSupport: true },
            references: {},
            documentHighlight: {},
            formatting: {},
            rangeFormatting: {},
            // Characters too, not lines only: TypeScript's then fold from a block's brace.
            foldingRange: {
              foldingRangeKind: { valueSet: ['comment', 'imports', 'region'] },
              foldingRange: { collapsedText: true },
            },
            inlayHint: {},
            // Markdown first: the servers' definitions as code, their documentation's links.
            hover: { contentFormat: ['markdown', 'plaintext'] },
            // Parameters as where they are in the signature; the active one per signature.
            signatureHelp: {
              signatureInformation: {
                parameterInformation: { labelOffsetSupport: true },
                activeParameterSupport: true,
              },
            },
            documentSymbol: { hierarchicalDocumentSymbolSupport: true },
            // Where a rename would go, asked before it's typed.
            rename: { prepareSupport: true },
            implementation: { linkSupport: true },
            typeDefinition: { linkSupport: true },
            callHierarchy: {},
            publishDiagnostics: { versionSupport: true, tagSupport: { valueSet: [1, 2] } },
            // Actions as edits, not commands: without it, a server may give only commands (LSP).
            codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: KINDS } } },
            // A module after the label, as IntelliJ shows one.
            completion: {
              completionItem: {
                snippetSupport: true,
                labelDetailsSupport: true,
                documentationFormat: ['markdown', 'plaintext'],
              },
            },
            // Not registered as the server goes: basedpyright then exits (measured, 1.40.2). The
            // tags here too, or TypeScript's answers leave them out (measured).
            diagnostic: { dynamicRegistration: false, tagSupport: { valueSet: [1, 2] } },
          },
          workspace: {
            configuration: true,
            workspaceFolders: true,
            workspaceEdit: { documentChanges: true },
            fileOperations: { willRename: true },
          },
        },
      })
      .then((result) => {
        const capabilities = (
          result as {
            capabilities?: {
              diagnosticProvider?: unknown;
              completionProvider?: { resolveProvider?: boolean };
              documentFormattingProvider?: unknown;
              documentRangeFormattingProvider?: unknown;
              foldingRangeProvider?: unknown;
              inlayHintProvider?: unknown;
              workspace?: { fileOperations?: { willRename?: { filters: FileFilter[] } } };
            };
          } | null
        )?.capabilities;
        this.#pulls = capabilities?.diagnosticProvider !== undefined;
        this.#resolves = capabilities?.completionProvider?.resolveProvider === true;
        // `true`, or its options.
        this.#formats = Boolean(capabilities?.documentFormattingProvider);
        this.#formatsRanges = Boolean(capabilities?.documentRangeFormattingProvider);
        this.#folds = Boolean(capabilities?.foldingRangeProvider);
        this.#hints = Boolean(capabilities?.inlayHintProvider);
        this.#renames = capabilities?.workspace?.fileOperations?.willRename?.filters ?? [];
        this.#connection.notify('initialized', {});
        return loaded;
      });
    // A server that fails to start exits, and is forgotten then: no one need wait on it.
    this.ready.catch(() => undefined);
  }

  get exited(): boolean {
    return this.#exited;
  }

  /** A file open in the server, with the text it has; undefined when it isn't open. */
  opened(path: string): OpenFile | undefined {
    const open = this.#documents.get(uriOf(path));
    return open && { path, text: open.text };
  }

  /**
   * Tells the server of files changed on disk (`workspace/didChangeWatchedFiles`, which TypeScript's
   * takes undeclared: measured). One it has open is closed first (`didClose`), so it reads the
   * disk: an open file's text is the client's to give, and the server stops reading it (LSP). A
   * file with unsaved edits is sent again with the next question about it. One whose problems are
   * waited for is left open until they're sent, then told of: closed, it'd have none sent (measured:
   * bash-language-server's, a script saved within the half second shellcheck takes).
   */
  changed(all: readonly FileChange[]): void {
    void this.ready.then(
      // A server gone meanwhile is told nothing: its connection is closed.
      () => {
        const changes = all.filter((change) => {
          const uri = uriOf(change.path);
          const waited = this.#documents.has(uri) && this.#waiting.has(uri);
          if (waited) this.#held.set(uri, change);
          return !waited;
        });
        if (changes.length === 0) return;
        for (const { path } of changes) this.#close(uriOf(path));
        this.#connection.notify('workspace/didChangeWatchedFiles', {
          changes: changes.map(({ path, type }) => ({
            uri: uriOf(path),
            type: CHANGE_TYPES[type],
          })),
        });
      },
      () => undefined,
    );
  }

  /** Closes a file in the server, if it's open there. */
  #close(uri: string): void {
    if (!this.#documents.delete(uri)) return;
    this.#pushed.delete(uri);
    this.#connection.notify('textDocument/didClose', { textDocument: { uri } });
  }

  /** Opens a file in the server, or gives it the file's text as it is now. */
  sync(file: OpenFile, languageId: string): void {
    const uri = uriOf(file.path);
    const open = this.#documents.get(uri);
    if (!open) {
      this.#documents.set(uri, { version: 1, text: file.text });
      this.#connection.notify('textDocument/didOpen', {
        textDocument: { uri, languageId, version: 1, text: file.text },
      });
    } else if (open.text !== file.text) {
      open.version++;
      open.text = file.text;
      this.#connection.notify('textDocument/didChange', {
        textDocument: { uri, version: open.version },
        contentChanges: [{ text: file.text }],
      });
    }
  }

  /** Where the symbol at a place in a file is defined. */
  async definitions(file: OpenFile, languageId: string, at: Located): Promise<Located[]> {
    const found = located(await this.#ask('textDocument/definition', file, languageId, at));
    return found.length > 1 ? this.named(found, languageId) : found;
  }

  /**
   * Places with the symbol declared at each, from its file's symbols, so a list of them tells them
   * apart: a class's and its constructor's, which TypeScript's server gives for `new A()`
   * (measured, 7.0.2). With `owners`, a member's is the class (or object) it's in: the members that
   * implement one are all named as it is. One whose file can't be read is left as it is.
   */
  async named(places: readonly Located[], languageId: string, owners = false): Promise<Located[]> {
    const symbols = new Map<string, FileSymbol[]>();
    for (const path of new Set(places.map((place) => place.path))) {
      const text = this.opened(path)?.text ?? (await readFile(path, 'utf8').catch(() => undefined));
      if (text === undefined) continue;
      const language = this.#spec.languageOf(path) ?? languageId;
      symbols.set(path, structureOf(await this.symbols({ path, text }, language)));
    }
    return places.map((place) => {
      const found = declaredAt(symbols.get(place.path) ?? [], place);
      const member = owners && MEMBER_KINDS.includes(found?.symbol.kind);
      const symbol = (member ? found?.within : undefined) ?? found?.symbol;
      return symbol
        ? { ...place, name: symbol.name, ...(symbol.kind ? { kind: symbol.kind } : {}) }
        : place;
    });
  }

  /** Where the symbol at a place in a file is defined, with its declarations' lines. */
  async definitionSpans(file: OpenFile, languageId: string, at: Located): Promise<Defined[]> {
    return defined(await this.#ask('textDocument/definition', file, languageId, at));
  }

  /** Where the symbol at a place in a file is used, its declaration left out, as IntelliJ's. */
  async usages(file: OpenFile, languageId: string, at: Located): Promise<Located[]> {
    return located(
      await this.#ask('textDocument/references', file, languageId, at, {
        context: { includeDeclaration: false },
      }),
    );
  }

  /**
   * A symbol's usages, those that write to it saying so, as each file's highlights do: references
   * can't tell. Measured: 25 ms for 41 files. One whose file can't be read is left as it is.
   */
  async withWrites(usages: readonly Located[], languageId: string): Promise<Located[]> {
    const first = new Map<string, Located>();
    for (const usage of usages) if (!first.has(usage.path)) first.set(usage.path, usage);
    const writes = new Set<string>();
    const key = (path: string, at: Omit<Located, 'path'>) =>
      JSON.stringify([path, at.line, at.column]);
    await Promise.all(
      [...first].map(async ([path, usage]) => {
        const text =
          this.opened(path)?.text ?? (await readFile(path, 'utf8').catch(() => undefined));
        if (text === undefined) return;
        const language = this.#spec.languageOf(path) ?? languageId;
        for (const { from, write } of await this.highlights({ path, text }, language, usage)) {
          if (write) writes.add(key(path, from));
        }
      }),
    );
    return usages.map((usage) =>
      writes.has(key(usage.path, usage)) ? { ...usage, write: true } : usage,
    );
  }

  /** Where the symbol at a place in a file is, in that file: its usages, as IntelliJ highlights. */
  async highlights(file: OpenFile, languageId: string, at: Located): Promise<Highlight[]> {
    const found = highlighted(
      await this.#ask('textDocument/documentHighlight', file, languageId, at),
    );
    if (found.length > 0) return found;
    // TypeScript 7 has none for a name reached through a module's exports, though it finds its
    // references (measured: eslint-plugin-react-hooks' `configs`, from an eslint.config.js).
    const [all, undeclared] = await Promise.all(
      [true, false].map((includeDeclaration) =>
        this.#ask('textDocument/references', file, languageId, at, {
          context: { includeDeclaration },
        }),
      ),
    );
    return referencesIn(file.path, all, undeclared);
  }

  /** What the server says of the symbol at a place: its definition and documentation. */
  async hover(file: OpenFile, languageId: string, at: Located): Promise<Hover | null> {
    return hoverOf(await this.#ask('textDocument/hover', file, languageId, at));
  }

  /** What's called at a place in a file: its signatures, and the parameter the place is at. */
  async signatures(file: OpenFile, languageId: string, at: Located): Promise<Signatures | null> {
    return signaturesOf(await this.#ask('textDocument/signatureHelp', file, languageId, at));
  }

  /**
   * The name at a place that Rename renames; none where there's none, or why it can't be renamed
   * (TypeScript's "You cannot rename this element.").
   */
  async renaming(
    file: OpenFile,
    languageId: string,
    at: Located,
  ): Promise<Renaming | { refused: string } | null> {
    try {
      return renamingOf(
        await this.#ask('textDocument/prepareRename', file, languageId, at),
        file.text,
      );
    } catch (error) {
      return refusal(error);
    }
  }

  /** The edits that rename the name at a place, in every file it's in; none if it can't be. */
  async rename(
    file: OpenFile,
    languageId: string,
    at: Located,
    name: string,
  ): Promise<FileEdits[] | { refused: string } | null> {
    try {
      return fileEditsOf(
        await this.#ask('textDocument/rename', file, languageId, at, { newName: name }),
      );
    } catch (error) {
      return refusal(error);
    }
  }

  /**
   * The edits that change what refers to files as they're renamed, each `from` to its `to` (their
   * imports, from TypeScript's server), in one question; none from a server told of none of them.
   */
  async willRename(files: readonly Renamed[]): Promise<FileEdits[] | null> {
    await this.ready;
    const told = files.filter((file) => filtered(this.#renames, file.from, false));
    if (told.length === 0) return null;
    return fileEditsOf(
      await this.#connection.request('workspace/willRenameFiles', {
        files: told.map((file) => ({ oldUri: uriOf(file.from), newUri: uriOf(file.to) })),
      }),
    );
  }

  /**
   * The edits that format a file, or the part of it from `from` to `to`; why not, from a server
   * that doesn't (basedpyright, measured) or formats only whole files.
   */
  async format(
    file: OpenFile,
    languageId: string,
    options: FormatOptions,
    range?: Span,
  ): Promise<TextEdit[] | { refused: string }> {
    await this.ready;
    if (!this.#formats) return { refused: NO_FORMATTING };
    if (range && !this.#formatsRanges) return { refused: NO_RANGE_FORMATTING };
    this.sync(file, languageId);
    const position = (place: { line: number; column: number }) => ({
      line: place.line,
      character: place.column,
    });
    try {
      const answer = await this.#connection.request(
        range ? 'textDocument/rangeFormatting' : 'textDocument/formatting',
        {
          textDocument: { uri: uriOf(file.path) },
          options,
          ...(range ? { range: { start: position(range.from), end: position(range.to) } } : {}),
        },
      );
      return ((answer ?? []) as { range: Range; newText: string }[]).map(edited);
    } catch (error) {
      return refusal(error);
    }
  }

  /** Where a file folds; null from a server that doesn't say (basedpyright, bash's: measured). */
  async folds(file: OpenFile, languageId: string): Promise<Fold[] | null> {
    await this.ready;
    if (!this.#folds) return null;
    this.sync(file, languageId);
    const answer = await this.#connection.request('textDocument/foldingRange', {
      textDocument: { uri: uriOf(file.path) },
    });
    return foldsOf(answer, file.text);
  }

  /** The hints for a whole file; null from a server that gives none. */
  async inlays(file: OpenFile, languageId: string): Promise<Inlay[] | null> {
    await this.ready;
    if (!this.#hints) return null;
    this.sync(file, languageId);
    const lines = file.text.split('\n');
    const answer = await this.#connection.request('textDocument/inlayHint', {
      textDocument: { uri: uriOf(file.path) },
      range: {
        start: { line: 0, character: 0 },
        end: { line: lines.length - 1, character: (lines.at(-1) as string).length },
      },
    });
    return inlaysOf(answer);
  }

  /** What a symbol at a place in a file is implemented or overridden by. */
  async implementations(file: OpenFile, languageId: string, at: Located): Promise<Located[]> {
    return located(await this.#ask('textDocument/implementation', file, languageId, at));
  }

  /** Where the type of the symbol at a place in a file is defined. */
  async typeDefinitions(file: OpenFile, languageId: string, at: Located): Promise<Located[]> {
    return located(await this.#ask('textDocument/typeDefinition', file, languageId, at));
  }

  /** A file's symbols, nested: its types, and their members in them. */
  async symbols(file: OpenFile, languageId: string): Promise<DocumentSymbol[]> {
    await this.ready;
    this.sync(file, languageId);
    const answer = await this.#connection.request('textDocument/documentSymbol', {
      textDocument: { uri: uriOf(file.path) },
    });
    return symbolsOf(answer);
  }

  /** What it offers to complete at a place in a file, asked as invoked: after a `.` too (measured). */
  async completions(file: OpenFile, languageId: string, at: Located): Promise<Completions> {
    return completionsOf(
      await this.#ask('textDocument/completion', file, languageId, at, {
        context: { triggerKind: 1 },
      }),
      this.#resolves,
    );
  }

  /** What's at a place, as a call hierarchy's root: the function or method there. */
  async prepareCalls(file: OpenFile, languageId: string, at: Located): Promise<Call[]> {
    return callsOf(await this.#ask('textDocument/prepareCallHierarchy', file, languageId, at));
  }

  /** What calls an item of a call hierarchy, and where. */
  async incomingCalls(item: unknown): Promise<Call[]> {
    await this.ready;
    return callsOf(await this.#connection.request('callHierarchy/incomingCalls', { item }));
  }

  /** What an item of a call hierarchy calls, and where it calls each. */
  async outgoingCalls(item: unknown): Promise<Call[]> {
    await this.ready;
    return callsOf(await this.#connection.request('callHierarchy/outgoingCalls', { item }));
  }

  /** What it tells of a completion when asked about the item: other edits, its documentation. */
  async completionDetails(item: unknown, languageId: string): Promise<CompletionDetails> {
    await this.ready;
    const answer = await this.#connection.request('completionItem/resolve', item);
    return completionDetailsOf(answer as CompletionItem, languageId);
  }

  /**
   * A file's problems, as it is now. Asked `once`, of one of many files, it's closed again after
   * unless it was open: left open, a project's 865 files took TypeScript's server 1.7 GB, against
   * 0.4 GB (measured, this repository's, 7 to 10 s either way).
   */
  async problems(file: OpenFile, languageId: string, once = false): Promise<Problem[]> {
    const uri = uriOf(file.path);
    const open = this.#documents.has(uri);
    const found = problemsOf(await this.#diagnostics(file, languageId));
    if (once && !open && !this.#waiting.has(uri)) this.#close(uri);
    return found;
  }

  /**
   * What Alt+Enter offers at a place in a file: the server's fixes for the problems there, and its
   * other actions. TypeScript's server offers fixes only for the diagnostics it's given (measured).
   */
  async contextActions(file: OpenFile, languageId: string, at: Located): Promise<ContextAction[]> {
    const there = (await this.#diagnostics(file, languageId)).filter((d) =>
      contains((d as { range: Range }).range, at),
    );
    const place = { line: at.line, character: at.column };
    const answer = await this.#connection.request('textDocument/codeAction', {
      textDocument: { uri: uriOf(file.path) },
      range: { start: place, end: place },
      // Invoked, as by Alt+Enter.
      context: { diagnostics: there, triggerKind: 1 },
    });
    return actionsOf(file.path, answer);
  }

  /**
   * The edits that organize a file's imports, as IntelliJ's Optimize Imports: the server's
   * `source.organizeImports` action for the whole file; none where it offers none.
   */
  async organizeImports(file: OpenFile, languageId: string): Promise<TextEdit[]> {
    await this.ready;
    this.sync(file, languageId);
    const lines = file.text.split('\n');
    const answer = await this.#connection.request('textDocument/codeAction', {
      textDocument: { uri: uriOf(file.path) },
      range: {
        start: { line: 0, character: 0 },
        end: { line: lines.length - 1, character: (lines.at(-1) as string).length },
      },
      context: { diagnostics: [], only: ['source.organizeImports'], triggerKind: 1 },
    });
    return actionsOf(file.path, answer)[0]?.edits ?? [];
  }

  /**
   * Asks of a file with texts that may not be the file's (Generate, smart completion); `done` gives the
   * server the file's own again.
   */
  trying(file: OpenFile, languageId: string): FileAsked & { done: () => void } {
    const { path } = file;
    const uri = uriOf(path);
    const request = (method: string, params: object) => this.#connection.request(method, params);
    return {
      path,
      text: file.text,
      typed: languageId.startsWith('typescript'),
      at: (method, text, at, more) =>
        this.#ask(method, { path, text }, languageId, { path, ...at }, { ...more }),
      resolve: (item) => request('completionItem/resolve', item as object),
      symbols: (text) => this.symbols({ path, text }, languageId),
      declaring: async (at) => {
        const from = pathOf(at);
        const text = this.opened(from)?.text ?? (await readFile(from, 'utf8').catch(() => null));
        if (text === null) return undefined;
        // Not opened for it: the server reads it itself.
        const answer = await request('textDocument/documentSymbol', { textDocument: { uri: at } });
        return { text, symbols: symbolsOf(answer) };
      },
      diagnostics: (text) => this.#diagnostics({ path, text }, languageId),
      fixes: async (text, diagnostic) => {
        this.sync({ path, text }, languageId);
        const { range } = diagnostic as { range: Range };
        const answer = await request('textDocument/codeAction', {
          textDocument: { uri },
          range,
          context: { diagnostics: [diagnostic], triggerKind: 1 },
        });
        return actionsOf(path, answer);
      },
      done: () => {
        this.sync(file, languageId);
      },
    };
  }

  /**
   * A file's diagnostics, as it is now and as the server gave them: asked for, of a server that
   * answers (TypeScript's), or as the server sends them for this version of it (basedpyright's,
   * bash-language-server's).
   */
  async #diagnostics(file: OpenFile, languageId: string): Promise<unknown[]> {
    await this.ready;
    this.sync(file, languageId);
    const uri = uriOf(file.path);
    if (this.#pulls) {
      // A full report, with its items: no earlier one is named, to answer as unchanged (LSP).
      const answer = (await this.#connection.request('textDocument/diagnostic', {
        textDocument: { uri },
      })) as { items: unknown[] };
      return answer.items;
    }
    const version = (this.#documents.get(uri) as { version: number }).version;
    const sent = () => {
      const pushed = this.#pushed.get(uri);
      return pushed && pushed.version >= version ? pushed.diagnostics : undefined;
    };
    return (
      sent() ??
      new Promise<unknown[]>((resolve) => {
        const waiting = this.#waiting.get(uri) ?? new Set();
        this.#waiting.set(uri, waiting);
        const wake = () => {
          const diagnostics = sent();
          if (!diagnostics) return;
          waiting.delete(wake);
          if (waiting.size === 0) this.#waiting.delete(uri);
          resolve(diagnostics);
        };
        waiting.add(wake);
      })
    );
  }

  /** Asks it to stop, and kills it if it doesn't; resolves once its process has exited. */
  async stop(): Promise<void> {
    if (this.#exited) return;
    const gone = new Promise((resolve) => this.#process.once('exit', resolve));
    const kill = setTimeout(() => this.#process.kill(), STOP_WAIT);
    try {
      await this.#connection.request('shutdown');
      this.#connection.notify('exit');
    } catch {
      this.#process.kill();
    }
    await gone;
    clearTimeout(kill);
  }

  async #ask(
    method: string,
    file: OpenFile,
    languageId: string,
    at: Located,
    extra: Record<string, unknown> = {},
  ): Promise<unknown> {
    await this.ready;
    this.sync(file, languageId);
    return this.#connection.request(method, {
      textDocument: { uri: uriOf(file.path) },
      position: { line: at.line, character: at.column },
      ...extra,
    });
  }
}

/** Resolves with what `promise` does, or with `undefined` after `ms`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      resolve(undefined);
    }, ms);
  });
  return Promise.race([promise, late]).finally(() => {
    clearTimeout(timer);
  });
}

/**
 * Whether one of `names` is in a file's folder or one above it, up to the worktree's (or, of a file
 * outside it, about as far up).
 */
function inProject(worktree: string, path: string, names: readonly string[] | undefined): boolean {
  if (!names) return true;
  for (let folder = path.slice(0, path.lastIndexOf('/')); ;) {
    if (names.some((name) => existsSync(`${folder}/${name}`))) return true;
    if (folder.length <= worktree.length) return false;
    folder = folder.slice(0, folder.lastIndexOf('/'));
  }
}

/** Whether two edits are of the same part of a file. */
const samePlace = (a: FileEdits['edits'][number], b: FileEdits['edits'][number]) =>
  a.from.line === b.from.line &&
  a.from.column === b.from.column &&
  a.to.line === b.to.line &&
  a.to.column === b.to.column;

/** The servers running, one per worktree and server, started as they're needed. */
export class LanguageServers {
  readonly #running = new Map<
    string,
    { server: LanguageServer; idle: ReturnType<typeof setTimeout> }
  >();
  /** A watcher per worktree with a server, and the changes it has gathered, by path. */
  readonly #watching = new Map<
    string,
    {
      watcher: Pick<FSWatcher, 'close'>;
      pending: Map<string, boolean>;
      timer: ReturnType<typeof setTimeout> | undefined;
    }
  >();

  /** Called once a worktree's servers have been told of files changed: they may answer anew. */
  told: ((worktree: string) => void) | undefined;

  constructor(
    private readonly specs: readonly ServerSpec[] = servers(),
    private readonly options: {
      run?: Run;
      idleAfter?: number;
      patience?: number;
      markersPatience?: number;
      problemsPatience?: number;
      watch?: Watch;
      changesAfter?: number;
    } = {},
  ) {}

  /** How many are running. */
  get size(): number {
    return this.#running.size;
  }

  /**
   * The server for a file in a worktree, started if it isn't; none for a language without one, or
   * for a file of the worktree's outside any project its server needs.
   */
  serverFor(
    worktree: string,
    path: string,
  ): { server: LanguageServer; languageId: string } | undefined {
    const found = serverFor(path, this.specs);
    if (!found) return undefined;
    if (path.startsWith(`${worktree}/`) && !inProject(worktree, path, found.spec.projectFiles)) {
      return undefined;
    }
    return { server: this.#started(worktree, found.spec), languageId: found.languageId };
  }

  /** A worktree's server, started if it isn't, and kept while it's asked. */
  #started(worktree: string, spec: ServerSpec): LanguageServer {
    const key = `${worktree}\u0000${spec.id}`;
    let entry = this.#running.get(key);
    if (!entry) {
      const server = new LanguageServer(
        spec,
        worktree,
        () => {
          this.#forget(key, server);
        },
        this.options.run,
      );
      entry = { server, idle: this.#idle(key) };
      this.#running.set(key, entry);
      this.#watch(worktree);
    } else {
      clearTimeout(entry.idle);
      entry.idle = this.#idle(key);
    }
    return entry.server;
  }

  /** Starts the file's server and opens the file in it, so it's ready when asked. */
  open(worktree: string, file: OpenFile): void {
    const found = this.serverFor(worktree, file.path);
    if (!found) return;
    found.server.ready.then(
      () => {
        found.server.sync(file, found.languageId);
      },
      () => undefined,
    );
  }

  /** Where the symbol at a place is defined; null when no server answers in time. */
  definitions(worktree: string, file: OpenFile, at: Located): Promise<Located[] | null> {
    return this.#askAt(worktree, file, at, (server, languageId, file) =>
      server.definitions(file, languageId, at),
    );
  }

  /** Where the symbol at a place is defined, with its lines; null when no server answers in time. */
  definitionSpans(worktree: string, file: OpenFile, at: Located): Promise<Defined[] | null> {
    return this.#askAt(worktree, file, at, (server, languageId, file) =>
      server.definitionSpans(file, languageId, at),
    );
  }

  /**
   * What the symbol at a place is implemented by, several each with its class; null when no server
   * answers in time.
   */
  implementations(worktree: string, file: OpenFile, at: Located): Promise<Located[] | null> {
    return this.#askAt(worktree, file, at, async (server, languageId, file) => {
      const found = await server.implementations(file, languageId, at);
      return found.length > 1 ? server.named(found, languageId, true) : found;
    });
  }

  /** Where the type of the symbol at a place is defined; null when no server answers in time. */
  typeDefinitions(worktree: string, file: OpenFile, at: Located): Promise<Located[] | null> {
    return this.#askAt(worktree, file, at, (server, languageId, file) =>
      server.typeDefinitions(file, languageId, at),
    );
  }

  /** Where the symbol at a place is used, and which write to it; null when no server answers in time. */
  usages(worktree: string, file: OpenFile, at: Located): Promise<Located[] | null> {
    return this.#askAt(worktree, file, at, async (server, languageId, file) =>
      server.withWrites(await server.usages(file, languageId, at), languageId),
    );
  }

  /** Where the symbol at a place is in its file; null when no server answers in time. */
  highlights(worktree: string, file: OpenFile, at: Located): Promise<Highlight[] | null> {
    return this.#askAt(worktree, file, at, (server, languageId, file) =>
      server.highlights(file, languageId, at),
    );
  }

  /**
   * A file's problems, from its server; null when there's none, or no answer in time. `once` for
   * one of many files gone through, which isn't kept open in the server.
   */
  async problems(worktree: string, file: OpenFile, once = false): Promise<Problem[] | null> {
    const patience = this.options.problemsPatience ?? PROBLEMS_PATIENCE;
    const [own, inside] = await Promise.all([
      this.#ask(
        worktree,
        file.path,
        (server, languageId) => server.problems(file, languageId, once),
        patience,
      ),
      this.#answered(async () => {
        const found = await this.#embedded(worktree, file);
        if (!found) return undefined;
        const problems = await found.server.problems(found.file, found.languageId, once);
        return problems.filter((problem) => found.embedded.shows(problem));
      }, patience),
    ]);
    const spec = serverFor(file.path, this.specs)?.spec;
    const unpackaged = inProject(worktree, file.path, spec?.projectFiles)
      ? undefined
      : spec?.unpackaged;
    const told = own?.filter(({ code }) => code === undefined || !unpackaged?.includes(code));
    return told && inside ? [...told, ...inside] : (told ?? inside);
  }

  /** What a server says of the symbol at a place; null when it says nothing, or not in time. */
  hover(worktree: string, file: OpenFile, at: Located): Promise<Hover | null> {
    return this.#askAt(worktree, file, at, (server, languageId, file) =>
      server.hover(file, languageId, at),
    );
  }

  /** What's called at a place; null when it's in no call, or no server answers in time. */
  signatures(worktree: string, file: OpenFile, at: Located): Promise<Signatures | null> {
    return this.#askAt(worktree, file, at, (server, languageId, file) =>
      server.signatures(file, languageId, at),
    );
  }

  /** The name at a place that Rename renames, or why it can't be; null without an answer. */
  renaming(
    worktree: string,
    file: OpenFile,
    at: Located,
  ): Promise<Renaming | { refused: string } | null> {
    return this.#askAt(worktree, file, at, (server, languageId, file) =>
      server.renaming(file, languageId, at),
    );
  }

  /** The edits that rename the name at a place to `name`, or why not; null without an answer. */
  rename(
    worktree: string,
    file: OpenFile,
    at: Located,
    name: string,
  ): Promise<FileEdits[] | { refused: string } | null> {
    return this.#askAt(worktree, file, at, (server, languageId, file) =>
      server.rename(file, languageId, at, name),
    );
  }

  /**
   * The edits that change what refers to a file or a folder's files as it's renamed: each file's
   * server asked once, with all of its files, as IntelliJ's rename of a folder changes the
   * references to what's in it; and those whose files link to any (a document's, a page's) with
   * all of them. None where no server's told of any.
   */
  async willRename(worktree: string, from: string, to: string): Promise<FileEdits[] | null> {
    const files = (await stat(from)).isDirectory() ? await filesUnder(from) : [from];
    const asked = new Map<LanguageServer, Renamed[]>();
    const linking = this.specs.filter(({ links }) => links);
    const links = linking.map((spec) => this.#started(worktree, spec));
    for (const file of files) {
      for (const server of new Set([...links, this.serverFor(worktree, file)?.server])) {
        if (!server) continue;
        const renamed = asked.get(server) ?? [];
        renamed.push({ from: file, to: to + file.slice(from.length) });
        asked.set(server, renamed);
      }
    }
    const patience = this.options.patience ?? PATIENCE;
    const answers = await Promise.all(
      [...asked].map(([server, renamed]) =>
        within(server.willRename(renamed), patience).catch(() => undefined),
      ),
    );
    const answered = answers.filter((answer) => answer != null);
    if (answered.length === 0) return null;
    // One file's edits in one list, in order: TypeScript's server gives one list per file renamed
    // (an importing file's for each), all counting from its text as it is (measured). An import of
    // one of them from another is given twice, as if only the one, then only the other, were moved
    // (measured: `../new/a.js`, then `../old/a.js`): they move together, so it stays as it is.
    // Where two servers change one place, it's the one's whose files link that counts, asked first:
    // it keeps a path as it's written, where TypeScript's drops a `./` in a tsconfig.json (measured).
    const byPath = new Map<string, FileEdits['edits'][number][]>();
    for (const answer of answered) {
      const own = new Map<string, FileEdits['edits'][number][]>();
      for (const { path, edits } of answer) own.set(path, [...(own.get(path) ?? []), ...edits]);
      for (const [path, all] of own) {
        const before = byPath.get(path) ?? [];
        const edits = all.filter(
          (edit) =>
            !all.some((other) => samePlace(edit, other) && edit.text !== other.text) &&
            !before.some((other) => samePlace(edit, other)),
        );
        byPath.set(path, [...before, ...edits]);
      }
    }
    return [...byPath].flatMap(([path, edits]) => {
      edits.sort((a, b) => a.from.line - b.from.line || a.from.column - b.from.column);
      return edits.length > 0 ? [{ path, edits }] : [];
    });
  }

  /**
   * Where a file, or a folder's files, are referred to, by what renaming it would change, which every
   * server that knows of files is asked anyway: nothing's renamed. Null where no server's told of any.
   */
  async fileUsages(
    worktree: string,
    path: string,
  ): Promise<(Located & { length: number })[] | null> {
    const name = path.lastIndexOf('/') + 1;
    const edits = await this.willRename(
      worktree,
      path,
      `${path.slice(0, name)}_${path.slice(name)}`,
    );
    return (
      edits?.flatMap((file) =>
        // A path is on one line.
        file.edits.map(({ from, to }) => ({
          path: file.path,
          ...from,
          length: to.column - from.column,
        })),
      ) ?? null
    );
  }

  /** A file's symbols, for File Structure; null when no server answers in time. */
  structure(worktree: string, file: OpenFile): Promise<FileSymbol[] | null> {
    return this.#ask(worktree, file.path, async (server, languageId) =>
      structureOf(await server.symbols(file, languageId)),
    );
  }

  /** The members a file's types inherit, for Structure's Inherited; null as the markers. */
  inherited(worktree: string, file: OpenFile): Promise<Inherited[] | null> {
    return this.#worked(this.#typesAsk(worktree, file.path, file), async (ask) =>
      (await inheritedIn(file.path, ask)).map(({ type: { line, column }, members }) => ({
        at: { line, column },
        members: members.map(({ path, owner, symbol }) => ({
          ...(structureOf([symbol])[0] as FileSymbol),
          // Where it's from says enough: not what's in it.
          children: [],
          inherited: { path, owner },
        })),
      })),
    );
  }

  /** The edits that format a file, or a part of it, or why not; null when none answers in time. */
  format(
    worktree: string,
    file: OpenFile,
    options: FormatOptions,
    range?: Span,
  ): Promise<TextEdit[] | { refused: string } | null> {
    // By its server's formatter, when it has one.
    const formatter = serverFor(file.path, this.specs)?.spec.formatter;
    return this.#ask(worktree, file.path, (server, languageId) =>
      (formatter ? this.#started(worktree, formatter) : server).format(
        file,
        languageId,
        options,
        range,
      ),
    );
  }

  /**
   * A file's inlay hints; null when its server gives none, or in time: as long as the markers, as
   * the types they tell take the project read.
   */
  inlays(worktree: string, file: OpenFile): Promise<Inlay[] | null> {
    const found = this.serverFor(worktree, file.path);
    return this.#worked(found, ({ server, languageId }) => server.inlays(file, languageId));
  }

  /** Where a file folds; null when its server doesn't say, or none answers in time. */
  folds(worktree: string, file: OpenFile): Promise<Fold[] | null> {
    return this.#ask(worktree, file.path, (server, languageId) => server.folds(file, languageId));
  }

  /** What a server offers to complete at a place; null when none answers in time. */
  completions(worktree: string, file: OpenFile, at: Located): Promise<Completions | null> {
    return this.#askAt(worktree, file, at, async (server, languageId, file, embedded) => {
      const found = await server.completions(file, languageId, at);
      if (!embedded) return found;
      // Not a name to import (it has the module it's from): its import would go to the page's top.
      return { ...found, items: found.items.filter((item) => item.description === undefined) };
    });
  }

  /** The function or method at a place, for Call Hierarchy; null when no server answers in time. */
  prepareCalls(worktree: string, file: OpenFile, at: Located): Promise<Call[] | null> {
    return this.#ask(worktree, file.path, (server, languageId) =>
      server.prepareCalls(file, languageId, at),
    );
  }

  /** What calls an item of a call hierarchy in `path`, from its server; none in time: null. */
  incomingCalls(worktree: string, path: string, item: unknown): Promise<Call[] | null> {
    return this.#ask(worktree, path, (server) => server.incomingCalls(item));
  }

  /** What an item of a call hierarchy in `path` calls, from its server; none in time: null. */
  outgoingCalls(worktree: string, path: string, item: unknown): Promise<Call[] | null> {
    return this.#ask(worktree, path, (server) => server.outgoingCalls(item));
  }

  /** More of a completion, from the server of the file it was offered in; none in time: null. */
  completionDetails(
    worktree: string,
    path: string,
    item: unknown,
  ): Promise<CompletionDetails | null> {
    // In a file with another language in it, that one's: only its server tells more (`resolve`).
    const embeds = serverFor(path, this.specs)?.spec.embeds;
    const spec = this.specs.find(({ id }) => id === embeds?.server);
    if (embeds && spec) {
      return this.#answered(() =>
        this.#started(worktree, spec).completionDetails(item, embeds.languageId),
      );
    }
    return this.#ask(worktree, path, (server, languageId) =>
      server.completionDetails(item, languageId),
    );
  }

  /** What Alt+Enter offers at a place; null when no server answers in time. */
  contextActions(worktree: string, file: OpenFile, at: Located): Promise<ContextAction[] | null> {
    return this.#askAt(worktree, file, at, async (server, languageId, file, embedded) => {
      const found = await server.contextActions(file, languageId, at);
      // One that changes the page outside its scripts (an import at its top) isn't offered.
      return embedded
        ? found.filter(({ edits }) =>
            edits.every((edit) => embedded.has(edit.from) && embedded.has(edit.to)),
          )
        : found;
    });
  }

  /** What `question` asks of a file's server, with texts of its own; null when it doesn't answer in time. */
  async trying<T>(
    worktree: string,
    file: OpenFile,
    question: (asked: FileAsked) => Promise<T>,
  ): Promise<T | null> {
    return this.#ask(worktree, file.path, async (server, languageId) => {
      const asked = server.trying(file, languageId);
      try {
        return await question(asked);
      } finally {
        asked.done();
      }
    });
  }

  /** The edits that organize a file's imports; null when no server answers in time. */
  organizeImports(worktree: string, file: OpenFile): Promise<TextEdit[] | null> {
    return this.#ask(worktree, file.path, (server, languageId) =>
      server.organizeImports(file, languageId),
    );
  }

  /**
   * What the markers and the Type Hierarchy are worked out from: the server of a file, and the
   * files it asks about, read from disk, or as the server has them when open (`file` as given).
   * None without a server.
   */
  #typesAsk(worktree: string, path: string, file?: OpenFile): Ask | undefined {
    const found = this.serverFor(worktree, path);
    if (!found) return undefined;
    const { server } = found;
    /** A file as the server has it, or as it is on disk, opened in the server. */
    const known = async (
      path: string,
    ): Promise<{ file: OpenFile; languageId: string } | undefined> => {
      const languageId = serverFor(path, this.specs)?.languageId ?? found.languageId;
      if (path === file?.path) return { file, languageId };
      const open = server.opened(path);
      if (open) return { file: open, languageId };
      try {
        return { file: { path, text: await readFile(path, 'utf8') }, languageId };
      } catch {
        return undefined;
      }
    };
    // A place in a file that can't be read fails the answer.
    const at = async (place: Located, question: 'definitions' | 'implementations') => {
      const k = (await known(place.path)) as { file: OpenFile; languageId: string };
      return server[question](k.file, k.languageId, place);
    };
    return {
      symbols: async (path) => {
        const k = await known(path);
        return k ? server.symbols(k.file, k.languageId) : [];
      },
      definitions: (place) => at(place, 'definitions'),
      implementations: (place) => at(place, 'implementations'),
      text: async (path) => (await known(path))?.file.text,
    };
  }

  /** An answer worked out from a server's answers, given up on after `patience`, or if it fails. */
  async #worked<A, T>(
    ask: A | undefined,
    working: (ask: A) => Promise<T>,
    patience = this.options.markersPatience ?? MARKERS_PATIENCE,
  ): Promise<T | null> {
    if (!ask) return null;
    try {
      return (await within(working(ask), patience)) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * A file's gutter markers: what its types and members implement or override, and what implements
   * or overrides them. Other files are read from disk, or as the server has them when open.
   */
  markers(worktree: string, file: OpenFile): Promise<Marker[] | null> {
    return this.#worked(this.#typesAsk(worktree, file.path, file), (ask) =>
      markersOf(file.path, ask),
    );
  }

  /**
   * The type a Type Hierarchy is of, at a place in a file as the editor has it: the one named
   * there, else the one it's in; none outside one. Null without a server, or in time.
   */
  prepareTypes(worktree: string, file: OpenFile, at: Located): Promise<TypeItem[] | null> {
    return this.#worked(this.#typesAsk(worktree, file.path, file), async (ask) => {
      const type = await typeAtPlace({ ...at, path: file.path }, ask);
      return type ? [type] : [];
    });
  }

  /**
   * A file's definitions, as the editor has it, and how many usages each has when
   * `counted`: code vision's. Null without a server, or in time.
   */
  codeVision(worktree: string, file: OpenFile, counted: boolean): Promise<Definition[] | null> {
    const found = this.serverFor(worktree, file.path);
    const ask: AskDefinitions | undefined = found && {
      symbols: () => found.server.symbols(file, found.languageId),
      ...(counted && {
        usages: (at) => found.server.usages(file, found.languageId, { ...at, path: file.path }),
      }),
    };
    return this.#worked(ask, definitionsOf);
  }

  /** A type's supertypes, the type at a place in a file as on disk; null without a server. */
  supertypes(worktree: string, at: Located): Promise<TypeItem[] | null> {
    return this.#worked(this.#typesAsk(worktree, at.path), (ask) => supertypesOf(at, ask));
  }

  /** A type's direct subtypes, the type at a place in a file as on disk; null without a server. */
  subtypes(worktree: string, at: Located): Promise<TypeItem[] | null> {
    return this.#worked(this.#typesAsk(worktree, at.path), (ask) => subtypesOf(at, ask));
  }

  /**
   * The method a Method Hierarchy is of, at a place in a file as the editor has it: the types from
   * the topmost that has it down to its own; none outside one. Null without a server, or in time.
   */
  prepareMethod(worktree: string, file: OpenFile, at: Located): Promise<MethodItem[] | null> {
    return this.#worked(this.#typesAsk(worktree, file.path, file), (ask) =>
      methodAtPlace({ ...at, path: file.path }, ask),
    );
  }

  /** A type's direct subtypes, each with what it is to a method; null without a server. */
  methodSubtypes(worktree: string, at: Located, method: string): Promise<MethodItem[] | null> {
    return this.#worked(this.#typesAsk(worktree, at.path), (ask) =>
      methodSubtypesOf(at, method, ask),
    );
  }

  /** Stops them all. */
  async dispose(): Promise<void> {
    const running = [...this.#running.values()];
    this.#running.clear();
    for (const worktree of [...this.#watching.keys()]) this.#unwatch(worktree);
    await Promise.all(
      running.map(({ server, idle }) => {
        clearTimeout(idle);
        return server.stop();
      }),
    );
  }

  /** The server for what's of another language in a file, and that part of it; none without any. */
  async #embedded(
    worktree: string,
    file: OpenFile,
  ): Promise<
    { server: LanguageServer; languageId: string; file: OpenFile; embedded: Embedded } | undefined
  > {
    const embeds = serverFor(file.path, this.specs)?.spec.embeds;
    const spec = this.specs.find(({ id }) => id === embeds?.server);
    if (!embeds || !spec) return undefined;
    const embedded = await embeds.in(file.path, file.text);
    if (!embedded) return undefined;
    return {
      server: this.#started(worktree, spec),
      languageId: embeds.languageId,
      file: { path: file.path, text: embedded.text },
      embedded,
    };
  }

  /**
   * A question about a place in a file, to its server, or to the one for the language it's in there
   * (a page's script), with the file as that one has it.
   */
  async #askAt<T>(
    worktree: string,
    file: OpenFile,
    at: Located,
    question: (
      server: LanguageServer,
      languageId: string,
      file: OpenFile,
      embedded?: Embedded,
    ) => Promise<T>,
  ): Promise<T | null> {
    const found = await this.#embedded(worktree, file);
    if (!found?.embedded.has(at)) {
      return this.#ask(worktree, file.path, (server, languageId) =>
        question(server, languageId, file),
      );
    }
    return this.#answered(() =>
      question(found.server, found.languageId, found.file, found.embedded),
    );
  }

  /** A question to the server of a file, given up on after `patience`, or if it fails: null. */
  async #ask<T>(
    worktree: string,
    path: string,
    question: (server: LanguageServer, languageId: string) => Promise<T>,
    patience = this.options.patience ?? PATIENCE,
  ): Promise<T | null> {
    const found = this.serverFor(worktree, path);
    if (!found) return null;
    return this.#answered(() => question(found.server, found.languageId), patience);
  }

  /** An answer, given up on after `patience`, or if it fails: null. */
  async #answered<T>(
    asking: () => Promise<T | undefined>,
    patience = this.options.patience ?? PATIENCE,
  ): Promise<T | null> {
    try {
      return (await within(asking(), patience)) ?? null;
    } catch {
      return null;
    }
  }

  #idle(key: string): ReturnType<typeof setTimeout> {
    // Cleared whenever its server is forgotten, so the server is still there.
    const timer = setTimeout(() => {
      const entry = this.#running.get(key) as { server: LanguageServer };
      this.#running.delete(key);
      this.#unwatchUnused(key);
      void entry.server.stop();
    }, this.options.idleAfter ?? IDLE_AFTER);
    timer.unref();
    return timer;
  }

  #forget(key: string, server: LanguageServer): void {
    const entry = this.#running.get(key);
    if (entry?.server !== server) return;
    clearTimeout(entry.idle);
    this.#running.delete(key);
    this.#unwatchUnused(key);
  }

  /** Watches a worktree's files while it has a server, gathering what changes. */
  #watch(worktree: string): void {
    if (this.#watching.has(worktree)) return;
    const pending = new Map<string, boolean>();
    const entry: {
      watcher: Pick<FSWatcher, 'close'>;
      pending: typeof pending;
      timer: ReturnType<typeof setTimeout> | undefined;
    } = {
      pending,
      timer: undefined,
      watcher: (this.options.watch ?? watchTree)(worktree, (event, name) => {
        if (name === null) return;
        const relative = name.replaceAll('\\', '/');
        if (isGits(relative)) return;
        const path = `${worktree}/${relative}`;
        // Renamed into or out of being: created or deleted, told apart by what's there.
        pending.set(path, (pending.get(path) ?? false) || event === 'rename');
        entry.timer ??= setTimeout(() => {
          this.#tell(worktree);
        }, this.options.changesAfter ?? CHANGES_AFTER);
      }),
    };
    this.#watching.set(worktree, entry);
  }

  /** Tells a worktree's servers what's changed since they were last told. */
  #tell(worktree: string): void {
    // Its timer is cleared when it stops being watched, so it's still watched.
    const entry = this.#watching.get(worktree) as { pending: Map<string, boolean>; timer: unknown };
    entry.timer = undefined;
    const changes = [...entry.pending].map(([path, renamed]): FileChange => ({
      path,
      type: !existsSync(path) ? 'deleted' : renamed ? 'created' : 'changed',
    }));
    entry.pending.clear();
    for (const [key, { server }] of this.#running) {
      if (key.startsWith(`${worktree}\u0000`)) server.changed(changes);
    }
    this.told?.(worktree);
  }

  /** Stops watching a server's worktree once none of its servers runs. */
  #unwatchUnused(key: string): void {
    const worktree = key.slice(0, key.indexOf('\u0000'));
    for (const running of this.#running.keys()) {
      if (running.startsWith(`${worktree}\u0000`)) return;
    }
    this.#unwatch(worktree);
  }

  /** Stops watching a worktree; it's watched while any of its servers runs. */
  #unwatch(worktree: string): void {
    const entry = this.#watching.get(worktree) as {
      watcher: Pick<FSWatcher, 'close'>;
      timer: ReturnType<typeof setTimeout> | undefined;
    };
    clearTimeout(entry.timer);
    entry.watcher.close();
    this.#watching.delete(worktree);
  }
}
