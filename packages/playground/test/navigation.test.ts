import type { EditorArea } from '@cerebro-ide/layout';
import type { Mark } from '@cerebro-ide/ui-editor';
import { keepEncoding } from '../src/chosen-encodings.js';
import type { CallHierarchy, MethodHierarchy, TypeHierarchy } from '../src/hierarchy.js';
import { effect } from '@cerebro-ide/reactive';
import { EditorDocument } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { documentFor } from '../src/documents.js';
import { useProjects, workspace } from '../src/environments.js';
import {
  carets,
  changePlaces,
  focusing,
  history,
  linkedPlace,
  recentTabs,
  reveals,
  setupNavigation,
  tops,
  type Asked,
} from '../src/navigation.js';
import { globalSettings, settingsFor } from '../src/settings.js';
import { closeAll, FakeHost, popupItems, project } from './fakes.js';

const at = (path: string, line: number, extra: object = {}) => ({
  path,
  line,
  column: 2,
  ...extra,
});
/** What the language server and the index answer, by method; a method missing fails. */
let answers: Record<string, unknown> = {};
const host = new FakeHost(
  new Proxy(
    {},
    {
      get: (_, method: string) =>
        method in answers
          ? () => {
              const answer = answers[method];
              if (answer instanceof Error) throw answer;
              return answer;
            }
          : method === 'fs.read'
            ? () => ({ text: 'text' })
            : // Each line of a file that isn't open: its own number, and the word there.
              method === 'fs.lines'
              ? (params: unknown) =>
                  (params as { files: { lines: number[] }[] }).files.map(({ lines }) =>
                    lines.map((line) => `  b(${String(line + 1)});`),
                  )
              : undefined,
    },
  ),
);
const asked: Asked = { path: '/r/a.ts', text: 'const a = b;', line: 0, column: 10 };

const editor = (): EditorArea => (workspace.active as NonNullable<typeof workspace.active>).editor;
let nav: ReturnType<typeof setupNavigation>;

beforeAll(() => {
  // Recent Files and the edited ones as an earlier run kept them, one unreadable, one not a list;
  // a diff, as runs before kept them too, and what isn't a tab.
  localStorage.setItem(
    'cerebro.recent:/r',
    JSON.stringify([
      { id: 'diff:/r/d.ts', title: 'd.ts' },
      null,
      { id: '/r/old.ts', title: 'old.ts' },
    ]),
  );
  localStorage.setItem('cerebro.recent:/s', '{}');
  localStorage.setItem('cerebro.recentEdited:/r', '{unreadable');
  useProjects([project('/r', host), project('/s', undefined)]);
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  nav = setupNavigation(editor);
});

afterEach(async () => {
  await closeAll();
  answers = {};
  host.asked.length = 0;
  workspace.activate('/r');
  vi.restoreAllMocks();
});

const labels = async () => {
  const items = await popupItems();
  const groups = [...document.querySelectorAll('.cerebro-popup__group')].map((g) => g.textContent);
  const details = [...document.querySelectorAll('.cerebro-popup-item__detail')].map(
    (d) => d.textContent,
  );
  return { items, groups, details };
};
const title = () => document.querySelector('.cerebro-popup__search')?.getAttribute('aria-label');

describe('each environment’s Recent Files', () => {
  it('start from what the last run kept, and are kept as they change', async () => {
    const recent = recentTabs();
    expect(recent?.tabs.map((t) => t.id)).toEqual(['/r/old.ts']);
    expect(recent?.edited).toEqual([]);
    // A diff shown is listed, not kept between runs.
    nav.open({ id: 'diff:/r/e.ts', title: 'e.ts' });
    nav.open({ id: '/r/new.ts', title: 'new.ts' });
    expect(recent?.tabs.map((t) => t.id)).toEqual(['/r/new.ts', 'diff:/r/e.ts', '/r/old.ts']);
    await expect
      .poll(() => JSON.parse(localStorage.getItem('cerebro.recent:/r') as string) as unknown[])
      .toEqual([
        { id: '/r/new.ts', title: 'new.ts' },
        { id: '/r/old.ts', title: 'old.ts' },
      ]);
    // Still followed when they can't be kept.
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    nav.open({ id: '/r/third.ts', title: 'third.ts' });
    expect(recent?.tabs[0]?.id).toBe('/r/third.ts');
  });

  it('list a file edited first among the edited, in its environment, or the active one', async () => {
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    workspace.activate('/r');
    const edit = async (path: string) => {
      const doc = (await documentFor(path, () => 'sample')) as EditorDocument;
      doc.edit([{ from: 0, to: 0, insert: 'x' }]);
    };
    await edit('/r/a.ts');
    expect(recentTabs()?.edited).toEqual([{ id: '/r/a.ts', title: 'a.ts' }]);
    await edit('src/sample.ts');
    expect(recentTabs()?.edited[0]).toEqual({ id: 'src/sample.ts', title: 'sample.ts' });
    workspace.activate('/s');
    expect(recentTabs()?.edited).toEqual([]);
    workspace.close('/s');
  });
});

describe('Last and Next Edit Location', () => {
  it('go back to where the changes were, and on again, from where the caret is', async () => {
    const edit = async (path: string, line: number) => {
      const doc = (await documentFor(path, () => 'sample')) as EditorDocument;
      carets.set(path, { line, column: 1 });
      doc.edit([{ from: 0, to: 0, insert: 'x' }]);
      // The place is read once the editor has said where its caret is.
      await Promise.resolve();
    };
    await edit('/r/e1.ts', 3);
    await edit('/r/e2.ts', 7);
    const places = changePlaces();
    expect(places?.places.slice(-2).map((p) => [p.tab.id, p.at?.line])).toEqual([
      ['/r/e1.ts', 3],
      ['/r/e2.ts', 7],
    ]);
    nav.open({ id: '/r/e2.ts', title: 'e2.ts' });
    // At the last change: the one before it, its editor focused.
    places?.goBack(history()?.current());
    expect(editor().activeGroup.active).toBe('/r/e1.ts');
    expect(reveals.get('/r/e1.ts')).toMatchObject({ line: 3, column: 1 });
    expect(focusing.has('/r/e1.ts')).toBe(true);
    // Moved on in the file: back to the change is a jump within it, a place left.
    carets.set('/r/e1.ts', { line: 20, column: 0 });
    places?.goForward(history()?.current());
    expect(history()?.back.at(-1)).toMatchObject({ tab: { id: '/r/e1.ts' }, at: { line: 20 } });
    expect(places?.canGoForward).toBe(true);
    // A tab with no caret to show: it's opened only.
    places?.changed({ tab: { id: '/r/e3.ts', title: 'e3.ts' } });
    places?.goBack(history()?.current());
    expect(editor().activeGroup.active).toBe('/r/e3.ts');
  });

  it('are none without an environment', () => {
    vi.spyOn(workspace, 'active', 'get').mockReturnValue(undefined);
    expect(changePlaces()).toBeUndefined();
  });
});

