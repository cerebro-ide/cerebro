import { effect } from '@cerebro-ide/reactive';
import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, Environments } from '../src/index.js';

const spec = (id: string) => ({ id, name: id, branch: `feat/${id}` });
const ids = (envs: Environments) => envs.open.map((e) => e.id);

describe('Environments', () => {
  it('opens after the active environment and activates it', () => {
    const envs = new Environments();
    expect(envs.active).toBeUndefined();
    envs.openOrActivate(spec('a'));
    envs.openOrActivate(spec('b'));
    envs.activate('a');
    const c = envs.openOrActivate(spec('c'));
    expect(ids(envs)).toEqual(['a', 'c', 'b']);
    expect(envs.active).toBe(c);
    expect(c.branch).toBe('feat/c');
  });

  it('switches to an environment that is already open', () => {
    const envs = new Environments();
    const a = envs.openOrActivate(spec('a'));
    envs.openOrActivate(spec('b'));
    expect(envs.openOrActivate(spec('a'))).toBe(a);
    expect(ids(envs)).toEqual(['a', 'b']);
    expect(envs.activeId).toBe('a');
  });

  it('gives each environment its own editor area', () => {
    const envs = new Environments();
    const a = envs.openOrActivate(spec('a'));
    const b = envs.openOrActivate(spec('b'));
    a.editor.open({ id: 'x.ts', title: 'x.ts' });
    expect(a.editor).not.toBe(b.editor);
    expect(b.editor.activeGroup.tabs).toEqual([]);
  });

  it('closes, activating the next environment or the previous for the last', () => {
    const envs = new Environments();
    for (const id of ['a', 'b', 'c']) envs.openOrActivate(spec(id));
    envs.activate('b');
    envs.close('b');
    expect(envs.activeId).toBe('c');
    envs.close('c');
    expect(envs.activeId).toBe('a');
    envs.openOrActivate(spec('d'));
    envs.activate('a');
    envs.close('d');
    expect(envs.activeId).toBe('a');
    envs.close('nope');
    envs.close('a');
    expect(envs.open).toEqual([]);
    expect(envs.activeId).toBeUndefined();
  });

  it('reorders, clamping the index', () => {
    const envs = new Environments();
    for (const id of ['a', 'b', 'c']) envs.openOrActivate(spec(id));
    envs.move('a', 2);
    expect(ids(envs)).toEqual(['b', 'c', 'a']);
    envs.move('a', -3);
    expect(ids(envs)).toEqual(['a', 'b', 'c']);
    envs.move('b', 99);
    expect(ids(envs)).toEqual(['a', 'c', 'b']);
  });

  it('rejects unknown environments', () => {
    const envs = new Environments();
    expect(() => {
      envs.activate('nope');
    }).toThrow('is not open');
    expect(() => {
      envs.move('nope', 0);
    }).toThrow('is not open');
  });

  it('is reactive', () => {
    const envs = new Environments();
    const seen: string[] = [];
    effect(() => {
      seen.push(`${envs.active?.name ?? '-'}:${envs.active?.branch ?? '-'}`);
      return undefined;
    });
    const a = envs.openOrActivate(spec('a'));
    a.branch = 'main';
    expect(seen).toEqual(['-:-', 'a:feat/a', 'a:main']);
  });
});

