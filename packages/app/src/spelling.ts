// The languages the pages' spell checker knows, for the editor's typos (the playground's
// `spelling.ts`), which it asks through the preload: Chromium's checker, which Electron has, with
// American and British English. Chromium gets their dictionaries from Google's server the first time,
// and keeps them. On macOS it's the system's checker, which finds the language itself (Electron's
// documentation, "SpellChecker").

import { session } from 'electron';

export function installSpelling(platform: NodeJS.Platform = process.platform): void {
  if (platform === 'darwin') return;
  session.defaultSession.setSpellCheckerLanguages(['en-US', 'en-GB']);
}
