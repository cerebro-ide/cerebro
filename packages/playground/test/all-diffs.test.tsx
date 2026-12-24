import '@cerebro-ide/theme/themes.css';
import '@cerebro-ide/ui-editor/styles.css';
import '../src/playground.css';
import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { DiffControl } from '@cerebro-ide/ui-editor';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { AllDiffs } from '../src/all-diffs.js';
import type { Change } from '../src/changes.js';
import { BEFORE_SESSION, DiffViewer, fileAmong, setupDiffViewer } from '../src/diff-viewer.js';
import { allDiffsOf, allDiffsTab, type Range } from '../src/tab-ids.js';
import { FakeHost } from './fakes.js';

const services: MenuServices = {
  commands: new CommandRegistry(),
  menus: new MenuRegistry(),
  keymap: new Keymap('other'),
};
/** The files that differ; a string is why they can't be read. */
let changes: Change[] | string = [];
const listed = () => {
  if (typeof changes === 'string') throw new Error(changes);
  return changes;
};
const host = new FakeHost({ 'git.changes': listed, 'agent.changes': listed });
const opened: string[] = [];
/** The diffs made, in order; `binary.png`'s has no controls. */
const made: string[] = [];
let hold: Promise<void> | undefined;
let dispose: () => void = () => undefined;

// 60 lines, two changed.
const original = Array.from({ length: 60 }, (_, i) => `line ${String(i)}`);
const text = original.with(10, 'one').with(40, 'two').join('\n');

function Fake(props: { path: string; within: (diff: DiffControl) => void }): Node {
  made.push(props.path);
  if (props.path === 'binary.png') return <p>Files contents are different</p>;
  return (
    <DiffViewer
      worktree="/r"
      services={services}
      path={props.path}
      original={original.join('\n')}
      text={text}
      fontSize={() => 13}
      tabSize={() => 4}
      within={(diff) => {
        if (hold)
          void hold.then(() => {
            props.within(diff);
          });
        else props.within(diff);
      }}
    />
  );
}

function mount(range?: Range): void {
  const box = document.createElement('div');
  box.style.cssText = 'height: 400px; width: 800px;';
  document.body.append(box);
  const handle = render(
    () => (
      <AllDiffs
        services={services}
        host={host}
        worktree="/r"
        {...(range ? { range } : {})}
        open={(path) => opened.push(path)}
        diff={(path, within) => <Fake path={path} within={within} />}
      />
    ),
    box,
  );
  dispose = () => {
    handle.dispose();
  };
}

beforeAll(() => {
  setupDiffViewer(services);
});

afterEach(() => {
  dispose();
  document.body.replaceChildren();
  host.asked.length = 0;
  opened.length = 0;
  made.length = 0;
  hold = undefined;
  if (services.commands.isEnabled('diff.sideBySide')) services.commands.execute('diff.sideBySide');
});

const modified = (...paths: string[]): Change[] =>
  paths.map((path) => ({ path, status: 'modified' }));
const file = (path: string) => document.querySelector(`[data-path="${path}"]`) as HTMLElement;
const files = () =>
  [...document.querySelectorAll<HTMLElement>('.playground-all-diffs__file')].map(
    (one) => one.dataset['path'],
  );
const button = (command: string) =>
  document.querySelector(`[data-command="${command}"]`) as HTMLButtonElement;
const list = () => document.querySelector('.playground-all-diffs__list') as HTMLElement;
/** The file at the list's top. */
const atTop = () =>
  fileAmong(document.elementFromPoint(100, list().getBoundingClientRect().top + 5));
const inFile = () => fileAmong(document.activeElement);
const note = () => document.querySelector('.playground-code__note')?.textContent;

