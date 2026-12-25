import '@cerebro-ide/theme/themes.css';
import '@cerebro-ide/ui-editor/styles.css';
import '../src/playground.css';
import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { visibleEntries, type MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { diffSource } from '@cerebro-ide/ui-editor';
import { globalSettings } from '../src/settings.js';
import {
  DiffViewer,
  diffsInTabs,
  BEFORE_SESSION,
  comparedName,
  revisionName,
  setupDiffViewer,
  sideTitles,
  type DiffMove,
  type DiffViewerProps,
} from '../src/diff-viewer.js';

/** Set up afresh, as a new session reads the toggles kept. */
function load(keymap: Keymap | null, move?: DiffMove) {
  const services: MenuServices = {
    commands: new CommandRegistry(),
    menus: new MenuRegistry(),
    ...(keymap ? { keymap } : {}),
  };
  setupDiffViewer(services, undefined, move);
  return { services };
}

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  localStorage.removeItem('cerebro.diff');
  vi.restoreAllMocks();
});

// 60 lines, three changed.
const original = Array.from({ length: 60 }, (_, i) => `line ${String(i)}`);
const text = original.with(10, 'one').with(30, 'two').with(50, 'three');

/** With the keymap given, a plain one, or none (null). */
function mount(
  keymap: Keymap | null = new Keymap('other'),
  move?: DiffMove,
  edits: Pick<DiffViewerProps, 'onEdit' | 'commit' | 'within'> = {},
) {
  const loaded = load(keymap, move);
  const { services } = loaded;
  const box = document.createElement('div');
  box.style.height = '400px';
  box.style.width = '800px';
  document.body.append(box);
  const handle = render(
    () => (
      <DiffViewer
        worktree="/r"
        services={services}
        path="a.txt"
        original={original.join('\n')}
        text={text.join('\n')}
        fontSize={() => 13}
        tabSize={() => 4}
        {...edits}
      />
    ),
    box,
  );
  dispose = () => {
    handle.dispose();
  };
  return loaded;
}

const button = (command: string) =>
  document.querySelector(`[data-command="${command}"]`) as HTMLButtonElement;
const shadow = () =>
  (document.querySelector('.cerebro-editor-diff') as HTMLElement).shadowRoot as ShadowRoot;
const folds = () => shadow().querySelectorAll('.cm-diff-b .cm-diff-fold').length;
/** The right side's caret line, zero-based. */
const caret = () => diffSource(shadow().host)?.line;

describe('a diff’s sides’ names', () => {
  it('are the commits’, the branch’s or tag’s and the current branch’s as local, or HEAD’s and yours', () => {
    expect(sideTitles(undefined)).toEqual(['HEAD', 'Your version']);
    expect(sideTitles({ from: '0123456789ab', to: 'abcdef012345' })).toEqual([
      '01234567',
      'abcdef01',
    ]);
    // As IntelliJ's `VcsDiffUtil.getRevisionTitle`: "Local" marks the file as it is.
    expect(sideTitles({ from: 'a^{tree}', to: 'b^{tree}' })).toEqual([
      'Before the commits',
      'After the commits',
    ]);
    expect(sideTitles({ from: 'refs/heads/feature' }, 'main')).toEqual(['feature', 'main (Local)']);
    expect(sideTitles({ from: 'refs/tags/v1.0' })).toEqual(['v1.0', 'Local']);
    expect(sideTitles({ from: 'refs/heads/feature', swapped: true }, 'main')).toEqual([
      'main (Local)',
      'feature',
    ]);
    // A commit's, as IntelliJ's `DiffActionExecutor`: its hash, and Local.
    expect(sideTitles({ from: '0123456789ab' }, 'main')).toEqual(['01234567', 'Local']);
    // Another file: the two's names, with their folders' where they're the same.
    expect(sideTitles({ from: 'file:/r/a.png' }, 'main', 'x/b.png')).toEqual(['a.png', 'b.png']);
    const swapped = { from: 'file:/r/y/a.ts', swapped: true as const };
    expect(sideTitles(swapped, 'main', 'x/a.ts')).toEqual(['x/a.ts', 'y/a.ts']);
    expect(comparedName(swapped, 'x/a.ts')).toBe('x/a.ts vs y/a.ts');
    expect(comparedName({ from: 'refs/tags/v1' }, 'x/a.ts')).toBeUndefined();
    expect(comparedName(undefined, 'x/a.ts')).toBeUndefined();
    expect(revisionName('refs/remotes/origin/main')).toBe('origin/main');
    expect(revisionName('0123456789ab')).toBe('01234567');
    expect(sideTitles({ from: `${BEFORE_SESSION}s` }, 'main')).toEqual([
      'Before the session',
      'Your version',
    ]);
  });
});

