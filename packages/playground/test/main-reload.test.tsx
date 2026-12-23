import { Environments } from '@cerebro-ide/layout';
import { beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { workspace } from '../src/environments.js';
import { carets } from '../src/navigation.js';

// The page, as a browser shows it again after a reload: the samples, as they were left.

beforeAll(async () => {
  const saved = new Environments();
  saved.openOrActivate({ id: 'cerebro-status-bar', name: 'cerebro-status-bar', branch: 'x' });
  saved.active?.editor.open({ id: 'README.md', title: 'README.md' });
  saved.active?.editor.open({ id: 'untitled-1', title: 'untitled-1' });
  localStorage.setItem('cerebro.layout', JSON.stringify({ environments: saved.state() }));
  const caret = { line: 2, column: 1 };
  localStorage.setItem(
    'cerebro.places',
    JSON.stringify([['README.md', { caret, top: 0, folds: [], length: 0 }]]),
  );
  const app = document.createElement('div');
  app.id = 'app';
  document.body.append(app);
  await import('../src/main.js');
});

describe('the page after a reload', () => {
  it('opens the sample files left open, not the untitled ones, whose text isn’t kept', () => {
    const tabs = workspace.active?.editor.groups.flatMap((g) => g.tabs.map((t) => t.id));
    expect(tabs).toEqual(['README.md']);
  });

  it('opens a file where it was left, and keeps what’s folded in it', async () => {
    await expect.poll(() => carets.get('README.md')).toEqual({ line: 2, column: 1 });
    const root = document.querySelector('.cerebro-editor-code')?.shadowRoot as ShadowRoot;
    await expect.poll(() => root.querySelector('.cerebro-fold--open')).not.toBeNull();
    await userEvent.click(root.querySelector('.cerebro-fold--open') as HTMLElement);
    expect(root.querySelector('.cerebro-folded')).not.toBeNull();
    window.dispatchEvent(new Event('pagehide'));
    const kept = JSON.parse(localStorage.getItem('cerebro.places') as string) as [
      string,
      { folds: unknown[] },
    ][];
    expect(kept.find(([path]) => path === 'README.md')?.[1].folds).toHaveLength(1);
  });

  it('hides the tool windows on a double click of a tab, and shows them again on another', async () => {
    const tab = document.querySelector('.cerebro-editor-tab') as HTMLElement;
    const project = document.querySelector('.cerebro-stripe-button[data-id="project"]');
    expect(project?.getAttribute('aria-pressed')).toBe('true');
    await userEvent.dblClick(tab);
    expect(project?.getAttribute('aria-pressed')).toBe('false');
    await userEvent.dblClick(tab);
    expect(project?.getAttribute('aria-pressed')).toBe('true');
  });
});
