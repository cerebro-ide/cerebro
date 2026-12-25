// The code editor: CodeMirror 6, in Cerebro's theme (its colours are the theme's CSS variables, so
// it follows dark and light), with the language for the file and the editor settings applied as
// they change. Given a document, it edits it, with undo; without one, it's read-only.
//
// It lives in a shadow root. CodeMirror adds its styles with style-mod, which uses constructable
// stylesheets inside a shadow root but <style> elements in a document, and the page's
// Content-Security-Policy blocks those (`style-src 'self'`). The theme's variables still reach it:
// custom properties are inherited into shadow roots.

import {
  addCaretsToLineEnds,
  caretMouse,
  cloneCaretAbove,
  cloneCaretBelow,
  cloneGesture,
  occurrences,
  selectAllOccurrences,
  selectNextOccurrence,
  unselectOccurrence,
  type CaretMouse,
} from './carets.js';
import {
  cursorMatchingBracket,
  deleteLine,
  historyField,
  indentWithTab,
  isolateHistory,
  redo,
  simplifySelection,
  standardKeymap,
  undo,
} from '@codemirror/commands';
import {
  bracketMatching,
  foldedRanges,
  HighlightStyle,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import {
  Compartment,
  EditorState,
  Transaction,
  type Extension,
  type StateEffect,
} from '@codemirror/state';
import {
  BlockType,
  Decoration,
  drawSelection,
  highlightActiveLine,
  EditorView,
  highlightActiveLineGutter,
  keymap,
  layer,
  lineNumbers,
  RectangleMarker,
  ViewPlugin,
} from '@codemirror/view';
import { onCleanup } from '@cerebro-ide/jsx';
import { effect } from '@cerebro-ide/reactive';
import { tags } from '@lezer/highlight';
import {
  completionKeys,
  completions,
  type AskCompletions,
  type CompletionIcon,
  type ResolveCompletion,
} from './completions.js';
import { changesTo, EditorDocument, KEPT } from './document.js';
import { detectIndent, indentUnitOf, type Indent } from './indent.js';
import type { Selected } from './line.js';
import { leaves } from './leaves.js';

/** IntelliJ's: 4 spaces. */
const DEFAULT_INDENT: Indent = { tabs: false, size: 4 };
import {
  documentation,
  documentationKeys,
  type AskDocumentation,
  type OpenLink,
  placeOf,
} from './documentation.js';
import { quickDefinitionKeys, type AskQuickDefinition } from './quick-definition.js';
import { scrollbarPreview } from './scrollbar-preview.js';
import { bookmarks, showBookmarks, type BookmarkMark } from './bookmarks.js';
import {
  changeMarkers,
  goingToChange,
  includingLines,
  rollBackLines,
  showCommitted,
  showCommitting,
  type Committed,
} from './changed-lines.js';
import type { CommitProps } from './commit-checks.js';
import { addNote, reviewNotes, showNotes, type LineNote, type NoteEvents } from './notes.js';
import { parameterInfo, parameterKeys, type AskSignatures } from './parameters.js';
import { renameKeys, renaming, type AskRenaming, type Rename } from './rename.js';
import {
  foldedParts,
  foldKeys,
  folding,
  withFolded,
  type AskFolds,
  type DefaultFold,
  type FoldedPart,
} from './folding.js';
import { actionKeys, type EditorAction } from './actions.js';
import {
  formattable,
  formatting,
  formattingPasted,
  shownFile,
  type AskFormat,
  type AskPasted,
} from './format.js';
import { findAndReplace } from './find.js';
import { historyName, namedHistory, textHistory } from './history.js';
import { commentByBlock, commentByLine } from './comment.js';
import { moveLinesDown, moveLinesUp } from './move-line.js';
import { moveStatementsDown, moveStatementsUp } from './move-statement.js';
import { splittingLine, startingNewLine, startingNewLineBefore } from './start-new-line.js';
import { joiningLines } from './join-lines.js';
import { togglingCase } from './toggle-case.js';
import { movingToCodeBlock } from './code-block.js';
import { movingToPage, scrollingBy, scrollingToCenter } from './scroll.js';
import { expandingWord, expandingWordBackward, expansion } from './expand-word.js';
import { extendingSelection, selectionSteps, shrinkingSelection } from './extend-selection.js';
import { textAnnotations, type AskAnnotation } from './annotations.js';
import { documentationStyles } from './documentation-theme.js';
import { variable } from './variable.js';
import { editorAppearance, numbersShown, type Appearance } from './appearance.js';
import { colourMarkers, colourPreviews } from './colour-previews.js';
import { gutterMarkers, type AskMarks, type Mark } from './markers.js';
import { caretBox } from './caret-box.js';
import { bulbMarkers, contextActionsBulb, type AskContextActions } from './bulb.js';
import { askingAgain } from './asking.js';
import { codeVision, type AskVision } from './code-vision.js';
import { inlayHints, type AskInlays, type InlayLink } from './inlays.js';
import { methodSeparators } from './method-separators.js';
import { pairing, type Pairs } from './pairs.js';
import { fileScopes, type AskScopes } from './scopes.js';
import { openAddress } from './web-links.js';
import { breadcrumbs, type BreadcrumbsPlace } from './breadcrumbs.js';
import { stickyHeight, stickyLines } from './sticky-lines.js';
import { columnMode, toggleColumnMode } from './column-mode.js';
import { goToProblem, problemHighlights, type AskProblems } from './problems.js';
import {
  definitionLinks,
  forgetUsages,
  goingToUsage,
  highlightingUsages,
  keepPlaces,
  type Place,
  usageHighlights,
  type AskDefinition,
  type AskUsages,
} from './usages.js';
import { kept } from './kept.js';
import { languageFor } from './languages.js';
import { todoMarks } from './todos.js';
import { lineCoverage, type LineCoverage } from './line-coverage.js';
import { typoMarks, type Misspelled } from './typos.js';
import { fullWidth } from './width.js';

export interface CodeEditorProps extends Appearance {
  /** The file's path: its language comes from the extension. */
  path: string;
  /** The text to show, read-only, when there's no document. */
  text?: string;
  /** The document to edit: its text, kept with the selection and undo history between editors. */
  document?: EditorDocument;
  /** Read reactively. Default: 13. */
  fontSize?: () => number;
  /** Read reactively. Default: 4. */
  tabSize?: () => number;
  /** What finds a TODO in a comment (`todoPattern`), read reactively. Default: TODO and FIXME. */
  todos?: (() => RegExp) | undefined;
  /** Tells the words that are misspelled, read reactively. Default: no typos are looked for. */
  typos?: () => Misspelled | undefined;
  /** How lines are indented, as the settings say. Read reactively. Default: 4 spaces. */
  indent?: () => Indent;
  /**
   * Whether the file's own indent is used instead, when its lines tell one, as IntelliJ's "Detect
   * and use existing file indents for editing". Read reactively. Default: off.
   */
  detectIndent?: () => boolean;
  /** The indent used, and whether it's the file's own: as the editor opens, and as it changes. */
  onIndent?: (indent: Indent, detected: boolean) => void;
  /**
   * A position to show and select: where a definition is. Read reactively; zero-based. Each object
   * is revealed once, as `focus`: a later editor of the file given it again keeps its own place.
   */
  reveal?: () =>
    | {
        line: number;
        column: number;
        end?: number | undefined;
        top?: number | undefined;
        /**
         * IntelliJ's `CENTER_UP` or `CENTER_DOWN`, which Previous and Next Method scroll by: to a
         * third of the way down only where the place is out of view, or above (below) that.
         */
        scroll?: 'centerUp' | 'centerDown' | undefined;
        /** False to leave the focus where it is, this once: a tree showing what's selected. */
        focus?: boolean | undefined;
        /** Places whose words are highlighted, until Escape: a function's every call. */
        marks?: readonly Place[] | undefined;
      }
    | undefined;
  /** Whether revealing a position also focuses the editor, as after navigating. Default: true. */
  revealFocus?: boolean;
  /**
   * A request to take the focus, as after opening the file from a list: each object focuses the
   * editor once it's in the page, and only once, whichever editor takes it first. Read reactively.
   */
  focus?: () => object | undefined;
  /**
   * Go to definition of the word at the cursor, given where it is (zero-based): its keys (Mod+B in
   * IntelliJ) or Mod+click.
   */
  onGoToDefinition?: (word: string, at: { line: number; column: number }) => void;
  /**
   * Go to what implements the word at the cursor, given where it is: its keys (Ctrl+Alt+B in
   * IntelliJ, its Go to Implementation(s)).
   */
  onGoToImplementation?: (word: string, at: { line: number; column: number }) => void;
  /**
   * Go to where the type of the word at the cursor is declared, given where it is: its keys
   * (Ctrl+Shift+B in IntelliJ, its Go to Type Declaration).
   */
  onGoToTypeDeclaration?: (word: string, at: { line: number; column: number }) => void;
  /**
   * Go to what the member or type at the caret implements or overrides, given where the caret is:
   * its keys (Ctrl+U in IntelliJ, its Go to Super Method).
   */
  onGoToSuperMethod?: (at: { line: number; column: number }) => void;
  /**
   * Go to the next method (`down`) or the previous one, given where the caret is: its keys
   * (Alt+Down and Alt+Up in IntelliJ, its Next Method and Previous Method).
   */
  onMethod?: (at: { line: number; column: number }, down: boolean) => void;
  /** Find usages of the word at the cursor, given where it is: its keys (Alt+F7 in IntelliJ). */
  onFindUsages?: (word: string, at: { line: number; column: number }) => void;
  /** Its usages in a list to choose from: its keys (Ctrl+Alt+F7 in IntelliJ, its Show Usages). */
  onShowUsages?: (word: string, at: { line: number; column: number }) => void;
  /**
   * Show what can be done at the caret, given where it is and its place on the screen, for a list
   * there: its keys (Alt+Enter in IntelliJ, its Show Context Actions).
   */
  onContextActions?: (
    at: { line: number; column: number },
    caret: Pick<Element, 'getBoundingClientRect'>,
  ) => void;
  /**
   * Whether anything can be done at the caret: asked at a problem, and a bulb shows on its line,
   * among the gutter's `marks`, for a click to show them.
   */
  hasContextActions?: AskContextActions;
  /** The line at the top of the editor, zero-based: each time it scrolls. */
  onScroll?: (top: number) => void;
  /** What's folded, each time that changes. */
  onFold?: (folds: FoldedPart[]) => void;
  /** The bookmarks, on their lines (zero-based), shown in a gutter before the line numbers. */
  bookmarks?: () => readonly BookmarkMark[];
  /** The lines the tests ran, marked beside the line numbers, read reactively; none without. */
  coverage?: () => LineCoverage | undefined;
  /** Where the bookmarks are once an edit has moved them, as IntelliJ's follow their lines. */
  onBookmarksMoved?: (lines: number[]) => void;
  /**
   * The file as last committed: the lines changed since are marked in the gutter, as IntelliJ's, a
   * click on one showing them as they were. Undefined while it isn't known, or they aren't marked.
   * None: never.
   */
  committed?: () => Committed | undefined;
  /** Shows the file's diff at a line, zero-based: Show Diff, over a change. */
  onShowDiff?: (line: number) => void;
  /** What of the file goes into the next commit: a checkbox over a change, with `committed`. */
  commit?: CommitProps | undefined;
  /** The review notes, on their lines; what's done with them goes to `noteEvents`. */
  notes?: () => readonly LineNote[];
  noteEvents?: NoteEvents;
  /**
   * The line, zero-based, a context menu is opened on in the gutter, told before the menu's opened
   * (IntelliJ's `LOGICAL_LINE_AT_CURSOR`: its gutter's menu acts on that line, not the caret's).
   */
  onGutterMenu?: (line: number) => void;
  /**
   * Where the symbol at the caret is in the file, highlighted as IntelliJ's: asked once the caret
   * stays. None: no highlights.
   */
  usages?: AskUsages;
  /**
   * Whether the word at a place has a definition: with Go to Declaration's click's modifiers held
   * (`mouse`), the word under the pointer shows as a link when it has. None: no links.
   */
  canGoToDefinition?: AskDefinition;
  /**
   * The file's gutter markers, given its text: what its members implement or override, and what
   * implements or overrides them. Asked as it opens, and once an edit has settled. None: no markers.
   */
  marks?: AskMarks;
  /**
   * The file's code vision, given its text: a line above each definition with its usages and its
   * author, as IntelliJ's. Asked as it opens, once an edit has settled, and when what's asked changes
   * (a setting); none while it gives nothing to ask. A click on the usages runs `onShowUsages`; on
   * the author, `onCodeAuthor`.
   */
  codeVision?: () => AskVision | undefined;
  /**
   * Read reactively: with another value, what's asked of the text (its problems, code vision, hints,
   * marks, folds) is asked again, as when another file changed.
   */
  elsewhere?: () => unknown;
  /** A click on a definition's author in its code vision: Annotate, in the app. */
  onCodeAuthor?: () => void;
  /**
   * The file's inlay hints, given its text: types, parameters' names and values the code leaves
   * out, shown in it. Asked as it opens, once an edit has settled, and when what's asked changes (a
   * setting); none while it gives nothing to ask.
   */
  inlays?: () => AskInlays | undefined;
  /** The functions whose calls show no parameters' names, by name; none left out without. */
  inlaysExcluded?: () => ReadonlySet<string>;
  /**
   * Goes to a type or parameter named in a hint, clicked with Go to Declaration's click's modifiers
   * held (`mouse`). None: they aren't links.
   */
  onInlayLink?: (at: InlayLink['at']) => void;
  /**
   * The file's symbols, given its text: its classes, functions and the like, for the sticky lines
   * and the breadcrumbs. Asked as it opens, and once an edit has settled. None: neither.
   */
  scopes?: AskScopes;
  /** The most sticky lines kept at the top as the text scrolls, as IntelliJ's; none without. */
  stickyLines?: () => number;
  /** Whether a line is drawn over each function and method, as IntelliJ's method separators. */
  methodSeparators?: () => boolean;
  /** Which of brackets and quotes are put in with their closing one as they're typed; none without. */
  pairs?: () => Pairs;
  /** Whether a style sheet's colours show in the gutter, with `marks`. Default: they don't. */
  colourPreviews?: () => boolean;
  /** Where the bar with the symbols the caret is in goes, as IntelliJ's; none without. */
  breadcrumbs?: () => BreadcrumbsPlace | undefined;
  /**
   * The file's problems, given its text: errors and warnings, highlighted as IntelliJ's. Asked as
   * it opens, and once an edit has settled. None: no problems shown.
   */
  problems?: AskProblems;
  /**
   * What can go at the caret, given the text: listed as one types and on its keys (Ctrl+Space),
   * as IntelliJ's code completion, when the document can be edited. None: no completion.
   */
  completions?: AskCompletions;
  /** Draws the icon of a completion's kind; none: no icons. */
  completionIcon?: CompletionIcon;
  /**
   * More of a completion, when it's had only by asking: the documentation of the one selected, shown
   * beside the list, and the other edits of the one chosen (an import).
   */
  resolveCompletion?: ResolveCompletion;
  /**
   * The documentation of the symbol at a place: shown with the pointer resting on it, and for the
   * caret's on its keys (Ctrl+Q), as IntelliJ's Quick Documentation. None: no documentation.
   */
  documentation?: AskDocumentation;
  /**
   * Opens a link pressed in the documentation, and a web address in the text Go to Declaration is
   * run on; without it, they don't open. A symbol's link
   * can answer with that symbol's documentation, shown in its place.
   */
  onLink?: OpenLink;
  /**
   * Shows the documentation in a place of its own, on its keys pressed again while the caret's
   * shows. None: the keys show it again.
   */
  onPinDocumentation?: () => void;
  /**
   * The definition of the symbol at a place, shown in a popup on its keys (Ctrl+Shift+I), as
   * IntelliJ's Quick Definition. None: no Quick Definition.
   */
  quickDefinition?: AskQuickDefinition;
  /**
   * What's called at a place: its signatures and the parameter the place is at, shown above the
   * caret on its keys (Ctrl+P) and as a call's arguments are typed, as IntelliJ's Parameter Info.
   * None: no Parameter Info.
   */
  parameterInfo?: AskSignatures;
  /**
   * Where the name at a place is that Rename renames, and what renames it everywhere: in place on
   * its keys (Shift+F6), as IntelliJ's, when the document can be edited; the file's other `usages`
   * change as it's typed. None: no Rename.
   */
  renaming?: AskRenaming;
  /**
   * The edits that format the text, or the selection: Reformat Code on its keys (Ctrl+Alt+L), as
   * IntelliJ's, when the document can be edited. None: no Reformat Code.
   */
  format?: AskFormat;
  /** What's pasted, formatted, when the document can be edited. None: it stays as it was copied. */
  formatPasted?: AskPasted;
  /**
   * Where the text folds, given it: asked as it opens, and once an edit has settled. Where it says
   * nothing on a line, or with none, the language's grammar says.
   */
  folds?: AskFolds;
  /**
   * The kinds of parts that fold as a file first opens, where `folds` answers; none by default. A
   * document with an editor before, or left in an earlier run, opens as it was left. Read once.
   */
  foldedFirst?: () => readonly DefaultFold[];
  onRename?: Rename;
  /** The counts of problems in the corner clicked: IntelliJ's shows the Problems tool window. */
  onShowProblems?: () => void;
  /** A gutter marker clicked: go where it says. */
  onMark?: (mark: Mark) => void;
  /**
   * Text annotations in the gutter, before the line numbers, as IntelliJ's Annotate: what asks for
   * them, given the text, as they're shown and once an edit has settled. Read reactively. None:
   * none shown.
   */
  annotate?: () => AskAnnotation | undefined;
  /**
   * Where the caret is, zero-based, and what's selected, if anything: as the editor opens, and each
   * time either changes.
   */
  onCaret?: (at: { line: number; column: number }, selected: Selected | undefined) => void;
  /**
   * The caret left its line by a click, or by going to the text's start or end: where it was, a
   * place for Back, as IntelliJ counts those moves (`leaves.ts`).
   */
  onLeave?: (from: { line: number; column: number }) => void;
  /** The keys of the editor's actions, from the keymap. Read reactively. Default: IntelliJ's. */
  keys?: () => EditorKeys;
  /** The keymap's mouse shortcuts, as the editor needs them. Read as it's used. None: none. */
  mouse?: () => EditorMouse;
}

/**
 * The keymap's mouse shortcuts, for an editor. The app runs them (its mouse dispatcher), at the
 * caret, as IntelliJ's IdeMouseEventDispatcher does once its EditorImpl has moved the caret.
 */
export interface EditorMouse extends CaretMouse {
  /** Whether a press of one of the first three buttons is a shortcut's: the caret goes there. */
  isShortcut: (event: MouseEvent) => boolean;
  /**
   * Whether the modifiers held are a click's of Go to Declaration: the word under the pointer
   * shows as a link (IntelliJ's `matchActionMouseShortcutsModifiers`).
   */
  isLink: (event: MouseEvent | KeyboardEvent) => boolean;
}

/**
 * The keys of the editor's own actions, as CodeMirror writes them (`Mod-b`, `Ctrl-k Ctrl-t`); an
 * action not given keeps IntelliJ's.
 */
export interface EditorKeys {
  goToDefinition?: readonly string[];
  /** Go to Implementation(s) and Go to Type Declaration, of the symbol at the caret. */
  goToImplementation?: readonly string[];
  goToTypeDeclaration?: readonly string[];
  /** Go to Super Method: what the member or type at the caret implements or overrides. */
  goToSuperMethod?: readonly string[];
  /** Next Method and Previous Method: the caret to the next or previous member or type. */
  methodDown?: readonly string[];
  methodUp?: readonly string[];
  findUsages?: readonly string[];
  showUsages?: readonly string[];
  /** Highlight Usages in File: the symbol's at the caret, kept as it moves on. */
  highlightUsages?: readonly string[];
  find?: readonly string[];
  replace?: readonly string[];
  /** Basic code completion: what can go at the caret. */
  complete?: readonly string[];
  /** Type-Matching completion: only what's of the type expected at the caret. */
  completeMatching?: readonly string[];
  /** Quick Documentation: what the symbol at the caret is. */
  quickDocumentation?: readonly string[];
  /** Quick Definition: where the symbol at the caret is defined, in a popup. */
  quickDefinition?: readonly string[];
  /** Parameter Info: what's called at the caret. */
  parameterInfo?: readonly string[];
  /** Rename: the name at the caret, everywhere it's used. */
  rename?: readonly string[];
  /** Reformat Code: the text, or the selection, formatted. */
  format?: readonly string[];
  /** Collapse and Expand: the part around the caret, folded; the one on its line, unfolded. */
  fold?: readonly string[];
  unfold?: readonly string[];
  /** Collapse All and Expand All. */
  foldAll?: readonly string[];
  unfoldAll?: readonly string[];
  /** Show Context Actions: what can be done at the caret (a problem's fixes). */
  contextActions?: readonly string[];
  /** Next and Previous Highlighted Error: the next problem, or the previous. */
  nextProblem?: readonly string[];
  previousProblem?: readonly string[];
  /** Next and Previous Change: the lines changed since the last commit; Rollback Lines puts them back. */
  nextChange?: readonly string[];
  previousChange?: readonly string[];
  rollBackLines?: readonly string[];
  /** Include Lines into Commit and Exclude Lines from Commit: the changed lines selected. */
  includeLines?: readonly string[];
  excludeLines?: readonly string[];
  /** Comment with Line Comment and with Block Comment: the lines, or the selection, (un)commented. */
  lineComment?: readonly string[];
  blockComment?: readonly string[];
  /** Move Line Up and Down: the caret's line, or the selection's, swapped with the next one. */
  moveLineUp?: readonly string[];
  moveLineDown?: readonly string[];
  /** Move Statement Up and Down: the whole statements there swapped with what's beyond them. */
  moveStatementUp?: readonly string[];
  moveStatementDown?: readonly string[];
  /** Delete Line: the caret's line, or the selection's, gone; the caret at its column below. */
  deleteLine?: readonly string[];
  /** Start New Line: an indented line after the caret's, the caret on it. */
  startNewLine?: readonly string[];
  /** Start New Line Before Current: an indented line before the caret's, the caret on it. */
  startNewLineBefore?: readonly string[];
  /** Split Line: Enter, the caret staying where it was. */
  splitLine?: readonly string[];
  /** Join Lines: the caret's line and the next, or the selection's lines, made one. */
  joinLines?: readonly string[];
  /** Add Review Note: a field for one, under the caret's line or the selection. */
  addNote?: readonly string[];
  /** Toggle Case: the selection, or the word at the caret, in lower case or upper. */
  toggleCase?: readonly string[];
  /** Cyclic Expand Word: the word before the caret completed from the text's, back or on. */
  expandWord?: readonly string[];
  expandWordBackward?: readonly string[];
  /** Move Caret to Matching Brace: from a bracket at the caret to the one it pairs with. */
  matchBrace?: readonly string[];
  /**
   * Move Caret to Code Block Start and End: to the start or end of the block the caret's in; or
   * selecting to it.
   */
  codeBlockStart?: readonly string[];
  codeBlockEnd?: readonly string[];
  codeBlockStartWithSelection?: readonly string[];
  codeBlockEndWithSelection?: readonly string[];
  /** Extend Selection and Shrink Selection: the word, then each larger piece of code, and back. */
  extendSelection?: readonly string[];
  shrinkSelection?: readonly string[];
  /** Scroll Up and Scroll Down: the text a line, the caret staying. */
  scrollUp?: readonly string[];
  scrollDown?: readonly string[];
  /** Scroll to Center: the caret's line to the middle. */
  scrollToCenter?: readonly string[];
  /** Move Caret to Page Top and Bottom: to the first or last line in view; or selecting to it. */
  pageTop?: readonly string[];
  pageBottom?: readonly string[];
  pageTopWithSelection?: readonly string[];
  pageBottomWithSelection?: readonly string[];
  /**
   * Add Selection for Next Occurrence, Unselect Occurrence and Select All Occurrences: carets on
   * the selection's matches, or the word's at the caret.
   */
  selectNextOccurrence?: readonly string[];
  unselectOccurrence?: readonly string[];
  selectAllOccurrences?: readonly string[];
  /** Add Carets to Ends of Selected Lines: a caret at the end of each line selected. */
  addCaretsToLineEnds?: readonly string[];
  /** IntelliJ's `EditorToggleColumnMode`. */
  toggleColumnMode?: readonly string[];
  /**
   * Clone Caret Above and Below. With none, IntelliJ's double Ctrl (Alt on macOS) held with Up or
   * Down runs them (`cloneGesture`).
   */
  cloneCaretAbove?: readonly string[];
  cloneCaretBelow?: readonly string[];
  /** None when the app's own Edit → Undo and Redo run them, through `editorHistory`. */
  undo?: readonly string[];
  redo?: readonly string[];
}

/** IntelliJ's keys. */
export const DEFAULT_KEYS: Required<EditorKeys> = {
  goToDefinition: ['Mod-b'],
  goToImplementation: ['Mod-Alt-b'],
  goToTypeDeclaration: ['Mod-Shift-b'],
  goToSuperMethod: ['Mod-u'],
  methodDown: ['Alt-ArrowDown'],
  methodUp: ['Alt-ArrowUp'],
  findUsages: ['Alt-F7'],
  showUsages: ['Mod-Alt-F7'],
  highlightUsages: ['Mod-Shift-F7'],
  find: ['Mod-f'],
  replace: ['Mod-r'],
  complete: ['Ctrl-Space'],
  completeMatching: ['Ctrl-Shift-Space'],
  quickDocumentation: ['Ctrl-q'],
  quickDefinition: ['Ctrl-Shift-i'],
  parameterInfo: ['Ctrl-p'],
  rename: ['Shift-F6'],
  format: ['Mod-Alt-l'],
  // Shift with a character as CodeMirror finds it: the key's own, Shift held (`-` for `_`).
  fold: ['Mod--'],
  unfold: ['Mod-='],
  foldAll: ['Mod-Shift--'],
  unfoldAll: ['Mod-Shift-='],
  contextActions: ['Alt-Enter'],
  nextProblem: ['F2'],
  previousProblem: ['Shift-F2'],
  nextChange: ['Mod-Alt-Shift-ArrowDown'],
  previousChange: ['Mod-Alt-Shift-ArrowUp'],
  rollBackLines: ['Mod-Alt-z'],
  includeLines: [],
  excludeLines: [],
  lineComment: ['Mod-/'],
  blockComment: ['Mod-Shift-/'],
  moveLineUp: ['Alt-Shift-ArrowUp'],
  moveLineDown: ['Alt-Shift-ArrowDown'],
  moveStatementUp: ['Mod-Shift-ArrowUp'],
  moveStatementDown: ['Mod-Shift-ArrowDown'],
  deleteLine: ['Mod-y'],
  startNewLine: ['Shift-Enter'],
  startNewLineBefore: ['Mod-Alt-Enter'],
  splitLine: ['Mod-Enter'],
  joinLines: ['Ctrl-Shift-j'],
  addNote: ['Mod-Alt-c'],
  toggleCase: ['Mod-Shift-u'],
  expandWord: ['Alt-/'],
  expandWordBackward: ['Alt-Shift-/'],
  matchBrace: ['Mod-Shift-m'],
  codeBlockStart: ['Mod-['],
  codeBlockEnd: ['Mod-]'],
  codeBlockStartWithSelection: ['Mod-Shift-['],
  codeBlockEndWithSelection: ['Mod-Shift-]'],
  extendSelection: ['Mod-w'],
  shrinkSelection: ['Mod-Shift-w'],
  scrollUp: ['Ctrl-ArrowUp'],
  scrollDown: ['Ctrl-ArrowDown'],
  scrollToCenter: ['Ctrl-m'],
  pageTop: ['Mod-PageUp'],
  pageBottom: ['Mod-PageDown'],
  pageTopWithSelection: ['Mod-Shift-PageUp'],
  pageBottomWithSelection: ['Mod-Shift-PageDown'],
  selectNextOccurrence: ['Alt-j'],
  unselectOccurrence: ['Alt-Shift-j'],
  selectAllOccurrences: ['Mod-Alt-Shift-j'],
  addCaretsToLineEnds: ['Alt-Shift-g'],
  toggleColumnMode: ['Alt-Shift-Insert'],
  cloneCaretAbove: [],
  cloneCaretBelow: [],
  undo: ['Mod-z'],
  redo: ['Mod-Shift-z'],
};

/**
 * Undoes or redoes in the editor `element` is in (the focused one, say), as Edit → Undo and Redo
 * do; returns whether it's in an editor with an undo history, which takes it even with nothing to
 * undo.
 */
export function editorHistory(element: Element, action: 'undo' | 'redo'): boolean {
  const editor = element.closest('.cm-editor');
  const view = editor && EditorView.findFromDOM(editor as HTMLElement);
  const own = view?.state.facet(textHistory)[0];
  if (own) {
    own.step(action);
    return true;
  }
  if (!view?.state.field(historyField, false)) return false;
  (action === 'undo' ? undo : redo)(view);
  return true;
}

/** Focus requests already taken (`focus`): a later editor given one again leaves the focus. */
const taken = new WeakSet<object>();
/** IntelliJ's default vertical scroll offset, in lines: kept in view around the caret's. */
const SCROLL_OFFSET = 1;

/**
 * IntelliJ's `CENTER_UP` and `CENTER_DOWN` (`ScrollPositionCalculatorImpl.getVerticalOffset`, read
 * from its source): the place a third of the way down where it isn't in view with a line around
 * it, or where it's above that (below, for down); else no scroll. Where a third would hide that
 * line around it (an editor a few lines high), its middle.
 */
function centerScroll(view: EditorView, pos: number, down: boolean): StateEffect<unknown>[] {
  const lineHeight = view.defaultLineHeight;
  const height = view.scrollDOM.clientHeight;
  const target = view.lineBlockAt(pos).top;
  const viewTop = view.scrollDOM.getBoundingClientRect().top - view.documentTop;
  const topBound = target - SCROLL_OFFSET * lineHeight;
  const bottomBound = target + SCROLL_OFFSET * lineHeight + lineHeight;
  const third = target - height / 3;
  const center = third < topBound ? third : target - Math.max(0, height - lineHeight) / 2;
  const scroll =
    viewTop > topBound ||
    viewTop + height < bottomBound ||
    (down ? viewTop < center : viewTop > center);
  if (!scroll) return [];
  // CodeMirror places the caret's rectangle, which starts below its line's top where the line is
  // taller than the text; IntelliJ, the line's top. The gap, as a line in view has it.
  const shown = view.viewport.from;
  // The viewport's start is always drawn: it has a place.
  const caret = (view.coordsAtPos(shown, 1) as { top: number }).top;
  const gap = caret - view.documentTop - view.lineBlockAt(shown).top;
  return [EditorView.scrollIntoView(pos, { y: 'start', yMargin: target - center + gap })];
}

/** Positions already revealed (`reveal`), likewise: a later editor shows where the last was. */
const revealed = new WeakSet<object>();

/** What the main selection holds, if it holds anything. */
function selectedIn(state: EditorState): Selected | undefined {
  const { from, to, empty } = state.selection.main;
  if (empty) return undefined;
  return {
    // Code points, as IntelliJ's Character.codePointCount: not graphemes.
    chars: Array.from(state.sliceDoc(from, to)).length,
    lineBreaks: state.doc.lineAt(to).number - state.doc.lineAt(from).number,
  };
}

/**
 * A right press in the text puts the caret there, unless it's in the selection, which stays: as
 * IntelliJ's EditorImpl (`myKeepSelectionOnMousePress`, read from its source), for the context
 * menu to act there. The press is taken: Chromium's own would move the selection too (measured:
 * one in a selection let it go). The gutter's presses don't come here; its menu is its line's.
 */
function rightPress(event: MouseEvent, view: EditorView): void {
  event.preventDefault();
  // Not precise: the nearest position, never none.
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
  view.focus();
  const inside = view.state.selection.ranges.some(
    (range) => !range.empty && range.from <= pos && pos <= range.to,
  );
  if (!inside) view.dispatch({ selection: { anchor: pos }, userEvent: 'select.pointer' });
}

/** The word at a position in the editor, if there is one. */
/**
 * A mouse shortcut's press: puts the caret there, and nothing else (not CodeMirror's Ctrl+click,
 * another caret), for the shortcut to run at it as the button's let go. Back's and Forward's
 * buttons move none. Whether it was one.
 */
export function shortcutPress(
  event: MouseEvent,
  view: EditorView,
  mouse: EditorMouse | undefined,
): boolean {
  if (event.button > 2 || mouse?.isShortcut(event) !== true) return false;
  event.preventDefault();
  view.focus();
  // Not precise: the nearest position, never none.
  const anchor = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
  view.dispatch({ selection: { anchor }, userEvent: 'select.pointer' });
  return true;
}

function wordAt(view: EditorView, pos: number): string | undefined {
  const range = view.state.wordAt(pos);
  return range ? view.state.sliceDoc(range.from, range.to) : undefined;
}

export { variable };

/** The editor's look, from the theme's variables. */
/** The colour over noted lines. */
const NOTED = `color-mix(in srgb, ${variable('accent')} 18%, transparent)`;

export const theme = EditorView.theme({
  '&': {
    height: '100%',
    color: variable('text'),
    backgroundColor: variable('background'),
  },
  // No ligatures, as WebStorm's default.
  // No scrollbar taking room: the page draws its own over the content (@cerebro-ide/ui-scrollbar),
  // and its styles don't reach the shadow root.
  '.cm-scroller': {
    fontFamily: variable('font-mono'),
    fontVariantLigatures: 'none',
    scrollbarWidth: 'none',
  },
  // As WebStorm (measured): the numbers, room for gutter icons after them, then a line.
  '.cm-gutters': {
    backgroundColor: variable('background'),
    color: variable('editor-line-number'),
    border: 'none',
    borderRight: `1px solid ${variable('editor-gutter-line')}`,
  },
  // Annotate's columns, in the UI's font as IntelliJ's new UI draws them; each line's background
  // fills its height.
  '.cerebro-annotations': { fontFamily: variable('font'), fontSize: variable('font-size') },
  '.cerebro-annotations .cm-gutterElement': { display: 'flex' },
  // A hand over an annotation, as IntelliJ's: a click shows its commit.
  '.cerebro-annotation': {
    display: 'flex',
    alignItems: 'center',
    color: variable('annotations'),
    cursor: 'pointer',
  },
  '.cerebro-annotation--latest': { color: variable('annotations-latest') },
  '.cerebro-annotation__column': { flex: 'none', overflow: 'hidden', whiteSpace: 'pre' },
  '.cerebro-annotation__icon': {
    display: 'inline-flex',
    width: '14px',
    marginRight: '3px',
    verticalAlign: 'middle',
  },
  '.cerebro-annotation__icon svg': { width: '14px', height: '14px' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 42px 0 9px' },
  // With markers, they take the room after the numbers (their place in it is a claim).
  '.cm-lineNumbers:has(+ .cerebro-markers) .cm-gutterElement': { paddingRight: '6px' },
  // The chevrons, last, in the room after the numbers (or the markers: wider then, a claim).
  '.cm-lineNumbers:has(+ .cm-foldGutter) .cm-gutterElement': { paddingRight: '28px' },
  '.cm-foldGutter .cm-gutterElement': {
    width: '14px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  '.cerebro-fold': {
    display: 'flex',
    fill: 'none',
    stroke: variable('editor-fold'),
    cursor: 'pointer',
  },
  // An open one shows with the pointer over the gutter, as IntelliJ's new UI (a claim).
  '.cerebro-fold--open': { opacity: '0' },
  '.cm-gutters:hover .cerebro-fold--open': { opacity: '1' },
  // What's folded, boxed: FOLDED_TEXT_ATTRIBUTES and its border (the box's corners a claim).
  '.cerebro-folded': {
    color: variable('editor-folded'),
    backgroundColor: variable('editor-folded-background'),
    border: `1px solid ${variable('editor-folded-border')}`,
    borderRadius: '3px',
    margin: '0 1px',
    cursor: 'pointer',
  },
  // The lines under the pointer on the scrollbar: the editor's own, left of the bar, framed (a
  // claim: IntelliJ's `CODE_LENS_BORDER_COLOR` wasn't measured) and without a shadow, as IntelliJ's.
  '.cerebro-scrollbarPreview': {
    position: 'absolute',
    left: '0',
    zIndex: '200',
    overflow: 'hidden',
    border: `1px solid ${variable('tooltip-border')}`,
    borderRadius: '2px',
    backgroundColor: variable('background'),
    pointerEvents: 'none',
  },
  // A problem's message at its line's end in that preview, as IntelliJ's `EditorFragmentRenderer`
  // draws it (read from its source): 9px after the line, 6px inside, 6px between two, rounded, in
  // the warning notification's colours, its border IntelliJ's grey, the text 80% of the editor's.
  '.cerebro-scrollbarPreview__description': {
    marginLeft: '9px',
    padding: '0 6px',
    border: `1px solid ${variable('preview-description-border')}`,
    borderRadius: '3px',
    backgroundColor: variable('preview-description'),
    color: variable('text'),
    fontSize: '80%',
  },
  '.cerebro-scrollbarPreview__description + .cerebro-scrollbarPreview__description': {
    marginLeft: '6px',
  },
  '.cerebro-methodSeparator': { backgroundColor: variable('editor-gutter-line') },
  // The sticky lines, over the text and the gutters (200, CodeMirror's), staying at the scroll
  // area's corner. IntelliJ's have a line under the last; its colours here are a claim.
  '.cerebro-sticky': {
    position: 'sticky',
    top: '0',
    left: '0',
    width: '0',
    height: '0',
    zIndex: '201',
  },
  '.cerebro-sticky__line': {
    position: 'absolute',
    left: '0',
    display: 'flex',
    overflow: 'hidden',
    backgroundColor: variable('background'),
    whiteSpace: 'pre',
    cursor: 'pointer',
    userSelect: 'none',
  },
  '.cerebro-sticky__line:last-child': {
    boxShadow: `0 1px 0 ${variable('editor-gutter-line')}`,
  },
  '.cerebro-sticky__line:hover': { backgroundColor: variable('editor-active-line') },
  '.cerebro-sticky__gutter': {
    flex: 'none',
    boxSizing: 'border-box',
    borderRight: `1px solid ${variable('editor-gutter-line')}`,
    color: variable('editor-line-number'),
  },
  '.cerebro-sticky__number': {
    display: 'inline-block',
    boxSizing: 'border-box',
    textAlign: 'right',
  },
  // As the text's lines.
  '.cerebro-sticky__text': { flex: '1', minWidth: '0', overflow: 'hidden', padding: '0 2px' },
  '.cerebro-sticky__code': { display: 'inline-block' },
  // A folded part's lines under the pointer: the editor's own, framed as the tooltips are.
  '.cm-tooltip.cerebro-foldPeek': {
    border: `1px solid ${variable('tooltip-border')}`,
    boxShadow: variable('shadow'),
    overflow: 'hidden',
  },
  // Which lines the tests ran: a bar the line's height.
  '.cerebro-coverage__line': { display: 'block', width: '4px', height: '100%' },
  '.cerebro-coverage__line--covered': { backgroundColor: variable('icon-badge-success') },
  '.cerebro-coverage__line--partial': { backgroundColor: variable('icon-warning') },
  '.cerebro-coverage__line--missed': { backgroundColor: variable('icon-error') },
  // A bookmark's icon, as IntelliJ's (its colour a claim, not measured).
  '.cerebro-bookmarks .cm-gutterElement': { display: 'flex', alignItems: 'center' },
  '.cerebro-bookmark': {
    width: '12px',
    height: '12px',
    fill: 'none',
    stroke: variable('text-muted'),
    strokeWidth: '1',
    strokeLinejoin: 'round',
  },
  // IntelliJ's draws the character at three quarters of the icon's height, in the editor's font.
  '.cerebro-bookmark--mnemonic': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box',
    border: `1px solid ${variable('text-muted')}`,
    borderRadius: '2px',
    color: variable('text'),
    fontSize: '9px',
    lineHeight: '1',
  },
  // Review notes: the noted lines, their cards, and the gutter's "+" and icon (Cerebro's own).
  // An image, over the line's own colour (a diff's change's).
  '.cerebro-noted': {
    backgroundImage: `linear-gradient(${NOTED}, ${NOTED})`,
  },
  // In the room at the line numbers' right, so the text stays where it is without it.
  '.cm-lineNumbers + .cerebro-notes': { marginLeft: '-18px' },
  '.cerebro-notes .cm-gutterElement': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '18px',
  },
  '.cerebro-noteAdd': {
    width: '14px',
    height: '14px',
    borderRadius: '3px',
    backgroundColor: variable('accent'),
    color: '#ffffff',
    font: `600 12px/14px ${variable('font')}`,
    textAlign: 'center',
    cursor: 'pointer',
  },
  '.cerebro-noteIcon': { display: 'flex', cursor: 'pointer' },
  '.cerebro-noteIcon svg': {
    width: '14px',
    height: '14px',
    fill: 'none',
    stroke: variable('accent'),
    strokeWidth: '1.2',
    strokeLinejoin: 'round',
  },
  '.cerebro-noteRow': { display: 'flow-root' },
  '.cerebro-note': {
    boxSizing: 'border-box',
    position: 'sticky',
    left: 'calc(var(--cerebro-note-left, 0px) + 6px)',
    width: 'min(720px, var(--cerebro-note-room, 100%) - 24px)',
    margin: '4px 12px 8px 6px',
    padding: '8px 12px 10px',
    border: `1px solid ${variable('input-border')}`,
    borderLeft: `3px solid ${variable('accent')}`,
    borderRadius: '6px',
    backgroundColor: variable('panel'),
    color: variable('text'),
    font: `13px/1.4 ${variable('font')}`,
    whiteSpace: 'normal',
    cursor: 'default',
  },
  '.cerebro-note--sent': { borderLeftColor: variable('text-muted') },
  // Its actions below in a narrow pane.
  '.cerebro-note__head': { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0 8px' },
  '.cerebro-note__head .cerebro-note__lines': { flex: '1', whiteSpace: 'nowrap' },
  '.cerebro-note__lines': { color: variable('text-muted'), fontSize: '12px' },
  '.cerebro-note__action': {
    padding: '0',
    border: 'none',
    background: 'none',
    color: variable('text-muted'),
    font: 'inherit',
    fontSize: '12px',
    cursor: 'pointer',
  },
  '.cerebro-note__action:hover': { color: variable('text') },
  '.cerebro-note__text': { marginTop: '4px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  '.cerebro-note__field': {
    boxSizing: 'border-box',
    display: 'block',
    width: '100%',
    maxHeight: '33vh',
    margin: '6px 0 8px',
    padding: '4px 8px',
    border: `1px solid ${variable('input-border')}`,
    borderRadius: '4px',
    outline: 'none',
    backgroundColor: variable('input'),
    color: variable('text'),
    font: 'inherit',
    resize: 'none',
    fieldSizing: 'content',
  },
  '.cerebro-note__field:focus': { borderColor: variable('accent') },
  '.cerebro-note__buttons': { display: 'flex', alignItems: 'center', gap: '8px' },
  '.cerebro-note__button': {
    padding: '3px 12px',
    border: `1px solid ${variable('input-border')}`,
    borderRadius: '4px',
    background: 'none',
    color: variable('text'),
    font: 'inherit',
  },
  '.cerebro-note__button--default': {
    borderColor: variable('accent'),
    backgroundColor: variable('accent'),
    color: '#ffffff',
  },
  '.cerebro-note__button:disabled': { opacity: '0.5' },
  '.cerebro-markers .cm-gutterElement': {
    width: '36px',
    display: 'flex',
    alignItems: 'center',
  },
  // Its width kept with no bulb, so the text doesn't move as one shows.
  '.cerebro-bulbs': { width: '18px' },
  '.cerebro-bulbs .cm-gutterElement': { display: 'flex', alignItems: 'center' },
  '.cerebro-markers__line': { display: 'flex', gap: '2px' },
  '.cerebro-marker': { display: 'flex', cursor: 'pointer' },
  '.cerebro-swatches': { display: 'flex', gap: '2px' },
  '.cerebro-swatch': {
    position: 'relative',
    boxSizing: 'border-box',
    width: '10px',
    height: '10px',
    border: `1px solid ${variable('input-border')}`,
    borderRadius: '2px',
  },
  '.cerebro-swatch__picker': {
    position: 'absolute',
    inset: '-1px',
    width: '10px',
    height: '10px',
    padding: '0',
    border: 'none',
    opacity: '0',
    cursor: 'pointer',
  },
  // The bulb, in the problems' icons' colours (a claim: IntelliJ's own weren't measured).
  '.cerebro-bulb': { display: 'flex', cursor: 'pointer', '--bulb': variable('icon-warning') },
  '.cerebro-bulb--error': { '--bulb': variable('icon-error') },
  '.cerebro-bulb__glass': { fill: 'var(--bulb)' },
  '.cerebro-bulb__base': { fill: variable('text-muted') },
  '.cerebro-bulb__mark': { fill: '#ffffff' },
  // Code vision: in the inlays' colour, one size below the text's (HintUtil.getSize), a link's
  // colour under the pointer (CodeVisionThemeInfoProvider). The room between entries is a claim.
  '.cerebro-vision': {
    // As a line's, so it starts where the text does.
    padding: '0 2px',
    color: variable('editor-inlay'),
    whiteSpace: 'pre',
    userSelect: 'none',
    cursor: 'default',
  },
  // The entries smaller, not the indent, which stays as wide as the text's.
  '.cerebro-vision__entry': { fontSize: 'calc(1em - 1px)', cursor: 'pointer' },
  '.cerebro-vision__entry + .cerebro-vision__entry': { marginLeft: '1.5ch' },
  '.cerebro-vision__entry:hover': { color: variable('link') },
  // Inlay hints: as code vision's words. (IntelliJ's have a background too, not measured.)
  '.cerebro-inlay': {
    color: variable('editor-inlay'),
    fontSize: 'calc(1em - 1px)',
    whiteSpace: 'pre',
    userSelect: 'none',
  },
  '.cerebro-marker--i': {
    '--marker': variable('editor-marker-i'),
    '--marker-disc': variable('editor-marker-i-disc'),
  },
  '.cerebro-marker--o': {
    '--marker': variable('editor-marker-o'),
    '--marker-disc': variable('editor-marker-o-disc'),
  },
  '.cerebro-marker--up': { '--marker-arrow': variable('editor-marker-up') },
  '.cerebro-marker--down': { '--marker-arrow': variable('editor-marker-down') },
  '.cerebro-marker__disc': { fill: 'var(--marker-disc)' },
  '.cerebro-marker__mark': { fill: 'var(--marker)' },
  // WebStorm's green (a claim: not measured), the badges' of success.
  '.cerebro-marker__run': { fill: variable('icon-badge-success') },
  '.cerebro-marker__failed': { fill: variable('icon-error') },
  '.cerebro-marker__arrow': { fill: 'var(--marker-arrow)' },
  // The caret in the text's colour: CodeMirror's own is black, unseen on the dark theme.
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: variable('text') },
  // Find and Replace: the bar over the editor, and the matches it highlights.
  '.cm-panels': { backgroundColor: variable('panel'), color: variable('text') },
  '.cm-panels-top': { borderBottom: `1px solid ${variable('separator')}` },
  // No line of a panel's that takes no room, nor CodeMirror's own, silver, over the breadcrumbs.
  '.cm-panels-top:not(:has(> :not([hidden])))': { borderBottom: 'none' },
  '.cm-panels-bottom': { borderTop: 'none' },
  // The breadcrumbs, in the UI's font; their sizes and colours are a claim. Not a panel's colour:
  // part of the text's area.
  '.cerebro-breadcrumbs': {
    display: 'flex',
    alignItems: 'center',
    height: '24px',
    padding: '0 6px',
    backgroundColor: variable('background'),
    color: variable('text-muted'),
    fontFamily: variable('font'),
    fontSize: variable('font-size'),
    whiteSpace: 'nowrap',
    userSelect: 'none',
  },
  '.cerebro-breadcrumbs[hidden]': { display: 'none' },
  '.cerebro-breadcrumbs--bottom': { borderTop: `1px solid ${variable('editor-gutter-line')}` },
  // A long name is cut short, and leaves room for the others'.
  '.cerebro-breadcrumbs__crumb': {
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    padding: '0 4px',
    cursor: 'pointer',
  },
  '.cerebro-breadcrumbs__crumb:hover': { color: variable('text') },
  '.cerebro-breadcrumbs__crumb:last-child': { color: variable('text') },
  '.cerebro-breadcrumbs__crumb + .cerebro-breadcrumbs__crumb::before': {
    content: '"›"',
    marginRight: '8px',
    color: variable('text-muted'),
  },
  '.cerebro-find': {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    padding: '4px 8px',
    fontFamily: variable('font'),
    fontSize: variable('font-size'),
  },
  '.cerebro-find__row': { display: 'flex', alignItems: 'center', gap: '4px' },
  '.cerebro-find__field': {
    flex: '0 1 320px',
    minWidth: '80px',
    height: '24px',
    padding: '0 6px',
    border: `1px solid ${variable('input-border')}`,
    borderRadius: '4px',
    background: variable('input'),
    color: variable('text'),
    font: 'inherit',
    outline: 'none',
  },
  '.cerebro-find__field:focus': { borderColor: variable('accent') },
  '.cerebro-find__option, .cerebro-find__button': {
    minWidth: '24px',
    height: '22px',
    padding: '0 4px',
    border: '1px solid transparent',
    borderRadius: '4px',
    background: 'none',
    color: variable('icon'),
    font: 'inherit',
  },
  '.cerebro-find__option': { fontFamily: variable('font-mono'), fontSize: '12px' },
  '.cerebro-find__option svg': { display: 'block', margin: '0 auto' },
  '.cerebro-find__option:hover, .cerebro-find__button:hover': { background: variable('hover') },
  '.cerebro-find__option[aria-pressed="true"]': {
    borderColor: variable('accent'),
    background: variable('selected'),
    color: variable('text'),
  },
  '.cerebro-find__count': { minWidth: '80px', padding: '0 8px', color: variable('text-muted') },
  '.cerebro-find__close': { marginLeft: 'auto' },
  '.cm-searchMatch': { backgroundColor: variable('search-match') },
  '.cm-searchMatch-selected': { backgroundColor: variable('search-match-selected') },
  '.cm-line': { padding: '0 2px' },
  '.cerebro-activeLine': { backgroundColor: variable('editor-active-line') },
  // The symbol at the caret, where it's read and where it's written, as IntelliJ's.
  '.cerebro-usage': { backgroundColor: variable('editor-usage') },
  '.cerebro-usage--write': { backgroundColor: variable('editor-usage-write') },
  // A TODO in a comment, over the syntax's colour.
  '.cerebro-todo, .cerebro-todo *': { color: variable('editor-todo') },
  '.cerebro-brace': { backgroundColor: variable('editor-brace') },
  '.cerebro-brace--unmatched': { backgroundColor: variable('editor-brace-unmatched') },
  // The symbol whose breadcrumb the pointer is on: in the usages' colour, a claim.
  '.cerebro-pointed': { backgroundColor: variable('editor-usage') },
  // Their marks over the scrollbar's band: in the thumb's 10px, 2px from the edge (where in the band
  // is a claim; IntelliJ's stripe is 14px beside its thumb), under the thumb, never in the way.
  '.cerebro-stripe': {
    position: 'absolute',
    right: '2px',
    width: '10px',
    pointerEvents: 'none',
  },
  '.cerebro-stripeMark': {
    position: 'absolute',
    left: '0',
    right: '0',
    // The stripe lets the pointer through to the scrollbar; its marks take clicks.
    pointerEvents: 'auto',
  },
  // The lines changed since the last commit: a bar at the gutter's edge, over the room after the
  // chevrons, so the text stays where it was; a triangle where lines are gone.
  '.cerebro-changes': { width: '5px', marginLeft: '-5px' },
  '.cerebro-change': { position: 'relative', cursor: 'pointer' },
  // Over the caret's line's own colour, in the gutter.
  ...Object.fromEntries(
    (['inserted', 'modified', 'whitespace'] as const).map((kind) => [
      `.cerebro-changes .cerebro-change--${kind}, .cerebro-changeMark.cerebro-change--${kind}`,
      { backgroundColor: variable(`editor-change-${kind}`) },
    ]),
  ),
  '.cerebro-change--deleted::before': {
    content: '""',
    position: 'absolute',
    top: '-4px',
    left: '0',
    borderStyle: 'solid',
    borderWidth: '4px 0 4px 6px',
    borderColor: `transparent transparent transparent ${variable('editor-change-deleted')}`,
  },
  '.cerebro-change--below::before': { top: 'auto', bottom: '-4px' },
  // Left out of the commit: hollow, as IntelliJ's.
  ...Object.fromEntries(
    (['inserted', 'modified'] as const).map((kind) => {
      const colour = variable(`editor-change-${kind}`);
      return [
        `.cerebro-change--${kind}.cerebro-change--out`,
        {
          backgroundColor: 'transparent',
          boxShadow: `inset 1px 0 0 ${colour}, inset -1px 0 0 ${colour}`,
        },
      ];
    }),
  ),
  '.cerebro-change--deleted.cerebro-change--out::before': { opacity: '0.45' },
  // On the stripe, at the band's left, beside the others' marks.
  '.cerebro-changeMark': { right: 'auto', width: '3px' },
  '.cerebro-changeMark.cerebro-change--deleted': {
    backgroundColor: variable('editor-change-deleted'),
  },
  '.cerebro-changeMark::before': { display: 'none' },
  '.cerebro-changed': { fontFamily: variable('font'), fontSize: variable('font-size') },
  '.cerebro-changed__toolbar': {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    padding: '2px 4px',
  },
  '.cerebro-changed__code': {
    maxWidth: '900px',
    maxHeight: '300px',
    overflow: 'auto',
    borderTop: `1px solid ${variable('tooltip-border')}`,
  },
  '.cerebro-usageMark': { backgroundColor: variable('editor-usage-stripe') },
  // A mark is 2px high: easier to hit with 2px more on each side.
  '.cerebro-stripeMark::before': {
    content: '""',
    position: 'absolute',
    inset: '-2px 0',
  },
  '.cerebro-usageMark--write': { backgroundColor: variable('editor-usage-stripe-write') },
  // Problems, as IntelliJ's: a wave under an error or a warning, a weak warning's paler; a light
  // theme's warning a background instead; unused code greyed, deprecated code struck out.
  '.cerebro-problem--error, .cerebro-problem--warning, .cerebro-problem--weak': {
    textDecorationLine: 'underline',
    textDecorationStyle: 'wavy',
    textDecorationSkipInk: 'none',
    textUnderlineOffset: '3px',
  },
  // A typo's wave, as a problem's.
  '.cerebro-typo': {
    textDecoration: `underline wavy ${variable('editor-typo')}`,
    textDecorationSkipInk: 'none',
    textUnderlineOffset: '3px',
  },
  '.cerebro-problem--error': { textDecorationColor: variable('editor-error') },
  '.cerebro-problem--warning': {
    textDecorationColor: variable('editor-warning'),
    backgroundColor: variable('editor-warning-background'),
  },
  '.cerebro-problem--weak': { textDecorationColor: variable('editor-weak') },
  '.cerebro-problem--unused, .cerebro-problem--unused *': { color: variable('editor-unused') },
  '.cerebro-problem--deprecated': {
    textDecorationLine: 'line-through',
    textDecorationColor: variable('editor-deprecated'),
  },
  '.cerebro-problemMark--error': { backgroundColor: variable('editor-error-stripe') },
  '.cerebro-problemMark--warning': { backgroundColor: variable('editor-warning-stripe') },
  '.cerebro-problemMark--weak': { backgroundColor: variable('editor-weak-stripe') },
  // A problem's message under the pointer: as the app's tooltips (`@cerebro-ide/ui-tooltip`). The
  // Quick Documentation, Parameter Info and hints at the caret look the same.
  '.cm-tooltip.cm-tooltip-hover, .cm-tooltip.cerebro-quickDoc, .cm-tooltip.cm-completionInfo, .cm-tooltip.cerebro-quickDef, .cm-tooltip.cerebro-changed, .cm-tooltip.cerebro-parameterInfo, .cm-tooltip.cerebro-hint':
    {
      backgroundColor: variable('tooltip'),
      color: variable('text'),
      border: `1px solid ${variable('tooltip-border')}`,
      borderRadius: '4px',
      boxShadow: variable('shadow'),
    },
  // The completion list, as IntelliJ's: the popups' look, in the editor's font, a type to the right.
  '.cm-tooltip.cm-tooltip-autocomplete': {
    backgroundColor: variable('panel'),
    color: variable('text'),
    border: `1px solid ${variable('separator')}`,
    borderRadius: '4px',
    boxShadow: variable('shadow'),
  },
  // The documentation of the one selected, beside the list.
  '.cm-tooltip.cm-completionInfo': { padding: '0', margin: '0 4px', whiteSpace: 'normal' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    borderRadius: '4px',
    fontFamily: variable('font-mono'),
    maxHeight: '300px',
    minWidth: '300px',
    padding: '4px 0',
    // The page's own scrollbars don't reach the shadow root: a thin one, in their colour.
    scrollbarWidth: 'thin',
    scrollbarColor: `${variable('scrollbar')} transparent`,
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    padding: '0 8px',
    lineHeight: variable('menu-item-height'),
  },
  // More specific than CodeMirror's own, which is blue.
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: variable('menu-highlight'),
    color: variable('text'),
  },
  '.cerebro-completionKind': {
    display: 'flex',
    flex: 'none',
    width: '16px',
    color: variable('text-muted'),
  },
  '.cm-completionMatchedText': {
    textDecoration: 'none',
    color: variable('accent'),
    fontWeight: '600',
  },
  '.cm-completionDetail': {
    marginLeft: 'auto',
    paddingLeft: '24px',
    fontStyle: 'normal',
    color: variable('text-muted'),
  },
  // A problem's message and the documentation, in one tooltip: a line between.
  '.cm-tooltip-section:not(:first-child)': {
    borderTop: `1px solid ${variable('tooltip-border')}`,
  },
  ...documentationStyles,
  // The name being renamed, boxed (a claim: IntelliJ's box, in the accent colour, not measured).
  '.cerebro-rename': { outline: `1px solid ${variable('accent')}`, borderRadius: '2px' },
  '.cerebro-rename--empty': { display: 'inline-block', width: '2px', height: '1em' },
  // Quick Definition's popup: its title, the symbol and its file, then the lines (IntelliJ's is
  // 600 by 400 at most).
  '.cerebro-quickDef': {
    display: 'flex',
    flexDirection: 'column',
    width: '600px',
    maxHeight: '400px',
    fontFamily: variable('font'),
    fontSize: variable('font-size'),
  },
  '.cerebro-quickDef__title': { padding: '6px 10px', fontWeight: '600' },
  '.cerebro-quickDef__header': {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    padding: '4px 10px',
    borderTop: `1px solid ${variable('tooltip-border')}`,
    borderBottom: `1px solid ${variable('tooltip-border')}`,
  },
  '.cerebro-quickDef__entry': { display: 'flex', flex: '1', gap: '16px' },
  '.cerebro-quickDef__file': { color: variable('text-muted'), marginLeft: 'auto' },
  // Several definitions: the list to choose from, then Back, "1/2" and Forward, as IntelliJ's.
  '.cerebro-quickDef__chooser': {
    flex: '1',
    height: '24px',
    padding: '0 4px',
    border: `1px solid ${variable('input-border')}`,
    borderRadius: '4px',
    background: variable('input'),
    color: variable('text'),
    font: 'inherit',
  },
  '.cerebro-quickDef__count': { color: variable('text-muted'), fontVariantNumeric: 'tabular-nums' },
  '.cerebro-quickDef__code': { minHeight: '0', overflow: 'auto', padding: '4px 0' },
  // A hint at the caret: why there's nothing to rename, the lines Reformat Code changed.
  '.cerebro-hint': {
    padding: '6px 10px',
    maxWidth: '500px',
    fontFamily: variable('font'),
    fontSize: variable('font-size'),
  },
  // Parameter Info, as IntelliJ's: a line per signature, in the editor's font.
  '.cerebro-parameterInfo': {
    padding: '4px 8px',
    fontFamily: variable('font-mono'),
    fontSize: variable('font-size'),
    lineHeight: '1.5',
    whiteSpace: 'pre',
  },
  // With more than one, the call's own apart from the others (a claim: IntelliJ's shows the others
  // dimmed when the arguments rule them out).
  '.cerebro-parameterInfo:has(.cerebro-parameterInfo__signature--current) .cerebro-parameterInfo__signature:not(.cerebro-parameterInfo__signature--current)':
    { color: variable('text-muted') },
  // The tooltips of the marks under the pointer on the scrollbar, left of it: as the app's.
  '.cerebro-stripeTooltip': {
    position: 'absolute',
    zIndex: '200',
    maxWidth: '600px',
    padding: '4px 0',
    backgroundColor: variable('tooltip'),
    color: variable('text'),
    border: `1px solid ${variable('tooltip-border')}`,
    borderRadius: '4px',
    boxShadow: variable('shadow'),
    fontFamily: variable('font'),
    fontSize: variable('font-size'),
    pointerEvents: 'none',
  },
  // One a row, a line between them, as IntelliJ's composite tooltip.
  '.cerebro-stripeTooltip__text': {
    padding: '4px 12px',
    whiteSpace: 'pre-wrap',
  },
  '.cerebro-stripeTooltip__text + .cerebro-stripeTooltip__text': {
    borderTop: `1px solid ${variable('tooltip-border')}`,
  },
  '.cerebro-problemTooltip': {
    padding: '8px 12px',
    maxWidth: '600px',
    fontFamily: variable('font'),
    fontSize: variable('font-size'),
    whiteSpace: 'pre-wrap',
  },
  // IntelliJ's inspection widget: the counts, top right, over the text.
  '.cerebro-problems': {
    position: 'absolute',
    top: '4px',
    right: '16px',
    zIndex: '5',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '2px 4px',
    borderRadius: '4px',
    backgroundColor: variable('background'),
    fontFamily: variable('font'),
    fontSize: variable('font-size'),
    color: variable('text'),
  },
  '.cerebro-problems[hidden]': { display: 'none' },
  '.cerebro-problems__count, .cerebro-problems__ok': {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
  },
  '.cerebro-problems__arrow': {
    display: 'flex',
    padding: '0',
    border: 'none',
    borderRadius: '4px',
    background: 'none',
    cursor: 'pointer',
  },
  '.cerebro-problems__arrow:hover': { backgroundColor: variable('hover') },
  '.cerebro-problems__count--opens': { cursor: 'pointer' },
  '.cerebro-problemIcon__ok': {
    fill: 'none',
    stroke: variable('icon-ok'),
    strokeWidth: '2',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  '.cerebro-problemIcon__typo': {
    fill: 'none',
    stroke: variable('editor-typo'),
    strokeWidth: '1.5',
    strokeLinecap: 'round',
  },
  '.cerebro-problemIcon__chevron': {
    fill: 'none',
    stroke: variable('icon'),
    strokeLinecap: 'round',
  },
  // A word with a definition, under the pointer with Ctrl or Cmd held: the link colour over the
  // syntax's, underlined.
  '.cerebro-link, .cerebro-link *': {
    color: variable('editor-link'),
    textDecoration: 'underline',
    cursor: 'pointer',
  },
  '.cm-activeLine': { backgroundColor: 'transparent' },
  '.cm-activeLineGutter': {
    backgroundColor: variable('editor-active-line'),
    color: variable('editor-line-number-active'),
  },
  // As specific as CodeMirror's own rule for a focused editor's selection, a light lavender,
  // which would otherwise win while the editor has the focus.
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
    { backgroundColor: variable('editor-selection') },
  '&.cm-focused': { outline: 'none' },
});

