// Prettier, as IntelliJ's plugin (prettierJS), written as a third party would: through the plugin
// API alone. Reformat with Prettier formats the focused editor's file, or its selection, with the
// project's own Prettier (the host runs it): from the editor's context menu, on its key
// (Ctrl+Alt+Shift+P), and as files are saved, when Run on save is on; what's pasted, when Run on
// paste is; wherever Reformat Code runs, in
// the language server's place, unless Run on 'Reformat Code' action is off; and the files and folders
// selected in the Project view, from its menu and on the same key. Its settings are on the
// Settings dialog's Languages & Frameworks → JavaScript → Prettier page, where IntelliJ has them.

import type { FormatWords, Formatter, Plugin, PluginContext } from '@cerebro-ide/plugin-api';

/** IntelliJ's default for Run for files (`PrettierConfiguration`). */
export const FILES_DEFAULT = '**/*.{js,ts,jsx,tsx,cjs,cts,mjs,mts,json,vue,astro}';

/** IntelliJ's words (PrettierBundle); one line is "line", as Reformat Code's hint has it. */
const WORDS: FormatWords = {
  name: 'Reformat Code With Prettier',
  formatted: (lines) => `Prettier: formatted ${String(lines)} ${lines === 1 ? 'line' : 'lines'}`,
  unchanged: 'Prettier: no lines changed. Content is already properly formatted',
};

/** Why there's no Prettier in a plain browser: there's no host to run it. */
export const NO_HOST = 'Prettier runs in the desktop app';

/** A glob as a regular expression: `**` any folders, `*` and `?` within a name, `{a,b}` either. */
function globToRegExp(glob: string): RegExp {
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (glob.startsWith('**/', i)) {
      source += '(?:.*/)?';
      i += 2;
    } else if (glob.startsWith('**', i)) {
      source += '.*';
      i += 1;
    } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else if (c === '{') source += '(?:';
    else if (c === '}') source += ')';
    else if (c === ',') source += '|';
    else source += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  // From any folder down: the project's root isn't known here (a claim that it's close enough).
  return new RegExp(`(?:^|/)${source}$`);
}

/** Whether a file is one Run for files names. */
export function matchesGlob(glob: string, path: string): boolean {
  return globToRegExp(glob).test(path.replaceAll('\\', '/'));
}

/** What the host answers: `missing` where there's no Prettier for the file. */
type Answer = Awaited<ReturnType<Formatter>> & { missing?: true };

/** Asks the file's host to format it with Prettier. */
function formatter(context: PluginContext): (...asked: Parameters<Formatter>) => Promise<Answer> {
  return async ({ path, text, range }) => {
    const host = context.host(path);
    if (!host) return { refused: NO_HOST, missing: true };
    const folder = String(context.settings(path).get('prettier.package'));
    return (await host.request('prettier.format', {
      path,
      text,
      ...(range ? { from: range.from, to: range.to } : {}),
      ...(folder === '' ? {} : { package: folder }),
    })) as Answer;
  };
}

export const prettierPlugin: Plugin = {
  id: 'cerebro.prettier',
  name: 'Prettier',
  description:
    'Formats files with the project’s Prettier: from the editor’s context menu, on a key, and on save.',
  activate(context) {
    const format = formatter(context);
    context.registerSettingsPage({
      id: 'languages/javascript/prettier',
      title: 'Prettier',
      parent: 'languages/javascript',
    });
    context.registerSetting({
      id: 'prettier.package',
      title: 'Prettier package',
      description:
        'The prettier package’s folder. Empty: the closest node_modules/prettier above each file.',
      page: 'languages/javascript/prettier',
      type: 'string',
      default: '',
    });
    context.registerSetting({
      id: 'prettier.files',
      title: 'Run for files',
      description: 'The files formatted on save, on paste and by Reformat Code, as a glob.',
      page: 'languages/javascript/prettier',
      type: 'string',
      default: FILES_DEFAULT,
    });
    context.registerSetting({
      id: 'prettier.onSave',
      title: 'Run on save',
      description: 'Each time one of those files is saved, by Save All or on its own.',
      page: 'languages/javascript/prettier',
      type: 'boolean',
      default: false,
    });
    context.registerSetting({
      id: 'prettier.onPaste',
      title: 'Run on paste',
      description: 'What’s pasted into one of those files.',
      page: 'languages/javascript/prettier',
      type: 'boolean',
      default: false,
    });
    context.registerSetting({
      id: 'prettier.onReformat',
      title: 'Run on ‘Reformat Code’ action',
      description:
        'Reformat Code formats those files with Prettier where the project has it, not with their language server.',
      page: 'languages/javascript/prettier',
      type: 'boolean',
      default: true,
    });
    context.registerCommand({
      id: 'prettier.reformat',
      label: 'Reformat with Prettier',
      enabled: () => context.editors.focused() !== undefined || context.selectedFiles.any(),
      run: () => {
        if (context.editors.focused() !== undefined) context.editors.format(format, WORDS);
        else context.selectedFiles.format(format, WORDS.name);
      },
    });
    // Last in the editor's context menu, as IntelliJ adds it (`anchor="last"`).
    context.contributeMenu({
      menu: 'editor/content',
      item: { command: 'prettier.reformat' },
      group: 'z',
    });
    // With Reformat Code there. A dialog asks which files, only there: so the ellipsis is the menu's.
    context.contributeMenu({
      menu: 'project/node',
      item: { command: 'prettier.reformat', label: 'Reformat with Prettier…' },
      group: 'c-tidy',
    });
    context.bindKey('Mod+Alt+Shift+P', 'prettier.reformat');
    /** Whether a file is formatted by what the setting `when` turns on. */
    const runs = (when: `prettier.on${'Save' | 'Paste' | 'Reformat'}`, path: string) => {
      const settings = context.settings(path);
      return (
        settings.get(when) === true && matchesGlob(String(settings.get('prettier.files')), path)
      );
    };
    context.onReformat(async (file) => {
      if (!runs('prettier.onReformat', file.path)) return undefined;
      const answer = await format(file);
      if ('text' in answer) return answer;
      // Its language server's, where Prettier isn't the project's or doesn't take the file; but a
      // package the settings name that isn't there is said.
      const named = context.settings(file.path).get('prettier.package') !== '';
      return answer.skip || (answer.missing && !named) ? undefined : { refused: answer.refused };
    });
    // One that can't be formatted, half a statement, is left as it was pasted.
    context.onPaste(
      (file) => (runs('prettier.onPaste', file.path) ? format(file) : Promise.resolve(undefined)),
      WORDS.name,
    );
    context.beforeSave(async (file) => {
      if (!runs('prettier.onSave', file.path)) return undefined;
      const answer = await format(file);
      // One it can't format is saved as it is.
      return 'text' in answer ? { text: answer.text, name: WORDS.name } : undefined;
    });
  },
};
