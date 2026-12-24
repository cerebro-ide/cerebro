// What a diff's editor says of the code on the lines of the file as it is, as the file's own editor
// does: the usages of the symbol at the caret, documentation (on the pointer resting on a word, and
// Quick Documentation), and where to go from it: its declaration, a link under the pointer, its
// implementations, its type and its usages.

import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { editorActions } from './actions.js';
import { bulbGutter, contextActionsBulb, type AskContextActions } from './bulb.js';
import { caretBox } from './caret-box.js';
import {
  documentation,
  documentationKeys,
  type AskDocumentation,
  type OpenLink,
} from './documentation.js';
import { shortcutPress, type EditorMouse } from './editor.js';
import {
  definitionLinks,
  placeAt,
  usageHighlights,
  type AskDefinition,
  type AskUsages,
  type Place,
} from './usages.js';
import { openAddress } from './web-links.js';

/** The editor's actions on the word at the caret that a diff has too. */
const NAVIGATIONS = [
  'goToDefinition',
  'goToImplementation',
  'goToTypeDeclaration',
  'findUsages',
  'showUsages',
] as const;
export type DiffNavigation = (typeof NAVIGATIONS)[number];

/** What can be done at a place in the file. */
export interface FileActions {
  /** Whether anything can be: the bulb's question. */
  hasContextActions: AskContextActions;
  /**
   * Shows what can be done at a place, below the caret; `edit` makes the file's text another, as an
   * edit undo takes back.
   */
  contextActions: (
    at: Place,
    caret: Pick<Element, 'getBoundingClientRect'>,
    edit: (text: string) => void,
  ) => Promise<void>;
}

/** What's asked of the file as it is, at places in it. */
export interface DiffReading extends FileActions {
  usages: AskUsages;
  documentation: AskDocumentation;
  hasDefinition: AskDefinition;
  /** Goes from the word at a place, or finds its usages. */
  navigate: (action: DiffNavigation, word: string, at: Place) => void;
  /** Opens a link in documentation, or a web address in the text. */
  link: OpenLink;
  /** The mouse's shortcuts: Go to Declaration's click. */
  mouse: () => EditorMouse;
}

/** Where the file's places are in an editor of other lines too: none on a line that isn't its. */
export interface DiffPlaces {
  inFile: (at: Place) => Place | undefined;
  shown: (at: Place) => Place;
}

const SAME: DiffPlaces = { inFile: (at) => at, shown: (at) => at };

/** Show Context Actions in an editor other than the file's own, and its bulb; `edit` as below. */
export function actsOnFile(
  actions: FileActions,
  edit: (view: EditorView, text: string) => void,
  { inFile }: DiffPlaces = SAME,
): Extension {
  /** Lists what can be done at the caret, on a line of the file's. */
  const show = (view: EditorView) => {
    const own = inFile(placeAt(view.state, view.state.selection.main.head));
    if (!own) return false;
    void actions
      .contextActions(own, caretBox(view), (text) => {
        edit(view, text);
      })
      .then(() => {
        view.focus();
      });
    return true;
  };
  return [
    editorActions.of({ contextActions: show }),
    contextActionsBulb(async (at) => {
      const own = inFile(at);
      return own ? actions.hasContextActions(own) : false;
    }, show),
    bulbGutter,
  ];
}

/**
 * `reading` in a diff's editor, whose places are the file's unless `places` are given. Where the file
 * can be edited there, `edit` makes its text another.
 */
export function readsFile(
  reading: DiffReading,
  edit: ((view: EditorView, text: string) => void) | undefined,
  places: DiffPlaces = SAME,
): Extension {
  const { link } = reading;
  const ask =
    <T>(asked: (at: Place) => Promise<T>) =>
    async (at: Place) => {
      const own = places.inFile(at);
      return own ? asked(own) : null;
    };
  const usages = ask(reading.usages);
  const documented = ask(reading.documentation);
  return [
    usageHighlights(async (at) =>
      (await usages(at))?.map((usage) => ({
        ...usage,
        from: places.shown(usage.from),
        to: places.shown(usage.to),
      })),
    ),
    documentation(documented, link),
    // Its keys are the app's; Escape hides it.
    documentationKeys(documented, [], link),
    definitionLinks(
      async (word, at) => (await ask((own) => reading.hasDefinition(word, own))(at)) ?? false,
      (event) => reading.mouse().isLink(event),
      true,
    ),
    EditorView.domEventHandlers({
      mousedown: (event, view) => shortcutPress(event, view, reading.mouse()),
    }),
    edit ? actsOnFile(reading, edit, places) : [],
    ...NAVIGATIONS.map((action) =>
      editorActions.of({
        [action]: (view: EditorView) => {
          if (action === 'goToDefinition' && openAddress(view, link)) return true;
          const { state } = view;
          const { head } = state.selection.main;
          const word = state.wordAt(head);
          const own = places.inFile(placeAt(state, head));
          if (!word || !own) return false;
          reading.navigate(action, state.sliceDoc(word.from, word.to), own);
          return true;
        },
      }),
    ),
  ];
}