describe('a jump to a place', () => {
  it('reads an open file again first, so the place is in what’s changed on disk since', async () => {
    answers['fs.read'] = { text: 'old' };
    const doc = (await documentFor('/r/changed.ts', () => 'sample')) as EditorDocument;
    // Changed outside Cerebro: a diff read from disk names a line the editor doesn't have yet.
    answers['fs.read'] = { text: 'one\ntwo\nthree' };
    const seen: string[] = [];
    const watching = effect(() => {
      if (reveals.get('/r/changed.ts')) seen.push(doc.text.peek().toString());
      return undefined;
    });
    nav.openAt(at('/r/changed.ts', 2));
    expect(reveals.has('/r/changed.ts')).toBe(false);
    expect(focusing.has('/r/changed.ts')).toBe(true);
    await expect.poll(() => seen).toEqual(['one\ntwo\nthree']);
    // The editor has the focus already, before the read: it isn't taken once it's done.
    expect(reveals.get('/r/changed.ts')).toEqual({ line: 2, column: 2, focus: false });
    // With what's highlighted there.
    const marks = [{ line: 0, column: 0 }];
    nav.openAt({ ...at('/r/marked.ts', 2), marks });
    expect(reveals.get('/r/marked.ts')).toEqual({ line: 2, column: 2, marks });
    watching.dispose();
    delete answers['fs.read'];
  });
});

describe('Back and Forward', () => {
  it('return to the places left, where the caret and the view were', () => {
    nav.open({ id: '/r/one.ts', title: 'one.ts' });
    carets.set('/r/one.ts', { line: 4, column: 1 });
    tops.set('/r/one.ts', 2);
    nav.openAt(at('/r/two.ts', 7));
    expect(reveals.get('/r/two.ts')).toEqual({ line: 7, column: 2 });
    // A jump within the file is a place left too.
    carets.set('/r/two.ts', { line: 7, column: 2 });
    nav.openAt(at('/r/two.ts', 9));
    history()?.goBack();
    expect(reveals.get('/r/two.ts')).toEqual({ line: 7, column: 2, top: undefined });
    history()?.goBack();
    expect(editor().activeGroup.active).toBe('/r/one.ts');
    expect(reveals.get('/r/one.ts')).toEqual({ line: 4, column: 1, top: 2 });
    // A tab without a caret (a diff) has none to put back.
    nav.open({ id: 'diff:x', title: 'x' });
    reveals.delete('/r/one.ts');
    nav.open({ id: '/r/one.ts', title: 'one.ts' });
    history()?.goBack();
    expect(editor().activeGroup.active).toBe('diff:x');
    expect(reveals.has('diff:x')).toBe(false);
  });

  it('go back to a diff until its tab closes, or always or never, as the setting says', () => {
    const visit = () => {
      nav.open({ id: '/r/one.ts', title: 'one.ts' });
      nav.open({ id: 'diff:x', title: 'x' });
      nav.open({ id: '/r/two.ts', title: 'two.ts' });
    };
    const group = () => editor().activeGroup.id;
    // Until the diff is closed, to start with, as IntelliJ's.
    visit();
    history()?.goBack();
    expect(editor().activeGroup.active).toBe('diff:x');
    history()?.goForward();
    editor().close(group(), 'diff:x');
    history()?.goBack();
    expect(editor().activeGroup.active).toBe('/r/one.ts');
    // Always: back to it, open again.
    globalSettings.layers.global.set('diff.navigationHistory', 'always');
    visit();
    editor().close(group(), 'diff:x');
    history()?.goBack();
    expect(editor().activeGroup.active).toBe('diff:x');
    // Never: passed over though open.
    globalSettings.layers.global.set('diff.navigationHistory', 'never');
    visit();
    history()?.goBack();
    expect(editor().activeGroup.active).toBe('/r/one.ts');
    globalSettings.layers.global.reset('diff.navigationHistory');
  });

  it('are none without an environment', () => {
    workspace.close('/r');
    try {
      expect([history(), recentTabs(), nav.available()]).toEqual([undefined, undefined, false]);
    } finally {
      workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    }
  });
});

describe('opening a file', () => {
  it('focuses its editor, each time asked', () => {
    nav.open({ id: '/r/f.ts', title: 'f.ts' });
    const first = focusing.get('/r/f.ts');
    nav.open({ id: '/r/f.ts', title: 'f.ts' });
    expect(focusing.get('/r/f.ts')).not.toBe(first);
  });

  it('starts its language server, if it has one, in the app', async () => {
    expect(nav.available()).toBe(true);
    answers = { 'lsp.open': null };
    nav.opened('/r/a.ts', 'text');
    await expect
      .poll(() => host.params('lsp.open'))
      .toEqual([{ worktree: '/r', path: '/r/a.ts', text: 'text' }]);
    answers = {};
    nav.opened('/r/a.ts', 'text');
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    nav.opened('/s/a.ts', 'text');
    expect(host.params('lsp.open')).toHaveLength(2);
    workspace.close('/s');
  });
});

