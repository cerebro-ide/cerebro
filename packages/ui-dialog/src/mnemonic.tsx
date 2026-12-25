// A dialog's mnemonics, as IntelliJ's: the letter Alt presses a button with, ticks a checkbox or
// goes to a field. Labels mark it with `&`, as menus' do, and it's underlined while Alt is held.
// Not on macOS, where Option types characters.

import type { Child } from '@cerebro-ide/jsx';
import { parseLabel } from '@cerebro-ide/commands';

const LETTER = 'cerebro-dialog-mnemonic';

/** A label with its mnemonic's letter marked: a button's text, or text in a control's `<label>`. */
export function mnemonic(label: string): Child {
  const { text, index } = parseLabel(label);
  if (index < 0) return text;
  return (
    <span>
      {text.slice(0, index)}
      <span class={LETTER}>{text.charAt(index)}</span>
      {text.slice(index + 1)}
    </span>
  );
}

/** Whether the key is a mnemonic's: Alt alone with a letter or digit (AltGr is Ctrl+Alt). */
const isMnemonic = (event: KeyboardEvent) =>
  event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey &&
  /^[\p{L}\p{N}]$/u.test(event.key);

/** Does what the key's mnemonic is for in `dialog`: whether there's one. */
export function pressMnemonic(dialog: HTMLElement, event: KeyboardEvent): boolean {
  // Not one an editor inside has taken.
  if (event.defaultPrevented || !isMnemonic(event)) return false;
  for (const letter of dialog.querySelectorAll<HTMLElement>(`.${LETTER}`)) {
    if (letter.textContent.toUpperCase() !== event.key.toUpperCase()) continue;
    const control =
      letter.closest('button') ??
      letter.closest('label')?.querySelector<HTMLElement>('input, select, textarea, [tabindex]');
    // Hidden ones aren't there; one that's off doesn't answer, but another with its letter may.
    if (!control?.checkVisibility() || control.matches(':disabled')) continue;
    control.focus();
    if (control.matches('button, [type="checkbox"], [type="radio"]')) control.click();
    return true;
  }
  return false;
}
