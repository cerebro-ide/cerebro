import { CommandRegistry, displayText, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { ToolWindows } from '@cerebro-ide/layout';
import { visibleEntries, type MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { globalSettings } from '../src/settings.js';

let told: (on: boolean) => void = () => undefined;
let full = false;
let refused: Error | undefined;

/** The modes as a window starts with them, in the app or in a browser. */
async function start(app = true) {
  if (app) {
    window.cerebro = {
      window: {
        fullScreen: (on?: boolean) => {
          if (refused && on !== undefined) return Promise.reject(refused);
          if (on !== undefined && on !== full) {
            full = on;
            told(on);
          }
          return Promise.resolve(full);
        },
        onFullScreen: (listener: typeof told) => {
          told = listener;
          return () => undefined;
        },
      },
    } as unknown as NonNullable<Window['cerebro']>;
  }
  vi.resetModules();
  const { barHidden, editorOnly, setupViewing } = await import('../src/viewing.js');
  const services: MenuServices = {
    commands: new CommandRegistry(),
    menus: new MenuRegistry(),
    keymap: new Keymap('other'),
  };
  const tools = new ToolWindows();
  tools.register({ id: 'project', title: 'Project', anchor: 'left' });
  tools.show('project');
  setupViewing(services, tools);
  const items = () =>
    visibleEntries(services, 'main/view/appearance').map((e) =>
      'label' in e ? displayText(e.label) : '-',
    );
  /** The modes, before the bars. */
  const labels = () => items().slice(0, items().indexOf('-'));
  const run = (id: string) => services.commands.execute(`view.${id}`);
  return { barHidden, commands: services.commands, editorOnly, items, tools, labels, run };
}

beforeEach(() => {
  full = false;
});
afterEach(() => {
  delete window.cerebro;
  refused = undefined;
  localStorage.removeItem('cerebro.viewing');
});

describe('View → Appearance', () => {
  it('has the editor alone in Distraction Free Mode, the tool windows hidden till it’s left', async () => {
    const { editorOnly, tools, labels, run } = await start(false);
    expect(labels()).toEqual(['Enter Distraction Free Mode']);
    expect(editorOnly()).toBeUndefined();
    run('distractionFree');
    expect([editorOnly(), tools.anyOpen]).toEqual(['editor', false]);
    expect(labels()).toEqual(['Exit Distraction Free Mode']);
    run('distractionFree');
    expect([editorOnly(), tools.isVisible('project')]).toEqual([undefined, true]);
    // None open: none's shown after.
    tools.hide('project');
    run('distractionFree');
    run('distractionFree');
    expect(tools.anyOpen).toBe(false);
    // One shown meanwhile stays.
    tools.show('project');
    run('distractionFree');
    tools.show('project');
    run('distractionFree');
    expect(tools.isVisible('project')).toBe(true);
  });

  it('is the same when the window’s opened again', async () => {
    const first = await start(false);
    first.run('distractionFree');
    const second = await start(false);
    second.tools.hide('project');
    expect(second.editorOnly()).toBe('editor');
    second.run('distractionFree');
    const third = await start(false);
    expect(third.editorOnly()).toBeUndefined();
    // With none hidden, none's shown after.
    third.tools.hide('project');
    third.run('distractionFree');
    const fourth = await start(false);
    fourth.tools.hide('project');
    expect(fourth.editorOnly()).toBe('editor');
    fourth.run('distractionFree');
    expect(fourth.tools.anyOpen).toBe(false);
  });

  it('fills the screen in the app, and does both in Zen Mode', async () => {
    const { editorOnly, tools, labels, run } = await start();
    expect(labels()).toEqual([
      'Enter Distraction Free Mode',
      'Enter Full Screen',
      'Enter Zen Mode',
      'Enter Presentation Mode',
    ]);
    run('fullScreen');
    expect([full, editorOnly()]).toEqual([true, undefined]);
    run('zen');
    expect([full, editorOnly(), tools.anyOpen]).toEqual([true, 'bare', false]);
    expect(labels()).toEqual([
      'Exit Distraction Free Mode',
      'Exit Full Screen',
      'Exit Zen Mode',
      'Enter Presentation Mode',
    ]);
    run('zen');
    expect([full, editorOnly(), tools.anyOpen]).toEqual([false, undefined, true]);
    // Left by the system's own controls: the header's back.
    run('zen');
    full = false;
    told(false);
    expect(editorOnly()).toBe('editor');
    // From there, Zen Mode is only the screen filled.
    run('zen');
    expect(editorOnly()).toBe('bare');
  });

  it('has the editors in a larger font of its own in Presentation Mode, till it’s left', async () => {
    const { editorOnly, labels, run } = await start();
    const { editorFontSize } = await import('../src/viewing.js');
    const { globalSettings: kept } = await import('../src/settings.js');
    const size = () => editorFontSize(kept);
    const measure = () =>
      document.documentElement.style.getPropertyValue('--cerebro-editor-measure');
    expect(size()).toBe(13);
    const narrow = measure();
    run('presentation');
    expect([full, editorOnly(), size()]).toEqual([true, 'bare', 24]);
    expect(measure()).not.toBe(narrow);
    expect(labels()).toContain('Exit Presentation Mode');
    // Kept when the window's opened again.
    const again = await start();
    expect(again.labels()).toContain('Exit Presentation Mode');
    again.run('presentation');
    expect([full, again.editorOnly()]).toEqual([false, undefined]);
    expect(again.labels()).toContain('Enter Presentation Mode');
    // Leaving Zen Mode leaves it too.
    again.run('presentation');
    again.run('zen');
    expect(again.labels()).toContain('Enter Presentation Mode');
    expect((await start()).labels()).toContain('Enter Presentation Mode');
  });

  it('knows the window fills the screen as it starts, and says why it couldn’t', async () => {
    full = true;
    const { labels, run } = await start();
    await expect.poll(labels).toContain('Exit Full Screen');
    refused = new Error('no');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    run('fullScreen');
    await expect.poll(() => logged.mock.calls).toEqual([['Filling the screen failed', refused]]);
    logged.mockRestore();
  });

  it('hides the tool window bars and the status bar, each on its own, kept as settings', async () => {
    const { barHidden, commands, items, run } = await start(false);
    const { globalSettings: kept } = await import('../src/settings.js');
    expect(items().slice(-3)).toEqual(['Tool Window Bars', 'Status Bar', 'Compact Mode']);
    const hidden = () => [barHidden('stripes'), barHidden('footer')];
    expect(hidden()).toEqual([false, false]);
    run('statusBar');
    expect(hidden()).toEqual([false, true]);
    expect(commands.isChecked('view.statusBar')).toBe(false);
    expect(kept.get('appearance.statusBar')).toBe(false);
    run('toolWindowBars');
    expect(hidden()).toEqual([true, true]);
    run('statusBar');
    run('toolWindowBars');
    expect(hidden()).toEqual([false, false]);
    // Compact Mode, off to start with, is a setting too.
    run('compactMode');
    expect(kept.get('appearance.compactMode')).toBe(true);
    expect(commands.isChecked('view.compactMode')).toBe(true);
    run('compactMode');
    expect(kept.get('appearance.compactMode')).toBe(false);
  });

  it('has the text as wide as 120 columns of the editor’s font', async () => {
    await start(false);
    const width = () => document.documentElement.style.getPropertyValue('--cerebro-editor-measure');
    expect(globalSettings.get('editor.fontSize')).toBe(13);
    expect(width()).toBe('1036px');
  });
});