describe('what a language server says of a file', () => {
  it('is its answer, or none where it has none or fails', async () => {
    answers = {
      'lsp.highlights': [{ from: 0, to: 1, kind: 'read' }],
      'lsp.markers': [{ line: 0 }],
      'lsp.folds': [{ from: { line: 0, column: 1 }, to: { line: 2, column: 0 } }],
      'lsp.problems': [{ message: 'no' }],
      'lsp.inlays': [{ kind: 'type' }, { kind: 'value' }, { kind: 'parameter' }],
      'lsp.completions': { incomplete: false, items: [{ label: 'a' }] },
      'lsp.hover': { text: 'Counts.' },
      'lsp.completionDetails': { edits: [{ text: 'import a;\n' }] },
    };
    expect(await nav.usages(asked)).toEqual([{ from: 0, to: 1, kind: 'read' }]);
    expect(await nav.completions(asked, false)).toEqual({
      incomplete: false,
      items: [{ label: 'a' }],
    });
    expect(await nav.documentation(asked)).toEqual({ text: 'Counts.' });
    expect(host.params('lsp.hover')).toEqual([{ worktree: '/r', ...asked }]);
    expect(await nav.completionDetails('/r/a.ts', { label: 'a', resolve: { data: 1 } })).toEqual({
      edits: [{ text: 'import a;\n' }],
    });
    expect(host.params('lsp.completions')).toEqual([{ worktree: '/r', ...asked }]);
    // Asked with the server's own item.
    expect(host.params('lsp.completionDetails')).toEqual([
      { worktree: '/r', path: '/r/a.ts', item: { data: 1 } },
    ]);
    expect(await nav.markers('/r/a.ts', 'text')).toEqual([{ line: 0 }]);
    expect(await nav.folds('/r/a.ts', 'text')).toEqual([
      { from: { line: 0, column: 1 }, to: { line: 2, column: 0 } },
    ]);
    expect(host.params('lsp.folds')).toEqual([{ worktree: '/r', path: '/r/a.ts', text: 'text' }]);
    expect(await nav.problems('/r/a.ts', 'text', () => undefined)).toEqual([{ message: 'no' }]);
    expect(await nav.inlays('/r/a.ts', 'text', ['type', 'parameter'])).toEqual([
      { kind: 'type' },
      { kind: 'parameter' },
    ]);
    expect(host.params('lsp.inlays')).toEqual([{ worktree: '/r', path: '/r/a.ts', text: 'text' }]);
    expect(host.params('lsp.highlights')).toEqual([{ worktree: '/r', ...asked }]);
    expect(host.params('lsp.markers')).toEqual([{ worktree: '/r', path: '/r/a.ts', text: 'text' }]);
    answers = {};
    expect(await nav.usages(asked)).toBeNull();
    expect(await nav.completions(asked, false)).toBeNull();
    expect(await nav.documentation(asked)).toBeNull();
    expect(await nav.completionDetails('/r/a.ts', { label: 'a' })).toBeNull();
    expect(await nav.markers('/r/a.ts', 'text')).toBeNull();
    expect(await nav.folds('/r/a.ts', 'text')).toBeNull();
    expect(await nav.problems('/r/a.ts', 'text', () => undefined)).toBeNull();
    expect(await nav.inlays('/r/a.ts', 'text', ['type'])).toBeNull();
  });

  it('is only what’s of the type expected where asked and it can tell, or else all of it', async () => {
    const all = { incomplete: false, items: [{ label: 'a' }, { label: 'b' }] };
    const fitting = { incomplete: false, items: [{ label: 'b' }] };
    answers = { 'lsp.completions': all, 'lsp.smartCompletions': fitting };
    expect(await nav.completions(asked, true)).toEqual(fitting);
    expect(host.params('lsp.smartCompletions')).toEqual([{ worktree: '/r', ...asked }]);
    expect(host.params('lsp.completions')).toEqual([]);
    expect(await nav.completions(asked, false)).toEqual(all);
    answers = { 'lsp.completions': all };
    expect(await nav.completions(asked, true)).toEqual(all);
  });

  it('is the code vision of its definitions, their authors from its blame', async () => {
    const definition = { name: 'f', line: 0, column: 9, start: 0, end: 0, usages: 2 };
    answers = {
      'lsp.codeVision': [definition],
      'git.blame': {
        lines: ['c1'],
        origins: [0],
        commits: [{ hash: 'c1', author: 'Ann', email: '', time: 0, committed: 0, message: '' }],
      },
    };
    expect(await nav.codeVision('/r/a.ts', 'function f() {}', ['usages', 'author'])).toEqual([
      { name: 'f', line: 0, column: 9, usages: 2, author: 'Ann' },
    ]);
    expect(host.params('lsp.codeVision')).toEqual([
      { worktree: '/r', path: '/r/a.ts', text: 'function f() {}', usages: true },
    ]);
    // The text blamed is the editor's.
    expect(host.params('git.blame')).toEqual([
      { path: '/r', file: '/r/a.ts', contents: 'function f() {}' },
    ]);
    // Only what's shown is asked for: not the usages, nor the blame. In the encoding chosen for it.
    keepEncoding('/r/a.ts', 'windows-1255');
    await nav.codeVision('/r/a.ts', 'x', ['author']);
    keepEncoding('/r/a.ts', 'utf-8');
    expect(host.params('git.blame')[1]).toMatchObject({ chosen: 'windows-1255' });
    expect(host.params('lsp.codeVision')).toHaveLength(2);
    expect(host.params('lsp.codeVision')[1]).toMatchObject({ usages: false });
    expect(host.params('git.blame')).toHaveLength(2);
    await nav.codeVision('/r/a.ts', 'x', ['usages']);
    expect(host.params('git.blame')).toHaveLength(2);
    // A file git doesn't have: no author.
    answers = { 'lsp.codeVision': [definition] };
    expect(await nav.codeVision('/r/a.ts', 'function f() {}', ['usages', 'author'])).toEqual([
      { name: 'f', line: 0, column: 9, usages: 2 },
    ]);
    // No server: none.
    answers = {};
    expect(await nav.codeVision('/r/a.ts', 'function f() {}', ['usages', 'author'])).toBeNull();
  });

  it('is none outside the app', async () => {
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    expect(await nav.usages(asked)).toBeNull();
    expect(await nav.completionDetails('/s/a.ts', { label: 'a' })).toBeNull();
    expect(await nav.markers('/s/a.ts', 'text')).toBeNull();
    expect(await nav.codeVision('/s/a.ts', 'text', ['usages'])).toBeNull();
    expect(await nav.folds('/s/a.ts', 'text')).toBeNull();
    expect(await nav.problems('/s/a.ts', 'text', () => undefined)).toBeNull();
    expect(await nav.inlays('/s/a.ts', 'text', ['type'])).toBeNull();
    expect(await nav.hasDefinition('a', asked)).toBe(false);
    workspace.close('/s');
    workspace.close('/r');
    try {
      expect(await nav.usages(asked)).toBeNull();
      expect(await nav.completionDetails('/r/a.ts', { label: 'a' })).toBeNull();
      expect(await nav.markers('/r/a.ts', 'text')).toBeNull();
      expect(await nav.codeVision('/r/a.ts', 'text', ['usages'])).toBeNull();
      expect(await nav.folds('/r/a.ts', 'text')).toBeNull();
      expect(await nav.problems('/r/a.ts', 'text', () => undefined)).toBeNull();
      expect(await nav.inlays('/r/a.ts', 'text', ['type'])).toBeNull();
      nav.opened('/r/a.ts', 'text');
      expect(host.asked).toEqual([]);
    } finally {
      workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    }
  });
});

describe('a gutter marker', () => {
  const mark = (targets: object[]): Mark =>
    ({ line: 0, kind: 'implemented', name: 'Shape', targets }) as unknown as Mark;

  it('goes to its one place', async () => {
    await nav.goToMarked(mark([at('/r/circle.ts', 3)]));
    expect(editor().activeGroup.active).toBe('/r/circle.ts');
  });

  it('offers its places, as IntelliJ’s list, and goes to the one chosen', async () => {
    const done = nav.goToMarked(mark([at('/r/circle.ts', 3), at('/elsewhere/square.ts', 5)]));
    expect(await labels()).toEqual({
      items: ['circle.ts', 'square.ts'],
      groups: [],
      details: ['circle.ts:4', '/elsewhere/square.ts:6'],
    });
    expect(title()).toBe('Implementations of Shape');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await done;
    expect(editor().activeGroup.active).toBe('/elsewhere/square.ts');
    expect(reveals.get('/elsewhere/square.ts')).toEqual({ line: 5, column: 2 });
  });
});