/**
 * The selection, drawn by CodeMirror as a rectangle per part (the first line's end, the lines
 * between, the last line's start), plus a thin strip over each seam between two parts. Where a
 * seam falls inside a device pixel (a fractional display scale), both parts' edges are
 * anti-aliased and the background showed through as a dark line (measured). The strip lies within
 * both parts, so it never shows outside the selection.
 */
/**
 * Marks the gutters as what scrollbars avoid (`@cerebro-ide/ui-scrollbar`): the horizontal one
 * starts after them, as IntelliJ's. Again after each update, in case they were drawn anew. Goes
 * after `lineNumbers()`.
 */
export const gutterObstacle = ViewPlugin.define((view) => {
  // After the line numbers' plugin, which made the gutters: none, with a diff's line numbers off.
  const mark = () => {
    view.dom.querySelector('.cm-gutters')?.setAttribute('data-scrollbar-obstacle', '');
  };
  mark();
  return { update: mark };
});

/** The braces at the caret, each with its pair, as IntelliJ's: one with none is marked as such. */
const matchedBraces: Extension = bracketMatching({
  renderMatch: ({ start, end, matched }) =>
    [start, end ?? []]
      .flat()
      .map(({ from, to }) => (matched ? brace : lonelyBrace).range(from, to)),
});
const brace = Decoration.mark({ class: 'cerebro-brace' });
const lonelyBrace = Decoration.mark({ class: 'cerebro-brace--unmatched' });

