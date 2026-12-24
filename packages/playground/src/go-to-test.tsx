// Navigate → Test, as IntelliJ's (Ctrl+Shift+T): from a file to its tests, and from a test to what
// it tests, by their names: JavaScript's and TypeScript's `a.test.ts`, `a.spec.ts` and Jest's
// `__tests__` folders, Python's `test_a.py`, and `a_test` (Go's, Python's). One found is opened;
// several are listed, the nearest first. The key and the menu's words are from memory, a claim;
// which names count is Claude's choice, open to change.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import { fuzzyFilter, openPicker } from '@cerebro-ide/ui-popup';
import { active, hostFor } from './environments.js';
import { fileIcon } from './file-icons.js';
import { notificationsOf } from './notifications.js';

const notifications = notificationsOf('files');

/** Languages whose files test each other's: one with TypeScript's tests may be a component. */
const SCRIPTS = /^([cm]?[jt]sx?|vue|svelte)$/;

/** What a file's name says of it: the name of what it's about, its language, and whether it tests it. */
function named(path: string) {
  const folders = path.split('/');
  const file = folders.pop() as string;
  const dot = file.lastIndexOf('.');
  const extension = dot > 0 ? file.slice(dot + 1) : '';
  const whole = dot > 0 ? file.slice(0, dot) : file;
  const name = whole.replace(/^test_(?=.)|(?<=.)[._-](test|spec)$/, '');
  return {
    folders,
    name,
    language: SCRIPTS.test(extension) ? 'script' : extension,
    test: name !== whole || folders.includes('__tests__'),
  };
}

/** Whether a file is a test, by its name. */
export const isTest = (path: string): boolean => named(path).test;

/** Among a worktree's files, a file's tests, or what it tests if it's one; the nearest first. */
export function counterparts(path: string, paths: readonly string[]): string[] {
  const from = named(path);
  /** How many folders are between them. */
  const distance = ({ folders }: ReturnType<typeof named>) => {
    let shared = 0;
    while (shared < folders.length && folders[shared] === from.folders[shared]) shared++;
    return folders.length + from.folders.length - 2 * shared;
  };
  return paths
    .map((other) => ({ other, to: named(other) }))
    .filter(
      ({ to }) => to.test !== from.test && to.name === from.name && to.language === from.language,
    )
    .sort((a, b) => distance(a.to) - distance(b.to) || (a.other < b.other ? -1 : 1))
    .map(({ other }) => other);
}

export interface GoToTestSetup {
  /** The active editor's file. */
  activeFile: () => string | undefined;
  /** Opens a file. */
  open: (path: string) => void;
}

export function setupGoToTest(services: MenuServices, setup: GoToTestSetup): void {
  const { commands, menus, keymap } = services;
  /** The active editor's file, from its worktree's top; none in no worktree with a host. */
  const target = () => {
    const env = active();
    const host = env && hostFor(env.id);
    const file = setup.activeFile();
    if (!host || !file?.startsWith(`${env.id}/`)) return undefined;
    return { host, worktree: env.id, path: file.slice(env.id.length + 1) };
  };
  commands.register({
    id: 'navigate.test',
    label: 'T&est',
    text: () => {
      const file = target();
      return file && isTest(file.path) ? 'T&est Subject' : 'T&est';
    },
    enabled: () => target() !== undefined,
    run: async () => {
      const { host, worktree, path } = target() as NonNullable<ReturnType<typeof target>>;
      const name = path.slice(path.lastIndexOf('/') + 1);
      const test = isTest(path);
      try {
        const paths = (await host.request('git.files', { path: worktree })) as string[];
        const found = counterparts(path, paths);
        if (found.length === 0) {
          notifications.notify({
            title: test ? 'No Test Subject Found' : 'No Tests Found',
            content: test ? `No file ${name} tests, by its name.` : `No test named after ${name}.`,
            type: 'information',
          });
          return;
        }
        const open = (path: string) => {
          setup.open(`${worktree}/${path}`);
        };
        if (found.length === 1) {
          open(found[0] as string);
          return;
        }
        const items = found.map((path) => ({
          path,
          label: path.slice(path.lastIndexOf('/') + 1),
          detail: path.slice(0, Math.max(0, path.lastIndexOf('/'))),
          icon: () => fileIcon(path),
        }));
        const title = test ? `What ${name} Tests` : `Tests of ${name}`;
        const chosen = await openPicker({
          label: title,
          header: () => <span class="playground-popup__title">{title}</span>,
          position: 'top',
          items: (query) => fuzzyFilter(items, query),
        }).result;
        if (chosen) open(chosen.path);
      } catch (error) {
        notifications.notify({
          title: 'Cannot Go to Test',
          content: (error as Error).message,
          type: 'error',
        });
      }
    },
  });
  keymap?.bindDefault('Mod+Shift+T', 'navigate.test');
  // After Super Method, in both.
  menus.contribute({ menu: 'main/navigate', item: { command: 'navigate.test' }, group: 'b2' });
  menus.contribute({ menu: 'editor/content/goTo', item: { command: 'navigate.test' }, group: 'a' });
}
