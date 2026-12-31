import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import '@cerebro-ide/ui-tooltip/styles.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { Layout, type ToolWindowSpec } from '@cerebro-ide/layout';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { QUICK_WINDOW, SHOW_DELAY } from '@cerebro-ide/ui-tooltip';
import {
  DRAG_THRESHOLD,
  findTarget,
  focusToolWindow,
  MIN_EDITOR,
  ShellLayout,
  stripeGroups,
} from '../src/index.js';

const WINDOWS: ToolWindowSpec[] = [
  { id: 'project', title: 'Project', anchor: 'left', icon: 'folder' },
  { id: 'commit', title: 'Commit', anchor: 'left' },
  { id: 'structure', title: 'Structure', anchor: 'left', slot: 'secondary' },
  { id: 'terminal', title: 'Terminal', anchor: 'bottom' },
  { id: 'services', title: 'Services', anchor: 'bottom', slot: 'secondary' },
  { id: 'notifications', title: 'Notifications', anchor: 'right' },
];

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function mount(
  options: {
    windows?: ToolWindowSpec[];
    icons?: boolean;
    shortcuts?: boolean;
    content?: (id: string) => Node;
    only?: () => 'editor' | 'bare' | undefined;
    hides?: (part: 'stripes' | 'footer') => boolean;
  } = {},
) {
  const layout = new Layout();
  for (const spec of options.windows ?? WINDOWS) layout.toolWindows.register(spec);
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; inset: 0;';
  document.body.append(container);
  const handle = render(
    () => (
      <ShellLayout
        layout={layout}
        {...(options.only
          ? { only: options.only, header: () => 'header', footer: () => 'footer' }
          : {})}
        {...(options.hides ? { hides: options.hides, footer: () => 'footer' } : {})}
        content={options.content ?? ((id) => <p class="test-content">{id} body</p>)}
        editor={() => <p class="test-editor">editor</p>}
        {...(options.icons === false
          ? {}
          : { icon: (name: string) => <i class="test-icon">{name}</i> })}
        {...(options.shortcuts === false
          ? {}
          : { shortcut: (id: string) => (id === 'project' ? 'Alt+1' : undefined) })}
        tabs={(id) => (id === 'terminal' ? <div class="cerebro-tool-tabs test-tabs" /> : null)}
        actions={(id) => (id === 'project' ? <button class="test-action">locate</button> : null)}
      />
    ),
    container,
  );
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  const tools = layout.toolWindows;
  const $ = (selector: string) => container.querySelector(selector) as HTMLElement;
  const button = (id: string) => $(`.cerebro-stripe-button[data-id="${id}"]`);
  const group = (anchor: string, slot: string) =>
    $(`[data-anchor="${anchor}"][data-slot="${slot}"]`);
  const ids = (anchor: string, slot: string) =>
    [...group(anchor, slot).querySelectorAll<HTMLElement>('[data-id]')].map((b) => b.dataset['id']);
  return { layout, tools, container, $, button, group, ids };
}

function centre(element: Element) {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function pointer(
  type: string,
  x: number,
  y: number,
  target: EventTarget = document.body,
  button = 0,
) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button,
      pointerId: 1,
    }),
  );
}

/** Presses on `from`, moves through `points`, and releases unless told not to. */
function drag(from: Element, points: { x: number; y: number }[], release = true) {
  const start = centre(from);
  pointer('pointerdown', start.x, start.y, from);
  for (const point of points) pointer('pointermove', point.x, point.y);
  if (release) {
    const last = points.at(-1) ?? start;
    pointer('pointerup', last.x, last.y);
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve));

