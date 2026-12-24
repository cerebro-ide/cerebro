import { EditorDocument, type LineSeparator } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  documentFor,
  onBeforeSave,
  onEdited,
  RELOAD_EVERY,
  reloadAll,
  reloadOpen,
  saveAll,
  saveBeforeGit,
  saveFiles,
  setupSaving,
  SLOW_SAVE,
  type ConflictResolver,
} from '../src/documents.js';
import { projects, useProjects } from '../src/environments.js';
import { FakeHost, project } from './fakes.js';

/** A text's SHA-256, hex, as the host hashes what's on disk. */
async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The writes the host made, in order: those it refused aren't. */
const written: { path: string; text: string; label?: string }[] = [];
/** The files on the host's disk; a read or write of one not there fails, as the host's does. */
const disk = new Map<string, string>();
/** Files the host can't read, though they're there. */
const unreadable = new Set<string>();
/** What a file's read waits on, for those that wait. */
const held = new Map<string, Promise<void>>();
const host = new FakeHost({
  'fs.read': async ({ path }: { path: string }) => {
    await held.get(path);
    const text = disk.get(path);
    if (text === undefined || unreadable.has(path)) throw new Error(`ENOENT: ${path}`);
    return { text };
  },
  // Written only over what the writer expects there, as the host's: else what's there instead.
  'fs.write': async ({
    path,
    text,
    expected,
    label,
  }: {
    path: string;
    text: string;
    expected?: string;
    label?: string;
  }) => {
    if (path.includes('readonly')) throw new Error('EACCES');
    const there = disk.get(path);
    if (there === undefined && expected !== undefined) throw new Error(`ENOENT: ${path}`);
    if (there !== undefined && expected !== undefined && !unreadable.has(path)) {
      if ((await sha256(there)) !== expected) return { changed: there };
    }
    disk.set(path, text);
    written.push({ path, text, ...(label === undefined ? {} : { label }) });
    return null;
  },
  'fs.exists': ({ path }: { path: string }) => disk.has(path),
});

let resolver: ConflictResolver = () => Promise.resolve();
const closed: string[] = [];
const reported: unknown[] = [];
let idle: number | undefined;
let separator: LineSeparator = '\n';

beforeAll(() => {
  setupSaving(
    (error) => reported.push(error),
    (path, doc, text) => resolver(path, doc, text),
    (path) => closed.push(path),
    () => idle,
    () => separator,
  );
});

afterEach(() => {
  useProjects([project('/r', host)]);
  host.asked.length = 0;
  resolver = () => Promise.resolve();
  vi.useRealTimers();
});

useProjects([project('/r', host)]);

/** A file on disk, and its document. */
async function file(path: string, text: string): Promise<EditorDocument> {
  disk.set(path, text);
  return (await documentFor(path, () => 'sample')) as EditorDocument;
}

function edit(doc: EditorDocument, insert: string): void {
  doc.edit([{ from: doc.text.peek().length, to: doc.text.peek().length, insert }]);
}

/** What was asked to be written, to `path` or to any file, without what it expected there. */
const writes = (path?: string) =>
  host
    .params('fs.write')
    .map((w) => {
      const rest = { ...(w as { path: string; text: string; expected?: string }) };
      delete rest.expected;
      return rest;
    })
    .filter((w) => path === undefined || w.path === path);

/** What the host wrote, to `path`: a write it refused isn't. */
const made = (path: string) => written.filter((w) => w.path === path);

