// The editor area's view: the tree of splits, each group with its tab strip and its active tab's
// content. Tabs activate on click and close with their button or a middle-click. Dragging a tab
// moves it within its strip, into another group, or onto a group's edge to split it there.
//
// Each group's view is rendered once into its own element and moved when the tree changes, so a
// group's content is not recreated by splits and moves elsewhere. So is each tab's content, kept
// while the tab is open and hidden while another is active, as IntelliJ keeps a tab's editor:
// choosing a tab again shows it as it was, with no new editor drawn in steps (measured: a new one
// painted its file at the wrong place, uncoloured, then jumped back).

import { onCleanup, render, type Child } from '@cerebro-ide/jsx';
import type {
  Direction,
  EditorArea,
  EditorGroup,
  EditorNode,
  EditorSplit,
  Tab,
} from '@cerebro-ide/layout';
import { effect, makeObservable } from '@cerebro-ide/reactive';
import { tooltip } from '@cerebro-ide/ui-tooltip';
import { dragFrom } from './drag.js';
import { MoreTabs, overflowClasses, TabOverflow, watchOverflow } from './overflow.js';
import { Splitter } from './splitter.js';

/** How a group's tabs show. */
export interface TabStyle {
  /** Where they are; `none`: nowhere. */
  placement: 'top' | 'bottom' | 'none';
  /**
   * Those that don't fit: in one row that scrolls, in one row with each narrower, its name cut, or
   * in as many rows as they take.
   */
  rows: 'scroll' | 'squeeze' | 'several';
  /** Which side of a tab its close button is on; `none`: it has none. */
  close: 'right' | 'left' | 'none';
}

const TAB_STYLE: TabStyle = { placement: 'top', rows: 'scroll', close: 'right' };

export interface EditorAreaViewProps {
  area: EditorArea;
  /** How the tabs show: at the top, in one row that scrolls, unless given. Read reactively. */
  tabStyle?: () => TabStyle;
  /**
   * The content of a tab, rendered the first time it's active and kept while the tab is open
   * (made again for a tab put in its place), shown while it's active.
   */
  content: (tab: Tab) => Child;
  /** Shown in a group without tabs; only the last group can be empty. */
  empty?: () => Child;
  /** A tab's icon, before its title and in the list of hidden tabs: its file's type. */
  icon?: (tab: Tab) => Child;
  /**
   * Whether a tab's file has errors: its title is underlined with a wave in the error colour, as
   * IntelliJ marks problem files. Read reactively.
   */
  hasErrors?: (tab: Tab) => boolean;
  /** A class for a tab's title: a changed file's colour, say. Read reactively. */
  titleClass?: (tab: Tab) => string | undefined;
  /**
   * A tab's title, where it isn't the tab's own: one that changes while the tab stays the same (a
   * tab put in another's place has its content made again). Read reactively.
   */
  title?: (tab: Tab) => string;
  /** What a tab's tooltip says, where it isn't the tab's id (a file's path). */
  tip?: (tab: Tab) => string;
  /** After a tab's title, dimmed: what tells it from others of its name. Read reactively. */
  detail?: (tab: Tab) => string | undefined;
  /** A tab that isn't a preview was double-clicked. */
  onTabDoubleClick?: (tab: Tab) => void;
  /** A tab was right-clicked (or the context-menu key pressed on it): open its context menu. */
  onTabContextMenu?: (event: MouseEvent, group: EditorGroup, tab: Tab) => void;
  /**
   * The active tab's own actions, at the tab bar's end, as IntelliJ's new UI shows an editor's tab
   * actions (a Markdown file's layouts); none when it gives none.
   */
  tabActions?: (tab: Tab, group: EditorGroup) => Child;
}

/** Where a dragged tab would land. */
export type TabDropTarget =
  | { kind: 'strip'; groupId: string; index: number }
  | { kind: 'group'; groupId: string }
  | { kind: 'split'; groupId: string; direction: Direction };

/** How close to a group's edge a drop splits the group, as a share of its width or height. */
export const SPLIT_EDGE = 0.25;

class TabDrag {
  tab: string | undefined = undefined;
  from: string | undefined = undefined;
  target: TabDropTarget | undefined = undefined;
  resizing = false;

  constructor() {
    makeObservable(this);
  }

  setTarget(target: TabDropTarget | undefined): void {
    if (JSON.stringify(target) !== JSON.stringify(this.target)) this.target = target;
  }
}

interface Context {
  area: EditorArea;
  drag: TabDrag;
  props: EditorAreaViewProps;
  /** Set right after a drag, so the click that ends it doesn't activate the tab. */
  suppressClick: boolean;
}