describe('stripes', () => {
  it('lists each side’s groups top to bottom, the bottom area’s at the bottom', () => {
    const { ids, group } = mount();
    expect(stripeGroups('left').map((g) => `${g.anchor}-${g.slot}`)).toEqual([
      'left-primary',
      'left-secondary',
      'bottom-primary',
    ]);
    expect(stripeGroups('right').at(-1)).toEqual({ anchor: 'bottom', slot: 'secondary' });
    expect(ids('left', 'primary')).toEqual(['project', 'commit']);
    expect(ids('left', 'secondary')).toEqual(['structure']);
    expect(ids('bottom', 'primary')).toEqual(['terminal']);
    expect(ids('bottom', 'secondary')).toEqual(['services']);
    expect(ids('right', 'primary')).toEqual(['notifications']);
    // The bottom group sits at the bottom of the stripe.
    const stripe = group('bottom', 'primary').parentElement as HTMLElement;
    expect(group('bottom', 'primary').getBoundingClientRect().bottom).toBeCloseTo(
      stripe.getBoundingClientRect().bottom - 3,
    );
    // The stripe is exactly as wide as the theme says (the left one a pixel wider, as WebStorm's),
    // its buttons and icons too.
    expect(stripe.getBoundingClientRect().width).toBe(41);
    const project = group('left', 'primary').querySelector('.cerebro-stripe-button') as HTMLElement;
    expect(project.getBoundingClientRect().width).toBe(30);
  });

  it('draws icons through the icon prop, else the title’s first letter', () => {
    const { button } = mount();
    expect(button('project').querySelector('.test-icon')?.textContent).toBe('folder');
    expect(button('commit').textContent).toBe('C');
  });

  it('shows letters when no icon prop is given', () => {
    const { button } = mount({ icons: false });
    expect(button('project').textContent).toBe('P');
  });

  it('hides a stripe with no windows, except while dragging', () => {
    const { $, button } = mount({ windows: [WINDOWS[0] as ToolWindowSpec] });
    const right = $('.cerebro-stripe--right');
    expect(right.hidden).toBe(true);
    const from = centre(button('project'));
    drag(button('project'), [{ x: from.x + 20, y: from.y + 20 }], false);
    expect(right.hidden).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(right.hidden).toBe(true);
  });
});

