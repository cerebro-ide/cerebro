// Navigate → Related Files, as WebStorm's Related Symbol (Ctrl+Alt+Home): the files that go with the
// active one, a component's styles, page and tests. WebStorm's key and its list of files are from
// memory, a claim; what counts as related is Claude's choice, open to change:
//
// - its tests, or what it tests (`go-to-test.tsx`);
// - those beside it with its name (`card.tsx`, `card.module.css`, `card.stories.tsx`);
// - those it names by their paths, and those that name it: a page's scripts and styles, a style
//   sheet's components. One script's imports of another are left out: Go to Declaration and Find
//   Usages have those.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { TextMatch } from './find.js';
import { chooseFile, counterparts, named, worktreeFile, type WorktreeFile } from './go-to-test.js';
import { localPath } from './markdown.js';
import { notificationsOf } from './notifications.js';

const notifications = notificationsOf('files');

/** The most lines naming a file that are looked through: a common name's may be many. */
const LINES = 2000;

export interface RelatedFile {
  path: string;
  group: string;
}

/** What a file's name begins with: `card` of `card.module.css` and of `card.test.tsx`. */
const stem = (path: string): string => named(path).name.replace(/(?<=.)\..*$/, '');

const isScript = (path: string): boolean => named(path).language === 'script';

const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);

/** The files, from the worktree's top, a text in the file at `path` names in quotes or brackets. */
export function filesNamed(path: string, text: string): string[] {
  return [...text.matchAll(/(?<=["'`(])[^"'`()\s]+(?=["'`)])/g)].flatMap(([address]) => {
    try {
      // From the worktree's top, a path from the root is one too, as a page's.
      return localPath(address.startsWith('/') ? '' : path, address) ?? [];
    } catch {
      // A `%` that isn't an address's.
      return [];
    }
  });
}

/** Among a worktree's files, those related to one, whose text is given; `naming` it are some of them. */
export function relatedFiles(
  path: string,
  text: string,
  paths: readonly string[],
  naming: readonly string[],
): RelatedFile[] {
  const there = new Set(paths);
  const apart = (other: string) => !(isScript(path) && isScript(other));
  const groups: [string, readonly string[]][] = [
    [named(path).test ? 'Test Subject' : 'Tests', counterparts(path, paths)],
    [
      'Same Name',
      paths.filter((other) => folderOf(other) === folderOf(path) && stem(other) === stem(path)),
    ],
    ['Files It Names', filesNamed(path, text).filter((other) => there.has(other) && apart(other))],
    ['Files That Name It', naming.filter(apart)],
  ];
  // Each once, where it's found first.
  const seen = new Set([path]);
  return groups.flatMap(([group, files]) =>
    files.flatMap((other) => {
      if (seen.has(other)) return [];
      seen.add(other);
      return { path: other, group };
    }),
  );
}

/** The worktree's files that name one by its path. */
async function filesNaming({ host, worktree, path }: WorktreeFile): Promise<string[]> {
  const { matches } = (await host.request('search.text', {
    path: worktree,
    query: path.slice(path.lastIndexOf('/') + 1),
    matchCase: true,
    limit: LINES,
  })) as { matches: TextMatch[] };
  return matches.flatMap(({ path: other, text }) => {
    const from = other.slice(worktree.length + 1);
    return filesNamed(from, text).includes(path) ? from : [];
  });
}

export interface RelatedFilesSetup {
  /** The active editor's file. */
  activeFile: () => string | undefined;
  /** Its text, as it's edited; none where it can't be read. */
  read: () => Promise<{ text: string } | undefined>;
  /** Opens a file. */
  open: (path: string) => void;
}

export function setupRelatedFiles(services: MenuServices, setup: RelatedFilesSetup): void {
  const { commands, menus } = services;
  const target = () => worktreeFile(setup.activeFile());
  commands.register({
    id: 'navigate.related',
    label: '&Related Files',
    dialog: true,
    enabled: () => target() !== undefined,
    run: async () => {
      const file = target() as WorktreeFile;
      const { host, worktree, path } = file;
      const name = path.slice(path.lastIndexOf('/') + 1);
      try {
        const [paths, read, naming] = await Promise.all([
          host.request('git.files', { path: worktree }) as Promise<string[]>,
          setup.read(),
          filesNaming(file),
        ]);
        const found = relatedFiles(path, read?.text ?? '', paths, naming);
        if (found.length === 0) {
          notifications.notify({
            title: 'No Related Files Found',
            content: `No tests of ${name}, no file with its name, and none it names or that names it.`,
            type: 'information',
          });
          return;
        }
        const chosen = await chooseFile(`Files Related to ${name}`, found);
        if (chosen !== undefined) setup.open(`${worktree}/${chosen}`);
      } catch (error) {
        notifications.notify({
          title: 'Cannot Find Related Files',
          content: (error as Error).message,
          type: 'error',
        });
      }
    },
  });
  // After Test, in both.
  menus.contribute({ menu: 'main/navigate', item: { command: 'navigate.related' }, group: 'b2' });
  menus.contribute({
    menu: 'editor/content/goTo',
    item: { command: 'navigate.related' },
    group: 'a',
  });
}