/**
 * Given the focus by the element's own `focus()`, as a popup closing gives it back, the browser puts
 * the caret at the text's start. CodeMirror takes that back only within 200 ms of the focus
 * (`readSelectionRange`, 6.43): on a busy machine the caret stayed there (measured: Find Usages after
 * a popup, on macOS's CI, searched for the file's first word). So it's put back at once; not when
 * pressed with the mouse, which places it: CodeMirror then took a Home within the 200 ms for the
 * browser's move, and undid it.
 */
const keptOnFocus = EditorView.domEventObservers({
  focus: (_event, view) => {
    if (!view.contentDOM.matches(':active')) view.focus();
  },
});

export const selection: Extension = [
  matchedBraces,
  keptOnFocus,
  drawSelection(),
  layer({
    above: false,
    class: 'cm-selectionLayer',
    update: (update) =>
      update.docChanged || update.selectionSet || update.viewportChanged || update.geometryChanged,
    markers: (view) =>
      view.state.selection.ranges.flatMap((range) => {
        const parts = RectangleMarker.forRange(view, 'cm-selectionBackground', range);
        return parts.slice(1).flatMap((below, i) => {
          const above = parts[i] as RectangleMarker;
          const left = Math.max(above.left, below.left);
          const right = Math.min(
            above.left + Number(above.width),
            below.left + Number(below.width),
          );
          const seam = above.top + above.height;
          return right > left
            ? [new RectangleMarker('cm-selectionBackground', left, seam - 1, right - left, 2)]
            : [];
        });
      }),
  }),
];