describe('opening and closing', () => {
  it('toggles a window with its button, showing its content', () => {
    const { tools, button, $ } = mount();
    const project = button('project');
    expect(project.getAttribute('aria-pressed')).toBe('false');
    expect($('.cerebro-area--left').hidden).toBe(true);
    project.click();
    expect(tools.isVisible('project')).toBe(true);
    expect(project.getAttribute('aria-pressed')).toBe('true');
    expect(project.classList.contains('cerebro-stripe-button--active')).toBe(true);
    expect($('.cerebro-area--left').hidden).toBe(false);
    expect($('.cerebro-tool-window[data-id="project"] .test-content').textContent).toBe(
      'project body',
    );
    project.click();
    expect(tools.isVisible('project')).toBe(false);
  });

  it('shows a window’s own buttons in its header, before Hide', () => {
    const { tools, $ } = mount();
    tools.show('project');
    tools.show('terminal');
    const header = $('.cerebro-tool-window[data-id="project"] .cerebro-tool-window__header');
    expect([...header.children].map((child) => child.className)).toEqual([
      'cerebro-tool-window__title',
      'test-action',
      'cerebro-tool-window__hide',
    ]);
    expect($('.cerebro-tool-window[data-id="terminal"] .test-action')).toBeNull();
  });

  it('shows a window’s tabs after its title, which then takes only its own width', () => {
    const { tools, $ } = mount();
    tools.show('project');
    tools.show('terminal');
    const header = $('.cerebro-tool-window[data-id="terminal"] .cerebro-tool-window__header');
    expect([...header.children].map((child) => child.className)).toEqual([
      'cerebro-tool-window__title',
      'cerebro-tool-tabs test-tabs',
      'cerebro-tool-window__hide',
    ]);
    const title = (id: string) =>
      $(`.cerebro-tool-window[data-id="${id}"] .cerebro-tool-window__title`);
    expect(getComputedStyle(title('terminal')).flexGrow).toBe('0');
    expect(getComputedStyle(title('project')).flexGrow).toBe('1');
    expect(getComputedStyle($('.test-tabs')).flexGrow).toBe('1');
  });

  it('hides a window from its header', () => {
    const { tools, $ } = mount();
    tools.show('terminal');
    $('.cerebro-tool-window[data-id="terminal"] .cerebro-tool-window__hide').click();
    expect(tools.isVisible('terminal')).toBe(false);
  });

  it('replaces the window in a slot, and shows both slots split', () => {
    const { tools, $ } = mount();
    tools.show('project');
    tools.show('commit');
    expect($('.cerebro-tool-window[data-id="project"]')).toBeNull();
    tools.show('structure');
    const area = $('.cerebro-area--left');
    const panes = area.querySelectorAll<HTMLElement>('.cerebro-tool-window');
    expect([...panes].map((p) => p.dataset['id'])).toEqual(['commit', 'structure']);
    expect(area.querySelector('.cerebro-splitter--horizontal')).not.toBeNull();
    // Primary above secondary, sharing the height.
    const [top, bottom] = [...panes].map((p) => p.getBoundingClientRect());
    expect(top?.bottom).toBeLessThanOrEqual(bottom?.top ?? 0);
    expect(top?.height).toBeCloseTo(bottom?.height ?? 0, -1);
  });

  it('puts the bottom area’s slots side by side', () => {
    const { tools, $ } = mount();
    tools.show('terminal');
    tools.show('services');
    const [left, right] = [
      ...$('.cerebro-area--bottom').querySelectorAll('.cerebro-tool-window'),
    ].map((p) => p.getBoundingClientRect());
    expect(left?.right).toBeLessThanOrEqual(right?.left ?? 0);
    expect($('.cerebro-area--bottom .cerebro-splitter--vertical')).not.toBeNull();
  });

  it('draws the islands’ corners over them, not cutting round what scrolls in them', () => {
    const { tools, $ } = mount();
    tools.show('project');
    for (const inside of [$('.test-editor'), $('.test-content')]) {
      for (let box = inside.parentElement; box; box = box.parentElement) {
        const { overflowX, borderTopLeftRadius } = getComputedStyle(box);
        expect([box.className, overflowX === 'visible' || borderTopLeftRadius === '0px']).toEqual([
          box.className,
          true,
        ]);
      }
    }
    for (const island of [$('.cerebro-shell__editor'), $('.cerebro-tool-window')]) {
      for (const end of ['::before', '::after']) {
        const corners = getComputedStyle(island, end);
        expect(corners.backgroundImage.match(/radial-gradient/g)).toHaveLength(2);
        // In the way of nothing: a press goes to what's under them.
        expect([corners.height, corners.pointerEvents]).toEqual(['8px', 'none']);
      }
      // Drawn past the edge, they aren't something to scroll to.
      expect([island.scrollWidth, island.scrollHeight]).toEqual([
        island.clientWidth,
        island.clientHeight,
      ]);
    }
  });

  it('places the editor and areas', () => {
    const { tools, $ } = mount();
    tools.show('project');
    tools.show('terminal');
    tools.show('notifications');
    const editor = $('.cerebro-shell__editor').getBoundingClientRect();
    expect($('.test-editor').textContent).toBe('editor');
    expect($('.cerebro-area--left').getBoundingClientRect().right).toBeLessThanOrEqual(editor.left);
    expect($('.cerebro-area--right').getBoundingClientRect().left).toBeGreaterThanOrEqual(
      editor.right,
    );
    expect($('.cerebro-area--bottom').getBoundingClientRect().top).toBeGreaterThanOrEqual(
      editor.bottom,
    );
    // The bottom area spans the full width, under the left and right areas.
    const bottom = $('.cerebro-area--bottom').getBoundingClientRect();
    expect($('.cerebro-area--left').getBoundingClientRect().bottom).toBeLessThanOrEqual(bottom.top);
    expect(bottom.left).toBe($('.cerebro-area--left').getBoundingClientRect().left);
    expect(bottom.right).toBe($('.cerebro-area--right').getBoundingClientRect().right);
    expect($('.cerebro-area--left').getBoundingClientRect().width).toBe(280);
    expect($('.cerebro-area--bottom').getBoundingClientRect().height).toBe(220);
  });
});

describe('focusing a tool window', () => {
  it('gives its content the keyboard: what it marks first, else the first that takes it', async () => {
    const { tools } = mount({
      content: (id) =>
        id === 'project' ? (
          <div>
            <button disabled>off</button>
            <input class="test-field" />
            <div data-focus-first>
              <div class="test-list" tabIndex={0} />
            </div>
          </div>
        ) : (
          <div>
            <button disabled>off</button>
            <input class="test-field" />
          </div>
        ),
    });
    tools.show('project');
    await focusToolWindow('project');
    expect(document.activeElement?.className).toBe('test-list');
    // Not the header's buttons, nor a disabled one.
    tools.show('terminal');
    await focusToolWindow('terminal');
    expect(document.activeElement?.className).toBe('test-field');
    // Not shown: nothing to focus.
    await focusToolWindow('commit');
    expect(document.activeElement?.className).toBe('test-field');
  });
});