describe('a diff’s toolbar', () => {
  it('goes to the previous and next difference, from the caret at the first to start with', async () => {
    const { services } = mount();
    expect(button('diff.previousDifference').disabled).toBe(true);
    expect(button('diff.nextDifference').disabled).toBe(false);
    await userEvent.click(button('diff.nextDifference'));
    expect(button('diff.previousDifference').disabled).toBe(false);
    await userEvent.click(button('diff.nextDifference'));
    expect(button('diff.nextDifference').disabled).toBe(true);
    // Its keys act on the diff with the keyboard: the toolbar left it with the diff.
    expect(shadow().activeElement?.closest('.cm-diff-b')).not.toBeNull();
    services.commands.execute('diff.previousDifference');
    await expect.poll(caret).toBe(30);
    // With no diff focused, they do nothing.
    (document.activeElement as HTMLElement).blur();
    expect(services.commands.isEnabled('diff.nextDifference')).toBe(false);
    services.commands.execute('diff.nextDifference');
    await expect.poll(caret).toBe(30);
  });

  it('collapses unchanged fragments to start with, as IntelliJ’s from the Commit window, and keeps the choice', async () => {
    mount();
    await expect.poll(folds).toBeGreaterThan(0);
    expect(button('diff.collapseUnchanged').getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(button('diff.collapseUnchanged'));
    await expect.poll(folds).toBe(0);
    expect(JSON.parse(localStorage.getItem('cerebro.diff') as string)).toEqual({
      viewer: 'sideBySide',
      collapse: false,
      syncScroll: true,
      align: false,
      ignore: 'none',
      highlight: 'words',
      whitespace: false,
      lineNumbers: true,
      indentGuides: false,
      softWrap: false,
      breadcrumbs: false,
      inTab: false,
    });
    // A new session takes it.
    dispose?.();
    document.body.replaceChildren();
    mount();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(folds()).toBe(0);
  });

  it('folds with the context lines of Settings → Tools → Diff & Merge, or not at all, as IntelliJ’s', async () => {
    mount();
    // 60 lines, changes at 10, 30 and 50: 4 lines of context leave 6 before the first.
    const first = () =>
      shadow().querySelector('.cm-diff-b .cm-diff-fold')?.getAttribute('aria-label') ?? null;
    await expect.poll(first).toBe('6 unchanged lines');
    globalSettings.layers.global.set('diff.contextLines', '1');
    await expect.poll(first).toBe('9 unchanged lines');
    // Disable: nothing folded, and nothing to collapse.
    globalSettings.layers.global.set('diff.contextLines', 'disable');
    await expect.poll(folds).toBe(0);
    expect(button('diff.collapseUnchanged').disabled).toBe(true);
    globalSettings.layers.global.reset('diff.contextLines');
    await expect.poll(first).toBe('6 unchanged lines');
  });

  it('aligns changes if turned on, and synchronizes scrolling unless turned off, in its Settings', async () => {
    const { services } = mount();
    const settings = document.querySelector('[data-menu="diff/settings"]') as HTMLElement;
    await userEvent.click(settings);
    // First, as IntelliJ's gear: Align Changes Highlighting, off, then Synchronize Scrolling, on.
    const items = () => [...document.querySelectorAll('[role="menuitemcheckbox"]')].slice(0, 2);
    expect(items().map((item) => item.textContent)).toEqual([
      expect.stringContaining('Align Changes Highlighting') as unknown,
      expect.stringContaining('Synchronize Scrolling') as unknown,
    ]);
    expect(items().map((item) => item.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    await userEvent.click(items()[1] as Element);
    expect(services.commands.isChecked('diff.syncScroll')).toBe(false);
    services.commands.execute('diff.alignChanges');
    expect(services.commands.isChecked('diff.alignChanges')).toBe(true);
    expect(JSON.parse(localStorage.getItem('cerebro.diff') as string)).toMatchObject({
      syncScroll: false,
      align: true,
    });
    // A new session takes it.
    dispose?.();
    document.body.replaceChildren();
    expect(mount().services.commands.isChecked('diff.alignChanges')).toBe(true);
  });

  it('moves the diff to a tab or a window, from its Settings, after Synchronize Scrolling, and keeps where', async () => {
    const move = { to: 'tab' as const, moves: vi.fn(() => true), move: vi.fn() };
    const { services } = mount(undefined, move);
    const settings = document.querySelector('[data-menu="diff/settings"]') as HTMLElement;
    await userEvent.click(settings);
    const items = () =>
      [...document.querySelectorAll('.cerebro-menu [role^="menuitem"]')].map((i) => i.textContent);
    const shown = items();
    expect(shown.findIndex((i) => i.includes('Show Diff in Editor Tab'))).toBe(
      shown.findIndex((i) => i.includes('Synchronize Scrolling')) + 1,
    );
    // It's asked of the diff whose Settings these are.
    expect(move.moves).toHaveBeenCalledWith(settings);
    const item = [...document.querySelectorAll('.cerebro-menu [role^="menuitem"]')].find((i) =>
      i.textContent.includes('Show Diff in Editor Tab'),
    ) as Element;
    await userEvent.click(item);
    expect(move.move).toHaveBeenCalledWith(settings);
    expect(diffsInTabs()).toBe(true);
    // Another toggle keeps it, as kept, though another window chose it.
    localStorage.setItem(
      'cerebro.diff',
      JSON.stringify({
        ...JSON.parse(localStorage.getItem('cerebro.diff') as string),
        inTab: false,
      }),
    );
    services.commands.execute('diff.collapseUnchanged');
    expect(diffsInTabs()).toBe(false);
    // Where it doesn't move, not shown.
    move.moves.mockReturnValue(false);
    expect(
      visibleEntries(services, 'diff/settings', settings).some(
        (entry) => 'command' in entry && entry.command === 'diff.showInEditorTab',
      ),
    ).toBe(false);
    // The other way: Show Diff in Separate Window.
    dispose?.();
    document.body.replaceChildren();
    const back = { to: 'window' as const, moves: () => true, move: vi.fn() };
    mount(undefined, back).services.commands.execute('diff.showInWindow');
    expect(back.move).toHaveBeenCalled();
    expect(diffsInTabs()).toBe(false);
  });

  it('ignores and highlights differences as chosen in its Settings, and keeps the choice', async () => {
    const { services } = mount();
    await userEvent.click(document.querySelector('[data-menu="diff/settings"]') as Element);
    const menu = () => document.querySelector('.cerebro-menu')?.textContent;
    expect(menu()).toContain('Ignore Differences');
    expect(menu()).toContain('Highlighting Differences');
    const item = (label: string) =>
      [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((i) =>
        i.textContent.includes(label),
      ) as Element;
    expect(item('Words').getAttribute('aria-checked')).toBe('true');
    await userEvent.click(item('Ignore whitespaces and empty lines'));
    expect(services.commands.isChecked('diff.ignore.whitespacesAndEmptyLines')).toBe(true);
    expect(services.commands.isChecked('diff.ignore.none')).toBe(false);
    services.commands.execute('diff.highlight.none');
    // Nothing highlighted: no changes to go to.
    await expect.poll(() => button('diff.nextDifference').disabled).toBe(true);
    expect(JSON.parse(localStorage.getItem('cerebro.diff') as string)).toMatchObject({
      ignore: 'whitespacesAndEmptyLines',
      highlight: 'none',
    });
    // A new session takes it; one kept that's not known isn't.
    dispose?.();
    document.body.replaceChildren();
    expect(mount().services.commands.isChecked('diff.highlight.none')).toBe(true);
    localStorage.setItem('cerebro.diff', JSON.stringify({ ignore: 'formatting' }));
    expect(load(null).services.commands.isChecked('diff.ignore.none')).toBe(true);
  });

  it('shows whitespace, line numbers, indent guides and soft wraps as chosen in its Settings, and keeps them', async () => {
    const { services } = mount();
    await userEvent.click(document.querySelector('[data-menu="diff/settings"]') as Element);
    const menu = document.querySelector('.cerebro-menu')?.textContent ?? '';
    // Last, under its heading, as IntelliJ's; line numbers alone on, to start with.
    expect(menu.indexOf('Appearance')).toBeGreaterThan(menu.indexOf('Highlighting Differences'));
    const checked = (id: string) => services.commands.isChecked(id);
    expect(
      [
        'diff.whitespace',
        'diff.lineNumbers',
        'diff.indentGuides',
        'diff.softWrap',
        'diff.breadcrumbs',
      ].map(checked),
    ).toEqual([false, true, false, false, false]);
    const item = (label: string) =>
      [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((i) =>
        i.textContent.includes(label),
      ) as Element;
    await userEvent.click(item('Show Line Numbers'));
    await expect.poll(() => shadow().querySelectorAll('.cm-lineNumbers').length).toBe(0);
    for (const id of [
      'diff.whitespace',
      'diff.indentGuides',
      'diff.softWrap',
      'diff.breadcrumbs',
    ]) {
      services.commands.execute(id);
    }
    await expect.poll(() => shadow().querySelectorAll('.cm-lineWrapping').length).toBe(2);
    expect(shadow().querySelectorAll('.cm-highlightSpace').length).toBeGreaterThan(0);
    // Under the file as it is, once its symbols are known.
    expect(shadow().querySelectorAll('.cm-diff-b .cerebro-breadcrumbs').length).toBe(1);
    expect(JSON.parse(localStorage.getItem('cerebro.diff') as string)).toMatchObject({
      whitespace: true,
      lineNumbers: false,
      indentGuides: true,
      softWrap: true,
      breadcrumbs: true,
    });
    // A new session takes them.
    dispose?.();
    document.body.replaceChildren();
    expect(mount().services.commands.isChecked('diff.lineNumbers')).toBe(false);
  });

  it('shows the diff unified or side by side, as chosen, and keeps the choice', async () => {
    const { services } = mount();
    const pressed = (command: string) => button(command).getAttribute('aria-pressed');
    expect([pressed('diff.sideBySide'), pressed('diff.unified')]).toEqual(['true', 'false']);
    await userEvent.click(button('diff.unified'));
    await expect.poll(() => shadow().querySelector('.cm-diff-unified')).not.toBeNull();
    expect(shadow().querySelector('.cm-diff-b')).toBeNull();
    // Its toolbar acts on it: the arrows, from the caret at its first change.
    expect(button('diff.previousDifference').disabled).toBe(true);
    await userEvent.click(button('diff.nextDifference'));
    expect(caret()).toBe(30);
    // And its keys, with the keyboard in it.
    services.commands.execute('diff.nextDifference');
    await expect.poll(caret).toBe(50);
    await userEvent.click(document.querySelector('[data-menu="diff/settings"]') as Element);
    // Nor Align Changes Highlighting, nor Synchronize Scrolling: one editor.
    expect(document.querySelector('.cerebro-menu')?.textContent).not.toMatch(/Synchronize|Align/);
    await userEvent.keyboard('{Escape}');
    expect(JSON.parse(localStorage.getItem('cerebro.diff') as string)).toMatchObject({
      viewer: 'unified',
    });
    // A new session takes it; back to side by side.
    dispose?.();
    document.body.replaceChildren();
    mount();
    expect(shadow().querySelector('.cm-diff-unified')).not.toBeNull();
    await userEvent.click(button('diff.sideBySide'));
    await expect.poll(() => shadow().querySelector('.cm-diff-b')).not.toBeNull();
  });

  it('keeps what was edited as the viewer’s switched', async () => {
    const onEdit = vi.fn();
    mount(undefined, undefined, { onEdit });
    // The first change taken: the right's line 10 is the left's.
    await expect.poll(() => shadow().querySelector('.cm-diff-take')).not.toBeNull();
    await userEvent.click(shadow().querySelector('.cm-diff-take') as Element);
    const edited = original.with(30, 'two').with(50, 'three').join('\n');
    expect(onEdit).toHaveBeenLastCalledWith(edited);
    await userEvent.click(button('diff.unified'));
    await expect.poll(() => shadow().querySelector('.cm-diff-unified')).not.toBeNull();
    expect(shadow().textContent).toContain('two');
    expect(shadow().textContent).not.toContain('one');
    await userEvent.click(button('diff.sideBySide'));
    await expect.poll(() => shadow().querySelector('.cm-diff-b')).not.toBeNull();
    expect(shadow().querySelector('.cm-diff-b')?.textContent).not.toContain('one');
  });

  it('has a checkbox by each change where they go into a commit, and a menu for the lines', async () => {
    const onCommitting = vi.fn();
    const commit = { committing: () => true, onCommitting };
    const withMenu = ({ services: { commands, menus } }: { services: MenuServices }) => {
      commands.register({ id: 'include', label: 'Include', run: () => undefined });
      menus.contribute({ menu: 'diff/content', item: { command: 'include' } });
    };
    const menu = () =>
      [...document.querySelectorAll('.cerebro-menu-item__label')].map((l) => l.textContent);
    withMenu(mount(undefined, undefined, { commit }));
    const checks = () =>
      // But for the gutter's own, never seen, that keeps it as wide.
      shadow().querySelectorAll('.cm-gutterElement:not([style*="hidden"]) > .cerebro-commitCheck');
    await expect.poll(() => checks().length).toBeGreaterThan(0);
    await userEvent.click(checks()[0] as Element);
    expect(onCommitting).toHaveBeenCalledWith({
      base: expect.any(String) as unknown,
      parts: [{ start1: 10, end1: 11, lines: [['one', false]] }],
    });
    const line = () => shadow().querySelector('.cm-diff-b .cm-line') as Element;
    await userEvent.click(line(), { button: 'right' });
    await expect.poll(menu).toEqual(['Include']);
    await userEvent.keyboard('{Escape}');
    // Not the gutter's, which has its own.
    await userEvent.click(shadow().querySelector('.cm-diff-b .cm-lineNumbers') as Element, {
      button: 'right',
    });
    expect(menu()).toEqual([]);
    // Within another view too; none where they don't go into one.
    dispose?.();
    document.body.replaceChildren();
    withMenu(mount(undefined, undefined, { commit, within: () => undefined }));
    await userEvent.click(line(), { button: 'right' });
    await expect.poll(menu).toEqual(['Include']);
    await userEvent.keyboard('{Escape}');
    dispose?.();
    document.body.replaceChildren();
    withMenu(mount());
    await userEvent.click(line(), { button: 'right' });
    expect([checks().length, menu()]).toEqual([0, []]);
  });

  it('starts as before when the toggles can’t be read or kept', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { services } = mount();
    expect(services.commands.isChecked('diff.collapseUnchanged')).toBe(true);
    expect(services.commands.isChecked('diff.syncScroll')).toBe(true);
    services.commands.execute('diff.collapseUnchanged');
    expect(services.commands.isChecked('diff.collapseUnchanged')).toBe(false);
  });

  it('shows each button’s shortcut in its tooltip, from the keymap, and names the gear', async () => {
    const keymap = new Keymap('other');
    keymap.bindDefault('F7', 'diff.nextDifference');
    mount(keymap);
    const tip = () => document.querySelector('.cerebro-tooltip')?.textContent;
    await userEvent.hover(button('diff.nextDifference'));
    await expect.poll(tip).toBe('Next DifferenceF7');
    await userEvent.hover(button('diff.previousDifference'));
    await expect.poll(tip).toBe('Previous Difference');
    await userEvent.hover(document.querySelector('[data-menu="diff/settings"]') as Element);
    await expect.poll(tip).toBe('Settings');
  });

  it('shows no shortcuts with no keymap', async () => {
    mount(null);
    await userEvent.hover(button('diff.nextDifference'));
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('Next Difference');
  });
});
