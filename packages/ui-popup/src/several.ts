// Several items selected together in a popup's list, as IntelliJ's lists have it: what the pickers
// and the Switcher share. Shift with Up, Down, Page Up or Page Down, or with a click, selects from
// one to another; Ctrl or Cmd with a click, one more or one less; Enter opens them all.

/** What a list does with several selected; without it, one's selected at a time. */
export interface Several<T> {
  /** Whether an item can be one of several. */
  can: (item: T) => boolean;
  /** Given those chosen, two or more, in the list's order, the popup closed. */
  run: (items: readonly T[]) => void;
}

/** Rows a Page Up or Page Down moves. */
export const PAGE = 10;

const STEPS: Readonly<Record<string, number>> = {
  ArrowDown: 1,
  ArrowUp: -1,
  PageDown: PAGE,
  PageUp: -PAGE,
};

/**
 * Where a key with Shift takes a range's end from `index`, in a list of `length`: from one end to
 * the other, not around. Undefined for any other key.
 */
export function rangeEnd(event: KeyboardEvent, index: number, length: number): number | undefined {
  const step = event.shiftKey ? STEPS[event.key] : undefined;
  if (step === undefined || length === 0) return undefined;
  return Math.max(0, Math.min(index + step, length - 1));
}

/** The items from one place to another, whichever comes first, that can be selected together. */
export function rangeOf<T>(
  items: readonly T[],
  from: number,
  to: number,
  { can }: Several<T>,
): readonly T[] {
  return items.slice(Math.min(from, to), Math.max(from, to) + 1).filter(can);
}

/** `selected` with `key` too, or without it if it was there. */
export function toggled<K>(selected: ReadonlySet<K>, key: K): ReadonlySet<K> {
  const next = new Set(selected);
  if (!next.delete(key)) next.add(key);
  return next;
}
