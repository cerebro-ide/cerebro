// A virtualised tree view: only the rows in view (and a few either side) are in the DOM, inside a
// spacer as tall as all the rows, so a tree of tens of thousands of nodes scrolls as fast as a short
// one. Rows have a fixed height.
//
// Keyboard, as in IntelliJ's project tree: Up and Down move, Home and End go to the ends, Page Up
// and Page Down move by a screen, Right expands or steps in, Left collapses or steps out, Enter
// opens a file or toggles a folder. A click selects; a double click opens or toggles; the arrow
// toggles. A selection made from outside (a "select opened file") is scrolled into view.
//
// Several rows, as in IntelliJ's trees (Swing's): Ctrl+click (Cmd+click on macOS) adds a row or
// takes it out, Shift+click and Shift with the moving keys select a range, Ctrl+A (Cmd+A) selects
// every row that shows, and a context menu on a selected row keeps the others; where a tree asks,
// Enter opens them all.
//
// Rows dragged onto others, where a tree asks (`drag`): the selection if a selected row is dragged,
// else the row. Where the pointer is in a row says where they'd go, which the tree's owner turns
// into the row they'd go to and how (a session dropped on another in a group goes to the group),
// or nowhere: into the row (an area over it), before or after it (a line).

import { onCleanup, type Child } from '@cerebro-ide/jsx';
import { computed, effect, makeObservable, signal, untracked } from '@cerebro-ide/reactive';
import type { TreeModel, TreeRow } from './model.js';

/** Where dragged rows go: into a row, or before or after it; into the tree itself, `key` undefined. */
export interface TreeDrop {
  key: string | undefined;
  position: 'into' | 'before' | 'after';
}

/** What a tree lets be dragged, and where to. */
export interface TreeDrag<T> {
  /** Whether a row can be dragged. */
  canDrag: (node: T) => boolean;
  /**
   * Where rows dragged over a row (undefined: below the rows) would go, or nowhere. `position` is
   * where the pointer is in it: its top third before, its bottom third after, else into (a leaf's
   * halves, before and after); below the rows, into.
   */
  target: (
    dragged: readonly T[],
    over: T | undefined,
    position: TreeDrop['position'],
  ) => TreeDrop | undefined;
  /** The rows dropped where `target` said. */
  drop: (dragged: readonly T[], target: TreeDrop) => void;
}

export interface TreeViewProps<T> {
  model: TreeModel<T>;
  /** What the tree is, for screen readers. */
  label: string;
  /** A row's content after its arrow: an icon and a name, say. */
  row: (node: T) => Child;
  /** A file opened: double click or Enter on a leaf. */
  onOpen?: (node: T) => void;
  /**
   * Whether double click and Enter open any node, never expanding it, as IntelliJ's hierarchy
   * trees (`HierarchyBrowserBase`: no toggle click, Edit Source on double click and Enter); as a
   * function, the parents it says open, the others expanding.
   */
  openParents?: boolean | ((node: T) => boolean);
  /**
   * Whether Enter opens every selected row that opens (a leaf, or any with `openParents`), in the
   * order they show, as IntelliJ's trees that edit source on Enter (`EditSourceOnEnterKeyHandler`
   * over the selection: the Project view, Structure, hierarchies, Problems, the usage view). With
   * none among them, Enter acts on the selected row alone.
   */
  openSelected?: boolean;
  /**
   * Whether a plain click opens or closes a folder, read at each click, as Swing's trees with a
   * toggle click count of 1 (IntelliJ's Open Directories with Single Click): each click toggles,
   * the two of a double click too (`BasicTreeUI.isToggleEvent`, read from its source). Else a
   * double click does.
   */
  toggleOnClick?: () => boolean;
  /** A class for a node's row, to style kinds of rows: groups, say. */
  rowClass?: (node: T) => string | undefined;
  /** A context menu asked for on a row, which is selected first unless it is already. */
  onContextMenu?: (event: MouseEvent, node: T) => void;
  /** Rows dragged onto others: none unless given. */
  drag?: TreeDrag<T>;
}

/** How high every tree's rows are, in pixels: as the look says, lower in a compact one. */
export const treeRowHeight = signal(24);
const rowHeight = () => treeRowHeight.get();

/** Rows drawn beyond each edge of the view, so a quick scroll doesn't show blanks. */
const OVERSCAN = 8;

/** How far each level is indented, as WebStorm (measured). */
const INDENT = 19;