const styleOf = (ctx: Context): TabStyle => ctx.props.tabStyle?.() ?? TAB_STYLE;

function cls(...names: (string | false | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

export function EditorAreaView(props: EditorAreaViewProps): Node {
  const ctx: Context = { area: props.area, drag: new TabDrag(), props, suppressClick: false };
  const views = new Map<string, { element: HTMLElement; dispose: () => void }>();

  const viewOf = (group: EditorGroup): HTMLElement => {
    let view = views.get(group.id);
    if (!view) {
      const element = document.createElement('div');
      element.className = 'cerebro-editor-holder';
      const handle = render(() => <GroupView ctx={ctx} group={group} />, element);
      view = {
        element,
        dispose: () => {
          handle.dispose();
        },
      };
      views.set(group.id, view);
    }
    return view.element;
  };

  // Dispose the views of groups that are gone.
  const pruning = effect(() => {
    const live = new Set(ctx.area.groups.map((g) => g.id));
    for (const [id, view] of views) {
      if (!live.has(id)) {
        view.dispose();
        views.delete(id);
      }
    }
    return undefined;
  });
  onCleanup(() => {
    pruning.dispose();
    for (const view of views.values()) view.dispose();
    views.clear();
  });

  const renderNode = (node: EditorNode): Child =>
    node.kind === 'group' ? (
      viewOf(node)
    ) : (
      <SplitView ctx={ctx} split={node} renderNode={renderNode} />
    );

  return (
    <div
      class={() =>
        cls(
          'cerebro-editor-area',
          ctx.drag.tab !== undefined && 'cerebro-editor-area--dragging',
          ctx.drag.resizing && 'cerebro-editor-area--resizing',
        )
      }
      data-tabs={() => styleOf(ctx).placement}
      data-tab-close={() => styleOf(ctx).close}
    >
      {() => renderNode(ctx.area.root)}
    </div>
  );
}

function SplitView(props: {
  ctx: Context;
  split: EditorSplit;
  renderNode: (node: EditorNode) => Child;
}): Node {
  const { ctx, split, renderNode } = props;
  const horizontal = split.orientation === 'horizontal';
  return (
    <div
      class={`cerebro-editor-split cerebro-editor-split--${split.orientation}`}
      data-split={split.id}
    >
      {() =>
        split.children.flatMap((child, i) => {
          const cell = (
            <div class="cerebro-editor-cell" style={{ flexGrow: () => String(split.sizes[i]) }}>
              {renderNode(child)}
            </div>
          );
          if (i === 0) return [cell];
          const splitter = (
            <Splitter
              line={horizontal ? 'vertical' : 'horizontal'}
              start={() => [...split.sizes]}
              onResizing={(active) => {
                ctx.drag.resizing = active;
              }}
              onDrag={(start, delta, element) => {
                const container = element.parentElement as HTMLElement;
                const shift = delta / (horizontal ? container.clientWidth : container.clientHeight);
                const sizes = [...start];
                sizes[i - 1] = (start[i - 1] as number) + shift;
                sizes[i] = (start[i] as number) - shift;
                ctx.area.resize(split.id, sizes);
              }}
            />
          );
          return [splitter, cell];
        })
      }
    </div>
  );
}

function GroupView(props: { ctx: Context; group: EditorGroup }): Node {
  const { ctx, group } = props;
  const { area, drag } = ctx;
  const overflow = new TabOverflow();
  // Each open tab's content, in its own element, all in the group's content area, the active one
  // shown. An element stays where it was put: moved, its scrolled parts would scroll back to the top.
  // By the tab itself: one put in another's place (`replaceTab`) is made again.
  const contents = new Map<Tab, { element: HTMLElement; dispose: () => void }>();
  const placing = (area: HTMLElement) =>
    effect(() => {
      const tabs = group.tabs;
      const live = new Set(tabs);
      for (const [tab, content] of contents) {
        if (!live.has(tab)) {
          content.dispose();
          contents.delete(tab);
        }
      }
      for (const tab of tabs) {
        let content = contents.get(tab);
        // Made the first time it's shown, as IntelliJ makes a restored tab's editor: a window opens
        // with its active tabs alone made, its others' files read as they're first chosen.
        if (!content && group.active !== tab.id) continue;
        if (!content) {
          const element = document.createElement('div');
          element.className = 'cerebro-editor-tab-content';
          element.dataset['tabContent'] = tab.id;
          const handle = render(() => ctx.props.content(tab), element);
          area.prepend(element);
          content = {
            element,
            dispose: () => {
              handle.dispose();
              element.remove();
            },
          };
          contents.set(tab, content);
        }
        const shown = group.active === tab.id;
        // Hidden with the focus, it would still take the keys: the focus goes, as it went with an
        // editor made again for each showing.
        if (!shown && content.element.contains(document.activeElement)) {
          (document.activeElement as HTMLElement).blur();
        }
        content.element.classList.toggle('cerebro-editor-tab-content--active', shown);
      }
      return undefined;
    });
  let placed: { dispose(): void } | undefined;
  onCleanup(() => {
    placed?.dispose();
    for (const content of contents.values()) content.dispose();
    contents.clear();
  });
  const others = () => group.tabs.filter((t) => !(drag.from === group.id && t.id === drag.tab));
  const dropAtEnd = () => {
    const target = drag.target;
    return (
      target?.kind === 'strip' && target.groupId === group.id && target.index === others().length
    );
  };
  const zone = () => {
    const target = drag.target;
    if (target === undefined || target.kind === 'strip' || target.groupId !== group.id)
      return undefined;
    return target.kind === 'group' ? 'center' : target.direction;
  };
  return (
    <div
      class={() =>
        cls(
          'cerebro-editor-group',
          area.activeGroupId === group.id && 'cerebro-editor-group--active',
        )
      }
      data-group={group.id}
    >
      <div class="cerebro-editor-tab-bar">
        <div
          class={() =>
            cls(
              'cerebro-editor-tabs',
              dropAtEnd() && 'cerebro-editor-tabs--drop-end',
              ...overflowClasses(overflow, 'cerebro-editor-tabs'),
            )
          }
          role="tablist"
          data-strip={group.id}
          data-rows={() => styleOf(ctx).rows}
          ref={watchOverflow(overflow)}
        >
          {() => group.tabs.map((tab) => <TabView ctx={ctx} group={group} tab={tab} />)}
        </div>
        <MoreTabs
          overflow={overflow}
          tabs={() =>
            group.tabs.map((tab) => {
              const icon = ctx.props.icon;
              return {
                id: tab.id,
                title: titleOf(ctx, tab),
                ...(icon ? { icon: () => icon(tab) } : {}),
                active: group.active === tab.id,
                select: () => {
                  area.activate(group.id, tab.id);
                },
                close: () => {
                  area.close(group.id, tab.id);
                },
              };
            })
          }
        />
        {() => {
          const tab = group.activeTab;
          const actions = tab && ctx.props.tabActions?.(tab, group);
          return actions ? <div class="cerebro-editor-tab-actions">{actions}</div> : null;
        }}
      </div>
      <div
        class="cerebro-editor-content"
        role="tabpanel"
        data-content={group.id}
        on:pointerdown={() => {
          area.activeGroupId = group.id;
        }}
        ref={(element: HTMLElement) => {
          placed = placing(element);
        }}
      >
        {() => (group.tabs.length === 0 ? ctx.props.empty?.() : null)}
        <div
          class="cerebro-editor-drop"
          hidden={() => zone() === undefined}
          data-zone={() => zone()}
        />
      </div>
    </div>
  );
}

function TabView(props: { ctx: Context; group: EditorGroup; tab: Tab }): Node {
  const { ctx, group, tab } = props;
  const { area, drag } = ctx;
  const dragged = () => drag.from === group.id && drag.tab === tab.id;
  const dropBefore = () => {
    const target = drag.target;
    if (target?.kind !== 'strip' || target.groupId !== group.id || dragged()) return false;
    const others = group.tabs.filter((t) => !(drag.from === group.id && t.id === drag.tab));
    return others.indexOf(tab) === target.index;
  };
  return (
    <div
      class={() =>
        cls(
          'cerebro-editor-tab',
          group.active === tab.id && 'cerebro-editor-tab--active',
          group.preview === tab.id && 'cerebro-editor-tab--preview',
          dragged() && 'cerebro-editor-tab--dragged',
          dropBefore() && 'cerebro-editor-tab--drop-before',
        )
      }
      role="tab"
      tabIndex={0}
      aria-selected={() => String(group.active === tab.id)}
      ref={tooltip({ text: () => ctx.props.tip?.(tab) ?? tab.id })}
      data-tab={tab.id}
      on:pointerdown={(event) => {
        startTabDrag(ctx, group, tab, event);
      }}
      on:click={() => {
        if (!ctx.suppressClick) area.activate(group.id, tab.id);
      }}
      on:dblclick={() => {
        // A preview's makes it stay, and nothing more.
        if (group.preview === tab.id) area.endPreview(tab.id);
        else ctx.props.onTabDoubleClick?.(tab);
      }}
      on:auxclick={(event) => {
        if (event.button === 1) area.close(group.id, tab.id);
      }}
      on:contextmenu={(event) => {
        ctx.props.onTabContextMenu?.(event, group, tab);
      }}
    >
      {ctx.props.icon ? <span class="cerebro-editor-tab__icon">{ctx.props.icon(tab)}</span> : null}
      <span
        class={() =>
          cls(
            'cerebro-editor-tab__title',
            ctx.props.hasErrors?.(tab) === true && 'cerebro-editor-tab__title--errors',
            ctx.props.titleClass?.(tab),
          )
        }
      >
        {() => titleOf(ctx, tab)}
      </span>
      {ctx.props.detail
        ? () => {
            const detail = ctx.props.detail?.(tab);
            return detail === undefined ? null : (
              <span class="cerebro-editor-tab__detail">{detail}</span>
            );
          }
        : null}
      <button
        type="button"
        class="cerebro-editor-tab__close"
        aria-label={() => `Close ${titleOf(ctx, tab)}`}
        ref={tooltip({ text: () => 'Close' })}
        on:pointerdown={(event) => {
          event.stopPropagation();
        }}
        on:click={(event) => {
          event.stopPropagation();
          area.close(group.id, tab.id);
        }}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path
            d="M4.5 4.5l7 7M11.5 4.5l-7 7"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </div>
  );
}

/** A tab's title: the one given for it, else its own. */
function titleOf(ctx: Context, tab: Tab): string {
  return ctx.props.title?.(tab) ?? tab.title;
}

function startTabDrag(ctx: Context, group: EditorGroup, tab: Tab, down: PointerEvent): void {
  if (down.button !== 0) return;
  const { area, drag } = ctx;
  dragFrom(down, titleOf(ctx, tab), {
    start() {
      drag.tab = tab.id;
      drag.from = group.id;
    },
    move(event) {
      drag.setTarget(findTabTarget(event.clientX, event.clientY));
    },
    end(committed) {
      const target = drag.target;
      drag.setTarget(undefined);
      drag.tab = undefined;
      drag.from = undefined;
      if (committed && target) drop(area, group.id, tab.id, target);
      // The click that may follow this release must not activate the tab.
      ctx.suppressClick = true;
      setTimeout(() => {
        ctx.suppressClick = false;
      });
    },
  });
}

function drop(area: EditorArea, from: string, tab: string, target: TabDropTarget): void {
  if (target.kind === 'strip') area.move(tab, from, target.groupId, target.index);
  else if (target.kind === 'split') area.moveToSplit(tab, from, target.groupId, target.direction);
  else if (target.groupId !== from) area.move(tab, from, target.groupId);
}

/**
 * Where a tab dropped at (x, y) would land: a position in a tab strip, a group's content (into the
 * group), or near a content's edge (a new group split off in that direction).
 */
export function findTabTarget(x: number, y: number): TabDropTarget | undefined {
  const hit = document.elementFromPoint(x, y);
  const strip = hit?.closest<HTMLElement>('[data-strip]');
  if (strip) {
    const tabs = [
      ...strip.querySelectorAll('.cerebro-editor-tab:not(.cerebro-editor-tab--dragged)'),
    ].map((tab) => tab.getBoundingClientRect());
    // The row nearest the pointer, where they take several: those above it are all before.
    const away = (rect: DOMRect) => Math.abs(y - (rect.top + rect.height / 2));
    const nearest = Math.min(...tabs.map(away));
    const row = Math.min(...tabs.filter((rect) => away(rect) === nearest).map((rect) => rect.top));
    const index = tabs.filter(
      (rect) => rect.top < row || (rect.top === row && x > rect.left + rect.width / 2),
    ).length;
    return { kind: 'strip', groupId: strip.dataset['strip'] as string, index };
  }
  const content = hit?.closest<HTMLElement>('[data-content]');
  if (!content) return undefined;
  const groupId = content.dataset['content'] as string;
  const rect = content.getBoundingClientRect();
  const edges: [Direction, number][] = [
    ['left', (x - rect.left) / rect.width],
    ['right', (rect.right - x) / rect.width],
    ['up', (y - rect.top) / rect.height],
    ['down', (rect.bottom - y) / rect.height],
  ];
  const [direction, distance] = edges.reduce((a, b) => (b[1] < a[1] ? b : a));
  return distance < SPLIT_EDGE ? { kind: 'split', groupId, direction } : { kind: 'group', groupId };
}