describe('Go to Super Method', () => {
  // A class on lines 0 to 4 with a method on lines 1 to 3, and another class after.
  const place = (line: number, column: number) => ({ line, column });
  const symbol = (name: string, from: number, to: number, children: object[] = []) => ({
    name,
    from: place(from, 0),
    to: place(to, 1),
    at: place(from, 2),
    children,
  });
  const structure = [symbol('Square', 0, 4, [symbol('area', 1, 3)]), symbol('Other', 6, 7)];
  const up = (line: number, kind: string, path: string) => ({
    line,
    kind,
    name: 'n',
    targets: [at(path, 1)],
  });
  const inFile = (line: number, column: number): Asked => ({ ...asked, line, column });

  it('goes where the up marker of the innermost member or type around the caret goes', async () => {
    answers = {
      'lsp.structure': structure,
      'lsp.markers': [up(0, 'implements', '/r/shape.ts'), up(1, 'overrides', '/r/base.ts')],
    };
    await nav.goToSuperMethod(inFile(2, 4));
    expect(editor().activeGroup.active).toBe('/r/base.ts');
    expect(host.params('lsp.structure')).toEqual([
      { worktree: '/r', path: '/r/a.ts', text: asked.text },
    ]);
    // In the class, not its method: the class's.
    await nav.goToSuperMethod(inFile(4, 0));
    expect(editor().activeGroup.active).toBe('/r/shape.ts');
  });

  it('goes to the type’s where its member has none, and nowhere without one', async () => {
    answers = {
      'lsp.structure': structure,
      // A down marker isn't one to go up by.
      'lsp.markers': [up(0, 'implements', '/r/shape.ts'), up(1, 'implemented', '/r/sub.ts')],
    };
    await nav.goToSuperMethod(inFile(2, 0));
    expect(editor().activeGroup.active).toBe('/r/shape.ts');
    editor().open({ id: '/r/a.ts', title: 'a.ts' });
    // In the other class, or outside any, or with no server: nowhere.
    await nav.goToSuperMethod(inFile(6, 3));
    await nav.goToSuperMethod(inFile(5, 0));
    answers = {};
    await nav.goToSuperMethod(inFile(2, 0));
    expect(editor().activeGroup.active).toBe('/r/a.ts');
  });
});

describe('Call Hierarchy', () => {
  const area = {
    name: 'area',
    path: '/r/a.ts',
    at: { line: 0, column: 9 },
    calls: [],
    item: { n: 1 },
  };

  it('is of the function at a place, and asks its file’s server what calls each, and what each calls', async () => {
    answers = { 'lsp.prepareCalls': [area], 'lsp.incomingCalls': [], 'lsp.outgoingCalls': [] };
    const hierarchy = (await nav.callHierarchy(asked)) as CallHierarchy;
    expect(hierarchy).toMatchObject({ of: 'calls', worktree: '/r', root: area });
    expect(host.params('lsp.prepareCalls')).toEqual([{ worktree: '/r', ...asked }]);
    expect(await hierarchy.callers(area)).toEqual([]);
    expect(host.params('lsp.incomingCalls')).toEqual([
      { worktree: '/r', path: '/r/a.ts', item: { n: 1 } },
    ]);
    expect(await hierarchy.callees(area)).toEqual([]);
    expect(host.params('lsp.outgoingCalls')).toEqual([
      { worktree: '/r', path: '/r/a.ts', item: { n: 1 } },
    ]);
  });

  it('says why there’s none: nothing there, or no server', async () => {
    answers = { 'lsp.prepareCalls': [] };
    expect(await nav.callHierarchy(asked)).toEqual({
      refused: 'No function or method at the caret.',
    });
    answers = { 'lsp.prepareCalls': null };
    expect(await nav.callHierarchy(asked)).toEqual({ refused: 'No language server answered.' });
  });
});

describe('Method Hierarchy', () => {
  const place = { path: '/r/base.ts', line: 2, column: 13 };
  const shape = { ...place, name: 'Shape', kind: 'interface', line: 0, method: 'area' };
  const items = [
    { ...shape, state: 'defined', at: { line: 0, column: 25 } },
    { ...shape, name: 'Base', kind: 'class', line: 2, state: 'inherited' },
  ];

  it('is of the method at a place, in the types that have it, and asks for their subtypes', async () => {
    answers = { 'lsp.prepareMethod': items, 'lsp.methodSubtypes': [items[1]] };
    const hierarchy = (await nav.methodHierarchy(asked)) as MethodHierarchy;
    expect(host.params('lsp.prepareMethod')).toEqual([{ worktree: '/r', ...asked }]);
    expect(hierarchy).toMatchObject({ of: 'methods', worktree: '/r', method: 'area' });
    expect(hierarchy.root).toBe(hierarchy.chain[0]);
    expect(hierarchy.chain).toMatchObject([
      {
        name: 'Shape',
        detail: 'base.ts',
        method: { state: 'defined', at: { line: 0, column: 25 } },
      },
      { name: 'Base', at: { line: 2, column: 13 }, method: { state: 'inherited' } },
    ]);
    expect(await hierarchy.subtypes(hierarchy.root)).toEqual([hierarchy.chain[1]]);
    expect(host.params('lsp.methodSubtypes')).toEqual([
      { worktree: '/r', path: '/r/base.ts', line: 0, column: 13, method: 'area' },
    ]);
    answers['lsp.methodSubtypes'] = null;
    expect(await hierarchy.subtypes(hierarchy.root)).toBeNull();
  });

  it('says why there’s none: outside a method, or no server', async () => {
    answers = { 'lsp.prepareMethod': [] };
    expect(await nav.methodHierarchy(asked)).toEqual({ refused: 'No method at the caret.' });
    answers = { 'lsp.prepareMethod': null };
    expect(await nav.methodHierarchy(asked)).toEqual({ refused: 'No language server answered.' });
  });
});

describe('Type Hierarchy', () => {
  const shape = { name: 'Shape', kind: 'interface', path: '/r/src/shape.ts', line: 0, column: 17 };
  const base = { name: 'Base', kind: 'class', path: '/r/base.ts', line: 2, column: 13 };
  const node = (type: typeof shape) => ({
    name: type.name,
    kind: type.kind,
    detail: type.path.split('/').at(-1) as string,
    path: type.path,
    at: { line: type.line, column: type.column },
    calls: [],
    item: undefined,
  });

  it('is of the type at a place, its file’s name beside it, and asks for its supertypes and subtypes', async () => {
    answers = { 'lsp.prepareTypes': [base], 'lsp.supertypes': [shape], 'lsp.subtypes': null };
    const hierarchy = (await nav.typeHierarchy(asked)) as TypeHierarchy;
    expect(hierarchy).toMatchObject({ of: 'types', worktree: '/r', root: node(base) });
    expect(host.params('lsp.prepareTypes')).toEqual([{ worktree: '/r', ...asked }]);
    expect(await hierarchy.supertypes(node(base))).toEqual([node(shape)]);
    expect(host.params('lsp.supertypes')).toEqual([
      { worktree: '/r', path: '/r/base.ts', line: 2, column: 13 },
    ]);
    // No answer: none.
    expect(await hierarchy.subtypes(node(base))).toBeNull();
    expect(host.params('lsp.subtypes')).toEqual([
      { worktree: '/r', path: '/r/base.ts', line: 2, column: 13 },
    ]);
  });

  it('says why there’s none: outside a type, or no server', async () => {
    answers = { 'lsp.prepareTypes': [] };
    expect(await nav.typeHierarchy(asked)).toEqual({
      refused: 'No class or interface at the caret.',
    });
    answers = { 'lsp.prepareTypes': null };
    expect(await nav.typeHierarchy(asked)).toEqual({ refused: 'No language server answered.' });
  });
});

