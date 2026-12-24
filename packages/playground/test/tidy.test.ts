// Actions on Save, and Reformat Code and Optimize Imports before a commit, apart from the app.

import type { EditorDocument } from '@cerebro-ide/ui-editor';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { documentFor, saveFiles } from '../src/documents.js';
import { useProjects } from '../src/environments.js';
import { globalSettings, settingsFor } from '../src/settings.js';
import { onReformat } from '../src/reformatters.js';
import { SAVE_WAITS, setupActionsOnSave, tidyFiles, tidyingIn, withEdits } from '../src/tidy.js';
import { FakeHost, project } from './fakes.js';

const disk = new Map<string, string>();
const host = new FakeHost({
  'fs.read': ({ path }: { path: string }) => {
    const text = disk.get(path);
    if (text === undefined) throw new Error('not there');
    return { text };
  },
  'fs.write': ({ path, text }: { path: string; text: string }) => {
    disk.set(path, text);
    return null;
  },
  'editorconfig.of': () => null,
});
/** An edit in one line, or up to the start of a later one. */
const edit = (line: number, from: number, to: number, text: string, last = line) => ({
  from: { line, column: from },
  to: { line: last, column: to },
  text,
});
const both = { imports: true, format: true };
const going = () => true;

let stop: () => void;
beforeAll(() => {
  useProjects([project('/r', host)]);
  stop = setupActionsOnSave();
});
afterAll(() => {
  stop();
});
afterEach(() => {
  for (const id of ['save.reformatCode', 'save.optimizeImports', 'editor.useTabCharacter'])
    globalSettings.layers.global.reset(id);
  delete host.answers['git.committed'];
  delete host.answers['lsp.format'];
  delete host.answers['lsp.organizeImports'];
  host.asked.length = 0;
  vi.restoreAllMocks();
});

async function file(path: string, text: string): Promise<EditorDocument> {
  disk.set(path, text);
  return (await documentFor(path)) as EditorDocument;
}
const textOf = (doc: EditorDocument) => doc.text.peek().toString();

describe('a text with a server’s edits', () => {
  it('has them all, in any order, those at one place in theirs, and past its last line at its end', () => {
    expect(
      withEdits('one\ntwo\nthree', [
        edit(2, 0, 5, '3'),
        edit(0, 0, 0, 'a'),
        edit(0, 0, 0, 'b'),
        edit(0, 3, 0, ' ', 1),
      ]),
    ).toBe('abone two\n3');
    expect(withEdits('one', [edit(1, 0, 0, '\n')])).toBe('one\n');
  });
});