describe('every file’s diff in one tab', () => {
  it('lists the files that differ, a diff made as it’s scrolled near', async () => {
    changes = [
      ...modified('src/a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'),
      { path: 'inner/', status: 'untracked' },
    ];
    mount({ from: 'a1', to: 'b2' });
    expect(note()).toBe('Loading…');
    // Not the folder, another repository.
    await expect.poll(files).toEqual(['src/a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts']);
    expect(note()).toBeUndefined();
    expect(host.params('git.changes')).toEqual([{ path: '/r', from: 'a1', to: 'b2' }]);
    await expect.poll(() => made).toContain('src/a.ts');
    expect(file('src/a.ts').textContent).toContain('a.tssrc');
    expect(made).not.toContain('g.ts');
    // The browser skips one that isn't made, as tall as if it didn't: thousands of them cost nothing.
    const shown = (path: string) => getComputedStyle(file(path)).contentVisibility;
    expect([shown('src/a.ts'), shown('g.ts')]).toEqual(['visible', 'auto']);
    const skipped = file('g.ts').offsetHeight;
    file('g.ts').style.contentVisibility = 'visible';
    expect(file('g.ts').offsetHeight).toBe(skipped);
    list().scrollTop = list().scrollHeight;
    await expect.poll(() => made).toContain('g.ts');
    expect(made.filter((path) => path === 'g.ts')).toHaveLength(1);
  });

  it('goes through the differences of each, on to the next file and back', async () => {
    changes = modified('a.ts', 'b.ts');
    mount({ from: 'a1', to: 'b2' });
    await expect.poll(() => made).toEqual(['a.ts', 'b.ts']);
    expect(button('diff.previousDifference').disabled).toBe(true);
    const step = async (command: string, at: string) => {
      await expect.poll(() => button(command).disabled).toBe(false);
      await userEvent.click(button(command));
      await expect.poll(inFile).toBe(at);
    };
    // To the first file, then its second difference, then the next file.
    await step('diff.nextDifference', 'a.ts');
    await step('diff.nextDifference', 'a.ts');
    await step('diff.nextDifference', 'b.ts');
    // Its name's at the top, over the first difference.
    await expect.poll(atTop).toBe('b.ts');
    await step('diff.nextDifference', 'b.ts');
    expect(button('diff.nextDifference').disabled).toBe(true);
    await step('diff.previousDifference', 'b.ts');
    await step('diff.previousDifference', 'a.ts');
    await step('diff.previousDifference', 'a.ts');
    expect(button('diff.previousDifference').disabled).toBe(true);
    // Their keys' commands, from the diff with the keyboard, go on to the next file as well.
    services.commands.execute('diff.nextDifference');
    services.commands.execute('diff.nextDifference');
    await expect.poll(inFile).toBe('b.ts');
  });

  it('gives a file gone to the keyboard: its diff once it’s made, or its name', async () => {
    changes = modified('a.ts', 'binary.png', 'c.ts');
    let release: () => void = () => undefined;
    hold = new Promise((resolve) => (release = resolve));
    mount({ from: 'a1', to: 'b2' });
    await expect.poll(() => made).toContain('binary.png');
    await userEvent.click(button('diff.nextDifference'));
    // Its name, while its diff is read.
    expect(document.activeElement?.className).toBe('playground-all-diffs__name');
    release();
    await expect.poll(() => document.activeElement?.className).toContain('cerebro-editor-diff');
    expect(inFile()).toBe('a.ts');
    await userEvent.click(button('diff.nextDifference'));
    await userEvent.click(button('diff.nextDifference'));
    expect(inFile()).toBe('binary.png');
    expect(document.activeElement?.className).toBe('playground-all-diffs__name');
    await userEvent.click(button('diff.nextDifference'));
    await expect.poll(inFile).toBe('c.ts');
  });

  it('folds a file by its name, a deleted one to start with; Jump to Source opens it', async () => {
    changes = [{ path: 'gone.ts', status: 'deleted' }, ...modified('a.ts')];
    mount({ from: 'a1', to: 'b2' });
    await expect.poll(files).toHaveLength(2);
    const name = (path: string) =>
      file(path).querySelector('.playground-all-diffs__name') as HTMLElement;
    expect(name('gone.ts').getAttribute('aria-expanded')).toBe('false');
    expect(file('gone.ts').querySelector('[aria-label="Jump to Source"]')).toBeNull();
    await userEvent.click(name('gone.ts'));
    expect(name('gone.ts').getAttribute('aria-expanded')).toBe('true');
    await expect.poll(() => made).toContain('gone.ts');
    await userEvent.click(name('gone.ts'));
    await userEvent.click(name('a.ts'));
    expect(file('a.ts').getBoundingClientRect().height).toBeLessThan(50);
    // Folded, its differences are passed over; gone back to, it unfolds.
    await userEvent.click(button('diff.previousDifference'));
    expect(inFile()).toBe('gone.ts');
    expect(name('gone.ts').getAttribute('aria-expanded')).toBe('true');
    const source = file('a.ts').querySelector('[aria-label="Jump to Source"]') as HTMLElement;
    await userEvent.hover(source);
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('Jump to Source');
    await userEvent.click(source);
    expect(opened).toEqual(['a.ts']);
  });

  it('keeps the file at the top as the viewer’s switched', async () => {
    changes = modified('a.ts', 'b.ts', 'c.ts', 'd.ts');
    mount({ from: 'a1', to: 'b2' });
    await expect.poll(files).toHaveLength(4);
    file('c.ts').scrollIntoView();
    await expect.poll(() => made).toContain('c.ts');
    await expect.poll(atTop).toBe('c.ts');
    // The scroll's told of with the next frame.
    await new Promise(requestAnimationFrame);
    await userEvent.click(button('diff.unified'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(atTop()).toBe('c.ts');
  });

  it('follows the uncommitted changes: a file’s diff kept, one no longer changed gone', async () => {
    changes = modified('a.ts', 'b.ts');
    mount();
    await expect.poll(() => made).toEqual(['a.ts', 'b.ts']);
    expect(host.params('git.changes')[0]).toEqual({ path: '/r' });
    const kept = file('b.ts');
    await userEvent.click(button('diff.nextDifference'));
    expect(inFile()).toBe('a.ts');
    changes = [{ path: '0.ts', status: 'added' }, ...modified('b.ts')];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(files).toEqual(['0.ts', 'b.ts']);
    expect(file('b.ts')).toBe(kept);
    // The file it was in has gone: from the first again.
    await userEvent.click(button('diff.nextDifference'));
    await expect.poll(inFile).toBe('0.ts');
    changes = [];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(note).toBe('No changes');
    changes = 'not a git repository';
    window.dispatchEvent(new Event('focus'));
    await expect.poll(note).toBe('Can’t read the changes: not a git repository');
  });

  it('reads a session’s own files, and nothing once it’s closed', async () => {
    changes = modified('a.ts');
    mount({ from: `${BEFORE_SESSION}s1` });
    dispose();
    await vi.waitFor(() => {
      expect(host.params('agent.changes')).toEqual([{ path: '/r', session: 's1' }]);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(made).toEqual([]);
  });

  it('marks a session’s files as reviewed, which folds them and passes them over', async () => {
    const session = (contents: Record<string, string>) =>
      Object.entries(contents).map(([path, content]) => ({ path, status: 'modified', content }));
    const box = (path: string) =>
      file(path).querySelector('input[type="checkbox"]') as HTMLInputElement;
    const folded = () =>
      files().filter(
        (path) => file(path as string).querySelector('[aria-expanded="false"]') !== null,
      );
    onTestFinished(() => {
      localStorage.removeItem('cerebro.reviewed:/r');
    });
    changes = session({ 'a.ts': 'a1', 'b.ts': 'b1', 'c.ts': 'c1' }) as Change[];
    mount({ from: `${BEFORE_SESSION}s1` });
    await expect.poll(() => made).toContain('b.ts');
    // Read to its middle and marked: folded, it's still at the top.
    list().scrollTop = file('b.ts').offsetTop - list().offsetTop + 200;
    await expect.poll(atTop).toBe('b.ts');
    await userEvent.click(box('b.ts'));
    expect(box('b.ts').checked).toBe(true);
    expect(folded()).toEqual(['b.ts']);
    await expect.poll(atTop).toBe('b.ts');
    // Next Difference passes it over.
    list().scrollTop = 0;
    await userEvent.click(file('a.ts').querySelector('.playground-all-diffs__name') as Element);
    await userEvent.click(button('diff.nextDifference'));
    await expect.poll(inFile).toBe('c.ts');
    // Changed since, it's to be read again.
    changes = session({ 'a.ts': 'a1', 'b.ts': 'b2', 'c.ts': 'c1' }) as Change[];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => box('b.ts').checked).toBe(false);
    expect(folded()).toEqual(['a.ts']);
    // Opened again, one reviewed starts folded.
    await userEvent.click(box('c.ts'));
    dispose();
    document.body.replaceChildren();
    mount({ from: `${BEFORE_SESSION}s1` });
    await expect.poll(folded).toEqual(['c.ts']);
  });

  it('has no mark for changes that aren’t a session’s', async () => {
    changes = modified('a.ts');
    mount();
    await expect.poll(files).toEqual(['a.ts']);
    expect(document.querySelector('input')).toBeNull();
  });

  it('is a tab named by what it shows, which its id says', () => {
    const tabs: [Range | undefined, string][] = [
      [undefined, 'Uncommitted Changes'],
      [{ from: `${BEFORE_SESSION}s1` }, 'Session’s Changes'],
      [{ from: 'refs/tags/v1.0' }, 'Changes from v1.0'],
      [{ from: '0123456789ab', to: 'abcdef012345' }, 'Changes in abcdef01'],
      [{ from: 'a^{tree}', to: 'b^{tree}' }, 'Changes in several commits'],
    ];
    for (const [range, title] of tabs) {
      const tab = allDiffsTab(range);
      expect(tab.title).toBe(title);
      expect(allDiffsOf(tab.id)).toEqual(range ? { range } : {});
    }
    expect(allDiffsOf('diff:a.ts')).toBeUndefined();
    expect(fileAmong(null)).toBeUndefined();
  });
});
