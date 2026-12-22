// The keys of an open popup, wherever the focus is, as IntelliJ's (IdePopupManager gives every key to
// the open popups first, the topmost first).

/** What can be open over a popup, in the order they're in the page: the last is on top. */
const LAYERS = '.cerebro-popup, .cerebro-menu-layer, .cerebro-dialog-layer';

/**
 * Gives `popup` the keys pressed while the focus is outside it, as after an editor took it in code,
 * unless something's open over it: the focus goes to `field`, where a letter is then typed, and
 * `onKey` gets the key. Returns what stops it.
 */
export function takeStrayKeys(
  popup: HTMLElement,
  field: HTMLElement,
  onKey: (event: KeyboardEvent) => void,
): () => void {
  const take = (event: KeyboardEvent) => {
    if (event.isComposing || popup.contains(event.target as Node)) return;
    if ([...document.querySelectorAll(LAYERS)].at(-1) !== popup) return;
    // Nothing else hears it: not what has the focus, nor the app's shortcuts.
    event.stopPropagation();
    field.focus();
    onKey(event);
  };
  window.addEventListener('keydown', take, true);
  return () => {
    window.removeEventListener('keydown', take, true);
  };
}