describe('drag and drop', () => {
  it('moves a window to another group, at the indicated position', () => {
    const { tools, button, group, ids, container } = mount();
    tools.show('commit');
    const services = button('services');
    const before = { x: centre(services).x, y: services.getBoundingClientRect().top + 3 };
    const from = centre(button('commit'));
    drag(button('commit'), [{ x: from.x + 10, y: from.y + 10 }, before], false);
    expect(container.querySelector('.cerebro-shell--dragging')).not.toBeNull();
    expect(button('commit').classList.contains('cerebro-stripe-button--dragged')).toBe(true);
    expect(services.classList.contains('cerebro-stripe-button--drop-before')).toBe(true);
    expect(document.querySelector('.cerebro-drag-ghost')?.textContent).toBe('Commit');
    pointer('pointerup', before.x, before.y);
    expect(ids('bottom', 'secondary')).toEqual(['commit', 'services']);
    expect(document.querySelector('.cerebro-drag-ghost')).toBeNull();
    // A visible window stays visible where it lands.
    expect(tools.areas.bottom.secondary).toBe('commit');
    expect(group('left', 'primary').classList.contains('cerebro-stripe__group--drop-end')).toBe(
      false,
    );
  });

  it('marks the end of a group, including an empty one', () => {
    const { group, button, ids } = mount();
    const empty = group('right', 'secondary');
    const from = centre(button('project'));
    drag(button('project'), [{ x: from.x, y: from.y + 20 }, centre(empty)], false);
    expect(empty.classList.contains('cerebro-stripe__group--drop-end')).toBe(true);
    const point = centre(empty);
    pointer('pointerup', point.x, point.y);
    expect(ids('right', 'secondary')).toEqual(['project']);
  });

  it('reorders within a group', () => {
    const { button, ids } = mount();
    const project = button('project').getBoundingClientRect();
    const commit = button('commit').getBoundingClientRect();
    drag(button('project'), [
      { x: project.left + 5, y: project.top + 20 },
      { x: commit.left + 5, y: commit.bottom - 2 },
    ]);
    expect(ids('left', 'primary')).toEqual(['commit', 'project']);
  });

  it('drops in the nearest group from the stripe’s empty space', () => {
    const { container, button, ids } = mount();
    const spacer = container.querySelector(
      '.cerebro-stripe--left .cerebro-stripe__spacer',
    ) as HTMLElement;
    const rect = spacer.getBoundingClientRect();
    const from = centre(button('notifications'));
    drag(button('notifications'), [
      { x: from.x - 30, y: from.y + 30 },
      { x: rect.left + rect.width / 2, y: rect.bottom - 2 },
    ]);
    // Above the group's buttons, so first in it.
    expect(ids('bottom', 'primary')).toEqual(['notifications', 'terminal']);
    drag(button('notifications'), [
      { x: rect.left + 5, y: rect.top + 50 },
      { x: rect.left + rect.width / 2, y: rect.top + 2 },
    ]);
    expect(ids('left', 'secondary')).toEqual(['structure', 'notifications']);
  });

  it('finds no target outside the stripes', () => {
    const { tools, button, $ } = mount();
    const editor = centre($('.cerebro-shell__editor'));
    expect(findTarget(editor.x, editor.y)).toBeUndefined();
    expect(findTarget(-10, -10)).toBeUndefined();
    drag(button('project'), [editor, { x: editor.x + 5, y: editor.y }]);
    expect(tools.windows.get('project')?.anchor).toBe('left');
  });

  it('is a click below the drag threshold', async () => {
    const { tools, button } = mount();
    const from = centre(button('project'));
    drag(button('project'), [{ x: from.x + DRAG_THRESHOLD - 1, y: from.y }]);
    button('project').click();
    expect(tools.isVisible('project')).toBe(true);
    expect(document.querySelector('.cerebro-drag-ghost')).toBeNull();
    await tick();
  });

  it('ignores the click that ends a drag, then clicks normally', async () => {
    const { tools, button } = mount();
    const from = centre(button('commit'));
    drag(button('commit'), [{ x: from.x, y: from.y + 30 }, from]);
    button('commit').click();
    expect(tools.isVisible('commit')).toBe(false);
    await tick();
    button('commit').click();
    expect(tools.isVisible('commit')).toBe(true);
  });

  it('cancels with Escape or pointercancel', () => {
    const { button, ids } = mount();
    const target = centre(button('notifications'));
    const from = centre(button('project'));
    drag(button('project'), [{ x: from.x + 10, y: from.y + 10 }, target], false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(ids('left', 'primary')).toEqual(['project', 'commit']);
    drag(button('project'), [{ x: from.x + 10, y: from.y + 10 }, target], false);
    pointer('pointercancel', target.x, target.y);
    expect(ids('left', 'primary')).toEqual(['project', 'commit']);
    expect(document.querySelector('.cerebro-drag-ghost')).toBeNull();
  });

  it('ignores buttons other than the main one', () => {
    const { button } = mount();
    const from = centre(button('project'));
    pointer('pointerdown', from.x, from.y, button('project'), 2);
    pointer('pointermove', from.x + 50, from.y + 50);
    expect(document.querySelector('.cerebro-drag-ghost')).toBeNull();
  });

  it('keeps the drag label inside the window', () => {
    const { button } = mount();
    const from = centre(button('project'));
    drag(button('project'), [{ x: from.x + 10, y: from.y + 10 }], false);
    const ghost = document.querySelector('.cerebro-drag-ghost') as HTMLElement;
    expect(ghost.getBoundingClientRect().left).toBeGreaterThan(from.x);
    pointer('pointermove', window.innerWidth - 2, window.innerHeight - 2);
    const rect = ghost.getBoundingClientRect();
    expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
    expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
});

describe('resizing', () => {
  function outer(container: HTMLElement, anchor: string) {
    const area = container.querySelector(`.cerebro-area--${anchor}`) as HTMLElement;
    const splitter = (
      anchor === 'left' ? area.nextElementSibling : area.previousElementSibling
    ) as HTMLElement;
    return { area, splitter };
  }

  it('resizes the left area with the pointer, and the right and bottom against it', () => {
    const { tools, container } = mount();
    tools.show('project');
    tools.show('notifications');
    tools.show('terminal');
    const left = outer(container, 'left');
    const from = centre(left.splitter);
    drag(left.splitter, [{ x: from.x + 40, y: from.y }]);
    expect(tools.areas.left.size).toBe(320);
    const right = outer(container, 'right');
    const r = centre(right.splitter);
    drag(right.splitter, [{ x: r.x - 30, y: r.y }]);
    expect(tools.areas.right.size).toBe(310);
    const bottom = outer(container, 'bottom');
    const b = centre(bottom.splitter);
    drag(bottom.splitter, [{ x: b.x, y: b.y - 50 }]);
    expect(tools.areas.bottom.size).toBe(270);
    expect(bottom.area.getBoundingClientRect().height).toBe(270);
  });

  it('keeps room for the editor, counting an open opposite area', () => {
    const { tools, container } = mount();
    tools.show('project');
    const left = outer(container, 'left');
    const main = left.splitter.parentElement as HTMLElement;
    const from = centre(left.splitter);
    drag(left.splitter, [{ x: from.x + 5000, y: from.y }]);
    expect(tools.areas.left.size).toBe(main.clientWidth - MIN_EDITOR);
    tools.show('notifications');
    drag(left.splitter, [{ x: centre(left.splitter).x + 5000, y: from.y }]);
    expect(tools.areas.left.size).toBe(main.clientWidth - tools.areas.right.size - MIN_EDITOR);
    tools.show('terminal');
    const bottom = outer(container, 'bottom');
    const b = centre(bottom.splitter);
    drag(bottom.splitter, [{ x: b.x, y: b.y - 5000 }]);
    const column = bottom.splitter.parentElement as HTMLElement;
    expect(tools.areas.bottom.size).toBe(column.clientHeight - MIN_EDITOR);
  });

  it('moves the split between two slots', () => {
    const { tools, container } = mount();
    tools.show('project');
    tools.show('structure');
    const inner = container.querySelector('.cerebro-area--left .cerebro-splitter') as HTMLElement;
    const area = inner.parentElement as HTMLElement;
    const from = centre(inner);
    drag(inner, [{ x: from.x, y: from.y + area.clientHeight * 0.2 }]);
    expect(tools.areas.left.split).toBeCloseTo(0.7, 1);
    tools.show('terminal');
    tools.show('services');
    const sideways = container.querySelector(
      '.cerebro-area--bottom .cerebro-splitter',
    ) as HTMLElement;
    const width = (sideways.parentElement as HTMLElement).clientWidth;
    const s = centre(sideways);
    drag(sideways, [{ x: s.x - width * 0.1, y: s.y }]);
    expect(tools.areas.bottom.split).toBeCloseTo(0.4, 1);
  });

  it('marks the shell while resizing, and ignores other buttons', () => {
    const { tools, container } = mount();
    tools.show('project');
    const { splitter } = outer(container, 'left');
    const from = centre(splitter);
    pointer('pointerdown', from.x, from.y, splitter, 2);
    expect(container.querySelector('.cerebro-shell--resizing')).toBeNull();
    pointer('pointerdown', from.x, from.y, splitter);
    expect(container.querySelector('.cerebro-shell--resizing')).not.toBeNull();
    pointer('pointerup', from.x, from.y);
    expect(container.querySelector('.cerebro-shell--resizing')).toBeNull();
  });
});

describe('desktop conventions', () => {
  it('uses the arrow cursor and no text selection, except in selectable content', () => {
    const { tools, button, $ } = mount();
    tools.show('project');
    for (const element of [
      button('project'),
      $('.cerebro-tool-window__hide'),
      $('.cerebro-tool-window__title'),
    ]) {
      const style = getComputedStyle(element);
      expect(style.cursor).toBe('default');
      expect(style.userSelect).toBe('none');
    }
    const content = $('.test-content');
    content.classList.add('cerebro-selectable');
    expect(getComputedStyle(content).userSelect).toBe('text');
    expect(getComputedStyle(content).cursor).toBe('text');
  });

  it('selects nothing while dragging', () => {
    const { tools, button, $ } = mount();
    tools.show('project');
    const content = $('.test-content');
    content.classList.add('cerebro-selectable');
    const from = centre(button('commit'));
    drag(button('commit'), [{ x: from.x + 20, y: from.y + 20 }], false);
    expect(getComputedStyle(content).userSelect).toBe('none');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(getComputedStyle(content).userSelect).toBe('text');
  });
});

describe('header and footer', () => {
  it('puts the header above everything and the footer below, full width', () => {
    const layout = new Layout();
    layout.toolWindows.register({ id: 'project', title: 'Project', anchor: 'left' });
    const container = document.createElement('div');
    container.style.cssText = 'position: fixed; inset: 0;';
    document.body.append(container);
    const handle = render(
      () => (
        <ShellLayout
          layout={layout}
          content={() => null}
          editor={() => null}
          header={() => <div class="test-header">menu</div>}
          footer={() => <div class="test-footer">status</div>}
        />
      ),
      container,
    );
    const header = (
      container.querySelector('.cerebro-shell__header') as HTMLElement
    ).getBoundingClientRect();
    const stripe = (
      container.querySelector('.cerebro-stripe--left') as HTMLElement
    ).getBoundingClientRect();
    expect(container.querySelector('.test-header')?.textContent).toBe('menu');
    expect(header.top).toBe(0);
    expect(header.width).toBe(container.clientWidth);
    expect(stripe.top).toBeGreaterThanOrEqual(header.bottom);
    const footer = (
      container.querySelector('.cerebro-shell__footer') as HTMLElement
    ).getBoundingClientRect();
    expect(container.querySelector('.test-footer')?.textContent).toBe('status');
    expect(footer.bottom).toBe(container.clientHeight);
    expect(footer.width).toBe(container.clientWidth);
    expect(stripe.bottom).toBeLessThanOrEqual(footer.top);
    handle.dispose();
    container.remove();
  });

  it('has no header or footer area without them', () => {
    const { container } = mount();
    expect(container.querySelector('.cerebro-shell__header')).toBeNull();
    expect(container.querySelector('.cerebro-shell__footer')).toBeNull();
  });
});

describe('tooltips', () => {
  const hover = (element: Element) => {
    element.dispatchEvent(new PointerEvent('pointerenter'));
    vi.advanceTimersByTime(SHOW_DELAY);
    const tip = document.querySelector('.cerebro-tooltip') as HTMLElement;
    const text = tip.textContent;
    const rect = tip.getBoundingClientRect();
    element.dispatchEvent(new PointerEvent('pointerleave'));
    vi.advanceTimersByTime(QUICK_WINDOW + 1);
    return { text, rect };
  };

  it('shows each stripe button’s title and shortcut, beside it, away from the edge', () => {
    vi.useFakeTimers();
    const { button } = mount();
    const project = hover(button('project'));
    expect(project.text).toBe('ProjectAlt+1');
    expect(project.rect.left).toBeGreaterThan(button('project').getBoundingClientRect().right);
    const notifications = hover(button('notifications'));
    expect(notifications.text).toBe('Notifications');
    expect(notifications.rect.right).toBeLessThan(
      button('notifications').getBoundingClientRect().left,
    );
    const services = hover(button('services'));
    expect(services.rect.right).toBeLessThan(button('services').getBoundingClientRect().left);
    const terminal = hover(button('terminal'));
    expect(terminal.rect.left).toBeGreaterThan(button('terminal').getBoundingClientRect().right);
    vi.useRealTimers();
  });

  it('shows a stripe button’s at once, with no pause', () => {
    vi.useFakeTimers();
    const { button } = mount();
    button('project').dispatchEvent(new PointerEvent('pointerenter'));
    expect(document.querySelector('.cerebro-tooltip')?.textContent).toBe('ProjectAlt+1');
    button('project').dispatchEvent(new PointerEvent('pointerleave'));
    vi.advanceTimersByTime(QUICK_WINDOW + 1);
    vi.useRealTimers();
  });

  it('works without a shortcut callback, and on the hide button', () => {
    vi.useFakeTimers();
    const { button, tools, $ } = mount({ shortcuts: false });
    expect(hover(button('project')).text).toBe('Project');
    tools.show('project');
    expect(hover($('.cerebro-tool-window__hide')).text).toBe('Hide');
    vi.useRealTimers();
  });
});

it('hides its stripes and its footer, each on its own', () => {
  const hidden = signal<string | undefined>(undefined);
  const { $ } = mount({ hides: (part) => hidden.get() === part });
  const shown = () =>
    ['.cerebro-stripe--left', '.cerebro-shell__footer'].map(
      (selector) => getComputedStyle($(selector)).display !== 'none',
    );
  expect(shown()).toEqual([true, true]);
  hidden.set('stripes');
  expect(shown()).toEqual([false, true]);
  hidden.set('footer');
  expect(shown()).toEqual([true, false]);
});

describe('with the editor alone', () => {
  it('has it in the middle, the header with it or away until pointed at', async () => {
    const only = signal<'editor' | 'bare' | undefined>(undefined);
    document.documentElement.style.setProperty('--cerebro-editor-measure', '200px');
    const { $ } = mount({ only: () => only.get() });
    const shown = (selector: string) => $(selector).getClientRects().length > 0;
    const seen = () => [
      ...['.cerebro-stripe', '.cerebro-shell__footer'].map(shown),
      $('.cerebro-shell__header').getBoundingClientRect().top === 0,
    ];
    const box = () => $('.cerebro-shell__editor').getBoundingClientRect();
    expect(seen()).toEqual([true, true, true]);
    expect(box().width).toBeGreaterThan(200);
    only.set('editor');
    expect(seen()).toEqual([false, false, true]);
    expect($('.test-editor').getBoundingClientRect().width).toBe(200);
    expect(Math.abs((box().left + box().right) / 2 - innerWidth / 2)).toBeLessThan(1);
    expect(box().top).toBeGreaterThan(0);
    only.set('bare');
    await userEvent.hover($('.cerebro-shell__editor'));
    expect(seen()).toEqual([false, false, false]);
    expect(box().top).toBe(0);
    // Its bottom edge is left at the top, for the pointer.
    await userEvent.hover($('.cerebro-shell'), { position: { x: 5, y: 1 } });
    await expect.poll(seen).toEqual([false, false, true]);
    document.documentElement.style.removeProperty('--cerebro-editor-measure');
  });
});