describe('files tidied', () => {
  it('are formatted by a plugin that takes them, in their server’s place, the parts changed alone if asked', async () => {
    host.answers['lsp.format'] = () => [edit(0, 0, 3, 'const')];
    const format = { imports: false, format: true };
    const asked: unknown[] = [];
    const stops = [
      onReformat(() => Promise.resolve(undefined)),
      onReformat((given) => {
        asked.push(given);
        const { path, text } = given;
        if (path.endsWith('.js')) throw new Error('broken');
        if (path.endsWith('.py')) return Promise.resolve(undefined);
        return Promise.resolve(
          text.includes('bad') ? { refused: 'a syntax error' } : { text: `${text}// tidy\n` },
        );
      }),
    ];
    const [one, bad, other] = [
      await file('/r/p.ts', 'let a;\nlet b;\n'),
      await file('/r/bad.ts', 'let bad;\n'),
      await file('/r/p.py', 'let c\n'),
    ];
    const failing = await file('/r/p.js', 'let d\n');
    await tidyFiles(['/r/p.js'], format, going);
    expect(textOf(failing)).toBe('let d\n');
    await tidyFiles(['/r/p.ts', '/r/bad.ts', '/r/p.py'], format, going);
    expect([one, bad, other].map(textOf)).toEqual([
      'let a;\nlet b;\n// tidy\n',
      'let bad;\n',
      'const c\n',
    ]);
    expect(host.params('lsp.format')).toMatchObject([{ path: '/r/p.py' }]);
    asked.length = 0;
    host.answers['git.committed'] = () => 'let a;\n';
    await tidyFiles(['/r/p.ts'], { ...format, changedLines: true }, going);
    expect(asked).toMatchObject([{ path: '/r/p.ts', range: { from: 7, to: 21 } }]);
    for (const stop of stops) stop();
  });

  it('have their imports organized, then what that made formatted, with the file’s indent', async () => {
    const doc = await file('/r/a.ts', 'import b;\nlet a;\n');
    host.answers['lsp.organizeImports'] = () => [edit(0, 0, 0, '', 1)];
    host.answers['lsp.format'] = () => [edit(0, 0, 3, 'const')];
    globalSettings.layers.global.set('editor.useTabCharacter', true);
    await tidyFiles(['/r/a.ts'], both, going);
    expect(textOf(doc)).toBe('const a;\n');
    expect(host.params('lsp.format')).toEqual([
      {
        worktree: '/r',
        path: '/r/a.ts',
        text: 'let a;\n',
        tabSize: settingsFor('/r').get('editor.tabSize'),
        insertSpaces: false,
      },
    ]);
    // Not saved.
    expect(doc.modified.peek()).toBe(true);
    expect(disk.get('/r/a.ts')).toBe('import b;\nlet a;\n');
  });

  it('stay as they are typed into meanwhile, with no server, refused, failed, unread, or in no worktree', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const typed = await file('/r/typed.ts', 'let a;\n');
    host.answers['lsp.format'] = () => {
      typed.edit([{ from: 0, to: 0, insert: '// ' }]);
      return [edit(0, 0, 3, 'const')];
    };
    await tidyFiles(['/r/typed.ts'], { imports: false, format: true }, going);
    expect(textOf(typed)).toBe('// let a;\n');
    const doc = await file('/r/b.ts', 'let b;\n');
    host.answers['lsp.organizeImports'] = () => null;
    host.answers['lsp.format'] = () => ({ refused: 'It doesn’t.' });
    await tidyFiles(['/r/b.ts', '/r/gone.ts'], both, going);
    expect(said).not.toHaveBeenCalled();
    host.answers['lsp.format'] = () => {
      throw new Error('server gone');
    };
    await tidyFiles(['/r/b.ts'], both, going);
    expect(said).toHaveBeenCalledOnce();
    expect(textOf(doc)).toBe('let b;\n');
    await file('/elsewhere/c.ts', 'let c;\n');
    host.asked.length = 0;
    await tidyFiles(['/elsewhere/c.ts'], both, going);
    expect(host.params('lsp.format')).toEqual([]);
  });
});

describe('only the lines changed', () => {
  const lines = { imports: false, format: true, changedLines: true };
  /** Formats as asked: the lines from `from` to `to` indented no more. */
  const format = ({ text, from, to }: Record<'from' | 'to', { line: number }> & { text: string }) =>
    text
      .split('\n')
      .flatMap((line, i) =>
        i >= from.line && i <= to.line && line.startsWith(' ')
          ? [edit(i, 0, line.length - line.trimStart().length, '')]
          : [],
      );

  it('are formatted, from the last up; those the last commit has aren’t, nor lines gone', async () => {
    const doc = await file('/r/part.ts', ' old;\n  new;\n  more;\n was;\n  last;');
    host.answers['git.committed'] = () => ' old;\r\n was;\r\n gone;\r\n it;\r\n is;';
    host.answers['lsp.format'] = format;
    await tidyFiles(['/r/part.ts'], lines, going);
    expect(textOf(doc)).toBe(' old;\nnew;\nmore;\n was;\nlast;');
    expect(host.params('git.committed')).toEqual([{ path: '/r', file: 'part.ts' }]);
    expect(host.params('lsp.format')).toMatchObject([
      { from: { line: 4, column: 0 }, to: { line: 4, column: 7 } },
      { from: { line: 1, column: 0 }, to: { line: 2, column: 7 } },
    ]);
  });

  it('are none in a file only cut, and all in one the last commit hasn’t, or out of git', async () => {
    host.answers['lsp.format'] = () => [];
    host.answers['git.committed'] = () => 'a;\nb;\n';
    await file('/r/cut.ts', 'a;\n');
    await tidyFiles(['/r/cut.ts'], lines, going);
    expect(host.params('lsp.format')).toEqual([]);
    host.answers['git.committed'] = () => null;
    await file('/r/new.ts', 'a;\n');
    await tidyFiles(['/r/new.ts'], lines, going);
    useProjects([{ ...project('/r', host), git: false }]);
    await tidyFiles(['/r/cut.ts'], lines, going);
    useProjects([project('/r', host)]);
    const asked = host.params('lsp.format') as object[];
    expect(asked.map((params) => 'from' in params)).toEqual([false, false]);
  });
});

