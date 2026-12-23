// An extension made from a setting, kept while the setting's the same: another setting changing
// configures the editor again, and one made anew then would be drawn anew.

import type { Extension } from '@codemirror/state';

/** Gives what `make` makes of a value, the same one while the value is. */
export function kept<T>(make: (value: T) => Extension): (value: T) => Extension {
  let last: { value: T; made: Extension } | undefined;
  return (value) => {
    if (!last || last.value !== value) last = { value, made: make(value) };
    return last.made;
  };
}
