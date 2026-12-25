import type { EditorDocument } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { documentFor, saveAll, setupSaving } from '../src/documents.js';
import {
  askedTabSize,
  askEditorConfig,
  editorConfig,
  indentFor,
  indentSaid,
  setupEditorConfig,
  tabSizeFor,
  type EditorConfig,
} from '../src/editor-config.js';
import { useProjects } from '../src/environments.js';
import { codeStylePage, settingsFor } from '../src/settings.js';
import { FakeHost, project } from './fakes.js';

const disk = new Map<string, string>();
let answer: Partial<EditorConfig> | null = null;
let typing: number | undefined;
const host = new FakeHost({
  'fs.read': ({ path }: { path: string }) => ({ text: disk.get(path) }),
  'fs.write': ({ path, text }: { path: string; text: string }) => {
    disk.set(path, text);
    return null;
  },
  'editorconfig.of': () => answer && { file: '/r/.editorconfig', ...answer },
});
const settings = settingsFor('/r');
const file = '/r/a.ts';

beforeAll(() => {
  setupSaving(
    () => undefined,
    () => Promise.resolve(),
    () => undefined,
    () => undefined,
    // As the app's: one it's waited for.
    async (path) => ((await askEditorConfig(path))?.endOfLine === 'crlf' ? '\r\n' : '\n'),
  );
  setupEditorConfig(() => typing);
});
beforeEach(() => {
  useProjects([project('/r', host)]);
});
afterEach(() => {
  settings.layers.worktree.reset('editor.editorConfig');
  answer = null;
  typing = undefined;
});

describe('what a file’s .editorconfig says', () => {
  const now = () => [indentFor(file, settings), tabSizeFor(file, settings), indentSaid(file)];

  it('goes over the settings’ indent and tab size, unless turned off', async () => {
    await askEditorConfig(file);
    expect(now()).toEqual([{ tabs: false, size: 4 }, 4, false]);
    const said: [Partial<EditorConfig>, unknown[]][] = [
      // A tab's as wide as the indent, where only that's said; and the other way about.
      [{ indentSize: 2 }, [{ tabs: false, size: 2 }, 2, true]],
      [{ indentStyle: 'tab', indentSize: 'tab', tabWidth: 8 }, [{ tabs: true, size: 8 }, 8, true]],
      [{ indentStyle: 'space', indentSize: 'tab' }, [{ tabs: false, size: 4 }, 4, true]],
      [{ indentStyle: 'tab' }, [{ tabs: true, size: 4 }, 4, true]],
      [{ tabWidth: 3 }, [{ tabs: false, size: 4 }, 3, false]],
    ];
    for (const [given, expected] of said) {
      answer = given;
      await askEditorConfig(file);
      expect(now()).toEqual(expected);
    }
    // The same again is the same one, no news.
    const before = editorConfig(file);
    await askEditorConfig(file);
    expect(editorConfig(file)).toBe(before);
    settings.layers.worktree.set('editor.editorConfig', false);
    expect(editorConfig(file)).toBeUndefined();
    expect(now()).toEqual([{ tabs: false, size: 4 }, 4, false]);
  });

  it('goes over the language’s own Code Style, which goes over every language’s', async () => {
    answer = null;
    const said = (path: string) => [indentFor(path, settings), tabSizeFor(path, settings)];
    const { worktree } = settings.layers;
    expect(['TypeScript JSX', 'JSON', 'Go'].map(codeStylePage)).toEqual([
      'editor/codeStyle/TypeScript',
      'editor/codeStyle/JSON',
      'editor/codeStyle',
    ]);
    // IntelliJ's defaults.
    expect(['/r/b.ts', '/r/a.json', '/r/a.yml', '/r/a.sh', '/r/a.go'].map(said)).toEqual([
      [{ tabs: false, size: 4 }, 4],
      [{ tabs: false, size: 2 }, 4],
      [{ tabs: false, size: 2 }, 4],
      [{ tabs: false, size: 2 }, 4],
      [{ tabs: false, size: 4 }, 4],
    ]);
    worktree.set('editor.useTabCharacter', true);
    worktree.set('editor.tabSize', 8);
    worktree.set('editor.indent', 8);
    worktree.set('editor.indent.TypeScript', 3);
    worktree.set('editor.tabSize.HTML', 6);
    expect(['/r/a.tsx', '/r/a.css', '/r/a.vue', '/r/a.yml', '/r/a.go'].map(said)).toEqual([
      [{ tabs: true, size: 3 }, 8],
      [{ tabs: true, size: 8 }, 8],
      [{ tabs: true, size: 8 }, 6],
      [{ tabs: false, size: 2 }, 8],
      [{ tabs: true, size: 8 }, 8],
    ]);
    answer = { indentSize: 5 };
    await askEditorConfig('/r/a.tsx');
    expect(said('/r/a.tsx')).toEqual([{ tabs: true, size: 5 }, 5]);
    for (const id of [...worktree.values.keys()]) worktree.reset(id);
  });

  it('says how wide a tab is in a view that isn’t its editor, asked for as it shows', async () => {
    answer = { tabWidth: 6 };
    const tabSize = askedTabSize('/r/viewed.ts', settings);
    expect(tabSize()).toBe(4);
    await expect.poll(tabSize).toBe(6);
  });

  it('is nothing where the host can’t say', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { 'editorconfig.of': answers, ...others } = host.answers;
    expect(answers).toBeDefined();
    useProjects([project('/r', new FakeHost(others))]);
    expect(await askEditorConfig(file)).toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
    // No host's: a plain browser's.
    expect(await askEditorConfig('elsewhere.ts')).toBeUndefined();
  });

  it('is done as the file’s saved', async () => {
    const saved = async (path: string, text: string) => {
      disk.set(path, 'was\n');
      const doc = (await documentFor(path)) as EditorDocument;
      doc.replace(text);
      await saveAll();
      expect(doc.modified.get()).toBe(false);
      return disk.get(path);
    };
    const text = 'a \t\n  \nb  c  ';
    expect(await saved('/r/as-is.ts', text)).toBe(text);
    answer = { trimTrailingWhitespace: true };
    expect(await saved('/r/trimmed.ts', text)).toBe('a\n\nb  c');
    // Not the line being typed in.
    typing = 1;
    expect(await saved('/r/typing.ts', text)).toBe('a\n  \nb  c');
    answer = { insertFinalNewline: true };
    expect(await saved('/r/ended.ts', text)).toBe(`${text}\n`);
    expect(await saved('/r/already.ts', 'a\n')).toBe('a\n');
    expect(await saved('/r/empty.ts', '')).toBe('');
  });

  it('is the line separator of a file without one', async () => {
    answer = { endOfLine: 'crlf' };
    const separator = async (path: string, text: string) => {
      disk.set(path, text);
      return ((await documentFor(path)) as EditorDocument).lineSeparator;
    };
    expect(await separator('/r/none.ts', 'a')).toBe('\r\n');
    expect(await separator('/r/own.ts', 'a\n')).toBe('\n');
  });
});
