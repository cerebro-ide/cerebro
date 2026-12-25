# Writing a plugin

A plugin is a folder with a `cerebro-plugin.json` and a script. Settings → Plugins → **Install Plugin
from Disk…** copies the folder into Cerebro's data and runs it, at once and at each start; installing
it again replaces the copy. Decisions: "Plugins" and "Plugins loaded from disk" in `decisions.md`.

**A plugin can do all that Cerebro can:** read and change files, and run programs. Nothing isolates
it, so install only one whose maker you trust.

## The manifest

`cerebro-plugin.json`:

```json
{
  "id": "acme.clock",
  "name": "Clock",
  "description": "A tool window with the time.",
  "version": "1.0.0",
  "vendor": "Acme",
  "main": "main.js"
}
```

- `id`: lower case, dotted by publisher. It's what a later version replaces.
- `name`: what the Plugins page calls it.
- `description`, `version` and `vendor`: shown there; none is needed.
- `main`: the script, in the folder; `main.js` when it isn't said.

## The script

A JavaScript module, for a browser's page, that exports `activate`:

```js
export function activate(context) {
  context.registerView({
    id: 'acme.clock',
    title: 'Clock',
    anchor: 'right',
    icon: 'note',
    mount(container) {
      const show = () => (container.textContent = new Date().toLocaleTimeString());
      show();
      const timer = setInterval(show, 1000);
      return () => clearInterval(timer);
    },
  });
}
```

- **`context` is all it adds through:** views, commands, menu items, shortcuts, settings and their
  pages, and steps before saving, on Reformat Code and on paste. `PluginContext` in
  `packages/plugin-api/src/plugins.ts` has each, with what it does. What's added so goes when the
  plugin is turned off or uninstalled; anything else, `context.onDispose` cleans up.
- **It's plain DOM:** a view fills the element it's given however it likes.
- **It can import the files beside it** (`import { x } from './other.js'`), not packages by name:
  bundle those in. `node_modules` and `.git` aren't copied.
- **The page's rules hold:** no inline styles or scripts, no `eval`, and nothing from the network. Set
  styles through an element's `style` object or a `CSSStyleSheet`; Cerebro's colours are its
  `--cerebro-*` variables.
- **It has a second at each start** before Cerebro goes on without it; its tool window then opens
  where it was only if it's asked for.
- One that fails says why on the Plugins page.