describe('a file’s document', () => {
  it('is read through the host, once, and outlives its tabs', async () => {
    const doc = await file('/r/a.ts', 'one');
    expect(doc.content()).toBe('one');
    expect(await documentFor('/r/a.ts', () => 'sample')).toBe(doc);
    expect(host.params('fs.read')).toEqual([{ path: '/r/a.ts' }]);
  });

  it('is why it can’t be read, and is read again the next time', async () => {
    expect(await documentFor('/r/none.ts', () => 'sample')).toEqual({
      error: 'ENOENT: /r/none.ts',
    });
    disk.set('/r/none.ts', 'there now');
    await expect
      .poll(async () => {
        const loaded = await documentFor('/r/none.ts', () => '');
        return loaded instanceof EditorDocument ? loaded.content() : loaded.error;
      })
      .toBe('there now');
  });

  it('is the sample’s text in a browser, which isn’t saved', async () => {
    const list = projects.get();
    projects.set([project('cerebro', undefined)]);
    const doc = (await documentFor('cerebro/README.md', () => '# Sample')) as EditorDocument;
    expect(doc.content()).toBe('# Sample');
    edit(doc, '!');
    await saveAll();
    await reloadAll();
    expect(host.asked).toEqual([]);
    projects.set(list);
  });

  it('is empty in a browser for a file with no sample', async () => {
    const list = projects.get();
    projects.set([project('cerebro', undefined)]);
    const doc = (await documentFor('cerebro/none.md')) as EditorDocument;
    expect(doc.content()).toBe('');
    projects.set(list);
  });

  it('is read again when asked, before a jump into it; not if it isn’t open, or in a browser', async () => {
    const doc = await file('/r/jump.ts', 'one');
    disk.set('/r/jump.ts', 'two');
    await reloadOpen('/r/jump.ts');
    expect(doc.content()).toBe('two');
    expect(reloadOpen('/r/not-open.ts')).toBeUndefined();
    // Still being read, and it can't be: there's nothing to read again.
    const reading = documentFor('/r/gone.ts', () => '');
    expect(await reloadOpen('/r/gone.ts')).toBeUndefined();
    expect(await reading).toEqual({ error: 'ENOENT: /r/gone.ts' });
    const list = projects.get();
    projects.set([project('cerebro', undefined)]);
    expect(reloadOpen('/r/jump.ts')).toBeUndefined();
    projects.set(list);
  });

  it('tells of its edits, not of what’s read from disk', async () => {
    const edited: string[] = [];
    onEdited((path) => edited.push(path));
    const doc = await file('/r/edited.ts', 'one');
    doc.changedOnDisk('two');
    expect(edited).toEqual([]);
    edit(doc, '!');
    expect(edited).toEqual(['/r/edited.ts']);
  });
});