describe('Quick Definition', () => {
  it('shows each definition’s declaration, named, its lines as its document has them', async () => {
    answers = {
      'lsp.definitionSpans': [
        { path: '/r/quick.ts', line: 1, column: 9, first: 1, last: 2 },
        { path: '/r/quick.ts', line: 3, column: 0, first: 3, last: 3 },
      ],
      'fs.read': { text: 'a\nfunction fé1() {\n}\nb\n' },
    };
    const found = await nav.quickDefinition(asked);
    expect(found).toMatchObject([
      { name: 'fé1', path: '/r/quick.ts', text: 'function fé1() {\n}' },
      { name: 'b', text: 'b' },
    ]);
    expect(host.params('lsp.definitionSpans')).toEqual([{ worktree: '/r', ...asked }]);
    found?.[0]?.open();
    await expect.poll(() => reveals.get('/r/quick.ts')).toMatchObject({ line: 1, column: 9 });
  });

  it('shows none with no definition, no server, or a file it can’t read', async () => {
    answers = { 'lsp.definitionSpans': [] };
    expect(await nav.quickDefinition(asked)).toBeNull();
    answers = { 'lsp.definitionSpans': null };
    expect(await nav.quickDefinition(asked)).toBeNull();
    answers = {
      'lsp.definitionSpans': [{ path: '/r/unreadable.ts', line: 0, column: 0, first: 0, last: 0 }],
      'fs.read': new Error('gone'),
    };
    expect(await nav.quickDefinition(asked)).toBeNull();
  });
});

describe('A symbol’s link in documentation', () => {
  it('names a place as TypeScript writes it for JSDoc’s {@link}', () => {
    expect(linkedPlace('file:///r/a%20b.ts#2,17-2,22')).toEqual({
      path: '/r/a b.ts',
      line: 1,
      column: 16,
    });
    // A Windows drive as git writes it.
    expect(linkedPlace('file:///c%3A/r/a.ts#1,1-1,4')).toEqual({
      path: 'C:/r/a.ts',
      line: 0,
      column: 0,
    });
    // Not a symbol's: a page, a file with no place, another host's, or what can't be read.
    for (const address of [
      'https://example.com/#1,1',
      'file:///r/a.ts',
      'file://server/r/a.ts#1,1',
      'file:///r/%E0.ts#1,1',
    ])
      expect(linkedPlace(address)).toBeUndefined();
  });

  it('shows its symbol’s documentation, from its file’s server, as its document has it', async () => {
    answers = { 'fs.read': { text: 'function total() {}\n' }, 'lsp.hover': { text: 'A total.' } };
    expect(await nav.linkedDocumentation('file:///r/total.ts#1,10-1,15')).toEqual({
      text: 'A total.',
    });
    expect(host.params('lsp.hover').at(-1)).toEqual({
      worktree: '/r',
      path: '/r/total.ts',
      line: 0,
      column: 9,
      text: 'function total() {}\n',
    });
    // None for another link, or a file it can't read.
    expect(await nav.linkedDocumentation('https://example.com')).toBeNull();
    answers = { 'fs.read': new Error('gone') };
    expect(await nav.linkedDocumentation('file:///r/gone.ts#1,1-1,2')).toBeNull();
  });
});

describe('Next Method and Previous Method', () => {
  const symbol = (line: number, column: number, children: object[] = []) => ({
    name: 's',
    from: { line, column: 0 },
    to: { line: line + 1, column: 0 },
    at: { line, column },
    children,
  });

  it('go to the nearest symbol’s name on a line after the caret’s, or before it', async () => {
    // A class on line 2, its methods on 4 and 8, and two functions on 12.
    answers = {
      'lsp.structure': [symbol(2, 6, [symbol(8, 2), symbol(4, 2)]), symbol(12, 9), symbol(12, 2)],
    };
    // Scrolled as IntelliJ's: CENTER_DOWN, and CENTER_UP for Previous Method.
    await nav.goToMethod({ ...asked, line: 4, column: 0 }, true);
    await expect
      .poll(() => reveals.get('/r/a.ts'))
      .toMatchObject({ line: 8, column: 2, scroll: 'centerDown' });
    await nav.goToMethod({ ...asked, line: 4, column: 9 }, false);
    await expect
      .poll(() => reveals.get('/r/a.ts'))
      .toMatchObject({ line: 2, column: 6, scroll: 'centerUp' });
    // The first on its line.
    await nav.goToMethod({ ...asked, line: 9, column: 0 }, true);
    await expect
      .poll(() => reveals.get('/r/a.ts'))
      .toMatchObject({ line: 12, column: 2, scroll: 'centerDown' });
  });

  it('go nowhere past the first or the last, or with no server', async () => {
    answers = { 'lsp.structure': [symbol(2, 6)] };
    reveals.delete('/r/a.ts');
    await nav.goToMethod({ ...asked, line: 2, column: 0 }, true);
    await nav.goToMethod({ ...asked, line: 2, column: 9 }, false);
    answers = { 'lsp.structure': null };
    await nav.goToMethod({ ...asked, line: 0, column: 0 }, true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reveals.has('/r/a.ts')).toBe(false);
  });
});