describe('tabs kept open when switching', () => {
  const tab = (id: string) => ({ id, title: id });
  const tabs = (envs: Environments, env: string) =>
    envs.get(env).editor.groups.map((g) => g.tabs.map((t) => t.id));

  it('are first in every environment’s editor area, those opened later too', () => {
    const envs = new Environments();
    const a = envs.openOrActivate(spec('a'));
    const b = envs.openOrActivate(spec('b'));
    a.editor.open(tab('x'));
    a.editor.open(tab('k'));
    b.editor.open(tab('y'));
    envs.keep(tab('k'), 'a');
    // Twice is once.
    envs.keep(tab('k'), 'a');
    expect(envs.keptIn('k')).toBe('a');
    expect(envs.keptIn('x')).toBeUndefined();
    expect(tabs(envs, 'a')).toEqual([['k', 'x']]);
    // Not made active where it's put.
    expect(tabs(envs, 'b')).toEqual([['k', 'y']]);
    expect(b.editor.activeGroup.active).toBe('y');
    // A second after the first; in a group of its own, where it is.
    b.editor.open(tab('m'));
    b.editor.split(b.editor.activeGroup.id, 'right', 'm');
    envs.keep(tab('m'), 'b');
    expect(tabs(envs, 'b')).toEqual([['k', 'm', 'y'], ['m']]);
    expect(tabs(envs, 'a')).toEqual([['k', 'm', 'x']]);
    const c = envs.openOrActivate(spec('c'));
    expect(tabs(envs, 'c')).toEqual([['k', 'm']]);
    expect(c.editor.activeGroup.active).toBe('k');
  });

  it('close everywhere when closed in one, and with the environment they’re from', () => {
    const envs = new Environments();
    const a = envs.openOrActivate(spec('a'));
    envs.openOrActivate(spec('b'));
    a.editor.open(tab('k'));
    a.editor.open(tab('x'));
    envs.keep(tab('k'), 'a');
    // Moved to another group, it's still open.
    a.editor.moveToSplit(
      'k',
      a.editor.groups[0]?.id as string,
      a.editor.groups[0]?.id as string,
      'right',
    );
    expect(envs.keptIn('k')).toBe('a');
    const b = envs.get('b');
    b.editor.close(b.editor.activeGroup.id, 'k');
    expect(envs.keptIn('k')).toBeUndefined();
    expect(tabs(envs, 'a')).toEqual([['x']]);
    envs.keep(tab('x'), 'a');
    envs.close('a');
    expect(envs.kept).toEqual([]);
    expect(tabs(envs, 'b')).toEqual([[]]);
  });

  it('are left in the active environment alone when released', () => {
    const envs = new Environments();
    const a = envs.openOrActivate(spec('a'));
    envs.openOrActivate(spec('b'));
    a.editor.open(tab('k'));
    envs.keep(tab('k'), 'a');
    envs.release('k');
    envs.release('k');
    expect(envs.kept).toEqual([]);
    expect(tabs(envs, 'a')).toEqual([[]]);
    expect(tabs(envs, 'b')).toEqual([['k']]);
  });

  it('are replaced in every environment, still kept', () => {
    const envs = new Environments();
    const a = envs.openOrActivate(spec('a'));
    const b = envs.openOrActivate(spec('b'));
    a.editor.open(tab('k'));
    b.editor.open(tab('x'));
    envs.keep(tab('k'), 'a');
    envs.replaceTab('k', { id: 'k', title: 'Named' });
    expect(envs.kept).toEqual([{ tab: { id: 'k', title: 'Named' }, env: 'a' }]);
    expect(a.editor.activeGroup.tabs[0]?.title).toBe('Named');
    expect(b.editor.activeGroup.tabs.map((t) => t.title)).toEqual(['Named', 'x']);
    // Others aren't.
    envs.replaceTab('x', { id: 'x', title: 'X' });
    expect(envs.kept.map((k) => k.tab.title)).toEqual(['Named']);
  });

  it('are saved, and restored in every editor area where their environment still is', () => {
    const envs = new Environments();
    const a = envs.openOrActivate(spec('a'));
    envs.openOrActivate(spec('b'));
    a.editor.open(tab('k'));
    envs.keep(tab('k'), 'a');
    const saved = envs.state();
    expect(saved.kept).toEqual([{ tab: tab('k'), env: 'a' }]);
    envs.restore(
      {
        ...saved,
        open: [...saved.open, { ...spec('c'), editor: undefined }],
        kept: [
          ...saved.kept,
          { tab: tab('gone'), env: 'nope' },
          { tab: tab('missing'), env: 'a' },
          { tab: tab('k'), env: 'a' },
          { tab: { id: 1 }, env: 'a' },
          'bad',
        ],
      },
      (s) => s,
      (_env, t) => t.id !== 'missing',
    );
    expect(envs.kept).toEqual([{ tab: tab('k'), env: 'a' }]);
    expect(tabs(envs, 'c')).toEqual([['k']]);
    envs.restore({ open: [] }, (s) => s);
    expect(envs.kept).toEqual([]);
  });
});

describe('Environments: a policy for their tabs', () => {
  it('has the kept tabs, and those it says, stay over its limit', () => {
    const envs = new Environments(() => ({
      ...DEFAULT_POLICY,
      limit: 1,
      stays: (id) => id === 's',
    }));
    const { editor } = envs.openOrActivate({ id: 'w', name: 'w', branch: 'w' });
    const open = (id: string) => {
      editor.open({ id, title: id });
    };
    open('k');
    envs.keep({ id: 'k', title: 'k' }, 'w');
    for (const id of ['s', 'a', 'b']) open(id);
    expect(editor.activeGroup.tabs.map((t) => t.id)).toEqual(['k', 's', 'b']);
  });
});
