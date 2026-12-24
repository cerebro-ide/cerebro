import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { signal } from '@cerebro-ide/reactive';
import type { DiffSide } from '@cerebro-ide/ui-editor';
import { annotatingDiff, setupAnnotateDiff, sidesOf } from '../src/annotate-diff.js';
import { annotationFor, setupBlame } from '../src/blame.js';
import { BEFORE_SESSION, FileDiff } from '../src/diff-viewer.js';
import { EMPTY_TREE } from '../src/git-refs.js';
import type { Range } from '../src/tab-ids.js';
import { closeAll, FakeHost } from './fakes.js';

describe('what a diff’s sides are versions of', () => {
  const of = (range?: Range, from?: string) =>
    sidesOf({ worktree: '/r', path: 'a.ts', range }, from);
  const file = { worktree: '/r', path: 'a.ts' };

  it('is the last commit’s and the file as it is, or the range’s', () => {
    expect(of()).toEqual({ a: { ...file, hash: 'HEAD' }, b: file });
    expect(of(undefined, 'old.ts')).toEqual({
      a: { worktree: '/r', path: 'old.ts', hash: 'HEAD' },
      b: file,
    });
    expect(of({ from: 'c1', to: 'c2' })).toEqual({
      a: { ...file, hash: 'c1' },
      b: { ...file, hash: 'c2' },
    });
    expect(of({ from: 'refs/heads/x', swapped: true })).toEqual({
      a: file,
      b: { ...file, hash: 'refs/heads/x' },
    });
  });

  it('is nothing git has a history of: another file, no commit, before a session', () => {
    for (const from of ['file:/other.ts', EMPTY_TREE, `${BEFORE_SESSION}s`]) {
      expect(of({ from })).toEqual({ a: undefined, b: file });
    }
    // Nor of what several commits changed together: two trees.
    expect(of({ from: 'a^{tree}', to: 'b^{tree}' })).toEqual({ a: undefined, b: undefined });
  });
});

describe('Annotate with Git Blame in a diff', () => {
  const services: MenuServices = {
    commands: new CommandRegistry(),
    menus: new MenuRegistry(),
    keymap: new Keymap('other'),
  };
  const commit = {
    hash: 'c'.repeat(40),
    author: 'Ada Lovelace',
    email: 'ada@x.org',
    time: 1,
    committed: 1,
    message: 'One',
  };
  const host = new FakeHost({
    'agent.writers': () => null,
    'git.blame': () => ({ lines: [commit.hash], origins: [0], commits: [commit] }),
  });
  const nothing = () => undefined;
  setupBlame(services, {
    host: () => host,
    open: nothing,
    showInLog: nothing,
    showHistory: nothing,
    showTurn: nothing,
    openSession: nothing,
    failed: nothing,
  });
  setupAnnotateDiff(services);
  let cleanup: (() => void) | undefined;
  afterEach(async () => {
    await closeAll();
    cleanup?.();
  });

  /** The diff of the file `shown`, and of another in its place as it's set. */
  function mount(
    sides: { original: string; text: string },
    shown = signal('a.ts'),
    kept?: Set<DiffSide>,
  ) {
    const container = document.createElement('div');
    container.style.cssText = 'position: fixed; left: 0; top: 0; width: 900px; height: 300px;';
    document.body.append(container);
    const handle = render(
      () => () => (
        <FileDiff
          services={services}
          path={shown.get()}
          read={() => Promise.resolve(sides)}
          titles={['HEAD', 'Your version']}
          worktree="/r"
          annotations={annotatingDiff(services, { worktree: '/r', path: shown.get() }, kept)}
          fontSize={() => 13}
          tabSize={() => 2}
        />
      ),
      container,
    );
    cleanup = () => {
      cleanup = undefined;
      handle.dispose();
      container.remove();
    };
    return () => container.querySelector('.cerebro-editor-diff')?.shadowRoot;
  }
  const press = async (root: ReturnType<typeof mount>, side: string) => {
    await expect.poll(() => root()?.querySelector('.cm-lineNumbers')).not.toBeNull();
    const numbers = root()?.querySelectorAll(`.cm-diff-${side} .cm-lineNumbers .cm-gutterElement`);
    await userEvent.click([...(numbers ?? [])].at(-1) as HTMLElement, { button: 'right' });
    return document.querySelector<HTMLElement>('.cerebro-menu-item');
  };

  it('is in each side’s gutter, on until it’s run again or the diff closes', async () => {
    const root = mount({ original: 'one', text: 'two' });
    const item = await press(root, 'a');
    expect(item?.textContent).toContain('Annotate with Git Blame');
    await userEvent.click(item as HTMLElement);
    await expect
      .poll(() => root()?.querySelector('.cm-diff-a .cerebro-annotation__column:last-child'))
      .not.toBeNull();
    expect(host.params('git.blame').at(-1)).toMatchObject({ file: 'a.ts', hash: 'HEAD' });
    // Not asked who wrote it: only the file as it is, or a turn's.
    expect(host.params('agent.writers')).toEqual([]);
    expect(root()?.querySelector('.cm-diff-b .cerebro-annotations')).toBeNull();
    const again = await press(root, 'a');
    expect(again?.getAttribute('aria-checked')).toBe('true');
    await userEvent.click(again as HTMLElement);
    expect(root()?.querySelector('.cerebro-annotations')).toBeNull();
    // Annotated again, the diff closed: no longer.
    await userEvent.click((await press(root, 'b')) as HTMLElement);
    expect(annotationFor('b:/r/diff:a.ts')).toBeDefined();
    cleanup?.();
    expect(annotationFor('b:/r/diff:a.ts')).toBeUndefined();
  });

  it('is kept on the sides it’s on for the diff shown next in its place, where it’s asked', async () => {
    const shown = signal('a.ts');
    const sides = { original: 'one', text: 'two' };
    const root = mount(sides, shown, new Set());
    await userEvent.click((await press(root, 'b')) as HTMLElement);
    const on = (side: string) => annotationFor(`${side}:/r/diff:${shown.peek()}`) !== undefined;
    shown.set('b.ts');
    await expect.poll(() => on('b')).toBe(true);
    expect(on('a')).toBe(false);
    expect(annotationFor('b:/r/diff:a.ts')).toBeUndefined();
    // One with nothing there to annotate says nothing of the next.
    sides.text = '';
    shown.set('gone.ts');
    await expect.poll(() => root()?.querySelector('.cm-diff-b')?.textContent).not.toContain('two');
    expect(on('b')).toBe(false);
    sides.text = 'two';
    shown.set('c.ts');
    await expect.poll(() => on('b')).toBe(true);
    // Closed there: so is the next's.
    await userEvent.click((await press(root, 'b')) as HTMLElement);
    shown.set('d.ts');
    await expect.poll(() => root()?.querySelector('.cm-diff-b')?.textContent).toContain('two');
    expect(on('b')).toBe(false);
  });

  it('isn’t for a file git hasn’t committed, nor a side it isn’t on', async () => {
    const root = mount({ original: '', text: 'two' });
    expect(await press(root, 'b')).toBeNull();
    expect(await press(root, 'a')).toBeNull();
    cleanup?.();
    expect(await press(mount({ original: 'one', text: '' }), 'b')).toBeNull();
  });

  it('is nothing for Find Action, which has no side', () => {
    expect(services.commands.isEnabled('diff.annotate')).toBe(false);
    expect(services.commands.get('diff.annotate')?.checked?.(undefined)).toBe(false);
  });
});
