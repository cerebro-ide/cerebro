// Code → Generate… (Alt+Insert), Override Methods… (Ctrl+O) and Implement Methods… (Ctrl+I), as
// WebStorm's in a JavaScript or TypeScript class: a popup at the caret of what can be written there
// (a constructor, accessors, the members inherited), then a dialog to choose the fields or members.
// The names and words are WebStorm's (its JavaScriptBundle, ActionsBundle and CodeInsightBundle,
// 2024.2.1), and so is the order. The host writes it (`lsp.generate`), and it goes into the editor as
// one change undo takes back, the caret at what was written.

import { batch } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { editingIn, fileIn, hintIn, replaceIn, type Editing } from '@cerebro-ide/ui-editor';
import { openMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { TreeModel, TreeView } from '@cerebro-ide/ui-tree';
import { target } from './edit.js';
import { symbolIcon } from './icons.js';

/** A field of a class, as the host lists it. */
interface ClassField {
  name: string;
  readonly: boolean;
  static: boolean;
  getter: boolean;
  setter: boolean;
}

/** The class at the caret, as the host has it. */
interface ClassAt {
  name: string;
  constructed: boolean;
  inherits: boolean;
  fields: ClassField[];
}

/** A member a class inherits and hasn't itself, as the host lists it. */
interface InheritedMember {
  name: string;
  owner: string;
  signature: string;
  kind: 'method' | 'property';
  implement: boolean;
  optional: boolean;
}

/** Asks the host about a file; null when it, or the file's language server, doesn't answer. */
export type AskGenerate = <T>(method: string, params: object) => Promise<T | null>;

/** What the popup's opened on: an editor, what it had then, and the class at its caret. */
interface Where {
  element: Element;
  editing: Editing;
  found: ClassAt;
}

type Accessors = 'getters' | 'setters' | 'accessors';

const MENU = 'generate';

/** The popup's accessors: their names, their dialogs' titles, and what's said with no field for them. */
const ACCESSORS: Record<
  Accessors,
  { label: string; title: string; none: string; lacks: (field: ClassField) => boolean }
> = {
  getters: {
    label: 'Getter',
    title: 'Select Fields to Generate Getters',
    none: 'No fields without getter have been found',
    lacks: (field) => !field.getter,
  },
  setters: {
    label: 'Setter',
    title: 'Select Fields to Generate Setters',
    none: 'No fields without setter have been found',
    lacks: (field) => !field.setter && !field.readonly,
  },
  accessors: {
    label: 'Getter and Setter',
    title: 'Select Fields to Generate Getters and Setters',
    none: 'No fields without getter and setter have been found',
    lacks: (field) => !field.getter && !field.setter && !field.readonly,
  },
};

const MEMBERS = {
  implement: {
    command: 'code.implementMethods',
    label: '&Implement Methods',
    title: 'Select Members to Implement',
    none: 'No members to implement have been found',
  },
  override: {
    command: 'code.overrideMethods',
    label: '&Override Methods',
    title: 'Select Members to Override',
    none: 'No members to override have been found',
  },
};

/** One to choose, under the class it's from. */
interface Choice {
  name: string;
  owner: string;
  text: string;
  kind: string;
  /** Selected as the dialog opens. */
  selected?: boolean;
}

/**
 * The dialog: the choices under their classes, several at once, a class standing for all of its own;
 * the names chosen, or undefined if cancelled. With `none`, Select None too, for none of them, as
 * IntelliJ's (from memory, a claim).
 */
async function choose(
  title: string,
  choices: readonly Choice[],
  none = false,
): Promise<string[] | undefined> {
  const owners = [...new Set(choices.map((c) => c.owner))];
  const of = (owner: string) => choices.filter((c) => c.owner === owner);
  const tree = new TreeModel<string | Choice>({
    children: (node) => (node === undefined ? owners : of(node as string)),
    key: (node) => (typeof node === 'string' ? node : `${node.owner}\n${node.name}`),
    isLeaf: (node) => typeof node !== 'string',
  });
  await Promise.all(owners.map((owner) => tree.load(owner)));
  batch(() => {
    for (const owner of owners) tree.expand(owner);
  });
  await tree.load(undefined);
  const first = choices.filter((c) => c.selected);
  for (const [i, { owner, name }] of first.entries()) {
    if (i === 0) tree.select(`${owner}\n${name}`);
    else tree.toggleSelected(`${owner}\n${name}`);
  }
  const chosen = () => {
    const nodes = tree.selectedNodes.flatMap((n) => (typeof n === 'string' ? of(n) : [n]));
    return choices.filter((c) => nodes.includes(c)).map((c) => c.name);
  };
  return openDialog<string[]>({
    title,
    width: 480,
    ok: { enabled: () => chosen().length > 0, accept: chosen },
    ...(none ? { choices: [{ label: 'Select None', accept: () => [] }] } : {}),
    content: (dialog) => (
      <div
        class="playground-generate"
        ref={(box: HTMLElement) => {
          queueMicrotask(() => {
            box.querySelector<HTMLElement>('.cerebro-tree')?.focus();
          });
        }}
      >
        <TreeView
          model={tree}
          label={title}
          onOpen={() => {
            dialog.close(chosen());
          }}
          row={(node) =>
            typeof node === 'string'
              ? [symbolIcon('class'), <span>{node}</span>]
              : [symbolIcon(node.kind), <span>{node.text}</span>]
          }
        />
      </div>
    ),
  }).result;
}

/** `indent`: one indent of a file, as its editor has it. */
export function setupGenerate(
  services: MenuServices,
  ask: AskGenerate,
  indent: (path: string) => string,
): void {
  const { commands, menus } = services;
  /** The editor a class can be written in: a JavaScript or TypeScript file's, that can be edited. */
  const editor = () => {
    const at = target();
    const path = at && fileIn(at);
    return path !== undefined && /\.[cm]?[jt]sx?$/.test(path) ? at : undefined;
  };
  const place = ({ path, text, caret }: Editing) => ({ path, text, ...caret });
  /** The class at the editor's caret; said at the caret where there's none. */
  const at = async (element: Element): Promise<Where | undefined> => {
    const editing = editingIn(element) as Editing;
    const found = await ask<ClassAt>('lsp.class', place(editing));
    if (found) return { element, editing, found };
    hintIn(element, 'No class to generate in at the caret');
    return undefined;
  };
  /** Writes what's chosen, as one change named as its command. */
  const write = async (
    { element, editing }: Where,
    what: 'constructor' | Accessors | 'members',
    names: readonly string[] | undefined,
    name: string,
  ) => {
    if (!names) return;
    const params = { ...place(editing), what, names, indent: indent(editing.path) };
    const made = await ask<{ text: string; at: number }>('lsp.generate', params);
    if (!made) {
      hintIn(element, 'No language server answered.');
      return;
    }
    // After the indent, where its first word is.
    const start = made.at + made.text.slice(made.at).search(/\S/);
    replaceIn(element, editing.text, { text: made.text, at: start }, name);
  };
  const members = async (where: Where, which: 'implement' | 'override') => {
    const { title, none, label } = MEMBERS[which];
    const listed = where.found.inherits
      ? await ask<InheritedMember[]>('lsp.inheritedMembers', place(where.editing))
      : [];
    const choices = (listed ?? [])
      .filter((m) => m.implement === (which === 'implement'))
      .map((m) => ({ ...m, text: m.signature, selected: m.implement && !m.optional }));
    if (choices.length === 0) hintIn(where.element, none);
    else await write(where, 'members', await choose(title, choices), label.replace('&', ''));
  };
  const fields = (where: Where, some: (field: ClassField) => boolean): Choice[] =>
    where.found.fields
      .filter(some)
      .map(({ name }) => ({ name, owner: where.found.name, text: name, kind: 'field' }));

  /** An item of the popup: only from it, which says what class it's for. */
  const item = (
    id: string,
    order: number,
    label: string,
    run: (where: Where) => Promise<void>,
    more: { dialog?: boolean; visible?: (where?: Where) => boolean } = {},
  ) => {
    const command = `${MENU}.${id}`;
    commands.register<Where | undefined>({
      id: command,
      label,
      enabled: (where) => where !== undefined,
      run: (where) => run(where as Where),
      ...more,
    });
    menus.contribute({ menu: MENU, item: { command }, order });
  };
  menus.contribute({ menu: MENU, item: { heading: 'Generate' }, order: -1 });
  item(
    'constructor',
    0,
    'Constructor',
    async (where) => {
      const choices = fields(where, (field) => !field.static);
      const names =
        choices.length === 0
          ? []
          : await choose('Choose Overloads to Use and Fields to Initialize', choices, true);
      await write(where, 'constructor', names, 'Constructor');
    },
    { visible: (where) => where?.found.constructed !== true },
  );
  (Object.keys(ACCESSORS) as Accessors[]).forEach((what, i) => {
    const { label, title, none, lacks } = ACCESSORS[what];
    item(what, i + 1, label, async (where) => {
      const choices = fields(where, lacks);
      if (choices.length === 0) hintIn(where.element, none);
      else await write(where, what, await choose(title, choices), label);
    });
  });
  (['implement', 'override'] as const).forEach((which, i) => {
    const { label, command } = MEMBERS[which];
    item(which, i + 4, label, (where) => members(where, which), { dialog: true });
    commands.register({
      id: command,
      label,
      dialog: true,
      enabled: () => editor() !== undefined,
      run: async () => {
        const where = await at(editor() as Element);
        if (where) await members(where, which);
      },
    });
  });
  commands.register({
    id: 'code.generate',
    label: '&Generate',
    dialog: true,
    enabled: () => editor() !== undefined,
    run: async () => {
      const where = await at(editor() as Element);
      if (where)
        openMenu(services, MENU, where.editing.point, { context: where, focusFirst: true });
    },
  });
  // `CodeMenu`'s first group; in the editor's context menu after Refactor (`EditorLangPopupMenu`).
  ['code.overrideMethods', 'code.implementMethods', 'code.generate'].forEach((command, order) => {
    menus.contribute({ menu: 'main/code', item: { command }, group: 'A', order });
  });
  menus.contribute({
    menu: 'editor/content',
    item: { command: 'code.generate' },
    group: 'c',
    order: 1,
  });
}
