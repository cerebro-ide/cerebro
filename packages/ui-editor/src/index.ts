export {
  hasEditorAction,
  runEditorAction,
  selectedText,
  showHintIn,
  selectionIn,
  type EditorAction,
} from './actions.js';
export {
  CodeEditor,
  DEFAULT_KEYS,
  editorHistory,
  type CodeEditorProps,
  type EditorKeys,
  type EditorMouse,
} from './editor.js';
export {
  type AskCompletions,
  type CompletionIcon,
  type CompletionEdit,
  type CompletionItem,
  type CompletionList,
  type CompletionDetails,
  type ResolveCompletion,
} from './completions.js';
export { DocumentationPage, type DocumentationPageProps } from './documentation-page.js';
export type { DiffNavigation, DiffReading, FileActions } from './diff-reading.js';
export { type AskDocumentation, type Documentation, type OpenLink } from './documentation.js';
export { type AskQuickDefinition, type QuickDefinition } from './quick-definition.js';
export {
  PARAMETERS_AFTER,
  type AskSignatures,
  type Signature,
  type Signatures,
} from './parameters.js';
export { NOTHING_TO_RENAME, type AskRenaming, type Rename, type Renaming } from './rename.js';
export {
  FOLDS_AFTER,
  type AskFolds,
  type DefaultFold,
  type Fold,
  type FoldedPart,
  type FoldKeys,
} from './folding.js';
export {
  ALREADY_FORMATTED,
  fileIn,
  shownIn,
  selectedLines,
  formatIn,
  editingIn,
  replaceIn,
  hintIn,
  reindentIn,
  formattedLines,
  type AskFormat,
  type AskPasted,
  type Editing,
  type FormatEdit,
  type FormatWords,
} from './format.js';
export { blockComment, lineComment } from './comment.js';
export { moveLine } from './move-line.js';
export { moveStatement } from './move-statement.js';
export { splitLine, startNewLine, startNewLineBefore } from './start-new-line.js';
export { joinLines } from './join-lines.js';
export { toggleCase } from './toggle-case.js';
export { expandWord } from './expand-word.js';
export { codeBlockMove, indentGuides, type IndentGuide } from './code-block.js';
export {
  addCaretsToLineEnds,
  cloneCaret,
  cloneCaretAbove,
  cloneCaretBelow,
  cloneGesture,
  DOUBLE_MODIFIER,
  findFrom,
  NOT_FOUND,
  occurrences,
  selectAllOccurrences,
  selectNextOccurrence,
  unselectOccurrence,
  wordAt,
  type CaretMouse,
} from './carets.js';
export { extendSelection, selectionSteps, shrinkSelection } from './extend-selection.js';
export { editorOrderLines, orderLines } from './order-lines.js';
export { editorPastePlain } from './paste-plain.js';
export { duplicate, duplicateLines, editorDuplicate, inChangeableEditor } from './duplicate.js';
export { historyNamesIn } from './history.js';
export { fileLanguage, languageFor, languageName, languages } from './languages.js';
export { commentPlace } from './comment-place.js';
export { typoAt, typosIn, type Misspelled, type Typo } from './typos.js';
export { todoPattern, todosIn, type FileTodo } from './todos.js';
export { type BreadcrumbsPlace } from './breadcrumbs.js';
export { type AskScopes, type FileScope } from './scopes.js';
export { codeLines, codeSnippet } from './snippet.js';
export {
  DiffEditor,
  diffSource,
  transferLine,
  type DiffControl,
  type DiffEditorProps,
  type DiffScroll,
  type Side as DiffSide,
} from './diff.js';
export { UnifiedDiffEditor } from './unified.js';
export {
  HIGHLIGHT_POLICIES,
  IGNORE_POLICIES,
  type HighlightPolicy,
  type IgnorePolicy,
  lineChange,
  translateLine,
  type LineChange,
  lineDiff,
  type DiffLine,
  previousBlock,
  type Block,
  type LineRange,
} from './compare.js';
export {
  MergeEditor,
  type MergeControl,
  type MergeEditorProps,
  type MergeLeft,
} from './merge-view.js';
export { mergeChanges, type Lines, type MergeChange, type MergeKind } from './merge.js';
export {
  EditorDocument,
  type EditorPlace,
  type FileFormat,
  type LineSeparator,
} from './document.js';
export { detectIndent, indentText, indentUnitOf, type Indent } from './indent.js';
export { formatLineColumn, parseLineColumn, positionText, type Selected } from './line.js';
export {
  problemIcon,
  PROBLEMS_AFTER,
  type AskProblems,
  type SoFar,
  type Problem,
  type Severity,
} from './problems.js';
export { BULB_AFTER, type AskContextActions } from './bulb.js';
export { MARKS_AFTER, type AskMarks, type Mark, type MarkerKind } from './markers.js';
export type { AskInlays, Inlay, InlayKind, InlayLink } from './inlays.js';
export { usagesText, type AskVision, type Vision } from './code-vision.js';
export { columnModeIn } from './column-mode.js';
export {
  ANNOTATIONS_AFTER,
  HOVER_AFTER,
  type AskAnnotation,
  type LineAnnotation,
  type TextAnnotation,
} from './annotations.js';
export {
  placeAt,
  USAGES_AFTER,
  type AskDefinition,
  type AskUsages,
  type Place,
  type Usage,
} from './usages.js';
export { applyCase } from './preserve-case.js';
export { findTextIn, preserveCaseIcon, SELECTION_LIMIT } from './find.js';
export {
  MarkdownPreview,
  MarkdownText,
  headingLine,
  type MarkdownPreviewProps,
  type MarkdownTextProps,
} from './markdown-preview.js';
export type { Named } from './markdown.js';
export type { BookmarkMark } from './bookmarks.js';
export type { LineCoverage } from './line-coverage.js';
export { CHANGES_AFTER, changedLines, type ChangedLines, type Committed } from './changed-lines.js';
export { committedWith, type Committing } from './commit-lines.js';
export type { CommitProps } from './commit-checks.js';
export type { LineNote, NoteEvents, NotePlace } from './notes.js';
export { followLines } from './diff-notes.js';
export type { DiffNotesProps, NoteDraft } from './diff-notes.js';
export type { Pairs } from './pairs.js';