/**
 * The caret's line, highlighted as IntelliJ's: a layer beneath the selection's, so a selection on
 * that line shows. CodeMirror's own (`highlightActiveLine`) paints the line itself, which is above
 * the selection layer, and hid it: a double-clicked word showed nothing (measured in the test).
 */
export const activeLine: Extension = layer({
  above: false,
  class: 'cerebro-activeLineLayer',
  update: (update) =>
    update.docChanged || update.selectionSet || update.viewportChanged || update.geometryChanged,
  markers: (view) => {
    // The layer's origin, as CodeMirror places its markers: the scroller's corner, scrolled.
    const scroller = view.scrollDOM.getBoundingClientRect();
    const content = view.contentDOM.getBoundingClientRect();
    const top = view.documentTop - scroller.top + view.scrollDOM.scrollTop;
    const left = content.left - scroller.left + view.scrollDOM.scrollLeft;
    const lines = new Set(view.state.selection.ranges.map((range) => view.lineBlockAt(range.head)));
    // The line's text only: a block widget above it (code vision's) is in its block, not the line.
    const texts = [...lines].flatMap((block) =>
      typeof block.type === 'number'
        ? [block]
        : block.type.filter((b) => b.type === BlockType.Text),
    );
    return texts.map(
      (block) =>
        new RectangleMarker(
          'cerebro-activeLine',
          left,
          top + block.top,
          content.width,
          block.height,
        ),
    );
  },
});