describe('files not tidied', () => {
  it('are those deleted as they’re asked about, and all once it’s stopped', async () => {
    disk.set('/r/brief.ts', 'let a;\n');
    host.answers['lsp.format'] = () => {
      disk.delete('/r/brief.ts');
      return [edit(0, 0, 3, 'const')];
    };
    const format = { imports: false, format: true };
    const done = vi.fn();
    const { before, failed } = await tidyFiles(['/r/brief.ts'], format, going, done);
    expect([before.size, failed, done.mock.calls.length]).toEqual([0, [], 1]);
    await tidyFiles(['/r/brief.ts'], format, () => false, done);
    expect(done).toHaveBeenCalledOnce();
  });
});

describe('Actions on Save', () => {
  const change = (doc: EditorDocument) => {
    doc.edit([{ from: doc.text.peek().length, to: doc.text.peek().length, insert: '//\n' }]);
  };

  it('are off to start with: nothing is asked, and the file’s saved as it is', async () => {
    expect(tidyingIn(globalSettings, 'save')).toBeUndefined();
    const doc = await file('/r/off.ts', 'let a;\n');
    change(doc);
    await saveFiles(['/r/off.ts']);
    expect(disk.get('/r/off.ts')).toBe('let a;\n//\n');
    expect(host.params('lsp.format')).toEqual([]);
  });

  it('change what’s saved, as one edit undo takes back', async () => {
    globalSettings.layers.global.set('save.optimizeImports', true);
    host.answers['lsp.organizeImports'] = () => [edit(0, 0, 0, '', 1)];
    const doc = await file('/r/on.ts', 'import b;\nlet a;\n');
    const replace = vi.spyOn(doc, 'replace');
    change(doc);
    await saveFiles(['/r/on.ts']);
    expect(disk.get('/r/on.ts')).toBe('let a;\n//\n');
    expect(doc.modified.peek()).toBe(false);
    expect(replace).toHaveBeenCalledWith('let a;\n//\n', 'Optimize Imports');
    expect(host.params('lsp.format')).toEqual([]);
  });

  it('don’t hold the save for a server that’s slow to answer', async () => {
    globalSettings.layers.global.set('save.reformatCode', true);
    let finish!: () => void;
    const held = new Promise<void>((resolve) => (finish = resolve));
    host.answers['lsp.format'] = () => held.then(() => [edit(0, 0, 3, 'const')]);
    const doc = await file('/r/slow.ts', 'let a;\n');
    change(doc);
    const started = performance.now();
    await saveFiles(['/r/slow.ts']);
    expect(performance.now() - started).toBeGreaterThanOrEqual(SAVE_WAITS - 50);
    finish();
    await held;
    expect(disk.get('/r/slow.ts')).toBe('let a;\n//\n');
    expect(textOf(doc)).toBe('let a;\n//\n');
  });
});