describe('Go to Definition', () => {
  it('is there where the language server, or else the index, has a definition', async () => {
    answers = { 'lsp.definitions': [at('/r/a.ts', 1)] };
    expect(await nav.hasDefinition('a', asked)).toBe(true);
    answers = { 'lsp.definitions': [] };
    expect(await nav.hasDefinition('a', asked)).toBe(false);
    answers = { 'index.definitions': [at('/r/a.ts', 1)] };
    expect(await nav.hasDefinition('a', asked)).toBe(true);
    expect(host.params('index.definitions')).toEqual([{ worktree: '/r', name: 'a' }]);
    answers = {};
    expect(await nav.hasDefinition('a', asked)).toBe(false);
  });

  it('goes to the language server’s one definition, or offers several', async () => {
    answers = { 'lsp.definitions': [at('/r/def.ts', 1)] };
    await nav.goToDefinition('a', asked);
    expect(editor().activeGroup.active).toBe('/r/def.ts');
    // Each named by what's declared there, when the server says: a class and its constructor.
    answers = {
      'lsp.definitions': [
        at('/r/d1.ts', 1),
        at('/r/d2.ts', 2, { name: 'A', kind: 'class' }),
        at('/r/d2.ts', 3, { name: 'constructor', kind: 'constructor' }),
      ],
    };
    const done = nav.goToDefinition('a', asked);
    expect(await labels()).toEqual({
      items: ['a', 'A', 'constructor'],
      groups: [],
      details: ['d1.ts:2', 'd2.ts:3', 'd2.ts:4'],
    });
    expect(title()).toBe('Definitions of a');
    const items = [...document.querySelectorAll('.cerebro-popup-item')];
    expect(
      items.map((item) => item.querySelector('.cerebro-popup-item__shortcut')?.textContent ?? ''),
    ).toEqual(['', 'class', 'constructor']);
    expect(items.map((item) => item.querySelector('svg text')?.textContent ?? 'file')).toEqual([
      'file',
      'C',
      'm',
    ]);
    await userEvent.keyboard('{Escape}');
    await done;
    expect(editor().activeGroup.active).toBe('/r/def.ts');
  });

  it('goes by name, as the index matches it, without a language server', async () => {
    answers = { 'index.definitions': [at('/r/byname.ts', 1)] };
    await nav.goToDefinition('a');
    expect(editor().activeGroup.active).toBe('/r/byname.ts');
    answers = {
      'lsp.definitions': null,
      'index.definitions': [at('/r/n1.ts', 1, { name: 'aa', kind: 'class' }), at('/r/n2.ts', 2)],
    };
    const done = nav.goToDefinition('a', asked);
    expect(await labels()).toEqual({
      items: ['aa', 'a'],
      groups: ['Name matches'],
      details: ['n1.ts:2', 'n2.ts:3'],
    });
    expect(document.querySelector('.cerebro-popup-item__shortcut')?.textContent).toBe('class');
    await userEvent.keyboard('{Escape}');
    await done;
    answers = { 'index.definitions': [] };
    const none = nav.goToDefinition('zz');
    await popupItems();
    expect(document.querySelector('.cerebro-popup__empty')?.textContent).toBe(
      'No definition named zz',
    );
    await userEvent.keyboard('{Escape}');
    await none;
  });

  it('shows the usages on a declaration, as IntelliJ’s, its definition being where the caret is', async () => {
    // The caret at `b` (column 10): a definition starting there is the declaration itself.
    answers = {
      'lsp.definitions': [at('/r/a.ts', 0, { column: 10 })],
      'lsp.usages': [at('/r/src/u1.ts', 1)],
    };
    let done = nav.goToDefinition('b', asked);
    expect(await labels()).toEqual({ items: ['b(2);'], groups: [], details: ['src/u1.ts:2'] });
    expect(title()).toBe('Usages of b');
    expect(host.params('lsp.usages')).toEqual([{ worktree: '/r', ...asked }]);
    await userEvent.keyboard('{Escape}');
    await done;
    // Anywhere in the word: the caret at its end.
    answers = { ...answers, 'lsp.definitions': [at('/r/a.ts', 0, { column: 9 })] };
    done = nav.goToDefinition('b', asked);
    await expect.poll(title).toBe('Usages of b');
    await userEvent.keyboard('{Escape}');
    await done;
    // The index's name matches, without a server: the same.
    answers = {
      'lsp.definitions': null,
      'index.definitions': [at('/r/a.ts', 0, { column: 10 })],
      'index.usages': [at('/r/u2.ts', 4)],
    };
    done = nav.goToDefinition('b', asked);
    expect(await labels()).toEqual({
      items: ['b(5);'],
      groups: ['Name matches'],
      details: ['u2.ts:5'],
    });
    await userEvent.keyboard('{Escape}');
    await done;
  });

  it('goes to the definition from anywhere else, and lists several with the declaration among them', async () => {
    const elsewhere = [
      // Another file; another line; before the word; after it.
      at('/r/b.ts', 0, { column: 10 }),
      at('/r/a.ts', 1, { column: 10 }),
      at('/r/a.ts', 0, { column: 8 }),
      at('/r/a.ts', 0, { column: 11 }),
    ];
    for (const place of elsewhere) {
      answers = { 'lsp.definitions': [place] };
      await nav.goToDefinition('b', asked);
      expect(host.params('lsp.usages')).toEqual([]);
    }
    expect(editor().activeGroup.active).toBe('/r/a.ts');
    answers = { 'lsp.definitions': [at('/r/a.ts', 0, { column: 10 }), at('/r/b.ts', 3)] };
    const done = nav.goToDefinition('b', asked);
    await expect.poll(title).toBe('Definitions of b');
    await userEvent.keyboard('{Escape}');
    await done;
  });

  it('finds no definitions without an environment', async () => {
    workspace.close('/r');
    try {
      const done = nav.goToDefinition('a');
      await popupItems();
      expect(document.querySelector('.cerebro-popup__empty')?.textContent).toBe(
        'No definition named a',
      );
      await userEvent.keyboard('{Escape}');
      await done;
    } finally {
      workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    }
  });
});

describe('Go to Implementation and Go to Type Declaration', () => {
  it('go to the language server’s one place', async () => {
    answers = { 'lsp.implementations': [at('/r/impl.ts', 1)] };
    await nav.goToImplementation('a', asked);
    expect(editor().activeGroup.active).toBe('/r/impl.ts');
    expect(host.params('lsp.implementations')).toEqual([{ worktree: '/r', ...asked }]);
    answers = { 'lsp.typeDefinitions': [at('/r/type.ts', 1)] };
    await nav.goToTypeDeclaration('a', asked);
    expect(editor().activeGroup.active).toBe('/r/type.ts');
  });

  it('offer several, as IntelliJ’s lists', async () => {
    answers = {
      'lsp.implementations': [
        { ...at('/r/i1.ts', 1), name: 'Cat', kind: 'class' },
        at('/r/i2.ts', 2),
      ],
    };
    let done = nav.goToImplementation('a', asked);
    expect(await labels()).toEqual({
      // By its class, or its file where that's not known.
      items: ['Cat', 'i2.ts'],
      groups: [],
      details: ['i1.ts:2', 'i2.ts:3'],
    });
    expect(title()).toBe('Choose Implementation of a (2 found)');
    await userEvent.keyboard('{Enter}');
    await done;
    expect(editor().activeGroup.active).toBe('/r/i1.ts');
    answers = { 'lsp.typeDefinitions': [at('/r/t1.ts', 1), at('/r/t2.ts', 2)] };
    done = nav.goToTypeDeclaration('a', asked);
    expect((await labels()).items).toEqual(['t1.ts', 't2.ts']);
    expect(title()).toBe('Choose Type');
    await userEvent.keyboard('{Escape}');
    await done;
  });

  it('say there are no implementations, as IntelliJ, and go nowhere with no type', async () => {
    answers = { 'lsp.implementations': null };
    const done = nav.goToImplementation('a', asked);
    await popupItems();
    expect(document.querySelector('.cerebro-popup__empty')?.textContent).toBe(
      'No implementations found',
    );
    await userEvent.keyboard('{Escape}');
    await done;
    answers = { 'lsp.typeDefinitions': [] };
    const before = editor().activeGroup.active;
    await nav.goToTypeDeclaration('a', asked);
    expect(editor().activeGroup.active).toBe(before);
    // No server: nothing either.
    answers = { 'lsp.typeDefinitions': null };
    await nav.goToTypeDeclaration('a', asked);
    expect(editor().activeGroup.active).toBe(before);
    expect(document.querySelector('.cerebro-popup')).toBeNull();
  });
});

