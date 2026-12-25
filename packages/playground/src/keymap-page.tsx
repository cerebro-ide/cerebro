// Settings → Keymap's editor: the user's changes to the keys, kept for each ready-made keymap on its
// own (IntelliJ makes a copy of a keymap the user changes; here each keeps its changes), in the
// browser's storage as the settings are. The abbreviations given commands are kept beside them, the same
// in every keymap, as IntelliJ's.

import type { CommandRegistry, Keymap, MenuRegistry, UserBinding } from '@cerebro-ide/commands';
import { ObservableMap, signal } from '@cerebro-ide/reactive';
import { KeymapDraft, KeymapEditor, type Abbreviations } from '@cerebro-ide/ui-keymap';
import type { CustomPage } from '@cerebro-ide/ui-settings';
import { PRESETS } from './keymaps.js';

const STORAGE_KEY = 'cerebro.keymap.user';
const ABBREVIATIONS_KEY = 'cerebro.keymap.abbreviations';

type UserKeymaps = Readonly<Record<string, readonly UserBinding[]>>;

/** The user's bindings as saved, or none where they can't be read. */
export const loadUserKeymaps = () => load(STORAGE_KEY) as UserKeymaps;

/** The abbreviations as saved, or none where they can't be read. */
export const loadAbbreviations = () => load(ABBREVIATIONS_KEY) as Abbreviations;

function load(key: string): object {
  try {
    const saved = localStorage.getItem(key);
    if (saved) return JSON.parse(saved) as object;
  } catch {
    // Unreadable storage leaves the keymaps as they come.
  }
  return {};
}

function store(key: string, value: object): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be full or blocked; the keys still apply until reload.
  }
}

/** The user's bindings, by keymap id. */
export const userKeymaps = signal<UserKeymaps>(loadUserKeymaps());

/** The words the user gave commands, for Search Everywhere to find them by. */
export const abbreviations = signal<Abbreviations>(loadAbbreviations());

const presetOf = (id: string) => PRESETS.find((preset) => preset.id === id);

/** The Keymap page's editor, for the keymap chosen in the dialog's draft. */
export function keymapPage(
  keymap: Keymap,
  commands: CommandRegistry,
  menus: MenuRegistry,
): CustomPage {
  const drafts = new ObservableMap<string, KeymapDraft>();
  const draftFor = (id: string) => {
    let draft = drafts.get(id);
    if (!draft) {
      draft = new KeymapDraft(
        userKeymaps.get()[id] ?? [],
        (user) => keymap.bindingsWith(user, presetOf(id)),
        keymap.platform,
      );
      drafts.set(id, draft);
    }
    return draft;
  };
  const words = signal(abbreviations.peek());
  const changed = () =>
    words.get() !== abbreviations.get() ||
    [...drafts].some(
      ([id, draft]) => JSON.stringify(draft.user) !== JSON.stringify(userKeymaps.get()[id] ?? []),
    );
  return {
    render: (value) => () => (
      <KeymapEditor
        draft={draftFor(String(value('keymap')))}
        abbreviations={words}
        commands={commands}
        menus={menus}
        platform={keymap.platform}
      />
    ),
    changed,
    apply: () => {
      const next = { ...userKeymaps.get() };
      for (const [id, draft] of drafts) next[id] = draft.user;
      userKeymaps.set(next);
      store(STORAGE_KEY, next);
      abbreviations.set(words.peek());
      store(ABBREVIATIONS_KEY, words.peek());
    },
  };
}