const textSizes = new Map<number, Extension>();
/**
 * The text's size: lines 22px apart at 13px, as WebStorm (measured), in whole pixels so they don't
 * drift. One theme for each size, whatever editors use it: CodeMirror keeps every editor's rules in
 * one style sheet, so a theme of an editor's own would have the browser style all the others again,
 * and stay there once it's gone.
 */
export function textSize(fontSize = 13): Extension {
  let size = textSizes.get(fontSize);
  if (!size) {
    size = EditorView.theme({
      '.cm-scroller': {
        fontSize: `${String(fontSize)}px`,
        lineHeight: `${String(Math.round(fontSize * 1.7))}px`,
      },
    });
    textSizes.set(fontSize, size);
  }
  return size;
}

/** Syntax colours, from the theme's variables: what WebStorm's schemes tell apart, as they do. */
export const highlight = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.bool, tags.null],
    color: variable('syntax-keyword'),
  },
  {
    tag: [tags.string, tags.special(tags.string), tags.attributeValue],
    color: variable('syntax-string'),
  },
  { tag: tags.escape, color: variable('syntax-escape') },
  { tag: tags.regexp, color: variable('syntax-regexp') },
  { tag: tags.character, color: variable('syntax-entity') },
  { tag: [tags.number, tags.atom, tags.color], color: variable('syntax-number') },
  {
    tag: [tags.comment, tags.meta],
    color: variable('syntax-comment'),
    fontStyle: variable('syntax-comment-style'),
  },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: variable('syntax-function'),
  },
  { tag: [tags.typeName, tags.className, tags.namespace], color: variable('syntax-type') },
  { tag: tags.propertyName, color: variable('syntax-property') },
  { tag: tags.attributeName, color: variable('syntax-attribute') },
  { tag: tags.tagName, color: variable('syntax-tag') },
  { tag: tags.heading, color: variable('syntax-tag'), fontWeight: 'bold' },
  // A patch's lines.
  { tag: tags.inserted, color: variable('vcs-added') },
  { tag: tags.deleted, color: variable('icon-error') },
]);

