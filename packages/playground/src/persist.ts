// The layout between runs: tool windows, open environments and their editor areas. Saved shortly
// after each change, and when the page goes away. Local data: in the browser's storage until the
// host's local database exists.

import type { Environments, EnvironmentSpec, Tab, ToolWindows } from '@cerebro-ide/layout';
import { effect } from '@cerebro-ide/reactive';

/** How long changes settle before they're saved, in milliseconds. */
const DELAY = 200;

interface Parts {
  /** Where in the browser's storage it's kept. */
  key: string;
  tools: ToolWindows;
  workspace: Environments;
  /** The environment to open for a saved one, or undefined when it no longer exists. */
  resolve: (spec: EnvironmentSpec) => EnvironmentSpec | undefined;
  /** Whether a saved tab still exists. */
  keepTab: (tab: Tab) => boolean;
}

/** Restores the saved layout; returns false when there is none, so the defaults stay. */
export function restoreLayout(parts: Parts): boolean {
  let saved: { toolWindows?: unknown; environments?: unknown };
  try {
    const text = localStorage.getItem(parts.key);
    if (!text) return false;
    saved = JSON.parse(text) as typeof saved;
  } catch {
    return false;
  }
  parts.tools.restore(saved.toolWindows);
  parts.workspace.restore(saved.environments, parts.resolve, (_env, tab) => parts.keepTab(tab));
  return true;
}

/**
 * Saves what it's given under `key`, once changes have settled, and at once when the page goes
 * away; the value's asked for as it's written.
 */
export function savingLater(key: string): (value: () => string) => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: (() => string) | undefined;
  const write = () => {
    clearTimeout(timer);
    if (pending === undefined) return;
    try {
      localStorage.setItem(key, pending());
    } catch {
      // Storage may be full or blocked: it just isn't kept.
    }
    pending = undefined;
  };
  window.addEventListener('pagehide', write);
  return (value) => {
    pending = value;
    clearTimeout(timer);
    timer = setTimeout(write, DELAY);
  };
}

/** Saves the layout whenever it changes. */
export function saveLayout(parts: Parts): void {
  const save = savingLater(parts.key);
  effect(() => {
    const layout = JSON.stringify({
      toolWindows: parts.tools.state(),
      environments: parts.workspace.state(),
    });
    save(() => layout);
    return undefined;
  });
}