describe('context actions', () => {
  const caret = () => {
    const place = document.createElement('div');
    place.style.cssText = 'position: fixed; left: 100px; top: 200px; width: 0; height: 20px;';
    document.body.append(place);
    return place;
  };
  const fix = {
    title: 'from lib import walk',
    edits: [
      { from: { line: 0, column: 0 }, to: { line: 0, column: 4 }, text: 'walk' },
      { from: { line: 0, column: 0 }, to: { line: 0, column: 0 }, text: 'from lib import walk\n' },
    ],
  };
  const ignore = {
    title: 'Add `# pyright: ignore`',
    edits: [{ from: { line: 0, column: 6 }, to: { line: 0, column: 6 }, text: '  # ignore' }],
  };

  it('lists the server’s below the caret, and makes the one chosen in the document', async () => {
    const doc = new EditorDocument('walk()\n');
    const here = { path: '/r/a.py', text: 'walk()\n', line: 0, column: 2 };
    answers = { 'lsp.contextActions': [fix, ignore] };
    const focused = focusing.get('/r/a.py');
    const place = caret();
    const done = nav.contextActions(here, place, doc);
    expect(await popupItems()).toEqual(['from lib import walk', 'Add `# pyright: ignore`']);
    expect(host.params('lsp.contextActions')).toEqual([{ worktree: '/r', ...here }]);
    const popup = document.querySelector('.cerebro-popup') as HTMLElement;
    expect(popup.getBoundingClientRect().top).toBeGreaterThanOrEqual(220);
    expect(popup.getBoundingClientRect().left).toBe(100);
    // Filtered as typed, as IntelliJ's list.
    await userEvent.keyboard('ignore');
    expect(await popupItems()).toEqual(['Add `# pyright: ignore`']);
    await userEvent.keyboard('{Backspace>6/}{Enter}');
    await done;
    expect(doc.content()).toBe('from lib import walk\nwalk()\n');
    // Undone as one edit.
    expect(doc.lastEdit?.before.toString()).toBe('walk()\n');
    // The editor has the focus again.
    expect(focusing.get('/r/a.py')).not.toBe(focused);
    place.remove();
  });

  it('lists what else can be done there last, and runs it', async () => {
    const doc = new EditorDocument('walk()\n');
    answers = { 'lsp.contextActions': [fix] };
    const place = caret();
    const run = vi.fn();
    const here = { path: '/r/a.py', text: 'walk()\n', line: 0, column: 2 };
    const done = nav.contextActions(here, place, doc, [{ title: 'Save', run }]);
    expect(await popupItems()).toEqual(['from lib import walk', 'Save']);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await done;
    expect(run).toHaveBeenCalledOnce();
    expect(doc.content()).toBe('walk()\n');
    place.remove();
  });

  it('makes none in text changed since, or when none is chosen', async () => {
    const doc = new EditorDocument('walk()\n');
    const here = { path: '/r/a.py', text: 'walk()\n', line: 0, column: 2 };
    answers = { 'lsp.contextActions': [fix] };
    const place = caret();
    let done = nav.contextActions(here, place, doc);
    await popupItems();
    doc.edit([{ from: 0, to: 0, insert: '#' }]);
    await userEvent.keyboard('{Enter}');
    await done;
    expect(doc.content()).toBe('#walk()\n');
    done = nav.contextActions({ ...here, text: '#walk()\n' }, place, doc);
    await popupItems();
    await userEvent.keyboard('{Escape}');
    await done;
    expect(doc.content()).toBe('#walk()\n');
    place.remove();
  });

  it('says whether there are any, for the bulb', async () => {
    const here = { path: '/r/a.py', text: 'walk()\n', line: 0, column: 2 };
    answers = { 'lsp.contextActions': [fix] };
    expect(await nav.hasContextActions(here)).toBe(true);
    answers = { 'lsp.contextActions': [] };
    expect(await nav.hasContextActions(here)).toBe(false);
    answers = { 'lsp.contextActions': null };
    expect(await nav.hasContextActions(here)).toBe(false);
    // ESLint's, which the server isn't asked for.
    const broken = { from: { line: 0, column: 0 }, to: { line: 0, column: 4 }, rule: 'no-walk' };
    answers = { 'eslint.lint': { problems: [{ ...broken, message: 'No.', suggestions: [] }] } };
    settingsFor('/r').layers.repo.set('eslint.run', 'on');
    const script = { ...here, path: '/r/a.js' };
    await nav.problems(script.path, script.text, () => undefined);
    const asked = host.params('lsp.contextActions').length;
    expect(await nav.hasContextActions(here, [{ title: 'Save', run: vi.fn() }])).toBe(true);
    expect(await nav.hasContextActions(script)).toBe(true);
    expect(host.params('lsp.contextActions')).toHaveLength(asked);
    settingsFor('/r').layers.repo.reset('eslint.run');
  });

  it('says there are none, as IntelliJ, with no server to ask', async () => {
    const doc = new EditorDocument('x');
    const place = caret();
    const done = nav.contextActions({ ...asked, text: 'x' }, place, doc);
    await vi.waitUntil(() => document.querySelector('.cerebro-popup__empty'));
    expect(document.querySelector('.cerebro-popup__empty')?.textContent).toBe(
      'No context actions available at this location',
    );
    await userEvent.keyboard('{Escape}');
    await done;
    place.remove();
  });
});