/** A code editor for one file: editing its document, or showing a text read-only. */
export function CodeEditor(props: CodeEditorProps): Node {
  const container = document.createElement('div');
  container.className = 'cerebro-editor-code';
  const shadow = container.attachShadow({ mode: 'open' });
  const settings = new Compartment();
  const numbers = lineNumbers();
  const numbering = new Compartment();
  const keyed = new Compartment();
  /** At the word at the cursor, if there is one and a handler: runs it. */
  const atCursor =
    (handler: () => CodeEditorProps['onFindUsages']) =>
    (v: EditorView): boolean => {
      const head = v.state.selection.main.head;
      const word = wordAt(v, head);
      const run = handler();
      if (word === undefined || !run) return false;
      run(word, placeOf(v.state, head));
      return true;
    };
  /** Asks for what can be done at the caret, with where the list goes: below the caret's line. */
  const contextActions = (
    v: EditorView,
    show: NonNullable<CodeEditorProps['onContextActions']>,
  ) => {
    show(placeOf(v.state, v.state.selection.main.head), caretBox(v));
  };
  /** The editor's own actions, each on its keys: those it can run here. */
  const own = (keys: Required<EditorKeys>) => {
    const { onContextActions } = props;
    /** A go-to action, at the caret's word, when there's somewhere to go. */
    const going = (action: EditorAction, go: CodeEditorProps['onFindUsages']) =>
      go
        ? [
            actionKeys(
              action,
              keys[action],
              atCursor(() => go),
            ),
          ]
        : [];
    /** An action at the caret's place, when it's given. */
    const at = (
      action: EditorAction,
      go: ((place: { line: number; column: number }) => void) | undefined,
    ) =>
      go
        ? [
            actionKeys(action, keys[action], (v: EditorView) => {
              go(placeOf(v.state, v.state.selection.main.head));
              return true;
            }),
          ]
        : [];
    const { onGoToDefinition, onMethod } = props;
    const given = [
      ...(onGoToDefinition
        ? [
            actionKeys(
              'goToDefinition',
              keys.goToDefinition,
              (v: EditorView) =>
                openAddress(v, props.onLink) || atCursor(() => onGoToDefinition)(v),
            ),
          ]
        : []),
      ...going('goToImplementation', props.onGoToImplementation),
      ...going('goToTypeDeclaration', props.onGoToTypeDeclaration),
      ...going('findUsages', props.onFindUsages),
      ...going('showUsages', props.onShowUsages),
      actionKeys('highlightUsages', keys.highlightUsages, highlightingUsages(props.usages)),
      // CodeMirror's, as IntelliJ's `EditorMatchBrace`; in a read-only editor too.
      actionKeys('matchBrace', keys.matchBrace, cursorMatchingBracket),
      actionKeys('codeBlockStart', keys.codeBlockStart, movingToCodeBlock(false, false)),
      actionKeys('codeBlockEnd', keys.codeBlockEnd, movingToCodeBlock(true, false)),
      actionKeys(
        'codeBlockStartWithSelection',
        keys.codeBlockStartWithSelection,
        movingToCodeBlock(false, true),
      ),
      actionKeys(
        'codeBlockEndWithSelection',
        keys.codeBlockEndWithSelection,
        movingToCodeBlock(true, true),
      ),
      actionKeys('selectNextOccurrence', keys.selectNextOccurrence, selectNextOccurrence),
      actionKeys('unselectOccurrence', keys.unselectOccurrence, unselectOccurrence),
      actionKeys('selectAllOccurrences', keys.selectAllOccurrences, selectAllOccurrences),
      actionKeys('addCaretsToLineEnds', keys.addCaretsToLineEnds, addCaretsToLineEnds),
      actionKeys('toggleColumnMode', keys.toggleColumnMode, toggleColumnMode),
      actionKeys('cloneCaretAbove', keys.cloneCaretAbove, cloneCaretAbove),
      actionKeys('cloneCaretBelow', keys.cloneCaretBelow, cloneCaretBelow),
      actionKeys('extendSelection', keys.extendSelection, extendingSelection),
      actionKeys('shrinkSelection', keys.shrinkSelection, shrinkingSelection),
      actionKeys('scrollUp', keys.scrollUp, scrollingBy(-1)),
      actionKeys('scrollDown', keys.scrollDown, scrollingBy(1)),
      actionKeys('scrollToCenter', keys.scrollToCenter, scrollingToCenter),
      actionKeys('pageTop', keys.pageTop, movingToPage(true, false)),
      actionKeys('pageBottom', keys.pageBottom, movingToPage(false, false)),
      actionKeys('pageTopWithSelection', keys.pageTopWithSelection, movingToPage(true, true)),
      actionKeys(
        'pageBottomWithSelection',
        keys.pageBottomWithSelection,
        movingToPage(false, true),
      ),
      ...at(
        'methodDown',
        onMethod &&
          ((place) => {
            onMethod(place, true);
          }),
      ),
      ...at(
        'methodUp',
        onMethod &&
          ((place) => {
            onMethod(place, false);
          }),
      ),
      ...at('goToSuperMethod', props.onGoToSuperMethod),
      ...(onContextActions
        ? [
            actionKeys('contextActions', keys.contextActions, (v) => {
              contextActions(v, onContextActions);
              return true;
            }),
          ]
        : []),
      ...(props.noteEvents ? [actionKeys('addNote', keys.addNote, addNote)] : []),
      ...(props.problems
        ? [
            actionKeys('nextProblem', keys.nextProblem, (v) => goToProblem(v, true)),
            actionKeys('previousProblem', keys.previousProblem, (v) => goToProblem(v, false)),
          ]
        : []),
      ...(props.committed
        ? [
            actionKeys('nextChange', keys.nextChange, goingToChange(true, changing)),
            actionKeys('previousChange', keys.previousChange, goingToChange(false, changing)),
            ...(doc ? [actionKeys('rollBackLines', keys.rollBackLines, rollBackLines)] : []),
            ...(props.commit
              ? [
                  actionKeys('includeLines', keys.includeLines, includingLines(true, props.commit)),
                  actionKeys(
                    'excludeLines',
                    keys.excludeLines,
                    includingLines(false, props.commit),
                  ),
                ]
              : []),
          ]
        : []),
      ...(doc
        ? [
            actionKeys('lineComment', keys.lineComment, commentByLine),
            actionKeys('blockComment', keys.blockComment, commentByBlock),
            actionKeys('moveLineUp', keys.moveLineUp, moveLinesUp),
            actionKeys('moveLineDown', keys.moveLineDown, moveLinesDown),
            actionKeys('moveStatementUp', keys.moveStatementUp, moveStatementsUp),
            actionKeys('moveStatementDown', keys.moveStatementDown, moveStatementsDown),
            // CodeMirror's, as IntelliJ's `EditorDeleteLine`; Undo names its "delete.line".
            actionKeys('deleteLine', keys.deleteLine, deleteLine),
            actionKeys('startNewLine', keys.startNewLine, startingNewLine),
            actionKeys('startNewLineBefore', keys.startNewLineBefore, startingNewLineBefore),
            actionKeys('splitLine', keys.splitLine, splittingLine),
            actionKeys('joinLines', keys.joinLines, joiningLines),
            actionKeys('toggleCase', keys.toggleCase, togglingCase),
            actionKeys('expandWord', keys.expandWord, expandingWord),
            actionKeys('expandWordBackward', keys.expandWordBackward, expandingWordBackward),
          ]
        : []),
    ];
    return [given.map((each) => each.action), keymap.of(given.flatMap((each) => each.bindings))];
  };
  const changing = {
    path: props.path,
    look: [theme, syntaxHighlighting(highlight)],
    editable: props.document !== undefined,
    onShowDiff: props.onShowDiff,
    commit: props.commit,
  };
  const actions = () => {
    const keys = { ...DEFAULT_KEYS, ...props.keys?.() };
    return [
      // Before the find bar's, which has them while it's open.
      keymap.of([{ key: 'F3', run: goingToUsage(true), shift: goingToUsage(false) }]),
      findAndReplace(doc !== undefined, keys),
      doc && props.completions ? completionKeys(keys.complete, keys.completeMatching) : [],
      props.documentation
        ? documentationKeys(
            props.documentation,
            keys.quickDocumentation,
            props.onLink,
            props.onPinDocumentation,
          )
        : [],
      props.quickDefinition
        ? quickDefinitionKeys(props.quickDefinition, keys.quickDefinition, [
            theme,
            syntaxHighlighting(highlight),
          ])
        : [],
      props.parameterInfo ? parameterKeys(keys.parameterInfo) : [],
      doc && props.renaming && props.onRename ? renameKeys(keys.rename) : [],
      doc && props.format ? formatting(keys.format, props.format) : [],
      doc && props.formatPasted ? formattingPasted(props.formatPasted) : [],
      foldKeys(keys),
      own(keys),
      keymap.of([
        ...(doc
          ? [
              ...keys.undo.map((key) => ({ key, run: undo, preventDefault: true })),
              ...keys.redo.map((key) => ({ key, run: redo, preventDefault: true })),
            ]
          : []),
      ]),
    ];
  };
  const { hasContextActions, onContextActions } = props;
  const bulb =
    props.problems && hasContextActions && onContextActions
      ? contextActionsBulb(hasContextActions, (v) => {
          contextActions(v, onContextActions);
        })
      : undefined;
  const sticky = kept((most: number) => stickyLines(most, highlight));
  const crumbs = kept((place: BreadcrumbsPlace | undefined) => (place ? breadcrumbs(place) : []));
  // The same layer, not drawn anew as another setting changes.
  const separators = methodSeparators();
  const todos = kept((pattern: RegExp | undefined) => todoMarks(language !== undefined, pattern));
  const typos = kept((wrong: Misspelled | undefined) => (wrong ? typoMarks(wrong) : []));
  const covering = new Compartment();
  const covered = kept((lines: LineCoverage | undefined) => (lines ? lineCoverage(lines) : []));
  const configure = () => [
    EditorState.tabSize.of(props.tabSize?.() ?? 4),
    todos(props.todos?.()),
    typos(props.typos?.()),
    editorAppearance(props),
    textSize(props.fontSize?.()),
    sticky(props.stickyLines?.() ?? 0),
    crumbs(props.breadcrumbs?.()),
    props.methodSeparators?.() ? separators : [],
    props.pairs ? pairing(props.pairs()) : [],
    props.colourPreviews?.() ? colourPreviews : [],
  ];
  const language = languageFor(props.path);
  const doc = props.document;
  const caret = (state: EditorState) => {
    props.onCaret?.(placeOf(state, state.selection.main.head), selectedIn(state));
  };
  const annotating = new Compartment();
  // Shown by the effect below as it first runs: read here too, a new ask each time, they'd be asked
  // twice.
  let annotated: AskAnnotation | undefined;
  const envisioning = new Compartment();
  const hinting = new Compartment();
  const indenting = new Compartment();
  /** The indent last told, as `unit detected`. */
  let told: string | undefined;
  /** Indents as the settings say, or as the file does when it tells and that's asked for. */
  const reindent = () => {
    const set = props.indent?.() ?? DEFAULT_INDENT;
    const found = props.detectIndent?.()
      ? detectIndent(view.state, set, view.state.tabSize)
      : undefined;
    const indent = found ?? set;
    const unit = indentUnitOf(indent);
    if (unit !== view.state.facet(indentUnit)) {
      view.dispatch({ effects: indenting.reconfigure(indentUnit.of(unit)) });
    }
    const now = `${unit} ${String(found !== undefined)}`;
    if (now === told) return;
    told = now;
    props.onIndent?.(indent, found !== undefined);
  };
  const extensions: Extension[] = [
    // Before the line numbers, as IntelliJ's new UI.
    annotating.of([]),
    props.bookmarks ? bookmarks((lines) => props.onBookmarksMoved?.(lines)) : [],
    numbering.of(numbersShown(props, numbers)),
    covering.of(covered(props.coverage?.())),
    highlightActiveLineGutter(),
    props.noteEvents ? reviewNotes(props.noteEvents) : [],
    props.marks
      ? gutterMarkers(props.marks, (mark) => props.onMark?.(mark), [
          colourMarkers,
          ...(bulb ? [bulbMarkers] : []),
        ])
      : [],
    envisioning.of([]),
    hinting.of([]),
    props.scopes ? fileScopes(props.scopes) : [],
    folding(
      props.folds,
      [theme, syntaxHighlighting(highlight)],
      doc?.state === undefined && !doc?.start ? props.foldedFirst?.() : [],
    ),
    // The last of the gutter's, beside the text, as IntelliJ's.
    props.committed ? changeMarkers(changing) : [],
    scrollbarPreview([theme, syntaxHighlighting(highlight)]),
    gutterObstacle,
    fullWidth,
    selection,
    // After the selection: a later layer beneath goes lower.
    usageHighlights(props.usages),
    props.problems ? problemHighlights(props.problems, props.onShowProblems) : [],
    bulb ?? [],
    doc && props.completions
      ? completions(props.completions, props.resolveCompletion, props.onLink, props.completionIcon)
      : [],
    // After the problems: below a problem's message, in the same tooltip, as IntelliJ's.
    props.documentation ? documentation(props.documentation, props.onLink) : [],
    props.parameterInfo ? parameterInfo(props.parameterInfo) : [],
    doc && props.renaming && props.onRename
      ? renaming(props.renaming, props.onRename, props.usages)
      : [],
    // Marks the caret's line (`cm-activeLine`), painted by the layer.
    highlightActiveLine(),
    indenting.of(indentUnit.of(indentUnitOf(props.indent?.() ?? DEFAULT_INDENT))),
    // The file's indent is looked at again after an edit, once the edit's update is over.
    EditorView.updateListener.of((update) => {
      if (update.docChanged && props.detectIndent?.()) queueMicrotask(reindent);
    }),
    doc
      ? [namedHistory(), keymap.of([indentWithTab]), formattable(props.path)]
      : EditorState.readOnly.of(true),
    // The document follows the edits.
    doc
      ? EditorView.updateListener.of((update) => {
          if (update.docChanged) doc.text.set(update.state.doc);
        })
      : [],
    props.onCaret
      ? EditorView.updateListener.of((update) => {
          // An edit made elsewhere, or read from disk, moves it without setting it.
          if (update.selectionSet || update.docChanged) caret(update.state);
        })
      : [],
    props.onFold
      ? EditorView.updateListener.of((update) => {
          if (foldedRanges(update.startState) !== foldedRanges(update.state)) {
            props.onFold?.(foldedParts(update.state));
          }
        })
      : [],
    selectionSteps,
    expansion,
    // Several carets, as IntelliJ's: added by the mouse and the occurrence actions.
    EditorState.allowMultipleSelections.of(true),
    caretMouse(props.mouse),
    cloneGesture(() => {
      const keys = { ...DEFAULT_KEYS, ...props.keys?.() };
      return {
        modifier: navigator.platform.includes('Mac') ? 'Alt' : 'Control',
        above: keys.cloneCaretAbove.length === 0,
        below: keys.cloneCaretBelow.length === 0,
      };
    }),
    occurrences,
    columnMode,
    keyed.of(actions()),
    keymap.of([
      // CodeMirror's basic editing (the caret's moves, Enter, Backspace, Select All), and Escape
      // dropping the selection, as IntelliJ's. Not the rest of its `defaultKeymap`: its keys are
      // IntelliJ's for other actions, and went to the editor first (measured in the app: Ctrl+Shift+K,
      // Push, also deleted the line; Alt+Shift+Down copied it, where IntelliJ moves it).
      { key: 'Escape', run: simplifySelection },
      { key: 'Escape', run: forgetUsages },
      // Chromium's own Ctrl+Shift+Backspace and Ctrl+Shift+Delete delete to the line's start and
      // end (measured in the editor); IntelliJ's editor has neither, and gives the keys to Last
      // Edit Location and Unwrap/Remove. Kept from the text, and left to the app's keymap.
      ...['Ctrl-Shift-Backspace', 'Ctrl-Shift-Delete'].map((key) => ({
        key,
        run: () => false,
        preventDefault: true,
      })),
      ...standardKeymap,
    ]),
    EditorView.domEventHandlers({
      mousedown: (event, v) => {
        // A caret added or removed, or a rectangle dragged, is the editor's (`caretMouse`): a
        // click's shortcut on the same press (macOS's middle button) runs at its caret after.
        const carets = props.mouse?.();
        if (carets && (carets.addsCaret(event) || carets.dragsColumn(event))) return false;
        if (event.button === 2 && props.mouse?.().isShortcut(event) !== true) {
          rightPress(event, v);
          return true;
        }
        return shortcutPress(event, v, props.mouse?.());
      },
    }),
    props.onLeave ? leaves(props.onLeave) : [],
    props.canGoToDefinition && props.mouse
      ? definitionLinks(
          props.canGoToDefinition,
          (event) => (props.mouse as () => EditorMouse)().isLink(event),
          props.onLink !== undefined,
        )
      : [],
    theme,
    syntaxHighlighting(highlight),
    shownFile.of(props.path),
    ...(language ? [language] : []),
    settings.of(configure()),
    // The last, so that what else is behind the text shows over it, a breadcrumb's symbol too.
    activeLine,
  ];
  // As the document's last editor was left; its first, as an earlier run left it.
  const start = doc?.state === undefined ? doc?.start : undefined;
  let opening =
    doc?.state === undefined
      ? EditorState.create({ doc: doc ? doc.text.peek() : (props.text ?? ''), extensions })
      : EditorState.fromJSON(doc.state, { extensions }, KEPT);
  let scrollTo = doc?.scroll;
  if (start) {
    const { caret: at, top } = start;
    // The file may have changed since: kept within its text.
    const line = opening.doc.line(Math.min(at.line + 1, opening.doc.lines));
    const anchor = Math.min(line.from + at.column, line.to);
    opening = opening.update({ selection: { anchor } }).state;
    const first = opening.doc.line(Math.min(top + 1, opening.doc.lines));
    scrollTo = EditorView.scrollIntoView(first.from, { y: 'start', yMargin: 0 });
  }
  const view = new EditorView({
    parent: shadow,
    root: shadow,
    state: withFolded(opening, start?.folds ?? doc?.folds ?? []),
    // Scrolled as the last editor of the document was, as IntelliJ keeps a file's place in its tab.
    ...(scrollTo === undefined ? {} : { scrollTo }),
  });
  caret(view.state);
  view.dom.addEventListener('contextmenu', (event) => {
    if (!props.onGutterMenu || !(event.target as Element).closest('.cm-gutters')) return;
    const block = view.lineBlockAtHeight(event.clientY - view.documentTop);
    props.onGutterMenu(view.state.doc.lineAt(block.from).number - 1);
  });
  // The document's text changed elsewhere: an edit (Replace in Files) as one, undoable on its own,
  // not joined with typing next to it; read again from disk, shown, not undoable.
  const following = effect(() => {
    const text = doc?.text.get();
    // The same text, or an equal one: a new editor's, made from the document's kept state.
    if (text === undefined || text === view.state.doc || text.eq(view.state.doc)) return undefined;
    const edit = doc?.lastEdit;
    if (edit?.before.eq(view.state.doc) && edit.changes.apply(edit.before).eq(text)) {
      view.dispatch({
        changes: edit.changes,
        userEvent: 'input.replace',
        annotations: [
          isolateHistory.of('full'),
          ...(edit.name === undefined ? [] : [historyName.of(edit.name)]),
        ],
      });
      return undefined;
    }
    // Only the parts that differ, so what's kept on a place outside them (the caret, a bookmark)
    // stays where it was.
    view.dispatch({
      changes: changesTo(view.state.doc, text.toString()),
      annotations: Transaction.addToHistory.of(false),
    });
    return undefined;
  });
  const elsewhere = askingAgain(view, props.elsewhere);
  // Annotations shown or closed, or asked of another.
  const annotations = effect(() => {
    const ask = props.annotate?.();
    if (ask === annotated) return undefined;
    annotated = ask;
    view.dispatch({ effects: annotating.reconfigure(ask ? textAnnotations(ask) : []) });
    return undefined;
  });
  // Code vision shown or not, or other entries asked for.
  const vision = effect(() => {
    const ask = props.codeVision?.();
    const actions = {
      onUsages: (name: string, at: { line: number; column: number }) =>
        props.onShowUsages?.(name, at),
      onAuthor: () => props.onCodeAuthor?.(),
    };
    view.dispatch({ effects: envisioning.reconfigure(ask ? codeVision(ask, actions) : []) });
    return undefined;
  });
  // Hints shown or not, or others asked for.
  const hints = effect(() => {
    const ask = props.inlays?.();
    const { onInlayLink: go, mouse } = props;
    const links = go &&
      mouse && { linking: (event: MouseEvent | KeyboardEvent) => mouse().isLink(event), go };
    view.dispatch({
      effects: hinting.reconfigure(ask ? inlayHints(ask, links, props.inlaysExcluded?.()) : []),
    });
    return undefined;
  });
  // The settings apply as they change, without rebuilding the editor.
  const watch = effect(() => {
    view.dispatch({
      effects: [
        settings.reconfigure(configure()),
        numbering.reconfigure(numbersShown(props, numbers)),
        covering.reconfigure(covered(props.coverage?.())),
        keyed.reconfigure(actions()),
      ],
    });
    reindent();
    return undefined;
  });
  // A position to reveal: selected, scrolled to the middle of the editor (or with the line `top`
  // at the top, as it was: going back), and focused, as IntelliJ does after navigating. After the current task, since an editor opened to reveal a position isn't
  // in the document yet, and a detached element can't take the focus.
  /** A line by its zero-based number, kept within the document. */
  const lineOf = (n: number) =>
    view.state.doc.line(Math.min(Math.max(n + 1, 1), view.state.doc.lines));
  const revealing = effect(() => {
    const at = props.reveal?.();
    if (!at) return undefined;
    queueMicrotask(() => {
      if (!container.isConnected || revealed.has(at)) return;
      revealed.add(at);
      const line = lineOf(at.line);
      const pos = Math.min(line.from + at.column, line.to);
      view.dispatch({
        // To `end`, on the same line: a match, say.
        selection: { anchor: pos, head: Math.min(line.from + (at.end ?? at.column), line.to) },
        effects:
          at.top !== undefined
            ? EditorView.scrollIntoView(lineOf(at.top).from, {
                y: 'start',
                // At the very top, as it was: under the sticky lines.
                yMargin: -stickyHeight(view),
              })
            : at.scroll === undefined
              ? EditorView.scrollIntoView(pos, { y: 'center' })
              : centerScroll(view, pos, at.scroll === 'centerDown'),
      });
      if (at.marks) keepPlaces(view, at.marks);
      if (props.revealFocus !== false && at.focus !== false) view.focus();
    });
    return undefined;
  });
  const bookmarking = effect(() => {
    const marks = props.bookmarks?.();
    if (marks) showBookmarks(view, marks);
    return undefined;
  });
  const { committed } = props;
  const marking = effect(() => {
    if (committed) showCommitted(view, committed());
    return undefined;
  });
  const committing = effect(() => {
    if (props.commit) showCommitting(view, props.commit.committing());
    return undefined;
  });
  const noting = effect(() => {
    const notes = props.notes?.();
    if (notes) showNotes(view, notes);
    return undefined;
  });
  const focusing = effect(() => {
    const request = props.focus?.();
    if (request === undefined) return undefined;
    // After the current task, as revealing: a new editor isn't in the document yet.
    queueMicrotask(() => {
      if (!container.isConnected || taken.has(request)) return;
      taken.add(request);
      view.focus();
    });
    return undefined;
  });
  // Read once CodeMirror has measured the lines scrolled into view: before, their heights are
  // estimates. Heights are from the document's top, below the content's padding.
  const scrolled = () => {
    view.requestMeasure({
      key: scrolled,
      read: () => view.lineBlockAtHeight(view.scrollDOM.scrollTop - view.documentPadding.top).from,
      write: (from) => props.onScroll?.(view.state.doc.lineAt(from).number - 1),
    });
  };
  view.scrollDOM.addEventListener('scroll', scrolled);
  // A press in the gutter (a line number, an annotation) leaves the text focused, as IntelliJ's:
  // the browser would focus the scroller, which takes no keys and draws its focus ring.
  // A press a gutter's own handler took (a marker opening its popup) is left to it.
  const pressed = (event: MouseEvent) => {
    if (event.defaultPrevented || !(event.target as Element).closest('.cm-gutters')) return;
    event.preventDefault();
    view.focus();
  };
  view.scrollDOM.addEventListener('mousedown', pressed);
  onCleanup(() => {
    view.scrollDOM.removeEventListener('mousedown', pressed);
    view.scrollDOM.removeEventListener('scroll', scrolled);
    if (doc) {
      doc.state = view.state.toJSON(KEPT);
      doc.folds = foldedParts(view.state);
      doc.scroll = view.scrollSnapshot();
    }
    watch.dispose();
    annotations.dispose();
    vision.dispose();
    hints.dispose();
    revealing.dispose();
    focusing.dispose();
    bookmarking.dispose();
    noting.dispose();
    marking.dispose();
    committing.dispose();
    following.dispose();
    elsewhere.dispose();
    view.destroy();
  });
  return container;
}