describe('saving', () => {
  it('writes the modified documents, or those asked for, with the history’s label', async () => {
    const a = await file('/r/save-a.ts', 'a');
    const b = await file('/r/save-b.ts', 'b');
    await file('/r/save-c.ts', 'c');
    edit(a, '1');
    edit(b, '2');
    await saveFiles(['/r/save-b.ts'], 'Reformat');
    expect(writes('/r/save-b.ts')).toEqual([
      { path: '/r/save-b.ts', text: 'b2', label: 'Reformat', encoding: 'utf-8' },
    ]);
    expect(writes('/r/save-a.ts')).toEqual([]);
    await saveAll();
    expect(writes('/r/save-a.ts').at(-1)).toEqual({
      path: '/r/save-a.ts',
      text: 'a1',
      encoding: 'utf-8',
    });
    expect([a.modified.peek(), b.modified.peek()]).toEqual([false, false]);
    expect(disk.get('/r/save-a.ts')).toBe('a1');
  });

  it('joins the lines of a file read without a line break as Settings’ Line separator says', async () => {
    separator = '\r\n';
    try {
      const fresh = await file('/r/fresh.ts', '');
      const own = await file('/r/own.ts', 'a\nb');
      for (const doc of [fresh, own]) doc.edit([{ from: 0, to: 0, insert: 'x\ny' }]);
      await saveAll();
      expect(disk.get('/r/fresh.ts')).toBe('x\r\ny');
      // A file's own separator is its own.
      expect(disk.get('/r/own.ts')).toBe('x\nya\nb');
    } finally {
      separator = '\n';
    }
  });

  it('keeps an edit made while the file was written, unsaved', async () => {
    const doc = await file('/r/typing.ts', 'a');
    edit(doc, '1');
    // An edit while the write is under way is after what's written.
    let write: () => void = () => undefined;
    const answer = host.answers['fs.write'] as (p: never) => unknown;
    host.answers['fs.write'] = (params: never) =>
      new Promise((resolve) => {
        write = () => {
          resolve(answer(params));
        };
      });
    const writing = saveFiles(['/r/typing.ts']);
    await expect.poll(() => writes('/r/typing.ts').length).toBe(1);
    host.answers['fs.write'] = answer;
    edit(doc, '2');
    write();
    await writing;
    expect(disk.get('/r/typing.ts')).toBe('a1');
    expect(doc.modified.peek()).toBe(true);
  });

  it('runs one save at a time', async () => {
    const doc = await file('/r/twice.ts', 'a');
    edit(doc, '1');
    // The first save's write is slow, as a large file's is.
    let write: () => void = () => undefined;
    const answer = host.answers['fs.write'] as (p: never) => unknown;
    host.answers['fs.write'] = (params: never) =>
      new Promise((resolve) => {
        write = () => {
          resolve(answer(params));
        };
      });
    const first = saveFiles(['/r/twice.ts']);
    await expect.poll(() => writes('/r/twice.ts').length).toBe(1);
    host.answers['fs.write'] = answer;
    edit(doc, '2');
    const second = saveFiles(['/r/twice.ts']);
    write();
    await Promise.all([first, second]);
    // The second, after the first, wrote over its write; at once, the first would have written last.
    expect(writes('/r/twice.ts').map((w) => (w as { text: string }).text)).toEqual(['a1', 'a12']);
    expect(disk.get('/r/twice.ts')).toBe('a12');
  });

  it('says on the console where the time went when a save is slow', async () => {
    const doc = await file('/r/slow.ts', 'a');
    edit(doc, '1');
    // The write takes as long as a slow save.
    let late = 0;
    const now = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => now() + late);
    const answer = host.answers['fs.write'] as (p: never) => unknown;
    host.answers['fs.write'] = (params: never) => {
      late = SLOW_SAVE + 1;
      return answer(params);
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await saveFiles(['/r/slow.ts']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(
      /^Saving \/r\/slow\.ts took \d+ ms: \d+ ms after the saves before, \d+ ms to the file, \d+ ms before saving, \d+ ms writing it$/,
    );
    // Quick: nothing said.
    host.answers['fs.write'] = answer;
    late = 0;
    edit(doc, '2');
    await saveFiles(['/r/slow.ts']);
    expect(warn).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it('says which files couldn’t be saved, which stay modified, and goes on with the next save', async () => {
    const doc = await file('/r/readonly.ts', 'a');
    edit(doc, '1');
    await expect(saveAll()).rejects.toThrow('Couldn’t save /r/readonly.ts: EACCES');
    expect(doc.modified.peek()).toBe(true);
    await expect(saveAll()).rejects.toThrow('EACCES');
    disk.delete('/r/readonly.ts');
  });

  it('doesn’t make a deleted file again: its tabs close', async () => {
    const doc = await file('/r/deleted.ts', 'a');
    edit(doc, '1');
    disk.delete('/r/deleted.ts');
    await saveAll();
    expect(made('/r/deleted.ts')).toEqual([]);
    expect(closed).toContain('/r/deleted.ts');
  });

  it('keeps a file it couldn’t save when it can’t tell whether the file is gone', async () => {
    const doc = await file('/r/readonly-unknown.ts', 'a');
    edit(doc, '1');
    const exists = host.answers['fs.exists'];
    host.answers['fs.exists'] = () => {
      throw new Error('down');
    };
    await expect(saveAll()).rejects.toThrow('EACCES');
    expect(doc.modified.peek()).toBe(true);
    expect(closed).not.toContain('/r/readonly-unknown.ts');
    host.answers['fs.exists'] = exists as never;
    disk.delete('/r/readonly-unknown.ts');
  });

  it('asks about a file changed on disk too, and writes what’s chosen', async () => {
    const doc = await file('/r/both.ts', 'a');
    edit(doc, '1');
    disk.set('/r/both.ts', 'b');
    // Kept as it is: still in conflict, not written.
    resolver = () => Promise.resolve();
    await saveAll();
    expect(made('/r/both.ts')).toEqual([]);
    // The edits kept over the disk's.
    resolver = (_path, d, text) => {
      d.resolve(d.content(), text);
      return Promise.resolve();
    };
    await saveAll();
    expect(disk.get('/r/both.ts')).toBe('a1');
    // The disk's taken: nothing to write.
    edit(doc, '2');
    disk.set('/r/both.ts', 'c');
    resolver = (_path, d, text) => {
      d.resolve(text, text);
      return Promise.resolve();
    };
    await saveAll();
    expect([doc.content(), doc.modified.peek(), made('/r/both.ts')]).toEqual([
      'c',
      false,
      [{ path: '/r/both.ts', text: 'a1' }],
    ]);
  });

  it('asks about a file an agent writes while it’s being saved, and doesn’t write over it', async () => {
    const doc = await file('/r/agent.ts', 'a');
    edit(doc, '1');
    // The agent writes it as a before-save hook (Prettier, say) runs.
    const stop = onBeforeSave(() => {
      disk.set('/r/agent.ts', 'the agent’s');
      return Promise.resolve(undefined);
    });
    const asked: string[] = [];
    resolver = (path, _doc, text) => {
      asked.push(`${path}: ${text}`);
      return Promise.resolve();
    };
    await saveFiles(['/r/agent.ts']);
    stop();
    expect(asked).toEqual(['/r/agent.ts: the agent’s']);
    expect(made('/r/agent.ts')).toEqual([]);
    expect(disk.get('/r/agent.ts')).toBe('the agent’s');
    doc.resolve('a', 'a');
  });

  it('doesn’t ask twice about one file, nor save it, while it’s asked about', async () => {
    const doc = await file('/r/asking.ts', 'a');
    edit(doc, '1');
    disk.set('/r/asking.ts', 'b');
    let answer: () => void = () => undefined;
    let asked = 0;
    resolver = (_path, d, text) => {
      asked++;
      return new Promise((resolve) => {
        answer = () => {
          d.resolve(d.content(), text);
          resolve();
        };
      });
    };
    const first = reloadAll();
    await expect.poll(() => asked).toBe(1);
    await reloadAll();
    // Not saved while it's asked about.
    await saveFiles(['/r/asking.ts']);
    answer();
    await first;
    expect(asked).toBe(1);
    expect(writes('/r/asking.ts')).toEqual([]);
  });

  it('saves what a hook makes of the text first, as an edit, unless it was typed into', async () => {
    const doc = await file('/r/hooked.ts', 'one');
    const asked: { path: string; text: string }[] = [];
    let typing = false;
    const stop = onBeforeSave((file) => {
      asked.push(file);
      if (typing) edit(doc, '?');
      return Promise.resolve(
        file.path.endsWith('.ts') ? { text: file.text.toUpperCase(), name: 'Upper' } : undefined,
      );
    });
    const failing = onBeforeSave(() => Promise.reject(new Error('broken')));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    edit(doc, '!');
    await saveFiles(['/r/hooked.ts']);
    expect(asked).toEqual([{ path: '/r/hooked.ts', text: 'one!' }]);
    expect(writes('/r/hooked.ts').at(-1)).toMatchObject({ text: 'ONE!' });
    expect(doc.lastEdit?.name).toBe('Upper');
    expect(doc.modified.peek()).toBe(false);
    // A hook that fails leaves the text, and says why.
    expect(errors).toHaveBeenCalledWith(new Error('broken'));
    // Typed into while the hook was asked: saved as typed.
    typing = true;
    edit(doc, '!');
    await saveFiles(['/r/hooked.ts']);
    expect(writes('/r/hooked.ts').at(-1)).toMatchObject({ text: 'ONE!!?' });
    typing = false;
    // Left as it is.
    const md = await file('/r/hooked.md', 'one');
    edit(md, '!');
    await saveFiles(['/r/hooked.md']);
    expect(writes('/r/hooked.md').at(-1)).toMatchObject({ text: 'one!' });
    stop();
    failing();
    errors.mockRestore();
    edit(doc, 'x');
    await saveFiles(['/r/hooked.ts']);
    expect(writes('/r/hooked.ts').at(-1)).toMatchObject({ text: 'ONE!!?x' });
  });

  it('does nothing in a browser', async () => {
    const list = projects.get();
    projects.set([project('cerebro', undefined)]);
    await saveAll();
    projects.set(list);
    expect(host.asked).toEqual([]);
  });

  it('skips a file whose worktree has no host', async () => {
    const doc = await file('/r/elsewhere/x.ts', 'a');
    edit(doc, '1');
    useProjects([project('/r', host), project('/r/elsewhere', undefined)]);
    await saveFiles(['/r/elsewhere/x.ts']);
    await reloadAll();
    expect(writes('/r/elsewhere/x.ts')).toEqual([]);
  });
});

describe('reading again', () => {
  /** Holds `path`'s reads until the returned function is called. */
  const hold = (path: string) => {
    let release!: () => void;
    held.set(
      path,
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    return () => {
      held.delete(path);
      release();
    };
  };
  const readsOf = (path: string) =>
    host.params('fs.read').filter((p) => (p as { path: string }).path === path);
  /** One turn: the fake host answers in microtasks, so every call gets as far as it can. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('reads a file once more while it’s read, however often asked, then takes the newest', async () => {
    const doc = await file('/r/often.ts', 'a');
    const release = hold('/r/often.ts');
    host.asked.length = 0;
    const first = reloadAll();
    await expect.poll(() => readsOf('/r/often.ts')).toHaveLength(1);
    // A focus event every 5 ms, as the editing e2e test sends, while it's read.
    disk.set('/r/often.ts', 'b');
    const more = Array.from({ length: 50 }, () => reloadAll());
    await settle();
    release();
    await Promise.all([first, ...more]);
    expect(readsOf('/r/often.ts')).toHaveLength(2);
    expect(doc.content()).toBe('b');
  });

  it('takes what changed on disk where there are no edits', async () => {
    const doc = await file('/r/changed.ts', 'a');
    disk.set('/r/changed.ts', 'b');
    await reloadAll();
    expect(doc.content()).toBe('b');
  });

  it('doesn’t read a file once more when a save of it started meanwhile', async () => {
    const doc = await file('/r/saved-meanwhile.ts', 'a');
    const release = hold('/r/saved-meanwhile.ts');
    host.asked.length = 0;
    const first = reloadAll();
    const queued = reloadAll();
    await settle();
    edit(doc, '1');
    const saving = saveFiles(['/r/saved-meanwhile.ts']);
    release();
    await Promise.all([first, queued, saving]);
    // The first read alone: a save doesn't read, and none comes after it.
    expect(readsOf('/r/saved-meanwhile.ts')).toHaveLength(1);
  });

  it('reads a file once more after a read that failed', async () => {
    const doc = await file('/r/failing.ts', 'a');
    edit(doc, '1');
    disk.set('/r/failing.ts', 'b');
    const release = hold('/r/failing.ts');
    let asked = 0;
    resolver = (path) =>
      path === '/r/failing.ts' && ++asked === 1
        ? Promise.reject(new Error('no answer'))
        : Promise.resolve();
    host.asked.length = 0;
    const first = reloadAll();
    const queued = reloadAll();
    await settle();
    release();
    await expect(first).rejects.toThrow('no answer');
    await queued;
    expect(readsOf('/r/failing.ts')).toHaveLength(2);
  });

  it('asks about a file changed on disk and in the editor', async () => {
    const doc = await file('/r/conflict.ts', 'a');
    edit(doc, '1');
    disk.set('/r/conflict.ts', 'b');
    const asked: string[] = [];
    resolver = (path) => {
      if (path === '/r/conflict.ts') asked.push(path);
      return Promise.resolve();
    };
    await reloadAll();
    expect([asked, doc.content()]).toEqual([['/r/conflict.ts'], 'a1']);
  });

  it('closes a deleted file’s tabs, and keeps one it can’t read', async () => {
    const gone = await file('/r/gone.ts', 'a');
    const locked = await file('/r/unreadable.ts', 'a');
    disk.delete('/r/gone.ts');
    unreadable.add('/r/unreadable.ts');
    await reloadAll();
    expect(closed).toContain('/r/gone.ts');
    expect(closed).not.toContain('/r/unreadable.ts');
    expect([gone.content(), locked.content()]).toEqual(['a', 'a']);
    unreadable.delete('/r/unreadable.ts');
  });

  it('takes nothing read while the file was saved, or across a save', async () => {
    const path = '/r/racing.ts';
    const doc = await file(path, 'a');
    edit(doc, '1');
    const asked: string[] = [];
    resolver = (p) => {
      if (p === path) asked.push(p);
      return Promise.resolve();
    };
    /**
     * Holds the host's next answer to `method` for this file until `release` is called: done then
     * (a write), or as it was when asked (`now`: a read).
     */
    const hold = (method: string, now = false) => {
      const answer = host.answers[method] as (p: { path: string }) => unknown;
      let release: () => void = () => undefined;
      host.answers[method] = (params: { path: string }) => {
        if (params.path !== path) return answer(params);
        host.answers[method] = answer;
        const answered = now ? answer(params) : undefined;
        return new Promise((resolve) => {
          release = () => {
            resolve(now ? answered : answer(params));
          };
        });
      };
      return {
        release: () => {
          release();
        },
      };
    };
    // A read while the save writes, finding half of it: the host has checked the disk, and is
    // writing.
    const write = hold('fs.write', true);
    const saving = saveFiles([path]);
    await expect.poll(() => disk.get(path)).toBe('a1');
    disk.set(path, 'a1 half');
    await reloadAll();
    disk.set(path, 'a1');
    write.release();
    await saving;
    // A read that starts before a save and ends after it, with the text from before.
    edit(doc, '2');
    const read = hold('fs.read', true);
    const reloading = reloadAll();
    await expect
      .poll(
        () => host.params('fs.read').filter((r) => (r as { path: string }).path === path).length,
      )
      .toBe(2);
    await saveFiles([path]);
    read.release();
    await reloading;
    expect(asked).toEqual([]);
    expect([doc.content(), doc.modified.peek(), disk.get(path)]).toEqual(['a12', false, 'a12']);
  });
});

describe('on its own', () => {
  it('saves when the window loses the focus, and says why it couldn’t', async () => {
    const doc = await file('/r/blur.ts', 'a');
    edit(doc, '1');
    window.dispatchEvent(new Event('blur'));
    await expect.poll(() => disk.get('/r/blur.ts')).toBe('a1');
    const failing = await file('/r/readonly-blur.ts', 'a');
    edit(failing, '1');
    window.dispatchEvent(new Event('blur'));
    await expect.poll(() => reported.length).toBe(1);
    failing.resolve('a', 'a');
  });

  it('saves before a git action, saying why a file couldn’t be, and goes on', async () => {
    const doc = await file('/r/git.ts', 'a');
    edit(doc, '1');
    const failing = await file('/r/readonly-git.ts', 'a');
    edit(failing, '1');
    const before = reported.length;
    await saveBeforeGit();
    expect(disk.get('/r/git.ts')).toBe('a1');
    expect(reported.slice(before)).toEqual([new Error('Couldn’t save /r/readonly-git.ts: EACCES')]);
    expect(failing.modified.peek()).toBe(true);
    failing.resolve('a', 'a');
  });

  it('reads again when the window gets the focus', async () => {
    const doc = await file('/r/focus.ts', 'a');
    disk.set('/r/focus.ts', 'b');
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => doc.content()).toBe('b');
  });

  it('saves after the idle time set, counted from the last key or move, and not when it’s off', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const doc = await file('/r/idle.ts', 'a');
    edit(doc, '1');
    idle = 1000;
    window.dispatchEvent(new KeyboardEvent('keydown'));
    vi.advanceTimersByTime(900);
    window.dispatchEvent(new PointerEvent('pointerdown'));
    vi.advanceTimersByTime(900);
    expect(writes('/r/idle.ts')).toEqual([]);
    const said = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.advanceTimersByTime(100);
    vi.useRealTimers();
    await expect.poll(() => disk.get('/r/idle.ts')).toBe('a1');
    // Said, with the files modified then; once saved, not it.
    expect(said.mock.calls[0]?.[0]).toMatch(
      /^Saving when idle at \d+ ms, modified: \[.*"\/r\/idle\.ts"/,
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    window.dispatchEvent(new KeyboardEvent('keydown'));
    vi.advanceTimersByTime(1000);
    vi.useRealTimers();
    await expect.poll(() => said.mock.calls.length).toBe(2);
    expect(String(said.mock.calls[1]?.[0])).not.toContain('/r/idle.ts');
    said.mockRestore();
    idle = undefined;
    edit(doc, '2');
    window.dispatchEvent(new WheelEvent('wheel'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(disk.get('/r/idle.ts')).toBe('a1');
  });

  it('reads again every few seconds while the window has the focus', async () => {
    expect(RELOAD_EVERY).toBe(2000);
    const doc = await file('/r/every.ts', 'a');
    disk.set('/r/every.ts', 'b');
    const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    await new Promise((resolve) => setTimeout(resolve, RELOAD_EVERY + 200));
    expect(doc.content()).toBe('a');
    focused.mockReturnValue(true);
    await expect.poll(() => doc.content(), { timeout: RELOAD_EVERY + 1000 }).toBe('b');
  });
});