/** What ends a press: a drag begun cancels it. */
const RELEASES = ['pointerup', 'pointercancel'] as const;

class Viewport {
  top = 0;
  height = 0;

  constructor() {
    makeObservable(this);
  }
}

/** A drag over the tree: what's dragged, and where it would go. */
class Dragging<T> {
  nodes: readonly T[] = [];
  target: TreeDrop | undefined = undefined;

  constructor() {
    makeObservable(this);
  }
}

function cls(...names: (string | false | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

export function TreeView<T>(props: TreeViewProps<T>): Node {
  const { model } = props;
  const viewport = new Viewport();
  let element: HTMLElement | undefined;
  /** While a press is focusing the tree. */
  let pointing = false;
  const dragging = new Dragging<T>();
  /** Whether a row is pressed. */
  const pressed = signal(false);
  /** What ends the press just released. */
  let releasing: ReturnType<typeof setTimeout> | undefined;
  /** The rows drawn, from `first` to before `last`, and how high. */
  let drawn: { rows: readonly TreeRow<T>[]; first: number; last: number; height: number } = {
    rows: [],
    first: 0,
    last: 0,
    height: 0,
  };
  /**
   * The rows to draw: another only when they change, and none while one is pressed, as a press and its
   * release make a click only on the same element (macOS's CI, 2026-12-24: a scroll of 9 px between
   * them lost it; so would a file an agent writes).
   */
  const drawing = computed(() => {
    if (pressed.get()) return drawn;
    const rows = model.rows;
    const height = rowHeight();
    const first = Math.max(0, Math.floor(viewport.top / height) - OVERSCAN);
    const last = Math.min(
      rows.length,
      Math.ceil((viewport.top + viewport.height) / height) + OVERSCAN,
    );
    const same =
      rows === drawn.rows &&
      first === drawn.first &&
      last === drawn.last &&
      height === drawn.height;
    if (!same) drawn = { rows, first, last, height };
    return drawn;
  });
  /** A row's pressed until its release has made a click, or it's dragged. */
  const press = () => {
    // A double click's second, which the first's end would come in the middle of on a busy machine.
    clearTimeout(releasing);
    pressed.set(true);
    const released = () => {
      for (const type of RELEASES) window.removeEventListener(type, released, true);
      // The click comes within the release's task: a timer runs after it.
      releasing = setTimeout(() => {
        pressed.set(false);
      });
    };
    for (const type of RELEASES) window.addEventListener(type, released, true);
  };

  /** Where rows dragged over a point of the tree would go, from the row under it. */
  const dropAt = (event: DragEvent): TreeDrop | undefined => {
    const drag = props.drag;
    if (!drag || dragging.nodes.length === 0) return undefined;
    const element = (event.target as Element).closest<HTMLElement>('.cerebro-tree-row');
    const row = model.rows.find((r) => r.key === element?.dataset['key']);
    if (!element || !row) return drag.target(dragging.nodes, undefined, 'into');
    const box = element.getBoundingClientRect();
    const at = (event.clientY - box.top) / box.height;
    const position = row.leaf
      ? at < 0.5
        ? 'before'
        : 'after'
      : at < 1 / 3
        ? 'before'
        : at > 2 / 3
          ? 'after'
          : 'into';
    return drag.target(dragging.nodes, row.node, position);
  };
  const endDrag = () => {
    dragging.nodes = [];
    dragging.target = undefined;
  };

  /** Scrolls the selected row into view, if it isn't. */
  const reveal = () => {
    const index = model.selectedIndex;
    if (!element || index < 0) return;
    const top = index * rowHeight();
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + rowHeight() > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + rowHeight() - element.clientHeight;
    }
    viewport.top = element.scrollTop;
  };

  /** Whether a row opens rather than expanding: a leaf, or a parent that opens. */
  const opens = (row: TreeRow<T>) =>
    row.leaf ||
    (typeof props.openParents === 'function'
      ? props.openParents(row.node)
      : props.openParents === true);
  const open = (row: TreeRow<T>) => {
    if (opens(row)) props.onOpen?.(row.node);
    else model.toggle(row.node);
  };
  /** An Enter that opens a row is the tree's: a dialog it's in would press its button too. */
  const taken = (event: KeyboardEvent) => {
    if (props.onOpen) event.stopPropagation();
  };

  /** A click's selection: the row alone, or with Ctrl (Cmd) added or taken out, or with Shift a range. */
  const click = (row: TreeRow<T>, event: MouseEvent) => {
    if (event.ctrlKey || event.metaKey) model.toggleSelected(row.key);
    else if (event.shiftKey) model.extendTo(row.key);
    else {
      model.select(row.key);
      if (!opens(row) && props.toggleOnClick?.() === true) model.toggle(row.node);
    }
  };

  const onKey = (event: KeyboardEvent) => {
    const page = Math.max(1, Math.floor(viewport.height / rowHeight()) - 1);
    const extend = event.shiftKey;
    // With Shift it's the app's, as Find Action.
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !extend &&
      event.key.toLowerCase() === 'a'
    ) {
      event.preventDefault();
      model.selectAll();
      return;
    }
    // Not the tree's: the app's, as the Project view's Open in Right Split.
    if (event.key === 'Enter' && event.shiftKey) return;
    const keys: Record<string, () => void> = {
      ArrowDown: () => {
        model.move(1, extend);
      },
      ArrowUp: () => {
        model.move(-1, extend);
      },
      PageDown: () => {
        model.move(page, extend);
      },
      PageUp: () => {
        model.move(-page, extend);
      },
      Home: () => {
        model.edge(false, extend);
      },
      End: () => {
        model.edge(true, extend);
      },
      ArrowRight: () => {
        model.right();
      },
      ArrowLeft: () => {
        model.left();
      },
      Enter: () => {
        const opening = props.openSelected
          ? model.rows.filter((row) => model.selection.has(row.key) && opens(row))
          : [];
        if (opening.length > 0) {
          taken(event);
          for (const row of opening) props.onOpen?.(row.node);
          return;
        }
        const row = model.rows[model.selectedIndex];
        if (!row) return;
        if (opens(row)) taken(event);
        open(row);
      },
    };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
    reveal();
  };

  // Set as the tree is drawn, before it's ever fitted.
  let spacer!: HTMLElement;
  /** The rows last fitted: while they're the same, scrolling only widens. */
  let fitted: readonly TreeRow<T>[] | undefined;
  /**
   * As wide as the widest row drawn, so each row, and the selection's colour, spans the width the
   * tree scrolls across, as IntelliJ's; at least the tree's own width (the spacer's minimum). It
   * keeps the widest seen while the rows stay the same, so scrolling down past a long row doesn't
   * narrow it; `fresh` starts again, when they change or the tree is resized.
   */
  const fit = (fresh: boolean) => {
    if (fresh) spacer.style.width = '';
    const rows = [...spacer.children] as HTMLElement[];
    const overflow = Math.max(0, ...rows.map((row) => row.scrollWidth - row.clientWidth));
    if (overflow > 0) spacer.style.width = `${String(spacer.clientWidth + overflow)}px`;
  };

  /**
   * A row's content resized (typed into, say), the rows the same: they widen to it, on the next
   * frame, as fitting resizes what's observed. The content is cut at the row (so text can be cut
   * short); what's in it isn't, so that's observed too.
   */
  let refit = 0;
  const contents = new ResizeObserver(() => {
    cancelAnimationFrame(refit);
    refit = requestAnimationFrame(() => {
      fit(false);
    });
  });
  onCleanup(() => {
    cancelAnimationFrame(refit);
    contents.disconnect();
  });

  const Row = (p: { row: TreeRow<T>; index: number }) => {
    const { row, index } = p;
    return (
      <div
        class={() =>
          cls(
            'cerebro-tree-row',
            model.selection.has(row.key) && 'cerebro-tree-row--selected',
            props.rowClass?.(row.node),
            dragging.target?.key === row.key &&
              `cerebro-tree-row--drop-${dragging.target.position}`,
          )
        }
        draggable={props.drag?.canDrag(row.node) === true}
        on:dragstart={(event) => {
          // Only rows that can be dragged are draggable.
          const drag = props.drag as TreeDrag<T>;
          if (!model.selection.has(row.key)) model.select(row.key);
          dragging.nodes = model.rows
            .filter((r) => model.selection.has(r.key) && drag.canDrag(r.node))
            .map((r) => r.node);
          (event.dataTransfer as DataTransfer).effectAllowed = 'move';
        }}
        on:dragend={endDrag}
        role="treeitem"
        aria-level={row.depth + 1}
        aria-expanded={row.leaf ? null : String(row.expanded)}
        aria-selected={() => String(model.selection.has(row.key))}
        data-key={row.key}
        style={{
          top: `${String(index * rowHeight())}px`,
          height: `${String(rowHeight())}px`,
          paddingLeft: `${String(row.depth * INDENT)}px`,
        }}
        on:click={(event) => {
          click(row, event);
        }}
        on:dblclick={() => {
          // Its two clicks have toggled it already.
          if (!opens(row) && props.toggleOnClick?.() === true) return;
          open(row);
        }}
        on:contextmenu={(event) => {
          if (!props.onContextMenu) return;
          if (!model.selection.has(row.key)) model.select(row.key);
          props.onContextMenu(event, row.node);
        }}
      >
        <span
          class={cls(
            'cerebro-tree-row__arrow',
            row.expanded && 'cerebro-tree-row__arrow--open',
            row.leaf && 'cerebro-tree-row__arrow--none',
          )}
          on:click={(event) => {
            event.stopPropagation();
            model.select(row.key);
            if (!row.leaf) model.toggle(row.node);
          }}
        >
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <path
              d="M6 4l4 4-4 4"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </span>
        <span
          class="cerebro-tree-row__content"
          ref={(content) => {
            const observed = [content, ...content.children];
            for (const element of observed) contents.observe(element);
            onCleanup(() => {
              for (const element of observed) contents.unobserve(element);
            });
          }}
        >
          {props.row(row.node)}
        </span>
        {row.loading ? <span class="cerebro-tree-row__note">Loading…</span> : null}
      </div>
    );
  };

  return (
    <div
      class={() =>
        cls(
          'cerebro-tree',
          dragging.target?.key === undefined &&
            dragging.target !== undefined &&
            'cerebro-tree--drop',
        )
      }
      role="tree"
      aria-multiselectable="true"
      aria-label={props.label}
      tabIndex={0}
      ref={(tree) => {
        element = tree;
        const measure = () => {
          viewport.height = tree.clientHeight;
          viewport.top = tree.scrollTop;
          fit(true);
        };
        const observer = new ResizeObserver(measure);
        observer.observe(tree);
        // A selection made from outside shows; one made here is in view already.
        // Only the selection is followed, not the rows: a refresh doesn't scroll.
        const follow = effect(() => {
          if (model.selected !== undefined) untracked(reveal);
          return undefined;
        });
        onCleanup(() => {
          observer.disconnect();
          follow.dispose();
        });
        queueMicrotask(measure);
      }}
      on:scroll={(event) => {
        viewport.top = (event.currentTarget as HTMLElement).scrollTop;
      }}
      on:keydown={onKey}
      on:dragover={(event) => {
        const target = dropAt(event);
        dragging.target = target;
        // Allowed where it would go somewhere.
        if (target) event.preventDefault();
      }}
      on:dragleave={(event) => {
        const to = event.relatedTarget as Node | null;
        if (!(event.currentTarget as Node).contains(to)) dragging.target = undefined;
      }}
      on:drop={(event) => {
        event.preventDefault();
        const target = dragging.target;
        const nodes = dragging.nodes;
        endDrag();
        if (target) props.drag?.drop(nodes, target);
      }}
      on:pointerdown={(event) => {
        // Not its scrollbar, whose release isn't told.
        if ((event.target as Element).closest('.cerebro-tree-row')) press();
        // The focus a press gives comes within its task: a timer runs after it.
        pointing = true;
        setTimeout(() => {
          pointing = false;
        });
      }}
      on:focus={(event) => {
        // Focused with the keys, the first row in view is selected: whole, so the tree doesn't
        // scroll. Not by a press: it selects the row pressed.
        if (model.selected !== undefined || pointing) return;
        const top = (event.currentTarget as HTMLElement).scrollTop;
        const row = model.rows[Math.ceil(top / rowHeight())];
        if (row) model.select(row.key);
      }}
    >
      <div
        class="cerebro-tree__spacer"
        style={{ height: () => `${String(model.rows.length * rowHeight())}px` }}
        ref={(element) => {
          spacer = element;
        }}
      >
        {() => {
          const { rows, first, last } = drawing.get();
          const fresh = rows !== fitted;
          fitted = rows;
          queueMicrotask(() => {
            fit(fresh);
          });
          return rows.slice(first, last).map((row, i) => <Row row={row} index={first + i} />);
        }}
      </div>
    </div>
  );
}