describe('Find Usages', () => {
  it('finds the lines for the Find window, each once, as the files’ documents have them', async () => {
    const doc = (await documentFor('/r/src/open.ts', () => 'sample')) as EditorDocument;
    doc.replace('one\nfoo(b, b)\n');
    answers = {
      'lsp.usages': [
        at('/r/src/u1.ts', 7, { column: 2 }),
        at('/r/src/open.ts', 1, { column: 7 }),
        at('/r/src/u1.ts', 1, { column: 2 }),
        at('/r/src/open.ts', 1, { column: 4 }),
        // A line it hasn't any more.
        at('/r/src/open.ts', 9, { column: 0 }),
      ],
    };
    expect(await nav.findUsages('b', asked)).toEqual({
      worktree: '/r',
      tab: "Usages of 'b'",
      title: "Usages of 'b' in Project",
      matches: [
        {
          path: '/r/src/open.ts',
          line: 1,
          text: 'foo(b, b)',
          ranges: [
            [4, 5],
            [7, 8],
          ],
          uses: ['read', 'read'],
        },
        { path: '/r/src/open.ts', line: 9, text: '', ranges: [[0, 0]], uses: ['read'] },
        { path: '/r/src/u1.ts', line: 1, text: '  b(2);', ranges: [[2, 3]], uses: ['call'] },
        { path: '/r/src/u1.ts', line: 7, text: '  b(8);', ranges: [[2, 3]], uses: ['call'] },
      ],
      limited: false,
      noun: ['usage', 'usages'],
      again: expect.any(Function) as unknown,
    });
    // As long as the host says it is: a class with a hyphen, whole.
    answers = { 'lsp.usages': [at('/r/src/u1.ts', 1, { column: 2, length: 3 })] };
    expect(await nav.findUsages('b', asked)).toMatchObject({ matches: [{ ranges: [[2, 5]] }] });
    // By name, without a server, which its title says; and none.
    answers = { 'index.usages': [at('/r/u2.ts', 4, { column: 2 })] };
    expect(await nav.findUsages('b', asked)).toMatchObject({
      title: "Usages of 'b' in Project, by name",
    });
    answers = { 'lsp.usages': [] };
    expect(await nav.findUsages('b', asked)).toMatchObject({ matches: [] });
  });

  it('says what each does: writes, calls, imports, or else reads', async () => {
    const lines = [
      ["import { b } from './b';", 'import'],
      ["export { b } from './b';", 'import'],
      ['from b import c', 'import'],
      ['b = 1;', 'write'],
      ['b<T>(1);', 'call'],
      ['important(b);', 'read'],
      ['export const c = b;', 'read'],
    ] as const;
    const doc = (await documentFor('/r/src/kinds.ts', () => 'sample')) as EditorDocument;
    doc.replace(lines.map(([text]) => text).join('\n'));
    answers = {
      'lsp.usages': lines.map(([text, type], line) => ({
        ...at('/r/src/kinds.ts', line, { column: text.search(/\bb\b/) }),
        // A server says an import's name is written to.
        ...(type === 'write' || type === 'import' ? { write: true } : {}),
      })),
    };
    const { matches } = await nav.findUsages('b', asked);
    expect(matches.map((match) => match.uses)).toEqual(lines.map(([, type]) => [type]));
  });

  it('finds a file’s or a folder’s, by its server, or else the lines with its name', async () => {
    const file = { path: '/r/lib/sums.ts', name: 'sums.ts', kind: 'file' } as const;
    answers = {
      'lsp.fileUsages': [
        at('/r/src/u1.ts', 1, { length: 4 }),
        // Its own mention of itself.
        at('/r/lib/sums.ts', 3, { length: 4 }),
      ],
    };
    const found = await nav.fileUsages(file);
    expect(found).toMatchObject({
      worktree: '/r',
      tab: "Usages of 'sums.ts'",
      title: "Usages of 'sums.ts' in Project",
      matches: [{ path: '/r/src/u1.ts', line: 1, ranges: [[2, 6]], uses: ['read'] }],
    });
    expect(host.params('lsp.fileUsages')).toEqual([{ worktree: '/r', path: '/r/lib/sums.ts' }]);
    // None knows of any: by name, as a page's script.
    const text = '<script src="sums.ts">';
    const line = (path: string) => ({ path, line: 2, text, ranges: [[13, 20]] });
    answers = {
      'lsp.fileUsages': [],
      'search.text': { matches: [line('/r/page.html'), line('/r/lib/sums.ts')], limited: false },
    };
    expect(await found.again?.()).toMatchObject({
      title: "Usages of 'sums.ts' in Project, by name",
      matches: [{ ...line('/r/page.html'), uses: ['read'] }],
    });
    // A document's links to it don't tell of the page's: both, each line once.
    answers = {
      'lsp.fileUsages': [at('/r/read.md', 2, { length: 4 }), at('/r/read.md', 0, { length: 4 })],
      'search.text': { matches: [line('/r/page.html'), line('/r/read.md')], limited: false },
    };
    const linked = await nav.fileUsages(file);
    expect(linked.title).toBe("Usages of 'sums.ts' in Project, by name");
    expect(linked.matches.map((match) => [match.path, match.line, match.ranges])).toEqual([
      ['/r/page.html', 2, [[13, 20]]],
      ['/r/read.md', 0, [[2, 6]]],
      ['/r/read.md', 2, [[2, 6]]],
    ]);
    // A document's own are Markdown's to tell.
    expect((await nav.fileUsages({ ...file, path: '/r/a.md', name: 'a.md' })).title).toBe(
      "Usages of 'a.md' in Project",
    );
    answers = { 'search.text': { matches: [line('/r/lib/deep/a.ts')], limited: false } };
    const folder = { path: '/r/lib', name: 'lib', kind: 'directory' } as const;
    expect(await nav.fileUsages(folder)).toMatchObject({ matches: [] });
    expect(host.params('search.text')).toMatchObject([
      { path: '/r', query: 'sums.ts', matchCase: true },
      { path: '/r', query: 'sums.ts', matchCase: true },
      { path: '/r', query: 'lib/', matchCase: true },
    ]);
  });

  it('finds them again from where the name is now, the nearest to where it was', async () => {
    const doc = (await documentFor('/r/src/again.ts', () => 'sample')) as EditorDocument;
    const again = async (text: string) => {
      doc.replace(text);
      const place = { path: '/r/src/again.ts', text, line: 2, column: 5 };
      const found = await nav.findUsages('b', place);
      host.asked.length = 0;
      return async (now: string) => {
        doc.replace(now);
        await found.again?.();
        const { line, column } = host.params('lsp.usages').at(-1) as Asked;
        host.asked.length = 0;
        return [line, column];
      };
    };
    answers = { 'lsp.usages': [at('/r/src/u1.ts', 1, { column: 2 })] };
    const find = await again('\n\nlet  b;');
    expect(await find('\n\nlet  b;')).toEqual([2, 5]);
    // Moved down, with others by it: `ab` isn't it.
    expect(await find('b\n\n\nab b(b);')).toEqual([3, 5]);
    expect(await find('\n\nb b')).toEqual([2, 2]);
    // Gone, or its file: asked where it was.
    expect(await find('nothing')).toEqual([2, 5]);
    answers = { ...answers, 'fs.read': new Error('ENOENT') };
    const gone = await nav.findUsages('b', { ...asked, path: '/r/src/gone.ts' });
    host.asked.length = 0;
    await gone.again?.();
    expect(host.params('lsp.usages')).toEqual([
      { worktree: '/r', path: '/r/src/gone.ts', text: '', line: 0, column: 10 },
    ]);
  });

  it('keeps the symbols whose usages were found last, to find them again', async () => {
    answers = { 'lsp.usages': [at('/r/src/u1.ts', 1, { column: 2 })] };
    await nav.findUsages('first', { ...asked, path: '/r/src/one.ts' });
    await nav.findUsages('second', { ...asked, path: '/r/src/two.ts' });
    await nav.findUsages('first', { ...asked, path: '/r/src/one.ts' });
    let done = nav.recentUsages();
    const { items, details } = await labels();
    expect([items.slice(0, 2), details.slice(0, 2)]).toEqual([
      ['first', 'second'],
      ['src/one.ts', 'src/two.ts'],
    ]);
    expect(title()).toBe('Recent Find Usages');
    await userEvent.keyboard('second{Enter}');
    expect(await done).toMatchObject({ tab: "Usages of 'second'" });
    done = nav.recentUsages();
    expect((await labels()).items.slice(0, 2)).toEqual(['second', 'first']);
    await userEvent.keyboard('{Escape}');
    expect(await done).toBeUndefined();
    // Each worktree's own.
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    done = nav.recentUsages();
    await vi.waitUntil(() => document.querySelector('.cerebro-popup__empty'));
    expect(document.querySelector('.cerebro-popup__empty')?.textContent).toBe(
      'No usages found yet',
    );
    await userEvent.keyboard('{Escape}');
    await done;
    workspace.close('/s');
  });
});

describe('Show Usages', () => {
  it('lists the language server’s usages, or else the index’s by name', async () => {
    answers = { 'lsp.usages': [at('/r/src/u1.ts', 1)] };
    let done = nav.showUsages('a', asked);
    expect(await labels()).toEqual({ items: ['b(2);'], groups: [], details: ['src/u1.ts:2'] });
    expect(title()).toBe('Usages of a');
    await userEvent.keyboard('{Enter}');
    await done;
    expect(editor().activeGroup.active).toBe('/r/src/u1.ts');
    answers = { 'index.usages': [at('/r/u2.ts', 4)] };
    done = nav.showUsages('a');
    expect(await labels()).toEqual({
      items: ['b(5);'],
      groups: ['Name matches'],
      details: ['u2.ts:5'],
    });
    await userEvent.keyboard('{Escape}');
    await done;
    expect(host.params('index.usages')).toEqual([{ worktree: '/r', name: 'a' }]);
  });
});
